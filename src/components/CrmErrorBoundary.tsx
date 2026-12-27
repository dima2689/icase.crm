import { Component, Fragment, type ErrorInfo, type ReactNode } from 'react';
import {
  Alert,
  Box,
  Button,
  Center,
  Code,
  Collapse,
  Group,
  Paper,
  Stack,
  Text,
  ThemeIcon,
  Title,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  RefreshCw,
  RotateCcw,
  Send,
} from 'lucide-react';
import {
  buildDiagnosticReportText,
  copyDiagnosticReportToClipboard,
  isOwnerTelegramDiagnosticsConfigured,
  recordZoneErrorIncident,
  sendDiagnosticReportToOwnerTelegram,
} from '../core/telemetry/flightRecorder';

export interface CrmErrorBoundaryProps {
  children: ReactNode;
  /** Название раздела или виджета для понятного контекста ошибки */
  sectionTitle?: string;
  /** Ключ автосброса при переключении маршрута / вкладки / точки */
  resetKey?: string | number;
  /** Компактный режим для встроенных виджетов (pdfme, графики, Canvas-генератор, модалки) */
  compact?: boolean;
  /** Дополнительный колбэк при нажатии «Обновить экран» */
  onReset?: () => void;
  /** Изолированный сброс локальных фильтров/кэша только текущего раздела («Перезапустить раздел») */
  onRestartZone?: () => void;
}

interface CrmErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  errorStack: string;
  componentStack: string;
  copied: boolean;
  sendingTelegram: boolean;
  sentTelegram: boolean;
  detailsOpened: boolean;
  retryCount: number;
}

export class CrmErrorBoundary extends Component<CrmErrorBoundaryProps, CrmErrorBoundaryState> {
  public override state: CrmErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
    errorStack: '',
    componentStack: '',
    copied: false,
    sendingTelegram: false,
    sentTelegram: false,
    detailsOpened: false,
    retryCount: 0,
  };

  public static getDerivedStateFromError(error: unknown): Partial<CrmErrorBoundaryState> {
    const message =
      error instanceof Error && error.message
        ? error.message
        : typeof error === 'string' && error.trim()
          ? error
          : 'Непредвиденный сбой рендеринга компонента';
    const stack = error instanceof Error && error.stack ? error.stack : '';
    return {
      hasError: true,
      errorMessage: message,
      errorStack: stack,
      copied: false,
      sendingTelegram: false,
      sentTelegram: false,
    };
  }

  public override componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error('[CrmErrorBoundary]', this.props.sectionTitle ?? 'CRM', error, info);
    const componentStack = info.componentStack ?? '';
    this.setState({
      componentStack,
    });
    recordZoneErrorIncident({
      sectionTitle: this.props.sectionTitle ?? 'CRM',
      error,
      componentStack,
    });
  }

  public override componentDidUpdate(prevProps: CrmErrorBoundaryProps): void {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({
        hasError: false,
        errorMessage: '',
        errorStack: '',
        componentStack: '',
        copied: false,
        sendingTelegram: false,
        sentTelegram: false,
        detailsOpened: false,
      });
    }
  }

  private buildDiagnosticReport(): string {
    return buildDiagnosticReportText({
      sectionTitle: this.props.sectionTitle || 'iCase CRM',
      currentErrorMessage: this.state.errorMessage,
      currentErrorStack: this.state.errorStack,
      currentComponentStack: this.state.componentStack,
      maxIncidents: 15,
    });
  }

  private handleRecover = (): void => {
    const isChunkLoadFailure =
      /Failed to fetch dynamically imported module|Importing a module script failed|Loading chunk/i.test(
        this.state.errorMessage,
      );
    if (isChunkLoadFailure && typeof window !== 'undefined') {
      window.location.reload();
      return;
    }

    this.setState((prev) => ({
      hasError: false,
      errorMessage: '',
      errorStack: '',
      componentStack: '',
      copied: false,
      sendingTelegram: false,
      sentTelegram: false,
      detailsOpened: false,
      retryCount: prev.retryCount + 1,
    }));
    this.props.onReset?.();
  };

  private handleRestartZoneClick = (): void => {
    try {
      this.props.onRestartZone?.();
    } catch {
      // ignore local reset error
    }
    this.handleRecover();
  };

  private handleHardReload = (): void => {
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  private handleCopyError = async (): Promise<void> => {
    const report = this.buildDiagnosticReport();
    const ok = await copyDiagnosticReportToClipboard(report);
    if (ok) {
      this.setState({ copied: true });
      notifications.show({
        color: 'teal',
        title: 'Диагностический отчёт скопирован',
        message: 'Отчёт Чёрного ящика (без секретов) помещён в буфер обмена',
      });
    } else {
      notifications.show({
        color: 'orange',
        title: 'Не удалось скопировать автоматически',
        message: 'Раскройте детали ошибки ниже и скопируйте текст вручную',
      });
      this.setState({ detailsOpened: true });
    }
  };

  private handleSendTelegramReport = async (): Promise<void> => {
    if (this.state.sendingTelegram) return;
    this.setState({ sendingTelegram: true });
    try {
      const report = this.buildDiagnosticReport();
      const res = await sendDiagnosticReportToOwnerTelegram({
        reportText: report,
        sectionTitle: this.props.sectionTitle || 'iCase CRM',
      });
      if (res.ok) {
        this.setState({ sentTelegram: true });
        notifications.show({
          color: 'teal',
          title: 'Отчёт отправлен в Telegram владельцу',
          message: 'Диагностический файл доставлен в чат владельца',
        });
      } else {
        notifications.show({
          color: 'red',
          title: 'Не удалось отправить отчёт в Telegram',
          message: res.error || 'Проверьте настройки Telegram-бота и Chat ID владельца',
        });
      }
    } finally {
      this.setState({ sendingTelegram: false });
    }
  };

  public override render(): ReactNode {
    if (!this.state.hasError) {
      return <Fragment key={this.state.retryCount}>{this.props.children}</Fragment>;
    }

    const { compact = false, sectionTitle, onRestartZone } = this.props;
    const tgConfigured = isOwnerTelegramDiagnosticsConfigured();

    const card = (
      <Paper
        p={compact ? 'md' : 'xl'}
        radius="md"
        withBorder
        maw={compact ? '100%' : 580}
        w="100%"
        data-testid="crm-error-boundary"
        style={{
          backgroundColor: '#FFFFFF',
          borderColor: '#E2E8F0',
        }}
      >
        <Stack gap="md">
          <Group gap="sm" align="flex-start" wrap="nowrap">
            <ThemeIcon size={40} radius="md" color="red" variant="light" style={{ flexShrink: 0 }}>
              <AlertTriangle size={20} />
            </ThemeIcon>
            <Box style={{ minWidth: 0, flex: 1 }}>
              <Title order={compact ? 5 : 4} lh={1.25}>
                {sectionTitle
                  ? `Не удалось отобразить модуль «${sectionTitle}»`
                  : 'Произошла непредвиденная ошибка интерфейса'}
              </Title>
              <Text size="xs" c="dimmed" mt={4} lh={1.45}>
                Данные в базе и соседние разделы CRM в безопасности. Нажмите «Перезапустить раздел» или «Обновить экран» для восстановления без потери сессии.
              </Text>
            </Box>
          </Group>

          <Alert color="red" variant="light" radius="md" py="xs" px="sm">
            <Text size="xs" fw={600} style={{ wordBreak: 'break-word' }}>
              {this.state.errorMessage}
            </Text>
          </Alert>

          <Group gap="xs" wrap="wrap">
            {onRestartZone && (
              <Button
                size="sm"
                color="blue"
                leftSection={<RotateCcw size={15} />}
                onClick={this.handleRestartZoneClick}
              >
                Перезапустить раздел
              </Button>
            )}

            <Button
              size="sm"
              variant={onRestartZone ? 'light' : 'filled'}
              color="blue"
              leftSection={<RefreshCw size={15} />}
              onClick={this.handleRecover}
            >
              Обновить экран
            </Button>

            <Button
              size="sm"
              variant="light"
              color={this.state.copied ? 'teal' : 'gray'}
              leftSection={this.state.copied ? <Check size={15} /> : <Copy size={15} />}
              data-testid="copy-diagnostic-report-btn"
              onClick={() => void this.handleCopyError()}
            >
              {this.state.copied
                ? 'Скопировано'
                : onRestartZone
                  ? 'Скопировать диагностический отчёт'
                  : 'Скопировать текст ошибки'}
            </Button>

            <Tooltip
              disabled={tgConfigured}
              label="Укажите Bot Token и Chat ID владельца в «Настройки → Telegram»"
              withArrow
            >
              <Box component="span" style={{ display: 'inline-flex' }}>
                <Button
                  size="sm"
                  variant="light"
                  color={this.state.sentTelegram ? 'teal' : 'cyan'}
                  leftSection={this.state.sentTelegram ? <Check size={15} /> : <Send size={15} />}
                  loading={this.state.sendingTelegram}
                  disabled={!tgConfigured}
                  data-testid="send-diagnostic-telegram-btn"
                  onClick={() => void this.handleSendTelegramReport()}
                >
                  {this.state.sentTelegram
                    ? 'Отправлено в Telegram'
                    : 'Отправить отчёт в Telegram владельцу'}
                </Button>
              </Box>
            </Tooltip>

            {this.state.retryCount > 0 && (
              <Button
                size="sm"
                variant="subtle"
                color="gray"
                leftSection={<RotateCcw size={15} />}
                onClick={this.handleHardReload}
              >
                Перезагрузить вкладку
              </Button>
            )}
          </Group>

          {(this.state.errorStack || this.state.componentStack) && (
            <Box>
              <Button
                size="compact-xs"
                variant="subtle"
                color="gray"
                rightSection={
                  this.state.detailsOpened ? <ChevronUp size={13} /> : <ChevronDown size={13} />
                }
                onClick={() =>
                  this.setState((prev) => ({ detailsOpened: !prev.detailsOpened }))
                }
              >
                {this.state.detailsOpened
                  ? 'Скрыть технические детали'
                  : 'Показать технические детали'}
              </Button>
              <Collapse in={this.state.detailsOpened}>
                <Code
                  block
                  mt={6}
                  style={{
                    maxHeight: 180,
                    overflow: 'auto',
                    fontSize: 11,
                    backgroundColor: '#F8FAFC',
                    border: '1px solid #E2E8F0',
                  }}
                >
                  {this.buildDiagnosticReport()}
                </Code>
              </Collapse>
            </Box>
          )}
        </Stack>
      </Paper>
    );

    if (compact) {
      return card;
    }

    return (
      <Center py="xl" px="sm" mih={360}>
        {card}
      </Center>
    );
  }
}
