import { useEffect, useState } from 'react';
import {
  Box,
  Button,
  Group,
  Modal,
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
import { useResponsive } from '../../hooks/useResponsive';

interface QuickCreateProductModalProps {
  opened: boolean;
  initialName: string;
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
  const [barcode, setBarcode] = useState('');
  const [nameError, setNameError] = useState('');

  const createProductMutation = useCreateProduct(staff);

  useEffect(() => {
    if (opened) {
      setName(initialName);
      setTrackingType(initialTrackingType);
      setBarcode('');
      setNameError('');
      setCategoryId((prev) => prev || categories[0]?.id || null);
    }
  }, [opened, initialName, initialTrackingType, categories]);

  const handleSubmit = async () => {
    const trimmed = name.trim();
    if (!trimmed) {
      setNameError('Укажите название модели');
      return;
    }
    setNameError('');

    try {
      const created = await createProductMutation.mutateAsync({
        name: trimmed,
        categoryId,
        trackingType,
        barcode: barcode.trim() || undefined,
      });

      notifications.show({
        color: 'teal',
        title: 'Модель добавлена в каталог',
        message: `«${created.name}» подставлена в текущую строку накладной`,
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

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      fullScreen={isMobile}
      centered
      size="md"
      zIndex={400}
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
            placeholder="Например: Dyson Airwrap HS05 Complete"
            withAsterisk
            data-autofocus
            value={name}
            onChange={(e) => {
              setName(e.currentTarget.value);
              if (nameError) setNameError('');
            }}
            error={nameError}
          />

          <Select
            label="Категория"
            placeholder="Выберите категорию"
            searchable
            clearable
            value={categoryId}
            onChange={setCategoryId}
            data={categories.map((cat) => ({
              value: cat.id,
              label: cat.name,
            }))}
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
