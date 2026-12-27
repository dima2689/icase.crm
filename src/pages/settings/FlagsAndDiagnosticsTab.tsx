import { useState } from 'react';
import {
  Alert,
  Badge,
  Box,
  Button,
  Code,
  Collapse,
  Group,
  Paper,
  Stack,
  Switch,
  Text,
  ThemeIcon,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  Activity,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  RotateCcw,
  Send,
  Sliders,
  Trash2,
} from 'lucide-react';
import type { StaffProfile } from '../../api/types';
import { RequirePermission, usePermissions } from '../../auth/permissions';
import { useFeatureFlags } from '../../core/flags';
import { formatDateTime } from '../../core/format';
import {
  buildDiagnosticReportText,
  clearFlightRecorderIncidents,
  copyDiagnosticReportToClipboard,
  isOwnerTelegramDiagnosticsConfigured,
  MAX_FLIGHT_RECORDER_INCIDENTS,
  resolveCurrentAppVersion,
  sendDiagnosticReportToOwnerTelegram,
  useFlightRecorderIncidents,
} from '../../core/telemetry';
import { useResponsive } from '../../hooks/useResponsive';
import { useCrmNetworkStatus } from '../../utils/offlineCatalogSync';

export interface FlagsAndDiagnosticsTabProps {
  staff: StaffProfile;
}

export function FlagsAndDiagnosticsTab({ staff }: FlagsAndDiagnosticsTabProps) {
  const perms = usePermissions(staff);
  const { isMobile } = useResponsive();
  const { online } = useCrmNetworkStatus();
  const { flags, definitions, hasOverrides, overriddenCount, setFlag, resetFlags } =
    useFeatureFlags();
  const incidents = useFlightRecorderIncidents();

  const [copiedReport, setCopiedReport] = useState(false);
  const [sendingTelegram, setSendingTelegram] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  if (!perms.canManageSettings) {
    return null;
  }

  const tgConfigured = isOwnerTelegramDiagnosticsConfigured();
  const appVersion = resolveCurrentAppVersion();
  const orderedIncidents = [...incidents].reverse();

  const handleCopyReport = async () => {
    const report = buildDiagnosticReportText();
    const ok = await copyDiagnosticReportToClipboard(report);
    if (ok) {
      setCopiedReport(true);
      window.setTimeout(() => setCopiedReport(false), 2500);
      notifications.show({
        color: 'teal',
        title: 'Диагностический отчёт скопирован',
        message: 'Журнал Чёрного ящика и активные флаги помещены в буфер обмена (без секретов).',
      });
    } else {
      notifications.show({
        color: 'orange',
        title: 'Не удалось скопировать отчёт',
        message: 'Проверьте разрешения буфера обмена в браузере.',
      });
    }
  };

  const handleSendTelegram = async () => {
    if (sendingTelegram || !online) return;
    setSendingTelegram(true);
    try {
      const res = await sendDiagnosticReportToOwnerTelegram();
      if (res.ok) {
        notifications.show({
          color: 'teal',
          title: 'Отчёт отправлен в Telegram владельцу',
          message: 'Диагностический файл Чёрного ящика доставлен в чат владельца.',
        });
      } else {
        notifications.show({
          color: 'red',
          title: 'Ошибка отправки отчёта в Telegram',
          message: res.error || 'Проверьте настройки Telegram-бота и Chat ID владельца.',
        });
      }
    } finally {
      setSendingTelegram(false);
    }
  };

  const handleResetFlags = () => {
    resetFlags();
    notifications.show({
      color: 'blue',
      title: 'Флаги функций сброшены',
      message: 'Все переключатели возвращены к стандартным заводским значениям.',
    });
  };

  const handleClearIncidents = () => {
    clearFlightRecorderIncidents();
    setExpandedIds({});
    notifications.show({
      color: 'teal',
      title: 'Журнал Чёрного ящика очищен',
      message: 'Локальный буфер инцидентов на этом ПК обнулён.',
    });
  };

  return (
    <RequirePermission permission="canManageSettings">
      <Stack gap="md">
        {/* 1. Feature Flags («Рубильники» для новых и экспериментальных функций) */}
        <Paper p="md" style={{ border: '1px solid #E2E8F0', backgroundColor: '#FFFFFF' }}>
          <Stack gap="md">
            <Group justify="space-between" align="flex-start" wrap="wrap" gap="sm">
              <Group gap="sm" align="flex-start" wrap="nowrap">
                <ThemeIcon size={38} radius="md" color="indigo" variant="light">
                  <Sliders size={20} />
                </ThemeIcon>
                <Box style={{ minWidth: 0 }}>
                  <Group gap="xs" align="center" wrap="wrap">
                    <Text fw={700} size="md">
                      Флаги функций (Feature Flags)
                    </Text>
                    {hasOverrides ? (
                      <Badge size="xs" color="orange" variant="light">
                        Переопределено: {overriddenCount}
                      </Badge>
                    ) : (
                      <Badge size="xs" color="teal" variant="light">
                        Стандартная конфигурация
                      </Badge>
                    )}
                  </Group>
                  <Text size="xs" c="dimmed" mt={2}>
                    Мгновенное включение и отключение новых или экспериментальных функций кассы и
                    склада без пересборки и отката релиза на сервере.
                  </Text>
                </Box>
              </Group>

              <Button
                variant="default"
                size="xs"
                className="crm-touch-btn"
                disabled={!hasOverrides}
                leftSection={<RotateCcw size={14} />}
                data-testid="reset-feature-flags-btn"
                onClick={handleResetFlags}
              >
                Сбросить к стандартным
              </Button>
            </Group>

            <Stack gap="xs">
              {definitions.map((def) => {
                const enabled = Boolean(flags[def.name]);
                const isOverridden = enabled !== def.defaultValue;
                return (
                  <Paper
                    key={def.name}
                    p="sm"
                    style={{
                      border: isOverridden ? '1px solid #93C5FD' : '1px solid #E2E8F0',
                      backgroundColor: isOverridden ? '#F8FBFF' : '#F8FAFC',
                    }}
                  >
                    <Group justify="space-between" align="center" wrap="nowrap" gap="sm">
                      <Box style={{ minWidth: 0, flex: 1 }}>
                        <Group gap={6} align="center" wrap="wrap">
                          <Text size="sm" fw={600}>
                            {def.label}
                          </Text>
                          {def.experimental && (
                            <Badge size="xs" color="grape" variant="light">
                              Эксперимент
                            </Badge>
                          )}
                          {isOverridden && (
                            <Badge size="xs" color="blue" variant="outline">
                              Изменён
                            </Badge>
                          )}
                        </Group>
                        <Text size="xs" c="dimmed" mt={2}>
                          {def.description}
                        </Text>
                      </Box>

                      <Switch
                        size="md"
                        color="blue"
                        checked={enabled}
                        aria-label={def.label}
                        data-testid={`feature-flag-switch-${def.name}`}
                        onChange={(event) => setFlag(def.name, event.currentTarget.checked)}
                      />
                    </Group>
                  </Paper>
                );
              })}
            </Stack>
          </Stack>
        </Paper>

        {/* 2. «Чёрный ящик» ошибок (Flight Recorder) */}
        <Paper p="md" style={{ border: '1px solid #E2E8F0', backgroundColor: '#FFFFFF' }}>
          <Stack gap="md">
            <Group justify="space-between" align="flex-start" wrap="wrap" gap="sm">
              <Group gap="sm" align="flex-start" wrap="nowrap">
                <ThemeIcon size={38} radius="md" color="cyan" variant="light">
                  <Activity size={20} />
                </ThemeIcon>
                <Box style={{ minWidth: 0 }}>
                  <Group gap="xs" align="center" wrap="wrap">
                    <Text fw={700} size="md">
                      Чёрный ящик ошибок (Flight Recorder)
                    </Text>
                    <Badge size="xs" color="gray" variant="outline" className="mono-imei">
                      v{appVersion}
                    </Badge>
                    <Badge
                      size="xs"
                      color={orderedIncidents.length > 0 ? 'orange' : 'teal'}
                      variant="light"
                      className="tabular-nums"
                    >
                      Инцидентов: {orderedIncidents.length} / {MAX_FLIGHT_RECORDER_INCIDENTS}
                    </Badge>
                  </Group>
                  <Text size="xs" c="dimmed" mt={2}>
                    Кольцевой буфер последних {MAX_FLIGHT_RECORDER_INCIDENTS} сбоев экрана и
                    необработанных ошибок. Все токены, пароли и ключи API вырезаются автоматически.
                  </Text>
                </Box>
              </Group>
            </Group>

            <Group gap="sm" wrap="wrap">
              <Button
                color={copiedReport ? 'teal' : 'blue'}
                variant="light"
                className="crm-touch-btn"
                style={{ flex: isMobile ? '1 1 100%' : undefined }}
                leftSection={copiedReport ? <Check size={16} /> : <Copy size={16} />}
                data-testid="settings-copy-diagnostic-report-btn"
                onClick={() => void handleCopyReport()}
              >
                Скопировать диагностический отчёт
              </Button>

              <Tooltip
                disabled={tgConfigured && online}
                label={
                  !online
                    ? 'Нет подключения к интернету'
                    : 'Сначала укажите Bot Token и Chat ID владельца во вкладке «Telegram»'
                }
                withArrow
              >
                <Box
                  component="span"
                  style={{
                    display: 'inline-flex',
                    flex: isMobile ? '1 1 100%' : undefined,
                  }}
                >
                  <Button
                    color="cyan"
                    variant="light"
                    fullWidth={isMobile}
                    className="crm-touch-btn"
                    leftSection={<Send size={16} />}
                    loading={sendingTelegram}
                    disabled={!tgConfigured || !online}
                    data-testid="settings-send-diagnostic-telegram-btn"
                    onClick={() => void handleSendTelegram()}
                  >
                    Отправить отчёт в Telegram владельцу
                  </Button>
                </Box>
              </Tooltip>

              {orderedIncidents.length > 0 && (
                <Button
                  variant="default"
                  color="gray"
                  className="crm-touch-btn"
                  style={{ flex: isMobile ? '1 1 100%' : undefined }}
                  leftSection={<Trash2 size={16} />}
                  onClick={handleClearIncidents}
                >
                  Очистить журнал
                </Button>
              )}
            </Group>

            {orderedIncidents.length === 0 ? (
              <Alert color="teal" variant="light" title="Сбоев не зафиксировано">
                <Text size="xs">
                  На этом рабочем месте нет записанных ошибок рендера или необработанных исключений.
                </Text>
              </Alert>
            ) : (
              <Stack gap="xs">
                {orderedIncidents.map((inc) => {
                  const isOpen = Boolean(expandedIds[inc.id]);
                  return (
                    <Paper
                      key={inc.id}
                      p="sm"
                      style={{ border: '1px solid #E2E8F0', backgroundColor: '#F8FAFC' }}
                    >
                      <Stack gap={6}>
                        <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                          <Group gap={6} wrap="wrap">
                            <Badge size="xs" color="red" variant="light">
                              {inc.source}
                            </Badge>
                            <Badge size="xs" color="gray" variant="outline" className="mono-imei">
                              {inc.userRole}
                            </Badge>
                            <Text size="11px" c="dimmed" className="tabular-nums">
                              {formatDateTime(inc.timestamp)}
                            </Text>
                            <Text size="11px" c="dimmed" className="mono-imei">
                              {inc.url}
                            </Text>
                          </Group>

                          {inc.stack && (
                            <Button
                              size="compact-xs"
                              variant="subtle"
                              color="gray"
                              rightSection={
                                isOpen ? <ChevronUp size={12} /> : <ChevronDown size={12} />
                              }
                              onClick={() =>
                                setExpandedIds((prev) => ({ ...prev, [inc.id]: !isOpen }))
                              }
                            >
                              {isOpen ? 'Скрыть стек' : 'Показать стек'}
                            </Button>
                          )}
                        </Group>

                        <Text size="xs" fw={600} style={{ wordBreak: 'break-word' }}>
                          {inc.sectionTitle ? `[${inc.sectionTitle}] ` : ''}
                          {inc.message}
                        </Text>

                        {inc.stack && (
                          <Collapse in={isOpen}>
                            <Code
                              block
                              style={{
                                maxHeight: 160,
                                overflow: 'auto',
                                fontSize: 11,
                                backgroundColor: '#FFFFFF',
                                border: '1px solid #E2E8F0',
                              }}
                            >
                              {inc.stack}
                            </Code>
                          </Collapse>
                        )}
                      </Stack>
                    </Paper>
                  );
                })}
              </Stack>
            )}
          </Stack>
        </Paper>
      </Stack>
    </RequirePermission>
  );
}
