import { useEffect, useMemo, useState } from 'react';
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Divider,
  Group,
  Modal,
  Paper,
  SegmentedControl,
  Stack,
  Switch,
  Text,
  TextInput,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  CheckCircle2,
  Globe,
  Info,
  MessageSquare,
  Plus,
  Trash2,
} from 'lucide-react';
import {
  DEFAULT_MARKET_SOURCES,
  useSaveMarketSourcesMutation,
  type MarketPriceSourceConfig,
  type MarketSourceRole,
  type MarketSourcesConfig,
  type MarketSourceStatus,
  type MarketSourceType,
} from '../../features/market/marketPricesService';
import { useResponsive } from '../../hooks/useResponsive';
import { formatDateTime } from '../../utils/format';

const BUILTIN_SOURCE_IDS = new Set([
  'ipro_apple77',
  'GorbushkaN135',
  'goodprice_telephone',
  'optomtel',
  'resaletop',
  'GStore52',
  'iphomania',
  'iphoriya',
]);

export interface SourcesManagerModalProps {
  opened: boolean;
  onClose: () => void;
  sources: MarketSourcesConfig;
  sourcesStatus: MarketSourceStatus[];
  liveWorkerConnected: boolean;
}

export function SourcesManagerModal({
  opened,
  onClose,
  sources,
  sourcesStatus,
  liveWorkerConnected,
}: SourcesManagerModalProps) {
  const { isMobile } = useResponsive();
  const saveMutation = useSaveMarketSourcesMutation();

  const [draftSources, setDraftSources] = useState<MarketSourcesConfig>(
    sources ?? DEFAULT_MARKET_SOURCES,
  );
  const [newRole, setNewRole] = useState<MarketSourceRole>('supplier');
  const [newType, setNewType] = useState<MarketSourceType>('telegram');
  const [newTarget, setNewTarget] = useState('');
  const [newName, setNewName] = useState('');

  useEffect(() => {
    if (opened) {
      setDraftSources(sources ?? DEFAULT_MARKET_SOURCES);
    }
  }, [opened, sources]);

  const statusMap = useMemo(() => {
    const map = new Map<string, MarketSourceStatus>();
    for (const s of sourcesStatus) {
      map.set(s.id, s);
    }
    return map;
  }, [sourcesStatus]);

  const persistDraft = async (next: MarketSourcesConfig, toastMessage?: string) => {
    setDraftSources(next);
    try {
      const res = await saveMutation.mutateAsync(next);
      if (toastMessage) {
        notifications.show({
          id: 'market-sources-saved',
          color: 'teal',
          title: 'Источники сохранены',
          message: res.syncedToWorker
            ? `${toastMessage} (синхронизировано с воркером :4090)`
            : `${toastMessage} (сохранено в браузере; применится к парсеру при подключении :4090)`,
        });
      }
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Ошибка сохранения источников',
        message: err instanceof Error ? err.message : 'Не удалось обновить список источников',
      });
    }
  };

  const handleToggleSource = (role: MarketSourceRole, sourceId: string, enabled: boolean) => {
    const key = role === 'supplier' ? 'suppliers' : 'competitors';
    const nextList = draftSources[key].map((src) =>
      src.id === sourceId ? { ...src, enabled } : src,
    );
    const nextConfig: MarketSourcesConfig = {
      ...draftSources,
      [key]: nextList,
    };
    const matched = draftSources[key].find((s) => s.id === sourceId);
    void persistDraft(
      nextConfig,
      `${matched?.name || sourceId}: ${enabled ? 'включён' : 'отключён'}`,
    );
  };

  const handleDeleteCustomSource = (role: MarketSourceRole, sourceId: string) => {
    const key = role === 'supplier' ? 'suppliers' : 'competitors';
    const nextConfig: MarketSourcesConfig = {
      ...draftSources,
      [key]: draftSources[key].filter((s) => s.id !== sourceId),
    };
    void persistDraft(nextConfig, `Источник ${sourceId} удалён`);
  };

  const handleAddSource = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTarget = newTarget.trim();
    if (!cleanTarget) return;

    const detectedType: MarketSourceType =
      newType === 'website' || /^https?:\/\//i.test(cleanTarget) ? 'website' : 'telegram';

    let derivedId = '';
    let normalizedTarget = cleanTarget;
    if (detectedType === 'telegram') {
      const handle = cleanTarget
        .replace(/^https?:\/\/t\.me\/(?:s\/)?/i, '')
        .replace(/^@+/, '')
        .replace(/[^A-Za-z0-9_]/g, '');
      if (handle.length < 3) {
        notifications.show({
          color: 'orange',
          title: 'Проверьте username канала',
          message: 'Укажите публичный Telegram-канал в формате @channel_name',
        });
        return;
      }
      derivedId = handle;
      normalizedTarget = `@${handle}`;
    } else {
      const withProto = /^https?:\/\//i.test(cleanTarget)
        ? cleanTarget
        : `https://${cleanTarget}`;
      try {
        const parsed = new URL(withProto);
        derivedId = parsed.hostname.replace(/^www\./i, '').split('.')[0] || `site_${Date.now()}`;
        normalizedTarget = parsed.toString();
      } catch {
        notifications.show({
          color: 'orange',
          title: 'Некорректный адрес сайта',
          message: 'Введите полный URL сайта конкурента (например, https://example.ru/)',
        });
        return;
      }
    }

    const key = newRole === 'supplier' ? 'suppliers' : 'competitors';
    if (
      draftSources.suppliers.some((s) => s.id.toLowerCase() === derivedId.toLowerCase()) ||
      draftSources.competitors.some((s) => s.id.toLowerCase() === derivedId.toLowerCase())
    ) {
      notifications.show({
        color: 'orange',
        title: 'Источник уже добавлен',
        message: `Канал или сайт «${derivedId}» уже присутствует в списке мониторинга`,
      });
      return;
    }

    const displayLabel =
      newName.trim() ||
      (detectedType === 'telegram' && newRole === 'supplier'
        ? normalizedTarget
        : derivedId);

    const created: MarketPriceSourceConfig = {
      id: derivedId,
      name: displayLabel,
      type: detectedType,
      target: normalizedTarget,
      enabled: true,
    };

    const nextConfig: MarketSourcesConfig = {
      ...draftSources,
      [key]: [...draftSources[key], created],
    };

    setNewTarget('');
    setNewName('');
    void persistDraft(nextConfig, `Добавлен источник «${displayLabel}»`);
  };

  const renderSourceRow = (src: MarketPriceSourceConfig, role: MarketSourceRole) => {
    const st = statusMap.get(src.id);
    const isOk = src.enabled && Boolean(st?.ok);
    const itemsCount = src.enabled ? Number(st?.itemsCount ?? 0) : 0;
    const isCustom = !BUILTIN_SOURCE_IDS.has(src.id);

    return (
      <Paper
        key={`${role}:${src.id}`}
        p="xs"
        style={{
          backgroundColor: src.enabled ? '#FFFFFF' : '#F8FAFC',
          border: '1px solid #E2E8F0',
        }}
      >
        <Group justify="space-between" align="center" wrap="nowrap" gap="xs">
          <Box style={{ minWidth: 0, flex: 1 }}>
            <Group gap={6} wrap="wrap" align="center">
              {src.type === 'telegram' ? (
                <MessageSquare size={14} color="#2563EB" />
              ) : (
                <Globe size={14} color="#0D9488" />
              )}
              <Text size="sm" fw={600} lineClamp={1}>
                {src.name}
              </Text>
              <Badge
                size="xs"
                variant="light"
                color={!src.enabled ? 'gray' : isOk ? 'teal' : st ? 'red' : 'yellow'}
              >
                {!src.enabled ? 'Отключён' : isOk ? 'ОК' : st ? 'Ошибка' : 'Ожидает парсинга'}
              </Badge>
              {src.enabled && (
                <Badge size="xs" variant="outline" color="blue" className="tabular-nums">
                  {itemsCount} поз.
                </Badge>
              )}
            </Group>

            <Group gap="xs" mt={3} wrap="wrap">
              <Text size="11px" c="dimmed" lineClamp={1}>
                {src.target}
              </Text>
              {st?.lastPostDate && (
                <Text size="11px" c="dimmed" className="tabular-nums">
                  · Пост: {formatDateTime(st.lastPostDate)}
                </Text>
              )}
              {src.enabled && st?.error && !isOk && (
                <Text size="11px" c="red.7" lineClamp={1}>
                  · {st.error}
                </Text>
              )}
            </Group>
          </Box>

          <Group gap="xs" wrap="nowrap">
            <Switch
              size="sm"
              color="blue"
              checked={src.enabled}
              aria-label={`Переключить источник ${src.name}`}
              onChange={(e) => handleToggleSource(role, src.id, e.currentTarget.checked)}
            />
            {isCustom && (
              <Tooltip label="Удалить добавленный источник">
                <ActionIcon
                  size="sm"
                  variant="subtle"
                  color="red"
                  aria-label={`Удалить источник ${src.name}`}
                  onClick={() => handleDeleteCustomSource(role, src.id)}
                >
                  <Trash2 size={14} />
                </ActionIcon>
              </Tooltip>
            )}
          </Group>
        </Group>
      </Paper>
    );
  };

  const totalCount = draftSources.suppliers.length + draftSources.competitors.length;

  return (
    <Modal
      closeOnClickOutside={false}
      opened={opened}
      onClose={onClose}
      fullScreen={isMobile}
      size="lg"
      centered
      radius="md"
      title={
        <Group gap="xs" align="center">
          <Text fw={700} size="md">
            Источники мониторинга цен ({totalCount})
          </Text>
          <Badge
            size="xs"
            variant="light"
            color={liveWorkerConnected ? 'teal' : 'gray'}
            leftSection={liveWorkerConnected ? <CheckCircle2 size={11} /> : undefined}
          >
            {liveWorkerConnected ? 'Воркер :4090 активен' : 'Режим JSON-снимка'}
          </Badge>
        </Group>
      }
      styles={{
        content: { backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' },
        header: { backgroundColor: '#FFFFFF', borderBottom: '1px solid #F1F5F9' },
      }}
    >
      <Stack gap="md">
        {!liveWorkerConnected && (
          <Alert color="blue" variant="light" py="xs" icon={<Info size={16} />}>
            <Text size="xs">
              Сейчас отображается готовый снимок <code>/data/market-prices.json</code>. Включение и отключение источников сразу пересчитывает таблицу в CRM; для запуска живого парсинга новых каналов поднимите <code>services/price-monitor</code> на порту <code>4090</code>.
            </Text>
          </Alert>
        )}

        <Box>
          <Group justify="space-between" mb={6}>
            <Text size="xs" fw={700} c="dimmed" tt="uppercase">
              Поставщики · Опт ({draftSources.suppliers.length})
            </Text>
          </Group>
          <Stack gap={6}>
            {draftSources.suppliers.map((s) => renderSourceRow(s, 'supplier'))}
          </Stack>
        </Box>

        <Box>
          <Group justify="space-between" mb={6}>
            <Text size="xs" fw={700} c="dimmed" tt="uppercase">
              Конкуренты · Розница ({draftSources.competitors.length})
            </Text>
          </Group>
          <Stack gap={6}>
            {draftSources.competitors.map((c) => renderSourceRow(c, 'competitor'))}
          </Stack>
        </Box>

        <Divider color="#E2E8F0" />

        <form onSubmit={handleAddSource}>
          <Paper p="sm" style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}>
            <Stack gap="xs">
              <Text size="xs" fw={700}>
                Добавить новый Telegram-канал или сайт
              </Text>

              <Group gap="xs" wrap="wrap">
                <SegmentedControl
                  size="xs"
                  value={newRole}
                  onChange={(v) => setNewRole(v as MarketSourceRole)}
                  data={[
                    { label: 'Поставщик', value: 'supplier' },
                    { label: 'Конкурент', value: 'competitor' },
                  ]}
                />
                <SegmentedControl
                  size="xs"
                  value={newType}
                  onChange={(v) => setNewType(v as MarketSourceType)}
                  data={[
                    { label: 'Telegram (@канал)', value: 'telegram' },
                    { label: 'Веб-сайт (URL)', value: 'website' },
                  ]}
                />
              </Group>

              <Group gap="xs" align="flex-end" wrap="wrap">
                <TextInput
                  style={{ flex: '1 1 200px' }}
                  size="xs"
                  label={newType === 'telegram' ? 'Канал Telegram' : 'URL сайта'}
                  placeholder={
                    newType === 'telegram' ? '@new_apple_opt' : 'https://competitor-shop.ru/'
                  }
                  value={newTarget}
                  onChange={(e) => setNewTarget(e.currentTarget.value)}
                />
                <TextInput
                  style={{ flex: '1 1 150px' }}
                  size="xs"
                  label="Название (необязательно)"
                  placeholder="Короткое имя"
                  value={newName}
                  onChange={(e) => setNewName(e.currentTarget.value)}
                />
                <Button
                  type="submit"
                  size="xs"
                  color="blue"
                  leftSection={<Plus size={14} />}
                  loading={saveMutation.isPending}
                  disabled={!newTarget.trim()}
                >
                  Добавить
                </Button>
              </Group>
            </Stack>
          </Paper>
        </form>

        <Box className="crm-sticky-modal-footer">
          <Group justify="flex-end">
            <Button variant="default" size="sm" fullWidth={isMobile} onClick={onClose}>
              Закрыть
            </Button>
          </Group>
        </Box>
      </Stack>
    </Modal>
  );
}
