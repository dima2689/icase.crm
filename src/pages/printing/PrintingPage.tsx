import { lazyWithRetry } from '../../utils/lazyWithRetry';
import { Suspense, useEffect, useState } from 'react';
import {
  Badge,
  Box,
  Button,
  Center,
  Group,
  Loader,
  Paper,
  Skeleton,
  Stack,
  Tabs,
  Text,
  Title,
} from '@mantine/core';
import { ArrowLeft, LayoutTemplate, PenTool, Printer, Settings2 } from 'lucide-react';
import { usePrintTemplates } from '../../api/printTemplates';
import type { StaffProfile, StorePoint } from '../../api/types';
import { RequirePermission, usePermissions } from '../../auth/permissions';
import { SectionSettingsButton } from '../../core/ui';
import { CrmErrorBoundary } from '../../components/CrmErrorBoundary';
import { usePersistedState } from '../../hooks/usePersistedState';
import { navigateBack } from '../../hooks/useUrlEntityId';
import type { PrintTemplateRecord } from '../../services/printing/types';
import { QzSettingsTab } from '../../components/printing/QzSettingsTab';
import { TemplateLibraryTab } from './TemplateLibraryTab';

const LazyTemplateDesignerTab = lazyWithRetry(() =>
  import('./TemplateDesignerTab').then((m) => ({ default: m.TemplateDesignerTab })),
);

export interface PrintingPageProps {
  staff?: StaffProfile | null;
  currentStore?: StorePoint | null;
  onNavigateBack?: () => void;
}

export function PrintingPage({
  staff = null,
  currentStore = null,
  onNavigateBack,
}: PrintingPageProps) {
  const { canEditPrintTemplates } = usePermissions();
  const templatesQuery = usePrintTemplates();
  const templates = templatesQuery.data ?? [];

  const [activeTab, setActiveTab] = usePersistedState<string>('crm_page_print_tab', 'library');
  const [editingTemplate, setEditingTemplate] = useState<PrintTemplateRecord | null>(null);

  useEffect(() => {
    if (!editingTemplate && templates.length > 0) {
      setEditingTemplate(templates[0]);
      return;
    }
    if (editingTemplate && templates.length > 0) {
      const refreshed = templates.find((t) => t.id === editingTemplate.id);
      if (!refreshed) {
        setEditingTemplate(templates[0]);
      }
    }
  }, [templates, editingTemplate]);

  useEffect(() => {
    if (!canEditPrintTemplates && activeTab === 'designer') {
      setActiveTab('library');
    }
  }, [canEditPrintTemplates, activeTab]);

  const handleOpenEditor = (tpl: PrintTemplateRecord) => {
    if (!canEditPrintTemplates) return;
    setEditingTemplate(tpl);
    setActiveTab('designer');
  };

  const handleBack = () => {
    navigateBack(onNavigateBack);
  };

  return (
    <Stack gap="sm" className="crm-page-shell">
      {activeTab !== 'designer' && (
        <Paper p="md" radius="md" style={{ border: '1px solid #E2E8F0', backgroundColor: '#FFFFFF' }}>
          <Group justify="space-between" align="center" wrap="wrap" gap="sm">
            <Box style={{ minWidth: 0, flex: '1 1 280px' }}>
              <Group gap="xs" align="center" wrap="wrap">
                <Printer size={22} color="#2563EB" />
                <Title order={3}>Редактор шаблонов печати</Title>
                <Badge variant="light" color="blue" className="tabular-nums">
                  Конструктор макетов
                </Badge>
              </Group>
              <Text size="xs" c="dimmed" mt={4}>
                Визуальный редактор ценников, термоэтикеток IMEI, товарных чеков, бланков предзаказа,
                гарантийных талонов и договоров с печатью на термопринтер или сеткой на А4.
              </Text>
            </Box>

            <Group gap="xs" wrap="nowrap">
              {onNavigateBack && (
                <Button
                  variant="default"
                  size="sm"
                  leftSection={<ArrowLeft size={16} />}
                  onClick={handleBack}
                  data-testid="printing-back-btn"
                >
                  Назад
                </Button>
              )}
              <SectionSettingsButton section="print" />
            </Group>
          </Group>
        </Paper>
      )}

      <Tabs
        value={activeTab}
        onChange={(v) => setActiveTab(v || 'library')}
        variant="outline"
        radius="md"
        keepMounted={false}
      >
        <Group justify="space-between" align="center" wrap="wrap" gap="xs" mb="sm">
          <Box className="crm-scroll-strip" style={{ flex: '1 1 auto', minWidth: 0 }}>
            <Tabs.List style={{ flexWrap: 'nowrap' }}>
              <Tabs.Tab value="library" leftSection={<LayoutTemplate size={15} />}>
                Библиотека шаблонов
              </Tabs.Tab>
              <RequirePermission permission="canEditPrintTemplates">
                <Tabs.Tab value="designer" leftSection={<PenTool size={15} />}>
                  Визуальный конструктор
                </Tabs.Tab>
              </RequirePermission>
              <Tabs.Tab value="qz" leftSection={<Settings2 size={15} />}>
                Подключение принтеров
              </Tabs.Tab>
            </Tabs.List>
          </Box>

          {activeTab === 'designer' && onNavigateBack && (
            <Button
              variant="default"
              size="xs"
              leftSection={<ArrowLeft size={14} />}
              onClick={handleBack}
              data-testid="printing-designer-back-btn"
            >
              Назад
            </Button>
          )}
        </Group>

        <Tabs.Panel value="library">
          {templatesQuery.isLoading ? (
            <Stack gap="sm">
              <Skeleton height={88} radius="md" />
              <Skeleton height={88} radius="md" />
              <Skeleton height={88} radius="md" />
            </Stack>
          ) : (
            <TemplateLibraryTab templates={templates} onEditTemplate={handleOpenEditor} />
          )}
        </Tabs.Panel>

        <RequirePermission permission="canEditPrintTemplates">
          <Tabs.Panel value="designer">
            {editingTemplate ? (
              <CrmErrorBoundary
                compact
                resetKey={editingTemplate.id}
                sectionTitle="Визуальный конструктор pdfme"
              >
                <Suspense
                  fallback={
                    <Paper
                      p="xl"
                      radius="md"
                      withBorder
                      style={{ backgroundColor: '#FFFFFF', borderColor: '#E2E8F0' }}
                    >
                      <Center mih={320}>
                        <Stack align="center" gap="xs">
                          <Loader color="blue" size="md" />
                          <Text size="sm" c="dimmed">
                            Загружаем визуальный редактор шаблонов pdfme…
                          </Text>
                        </Stack>
                      </Center>
                    </Paper>
                  }
                >
                  <LazyTemplateDesignerTab
                    templateRecord={editingTemplate}
                    templates={templates}
                    staff={staff}
                    currentStore={currentStore}
                    isActive={activeTab === 'designer'}
                    onSelectTemplate={(tpl) => setEditingTemplate(tpl)}
                    onSaved={(updated) => setEditingTemplate(updated)}
                  />
                </Suspense>
              </CrmErrorBoundary>
            ) : (
              <Paper p="lg" radius="md" style={{ border: '1px solid #E2E8F0', backgroundColor: '#FFFFFF' }}>
                <Text size="sm" c="dimmed">
                  Выберите шаблон в библиотеке, чтобы открыть его в визуальном конструкторе.
                </Text>
              </Paper>
            )}
          </Tabs.Panel>
        </RequirePermission>

        <Tabs.Panel value="qz">
          <QzSettingsTab />
        </Tabs.Panel>
      </Tabs>
    </Stack>
  );
}
