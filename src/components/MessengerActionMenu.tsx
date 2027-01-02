import { useEffect, useMemo, useState } from 'react';
import {
  ActionIcon,
  Badge,
  Box,
  Button,
  Collapse,
  Group,
  Modal,
  Paper,
  SegmentedControl,
  Stack,
  Text,
  Textarea,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { ExternalLink, MessageCircle, RotateCcw, Save, Send, Settings2 } from 'lucide-react';
import { DEFAULT_CRM_MODULE_CONFIG, useModuleConfig } from '../core/config';
import { useResponsive } from '../hooks/useResponsive';
import {
  buildTelegramPhoneLink,
  buildWhatsAppLink,
  copyTextToClipboardSafe,
  loadMessengerTemplates,
  normalizeMessengerPhone,
  renderMessengerTemplate,
  resetMessengerTemplates,
  saveMessengerTemplates,
  type MessengerTemplateId,
  type MessengerTemplateRecord,
  type MessengerTemplateVariables,
} from '../utils/messengerLinks';

export interface MessengerActionMenuProps {
  phone: string | null | undefined;
  context?: 'repair' | 'client' | 'preorder';
  defaultTemplateId?: MessengerTemplateId;
  variables: MessengerTemplateVariables;
}

export function MessengerActionMenu({
  phone,
  context = 'client',
  defaultTemplateId,
  variables,
}: MessengerActionMenuProps) {
  const { isMobile } = useResponsive();
  const { sectionConfig: repairsSectionCfg, setLogic } = useModuleConfig('repairs');
  const [opened, setOpened] = useState(false);
  const [preferredChannel, setPreferredChannel] = useState<'whatsapp' | 'telegram'>('whatsapp');
  const [templates, setTemplates] = useState<MessengerTemplateRecord[]>(() =>
    loadMessengerTemplates(),
  );

  const resolvedDefaultTemplate: MessengerTemplateId =
    defaultTemplateId ??
    (context === 'repair'
      ? 'repair_ready'
      : context === 'preorder'
        ? 'preorder_arrived'
        : 'general_client');

  const [selectedTemplateId, setSelectedTemplateId] =
    useState<MessengerTemplateId>(resolvedDefaultTemplate);
  const [previewText, setPreviewText] = useState('');
  const [templateEditorOpen, setTemplateEditorOpen] = useState(false);
  const [rawTemplateDraft, setRawTemplateDraft] = useState('');

  const normalizedPhone = useMemo(() => normalizeMessengerPhone(phone), [phone]);
  const isPhoneValid = Boolean(normalizedPhone);

  const effectiveTemplates = useMemo(() => {
    const statusTpl = repairsSectionCfg.logic.statusMessageTemplates;
    return templates.map((t) => {
      if (t.id === 'repair_ready' && statusTpl.ready.trim()) {
        return { ...t, body: statusTpl.ready };
      }
      if (t.id === 'repair_diag_approval' && statusTpl.awaitingApproval.trim()) {
        return { ...t, body: statusTpl.awaitingApproval };
      }
      if (t.id === 'repair_accepted' && statusTpl.accepted.trim()) {
        return { ...t, body: statusTpl.accepted };
      }
      return t;
    });
  }, [templates, repairsSectionCfg.logic.statusMessageTemplates]);

  const visibleTemplates = useMemo(() => {
    if (context === 'preorder') {
      return effectiveTemplates.filter(
        (t) => t.id === 'preorder_arrived' || t.id === 'general_client',
      );
    }
    if (context === 'repair') {
      return effectiveTemplates.filter((t) => t.id !== 'preorder_arrived');
    }
    return effectiveTemplates;
  }, [context, effectiveTemplates]);

  const applySelectedTemplate = (
    tplId: MessengerTemplateId,
    list: MessengerTemplateRecord[] = effectiveTemplates,
  ) => {
    const found = list.find((t) => t.id === tplId) ?? list[0];
    if (!found) return;
    setSelectedTemplateId(found.id);
    setRawTemplateDraft(found.body);
    setPreviewText(renderMessengerTemplate(found.body, variables));
  };

  useEffect(() => {
    if (!opened) return;
    const fresh = loadMessengerTemplates();
    setTemplates(fresh);
    setTemplateEditorOpen(false);
    const statusTpl = repairsSectionCfg.logic.statusMessageTemplates;
    const merged = fresh.map((t) => {
      if (t.id === 'repair_ready' && statusTpl.ready.trim()) return { ...t, body: statusTpl.ready };
      if (t.id === 'repair_diag_approval' && statusTpl.awaitingApproval.trim()) {
        return { ...t, body: statusTpl.awaitingApproval };
      }
      if (t.id === 'repair_accepted' && statusTpl.accepted.trim()) {
        return { ...t, body: statusTpl.accepted };
      }
      return t;
    });
    applySelectedTemplate(resolvedDefaultTemplate, merged);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened, resolvedDefaultTemplate, repairsSectionCfg.logic.statusMessageTemplates]);

  const openModalForChannel = (channel: 'whatsapp' | 'telegram') => {
    if (!isPhoneValid) {
      notifications.show({
        color: 'orange',
        title: 'Некорректный номер телефона',
        message: 'У клиента не указан действительный номер телефона для мессенджера',
      });
      return;
    }
    setPreferredChannel(channel);
    setOpened(true);
  };

  const handleSaveTemplatePreset = () => {
    const cleanDraft = rawTemplateDraft.trim();
    if (!cleanDraft) return;
    const updated = templates.map((t) =>
      t.id === selectedTemplateId ? { ...t, body: cleanDraft } : t,
    );
    saveMessengerTemplates(updated);
    setTemplates(updated);

    if (
      selectedTemplateId === 'repair_ready' ||
      selectedTemplateId === 'repair_diag_approval' ||
      selectedTemplateId === 'repair_accepted'
    ) {
      const prevStatusTpl = repairsSectionCfg.logic.statusMessageTemplates;
      setLogic('repairs', {
        statusMessageTemplates: {
          ...prevStatusTpl,
          ...(selectedTemplateId === 'repair_ready' ? { ready: cleanDraft } : {}),
          ...(selectedTemplateId === 'repair_diag_approval'
            ? { awaitingApproval: cleanDraft }
            : {}),
          ...(selectedTemplateId === 'repair_accepted' ? { accepted: cleanDraft } : {}),
        },
      });
    }

    setPreviewText(renderMessengerTemplate(cleanDraft, variables));
    setTemplateEditorOpen(false);
    notifications.show({
      color: 'teal',
      title: 'Шаблон сохранён',
      message: 'Текст шаблона обновлён в настройках раздела',
    });
  };

  const handleResetTemplates = () => {
    const defaults = resetMessengerTemplates();
    setTemplates(defaults);
    setLogic('repairs', {
      statusMessageTemplates: DEFAULT_CRM_MODULE_CONFIG.repairs.logic.statusMessageTemplates,
    });
    applySelectedTemplate(selectedTemplateId, defaults);
    setTemplateEditorOpen(false);
    notifications.show({
      color: 'blue',
      title: 'Шаблоны восстановлены',
      message: 'Возвращены стандартные тексты уведомлений WhatsApp / Telegram',
    });
  };

  const handleSendWhatsApp = () => {
    const url = buildWhatsAppLink(phone, previewText);
    if (!url) {
      notifications.show({
        color: 'orange',
        title: 'Номер телефона не распознан',
        message: 'Проверьте телефон клиента перед отправкой в WhatsApp',
      });
      return;
    }
    window.open(url, '_blank', 'noopener,noreferrer');
    setOpened(false);
  };

  const handleSendTelegram = async () => {
    const url = buildTelegramPhoneLink(phone);
    if (!url) {
      notifications.show({
        color: 'orange',
        title: 'Номер телефона не распознан',
        message: 'Проверьте телефон клиента перед открытием Telegram',
      });
      return;
    }
    await copyTextToClipboardSafe(previewText.trim());
    notifications.show({
      color: 'blue',
      title: 'Текст скопирован — вставьте в чат Telegram',
      message: `Открыт диалог +${normalizedPhone}. Нажмите Cmd+V / «Вставить» в чате.`,
    });
    window.open(url, '_blank', 'noopener,noreferrer');
    setOpened(false);
  };

  return (
    <>
      <Group gap={4} wrap="nowrap">
        <Tooltip
          label={
            isPhoneValid
              ? 'Написать клиенту в WhatsApp'
              : 'У клиента не указан корректный номер телефона'
          }
          withArrow
        >
          <Button
            type="button"
            size="compact-xs"
            variant="light"
            color="green"
            disabled={!isPhoneValid}
            leftSection={<MessageCircle size={12} />}
            aria-label="Уведомить в WhatsApp"
            onClick={(e) => {
              e.stopPropagation();
              openModalForChannel('whatsapp');
            }}
          >
            WhatsApp
          </Button>
        </Tooltip>

        <Tooltip
          label={
            isPhoneValid
              ? 'Написать клиенту в Telegram (текст копируется автоматически)'
              : 'У клиента не указан корректный номер телефона'
          }
          withArrow
        >
          <Button
            type="button"
            size="compact-xs"
            variant="light"
            color="blue"
            disabled={!isPhoneValid}
            leftSection={<Send size={12} />}
            aria-label="Уведомить в Telegram"
            onClick={(e) => {
              e.stopPropagation();
              openModalForChannel('telegram');
            }}
          >
            Telegram
          </Button>
        </Tooltip>
      </Group>

      <Modal
        closeOnClickOutside={false}
        opened={opened}
        onClose={() => setOpened(false)}
        fullScreen={isMobile}
        centered
        size="md"
        zIndex={360}
        title={
          <Group gap="xs" wrap="nowrap">
            {preferredChannel === 'whatsapp' ? (
              <MessageCircle size={18} color="#16A34A" />
            ) : (
              <Send size={18} color="#0284C7" />
            )}
            <Text fw={700} size="md">
              Уведомление клиенту
            </Text>
            {normalizedPhone && (
              <Badge size="sm" variant="light" color="gray" className="tabular-nums">
                +{normalizedPhone}
              </Badge>
            )}
          </Group>
        }
      >
        <Stack gap="sm">
          <Box>
            <Group justify="space-between" align="center" mb={6}>
              <Text size="xs" fw={600} c="dimmed">
                Шаблон сообщения
              </Text>
              <Group gap={4}>
                <Tooltip label="Настроить шаблон по умолчанию">
                  <ActionIcon
                    type="button"
                    size="xs"
                    variant={templateEditorOpen ? 'light' : 'subtle'}
                    color="blue"
                    aria-label="Настроить текст шаблона"
                    onClick={() => setTemplateEditorOpen((prev) => !prev)}
                  >
                    <Settings2 size={13} />
                  </ActionIcon>
                </Tooltip>
                <Tooltip label="Сбросить все шаблоны к заводским">
                  <ActionIcon
                    type="button"
                    size="xs"
                    variant="subtle"
                    color="gray"
                    aria-label="Сбросить шаблоны сообщений"
                    onClick={handleResetTemplates}
                  >
                    <RotateCcw size={13} />
                  </ActionIcon>
                </Tooltip>
              </Group>
            </Group>

            <SegmentedControl
              fullWidth
              size="xs"
              radius="md"
              color="blue"
              value={selectedTemplateId}
              onChange={(val) => applySelectedTemplate(val as MessengerTemplateId)}
              data={visibleTemplates.map((tpl) => ({
                value: String(tpl.id),
                label:
                  tpl.id === 'repair_accepted'
                    ? 'Принят'
                    : tpl.id === 'repair_ready'
                      ? 'Ремонт готов'
                      : tpl.id === 'repair_diag_approval'
                        ? 'Согласование'
                        : tpl.id === 'preorder_arrived'
                          ? 'Предзаказ приехал'
                          : 'Общее',
              }))}
            />
          </Box>

          <Collapse in={templateEditorOpen}>
            <Paper p="xs" style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}>
              <Stack gap={6}>
                <Text size="11px" c="dimmed">
                  Переменные: <code>{'{name}'}</code>, <code>{'{device}'}</code>,{' '}
                  <code>{'{orderNum}'}</code>, <code>{'{amount}'}</code>,{' '}
                  <code>{'{store}'}</code>
                </Text>
                <Textarea
                  size="xs"
                  autosize
                  minRows={2}
                  maxRows={5}
                  label="Шаблон по умолчанию"
                  value={rawTemplateDraft}
                  onChange={(e) => setRawTemplateDraft(e.currentTarget.value)}
                />
                <Group justify="flex-end">
                  <Button
                    type="button"
                    size="compact-xs"
                    color="teal"
                    leftSection={<Save size={12} />}
                    onClick={handleSaveTemplatePreset}
                  >
                    Сохранить шаблон
                  </Button>
                </Group>
              </Stack>
            </Paper>
          </Collapse>

          <Textarea
            label="Превью текста перед отправкой"
            description="Вы можете дополнить или изменить текст для этого клиента перед отправкой"
            autosize
            minRows={4}
            maxRows={8}
            value={previewText}
            onChange={(e) => setPreviewText(e.currentTarget.value)}
          />

          <Box className="crm-sticky-modal-footer">
            <Stack gap="xs">
              <Group grow gap="xs" wrap={isMobile ? 'wrap' : 'nowrap'}>
                <Button
                  type="button"
                  color="green"
                  variant={preferredChannel === 'whatsapp' ? 'filled' : 'light'}
                  leftSection={<MessageCircle size={16} />}
                  rightSection={<ExternalLink size={13} />}
                  onClick={handleSendWhatsApp}
                  mih={42}
                >
                  Отправить в WhatsApp
                </Button>

                <Button
                  type="button"
                  color="blue"
                  variant={preferredChannel === 'telegram' ? 'filled' : 'light'}
                  leftSection={<Send size={16} />}
                  rightSection={<ExternalLink size={13} />}
                  onClick={() => void handleSendTelegram()}
                  mih={42}
                >
                  Открыть Telegram
                </Button>
              </Group>
            </Stack>
          </Box>
        </Stack>
      </Modal>
    </>
  );
}
