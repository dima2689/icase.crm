import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { CreatableSelect, DynamicCustomFields, MoneyInput, SafeModal, SafeSelect } from '../../core/ui';
import { appendCustomFieldsToText, extractCustomFieldsFromText, getVisibleDictionaryLabels, useModuleConfig, type CustomFieldValuesMap } from '../../core/config';
import {
  Alert,
  Badge,
  Box,
  Button,
  Divider,
  Group,
  Paper,
  SegmentedControl,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
  TextInput,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  AlertTriangle,
  CalendarCheck,
  Pencil,
  Printer,
  Save,
  ShoppingCart,
  Trash2,
} from 'lucide-react';
import {
  composePreorderModelTitle,
  normalizeMemoryLabel,
  parsePreorderNote,
  useUpdatePreorder,
} from '../../api/preorders';
import {
  PREORDER_STATUS_META,
  type PreorderDepositMethod,
  type PreorderEffectiveStatusKey,
  type PreorderRecord,
  type ShiftRecord,
  type StaffProfile,
  type StorePoint,
} from '../../api/types';
import { usePermissions } from '../../auth/permissions';
import { MaskedTextInput } from '../../components/MaskedTextInput';
import {
  areColorsEquivalent,
  getOfficialModelSpecs,
  stripRecognizedColorsFromText,
} from '../../services/stock/tacDatabase';
import { preorderToReceiptPrintData } from '../../services/printing/presets';
import { printPreorderReceiptA4 } from '../../services/printing/printEngine';
import { useResponsive } from '../../hooks/useResponsive';
import { extractPhone10, formatMoney, fromKopeks, toKopeks } from '../../utils/format';

export interface EditPreorderModalProps {
  order: PreorderRecord | null;
  opened: boolean;
  staff: StaffProfile;
  stores: StorePoint[];
  currentStore: StorePoint | null;
  currentShift: ShiftRecord | null;
  requireShift?: boolean;
  onClose: () => void;
  onRequestOpenShift: () => void;
  onRequestCancel: (order: PreorderRecord) => void;
  onIssueInPos: (order: PreorderRecord) => void;
}

const MEMORY_QUICK_CHIPS = ['128GB', '256GB', '512GB', '1TB'] as const;

function stripTrailingSpecsFromBaseModel(
  rawTitle: string,
  memory: string,
  color: string,
): string {
  let base = String(rawTitle ?? '').trim();
  if (!base) return '';

  if (color.trim()) {
    const escapedColor = color.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    base = base.replace(new RegExp(`\\s+${escapedColor}$`, 'iu'), '').trim();
    base = stripRecognizedColorsFromText(base);
  }
  const normMem = normalizeMemoryLabel(memory);
  if (normMem) {
    base = base
      .replace(/(?<![a-zа-яё0-9])(?:64|128|256|512|1024|2048)(?:\s*(?:gb|гб))?(?![a-zа-яё0-9])/giu, ' ')
      .replace(/(?<![a-zа-яё0-9])[12]\s*(?:tb|тб)(?![a-zа-яё0-9])/giu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }
  return base || String(rawTitle ?? '').trim();
}

export function EditPreorderModal({
  order,
  opened,
  staff,
  stores,
  currentStore,
  currentShift,
  requireShift = true,
  onClose,
  onRequestOpenShift,
  onRequestCancel,
  onIssueInPos,
}: EditPreorderModalProps) {
  const { isMobile } = useResponsive();
  const perms = usePermissions(staff);
  const updateMutation = useUpdatePreorder();

  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [modelName, setModelName] = useState('');
  const [memory, setMemory] = useState('');
  const [color, setColor] = useState('');
  const [pointId, setPointId] = useState<string>('');
  const [price, setPrice] = useState<number>(0);
  const [deposit, setDeposit] = useState<number>(0);
  const [depositMethod, setDepositMethod] = useState<PreorderDepositMethod>('cash');
  const [dueDate, setDueDate] = useState<string>('');
  const [status, setStatus] = useState<PreorderEffectiveStatusKey>('waiting');
  const { config: moduleConfig, addOption } = useModuleConfig();
  const preordersCfg = moduleConfig.preorders;
  const visibleLeadSources = useMemo(
    () => getVisibleDictionaryLabels(preordersCfg.dictionaries.leadSources),
    [preordersCfg.dictionaries.leadSources],
  );
  const [leadSource, setLeadSource] = useState('');
  const [customFieldValues, setCustomFieldValues] = useState<CustomFieldValuesMap>({});
  const [comment, setComment] = useState('');
  const [confirmDeleteStep, setConfirmDeleteStep] = useState(false);
  const [printingReceipt, setPrintingReceipt] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const isClosed = order?.status === 'done' || order?.status === 'cancelled';
  const canEditPrice = perms.isOwnerOrAdmin && !isClosed;
  const canEditClient = perms.canManageClients && !isClosed;
  const canSwitchPoint = perms.canSwitchStore && !isClosed;

  const storeOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const st of stores) {
      if (st?.id != null) {
        map.set(String(st.id), st.name || 'Торговая точка');
      }
    }
    if (currentStore?.id != null && !map.has(String(currentStore.id))) {
      map.set(String(currentStore.id), currentStore.name || 'Текущая точка');
    }
    if (order?.pointId != null && String(order.pointId) && !map.has(String(order.pointId))) {
      map.set(String(order.pointId), order.pointName || 'Точка заказа');
    }
    return Array.from(map.entries()).map(([id, label]) => ({
      value: String(id),
      label,
    }));
  }, [stores, currentStore, order]);

  const statusOptions = useMemo(() => {
    const base: Array<{ value: string; label: string }> = [
      { value: String('waiting'), label: 'В пути / Ожидает' },
      { value: String('arrived'), label: 'Готов к выдаче' },
    ];
    if (order?.status === 'done') {
      base.push({ value: String('done'), label: 'Выдан (закрыт чеком)' });
    }
    if (order?.status === 'cancelled') {
      base.push({ value: String('cancelled'), label: 'Отменён' });
    }
    return base;
  }, [order?.status]);

  useEffect(() => {
    if (!opened || !order) return;
    const parsed = parsePreorderNote(order.rawNote);
    const initialMem = order.memory || parsed.meta.memory || '';
    const initialCol = order.color || parsed.meta.color || '';
    const rawBaseTitle = parsed.meta.customModelLabel || order.productName || order.displayModelName;
    const cleanBaseModel = stripTrailingSpecsFromBaseModel(rawBaseTitle, initialMem, initialCol);

    const resolvedPoint =
      (order.pointId != null && String(order.pointId)) ||
      (currentStore?.id != null && String(currentStore.id)) ||
      (storeOptions[0]?.value ? String(storeOptions[0].value) : '');

    setCustomerName(order.customerName === 'Покупатель' ? '' : order.customerName);
    setCustomerPhone(
      order.customerPhoneDisplay && order.customerPhoneDisplay !== '—'
        ? order.customerPhoneDisplay
        : order.customerPhone || '',
    );
    setModelName(cleanBaseModel);
    setMemory(initialMem);
    setColor(initialCol);
    setPointId(String(resolvedPoint));
    setPrice(Math.max(0, Number(order.price ?? 0)));
    setDeposit(Math.max(0, Number(order.depositPaid ?? 0)));
    setDepositMethod(order.depositMethod ?? 'cash');
    setDueDate(order.dueDate ? String(order.dueDate).slice(0, 10) : '');
    setStatus(order.status);
    const rawComm = parsed.cleanComment || order.comment || '';
    const extracted = extractCustomFieldsFromText(rawComm, preordersCfg.customFields);
    const srcMatch = /\[Источник:\s*([^\]]+)\]/iu.exec(extracted.cleanText);
    const cleanWithoutSrc = srcMatch
      ? extracted.cleanText.replace(srcMatch[0], '').replace(/\s{2,}/g, ' ').trim()
      : extracted.cleanText;
    setLeadSource(srcMatch ? (srcMatch[1] ?? '').trim() : '');
    setCustomFieldValues(extracted.values);
    setComment(cleanWithoutSrc);
    setConfirmDeleteStep(false);
    setFormError(null);
  }, [opened, order, currentStore?.id, storeOptions]);

  const officialSpecs = useMemo(() => getOfficialModelSpecs(modelName), [modelName]);
  const effectiveMemoryChips = useMemo<readonly string[]>(
    () =>
      officialSpecs && officialSpecs.memories.length > 0
        ? officialSpecs.memories
        : MEMORY_QUICK_CHIPS,
    [officialSpecs],
  );

  if (!order) return null;

  const additionalDepositRub = fromKopeks(
    Math.max(0, toKopeks(deposit) - toKopeks(order.depositPaid)),
  );
  const remainingToPayRub = fromKopeks(Math.max(0, toKopeks(price) - toKopeks(deposit)));
  const composedPreviewTitle = composePreorderModelTitle(modelName || order.displayModelName, memory, color);
  const isReadyToIssue = !isClosed && (status === 'arrived' || order.status === 'arrived');

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (isClosed || updateMutation.isPending) return;
    setFormError(null);

    const cleanCustomer = customerName.trim();
    if (cleanCustomer.length < 2) {
      setFormError('Укажите имя клиента (минимум 2 символа)');
      return;
    }

    const phone10 = extractPhone10(customerPhone);
    if (customerPhone.trim() && phone10.length !== 10 && order.customerPhone.replace(/\D+/g, '').length === 0) {
      setFormError('Проверьте номер телефона клиента (10 цифр после +7)');
      return;
    }

    const cleanModel = modelName.trim();
    if (cleanModel.length < 2) {
      setFormError('Укажите название модели устройства');
      return;
    }

    if (!Number.isFinite(price) || toKopeks(price) <= 0) {
      setFormError('Цена предзаказа должна быть больше 0 ₽');
      return;
    }

    if (toKopeks(deposit) < toKopeks(order.depositPaid)) {
      setFormError(
        `По предзаказу уже принята предоплата ${formatMoney(order.depositPaid)}. Для возврата аванса используйте кнопку «Удалить / Отменить».`,
      );
      return;
    }

    if (toKopeks(deposit) > toKopeks(price)) {
      setFormError('Сумма предоплаты не может превышать цену устройства');
      return;
    }

    if (
      additionalDepositRub > 0 &&
      !currentShift &&
      (requireShift || depositMethod === 'cash')
    ) {
      notifications.show({
        color: 'orange',
        title: 'Кассовая смена закрыта',
        message: 'Откройте смену на точке, чтобы провести доплату аванса по предзаказу',
      });
      onRequestOpenShift();
      return;
    }

    try {
      await updateMutation.mutateAsync({
        preorder: order,
        canEditPrice,
        canEditClient,
        customerName: cleanCustomer,
        customerPhone: customerPhone.trim(),
        modelName: cleanModel,
        memory: memory.trim(),
        color: color.trim(),
        pointId: pointId ? String(pointId) : null,
        price,
        additionalDeposit: additionalDepositRub,
        depositMethod,
        dueDate: dueDate.trim() || null,
        status: status === 'arrived' ? 'arrived' : 'waiting',
        comment: (() => {
          const baseParts: string[] = [];
          if (comment.trim()) baseParts.push(comment.trim());
          if (leadSource.trim()) baseParts.push(`[Источник: ${leadSource.trim()}]`);
          const baseStr = baseParts.join(' ');
          return preordersCfg.toggles.showCustomFields
            ? appendCustomFieldsToText(baseStr, preordersCfg.customFields, customFieldValues)
            : baseStr;
        })(),
      });

      notifications.show({
        color: 'teal',
        title: `Предзаказ ${order.num} сохранён`,
        message:
          additionalDepositRub > 0
            ? `${composedPreviewTitle} · доплата предоплаты +${formatMoney(additionalDepositRub)}`
            : composedPreviewTitle,
      });
      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Не удалось сохранить изменения предзаказа';
      setFormError(msg);
      notifications.show({
        color: 'red',
        title: 'Ошибка сохранения предзаказа',
        message: msg,
      });
    }
  };

  const statusMeta = PREORDER_STATUS_META[status] ?? PREORDER_STATUS_META[order.status] ?? PREORDER_STATUS_META.waiting;
  const safePointValue =
    pointId && storeOptions.some((o) => o.value === String(pointId))
      ? String(pointId)
      : storeOptions[0]?.value ?? null;
  const safeStatusValue = statusOptions.some((o) => o.value === String(status))
    ? String(status)
    : String(order.status);

  return (
    <SafeModal
      closeOnClickOutside={false}
      opened={opened}
      onClose={onClose}
      fullScreen={isMobile}
      centered
      size="lg"
      radius="md"
      title={
        <Group gap="xs" wrap="wrap">
          <Pencil size={18} color="#2563EB" />
          <Text fw={700} size="md">
            Предзаказ {order.num}
          </Text>
          <Badge size="sm" variant="light" color={statusMeta.color}>
            {statusMeta.label}
          </Badge>
        </Group>
      }
      styles={{
        body: { paddingBottom: 0 },
      }}
    >
      <form
        onSubmit={(e) => void handleSave(e)}
        noValidate
        data-testid="edit-preorder-form"
        style={{ display: 'flex', flexDirection: 'column', flex: 1 }}
      >
        <Stack gap="sm" pb="sm" style={{ flex: 1 }}>
          {formError && (
            <Alert color="red" variant="light" icon={<AlertTriangle size={16} />}>
              <Text size="xs" fw={600}>
                {formError}
              </Text>
            </Alert>
          )}

          {isClosed && (
            <Alert color="gray" variant="light" icon={<CalendarCheck size={16} />}>
              <Text size="xs">
                Предзаказ закрыт ({(PREORDER_STATUS_META[order.status] ?? PREORDER_STATUS_META.waiting).label}
                {order.fulfilledSaleNum ? ` · Чек №${order.fulfilledSaleNum}` : ''}). Просмотр в
                режиме чтения.
              </Text>
            </Alert>
          )}

          {/* 1. Клиент */}
          <Paper
            p="sm"
            radius="md"
            style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}
          >
            <Stack gap="xs">
              <Text size="xs" fw={700} tt="uppercase" c="dimmed">
                Клиент
              </Text>
              <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
                <TextInput
                  label="Имя клиента"
                  placeholder="Имя и фамилия"
                  size="sm"
                  required
                  disabled={!canEditClient}
                  value={customerName}
                  onChange={(e) => setCustomerName(e.currentTarget.value)}
                />
                <MaskedTextInput
                  maskPattern="+{7} (000) 000-00-00"
                  normalizeLeadingEight
                  label="Телефон клиента"
                  placeholder="+7 (999) 000-00-00"
                  size="sm"
                  disabled={!canEditClient}
                  value={customerPhone}
                  onChange={(masked) => setCustomerPhone(masked)}
                />
              </SimpleGrid>
            </Stack>
          </Paper>

          {/* 2. Устройство и характеристики */}
          <Stack gap="xs">
            <Text size="xs" fw={700} tt="uppercase" c="dimmed">
              Модель и комплектация заказа
            </Text>
            <TextInput
              label="Модель устройства"
              placeholder="Например: Apple iPhone 16 Pro"
              size="sm"
              required
              disabled={isClosed}
              value={modelName}
              onChange={(e) => setModelName(e.currentTarget.value)}
            />

            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
              <Box>
                <TextInput
                  label="Память"
                  placeholder="Например: 256GB"
                  size="sm"
                  disabled={isClosed}
                  value={memory}
                  onChange={(e) => setMemory(e.currentTarget.value)}
                />
                {!isClosed && (
                  <Group gap={4} mt={4} wrap="wrap">
                    {effectiveMemoryChips.map((chip) => {
                      const active = normalizeMemoryLabel(memory) === chip;
                      return (
                        <Button
                          key={chip}
                          type="button"
                          size="compact-xs"
                          variant={active ? 'filled' : 'default'}
                          color={active ? 'blue' : 'gray'}
                          onClick={() => setMemory(active ? '' : chip)}
                        >
                          {chip}
                        </Button>
                      );
                    })}
                  </Group>
                )}
              </Box>

              <Box>
                <TextInput
                  label="Цвет"
                  placeholder="Например: Desert Titanium"
                  size="sm"
                  disabled={isClosed}
                  value={color}
                  onChange={(e) => setColor(e.currentTarget.value)}
                />
                {!isClosed && officialSpecs && officialSpecs.colors.length > 0 && (
                  <Group gap={4} mt={4} wrap="wrap">
                    {officialSpecs.colors.map((col) => {
                      const active =
                        Boolean(color.trim()) && areColorsEquivalent(color, col);
                      return (
                        <Badge
                          key={col}
                          size="xs"
                          variant={active ? 'filled' : 'outline'}
                          color={active ? 'blue' : 'gray'}
                          style={{ cursor: 'pointer', textTransform: 'none' }}
                          onClick={() => setColor(active ? '' : col)}
                        >
                          {col}
                        </Badge>
                      );
                    })}
                  </Group>
                )}
              </Box>
            </SimpleGrid>

            {order.reservedImei && (
              <Text size="xs" c="teal.7" fw={600} className="mono-imei">
                Забронирован экземпляр на складе: IMEI {order.reservedImei}
              </Text>
            )}
          </Stack>

          <Divider color="#E2E8F0" />

          {/* 3. Точка, Статус, Ожидаемая дата */}
          <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="xs">
            <SafeSelect
              label="Торговая точка"
              size="sm"
              allowDeselect={false}
              disabled={!canSwitchPoint || storeOptions.length <= 1}
              data={storeOptions}
              value={safePointValue}
              onChange={(val) => {
                if (val) setPointId(String(val));
              }}
            />

            <SafeSelect
              label="Статус предзаказа"
              size="sm"
              allowDeselect={false}
              disabled={isClosed}
              data={statusOptions}
              value={safeStatusValue}
              onChange={(val) => {
                if (val) setStatus(String(val) as PreorderEffectiveStatusKey);
              }}
            />

            {preordersCfg.toggles.showExpectedDate && (
              <TextInput
                type="date"
                label="Ожидаемая дата"
                size="sm"
                disabled={isClosed}
                value={dueDate}
                onChange={(e) => setDueDate(e.currentTarget.value)}
              />
            )}
          </SimpleGrid>

          {/* 4. Цена и предоплата */}
          <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="xs">
            <MoneyInput
              label="Цена (₽)"
              size="sm"
              min={0}
              decimalScale={0}
              suffix=" ₽"
              hideControls
              disabled={!canEditPrice}
              description={!perms.isOwnerOrAdmin ? 'Меняет управляющий/владелец' : undefined}
              classNames={{ input: 'tabular-nums' }}
              value={price}
              onChange={(safeVal) => setPrice(safeVal)}
            />

            {(preordersCfg.toggles.showPrepayment || order.depositPaid > 0) && (
              <MoneyInput
                label="Предоплата (₽)"
                size="sm"
                min={order.depositPaid}
                max={Math.max(price, order.depositPaid)}
                decimalScale={0}
                suffix=" ₽"
                hideControls
                disabled={isClosed}
                description={
                  order.depositPaid > 0
                    ? `Уже внесено: ${formatMoney(order.depositPaid)}`
                    : 'Аванс клиента'
                }
                classNames={{ input: 'tabular-nums' }}
                value={deposit}
                onChange={(safeVal) => setDeposit(safeVal)}
              />
            )}

            <Paper
              p="xs"
              radius="md"
              style={{
                backgroundColor: '#F8FAFC',
                border: '1px solid #E2E8F0',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'center',
              }}
            >
              <Text size="11px" c="dimmed">
                Остаток к доплате при выдаче
              </Text>
              <Text size="md" fw={800} c="blue.7" className="tabular-nums">
                {formatMoney(remainingToPayRub)}
              </Text>
            </Paper>
          </SimpleGrid>

          {additionalDepositRub > 0 && !isClosed && (
            <Paper
              p="xs"
              radius="md"
              style={{ backgroundColor: '#F0FDFA', border: '1px solid #99F6E4' }}
            >
              <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                <Text size="xs" fw={600} c="teal.9" className="tabular-nums">
                  Доплата предоплаты в кассу: +{formatMoney(additionalDepositRub)}
                </Text>
                <SegmentedControl
                  size="xs"
                  value={depositMethod}
                  onChange={(val) => setDepositMethod(val as PreorderDepositMethod)}
                  data={[
                    { value: 'cash', label: 'Наличные' },
                    { value: 'card', label: 'Карта' },
                    { value: 'sbp', label: 'СБП' },
                  ]}
                />
              </Group>
            </Paper>
          )}

          {/* 5. Источник, комментарий и доп. поля */}
          {preordersCfg.toggles.showLeadSource && (
            <CreatableSelect
              size="sm"
              label="Источник обращения"
              clearable
              disabled={isClosed}
              placeholder="Авито, Сайт, ТЦ Союз…"
              data={visibleLeadSources}
              value={leadSource}
              onChange={(val) => setLeadSource(val ?? '')}
              onCreateOption={(newSrc) => addOption('preorders', 'leadSources', newSrc)}
            />
          )}

          {preordersCfg.toggles.showSupplierNote && (
            <Textarea
              label="Комментарий к предзаказу"
              placeholder="Пожелания клиента, поставщик, договорённости по срокам..."
              size="sm"
              minRows={2}
              autosize
              disabled={isClosed}
              value={comment}
              onChange={(e) => setComment(e.currentTarget.value)}
            />
          )}

          {preordersCfg.toggles.showCustomFields && preordersCfg.customFields.length > 0 && !isClosed && (
            <DynamicCustomFields
              fields={preordersCfg.customFields}
              values={customFieldValues}
              onChange={setCustomFieldValues}
            />
          )}

          {/* Блок подтверждения отмены / удаления */}
          {confirmDeleteStep && !isClosed && (
            <Alert color="red" variant="light" icon={<AlertTriangle size={16} />}>
              <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                <Text size="xs" fw={600}>
                  Отменить предзаказ {order.num}
                  {order.depositPaid > 0
                    ? ` (внесена предоплата ${formatMoney(order.depositPaid)})`
                    : ''}
                  ?
                </Text>
                <Group gap="xs">
                  <Button
                    type="button"
                    size="compact-xs"
                    variant="default"
                    onClick={() => setConfirmDeleteStep(false)}
                  >
                    Нет, оставить
                  </Button>
                  <Button
                    type="button"
                    size="compact-xs"
                    color="red"
                    data-testid="confirm-cancel-from-edit-btn"
                    onClick={() => {
                      setConfirmDeleteStep(false);
                      onClose();
                      onRequestCancel(order);
                    }}
                  >
                    Перейти к отмене
                  </Button>
                </Group>
              </Group>
            </Alert>
          )}
        </Stack>

        {/* Закреплённый футер модалки */}
        <Group
          justify="space-between"
          align="center"
          gap="xs"
          wrap="wrap"
          className="crm-sticky-modal-footer"
        >
          {!isClosed ? (
            <Button
              type="button"
              variant="light"
              color="red"
              size="sm"
              className="crm-touch-btn"
              leftSection={<Trash2 size={15} />}
              data-testid="edit-preorder-cancel-btn"
              onClick={() => setConfirmDeleteStep(true)}
            >
              Удалить / Отменить
            </Button>
          ) : (
            <Box />
          )}

          <Group gap="xs" wrap="wrap" style={{ flex: isMobile ? '1 1 100%' : undefined }}>
            {isReadyToIssue && (
              <Button
                type="button"
                variant="light"
                color="teal"
                size="sm"
                className="crm-touch-btn"
                style={{ flex: isMobile ? 1 : undefined }}
                leftSection={<ShoppingCart size={15} />}
                data-testid="edit-preorder-issue-pos-btn"
                onClick={() => {
                  onClose();
                  onIssueInPos({
                    ...order,
                    customerName: customerName.trim() || order.customerName,
                    displayModelName: composedPreviewTitle,
                    price,
                    status: 'arrived',
                  });
                }}
              >
                Выдать / В кассу
              </Button>
            )}

            <Button
              type="button"
              variant="default"
              size="sm"
              className="crm-touch-btn"
              leftSection={<Printer size={15} />}
              loading={printingReceipt}
              data-testid="edit-preorder-print-btn"
              onClick={() => {
                setPrintingReceipt(true);
                const previewRecord: PreorderRecord = {
                  ...order,
                  customerName: customerName.trim() || order.customerName,
                  customerPhoneDisplay: customerPhone.trim() || order.customerPhoneDisplay,
                  displayModelName: composedPreviewTitle || order.displayModelName,
                  memory: normalizeMemoryLabel(memory) || memory.trim(),
                  color: color.trim(),
                  price,
                  depositPaid: deposit,
                  depositMethod: deposit > 0 ? depositMethod : null,
                  remainingAmount: fromKopeks(Math.max(0, toKopeks(price) - toKopeks(deposit))),
                  dueDate: dueDate.trim() || null,
                  comment: comment.trim(),
                };
                void printPreorderReceiptA4([
                  preorderToReceiptPrintData(previewRecord, currentStore?.name || 'iCase'),
                ]).finally(() => setPrintingReceipt(false));
              }}
            >
              Печать А4
            </Button>

            <Button
              type="button"
              variant="default"
              size="sm"
              className="crm-touch-btn"
              onClick={onClose}
            >
              Закрыть
            </Button>

            {!isClosed && (
              <Button
                type="submit"
                color="blue"
                size="sm"
                className="crm-touch-btn"
                style={{ flex: isMobile ? 1 : undefined }}
                leftSection={<Save size={15} />}
                loading={updateMutation.isPending}
                data-testid="edit-preorder-save-btn"
              >
                Сохранить
              </Button>
            )}
          </Group>
        </Group>
      </form>
    </SafeModal>
  );
}
