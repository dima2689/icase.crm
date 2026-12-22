import { useEffect, useMemo, useState } from 'react';
import {
  Box,
  Button,
  Group,
  Modal,
  NumberInput,
  SegmentedControl,
  Select,
  Stack,
  Text,
  TextInput,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { PackagePlus } from 'lucide-react';
import { useCreateProduct } from '../../api/stock';
import type {
  CategoryRecord,
  ReceivingTrackingType,
  StaffProfile,
  StockListResponse,
} from '../../api/types';
import { buildUniqueSelectOptions } from '../../features/stock/tacDatabase';
import { useResponsive } from '../../hooks/useResponsive';

interface QuickCreateProductModalProps {
  opened: boolean;
  initialName: string;
  initialCategoryId?: string | null;
  initialRetailPrice?: number;
  initialTrackingType?: ReceivingTrackingType;
  categories: CategoryRecord[];
  staff: StaffProfile;
  onClose: () => void;
  onCreated: (
    product: StockListResponse['products'][number],
    trackingType: ReceivingTrackingType,
  ) => void;
}

export function QuickCreateProductModal({
  opened,
  initialName,
  initialCategoryId = null,
  initialRetailPrice = 0,
  initialTrackingType = 'imei',
  categories,
  staff,
  onClose,
  onCreated,
}: QuickCreateProductModalProps) {
  const { isMobile } = useResponsive();
  const [name, setName] = useState(initialName);
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [trackingType, setTrackingType] = useState<ReceivingTrackingType>(initialTrackingType);
  const [price, setPrice] = useState<number | string>(initialRetailPrice > 0 ? initialRetailPrice : '');
  const [barcode, setBarcode] = useState('');
  const [nameError, setNameError] = useState('');

  const createProductMutation = useCreateProduct(staff);

  const categoryOptions = useMemo(
    () => buildUniqueSelectOptions(categories, (c) => c.id, (c) => c.name),
    [categories],
  );
  const categoryIdSet = useMemo(
    () => new Set(categoryOptions.map((o) => o.value)),
    [categoryOptions],
  );

  useEffect(() => {
    if (opened) {
      setName(initialName);
      setTrackingType(initialTrackingType);
      setPrice(initialRetailPrice > 0 ? initialRetailPrice : '');
      setBarcode('');
      setNameError('');
      const preferredCat = initialCategoryId ? String(initialCategoryId) : null;
      if (preferredCat && categoryIdSet.has(preferredCat)) {
        setCategoryId(preferredCat);
      } else {
        setCategoryId((prev) =>
          prev && categoryIdSet.has(String(prev))
            ? String(prev)
            : (categoryOptions[0]?.value ?? null),
        );
      }
    }
  }, [
    opened,
    initialName,
    initialCategoryId,
    initialRetailPrice,
    initialTrackingType,
    categoryOptions,
    categoryIdSet,
  ]);

  const handleSubmit = async () => {
    const trimmed = name.trim();
    if (!trimmed) {
      setNameError('Укажите название модели');
      return;
    }
    setNameError('');

    const numericPrice = typeof price === 'number' ? price : Number(price) || 0;

    try {
      const created = await createProductMutation.mutateAsync({
        name: trimmed,
        categoryId: categoryId ? String(categoryId) : null,
        trackingType,
        barcode: barcode.trim() || undefined,
        price: numericPrice > 0 ? numericPrice : undefined,
      });

      notifications.show({
        color: 'teal',
        title: 'Модель добавлена в каталог',
        message: `«${created.name}» выбрана для приёмки`,
      });

      onCreated(created, trackingType);
      onClose();
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Не удалось создать модель',
        message: err instanceof Error ? err.message : 'Проверьте права доступа к каталогу',
      });
    }
  };

  const safeCategoryValue =
    categoryId && categoryIdSet.has(String(categoryId)) ? String(categoryId) : null;

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      fullScreen={isMobile}
      centered
      size="md"
      zIndex={450}
      title={
        <Group gap="xs">
          <PackagePlus size={18} color="#2563EB" />
          <Text fw={700} size="md">
            Новая модель в каталог
          </Text>
        </Group>
      }
    >
      <Box className="crm-modal-form">
        <Stack gap="sm" className="crm-modal-body">
          <TextInput
            label="Название модели"
            placeholder="Например: iPhone 16 Pro 256GB Natural Titanium"
            withAsterisk
            data-autofocus
            value={name}
            onChange={(e) => {
              setName(e.currentTarget.value);
              if (nameError) setNameError('');
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void handleSubmit();
              }
            }}
            error={nameError}
          />

          <Select
            label="Категория"
            placeholder="Выберите категорию"
            searchable
            clearable
            comboboxProps={{ withinPortal: true, zIndex: 1000 }}
            value={safeCategoryValue}
            onChange={(val) => setCategoryId(val ? String(val) : null)}
            data={categoryOptions}
          />

          <div>
            <Text size="sm" fw={500} mb={4}>
              Тип учёта по умолчанию
            </Text>
            <SegmentedControl
              fullWidth
              size="sm"
              color="blue"
              value={trackingType}
              onChange={(val) => setTrackingType(val as ReceivingTrackingType)}
              data={[
                { label: 'IMEI', value: 'imei' },
                { label: 'S/N', value: 'serial' },
                { label: 'Кол-во', value: 'quantity' },
              ]}
            />
          </div>

          <NumberInput
            label="Розничная цена по умолчанию (₽)"
            placeholder="Например: 114 990"
            thousandSeparator=" "
            allowNegative={false}
            min={0}
            hideControls
            value={price}
            onChange={setPrice}
          />

          <TextInput
            label="Штрихкод EAN (опционально)"
            placeholder="Для быстрого сканирования аксессуаров"
            value={barcode}
            onChange={(e) => setBarcode(e.currentTarget.value)}
          />
        </Stack>

        <Box className="crm-sticky-modal-footer">
          <Group justify="flex-end" grow={isMobile} gap="xs">
            <Button variant="default" className="crm-touch-btn" onClick={onClose}>
              Отмена
            </Button>
            <Button
              color="blue"
              className="crm-touch-btn"
              loading={createProductMutation.isPending}
              onClick={() => void handleSubmit()}
            >
              Создать и выбрать
            </Button>
          </Group>
        </Box>
      </Box>
    </Modal>
  );
}
