import { useRealtimeStatus } from '../hooks/useSupabaseRealtimeSync';
import { useState } from 'react';
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Code,
  Group,
  Modal,
  Paper,
  Stack,
  Text,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Clock,
  KeyRound,
  RefreshCw,
  Trash2,
  WifiOff,
} from 'lucide-react';
import type { StaffProfile, StorePoint } from '../api/types';
import { useResponsive } from '../hooks/useResponsive';
import {
  dismissOutboxItem,
  flushOutbox,
  retryOutboxItem,
  useOfflineOutboxState,
} from '../services/offlineOutbox';
import { formatDateTime } from '../utils/format';
import {
  useCrmNetworkStatus,
  warmAndRefreshOfflineCatalogs,
} from '../utils/offlineCatalogSync';

export interface OfflineSyncBadgeProps {
  staff: StaffProfile;
  currentStore: StorePoint | null;
}

function formatServerResponsePreview(raw: unknown): string {
  if (raw == null) return '';
  if (typeof raw === 'string') return raw;
  try {
    return JSON.stringify(raw, null, 2);
  } catch {
    return String(raw);
  }
}

export function OfflineSyncBadge({ staff, currentStore }: OfflineSyncBadgeProps) {
  const { isMobile } = useResponsive();
  const { online: isOnline } = useCrmNetworkStatus();
  const realtime = useRealtimeStatus();
  const liveHint = {
    idle: 'Живые обновления отключены',
    connecting: 'Подключение к живым обновлениям',
    connected: 'Живые обновления подключены',
    disconnected: 'Связь с живыми обновлениями потеряна. При возврате в окно данные обновятся.',
  }[realtime];
  const queryClient = useQueryClient();
  const outbox = useOfflineOutboxState();
  const [detailsOpened, setDetailsOpened] = useState(false);
  const [refreshingStock, setRefreshingStock] = useState(false);

  const hasConflicts = outbox.conflictCount > 0;
  const hasPausedAuth = outbox.isPausedAuth || outbox.pausedAuthCount > 0;
  const hasPending = outbox.pendingCount > 0;
  const hasFailed = outbox.items.some(item => item.status === 'failed');
  const removeOperation = (id: string) => {
    if (!outbox.isFlushing && window.confirm('Сверили результат с сервером? Удалённая операция больше не будет отправлена.')) {
      dismissOutboxItem(id);
    }
  };

  const handleRefreshStock = async () => {
    if (!isOnline || refreshingStock) return;
    setRefreshingStock(true);
    try {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['stock'] }),
        queryClient.invalidateQueries({ queryKey: ['stockList'] }),
        queryClient.invalidateQueries({ queryKey: ['posCatalog'] }),
        warmAndRefreshOfflineCatalogs({
          queryClient,
          staff,
          currentStore,
        }),
      ]);
      notifications.show({
        color: 'teal',
        title: 'Обновление запрошено',
        message: 'Сверьте остатки и статусы IMEI. Очередь сохранена.',
      });
    } catch {
      notifications.show({ color: 'orange', title: 'Склад не обновлён',
        message: 'Проверьте соединение и повторите обновление. Очередь сохранена.' });
    } finally {
      setRefreshingStock(false);
    }
  };

  return (
    <>
      {hasConflicts ? (
        <Tooltip label="Обнаружен конфликт синхронизации — нажмите для просмотра деталей">
          <Badge
            color="red"
            variant="filled"
            size="md"
            radius="md"
            style={{ cursor: 'pointer' }}
            leftSection={<AlertTriangle size={12} />}
            onClick={() => setDetailsOpened(true)}
            data-testid="offline-sync-conflict-badge"
          >
            {isMobile ? `Конфликт (${outbox.conflictCount})` : `Конфликт синхр. (${outbox.conflictCount})`}
          </Badge>
        </Tooltip>
      ) : hasPausedAuth ? (
        <Tooltip label="Сессия истекла — войдите заново для отправки сохранённых операций">
          <Badge
            color="orange"
            variant="light"
            size="md"
            radius="md"
            style={{ cursor: 'pointer' }}
            leftSection={<KeyRound size={12} />}
            onClick={() => setDetailsOpened(true)}
            data-testid="offline-sync-paused-badge"
          >
            {isMobile ? `Пауза (${outbox.unsentTotalCount})` : `Очередь на паузе (${outbox.unsentTotalCount})`}
          </Badge>
        </Tooltip>
      ) : hasPending || hasFailed ? (
        <Tooltip label="Есть сохранённые офлайн-операции в очереди отправки">
          <Badge
            color="blue"
            variant="light"
            size="md"
            radius="md"
            style={{ cursor: 'pointer' }}
            leftSection={<Clock size={12} />}
            onClick={() => setDetailsOpened(true)}
            data-testid="offline-sync-pending-badge"
          >
            {isMobile ? outbox.unsentTotalCount : `В очереди: ${outbox.unsentTotalCount}`}
          </Badge>
        </Tooltip>
      ) : (
        <>
          <Box
            component="span"
            visibleFrom="sm"
            data-testid="crm-online-status-badge"
            data-realtime={realtime}
            title={liveHint}
            role="button"
            tabIndex={0}
            onClick={() => setDetailsOpened(true)}
            onKeyDown={e => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setDetailsOpened(true);
              }
            }}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              height: 30,
              paddingInline: 10,
              borderRadius: 999,
              backgroundColor: isOnline ? '#ECFDF5' : '#FFF7ED',
              border: `1px solid ${isOnline ? '#A7F3D0' : '#FED7AA'}`,
              color: isOnline ? '#047857' : '#C2410C',
              flexShrink: 0,
              whiteSpace: 'nowrap',
              cursor: 'pointer',
            }}
          >
            <Box
              component="span"
              aria-hidden="true"
              style={{
                width: 8,
                height: 8,
                borderRadius: '50%',
                backgroundColor: isOnline ? '#10B981' : '#F97316',
                flexShrink: 0,
              }}
            />
            <Text
              component="span"
              size="xs"
              fw={600}
              lh={1}
              style={{ whiteSpace: 'nowrap', letterSpacing: '0.01em' }}
            >
              {isOnline ? 'Онлайн' : 'Офлайн'}
            </Text>
          </Box>
          {!isOnline && (
            <ActionIcon
              hiddenFrom="sm"
              variant="light"
              color="orange"
              size="sm"
              aria-label="Офлайн-режим"
              onClick={() => setDetailsOpened(true)}
            >
              <WifiOff size={14} />
            </ActionIcon>
          )}
        </>
      )}

      <Modal
        closeOnClickOutside={false}
        opened={detailsOpened}
        onClose={() => setDetailsOpened(false)}
        fullScreen={isMobile}
        centered
        size="lg"
        radius="md"
        title={
          <Group gap="xs">
            <AlertTriangle size={18} color={hasConflicts ? '#DC2626' : '#D97706'} />
            <Text fw={700} size="md">
              Офлайн-очередь операций ({outbox.items.length})
            </Text>
          </Group>
        }
      >
        <Stack gap="sm">
          <Text size="xs" c="dimmed">{liveHint}</Text>
          {hasPausedAuth && (
            <Alert color="orange" variant="light" icon={<KeyRound size={16} />}>
              <Text size="xs" fw={600}>
                Сессия истекла. Войдите заново и проверьте отправку сохранённых операций.
              </Text>
            </Alert>
          )}

          {outbox.items.length === 0 ? (
            <Paper
              p="md"
              radius="md"
              style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}
            >
              <Text size="sm" c="dimmed" ta="center">
                В очереди нет неотправленных операций.
              </Text>
            </Paper>
          ) : (
            outbox.items.map((item) => {
              const isConflict = item.status === 'conflict';
              const isPaused = item.status === 'paused_auth';
              const responseText = formatServerResponsePreview(item.serverResponse);
              return (
                <Paper
                  key={item.id}
                  p="sm"
                  radius="md"
                  style={{
                    backgroundColor: isConflict ? '#FEF2F2' : '#F8FAFC',
                    border: `1px solid ${isConflict ? '#FCA5A5' : '#E2E8F0'}`,
                  }}
                >
                  <Stack gap="xs">
                    <Group justify="space-between" align="flex-start" wrap="wrap" gap="xs">
                      <Box style={{ minWidth: 0, flex: 1 }}>
                        <Text size="sm" fw={700}>
                          {item.title}
                        </Text>
                        <Text size="11px" c="dimmed" className="tabular-nums">
                          Создано: {formatDateTime(item.createdAt)} · Попыток: {item.attempts}
                        </Text>
                      </Box>
                      <Badge
                        size="sm"
                        color={isConflict ? 'red' : isPaused ? 'orange' : 'blue'}
                        variant="light"
                      >
                        {isConflict
                          ? `Конфликт (${item.lastStatusCode ?? 409})`
                          : isPaused
                            ? 'Ожидает входа (401)'
                            : item.status === 'failed'
                              ? 'Ошибка'
                              : 'В очереди'}
                      </Badge>
                    </Group>

                    {item.serverError && (
                      <Text size="xs" fw={600} c={isConflict ? 'red.8' : 'orange.9'}>
                        Ответ сервера: {item.serverError}
                      </Text>
                    )}

                    {isConflict && responseText && responseText !== item.serverError && (
                      <Code block style={{ fontSize: 11, maxHeight: 120, overflow: 'auto' }}>
                        {responseText}
                      </Code>
                    )}

                    <Group gap="xs" wrap="wrap">
                      {isConflict ? (
                        <>
                          <Button
                            size="xs"
                            color="red"
                            variant="light"
                            leftSection={<Trash2 size={14} />}
                            disabled={outbox.isFlushing}
                            onClick={() => removeOperation(item.id)}
                            data-testid={`outbox-cancel-duplicate-${item.id}`}
                          >
                            Отменить дубль
                          </Button>
                          <Button
                            size="xs"
                            color="teal"
                            variant="light"
                            loading={refreshingStock}
                            leftSection={<RefreshCw size={14} />}
                            disabled={!isOnline}
                            onClick={() => void handleRefreshStock()}
                            data-testid={`outbox-refresh-stock-${item.id}`}
                          >
                            Сверить остатки
                          </Button>
                        </>
                      ) : (
                        <>
                          <Button
                            size="xs"
                            variant="light"
                            color="blue"
                            disabled={!isOnline || outbox.isFlushing}
                            leftSection={<RefreshCw size={14} />}
                            onClick={() => retryOutboxItem(item.id)}
                          >
                            Повторить отправку
                          </Button>
                          <Button
                            size="xs"
                            variant="subtle"
                            color="red"
                            leftSection={<Trash2 size={14} />}
                            disabled={outbox.isFlushing}
                            onClick={() => removeOperation(item.id)}
                          >
                            Удалить из очереди
                          </Button>
                        </>
                      )}
                    </Group>
                  </Stack>
                </Paper>
              );
            })
          )}

          <Group justify="space-between" wrap="wrap" gap="xs" className="crm-sticky-modal-footer">
            <Button
              variant="light"
              color="teal"
              size="sm"
              loading={refreshingStock}
              leftSection={<RefreshCw size={15} />}
              disabled={!isOnline}
              onClick={() => void handleRefreshStock()}
            >
              Обновить склад
            </Button>

            <Group gap="xs">
              {hasPending && isOnline && (
                <Button
                  size="sm"
                  color="blue"
                  loading={outbox.isFlushing}
                  onClick={() => void flushOutbox({ manual: true })}
                >
                  Отправить очередь
                </Button>
              )}
              <Button variant="default" size="sm" onClick={() => setDetailsOpened(false)}>
                Закрыть
              </Button>
            </Group>
          </Group>
        </Stack>
      </Modal>
    </>
  );
}
