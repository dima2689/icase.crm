import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  ActionIcon,
  Autocomplete,
  Badge,
  Box,
  Button,
  Divider,
  Group,
  Image,
  Modal,
  NumberInput,
  Paper,
  ScrollArea,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
} from '@mantine/core';
import { Dropzone, IMAGE_MIME_TYPE } from '@mantine/dropzone';
import { notifications } from '@mantine/notifications';
import { zodResolver } from '@hookform/resolvers/zod';
import { Controller, useFieldArray, useForm } from 'react-hook-form';
import {
  Barcode,
  ImagePlus,
  CheckCircle2,
  PackagePlus,
  Plus,
  Printer,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { receivedLineToPrintData } from '../../features/printing/presets';
import { printByTemplateType } from '../../features/printing/printEngine';
import { useReceiveStock, useUploadDevicePhoto } from '../../api/stock';
import {
  canViewCost,
  type StaffProfile,
  type StockListResponse,
  type UploadedDevicePhoto,
  type WarehouseRecord,
} from '../../api/types';
import { cleanImeiDigits, formatMoney, generateUuid } from '../../utils/format';
import {
  createReceivingSchema,
  type ReceivingFormValues,
  type ReceivingParsedValues,
} from '../../validators/receiving.schema';
import { MaskedTextInput } from '../MaskedTextInput';

interface BulkReceivingModalProps {
  opened: boolean;
  onClose: () => void;
  staff: StaffProfile;
  defaultWarehouseId: string | null;
  warehouses: WarehouseRecord[];
  suppliers: StockListResponse['suppliers'];
  existingProducts: StockListResponse['products'];
  activeImeis: string[];
}

export function BulkReceivingModal({
  opened,
  onClose,
  staff,
  defaultWarehouseId,
  warehouses,
  suppliers,
  existingProducts,
  activeImeis,
}: BulkReceivingModalProps) {
  const scannerInputRef = useRef<HTMLInputElement | null>(null);
  const requestIdRef = useRef<string>(generateUuid());

  const [quickModelName, setQuickModelName] = useState('');
  const [quickCondition, setQuickCondition] = useState<'new' | 'used'>('new');
  const [quickPurchasePrice, setQuickPurchasePrice] = useState<number>(0);
  const [quickRetailPrice, setQuickRetailPrice] = useState<number>(0);
  const [scanBuffer, setScanBuffer] = useState('');
  const [uploadedPhotos, setUploadedPhotos] = useState<UploadedDevicePhoto[]>([]);
  const [completedBatch, setCompletedBatch] = useState<{
    docNum: string;
    storeName: string;
    lines: ReceivingParsedValues['lines'];
  } | null>(null);
  const [printingLabels, setPrintingLabels] = useState(false);

  const showCost = canViewCost(staff);
  const activeImeiSet = useMemo(() => new Set(activeImeis), [activeImeis]);
  const schema = useMemo(() => createReceivingSchema(activeImeiSet), [activeImeiSet]);

  const receiveMutation = useReceiveStock(staff);
  const uploadPhotoMutation = useUploadDevicePhoto();

  const initialWh = defaultWarehouseId || warehouses[0]?.id || '';

  const {
    control,
    register,
    handleSubmit,
    watch,
    setValue,
    reset,
    formState: { errors },
  } = useForm<ReceivingFormValues, unknown, ReceivingParsedValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      warehouseId: initialWh,
      sourceKind: 'purchase',
      supplierId: '',
      comment: '',
      lines: [],
    },
    mode: 'onChange',
  });

  const { fields, append, remove } = useFieldArray({
    control,
    name: 'lines',
  });

  useEffect(() => {
    if (opened) {
      setValue('warehouseId', defaultWarehouseId || warehouses[0]?.id || '');
      window.setTimeout(() => {
        scannerInputRef.current?.focus();
      }, 60);
    }
  }, [opened, defaultWarehouseId, warehouses, setValue]);

  const watchedSourceKind = watch('sourceKind');
  const watchedLines = watch('lines');

  const hasUsedItems =
    watchedSourceKind === 'buyout' ||
    quickCondition === 'used' ||
    watchedLines.some((l) => l.condition === 'used');

  const productByName = useMemo(() => {
    const map = new Map<string, StockListResponse['products'][number]>();
    for (const p of existingProducts) {
      map.set(p.name.trim().toLowerCase(), p);
    }
    return map;
  }, [existingProducts]);

  const modelSuggestions = useMemo(
    () => Array.from(new Set(existingProducts.map((p) => p.name))).slice(0, 150),
    [existingProducts],
  );

  const handleQuickModelChange = (val: string) => {
    setQuickModelName(val);
    const match = productByName.get(val.trim().toLowerCase());
    if (match) {
      if (match.price > 0) setQuickRetailPrice(match.price);
      if (showCost && match.cost != null && match.cost > 0) setQuickPurchasePrice(match.cost);
    }
  };

  const appendScannedImei = (rawCode: string) => {
    const digits = cleanImeiDigits(rawCode);
    if (digits.length !== 15) {
      notifications.show({
        color: 'orange',
        title: 'Проверьте IMEI',
        message: 'Сканированный код должен содержать 15 цифр IMEI',
      });
      return;
    }

    const matchedProd = productByName.get(quickModelName.trim().toLowerCase());
    append({
      lineKey: generateUuid(),
      modelName: quickModelName.trim() || matchedProd?.name || '',
      productId: matchedProd?.id ?? null,
      categoryId: matchedProd?.categoryId || null,
      imei: digits,
      condition: watchedSourceKind === 'buyout' ? 'used' : quickCondition,
      batteryHealth: watchedSourceKind === 'buyout' || quickCondition === 'used' ? 90 : null,
      note: '',
      purchasePrice: showCost ? quickPurchasePrice : 0,
      retailPrice: quickRetailPrice > 0 ? quickRetailPrice : matchedProd?.price ?? 0,
    });

    setScanBuffer('');
    window.setTimeout(() => {
      scannerInputRef.current?.focus();
    }, 10);
  };

  const handleScannerKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      appendScannedImei(scanBuffer);
    }
  };

  const handleAddEmptyRow = () => {
    const matchedProd = productByName.get(quickModelName.trim().toLowerCase());
    append({
      lineKey: generateUuid(),
      modelName: quickModelName.trim(),
      productId: matchedProd?.id ?? null,
      categoryId: matchedProd?.categoryId || null,
      imei: '',
      condition: watchedSourceKind === 'buyout' ? 'used' : quickCondition,
      batteryHealth: watchedSourceKind === 'buyout' || quickCondition === 'used' ? 90 : null,
      note: '',
      purchasePrice: showCost ? quickPurchasePrice : 0,
      retailPrice: quickRetailPrice > 0 ? quickRetailPrice : matchedProd?.price ?? 0,
    });
  };

  const handleDropPhotos = async (files: File[]) => {
    for (const file of files) {
      try {
        const uploaded = await uploadPhotoMutation.mutateAsync(file);
        setUploadedPhotos((prev) => [...prev, uploaded]);
      } catch (err) {
        notifications.show({
          color: 'red',
          title: 'Ошибка обработки фото',
          message: err instanceof Error ? err.message : 'Не удалось сжать изображение',
        });
      }
    }
  };

  const handleRemovePhoto = (id: string) => {
    setUploadedPhotos((prev) => {
      const target = prev.find((p) => p.id === id);
      if (target?.previewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(target.previewUrl);
      }
      return prev.filter((p) => p.id !== id);
    });
  };

  const handleResetAndClose = () => {
    reset({
      warehouseId: initialWh,
      sourceKind: 'purchase',
      supplierId: '',
      comment: '',
      lines: [],
    });
    setScanBuffer('');
    setUploadedPhotos([]);
    setCompletedBatch(null);
    requestIdRef.current = generateUuid();
    onClose();
  };

  const onSubmitValid = async (parsed: ReceivingParsedValues) => {
    if (receiveMutation.isPending) return;
    try {
      const photoPaths = uploadedPhotos.map((p) => p.storagePath);
      const res = await receiveMutation.mutateAsync({
        requestId: requestIdRef.current,
        warehouseId: parsed.warehouseId,
        sourceKind: parsed.sourceKind,
        supplierId: parsed.supplierId || null,
        comment: parsed.comment,
        uploadedPhotoPaths: photoPaths,
        lines: parsed.lines.map((line) => {
          const prod = productByName.get(line.modelName.trim().toLowerCase());
          return {
            modelName: line.modelName,
            productId: line.productId || prod?.id || null,
            categoryId: line.categoryId || prod?.categoryId || null,
            imei: line.imei,
            condition: line.condition,
            batteryHealth: line.batteryHealth,
            note: line.note,
            purchasePrice: showCost ? line.purchasePrice : 0,
            retailPrice: line.retailPrice,
            photoPaths: line.condition === 'used' ? photoPaths : [],
          };
        }),
      });

      notifications.show({
        color: 'teal',
        title: `Приход №${res.docNum} проведён`,
        message: `Принято устройств на склад: ${parsed.lines.length} шт.`,
      });

      const whName =
        warehouses.find((w) => w.id === parsed.warehouseId)?.pointName ||
        warehouses.find((w) => w.id === parsed.warehouseId)?.name ||
        'iCase';
      setCompletedBatch({
        docNum: res.docNum,
        storeName: whName,
        lines: parsed.lines,
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Ошибка проведения приёмки',
        message: err instanceof Error ? err.message : 'Проверьте данные накладной',
      });
    }
  };

  const totalRetail = watchedLines.reduce((acc, l) => acc + (Number(l.retailPrice) || 0), 0);
  const totalPurchase = watchedLines.reduce((acc, l) => acc + (Number(l.purchasePrice) || 0), 0);

  return (
    <Modal
      opened={opened}
      onClose={handleResetAndClose}
      title={
        <Group gap="xs">
          <PackagePlus size={20} color="#2563EB" />
          <Text fw={700} size="lg">
            Массовая приёмка техники по IMEI
          </Text>
        </Group>
      }
      size="92%"
      centered
    >
      {completedBatch ? (
        <Stack gap="md" py="sm">
          <Paper p="lg" style={{ backgroundColor: '#F0FDF4', border: '1px solid #BBF7D0' }}>
            <Group gap="sm" align="flex-start">
              <CheckCircle2 size={28} color="#0D9488" />
              <Box>
                <Text fw={700} size="lg">
                  Приход №{completedBatch.docNum} успешно проведён
                </Text>
                <Text size="sm" c="dimmed" mt={2}>
                  На склад «{completedBatch.storeName}» принято устройств:{' '}
                  <b className="tabular-nums">{completedBatch.lines.length} шт.</b>
                </Text>
              </Box>
            </Group>
          </Paper>

          <Group justify="flex-end" gap="sm">
            <Button variant="default" onClick={handleResetAndClose}>
              Закрыть
            </Button>
            <Button
              color="blue"
              leftSection={<Printer size={16} />}
              loading={printingLabels}
              onClick={async () => {
                setPrintingLabels(true);
                try {
                  const dataList = completedBatch.lines.map((line) =>
                    receivedLineToPrintData(
                      {
                        modelName: line.modelName,
                        imei: line.imei,
                        condition: line.condition,
                        batteryHealth: line.batteryHealth,
                        note: line.note,
                        purchasePrice: line.purchasePrice,
                        retailPrice: line.retailPrice,
                      },
                      completedBatch.storeName,
                      completedBatch.docNum,
                    ),
                  );
                  await printByTemplateType('label', dataList);
                } catch {
                  // уведомление об ошибке уже показано
                } finally {
                  setPrintingLabels(false);
                }
              }}
            >
              Распечатать все этикетки ({completedBatch.lines.length})
            </Button>
          </Group>
        </Stack>
      ) : (
      <form onSubmit={handleSubmit(onSubmitValid)}>
        <Stack gap="md">
          {/* Шапка приходной накладной */}
          <Paper p="sm" style={{ backgroundColor: '#F8FAFC' }}>
            <SimpleGrid cols={{ base: 1, sm: 2, md: 4 }} spacing="sm">
              <Controller
                control={control}
                name="warehouseId"
                render={({ field }) => (
                  <Select
                    label="Точка / Склад приёмки"
                    placeholder="Выберите склад"
                    required
                    value={field.value}
                    onChange={(v) => field.onChange(v ?? '')}
                    data={warehouses.map((w) => ({
                      value: w.id,
                      label: `${w.pointName} — ${w.name}`,
                    }))}
                    error={errors.warehouseId?.message}
                  />
                )}
              />

              <Box>
                <Text size="sm" fw={500} mb={4}>
                  Источник поступления
                </Text>
                <Controller
                  control={control}
                  name="sourceKind"
                  render={({ field }) => (
                    <SegmentedControl
                      fullWidth
                      color="blue"
                      value={field.value}
                      onChange={(val) => {
                        field.onChange(val);
                        if (val === 'buyout') setQuickCondition('used');
                      }}
                      data={[
                        { label: 'Закупка', value: 'purchase' },
                        { label: 'Выкуп Б/У', value: 'buyout' },
                      ]}
                    />
                  )}
                />
              </Box>

              {watchedSourceKind === 'purchase' ? (
                <Controller
                  control={control}
                  name="supplierId"
                  render={({ field }) => (
                    <Select
                      label="Поставщик"
                      placeholder="Не выбран (опционально)"
                      clearable
                      searchable
                      value={field.value || null}
                      onChange={(v) => field.onChange(v ?? '')}
                      data={suppliers.map((s) => ({ value: s.id, label: s.name }))}
                    />
                  )}
                />
              ) : (
                <Box>
                  <Text size="sm" fw={500} mb={4}>
                    Режим выкупа
                  </Text>
                  <Badge color="orange" variant="light" size="lg" mt={4}>
                    Приём Б/У с АКБ и фото
                  </Badge>
                </Box>
              )}

              <TextInput
                label="Комментарий / № накладной"
                placeholder="Например: Поставка от 22.12"
                {...register('comment')}
              />
            </SimpleGrid>
          </Paper>

          {/* Панель потокового сканирования «Сканируй IMEI + Enter» */}
          <Paper p="sm">
            <Stack gap="xs">
              <Group justify="space-between" align="center">
                <Group gap={6}>
                  <Barcode size={17} color="#2563EB" />
                  <Text size="sm" fw={700}>
                    Быстрый поток сканера (шаблон для новых строк + скан IMEI)
                  </Text>
                </Group>
                <Button
                  type="button"
                  size="xs"
                  variant="light"
                  leftSection={<Plus size={14} />}
                  onClick={handleAddEmptyRow}
                >
                  Добавить строку вручную
                </Button>
              </Group>

              <SimpleGrid cols={{ base: 1, sm: 2, md: showCost ? 5 : 4 }} spacing="xs">
                <Autocomplete
                  size="xs"
                  label="Шаблон модели"
                  placeholder="Apple iPhone 16 Pro 256GB…"
                  data={modelSuggestions}
                  value={quickModelName}
                  onChange={handleQuickModelChange}
                />

                <Box>
                  <Text size="xs" fw={500} mb={3}>
                    Состояние по умолчанию
                  </Text>
                  <SegmentedControl
                    fullWidth
                    size="xs"
                    value={watchedSourceKind === 'buyout' ? 'used' : quickCondition}
                    onChange={(v) => setQuickCondition(v as 'new' | 'used')}
                    data={[
                      { label: 'Новый', value: 'new' },
                      { label: 'Б/У', value: 'used' },
                    ]}
                  />
                </Box>

                {showCost && (
                  <NumberInput
                    size="xs"
                    label="Закупка по умолч. (₽)"
                    thousandSeparator=" "
                    allowNegative={false}
                    min={0}
                    hideControls
                    value={quickPurchasePrice}
                    onChange={(v) => setQuickPurchasePrice(Number(v) || 0)}
                  />
                )}

                <NumberInput
                  size="xs"
                  label="Розница по умолч. (₽)"
                  thousandSeparator=" "
                  allowNegative={false}
                  min={0}
                  hideControls
                  value={quickRetailPrice}
                  onChange={(v) => setQuickRetailPrice(Number(v) || 0)}
                />

                <TextInput
                  ref={scannerInputRef}
                  size="xs"
                  label="Сканируй IMEI + Enter"
                  placeholder="356938035643809 ↵"
                  className="mono-imei"
                  value={scanBuffer}
                  onChange={(e) => setScanBuffer(e.currentTarget.value)}
                  onKeyDown={handleScannerKeyDown}
                />
              </SimpleGrid>
            </Stack>
          </Paper>

          {/* Таблица строк принимаемых IMEI */}
          <ScrollArea.Autosize mah={320} offsetScrollbars>
            {fields.length === 0 ? (
              <Paper p="lg" style={{ backgroundColor: '#F8FAFC' }}>
                <Text size="sm" c="dimmed" ta="center">
                  Отсканируйте 15-значный IMEI сканером штрихкодов (или нажмите «Добавить строку вручную»)
                </Text>
              </Paper>
            ) : (
              <Stack gap="xs">
                {fields.map((field, index) => {
                  const rowValues = watchedLines[index];
                  const isUsedRow = rowValues?.condition === 'used';
                  const rowErr = errors.lines?.[index];

                  return (
                    <Paper key={field.id} p="xs" style={{ backgroundColor: '#F8FAFC' }}>
                      <Group align="flex-start" gap="xs" wrap="wrap">
                        <Badge variant="light" color="gray" mt={24} className="tabular-nums">
                          #{index + 1}
                        </Badge>

                        <Controller
                          control={control}
                          name={`lines.${index}.modelName`}
                          render={({ field: modelField }) => (
                            <Autocomplete
                              size="xs"
                              label="Модель"
                              placeholder="Модель устройства"
                              style={{ flex: '2 1 210px' }}
                              data={modelSuggestions}
                              value={modelField.value}
                              onChange={(val) => {
                                modelField.onChange(val);
                                const found = productByName.get(val.trim().toLowerCase());
                                if (found) {
                                  setValue(`lines.${index}.productId`, found.id);
                                  if (!Number(watchedLines[index]?.retailPrice) && found.price > 0) {
                                    setValue(`lines.${index}.retailPrice`, found.price, {
                                      shouldValidate: true,
                                    });
                                  }
                                }
                              }}
                              error={rowErr?.modelName?.message}
                            />
                          )}
                        />

                        <Controller
                          control={control}
                          name={`lines.${index}.imei`}
                          render={({ field: imeiField }) => (
                            <MaskedTextInput
                              size="xs"
                              label="IMEI (15 цифр)"
                              placeholder="000000000000000"
                              maskPattern="000000000000000"
                              className="mono-imei"
                              w={165}
                              value={imeiField.value}
                              onChange={(masked) => imeiField.onChange(masked)}
                              error={rowErr?.imei?.message}
                            />
                          )}
                        />

                        <Box w={122}>
                          <Text size="xs" fw={500} mb={3}>
                            Состояние
                          </Text>
                          <Controller
                            control={control}
                            name={`lines.${index}.condition`}
                            render={({ field: condField }) => (
                              <SegmentedControl
                                fullWidth
                                size="xs"
                                value={condField.value}
                                onChange={(val) => condField.onChange(val)}
                                data={[
                                  { label: 'Новый', value: 'new' },
                                  { label: 'Б/У', value: 'used' },
                                ]}
                              />
                            )}
                          />
                        </Box>

                        {isUsedRow && (
                          <>
                            <Controller
                              control={control}
                              name={`lines.${index}.batteryHealth`}
                              render={({ field: battField }) => (
                                <NumberInput
                                  size="xs"
                                  label="АКБ %"
                                  placeholder="92"
                                  w={76}
                                  min={0}
                                  max={100}
                                  allowNegative={false}
                                  hideControls
                                  value={battField.value ?? ''}
                                  onChange={(v) => battField.onChange(v === '' ? null : Number(v))}
                                  error={rowErr?.batteryHealth?.message}
                                />
                              )}
                            />
                            <TextInput
                              size="xs"
                              label="Заметка / Комплект"
                              placeholder="Коробка, без царапин"
                              style={{ flex: '1 1 140px' }}
                              {...register(`lines.${index}.note`)}
                            />
                          </>
                        )}

                        {showCost && (
                          <Controller
                            control={control}
                            name={`lines.${index}.purchasePrice`}
                            render={({ field: costField }) => (
                              <NumberInput
                                size="xs"
                                label="Закупка (₽)"
                                w={118}
                                thousandSeparator=" "
                                allowNegative={false}
                                min={0}
                                decimalScale={2}
                                hideControls
                                value={costField.value}
                                onChange={(v) => costField.onChange(Number(v) || 0)}
                                error={rowErr?.purchasePrice?.message}
                              />
                            )}
                          />
                        )}

                        <Controller
                          control={control}
                          name={`lines.${index}.retailPrice`}
                          render={({ field: priceField }) => (
                            <NumberInput
                              size="xs"
                              label="Розница (₽)"
                              w={118}
                              thousandSeparator=" "
                              allowNegative={false}
                              min={0}
                              decimalScale={2}
                              hideControls
                              value={priceField.value}
                              onChange={(v) => priceField.onChange(Number(v) || 0)}
                              error={rowErr?.retailPrice?.message}
                            />
                          )}
                        />

                        <ActionIcon
                          color="red"
                          variant="subtle"
                          mt={22}
                          onClick={() => remove(index)}
                          aria-label="Удалить строку"
                        >
                          <Trash2 size={16} />
                        </ActionIcon>
                      </Group>
                    </Paper>
                  );
                })}
              </Stack>
            )}
          </ScrollArea.Autosize>

          {errors.lines?.message && (
            <Text size="xs" c="red">
              {errors.lines.message}
            </Text>
          )}

          {/* Загрузка и сжатие фотографий Б/У техники (@mantine/dropzone + compressorjs) */}
          {hasUsedItems && (
            <Paper p="sm" style={{ backgroundColor: '#F8FAFC' }}>
              <Stack gap="xs">
                <Group justify="space-between">
                  <Group gap={6}>
                    <ImagePlus size={16} color="#2563EB" />
                    <Text size="xs" fw={700}>
                      Фотографии Б/У устройств (авто-сжатие до 1600px JPEG, качество 0.78)
                    </Text>
                  </Group>
                  {uploadedPhotos.length > 0 && (
                    <Badge size="xs" color="teal" variant="light">
                      Загружено: {uploadedPhotos.length} фото
                    </Badge>
                  )}
                </Group>

                <Dropzone
                  onDrop={(files) => void handleDropPhotos(files)}
                  accept={IMAGE_MIME_TYPE}
                  maxSize={15 * 1024 * 1024}
                  loading={uploadPhotoMutation.isPending}
                  radius="md"
                  p="sm"
                  style={{ backgroundColor: '#FFFFFF', border: '1px dashed #CBD5E1' }}
                >
                  <Group justify="center" gap="xs" mih={44} style={{ pointerEvents: 'none' }}>
                    <Dropzone.Accept>
                      <Upload size={18} color="#2563EB" />
                    </Dropzone.Accept>
                    <Dropzone.Reject>
                      <X size={18} color="#EF4444" />
                    </Dropzone.Reject>
                    <Dropzone.Idle>
                      <ImagePlus size={18} color="#64748B" />
                    </Dropzone.Idle>
                    <Text size="xs" c="dimmed">
                      Перетащите фото состояния Б/У техники сюда или нажмите для выбора файлов
                    </Text>
                  </Group>
                </Dropzone>

                {uploadedPhotos.length > 0 && (
                  <Group gap="xs" wrap="wrap">
                    {uploadedPhotos.map((ph) => (
                      <Paper key={ph.id} p={4} pos="relative" w={84}>
                        <Image
                          src={ph.previewUrl}
                          alt={ph.name}
                          h={58}
                          w={74}
                          radius="sm"
                          fit="cover"
                        />
                        <Text size="9px" c="dimmed" ta="center" mt={2} className="tabular-nums">
                          {Math.max(1, Math.round(ph.sizeBytes / 1024))} КБ
                        </Text>
                        <ActionIcon
                          size="xs"
                          color="red"
                          variant="filled"
                          radius="xl"
                          pos="absolute"
                          top={2}
                          right={2}
                          onClick={() => handleRemovePhoto(ph.id)}
                          aria-label="Удалить фото"
                        >
                          <X size={10} />
                        </ActionIcon>
                      </Paper>
                    ))}
                  </Group>
                )}
              </Stack>
            </Paper>
          )}

          <Divider color="#E2E8F0" />

          <Group justify="space-between" align="center" wrap="wrap">
            <Group gap="lg">
              <Text size="sm" className="tabular-nums">
                Устройств: <b>{fields.length} шт.</b>
              </Text>
              {showCost && (
                <Text size="sm" c="dimmed" className="tabular-nums">
                  Сумма закупки: <b>{formatMoney(totalPurchase)}</b>
                </Text>
              )}
              <Text size="sm" className="tabular-nums">
                Сумма в рознице: <b style={{ color: '#2563EB' }}>{formatMoney(totalRetail)}</b>
              </Text>
            </Group>

            <Group gap="xs">
              <Button variant="default" onClick={handleResetAndClose}>
                Отмена
              </Button>
              <Button
                type="submit"
                color="teal"
                loading={receiveMutation.isPending}
                disabled={fields.length === 0}
              >
                Провести приход
              </Button>
            </Group>
          </Group>
        </Stack>
      </form>
      )}
    </Modal>
  );
}
