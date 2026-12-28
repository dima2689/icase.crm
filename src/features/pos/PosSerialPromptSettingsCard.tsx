import { useMemo } from 'react';
import { SafeMultiSelect } from '../../core/ui';
import {
  Alert,
  Badge,
  Box,
  Group,
  Paper,
  Stack,
  Switch,
  Text,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, ScanBarcode } from 'lucide-react';
import { usePosCategories } from '../../api/pos';
import type { CatalogItem, StaffProfile, StockListResponse } from '../../api/types';
import { usePermissions } from '../../auth/permissions';
import { usePosSerialPromptConfig } from '../../services/posSerialPromptConfig';

interface PosSerialPromptSettingsCardProps {
  staff: StaffProfile;
}

export function PosSerialPromptSettingsCard({ staff }: PosSerialPromptSettingsCardProps) {
  const { canManageSettings } = usePermissions(staff);
  const queryClient = useQueryClient();
  const { config, updateConfig } = usePosSerialPromptConfig();
  const categoriesQuery = usePosCategories(canManageSettings);

  const categoryOptions = useMemo(() => {
    const map = new Map<string, { id: string; name: string; parentId: string | null }>();

    for (const cat of categoriesQuery.data ?? []) {
      const id = String(cat.id).trim();
      if (!id) continue;
      map.set(id, {
        id,
        name: cat.name,
        parentId: cat.parentId ? String(cat.parentId).trim() : null,
      });
    }

    // Офлайн-резерв: подтягиваем категории из закэшированных запросов склада и каталога POS
    const cachedStockQueries = queryClient.getQueriesData<StockListResponse>({
      queryKey: ['stockList'],
    });
    for (const [, data] of cachedStockQueries) {
      for (const cat of data?.categories ?? []) {
        const id = String(cat.id ?? '').trim();
        if (id && !map.has(id)) {
          map.set(id, {
            id,
            name: String(cat.name ?? id),
            parentId: cat.parentId != null ? String(cat.parentId).trim() : null,
          });
        }
      }
    }

    const cachedPosQueries = queryClient.getQueriesData<CatalogItem[]>({
      queryKey: ['posCatalog'],
    });
    for (const [, items] of cachedPosQueries) {
      for (const item of items ?? []) {
        const id = String(item.categoryId ?? '').trim();
        if (id && !map.has(id) && item.categoryName) {
          map.set(id, {
            id,
            name: item.categoryName,
            parentId: item.parentCategoryId ? String(item.parentCategoryId).trim() : null,
          });
        }
      }
    }

    // Гарантируем сохранение уже выбранных ID, даже если категория временно не загружена
    for (const savedId of config.excludedCategoryIds) {
      const strId = String(savedId).trim();
      if (strId && !map.has(strId)) {
        map.set(strId, {
          id: strId,
          name: `Категория #${strId}`,
          parentId: null,
        });
      }
    }

    const list = Array.from(map.values()).map((cat) => {
      const parent = cat.parentId ? map.get(cat.parentId) : undefined;
      const label =
        parent && parent.id !== cat.id ? `${parent.name} → ${cat.name}` : cat.name;
      return {
        value: String(cat.id),
        label,
      };
    });

    list.sort((a, b) => a.label.localeCompare(b.label, 'ru'));
    return list;
  }, [categoriesQuery.data, config.excludedCategoryIds, queryClient]);

  if (!canManageSettings) {
    return null;
  }

  const selectedValues = config.excludedCategoryIds.map((id) => String(id));

  const handleToggleEnabled = (nextEnabled: boolean) => {
    updateConfig({ enabled: nextEnabled });
    notifications.show({
      id: 'pos-serial-prompt-config-toast',
      color: 'teal',
      icon: <CheckCircle2 size={16} />,
      title: 'Настройка POS-кассы сохранена',
      message: nextEnabled
        ? 'Запрос IMEI / серийного номера при продаже включён'
        : 'Автоматический запрос IMEI / серийного номера в кассе выключен',
    });
  };

  const handleExcludedCategoriesChange = (nextIds: string[]) => {
    const strictStringIds = nextIds.map((id) => String(id));
    updateConfig({ excludedCategoryIds: strictStringIds });
    notifications.show({
      id: 'pos-serial-prompt-config-toast',
      color: 'teal',
      icon: <CheckCircle2 size={16} />,
      title: 'Категории-исключения обновлены',
      message:
        strictStringIds.length > 0
          ? `Без запроса IMEI / S/N добавляются категории: ${strictStringIds.length} шт.`
          : 'Список исключений очищен — запрос активен для всех товаров без S/N',
    });
  };

  return (
    <Paper p="md" style={{ border: '1px solid #E2E8F0', backgroundColor: '#FFFFFF' }}>
      <Stack gap="md">
        <Group justify="space-between" align="flex-start" wrap="wrap" gap="sm">
          <Box style={{ flex: 1, minWidth: 220 }}>
            <Group gap="xs" align="center" wrap="wrap">
              <ScanBarcode size={18} color="#2563EB" />
              <Text fw={700} size="sm">
                Запрос IMEI / S/N в POS-кассе
              </Text>
              <Badge
                variant="light"
                color={config.enabled ? 'teal' : 'gray'}
                className="tabular-nums"
              >
                {config.enabled
                  ? `Активен · исключений: ${selectedValues.length}`
                  : 'Отключён'}
              </Badge>
            </Group>
            <Text size="xs" c="dimmed" mt={2}>
              Автоматическое окно сканирования или ввода IMEI / серийного номера при добавлении в чек товаров без предзаполненного серийника (для сохранения в чеке, печати гарантийного талона и поиска по F9).
            </Text>
          </Box>
        </Group>

        <Switch
          checked={config.enabled}
          onChange={(event) => handleToggleEnabled(event.currentTarget.checked)}
          color="blue"
          size="md"
          label="Запрашивать IMEI / S/N при продаже товара без серийного номера"
          description="Для услуг и серийных экземпляров с уже выбранным IMEI окно не показывается. Кассир всегда может нажать «Пропустить» или дозаполнить номер кнопкой «+ S/N» в корзине."
        />

        <SafeMultiSelect
          label="Категории-исключения (добавлять в чек сразу без окна IMEI / S/N)"
          description="Выберите категории мелких аксессуаров, для которых не требуется запрашивать серийный номер при продаже"
          placeholder="Например: Чехлы, Кабели, Защитные стёкла, Аксессуары"
          nothingFoundMessage={
            categoriesQuery.isLoading ? 'Загрузка категорий…' : 'Категории не найдены'
          }
          data={categoryOptions}
          value={selectedValues}
          onChange={handleExcludedCategoriesChange}
          searchable
          clearable
          disabled={!config.enabled}
          maxDropdownHeight={260}
        />

        {!config.enabled && (
          <Alert color="gray" variant="light" py="xs">
            <Text size="xs">
              Автоматический запрос при клике по товару выключен. При необходимости кассир по-прежнему может указать IMEI или S/N вручную кнопкой <b>+ S/N</b> в строке корзины.
            </Text>
          </Alert>
        )}
      </Stack>
    </Paper>
  );
}
