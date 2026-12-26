import { Badge, Box, Button, Group, Modal, Paper, Stack, Text } from '@mantine/core';
import { Download, ExternalLink, FileText, Printer } from 'lucide-react';
import { useResponsive } from '../hooks/useResponsive';
import {
  closeQuickPdfPreview,
  isMobilePrintEnvironment,
  printPdfBytesViaDesktopIframe,
  useQuickPrintPreviewState,
} from '../utils/directPdfPrint';

function formatKbSize(bytes: number): string {
  if (!bytes || bytes <= 0) return '';
  const kb = Math.max(1, Math.round(bytes / 1024));
  return `${kb} КБ`;
}

export function QuickPrintPreviewModal() {
  const { isMobile } = useResponsive();
  const preview = useQuickPrintPreviewState();
  const isMobileEnv = isMobile || isMobilePrintEnvironment();

  const handleOpenOrPrint = () => {
    if (!preview.blobUrl) return;
    if (!isMobileEnv && preview.pdfBytes) {
      void printPdfBytesViaDesktopIframe(preview.pdfBytes);
      return;
    }
    window.open(preview.blobUrl, '_blank', 'noopener,noreferrer');
  };

  const handleDownload = () => {
    if (!preview.blobUrl) return;
    const link = document.createElement('a');
    link.href = preview.blobUrl;
    link.download = preview.fileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <Modal
      opened={preview.opened && Boolean(preview.blobUrl)}
      onClose={closeQuickPdfPreview}
      closeOnClickOutside={false}
      centered
      fullScreen={isMobile}
      size={isMobile ? 'md' : 'xl'}
      zIndex={1200}
      radius="md"
      title={
        <Group gap="xs" wrap="nowrap">
          <FileText size={18} color="#2563EB" />
          <Text fw={700} size="sm" lineClamp={1}>
            {preview.title}
          </Text>
          {preview.sizeBytes > 0 && (
            <Badge size="xs" variant="light" color="blue" style={{ flexShrink: 0 }}>
              {formatKbSize(preview.sizeBytes)}
            </Badge>
          )}
        </Group>
      }
    >
      <Stack gap="sm">
        <Paper
          p="sm"
          radius="md"
          style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}
        >
          <Text size="xs" c="dimmed">
            Документ сформирован на месте. Открытая карточка и введённые данные на экране
            сохранены — после печати или скачивания просто закройте это окно.
          </Text>
        </Paper>

        {preview.blobUrl && !isMobileEnv && (
          <Box
            style={{
              height: '62vh',
              minHeight: 340,
              borderRadius: 8,
              overflow: 'hidden',
              border: '1px solid #E2E8F0',
              backgroundColor: '#F1F5F9',
            }}
          >
            <iframe
              src={preview.blobUrl}
              title={preview.title}
              style={{ width: '100%', height: '100%', border: 0 }}
            />
          </Box>
        )}

        <Stack gap="xs" className="crm-sticky-modal-footer">
          <Group grow={!isMobile} gap="xs" wrap="wrap">
            <Button
              color="blue"
              size="sm"
              fullWidth={isMobile}
              leftSection={isMobileEnv ? <ExternalLink size={16} /> : <Printer size={16} />}
              onClick={handleOpenOrPrint}
              data-testid="quick-print-open-btn"
            >
              Открыть PDF / Печать
            </Button>
            <Button
              variant="light"
              color="teal"
              size="sm"
              fullWidth={isMobile}
              leftSection={<Download size={16} />}
              onClick={handleDownload}
              data-testid="quick-print-download-btn"
            >
              Скачать PDF
            </Button>
            {preview.blobUrl && !isMobileEnv && (
              <Button
                component="a"
                href={preview.blobUrl}
                target="_blank"
                rel="noopener noreferrer"
                variant="default"
                size="sm"
                leftSection={<ExternalLink size={15} />}
              >
                В новой вкладке
              </Button>
            )}
          </Group>
          <Button variant="default" size="sm" fullWidth onClick={closeQuickPdfPreview}>
            Закрыть
          </Button>
        </Stack>
      </Stack>
    </Modal>
  );
}
