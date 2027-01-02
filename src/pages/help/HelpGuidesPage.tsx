import { useEffect, useMemo, useState } from 'react';
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Divider,
  Group,
  Kbd,
  Paper,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
  TextInput,
  ThemeIcon,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Edit3,
  Keyboard,
  Lightbulb,
  Save,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import type { AppSectionKey, StaffProfile } from '../../api/types';
import { usePermissions } from '../../auth/permissions';
import {
  SECTION_GUIDES,
  useSectionGuideNotes,
  type GuideTargetSection,
  type SectionGuideDefinition,
} from '../../core/config';
import { HorizontalPillBar } from '../../core/ui';
import { recordStaffAudit } from '../../core/telemetry';
import { useResponsive } from '../../hooks/useResponsive';

export interface HelpGuidesPageProps {
  staff: StaffProfile;
  focusSection?: GuideTargetSection | null;
  onConsumeFocusSection?: () => void;
  onNavigateToSection: (section: AppSectionKey) => void;
}

export function HelpGuidesPage({
  staff,
  focusSection,
  onConsumeFocusSection,
  onNavigateToSection,
}: HelpGuidesPageProps) {
  const { isMobile } = useResponsive();
  const perms = usePermissions(staff);
  const { notes, updateNote } = useSectionGuideNotes();

  const accessibleGuides = useMemo<SectionGuideDefinition[]>(
    () => SECTION_GUIDES.filter((g) => perms.canAccessSection(g.section)),
    [perms],
  );

  const [selectedSection, setSelectedSection] = useState<GuideTargetSection>(
    () => focusSection ?? accessibleGuides[0]?.section ?? 'pos',
  );
  const [search, setSearch] = useState('');
  const [editingNote, setEditingNote] = useState(false);
  const [noteDraft, setNoteDraft] = useState('');

  useEffect(() => {
    if (focusSection && accessibleGuides.some((g) => g.section === focusSection)) {
      setSelectedSection(focusSection);
      setSearch('');
      onConsumeFocusSection?.();
    }
  }, [focusSection, accessibleGuides, onConsumeFocusSection]);

  const filteredGuides = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return accessibleGuides;
    return accessibleGuides.filter((g) => {
      const customNote = (notes[g.section] ?? '').toLowerCase();
      return (
        g.title.toLowerCase().includes(q) ||
        g.summary.toLowerCase().includes(q) ||
        customNote.includes(q) ||
        g.steps.some(
          (st) => st.title.toLowerCase().includes(q) || st.text.toLowerCase().includes(q),
        ) ||
        g.tips.some((tip) => tip.toLowerCase().includes(q))
      );
    });
  }, [accessibleGuides, search, notes]);

  const activeGuide = useMemo(() => {
    return (
      filteredGuides.find((g) => g.section === selectedSection) ??
      filteredGuides[0] ??
      accessibleGuides[0] ??
      null
    );
  }, [filteredGuides, selectedSection, accessibleGuides]);

  useEffect(() => {
    setEditingNote(false);
    setNoteDraft(activeGuide ? notes[activeGuide.section] ?? '' : '');
  }, [activeGuide, notes]);

  const pillItems = useMemo(
    () =>
      filteredGuides.map((g) => ({
        value: g.section,
        label: g.title,
      })),
    [filteredGuides],
  );

  const handleSaveNote = () => {
    if (!activeGuide) return;
    updateNote(activeGuide.section, noteDraft);
    setEditingNote(false);
    recordStaffAudit({
      actorName: staff.fullName || staff.email,
      actorRole: perms.roleLabel,
      category: 'module_config',
      summary: `Обновлён внутренний регламент магазина для раздела «${activeGuide.title}»`,
    });
    notifications.show({
      color: 'teal',
      title: 'Регламент сохранён',
      message: 'При нажатии «Опубликовать на все кассы» он обновится на всех терминалах',
    });
  };

  return (
    <Stack gap="md" className="crm-page-shell" data-testid="help-guides-page">
      {/* Шапка базы знаний */}
      <Paper p="md" withBorder radius="md" style={{ borderColor: '#E2E8F0', backgroundColor: '#FFFFFF' }}>
        <Stack gap="sm">
          <Group justify="space-between" align="center" wrap="wrap" gap="sm">
            <Box>
              <Group gap="xs" align="center" wrap="wrap">
                <ThemeIcon size={32} radius="md" variant="light" color="blue">
                  <BookOpen size={18} />
                </ThemeIcon>
                <Title order={3}>Инструкции и регламенты работы</Title>
                <Badge variant="light" color="blue" className="tabular-nums">
                  {accessibleGuides.length} разделов
                </Badge>
              </Group>
              <Text size="xs" c="dimmed" mt={4}>
                Пошаговые памятки для сотрудников по каждому разделу iCase CRM, горячие клавиши и внутренние правила вашего магазина.
              </Text>
            </Box>

            <Group gap={6} visibleFrom="sm">
              <Keyboard size={15} color="#64748B" />
              <Text size="xs" c="dimmed">
                Поиск: <Kbd size="xs">Ctrl+K</Kbd> · Сканер POS: <Kbd size="xs">F2</Kbd> · Гарантия: <Kbd size="xs">F9</Kbd>
              </Text>
            </Group>
          </Group>

          <TextInput
            size="sm"
            placeholder="Поиск по инструкциям: например, IMEI, Trade-In, возврат, ценник, переоценка, смена…"
            leftSection={<Search size={16} color="#2563EB" />}
            data-testid="help-guides-search-input"
            rightSection={
              search ? (
                <ActionIcon
                  size="sm"
                  variant="subtle"
                  onClick={() => setSearch('')}
                  aria-label="Очистить поиск по инструкциям"
                >
                  <X size={14} />
                </ActionIcon>
              ) : null
            }
            value={search}
            onChange={(e) => setSearch(e.currentTarget.value)}
          />

          {isMobile && pillItems.length > 0 && (
            <HorizontalPillBar
              items={pillItems}
              value={activeGuide?.section ?? 'pos'}
              onChange={(val) => setSelectedSection((val as GuideTargetSection) || 'pos')}
              ariaLabel="Выбор раздела инструкции"
              data-testid="help-guides-mobile-pills"
            />
          )}
        </Stack>
      </Paper>

      {filteredGuides.length === 0 || !activeGuide ? (
        <Paper p="xl" withBorder radius="md" style={{ borderColor: '#E2E8F0', backgroundColor: '#FFFFFF' }}>
          <Stack align="center" gap="xs">
            <BookOpen size={32} color="#94A3B8" />
            <Text fw={600} size="sm">
              По запросу «{search}» инструкции не найдены
            </Text>
            <Button size="xs" variant="light" onClick={() => setSearch('')}>
              Показать все разделы
            </Button>
          </Stack>
        </Paper>
      ) : (
        <Box
          style={{
            display: 'grid',
            gridTemplateColumns: isMobile ? '1fr' : '270px minmax(0, 1fr)',
            gap: 16,
            alignItems: 'start',
          }}
        >
          {/* Левый список разделов на ПК */}
          {!isMobile && (
            <Paper
              p="xs"
              withBorder
              radius="md"
              style={{ borderColor: '#E2E8F0', backgroundColor: '#FFFFFF' }}
              data-testid="help-guides-section-list"
            >
              <Stack gap={4}>
                {filteredGuides.map((guide, index) => {
                  const isActive = guide.section === activeGuide.section;
                  const hasCustomNote = Boolean(notes[guide.section]);
                  return (
                    <Button
                      key={guide.section}
                      type="button"
                      size="sm"
                      justify="space-between"
                      variant={isActive ? 'light' : 'subtle'}
                      color={isActive ? 'blue' : 'gray'}
                      data-testid={`help-section-tab-${guide.section}`}
                      rightSection={
                        hasCustomNote ? (
                          <Badge size="xs" color="teal" variant="dot">
                            Регламент
                          </Badge>
                        ) : undefined
                      }
                      onClick={() => setSelectedSection(guide.section)}
                      styles={{
                        inner: { justifyContent: 'space-between', width: '100%' },
                        label: { fontWeight: isActive ? 700 : 500, textAlign: 'left' },
                      }}
                    >
                      {index + 1}. {guide.title}
                    </Button>
                  );
                })}
              </Stack>
            </Paper>
          )}

          {/* Правая карточка выбранного раздела */}
          <Paper
            p="lg"
            withBorder
            radius="md"
            style={{ borderColor: '#E2E8F0', backgroundColor: '#FFFFFF' }}
            data-testid={`help-guide-content-${activeGuide.section}`}
          >
            <Stack gap="md">
              <Group justify="space-between" align="flex-start" wrap="wrap" gap="sm">
                <Box style={{ flex: '1 1 280px', minWidth: 0 }}>
                  <Title order={4}>{activeGuide.title}</Title>
                  <Text size="sm" c="dimmed" mt={4}>
                    {activeGuide.summary}
                  </Text>
                </Box>

                <Button
                  type="button"
                  size="xs"
                  color="blue"
                  variant="light"
                  rightSection={<ArrowRight size={14} />}
                  data-testid={`help-open-section-btn-${activeGuide.section}`}
                  onClick={() => onNavigateToSection(activeGuide.section)}
                >
                  Открыть раздел
                </Button>
              </Group>

              {activeGuide.hotkeys && activeGuide.hotkeys.length > 0 && (
                <Group gap="xs" wrap="wrap">
                  {activeGuide.hotkeys.map((hk) => (
                    <Badge key={hk} size="sm" variant="outline" color="indigo">
                      {hk}
                    </Badge>
                  ))}
                </Group>
              )}

              <Divider color="#E2E8F0" />

              {/* Пошаговая инструкция */}
              <Box>
                <Text size="xs" fw={700} tt="uppercase" c="dimmed" mb="xs">
                  Пошаговый порядок действий
                </Text>
                <SimpleGrid cols={{ base: 1, md: 2 }} spacing="sm">
                  {activeGuide.steps.map((step) => (
                    <Paper
                      key={step.title}
                      p="sm"
                      radius="md"
                      withBorder
                      style={{ borderColor: '#E2E8F0', backgroundColor: '#F8FAFC' }}
                    >
                      <Group gap={6} align="center" mb={4} wrap="nowrap">
                        <CheckCircle2 size={15} color="#2563EB" style={{ flexShrink: 0 }} />
                        <Text size="sm" fw={700}>
                          {step.title}
                        </Text>
                      </Group>
                      <Text size="xs" c="#334155" lh={1.5}>
                        {step.text}
                      </Text>
                    </Paper>
                  ))}
                </SimpleGrid>
              </Box>

              {/* Полезные советы и защита от ошибок */}
              {activeGuide.tips.length > 0 && (
                <Alert
                  color="blue"
                  variant="light"
                  radius="md"
                  icon={<Lightbulb size={16} />}
                  title="Важные правила и подсказки"
                >
                  <Stack gap={4}>
                    {activeGuide.tips.map((tip) => (
                      <Text key={tip} size="xs" lh={1.45}>
                        • {tip}
                      </Text>
                    ))}
                  </Stack>
                </Alert>
              )}

              {/* Внутренний регламент магазина (редактируется владельцем без кода) */}
              {(Boolean(notes[activeGuide.section]) || perms.canManageSettings) && (
                <Paper
                  p="sm"
                  radius="md"
                  withBorder
                  data-testid="help-custom-store-note-card"
                  style={{
                    borderColor: '#99F6E4',
                    backgroundColor: '#F0FDFA',
                  }}
                >
                  <Stack gap="xs">
                    <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                      <Group gap={6} align="center">
                        <Sparkles size={15} color="#0D9488" />
                        <Text size="xs" fw={700} c="#0F172A">
                          Внутренний регламент вашего магазина по разделу «{activeGuide.title}»
                        </Text>
                      </Group>

                      {perms.canManageSettings && !editingNote && (
                        <Button
                          type="button"
                          size="compact-xs"
                          variant="subtle"
                          color="teal"
                          leftSection={<Edit3 size={12} />}
                          data-testid="help-edit-store-note-btn"
                          onClick={() => {
                            setNoteDraft(notes[activeGuide.section] ?? '');
                            setEditingNote(true);
                          }}
                        >
                          {notes[activeGuide.section] ? 'Изменить регламент' : '+ Добавить регламент'}
                        </Button>
                      )}
                    </Group>

                    {editingNote ? (
                      <Stack gap="xs">
                        <Textarea
                          size="xs"
                          minRows={3}
                          autosize
                          placeholder="Напишите внутренние правила для продавцов и мастеров по этому разделу…"
                          value={noteDraft}
                          data-testid="help-store-note-textarea"
                          onChange={(e) => setNoteDraft(e.currentTarget.value)}
                        />
                        <Group justify="flex-end" gap="xs">
                          <Button
                            type="button"
                            size="compact-xs"
                            variant="default"
                            onClick={() => {
                              setEditingNote(false);
                              setNoteDraft(notes[activeGuide.section] ?? '');
                            }}
                          >
                            Отмена
                          </Button>
                          <Button
                            type="button"
                            size="compact-xs"
                            color="teal"
                            leftSection={<Save size={12} />}
                            data-testid="help-save-store-note-btn"
                            onClick={handleSaveNote}
                          >
                            Сохранить
                          </Button>
                        </Group>
                      </Stack>
                    ) : notes[activeGuide.section] ? (
                      <Text size="xs" style={{ whiteSpace: 'pre-wrap' }} lh={1.5}>
                        {notes[activeGuide.section]}
                      </Text>
                    ) : (
                      <Text size="xs" c="dimmed">
                        Здесь можно записать собственные правила и стандарты обслуживания вашего магазина для этого раздела.
                      </Text>
                    )}
                  </Stack>
                </Paper>
              )}
            </Stack>
          </Paper>
        </Box>
      )}
    </Stack>
  );
}
