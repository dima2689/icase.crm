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
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { AlertTriangle, Check, ChevronDown, ChevronUp, Copy, RefreshCw, RotateCcw } from 'lucide-react';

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
  detailsOpened: boolean;
  retryCount: number;
}

async function copyTextSafe(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback на скрытый textarea ниже
    }
  }
  if (typeof document !== 'undefined') {
    try {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(textarea);
      return ok;
    } catch {
      return false;
    }
  }
  return false;
}

export class CrmErrorBoundary extends Component<CrmErrorBoundaryProps, CrmErrorBoundaryState> {
  public override state: CrmErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
    errorStack: '',
    componentStack: '',
    copied: false,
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
    };
  }

  public override componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error('[CrmErrorBoundary]', this.props.sectionTitle ?? 'CRM', error, info);
    this.setState({
      componentStack: info.componentStack ?? '',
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
        detailsOpened: false,
      });
    }
  }

  private buildDiagnosticReport(): string {
    const lines = [
      `Раздел: ${this.props.sectionTitle || 'iCase CRM'}`,
      `Время: ${new Date().toISOString()}`,
      `URL: ${typeof window !== 'undefined' ? window.location.href : '—'}`,
      `Ошибка: ${this.state.errorMessage}`,
    ];
    if (this.state.errorStack) {
      lines.push('', 'Stack:', this.state.errorStack.trim());
    }
    if (this.state.componentStack) {
      lines.push('', 'Component stack:', this.state.componentStack.trim());
    }
    return lines.join('\n');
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
    const ok = await copyTextSafe(report);
    if (ok) {
      this.setState({ copied: true });
      notifications.show({
        color: 'teal',
        title: 'Текст ошибки скопирован',
        message: 'Диагностический отчёт помещён в буфер обмена',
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

  public override render(): ReactNode {
    if (!this.state.hasError) {
      return <Fragment key={this.state.retryCount}>{this.props.children}</Fragment>;
    }

    const { compact = false, sectionTitle, onRestartZone } = this.props;
    const card = (
      <Paper
        p={compact ? 'md' : 'xl'}
        radius="md"
        withBorder
        maw={compact ? '100%' : 560}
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
              onClick={() => void this.handleCopyError()}
            >
              {this.state.copied ? 'Скопировано' : 'Скопировать текст ошибки'}
            </Button>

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
                {this.state.detailsOpened ? 'Скрыть технические детали' : 'Показать технические детали'}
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
