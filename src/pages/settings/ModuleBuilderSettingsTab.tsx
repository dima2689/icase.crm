import { useMemo, useState } from 'react';
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Checkbox,
  Divider,
  Group,
  Paper,
  SimpleGrid,
  Stack,
  Switch,
  Text,
  TextInput,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  Check,
  Eye,
  EyeOff,
  Layers,
  ListPlus,
  Lock,
  Pencil,
  Plus,
  RotateCcw,
  Sliders,
  Trash2,
  X,
} from 'lucide-react';
import type { StaffProfile } from '../../api/types';
import { usePermissions } from '../../auth/permissions';
import {
  useModuleConfig,
  type CrmModuleConfigV1,
  type CustomFieldType,
  type ModuleSectionKey,
} from '../../core/config';
import {
  HorizontalPillBar,
  MoneyInput,
  SafeModal,
  SafeNumberInput,
  SafeSelect,
  SectionSettingsDrawer,
  type HorizontalPillItem,
} from '../../core/ui';
import { formatMoney } from '../../utils/format';
import {
  clearExternalImeiCache,
  getExternalImeiCacheStats,
  getExternalImeiUsageStats,
  resetExternalImeiUsageStats,
  testExternalImeiConnection,
} from '../../core/imei';

interface ToggleDescriptor {
  key: string;
  label: string;
  description: string;
}

interface DictionaryDescriptor {
  key: string;
  label: string;
  description: string;
  kind: 'plain' | 'priced' | 'offset';
  priceLabel?: string;
}

interface SectionDescriptor {
  key: ModuleSectionKey;
  title: string;
  subtitle: string;
  customFieldsNoteTarget: string;
  toggles: readonly ToggleDescriptor[];
  dictionaries: readonly DictionaryDescriptor[];
}

const SECTION_DESCRIPTORS: readonly SectionDescriptor[] = [
  {
    key: 'repairs',
    title: 'Ремонты',
    subtitle:
      'Справочник услуг и прайса, чипсы неисправностей, осмотра и комплектации, пресеты сроков и видимость блоков приёмки.',
    customFieldsNoteTarget: 'поле внешнего осмотра / примечаний приёмки (appearance)',
    toggles: [
      {
        key: 'showKit',
        label: 'Блок «Комплектация при приёме»',
        description: 'Чипсы комплектности (чехол, SIM, коробка) и ручное дополнение.',
      },
      {
        key: 'showDueDate',
        label: 'Блок «Обещанный срок готовности»',
        description: 'Быстрые пресеты сроков и выбор плановой даты выдачи.',
      },
      {
        key: 'showAppearance',
        label: 'Блок «Внешнее состояние при приёме»',
        description: 'Чипсы царапин, сколов и следов вскрытия для защиты от претензий.',
      },
      {
        key: 'showPhotos',
        label: 'Загрузка фото состояния до ремонта',
        description: 'Прикрепление до 5 фотографий устройства при приёмке.',
      },
      {
        key: 'showCustomFields',
        label: 'Показывать произвольные поля раздела',
        description: 'Отображать добавленные ниже пользовательские поля в модалке приёмки.',
      },
    ],
    dictionaries: [
      {
        key: 'brands',
        label: 'Бренды техники в ремонте',
        description: 'Поисковый список брендов при приёме в ремонт (пополняется и прямо из формы приёмки).',
        kind: 'plain',
      },
      {
        key: 'deviceCategories',
        label: 'Категории техники в ремонте',
        description: 'Типы принимаемых устройств (Смартфоны, Планшеты, Ноутбуки, Стайлеры и др.).',
        kind: 'plain',
      },
      {
        key: 'services',
        label: 'Услуги и работы ремонта',
        description: 'Неограниченный прайс-лист работ для приёмки и карточки ремонта.',
        kind: 'priced',
        priceLabel: 'Цена по умолчанию, ₽',
      },
      {
        key: 'faultChips',
        label: 'Чипсы неисправностей',
        description: 'Быстрые симптомы в 1 клик при оформлении ремонта.',
        kind: 'plain',
      },
      {
        key: 'conditionChips',
        label: 'Чипсы внешнего состояния',
        description: 'Замечания первичного осмотра корпуса и экрана.',
        kind: 'plain',
      },
      {
        key: 'equipmentChips',
        label: 'Варианты комплектации',
        description: 'Что клиент оставил вместе с устройством.',
        kind: 'plain',
      },
      {
        key: 'deadlinePresets',
        label: 'Пресеты сроков готовности',
        description: 'Быстрые кнопки расчёта плановой даты ремонта.',
        kind: 'offset',
      },
    ],
  },
  {
    key: 'stock',
    title: 'Склад и Приёмка',
    subtitle:
      'Вариации памяти, цветов, типов SIM/eSIM, причины списания со склада и шаблоны поставщиков.',
    customFieldsNoteTarget: 'комментарий приёмки и акта списания',
    toggles: [
      {
        key: 'showSimType',
        label: 'Поле «SIM / eSIM» в приёмке устройств',
        description: 'Выбор и создание вариантов SIM + eSIM / eSIM / Dual SIM / Wi-Fi.',
      },
      {
        key: 'showExtraSupplierBlock',
        label: 'Раскрывающийся блок «Поставщик и комментарий»',
        description: 'Выбор поставщика, быстрые чипсы поставщиков и номер накладной.',
      },
      {
        key: 'showUsedChecklist',
        label: 'Чек-лист диагностики (11 пунктов) при приёмке Б/У',
        description: 'Контроль FMI Off, Face ID, камер и АКБ при оприходовании Б/У.',
      },
      {
        key: 'showCustomFields',
        label: 'Показывать произвольные поля раздела',
        description: 'Дополнительные поля в приёмке и списании со склада.',
      },
    ],
    dictionaries: [
      {
        key: 'brands',
        label: 'Бренды товаров и устройств',
        description: 'Поисковый справочник брендов при приёмке и создании карточек моделей.',
        kind: 'plain',
      },
      {
        key: 'memories',
        label: 'Объёмы памяти',
        description: 'Быстрые чипсы памяти при оприходовании (64GB … 2TB и свои варианты).',
        kind: 'plain',
      },
      {
        key: 'colors',
        label: 'Цвета устройств',
        description: 'Справочник цветов для карточек товаров и быстрой приёмки.',
        kind: 'plain',
      },
      {
        key: 'simTypes',
        label: 'Типы SIM / eSIM',
        description: 'Варианты конфигурации связи устройства.',
        kind: 'plain',
      },
      {
        key: 'writeOffReasons',
        label: 'Причины списания товара',
        description: 'Справочник причин для акта списания со склада.',
        kind: 'plain',
      },
      {
        key: 'suppliers',
        label: 'Быстрые пресеты поставщиков',
        description: 'Шаблоны поставщиков в блоке «Дополнительно» приёмки.',
        kind: 'plain',
      },
    ],
  },
  {
    key: 'pos',
    title: 'Касса и Смены',
    subtitle:
      'Быстрые услуги в чеке POS, пресеты комментариев/скидок к позиции и категории расходов кассовой смены.',
    customFieldsNoteTarget: 'комментарий кассовой операции / чека',
    toggles: [
      {
        key: 'showQuickServices',
        label: 'Полоса быстрых услуг над чеком POS',
        description: 'Кнопки добавления защитного стекла, плёнки и настройки в 1 клик.',
      },
      {
        key: 'showDiscountReasons',
        label: 'Чипсы причин скидки и гарантии в позиции чека',
        description: 'Быстрые пометки в модалке редактирования строки корзины POS.',
      },
      {
        key: 'showCrossSell',
        label: 'Блок кросс-продаж (аксессуары к устройству)',
        description: 'Рекомендации чехлов, стёкол и адаптеров к выбранному смартфону.',
      },
      {
        key: 'showCustomFields',
        label: 'Показывать произвольные поля в кассовых операциях',
        description: 'Дополнительные поля при записи хозрасхода и инкассации.',
      },
    ],
    dictionaries: [
      {
        key: 'quickServices',
        label: 'Быстрые услуги POS',
        description: 'Услуги с ценой по умолчанию для добавления в чек в 1 тап.',
        kind: 'priced',
        priceLabel: 'Цена в чеке, ₽',
      },
      {
        key: 'discountReasons',
        label: 'Причины скидок и пометки к позиции чека',
        description: 'Чипсы для поля «Комментарий / гарантия» в корзине.',
        kind: 'plain',
      },
      {
        key: 'expenseCategories',
        label: 'Категории хозрасходов из кассы',
        description: 'Справочник статей расхода наличных в текущей смене.',
        kind: 'plain',
      },
    ],
  },
  {
    key: 'tradeIn',
    title: 'Б/У и Trade-In',
    subtitle:
      'Пункты вычетов калькулятора выкупа, грейды состояния корпуса Б/У и варианты комплектации.',
    customFieldsNoteTarget: 'комментарий оценки Б/У (usedComment)',
    toggles: [
      {
        key: 'showDeductionsChecklist',
        label: 'Калькулятор вычетов на ремонт в Trade-In',
        description: 'Раскрывающийся список дефектов с автоматическим вычетом из базовой цены.',
      },
      {
        key: 'showInspectionChecklist',
        label: 'Интерактивный чек-лист проверки Б/У (11 пунктов)',
        description: 'Пошаговая проверка FMI Off, экрана, связи и биометрии.',
      },
      {
        key: 'showSellerPassport',
        label: 'Паспортные данные продавца для Акта закупки',
        description: 'Поля серии/номера и кем выдан паспорт РФ в карточке выкупа.',
      },
      {
        key: 'showCustomFields',
        label: 'Показывать произвольные поля оценки Trade-In',
        description: 'Дополнительные поля в калькуляторе выкупа Б/У устройств.',
      },
    ],
    dictionaries: [
      {
        key: 'checklistItems',
        label: 'Пункты вычетов оценки Trade-In',
        description: 'Дефекты и суммы вычета по умолчанию при оценке выкупа.',
        kind: 'priced',
        priceLabel: 'Вычет, ₽',
      },
      {
        key: 'conditionGrades',
        label: 'Грейды состояния корпуса Б/У',
        description: 'Чипсы состояния (Идеал, Отличное, Микроцарапины и свои грейды).',
        kind: 'plain',
      },
      {
        key: 'kitOptions',
        label: 'Варианты комплектации Б/У',
        description: 'Чипсы комплекта для карточки склада, ценника и Telegram.',
        kind: 'plain',
      },
    ],
  },
  {
    key: 'clientsPreorders',
    title: 'Предзаказы и Клиенты',
    subtitle:
      'Источники привлечения клиентов, быстрые метки (теги) карточек клиентов и причины отмены предзаказов.',
    customFieldsNoteTarget: 'поле заметки клиента (note)',
    toggles: [
      {
        key: 'showClientBirthdayEmail',
        label: 'Поля «Дата рождения» и «Email» в карточке клиента',
        description: 'Дополнительные анкетные поля при создании и редактировании клиента.',
      },
      {
        key: 'showClientTags',
        label: 'Блок меток (тегов) клиента',
        description: 'Поле меток и быстрые чипсы сегментации (VIP, Постоянный, Оптовик).',
      },
      {
        key: 'showBlacklistSection',
        label: 'Переключатель «Чёрный список» в анкете клиента',
        description: 'Возможность пометить проблемного клиента с указанием причины.',
      },
      {
        key: 'showPreorderCancelChips',
        label: 'Быстрые чипсы причин отмены предзаказа',
        description: 'Выбор причины отмены в 1 клик в модалке отмены предзаказа.',
      },
      {
        key: 'showCustomFields',
        label: 'Показывать произвольные поля клиента',
        description: 'Дополнительные поля в карточке создания/редактирования клиента.',
      },
    ],
    dictionaries: [
      {
        key: 'leadSources',
        label: 'Источники клиентов («Откуда узнал»)',
        description: 'Каналы привлечения в карточке клиента без лимита вариантов.',
        kind: 'plain',
      },
      {
        key: 'clientTags',
        label: 'Метки (теги) клиентов',
        description: 'Быстрые чипсы сегментации клиентской базы.',
        kind: 'plain',
      },
      {
        key: 'cancelReasons',
        label: 'Причины отмены предзаказа',
        description: 'Справочник причин снятия резерва и возврата предоплаты.',
        kind: 'plain',
      },
    ],
  },
] as const;

const CUSTOM_FIELD_TYPE_OPTIONS = [
  { value: 'text', label: 'Текст' },
  { value: 'number', label: 'Число' },
  { value: 'boolean', label: 'Галочка (Да / Нет)' },
  { value: 'select', label: 'Список вариантов' },
] as const;

const CUSTOM_FIELD_TYPE_LABELS: Record<CustomFieldType, string> = {
  text: 'Текст',
  number: 'Число',
  boolean: 'Галочка',
  select: 'Список вариантов',
};

export interface ModuleBuilderSettingsTabProps {
  staff: StaffProfile;
}

export function ModuleBuilderSettingsTab({ staff }: ModuleBuilderSettingsTabProps) {
  const perms = usePermissions(staff);
  const {
    config,
    setToggle,
    addOption,
    updateOption,
    removeOption,
    resetDictionary,
    resetSection,
    setLogic,
    resetAllSections,
    addCustomField,
    removeCustomField,
    toggleCustomFieldHidden,
  } = useModuleConfig();

  const [activeSectionKey, setActiveSectionKey] = useState<ModuleSectionKey>('repairs');
  const [drawerSection, setDrawerSection] = useState<ModuleSectionKey | null>(null);
  const [resetAllModalOpen, setResetAllModalOpen] = useState(false);
  const [imeiApiTesting, setImeiApiTesting] = useState(false);
  const [imeiApiCacheCount, setImeiApiCacheCount] = useState(() => getExternalImeiCacheStats().count);
  const [imeiUsageTick, setImeiUsageTick] = useState(0);
  const imeiApiUsage = useMemo(
    () => getExternalImeiUsageStats(config.stock.logic.externalImeiDailyLimit),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [config.stock.logic.externalImeiDailyLimit, imeiUsageTick],
  );
  const [activeDictBySection, setActiveDictBySection] = useState<Partial<Record<ModuleSectionKey, string>>>({
    repairs: 'services',
    stock: 'memories',
    pos: 'quickServices',
    preorders: 'leadSources',
    shifts: 'expenseCategories',
    clients: 'clientTags',
    tradeIn: 'checklistItems',
    print: 'markupPresets',
    priceMonitor: 'markupPresets',
    clientsPreorders: 'leadSources',
  });

  const QUICK_SECTION_CARDS: ReadonlyArray<{ key: ModuleSectionKey; title: string; subtitle: string }> = [
    { key: 'pos', title: 'Касса', subtitle: 'Быстрые услуги, оплата, скидки' },
    { key: 'stock', title: 'Склад и Приёмка', subtitle: 'Память, цвета, комплектность' },
    { key: 'repairs', title: 'Ремонты', subtitle: 'Услуги, запчасти, предоплата' },
    { key: 'preorders', title: 'Предзаказы', subtitle: 'Источники, отмены, просрочка' },
    { key: 'shifts', title: 'Смены и Касса', subtitle: 'Расходы, инкассация, контроль' },
    { key: 'clients', title: 'Клиенты', subtitle: 'Теги, скидки по тегам, мессенджеры' },
    { key: 'tradeIn', title: 'Trade-In и Б/У', subtitle: 'Чек-лист, FMI, Авито-подпись' },
    { key: 'summary', title: 'Сводка и Аналитика', subtitle: 'Виджеты, планы выручки, период' },
    { key: 'print', title: 'Печать и Мониторинг', subtitle: 'Шаблоны по умолч., наценки' },
  ];

  // Добавление нового элемента справочника
  const [newItemLabel, setNewItemLabel] = useState('');
  const [newItemPrice, setNewItemPrice] = useState<number>(0);
  const [newItemOffsetDays, setNewItemOffsetDays] = useState<number>(1);

  // Редактирование элемента справочника
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [editItemLabel, setEditItemLabel] = useState<string>('');
  const [editItemPrice, setEditItemPrice] = useState<number>(0);
  const [editItemOffsetDays, setEditItemOffsetDays] = useState<number>(0);

  // Добавление произвольного поля раздела
  const [cfFormOpen, setCfFormOpen] = useState<boolean>(false);
  const [cfLabel, setCfLabel] = useState<string>('');
  const [cfType, setCfType] = useState<CustomFieldType>('text');
  const [cfOptionsText, setCfOptionsText] = useState<string>('');
  const [cfRequired, setCfRequired] = useState<boolean>(false);

  const sectionDesc = useMemo(
    () =>
      SECTION_DESCRIPTORS.find((s) => s.key === activeSectionKey) ?? SECTION_DESCRIPTORS[0],
    [activeSectionKey],
  );

  const activeDictKey =
    activeDictBySection[activeSectionKey] ?? sectionDesc.dictionaries[0].key;

  const activeDictDesc = useMemo(
    () =>
      sectionDesc.dictionaries.find((d) => d.key === activeDictKey) ??
      sectionDesc.dictionaries[0],
    [sectionDesc, activeDictKey],
  );

  const sectionPills = useMemo<HorizontalPillItem[]>(
    () =>
      SECTION_DESCRIPTORS.map((sec) => {
        const secCfg = config[sec.key];
        const dictsObj = secCfg.dictionaries as Record<string, Array<{ hidden?: boolean }>>;
        const totalOptions = Object.values(dictsObj).reduce(
          (sum, arr) => sum + (Array.isArray(arr) ? arr.filter((x) => !x.hidden).length : 0),
          0,
        );
        return {
          value: sec.key,
          label: sec.title,
          count: totalOptions,
        };
      }),
    [config],
  );

  const dictionaryPills = useMemo<HorizontalPillItem[]>(() => {
    const dictsObj = config[activeSectionKey].dictionaries as Record<
      string,
      Array<{ hidden?: boolean }>
    >;
    return sectionDesc.dictionaries.map((d) => ({
      value: d.key,
      label: d.label,
      count: (dictsObj[d.key] ?? []).filter((x) => !x.hidden).length,
    }));
  }, [config, activeSectionKey, sectionDesc]);

  if (!perms.canManageSettings) {
    return (
      <Alert
        color="orange"
        variant="light"
        icon={<Lock size={16} />}
        title="Доступ ограничен ролевой моделью (RBAC)"
        data-testid="module-builder-rbac-denied"
      >
        Редактирование конструктора разделов и системных справочников доступно только пользователям с
        правом управления настройками (Владелец / Администратор).
      </Alert>
    );
  }

  const sectionState = config[activeSectionKey];
  const togglesRecord = sectionState.toggles as Record<string, boolean>;
  const dictionariesRecord = sectionState.dictionaries as Record<
    string,
    Array<{
      id: string;
      label: string;
      price?: number;
      offsetDays?: number;
      hidden?: boolean;
    }>
  >;
  const currentDictItems = dictionariesRecord[activeDictDesc.key] ?? [];

  const handleAddDictionaryItem = () => {
    const clean = newItemLabel.trim();
    if (!clean) {
      notifications.show({
        color: 'orange',
        title: 'Введите название',
        message: 'Укажите текст нового варианта для добавления в справочник',
      });
      return;
    }

    addOption(
      activeSectionKey,
      activeDictDesc.key as keyof CrmModuleConfigV1[typeof activeSectionKey]['dictionaries'] &
        string,
      clean,
      {
        price: activeDictDesc.kind === 'priced' ? newItemPrice : undefined,
        offsetDays: activeDictDesc.kind === 'offset' ? newItemOffsetDays : undefined,
      },
    );

    setNewItemLabel('');
    setNewItemPrice(0);
    setNewItemOffsetDays(1);
    notifications.show({
      color: 'teal',
      title: 'Вариант добавлен',
      message: `«${clean}» сохранён в справочнике «${activeDictDesc.label}»`,
    });
  };

  const startEditingItem = (item: {
    id: string;
    label: string;
    price?: number;
    offsetDays?: number;
  }) => {
    setEditingItemId(item.id);
    setEditItemLabel(item.label);
    setEditItemPrice(typeof item.price === 'number' ? item.price : 0);
    setEditItemOffsetDays(typeof item.offsetDays === 'number' ? item.offsetDays : 0);
  };

  const commitEditingItem = (itemId: string) => {
    const clean = editItemLabel.trim();
    if (!clean) return;
    updateOption(
      activeSectionKey,
      activeDictDesc.key as keyof CrmModuleConfigV1[typeof activeSectionKey]['dictionaries'] &
        string,
      itemId,
      {
        label: clean,
        ...(activeDictDesc.kind === 'priced' ? { price: editItemPrice } : {}),
        ...(activeDictDesc.kind === 'offset' ? { offsetDays: editItemOffsetDays } : {}),
      },
    );
    setEditingItemId(null);
  };

  const handleAddCustomField = () => {
    const clean = cfLabel.trim();
    if (!clean) {
      notifications.show({
        color: 'orange',
        title: 'Введите название поля',
        message: 'Укажите понятную подпись для нового поля',
      });
      return;
    }

    const parsedOptions =
      cfType === 'select'
        ? cfOptionsText
            .split(/[,;]+/)
            .map((s) => s.trim())
            .filter(Boolean)
        : undefined;

    if (cfType === 'select' && (!parsedOptions || parsedOptions.length === 0)) {
      notifications.show({
        color: 'orange',
        title: 'Укажите варианты списка',
        message: 'Перечислите варианты выбора через запятую',
      });
      return;
    }

    addCustomField(activeSectionKey, {
      label: clean,
      type: cfType,
      options: parsedOptions,
      required: cfRequired,
    });

    setCfLabel('');
    setCfOptionsText('');
    setCfRequired(false);
    setCfFormOpen(false);
    notifications.show({
      color: 'teal',
      title: 'Поле создано',
      message: `Поле «${clean}» добавлено в раздел «${sectionDesc.title}»`,
    });
  };

  return (
    <Stack gap="md" data-testid="module-builder-settings-tab">
      {/* Шапка выбора раздела конструктора */}
      <Paper p="md" radius="md" withBorder style={{ borderColor: '#E2E8F0', backgroundColor: '#FFFFFF' }}>
        <Stack gap="sm">
          <Group justify="space-between" align="flex-start" wrap="wrap" gap="sm">
            <Box style={{ flex: '1 1 280px', minWidth: 0 }}>
              <Group gap="xs" align="center">
                <Layers size={18} color="#2563EB" />
                <Text fw={700} size="md">
                  Конструктор разделов и системных справочников
                </Text>
                <Badge size="xs" color="teal" variant="light">
                  Авто-бэкап JSON + Telegram
                </Badge>
              </Group>
              <Text size="xs" c="dimmed" mt={3}>
                Настраивайте видимость блоков, добавляйте неограниченное число услуг, чипсов и
                справочных значений, а также создавайте свои поля для любого модуля без изменения БД.
              </Text>
            </Box>

            <Group gap="xs" wrap="wrap">
              <Button
                type="button"
                size="xs"
                variant="subtle"
                color="gray"
                leftSection={<RotateCcw size={13} />}
                data-testid="module-builder-reset-section-btn"
                onClick={() => {
                  resetSection(activeSectionKey);
                  setEditingItemId(null);
                  notifications.show({
                    color: 'blue',
                    title: 'Раздел восстановлен',
                    message: `Настройки раздела «${sectionDesc.title}» сброшены к заводским значениям`,
                  });
                }}
              >
                Сбросить раздел «{sectionDesc.title}»
              </Button>
              <Button
                type="button"
                size="xs"
                variant="light"
                color="red"
                leftSection={<RotateCcw size={13} />}
                data-testid="module-builder-reset-all-btn"
                onClick={() => setResetAllModalOpen(true)}
              >
                Сбросить все разделы к стандартным
              </Button>
            </Group>
          </Group>

          <SimpleGrid cols={{ base: 1, sm: 2, md: 3 }} spacing="xs" data-testid="module-builder-quick-sections">
            {QUICK_SECTION_CARDS.map((card) => (
              <Paper
                key={card.key}
                p="xs"
                radius="md"
                withBorder
                style={{ borderColor: '#E2E8F0', backgroundColor: '#F8FAFC' }}
              >
                <Group justify="space-between" align="center" wrap="nowrap" gap="xs">
                  <Box style={{ minWidth: 0 }}>
                    <Text size="xs" fw={700} lineClamp={1}>
                      {card.title}
                    </Text>
                    <Text size="11px" c="dimmed" lineClamp={1}>
                      {card.subtitle}
                    </Text>
                  </Box>
                  <Button
                    type="button"
                    size="compact-xs"
                    variant="light"
                    color="blue"
                    leftSection={<Sliders size={12} />}
                    data-testid={`module-builder-open-drawer-${card.key}`}
                    onClick={() => setDrawerSection(card.key)}
                  >
                    Настроить
                  </Button>
                </Group>
              </Paper>
            ))}
          </SimpleGrid>

          <Divider color="#E2E8F0" />

          <HorizontalPillBar
            items={sectionPills}
            value={activeSectionKey}
            accent="blue"
            ariaLabel="Разделы конструктора CRM"
            data-testid="module-builder-section-pills"
            onChange={(val) => {
              setActiveSectionKey(val as ModuleSectionKey);
              setEditingItemId(null);
            }}
          />

          <Text size="xs" c="dimmed">
            {sectionDesc.subtitle}
          </Text>
        </Stack>
      </Paper>

      {/* 1. Тумблеры включения и отключения полей/блоков раздела */}
      <Paper p="md" radius="md" withBorder style={{ borderColor: '#E2E8F0', backgroundColor: '#FFFFFF' }}>
        <Stack gap="sm">
          <Group gap="xs" align="center">
            <Sliders size={16} color="#2563EB" />
            <Text fw={700} size="sm">
              1. Включение и скрытие блоков раздела «{sectionDesc.title}»
            </Text>
          </Group>

          <SimpleGrid cols={{ base: 1, md: 2 }} spacing="sm">
            {sectionDesc.toggles.map((tgl) => {
              const checked = Boolean(togglesRecord[tgl.key]);
              return (
                <Paper
                  key={tgl.key}
                  p="sm"
                  radius="md"
                  withBorder
                  style={{
                    borderColor: checked ? '#BFDBFE' : '#E2E8F0',
                    backgroundColor: checked ? '#F8FAFC' : '#FFFFFF',
                  }}
                >
                  <Group justify="space-between" align="flex-start" wrap="nowrap" gap="sm">
                    <Box style={{ flex: 1, minWidth: 0 }}>
                      <Text size="xs" fw={700}>
                        {tgl.label}
                      </Text>
                      <Text size="11px" c="dimmed" mt={2}>
                        {tgl.description}
                      </Text>
                    </Box>
                    <Switch
                      size="md"
                      color="blue"
                      checked={checked}
                      aria-label={tgl.label}
                      data-testid={`module-toggle-${activeSectionKey}-${tgl.key}`}
                      onChange={(e) =>
                        setToggle(
                          activeSectionKey,
                          tgl.key as keyof CrmModuleConfigV1[typeof activeSectionKey]['toggles'],
                          e.currentTarget.checked,
                        )
                      }
                    />
                  </Group>
                </Paper>
              );
            })}
          </SimpleGrid>
        </Stack>
      </Paper>

      {/* 2. Редактор справочников и вариаций без ограничений */}
      <Paper p="md" radius="md" withBorder style={{ borderColor: '#E2E8F0', backgroundColor: '#FFFFFF' }}>
        <Stack gap="sm">
          <Group justify="space-between" align="center" wrap="wrap" gap="xs">
            <Group gap="xs" align="center">
              <ListPlus size={16} color="#0D9488" />
              <Text fw={700} size="sm">
                2. Справочники и вариации ({currentDictItems.length} шт.)
              </Text>
            </Group>

            <Button
              type="button"
              size="compact-xs"
              variant="subtle"
              color="gray"
              leftSection={<RotateCcw size={12} />}
              data-testid="module-builder-reset-dict-btn"
              onClick={() => {
                resetDictionary(
                  activeSectionKey,
                  activeDictDesc.key as keyof CrmModuleConfigV1[typeof activeSectionKey]['dictionaries'] &
                    string,
                );
                setEditingItemId(null);
                notifications.show({
                  color: 'blue',
                  title: 'Справочник сброшен',
                  message: `Список «${activeDictDesc.label}» возвращён к стандартному набору`,
                });
              }}
            >
              Сбросить по умолчанию
            </Button>
          </Group>

          <HorizontalPillBar
            items={dictionaryPills}
            value={activeDictDesc.key}
            accent="teal"
            ariaLabel="Справочники выбранного раздела"
            data-testid="module-builder-dict-pills"
            onChange={(nextKey) => {
              setActiveDictBySection((prev) => ({
                ...prev,
                [activeSectionKey]: nextKey,
              }));
              setEditingItemId(null);
            }}
          />

          <Text size="xs" c="dimmed">
            {activeDictDesc.description}
          </Text>

          {/* Форма добавления нового варианта */}
          <Paper
            p="sm"
            radius="md"
            withBorder
            style={{ borderColor: '#CBD5E1', backgroundColor: '#F8FAFC' }}
          >
            <Group gap="xs" align="flex-end" wrap="wrap">
              <TextInput
                size="sm"
                style={{ flex: '1 1 220px', minWidth: 0 }}
                label="Новый вариант / услуга"
                placeholder={`Добавить в «${activeDictDesc.label}»…`}
                value={newItemLabel}
                data-testid="module-dict-new-label"
                onChange={(e) => setNewItemLabel(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddDictionaryItem();
                  }
                }}
              />

              {activeDictDesc.kind === 'priced' && (
                <MoneyInput
                  size="sm"
                  w={150}
                  label={activeDictDesc.priceLabel || 'Цена, ₽'}
                  placeholder="0"
                  value={newItemPrice}
                  data-testid="module-dict-new-price"
                  onChange={(val) => setNewItemPrice(val)}
                />
              )}

              {activeDictDesc.kind === 'offset' && (
                <SafeNumberInput
                  size="sm"
                  w={130}
                  min={0}
                  max={365}
                  label="Сдвиг, дней"
                  value={newItemOffsetDays}
                  onChange={(num) => setNewItemOffsetDays(num)}
                />
              )}

              <Button
                type="button"
                size="sm"
                color="blue"
                leftSection={<Plus size={15} />}
                onClick={handleAddDictionaryItem}
                data-testid="module-dict-add-btn"
              >
                Добавить
              </Button>
            </Group>
          </Paper>

          {/* Список элементов справочника */}
          <Stack gap={6}>
            {currentDictItems.map((item) => {
              const isEditing = editingItemId === item.id;
              return (
                <Paper
                  key={item.id}
                  px="sm"
                  py={8}
                  radius="md"
                  withBorder
                  style={{
                    borderColor: isEditing ? '#2563EB' : '#E2E8F0',
                    backgroundColor: item.hidden ? '#F8FAFC' : '#FFFFFF',
                    opacity: item.hidden ? 0.68 : 1,
                  }}
                >
                  {isEditing ? (
                    <Group gap="xs" align="center" wrap="wrap">
                      <TextInput
                        size="xs"
                        style={{ flex: '1 1 200px', minWidth: 0 }}
                        value={editItemLabel}
                        onChange={(e) => setEditItemLabel(e.currentTarget.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            commitEditingItem(item.id);
                          } else if (e.key === 'Escape') {
                            setEditingItemId(null);
                          }
                        }}
                      />
                      {activeDictDesc.kind === 'priced' && (
                        <MoneyInput
                          size="xs"
                          w={125}
                          value={editItemPrice}
                          onChange={(val) => setEditItemPrice(val)}
                        />
                      )}
                      {activeDictDesc.kind === 'offset' && (
                        <SafeNumberInput
                          size="xs"
                          w={95}
                          min={0}
                          max={365}
                          value={editItemOffsetDays}
                          onChange={(val) => setEditItemOffsetDays(val)}
                        />
                      )}
                      <ActionIcon
                        type="button"
                        size="sm"
                        color="teal"
                        variant="filled"
                        aria-label="Сохранить изменения"
                        onClick={() => commitEditingItem(item.id)}
                      >
                        <Check size={14} />
                      </ActionIcon>
                      <ActionIcon
                        type="button"
                        size="sm"
                        color="gray"
                        variant="subtle"
                        aria-label="Отменить"
                        onClick={() => setEditingItemId(null)}
                      >
                        <X size={14} />
                      </ActionIcon>
                    </Group>
                  ) : (
                    <Group justify="space-between" align="center" wrap="nowrap" gap="xs">
                      <Group gap="xs" wrap="wrap" style={{ flex: 1, minWidth: 0 }}>
                        <Text
                          size="xs"
                          fw={600}
                          td={item.hidden ? 'line-through' : undefined}
                          style={{ wordBreak: 'break-word' }}
                        >
                          {item.label}
                        </Text>
                        {activeDictDesc.kind === 'priced' && (
                          <Badge size="xs" color="blue" variant="light" className="tabular-nums">
                            {formatMoney(item.price ?? 0)}
                          </Badge>
                        )}
                        {activeDictDesc.kind === 'offset' && (
                          <Badge size="xs" color="indigo" variant="light" className="tabular-nums">
                            +{item.offsetDays ?? 0} дн.
                          </Badge>
                        )}
                        {item.hidden && (
                          <Badge size="xs" color="gray" variant="outline">
                            Скрыт
                          </Badge>
                        )}
                      </Group>

                      <Group gap={4} wrap="nowrap">
                        <Tooltip label="Переименовать / изменить цену">
                          <ActionIcon
                            type="button"
                            size="sm"
                            variant="subtle"
                            color="blue"
                            aria-label={`Редактировать ${item.label}`}
                            onClick={() => startEditingItem(item)}
                          >
                            <Pencil size={13} />
                          </ActionIcon>
                        </Tooltip>

                        <Tooltip label={item.hidden ? 'Показать в формах' : 'Скрыть из форм'}>
                          <ActionIcon
                            type="button"
                            size="sm"
                            variant="subtle"
                            color={item.hidden ? 'teal' : 'gray'}
                            aria-label={item.hidden ? `Показать ${item.label}` : `Скрыть ${item.label}`}
                            onClick={() =>
                              updateOption(
                                activeSectionKey,
                                activeDictDesc.key as keyof CrmModuleConfigV1[typeof activeSectionKey]['dictionaries'] &
                                  string,
                                item.id,
                                { hidden: !item.hidden },
                              )
                            }
                          >
                            {item.hidden ? <Eye size={13} /> : <EyeOff size={13} />}
                          </ActionIcon>
                        </Tooltip>

                        <Tooltip label="Удалить из справочника">
                          <ActionIcon
                            type="button"
                            size="sm"
                            variant="subtle"
                            color="red"
                            aria-label={`Удалить ${item.label}`}
                            onClick={() =>
                              removeOption(
                                activeSectionKey,
                                activeDictDesc.key as keyof CrmModuleConfigV1[typeof activeSectionKey]['dictionaries'] &
                                  string,
                                item.id,
                              )
                            }
                          >
                            <Trash2 size={13} />
                          </ActionIcon>
                        </Tooltip>
                      </Group>
                    </Group>
                  )}
                </Paper>
              );
            })}
          </Stack>
        </Stack>
      </Paper>

      {/* 3. Конструктор произвольных полей для раздела */}
      <Paper p="md" radius="md" withBorder style={{ borderColor: '#E2E8F0', backgroundColor: '#FFFFFF' }}>
        <Stack gap="sm">
          <Group justify="space-between" align="center" wrap="wrap" gap="xs">
            <Box>
              <Text fw={700} size="sm">
                3. Произвольные дополнительные поля раздела «{sectionDesc.title}»
              </Text>
              <Text size="11px" c="dimmed">
                Значения автоматически сохраняются в {sectionDesc.customFieldsNoteTarget} с обратной
                совместимостью со всеми старыми записями.
              </Text>
            </Box>

            <Button
              type="button"
              size="xs"
              variant={cfFormOpen ? 'filled' : 'light'}
              color="blue"
              leftSection={<Plus size={14} />}
              onClick={() => setCfFormOpen((prev) => !prev)}
              data-testid="module-custom-field-open-btn"
            >
              Добавить поле
            </Button>
          </Group>

          {cfFormOpen && (
            <Paper
              p="sm"
              radius="md"
              withBorder
              style={{ borderColor: '#BFDBFE', backgroundColor: '#EFF6FF' }}
              data-testid="module-custom-field-form"
            >
              <Stack gap="xs">
                <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
                  <TextInput
                    size="sm"
                    label="Название поля"
                    placeholder="Например: Номер пломбы / Ник в Telegram"
                    value={cfLabel}
                    data-testid="module-custom-field-label"
                    onChange={(e) => setCfLabel(e.currentTarget.value)}
                  />
                  <SafeSelect
                    size="sm"
                    label="Тип поля"
                    allowDeselect={false}
                    data={[...CUSTOM_FIELD_TYPE_OPTIONS]}
                    value={cfType}
                    onChange={(val) => setCfType((val as CustomFieldType) || 'text')}
                  />
                </SimpleGrid>

                {cfType === 'select' && (
                  <TextInput
                    size="sm"
                    label="Варианты выбора (через запятую)"
                    placeholder="Например: Срочно, Стандарт, VIP-гарантия"
                    value={cfOptionsText}
                    onChange={(e) => setCfOptionsText(e.currentTarget.value)}
                  />
                )}

                <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                  <Checkbox
                    size="xs"
                    label="Отметить поле звёздочкой (*)"
                    checked={cfRequired}
                    onChange={(e) => setCfRequired(e.currentTarget.checked)}
                  />
                  <Group gap="xs">
                    <Button
                      type="button"
                      size="xs"
                      variant="default"
                      onClick={() => setCfFormOpen(false)}
                    >
                      Отмена
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      color="blue"
                      onClick={handleAddCustomField}
                      data-testid="module-custom-field-submit"
                    >
                      Создать поле
                    </Button>
                  </Group>
                </Group>
              </Stack>
            </Paper>
          )}

          {sectionState.customFields.length === 0 ? (
            <Text size="xs" c="dimmed">
              В разделе «{sectionDesc.title}» пока нет дополнительных пользовательских полей. Нажмите
              «+ Добавить поле», чтобы создать текстовое, числовое поле, галочку или выпадающий список.
            </Text>
          ) : (
            <>
              <Divider color="#E2E8F0" />
              <Stack gap={6}>
                {sectionState.customFields.map((cf) => (
                  <Paper
                    key={cf.id}
                    px="sm"
                    py={8}
                    radius="md"
                    withBorder
                    style={{
                      borderColor: '#E2E8F0',
                      opacity: cf.hidden ? 0.65 : 1,
                    }}
                  >
                    <Group justify="space-between" align="center" wrap="nowrap" gap="xs">
                      <Group gap="xs" wrap="wrap" style={{ flex: 1, minWidth: 0 }}>
                        <Text size="xs" fw={700} td={cf.hidden ? 'line-through' : undefined}>
                          {cf.label}
                        </Text>
                        <Badge size="xs" color="indigo" variant="light">
                          {CUSTOM_FIELD_TYPE_LABELS[cf.type]}
                        </Badge>
                        {cf.options && cf.options.length > 0 && (
                          <Text size="11px" c="dimmed">
                            ({cf.options.join(', ')})
                          </Text>
                        )}
                      </Group>

                      <Group gap={4} wrap="nowrap">
                        <Tooltip label={cf.hidden ? 'Показать поле' : 'Скрыть поле'}>
                          <ActionIcon
                            type="button"
                            size="sm"
                            variant="subtle"
                            color={cf.hidden ? 'teal' : 'gray'}
                            aria-label={cf.hidden ? `Показать ${cf.label}` : `Скрыть ${cf.label}`}
                            onClick={() =>
                              toggleCustomFieldHidden(activeSectionKey, cf.id, !cf.hidden)
                            }
                          >
                            {cf.hidden ? <Eye size={13} /> : <EyeOff size={13} />}
                          </ActionIcon>
                        </Tooltip>
                        <Tooltip label="Удалить поле">
                          <ActionIcon
                            type="button"
                            size="sm"
                            variant="subtle"
                            color="red"
                            aria-label={`Удалить поле ${cf.label}`}
                            onClick={() => removeCustomField(activeSectionKey, cf.id)}
                          >
                            <Trash2 size={13} />
                          </ActionIcon>
                        </Tooltip>
                      </Group>
                    </Group>
                  </Paper>
                ))}
              </Stack>
            </>
          )}
        </Stack>
      </Paper>
    
      {/* Внешний IMEI-API (прокси Nginx + кэш 90 дней) */}
      <Paper p="md" radius="md" withBorder style={{ borderColor: '#E2E8F0', backgroundColor: '#FFFFFF' }} data-testid="settings-external-imei-api-card">
        <Stack gap="sm">
          <Group justify="space-between" align="center" wrap="wrap" gap="xs">
            <Box>
              <Text fw={700} size="sm">
                Внешний IMEI-API (iFreeiCloud / Sickw / JSON-прокси)
              </Text>
              <Text size="xs" c="dimmed">
                Запросы идут через серверный Nginx-прокси без хранения ключа API в браузере. Повторные проверки берутся из локального кэша (90 дней).
              </Text>
            </Box>
            <Switch
              label="Включить IMEI-API"
              checked={config.stock.logic.externalImeiEnabled}
              data-testid="settings-external-imei-enabled-switch"
              onChange={(e) =>
                setLogic('stock', { externalImeiEnabled: e.currentTarget.checked })
              }
            />
          </Group>

          <SimpleGrid cols={{ base: 1, sm: 4 }} spacing="sm">
            <SafeSelect
              size="xs"
              label="Режим работы"
              value={config.stock.logic.externalImeiMode}
              onChange={(val) =>
                setLogic('stock', {
                  externalImeiMode: val === 'auto_on_scan' ? 'auto_on_scan' : 'manual',
                })
              }
              data={[
                { value: 'manual', label: 'Вручную по кнопке «Проверить IMEI»' },
                { value: 'auto_on_scan', label: 'Автоматически при каждом скане' },
              ]}
            />
            <SafeSelect
              size="xs"
              label="Провайдер"
              value={config.stock.logic.externalImeiProvider}
              onChange={(val) =>
                setLogic('stock', {
                  externalImeiProvider:
                    val === 'sickw' || val === 'custom' ? val : 'ifreeicloud',
                })
              }
              data={[
                { value: 'ifreeicloud', label: 'iFreeiCloud' },
                { value: 'sickw', label: 'Sickw' },
                { value: 'custom', label: 'Кастомный JSON-прокси' },
              ]}
            />
            <TextInput
              size="xs"
              label="Endpoint Nginx-прокси"
              placeholder="/ext/imei-check"
              value={config.stock.logic.externalImeiEndpoint}
              onChange={(e) =>
                setLogic('stock', { externalImeiEndpoint: e.currentTarget.value })
              }
            />
            <SafeNumberInput
              size="xs"
              label="Дневной лимит (0 = без лимита)"
              min={0}
              max={5000}
              value={config.stock.logic.externalImeiDailyLimit}
              data-testid="settings-imei-daily-limit"
              onChange={(val) =>
                setLogic('stock', {
                  externalImeiDailyLimit: Math.max(0, Math.min(5000, Math.round(val))),
                })
              }
            />
          </SimpleGrid>

          <Group gap="xs" wrap="wrap" align="center">
            <Badge
              variant="light"
              color={imeiApiUsage.limitReached ? 'red' : 'blue'}
              size="sm"
              className="tabular-nums"
              data-testid="settings-imei-usage-today"
            >
              Платных запросов сегодня: {imeiApiUsage.todayApiCalls}
              {imeiApiUsage.dailyLimit > 0 ? ` / ${imeiApiUsage.dailyLimit}` : ' (без лимита)'}
            </Badge>
            <Badge
              variant="light"
              color="teal"
              size="sm"
              className="tabular-nums"
              data-testid="settings-imei-cache-saved"
            >
              Сэкономлено кэшем: {imeiApiUsage.todayCacheHits} сегодня · {imeiApiUsage.totalCacheHits} всего
            </Badge>
            <Button
              type="button"
              size="compact-xs"
              variant="subtle"
              color="gray"
              data-testid="settings-reset-imei-usage-btn"
              onClick={() => {
                resetExternalImeiUsageStats();
                setImeiUsageTick((v) => v + 1);
                notifications.show({
                  color: 'blue',
                  title: 'Счётчик сброшен',
                  message: 'Статистика запросов и экономии IMEI-API обнулена',
                });
              }}
            >
              Сбросить счётчик
            </Button>
          </Group>

          <Group justify="space-between" align="center" wrap="wrap" gap="xs">
            <Button
              type="button"
              size="xs"
              variant="light"
              color="blue"
              loading={imeiApiTesting}
              data-testid="settings-test-imei-api-btn"
              onClick={async () => {
                setImeiApiTesting(true);
                try {
                  const res = await testExternalImeiConnection(
                    config.stock.logic.externalImeiEndpoint,
                    config.stock.logic.externalImeiProvider,
                  );
                  notifications.show({
                    color: res.ok ? 'teal' : 'orange',
                    title: res.ok ? 'Подключение к IMEI-API работает' : 'Ошибка подключения IMEI-API',
                    message: res.message,
                  });
                } finally {
                  setImeiApiTesting(false);
                }
              }}
            >
              Тест подключения IMEI-API
            </Button>

            <Group gap="xs" wrap="nowrap">
              <Badge variant="light" color="blue" size="sm" className="tabular-nums" data-testid="settings-imei-cache-count">
                Сохранено в кэше: {imeiApiCacheCount} IMEI
              </Badge>
              <Button
                type="button"
                size="xs"
                variant="subtle"
                color="red"
                data-testid="settings-clear-imei-cache-btn"
                onClick={() => {
                  clearExternalImeiCache();
                  setImeiApiCacheCount(0);
                  notifications.show({
                    color: 'blue',
                    title: 'Кэш очищен',
                    message: 'Все кэшированные ответы внешнего IMEI-API удалены',
                  });
                }}
              >
                Очистить кэш
              </Button>
            </Group>
          </Group>
        </Stack>
      </Paper>

      {drawerSection && (
        <SectionSettingsDrawer
          opened={drawerSection !== null}
          onClose={() => setDrawerSection(null)}
          section={drawerSection}
          staff={staff}
        />
      )}

      <SafeModal
        opened={resetAllModalOpen}
        onClose={() => setResetAllModalOpen(false)}
        title="Сбросить все разделы к стандартным?"
        size="sm"
        centered
      >
        <Stack gap="md">
          <Text size="sm">
            Все настройки тумблеров, логики, справочников и пользовательских полей по всем 9 разделам
            CRM будут возвращены к заводским значениям.
          </Text>
          <Group justify="flex-end" gap="xs">
            <Button variant="default" size="sm" onClick={() => setResetAllModalOpen(false)}>
              Отмена
            </Button>
            <Button
              color="red"
              size="sm"
              data-testid="module-builder-confirm-reset-all-btn"
              onClick={() => {
                resetAllSections();
                setEditingItemId(null);
                setResetAllModalOpen(false);
                notifications.show({
                  color: 'blue',
                  title: 'Все разделы сброшены',
                  message: 'Настройки всех 9 разделов CRM восстановлены к стандартным значениям',
                });
              }}
            >
              Сбросить всё
            </Button>
          </Group>
        </Stack>
      </SafeModal>
    </Stack>
  );
}
