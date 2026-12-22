import { useEffect, useState } from 'react';
import {
  Alert,
  Badge,
  Box,
  Button,
  Group,
  Paper,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Text,
  TextInput,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  CheckCircle2,
  Globe,
  Info,
  Printer,
  RefreshCw,
  Tag,
  WifiOff,
} from 'lucide-react';
import { DEFAULT_SAMPLE_DATA } from '../../features/printing/presets';
import { printByTemplateType } from '../../features/printing/printEngine';
import {
  connectQz,
  getPrinters,
  loadQzSettings,
  resolvePreferredPriceTagFormat,
  saveQzSettings,
} from '../../features/printing/qzService';
import type {
  PriceTagPreferredFormat,
  PrintTemplateType,
  QzRoutingSettings,
} from '../../features/printing/types';
import { useResponsive } from '../../hooks/useResponsive';

export function QzSettingsTab() {
  const { isMobile } = useResponsive();
  const [settings, setSettings] = useState<QzRoutingSettings>(() => loadQzSettings());
  const [connected, setConnected] = useState<boolean>(false);
  const [checking, setChecking] = useState<boolean>(false);
  const [printers, setPrinters] = useState<string[]>([]);
  const [testingType, setTestingType] = useState<PrintTemplateType | null>(null);

  const refreshQz = async (silent = false) => {
    setChecking(true);
    try {
      const ok = await connectQz();
      setConnected(ok);
      if (ok) {
        const list = await getPrinters();
        setPrinters(list);
        if (!silent) {
          notifications.show({
            color: 'teal',
            title: 'QZ Tray подключён',
            message: `Найдено принтеров в системе: ${list.length}`,
          });
        }
      } else {
        setPrinters([]);
        if (!silent) {
          notifications.show({
            color: 'yellow',
            title: 'QZ Tray не найден',
            message: 'Будет автоматически использоваться печать через браузер (скрытый iframe).',
          });
        }
      }
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    void refreshQz(true);
  }, []);

  const updateSettings = (patch: Partial<QzRoutingSettings>) => {
    setSettings((prev) => {
      const next: QzRoutingSettings = {
        enabled: patch.enabled !== undefined ? patch.enabled : prev.enabled,
        printers: patch.printers ? { ...prev.printers, ...patch.printers } : { ...prev.printers },
        priceTagFormat:
          patch.priceTagFormat !== undefined ? patch.priceTagFormat : prev.priceTagFormat,
        siteUrl: patch.siteUrl !== undefined ? patch.siteUrl : prev.siteUrl,
      };
      return saveQzSettings(next);
    });
  };

  const selectOptions = (currentValue: string) => {
    const unique = new Set<string>(printers);
    if (currentValue) unique.add(currentValue);
    return Array.from(unique).map((name) => ({ value: name, label: name }));
  };

  const handleTest = async (type: PrintTemplateType) => {
    setTestingType(type);
    try {
      await printByTemplateType(type, [DEFAULT_SAMPLE_DATA]);
    } catch {
      // уведомление уже показано printDocuments
    } finally {
      setTestingType(null);
    }
  };

  const activePriceTagFormat = resolvePreferredPriceTagFormat(settings);

  const routes: Array<{ type: PrintTemplateType; title: string; badge: string; hint: string }> = [
    {
      type: 'label',
      title: 'Термопринтер (этикетки IMEI)',
      badge: '58×40 мм',
      hint: 'Термоэтикетки со штрихкодом и пакетная печать при приёмке',
    },
    {
      type: 'price_tag',
      title: 'Принтер ценников',
      badge: activePriceTagFormat === 'thermal' ? '58×40 мм' : '75×120 · А4',
      hint: 'Термоценники 58×40 мм или витринные карточки 75×120 мм',
    },
    {
      type: 'receipt',
      title: 'Чековый принтер (лента 80 мм)',
      badge: '80×150 мм',
      hint: 'Товарные чеки и распечатки на чековой ленте',
    },
    {
      type: 'document',
      title: 'Принтер документов (А4)',
      badge: '210×297 мм',
      hint: 'Гарантийные талоны, сетки ценников А4 и акты приёма в ремонт',
    },
  ];

  return (
    <Stack gap="md">
      <Paper p="md" style={{ border: '1px solid #E2E8F0', backgroundColor: '#FFFFFF' }}>
        <Stack gap="md">
          <Group justify="space-between" align="flex-start" wrap="wrap" gap="sm">
            <Box style={{ minWidth: 0, flex: '1 1 240px' }}>
              <Group gap="xs" align="center" wrap="wrap">
                <Tag size={18} color="#0D9488" />
                <Text fw={700} size="md">
                  Автоподбор ценников на Складе (Новая техника / Б/У)
                </Text>
              </Group>
              <Text size="xs" c="dimmed" mt={4}>
                При нажатии «Печать ценника» система автоматически выбирает шаблон «Новая техника»
                или «Б/У техника» в указанном ниже формате (с возможностью переключить в 1 клик).
              </Text>
            </Box>
          </Group>

          <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
            <Box>
              <Text size="xs" fw={600} mb={6}>
                Формат ценников по умолчанию
              </Text>
              <SegmentedControl
                fullWidth
                size="sm"
                value={activePriceTagFormat}
                onChange={(val) =>
                  updateSettings({ priceTagFormat: val as PriceTagPreferredFormat })
                }
                data={[
                  {
                    value: 'showcase',
                    label: 'Витринный 75×120 (А4)',
                  },
                  {
                    value: 'thermal',
                    label: 'Термоценник 58×40 (Ч/Б)',
                  },
                ]}
              />
            </Box>

            <TextInput
              label="URL сайта магазина для QR-кода на ценниках (необязательно)"
              placeholder="Например: https://icase52.ru"
              leftSection={<Globe size={15} />}
              value={settings.siteUrl ?? ''}
              onChange={(e) => updateSettings({ siteUrl: e.currentTarget.value })}
              description="Если заполнено — QR ведёт на поиск IMEI/SKU на сайте; если пусто — кодирует сам IMEI/SKU."
            />
          </SimpleGrid>
        </Stack>
      </Paper>

      <Paper p="md" style={{ border: '1px solid #E2E8F0', backgroundColor: '#FFFFFF' }}>
        <Group justify="space-between" align="center" wrap="wrap" gap="sm">
          <Box style={{ minWidth: 0, flex: '1 1 240px' }}>
            <Group gap="xs" align="center" wrap="wrap">
              <Text fw={700} size="md">
                Прямая печать через QZ Tray
              </Text>
              <Badge
                color={connected ? 'teal' : 'gray'}
                variant="light"
                leftSection={connected ? <CheckCircle2 size={12} /> : <WifiOff size={12} />}
              >
                {connected ? 'Подключён' : 'Не найден'}
              </Badge>
            </Group>
            <Text size="xs" c="dimmed" mt={4}>
              Отправляет этикетки, ценники и А4-документы сразу на назначенный принтер без
              диалогового окна браузера.
            </Text>
          </Box>

          <Button
            variant="default"
            size="sm"
            className="crm-touch-btn"
            fullWidth={isMobile}
            leftSection={<RefreshCw size={15} />}
            loading={checking}
            onClick={() => void refreshQz(false)}
          >
            Обновить список принтеров
          </Button>
        </Group>

        <Box mt="md">
          <Switch
            size="md"
            color="teal"
            checked={settings.enabled}
            onChange={(e) => updateSettings({ enabled: e.currentTarget.checked })}
            label="Использовать прямую печать QZ Tray"
            description="Если QZ Tray не запущен или принтер не выбран, печать автоматически откроется через скрытый iframe браузера."
          />
        </Box>
      </Paper>

      {!connected && (
        <Alert
          color="blue"
          variant="light"
          icon={<Info size={16} />}
          title="Резервный режим печати активен"
        >
          Агент QZ Tray сейчас не обнаружен на этом устройстве. Все кнопки печати в Складе,
          Приёмке, Ремонтах и POS-кассе работают штатно через встроенный PDF-генератор и диалог
          печати браузера.
        </Alert>
      )}

      <SimpleGrid cols={{ base: 1, sm: 2, lg: 4 }} spacing="md">
        {routes.map((route) => {
          const selectedPrinter = settings.printers[route.type];
          return (
            <Paper
              key={route.type}
              p="md"
              radius="md"
              style={{
                border: '1px solid #E2E8F0',
                backgroundColor: '#FFFFFF',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                gap: 12,
              }}
            >
              <Stack gap="xs">
                <Group justify="space-between" align="flex-start" gap="xs" wrap="wrap">
                  <Text fw={700} size="sm">
                    {route.title}
                  </Text>
                  <Badge size="xs" variant="outline" color="gray" className="tabular-nums">
                    {route.badge}
                  </Badge>
                </Group>

                <Text size="xs" c="dimmed">
                  {route.hint}
                </Text>

                <Select
                  label="Назначенный принтер"
                  placeholder={
                    printers.length > 0
                      ? 'Выберите принтер из списка'
                      : 'Печать через браузер'
                  }
                  clearable
                  searchable
                  data={selectOptions(selectedPrinter)}
                  value={selectedPrinter || null}
                  onChange={(val) =>
                    updateSettings({
                      printers: {
                        ...settings.printers,
                        [route.type]: val || '',
                      },
                    })
                  }
                />
              </Stack>

              <Button
                variant="light"
                color="blue"
                size="sm"
                fullWidth
                className="crm-touch-btn"
                leftSection={<Printer size={15} />}
                loading={testingType === route.type}
                onClick={() => void handleTest(route.type)}
              >
                Тест печати
              </Button>
            </Paper>
          );
        })}
      </SimpleGrid>
    </Stack>
  );
}
