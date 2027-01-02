import { useMemo, useState } from 'react';
import {
  ActionIcon,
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
  Tabs,
  Text,
  Textarea,
  TextInput,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  IconCheck,
  IconListDetails,
  IconPencil,
  IconPlus,
  IconRotateClockwise2,
  IconSettings,
  IconAdjustmentsHorizontal,
  IconToggleLeft,
  IconTrash,
  IconX,
} from '@tabler/icons-react';
import type { StaffProfile } from '../../api/types';
import { formatMoney } from '../../utils/format';
import {
  clearExternalImeiCache,
  getExternalImeiCacheStats,
  getExternalImeiUsageStats,
  resetExternalImeiUsageStats,
  testExternalImeiConnection,
} from '../imei';
import { setScannerSoundEnabled } from '../../utils/scannerAudio';
import {
  useModuleConfig,
  type CrmModuleConfigV1,
  type CustomFieldType,
  type ModuleSectionKey,
} from '../config/moduleConfig';
import { usePermissions } from '../rbac/permissions';
import { SafeDrawer } from './SafeModal';
import { MoneyInput, SafeNumberInput } from './SafeNumberInput';
import { SafeSelect } from './SafeSelect';

interface SectionToggleMeta {
  key: string;
  label: string;
  description: string;
}

interface SectionDictionaryMeta {
  key: string;
  label: string;
  description: string;
  kind: 'plain' | 'priced' | 'offset';
}

interface SectionMetaDescriptor {
  title: string;
  subtitle: string;
  toggles: readonly SectionToggleMeta[];
  dictionaries: readonly SectionDictionaryMeta[];
}

const SECTION_META: Record<ModuleSectionKey, SectionMetaDescriptor> = {
  pos: {
    title: 'Настройки раздела «Касса»',
    subtitle: 'Видимость блоков кассы, быстрые услуги, причины скидок, логика сканера и свои поля чека.',
    toggles: [
      {
        key: 'showCrossSellChips',
        label: 'Рекомендации допродаж (Cross-Sell)',
        description: 'Чипсы совместимых стёкол, чехлов и аксессуаров под строками смартфонов в чеке.',
      },
      {
        key: 'showQuickServices',
        label: 'Панель быстрых услуг над чеком',
        description: 'Добавление наклейки стекла, переноса данных и настройки в 1 клик.',
      },
      {
        key: 'showPreorderBtn',
        label: 'Кнопка «+ Предзаказ»',
        description: 'Быстрое оформление предзаказа прямо из верхней панели и пустой выдачи кассы.',
      },
      {
        key: 'showArbitraryItemBtn',
        label: 'Кнопка «+ Произвольная позиция»',
        description: 'Добавление разовой услуги или товара без складской карточки в текущий чек.',
      },
      {
        key: 'showTradeInOffset',
        label: 'Блок зачёта Trade-In в чеке',
        description: 'Выкуп устройства клиента в счёт оплаты покупки на кассе.',
      },
      {
        key: 'showDiscountReasons',
        label: 'Чипсы причин ручной скидки',
        description: 'Быстрый выбор причины скидки при редактировании строки чека.',
      },
      {
        key: 'showCustomFields',
        label: 'Произвольные поля чека',
        description: 'Отображать добавленные пользовательские поля в комментарии к продаже.',
      },
    ],
    dictionaries: [
      {
        key: 'quickServices',
        label: 'Быстрые услуги на кассе',
        description: 'Услуги с ценой по умолчанию для мгновенного добавления в чек.',
        kind: 'priced',
      },
      {
        key: 'discountReasons',
        label: 'Причины скидок',
        description: 'Варианты обоснования ручной скидки в чеке.',
        kind: 'plain',
      },
      {
        key: 'expenseCategories',
        label: 'Категории расходов из кассы',
        description: 'Статьи мелких хозрасходов и выдач из кассового ящика.',
        kind: 'plain',
      },
    ],
  },
  stock: {
    title: 'Настройки раздела «Склад и Приёмка»',
    subtitle: 'Колонки таблицы, пороги залежалости, справочники характеристик и правила приёмки.',
    toggles: [
      {
        key: 'showCostColumn',
        label: 'Колонка «Себестоимость»',
        description: 'Отображать закупочную цену в таблице склада (только для ролей с правом просмотра закупа).',
      },
      {
        key: 'showMarginColumn',
        label: 'Колонка «Маржа»',
        description: 'Показывать расчётную прибыль с единицы товара (поверх RBAC).',
      },
      {
        key: 'showSupplierColumn',
        label: 'Колонка «Поставщик»',
        description: 'Показывать источник поступления / поставщика в списке остатков (поверх RBAC).',
      },
      {
        key: 'showTurnoverFilter',
        label: 'Фильтр оборачиваемости и залежалости',
        description: 'Быстрый фильтр и индикаторы залежавшихся позиций на складе.',
      },
      {
        key: 'showPricePreviewInReceive',
        label: 'Сводка рыночных цен в приёмке',
        description: 'Показывать ориентиры цен поставщиков и конкурентов при оприходовании.',
      },
      {
        key: 'showSupplierInReceive',
        label: 'Выбор поставщика в приёмке',
        description: 'Поле поставщика и быстрые чипсы поставщиков в форме приёмки товара.',
      },
      {
        key: 'showSimType',
        label: 'Поле типа SIM / eSIM',
        description: 'Выбор конфигурации SIM + eSIM / Dual SIM / eSIM при приёмке.',
      },
      {
        key: 'showUsedChecklist',
        label: 'Чек-лист проверки Б/У',
        description: 'Блок оценки состояния корпуса, АКБ и диагностики для Б/У устройств.',
      },
      {
        key: 'showCustomFields',
        label: 'Произвольные поля приёмки',
        description: 'Отображать пользовательские поля в форме приёмки на склад.',
      },
    ],
    dictionaries: [
      {
        key: 'memories',
        label: 'Объёмы памяти',
        description: 'Варианты накопителя (64GB, 128GB, 256GB, 512GB, 1TB и др.).',
        kind: 'plain',
      },
      {
        key: 'colors',
        label: 'Цвета устройств',
        description: 'Справочник цветов для приёмки и карточек товаров.',
        kind: 'plain',
      },
      {
        key: 'simTypes',
        label: 'Типы SIM-карт',
        description: 'Варианты SIM / eSIM при оприходовании техники.',
        kind: 'plain',
      },
      {
        key: 'suppliers',
        label: 'Поставщики',
        description: 'Быстрые подсказки поставщиков при приёмке.',
        kind: 'plain',
      },
      {
        key: 'writeOffReasons',
        label: 'Причины списания',
        description: 'Основания для акта списания товара со склада.',
        kind: 'plain',
      },
      {
        key: 'brands',
        label: 'Бренды каталога',
        description: 'Список производителей при создании карточек и приёмке.',
        kind: 'plain',
      },
    ],
  },
  repairs: {
    title: 'Настройки раздела «Ремонты»',
    subtitle: 'Поля квитанции приёмки, прайс работ, чипсы симптомов, автопечать A4 и шаблоны сообщений.',
    toggles: [
      {
        key: 'showImeiLookup',
        label: 'Блок сканирования IMEI / S/N',
        description: 'Поле IMEI / серийного номера с проверкой Luhn и автоопределением модели по TAC.',
      },
      {
        key: 'showPasscode',
        label: 'Поле код-пароля устройства',
        description: 'Ввод ПИН-кода / пароля экрана для проверки функций мастером.',
      },
      {
        key: 'showFmiCheck',
        label: 'Проверка блокировки Find My (FMI)',
        description: 'Переключатель отключения локатора «Найти iPhone» при приёме.',
      },
      {
        key: 'showConditionChips',
        label: 'Чипсы внешнего состояния',
        description: 'Отметки царапин, сколов и следов вскрытия при первичном осмотре.',
      },
      {
        key: 'showEquipmentChips',
        label: 'Чипсы комплектации при приёме',
        description: 'Быстрый выбор комплекта (чехол, SIM, кабель, коробка).',
      },
      {
        key: 'showDeadlineChips',
        label: 'Пресеты обещанного срока готовности',
        description: 'Быстрые кнопки сроков ремонта и плановая дата выдачи.',
      },
      {
        key: 'showPartsCost',
        label: 'Блок запчастей и себестоимости деталей',
        description: 'Учёт запчастей с поставщиком и автовычетом себестоимости из базы ЗП.',
      },
      {
        key: 'showPrepayment',
        label: 'Поле предоплаты при приёме',
        description: 'Ввод аванса клиента и выбор способа оплаты в форме приёмки.',
      },
      {
        key: 'showPhotos',
        label: 'Фотофиксация устройства до ремонта',
        description: 'Прикрепление фотографий внешнего состояния при приёме.',
      },
      {
        key: 'showCustomFields',
        label: 'Произвольные поля ремонта',
        description: 'Отображать добавленные пользовательские поля в карточке приёмки.',
      },
    ],
    dictionaries: [
      {
        key: 'services',
        label: 'Услуги и работы ремонта',
        description: 'Прайс-лист работ сервисного центра с ценами по умолчанию.',
        kind: 'priced',
      },
      {
        key: 'faultChips',
        label: 'Чипсы неисправностей',
        description: 'Типовые симптомы со слов клиента в 1 клик.',
        kind: 'plain',
      },
      {
        key: 'conditionChips',
        label: 'Чипсы внешнего осмотра',
        description: 'Замечания по корпусу и дисплею при приёме.',
        kind: 'plain',
      },
      {
        key: 'equipmentChips',
        label: 'Комплектация при приёме',
        description: 'Элементы комплекта, принимаемые вместе с устройством.',
        kind: 'plain',
      },
      {
        key: 'deadlinePresets',
        label: 'Пресеты сроков ремонта',
        description: 'Шаблоны сроков готовности со смещением в днях.',
        kind: 'offset',
      },
      {
        key: 'brands',
        label: 'Бренды техники в ремонте',
        description: 'Список брендов при оформлении заказа.',
        kind: 'plain',
      },
      {
        key: 'deviceCategories',
        label: 'Категории техники',
        description: 'Типы устройств сервисного центра.',
        kind: 'plain',
      },
    ],
  },
  preorders: {
    title: 'Настройки раздела «Предзаказы»',
    subtitle: 'Поля оформления, обязательность аванса, просрочка, источники лидов и причины отмены.',
    toggles: [
      {
        key: 'showPrepayment',
        label: 'Блок предоплаты при оформлении',
        description: 'Показывать поля суммы аванса, способа оплаты и быстрые пресеты предоплаты.',
      },
      {
        key: 'showExpectedDate',
        label: 'Ожидаемая дата поступления',
        description: 'Поле плановой даты выдачи и быстрые кнопки срока ожидания.',
      },
      {
        key: 'showSupplierNote',
        label: 'Заметка для поставщика / комментарий',
        description: 'Поле комментария по заказу, комплектации и поставщику.',
      },
      {
        key: 'showLeadSource',
        label: 'Источник обращения клиента',
        description: 'Выбор канала привлечения (Авито, Сайт, ТЦ Союз, Рекомендация и др.).',
      },
      {
        key: 'showPreorderCancelChips',
        label: 'Чипсы причин отмены предзаказа',
        description: 'Быстрый выбор причины отказа при отмене предзаказа.',
      },
      {
        key: 'showCustomFields',
        label: 'Произвольные поля предзаказа',
        description: 'Пользовательские поля, сохраняемые в заметку предзаказа.',
      },
    ],
    dictionaries: [
      {
        key: 'leadSources',
        label: 'Источники обращений',
        description: 'Каналы привлечения клиентов в предзаказах.',
        kind: 'plain',
      },
      {
        key: 'cancelReasons',
        label: 'Причины отмены предзаказа',
        description: 'Шаблоны причин закрытия и отмены предзаказа.',
        kind: 'plain',
      },
    ],
  },
  shifts: {
    title: 'Настройки раздела «Смены и касса»',
    subtitle: 'Видимость блоков смены, статьи хозрасходов, ночной контроль и блокировка продаж без смены.',
    toggles: [
      {
        key: 'showEncashmentBlock',
        label: 'Блок инкассации',
        description: 'Кнопка и учёт изъятия наличных из кассы в сейф.',
      },
      {
        key: 'showExpensesBlock',
        label: 'Блок хозрасходов из кассы',
        description: 'Кнопка и журнал мелких расходов из кассового ящика.',
      },
      {
        key: 'showReturnsBlock',
        label: 'Блок возвратов по смене',
        description: 'Отображение возвратов и итогов возвратов в текущей смене.',
      },
      {
        key: 'showCashReconciliation',
        label: 'Блок сверки наличности в кассе',
        description: 'Расчёт ожидаемого остатка наличных и KPI-карточка денежного ящика.',
      },
      {
        key: 'showCustomFields',
        label: 'Произвольные поля кассовых операций',
        description: 'Дополнительные поля при записи хозрасходов и инкассации.',
      },
    ],
    dictionaries: [
      {
        key: 'expenseCategories',
        label: 'Статьи хозрасходов',
        description: 'Категории расходов из кассы (Аренда, Курьер, Упаковка, Хозтовары и др.).',
        kind: 'plain',
      },
    ],
  },
  clients: {
    title: 'Настройки раздела «Клиенты»',
    subtitle: 'Колонки таблицы, быстрые мессенджеры, теги со скидками, источники и свои поля анкеты.',
    toggles: [
      {
        key: 'showPurchaseHistoryCol',
        label: 'Колонка «Покупки»',
        description: 'Количество чеков и дата последнего визита в списке клиентов.',
      },
      {
        key: 'showRepairsHistoryCol',
        label: 'Колонка «Ремонты / Заказы»',
        description: 'История обращений в сервис и предзаказов клиента.',
      },
      {
        key: 'showTotalSpentCol',
        label: 'Колонка «Сумма покупок (LTV)»',
        description: 'Общая сумма всех покупок и средний чек клиента.',
      },
      {
        key: 'showQuickMessengers',
        label: 'Быстрые кнопки WhatsApp / Telegram',
        description: 'Кнопки мгновенного перехода в чат с клиентом прямо из списка.',
      },
      {
        key: 'showClientBirthdayEmail',
        label: 'Дата рождения и E-mail в анкете',
        description: 'Расширенные контактные поля в карточке клиента.',
      },
      {
        key: 'showClientTags',
        label: 'Теги сегментации клиентов',
        description: 'Метки VIP, Постоянный, Опт, Проблемный и др.',
      },
      {
        key: 'showBlacklistSection',
        label: 'Отметка проблемного клиента (ЧС)',
        description: 'Переключатель чёрного списка и предупреждение кассиру.',
      },
      {
        key: 'showCustomFields',
        label: 'Произвольные поля клиента',
        description: 'Пользовательские поля анкеты, сохраняемые в заметку клиента.',
      },
    ],
    dictionaries: [
      {
        key: 'clientTags',
        label: 'Теги клиентов',
        description: 'Метки сегментации клиентской базы.',
        kind: 'plain',
      },
      {
        key: 'leadSources',
        label: 'Источники клиентов',
        description: 'Каналы привлечения покупателей.',
        kind: 'plain',
      },
    ],
  },
  tradeIn: {
    title: 'Настройки раздела «Б/У и Trade-In»',
    subtitle: 'Диагностика, контроль FMI Off, генератор карточки Авито, градации и комплектность.',
    toggles: [
      {
        key: 'showBatteryHealth',
        label: 'Поле состояния АКБ (%)',
        description: 'Учёт процента остаточной ёмкости аккумулятора при оценке и выкупе.',
      },
      {
        key: 'showFmiWarning',
        label: 'Предупреждение и контроль Find My (FMI)',
        description: 'Напоминание о проверке отключения iCloud / Find My перед выкупом.',
      },
      {
        key: 'showAvitoGenerator',
        label: 'Генератор карточки для Авито',
        description: 'Кнопка создания готовой рекламной карточки Б/У устройства для Авито.',
      },
      {
        key: 'showDeductionsChecklist',
        label: 'Чек-лист вычетов за дефекты',
        description: 'Автоматический вычет сумм за износ АКБ, царапины и дефекты.',
      },
      {
        key: 'showInspectionChecklist',
        label: 'Протокол технической проверки',
        description: 'Пошаговый список проверки узлов Б/У устройства.',
      },
      {
        key: 'showSellerPassport',
        label: 'Паспортные данные сдатчика',
        description: 'Блок данных документа клиента для договора купли-продажи.',
      },
      {
        key: 'showCustomFields',
        label: 'Произвольные поля выкупа',
        description: 'Дополнительные пользовательские поля оценки Trade-In.',
      },
    ],
    dictionaries: [
      {
        key: 'checklistItems',
        label: 'Пункты проверки и вычетов Б/У',
        description: 'Пункты диагностики и снижения цены выкупа в рублях.',
        kind: 'priced',
      },
      {
        key: 'conditionGrades',
        label: 'Градации состояния',
        description: 'Оценки внешнего вида Б/У устройства.',
        kind: 'plain',
      },
      {
        key: 'kitOptions',
        label: 'Варианты комплекта Б/У',
        description: 'Комплектность сдаваемого устройства.',
        kind: 'plain',
      },
    ],
  },
  summary: {
    title: 'Настройки «Сводка дня и Аналитика»',
    subtitle: 'Видимость KPI-виджетов, период по умолчанию, планы выручки и учёт расходов в прибыли.',
    toggles: [
      {
        key: 'showRevenueWidget',
        label: 'Виджет «Выручка» и прогресс плана',
        description: 'Отображать карточку выручки и полосу выполнения целевого плана.',
      },
      {
        key: 'showMarginWidget',
        label: 'Виджет «Маржа и чистая прибыль»',
        description: 'Показывать валовую маржу и чистую прибыль (поверх RBAC).',
      },
      {
        key: 'showTopSalesWidget',
        label: 'Виджет «Топ продаж и чеки»',
        description: 'Показывать блок лидеров продаж, чеков и ABC-анализа.',
      },
      {
        key: 'showStockValueWidget',
        label: 'Виджет «Оценка склада и остатки»',
        description: 'Карточка стоимости товарных остатков и залежалости.',
      },
      {
        key: 'showActiveRepairsWidget',
        label: 'Виджет «Активные ремонты и предзаказы»',
        description: 'Операционная сводка по активным заказам сервиса и предзаказам.',
      },
    ],
    dictionaries: [],
  },
  analytics: {
    title: 'Настройки «Сводка дня и Аналитика»',
    subtitle: 'Видимость KPI-виджетов, период по умолчанию, планы выручки и учёт расходов в прибыли.',
    toggles: [
      {
        key: 'showRevenueWidget',
        label: 'Виджет «Выручка» и прогресс плана',
        description: 'Отображать карточку выручки и полосу выполнения целевого плана.',
      },
      {
        key: 'showMarginWidget',
        label: 'Виджет «Маржа и чистая прибыль»',
        description: 'Показывать валовую маржу и чистую прибыль (поверх RBAC).',
      },
      {
        key: 'showTopSalesWidget',
        label: 'Виджет «Топ продаж и чеки»',
        description: 'Показывать блок лидеров продаж, чеков и ABC-анализа.',
      },
      {
        key: 'showStockValueWidget',
        label: 'Виджет «Оценка склада и остатки»',
        description: 'Карточка стоимости товарных остатков и залежалости.',
      },
      {
        key: 'showActiveRepairsWidget',
        label: 'Виджет «Активные ремонты и предзаказы»',
        description: 'Операционная сводка по активным заказам сервиса и предзаказам.',
      },
    ],
    dictionaries: [],
  },
  print: {
    title: 'Настройки «Печать и Мониторинг цен»',
    subtitle: 'Предпросмотр, шаблоны по умолчанию для 1-клик печати, порог отклонения цен и пресеты наценок.',
    toggles: [
      {
        key: 'showPrintPreviewBeforePrint',
        label: 'Показывать предпросмотр перед печатью',
        description: 'Открывать окно предварительного просмотра перед отправкой на принтер.',
      },
      {
        key: 'showCompetitorDiffBadge',
        label: 'Бейдж отклонения от цен конкурентов',
        description: 'Подсвечивать процентную разницу нашей цены относительно рынка.',
      },
    ],
    dictionaries: [
      {
        key: 'markupPresets',
        label: 'Пресеты быстрой наценки',
        description: 'Кнопки мгновенного расчёта розничной цены (+10%, +15%, +3000 ₽ и др.).',
        kind: 'plain',
      },
    ],
  },
  priceMonitor: {
    title: 'Настройки «Печать и Мониторинг цен»',
    subtitle: 'Предпросмотр, шаблоны по умолчанию для 1-клик печати, порог отклонения цен и пресеты наценок.',
    toggles: [
      {
        key: 'showPrintPreviewBeforePrint',
        label: 'Показывать предпросмотр перед печатью',
        description: 'Открывать окно предварительного просмотра перед отправкой на принтер.',
      },
      {
        key: 'showCompetitorDiffBadge',
        label: 'Бейдж отклонения от цен конкурентов',
        description: 'Подсвечивать процентную разницу нашей цены относительно рынка.',
      },
    ],
    dictionaries: [
      {
        key: 'markupPresets',
        label: 'Пресеты быстрой наценки',
        description: 'Кнопки мгновенного расчёта розничной цены (+10%, +15%, +3000 ₽ и др.).',
        kind: 'plain',
      },
    ],
  },
  clientsPreorders: {
    title: 'Настройки «Клиенты и Предзаказы»',
    subtitle: 'Источники трафика, теги клиентов, причины отмены и поля анкеты.',
    toggles: [
      {
        key: 'showClientBirthdayEmail',
        label: 'Дата рождения и E-mail клиента',
        description: 'Расширенные контактные поля в карточке покупателя.',
      },
      {
        key: 'showClientTags',
        label: 'Теги сегментации клиентов',
        description: 'Метки VIP, Постоянный, Оптовик и др.',
      },
      {
        key: 'showBlacklistSection',
        label: 'Отметка проблемного клиента',
        description: 'Предупреждение кассиру и приёмщику по проблемным контактам.',
      },
      {
        key: 'showPreorderCancelChips',
        label: 'Чипсы причин отмены предзаказа',
        description: 'Быстрый выбор причины отказа по предзаказу.',
      },
      {
        key: 'showCustomFields',
        label: 'Произвольные поля карточки',
        description: 'Дополнительные поля клиента и предзаказа.',
      },
    ],
    dictionaries: [
      {
        key: 'leadSources',
        label: 'Источники клиентов',
        description: 'Каналы привлечения покупателей.',
        kind: 'plain',
      },
      {
        key: 'clientTags',
        label: 'Теги клиентов',
        description: 'Метки сегментации клиентской базы.',
        kind: 'plain',
      },
      {
        key: 'cancelReasons',
        label: 'Причины отмены предзаказа',
        description: 'Шаблоны причин закрытия предзаказа.',
        kind: 'plain',
      },
    ],
  },
};

const CUSTOM_FIELD_TYPE_OPTIONS = [
  { value: 'text', label: 'Текст' },
  { value: 'number', label: 'Число' },
  { value: 'boolean', label: 'Галочка' },
  { value: 'select', label: 'Список' },
];

export interface SectionSettingsDrawerProps {
  section: ModuleSectionKey;
  opened: boolean;
  onClose: () => void;
  staff?: StaffProfile | null;
}

export function SectionSettingsDrawer({
  section,
  opened,
  onClose,
  staff,
}: SectionSettingsDrawerProps) {
  const perms = usePermissions(staff);
  const {
    config,
    setToggle,
    setLogic,
    addOption,
    updateOption,
    removeOption,
    resetSection,
    addCustomField,
    removeCustomField,
    toggleCustomFieldHidden,
  } = useModuleConfig(section);

  const meta = SECTION_META[section];
  const [activeTab, setActiveTab] = useState<string>('view');
  const [selectedDictKey, setSelectedDictKey] = useState<string>(
    () => meta.dictionaries[0]?.key ?? '',
  );

  // Добавление и редактирование элементов справочника
  const [newItemLabel, setNewItemLabel] = useState('');
  const [newItemPrice, setNewItemPrice] = useState<number>(0);
  const [newItemOffsetDays, setNewItemOffsetDays] = useState<number>(1);
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [editItemLabel, setEditItemLabel] = useState('');
  const [editItemPrice, setEditItemPrice] = useState<number>(0);
  const [editItemOffsetDays, setEditItemOffsetDays] = useState<number>(0);

  // Конструктор произвольных полей
  const [newFieldOpen, setNewFieldOpen] = useState(false);
  const [newFieldLabel, setNewFieldLabel] = useState('');
  const [newFieldType, setNewFieldType] = useState<CustomFieldType>('text');
  const [newFieldOptionsRaw, setNewFieldOptionsRaw] = useState('');
  const [newFieldRequired, setNewFieldRequired] = useState(false);

  // Подтверждение сброса раздела
  const [confirmReset, setConfirmReset] = useState(false);
  const [imeiTesting, setImeiTesting] = useState(false);
  const [imeiCacheCount, setImeiCacheCount] = useState(() => getExternalImeiCacheStats().count);
  const [imeiUsageVersion, setImeiUsageVersion] = useState(0);
  const imeiUsage = useMemo(
    () => getExternalImeiUsageStats(config.stock.logic.externalImeiDailyLimit),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [config.stock.logic.externalImeiDailyLimit, imeiUsageVersion, opened],
  );

  const activeDictMeta = useMemo(
    () =>
      meta.dictionaries.find((d) => d.key === selectedDictKey) ?? meta.dictionaries[0],
    [meta.dictionaries, selectedDictKey],
  );

  if (!perms.canManageSettings) {
    return null;
  }

  const sectionData = config[section];
  const togglesRecord = sectionData.toggles as Record<string, boolean>;
  const dictsRecord = sectionData.dictionaries as Record<
    string,
    Array<{
      id: string;
      label: string;
      name?: string;
      price?: number;
      defaultPrice?: number;
      offsetDays?: number;
      hidden?: boolean;
    }>
  >;

  const currentDictItems = activeDictMeta ? (dictsRecord[activeDictMeta.key] ?? []) : [];

  const handleAddDictEntry = () => {
    if (!activeDictMeta) return;
    const clean = newItemLabel.trim();
    if (!clean) return;

    addOption(
      section,
      activeDictMeta.key as keyof CrmModuleConfigV1[typeof section]['dictionaries'] & string,
      clean,
      activeDictMeta.kind === 'priced'
        ? { price: newItemPrice, defaultPrice: newItemPrice }
        : activeDictMeta.kind === 'offset'
          ? { offsetDays: newItemOffsetDays }
          : undefined,
    );
    setNewItemLabel('');
    setNewItemPrice(0);
    setNewItemOffsetDays(1);
  };

  const handleStartEditEntry = (item: {
    id: string;
    label: string;
    price?: number;
    defaultPrice?: number;
    offsetDays?: number;
  }) => {
    setEditingItemId(item.id);
    setEditItemLabel(item.label);
    setEditItemPrice(Number(item.price ?? item.defaultPrice ?? 0));
    setEditItemOffsetDays(Number(item.offsetDays ?? 0));
  };

  const handleSaveEditEntry = (itemId: string) => {
    if (!activeDictMeta) return;
    const clean = editItemLabel.trim();
    if (!clean) return;

    updateOption(
      section,
      activeDictMeta.key as keyof CrmModuleConfigV1[typeof section]['dictionaries'] & string,
      itemId,
      {
        label: clean,
        name: clean,
        ...(activeDictMeta.kind === 'priced'
          ? { price: editItemPrice, defaultPrice: editItemPrice }
          : {}),
        ...(activeDictMeta.kind === 'offset' ? { offsetDays: editItemOffsetDays } : {}),
      },
    );
    setEditingItemId(null);
  };

  const handleCreateCustomField = () => {
    const clean = newFieldLabel.trim();
    if (!clean) return;
    const options =
      newFieldType === 'select'
        ? newFieldOptionsRaw
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : undefined;
    addCustomField(section, {
      label: clean,
      type: newFieldType,
      options,
      required: newFieldRequired,
    });
    setNewFieldLabel('');
    setNewFieldType('text');
    setNewFieldOptionsRaw('');
    setNewFieldRequired(false);
    setNewFieldOpen(false);
  };

  const handleConfirmResetSection = () => {
    resetSection(section);
    if (section === 'pos') {
      setScannerSoundEnabled(true);
    }
    setConfirmReset(false);
    notifications.show({
      color: 'teal',
      title: 'Настройки раздела сброшены',
      message: `${meta.title} восстановлены к стандартным значениям`,
    });
  };

  return (
    <SafeDrawer
      opened={opened}
      onClose={() => {
        setConfirmReset(false);
        onClose();
      }}
      position="right"
      size="md"
      boundaryTitle={meta.title}
      data-testid={`section-settings-drawer-${section}`}
      title={
        <Group gap="xs" wrap="nowrap">
          <IconSettings size={18} color="#2563EB" />
          <Box style={{ minWidth: 0 }}>
            <Text fw={700} size="sm" lineClamp={1}>
              {meta.title}
            </Text>
            <Text size="11px" c="dimmed" lineClamp={1}>
              {meta.subtitle}
            </Text>
          </Box>
        </Group>
      }
      footer={
        <Group justify="space-between" align="center" wrap="wrap" gap="xs">
          {confirmReset ? (
            <Group gap={6} wrap="nowrap">
              <Button
                size="xs"
                color="red"
                data-testid="section-settings-reset-confirm-btn"
                onClick={handleConfirmResetSection}
              >
                Подтвердить сброс
              </Button>
              <Button
                size="xs"
                variant="default"
                onClick={() => setConfirmReset(false)}
              >
                Отмена
              </Button>
            </Group>
          ) : (
            <Button
              size="xs"
              variant="subtle"
              color="red"
              leftSection={<IconRotateClockwise2 size={14} />}
              data-testid="section-settings-reset-btn"
              onClick={() => setConfirmReset(true)}
            >
              Сбросить раздел к стандартным
            </Button>
          )}

          <Button
            size="xs"
            color="blue"
            data-testid="section-settings-done-btn"
            onClick={() => {
              setConfirmReset(false);
              onClose();
            }}
          >
            Готово
          </Button>
        </Group>
      }
    >
      <Tabs
        value={activeTab}
        onChange={(v) => setActiveTab(v || 'view')}
        variant="pills"
        radius="md"
      >
        <Tabs.List grow mb="sm">
          <Tabs.Tab
            value="view"
            leftSection={<IconToggleLeft size={14} />}
            data-testid="section-settings-tab-view"
          >
            Поля и вид
          </Tabs.Tab>
          <Tabs.Tab
            value="dictionaries"
            leftSection={<IconListDetails size={14} />}
            data-testid="section-settings-tab-dictionaries"
          >
            Справочники
          </Tabs.Tab>
          <Tabs.Tab
            value="logic"
            leftSection={<IconAdjustmentsHorizontal size={14} />}
            data-testid="section-settings-tab-logic"
          >
            Логика и свои поля
          </Tabs.Tab>
        </Tabs.List>

        {/* Вкладка 1: Поля и вид */}
        <Tabs.Panel value="view">
          <Stack gap="xs">
            {meta.toggles.map((tg) => {
              const checked = Boolean(togglesRecord[tg.key]);
              return (
                <Paper
                  key={tg.key}
                  p="xs"
                  radius="md"
                  withBorder
                  style={{ borderColor: '#E2E8F0', backgroundColor: '#FFFFFF' }}
                >
                  <Group justify="space-between" align="flex-start" wrap="nowrap" gap="sm">
                    <Box style={{ flex: 1, minWidth: 0 }}>
                      <Text size="xs" fw={600}>
                        {tg.label}
                      </Text>
                      <Text size="11px" c="dimmed" mt={2}>
                        {tg.description}
                      </Text>
                    </Box>
                    <Switch
                      size="sm"
                      checked={checked}
                      aria-label={tg.label}
                      data-testid={`section-toggle-${section}-${tg.key}`}
                      onChange={(e) =>
                        setToggle(
                          section,
                          tg.key as keyof CrmModuleConfigV1[typeof section]['toggles'],
                          e.currentTarget.checked,
                        )
                      }
                    />
                  </Group>
                </Paper>
              );
            })}
          </Stack>
        </Tabs.Panel>

        {/* Вкладка 2: Справочники */}
        <Tabs.Panel value="dictionaries">
          {meta.dictionaries.length === 0 ? (
            <Paper p="md" radius="md" withBorder style={{ borderColor: '#E2E8F0', backgroundColor: '#F8FAFC' }}>
              <Text size="xs" c="dimmed">
                В этом разделе нет редактируемых справочников. Настройте видимость виджетов во вкладке «Поля и вид» или планы и правила во вкладке «Логика и свои поля».
              </Text>
            </Paper>
          ) : (
          <Stack gap="sm">
            <SafeSelect
              size="xs"
              label="Выберите справочник раздела"
              allowDeselect={false}
              value={activeDictMeta?.key ?? ''}
              data-testid="section-dict-selector"
              onChange={(val) => {
                if (val) {
                  setSelectedDictKey(val);
                  setEditingItemId(null);
                }
              }}
              data={meta.dictionaries.map((d) => ({
                value: d.key,
                label: `${d.label} (${(dictsRecord[d.key] ?? []).length})`,
              }))}
            />

            {activeDictMeta && (
              <>
                <Text size="11px" c="dimmed">
                  {activeDictMeta.description}
                </Text>

                <Paper
                  p="xs"
                  radius="md"
                  withBorder
                  style={{ borderColor: '#BFDBFE', backgroundColor: '#F8FAFC' }}
                >
                  <Stack gap={6}>
                    <TextInput
                      size="xs"
                      placeholder={
                        activeDictMeta.kind === 'priced'
                          ? 'Название новой услуги…'
                          : 'Новый вариант справочника…'
                      }
                      value={newItemLabel}
                      data-testid="section-dict-new-label"
                      onChange={(e) => setNewItemLabel(e.currentTarget.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddDictEntry();
                        }
                      }}
                    />
                    <Group gap={6} align="flex-end" wrap="wrap">
                      {activeDictMeta.kind === 'priced' && (
                        <MoneyInput
                          size="xs"
                          style={{ flex: '1 1 120px', minWidth: 0 }}
                          placeholder="Цена по умолчанию ₽"
                          aria-label="Цена по умолчанию"
                          hideControls
                          currencySymbol="₽"
                          rightSectionPointerEvents="none"
                          value={newItemPrice}
                          data-testid="section-dict-new-price"
                          onChange={(val) => setNewItemPrice(val)}
                        />
                      )}
                      {activeDictMeta.kind === 'offset' && (
                        <SafeNumberInput
                          size="xs"
                          w={110}
                          placeholder="Дней"
                          aria-label="Смещение в днях"
                          min={0}
                          max={365}
                          allowDecimal={false}
                          hideControls
                          value={newItemOffsetDays}
                          data-testid="section-dict-new-offset"
                          onChange={(val) => setNewItemOffsetDays(val)}
                        />
                      )}
                      <Button
                        size="xs"
                        color="blue"
                        leftSection={<IconPlus size={14} />}
                        data-testid="section-dict-add-btn"
                        onClick={handleAddDictEntry}
                      >
                        Добавить
                      </Button>
                    </Group>
                  </Stack>
                </Paper>

                <Stack gap={4}>
                  {currentDictItems.map((item) => {
                    const isEditing = editingItemId === item.id;
                    const priceVal = Number(item.price ?? item.defaultPrice ?? 0);
                    return (
                      <Paper
                        key={item.id}
                        px="xs"
                        py={6}
                        radius="sm"
                        withBorder
                        style={{ borderColor: '#E2E8F0', backgroundColor: '#FFFFFF' }}
                      >
                        {isEditing ? (
                          <Stack gap={6}>
                            <TextInput
                              size="xs"
                              value={editItemLabel}
                              data-testid={`section-dict-edit-label-${item.id}`}
                              onChange={(e) => setEditItemLabel(e.currentTarget.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  handleSaveEditEntry(item.id);
                                }
                              }}
                            />
                            <Group gap={6} justify="space-between" wrap="wrap">
                              {activeDictMeta.kind === 'priced' && (
                                <MoneyInput
                                  size="xs"
                                  style={{ flex: '1 1 110px', minWidth: 0 }}
                                  hideControls
                                  currencySymbol="₽"
                                  rightSectionPointerEvents="none"
                                  value={editItemPrice}
                                  onChange={(val) => setEditItemPrice(val)}
                                />
                              )}
                              {activeDictMeta.kind === 'offset' && (
                                <SafeNumberInput
                                  size="xs"
                                  w={90}
                                  min={0}
                                  max={365}
                                  allowDecimal={false}
                                  hideControls
                                  value={editItemOffsetDays}
                                  onChange={(val) => setEditItemOffsetDays(val)}
                                />
                              )}
                              <Group gap={4} wrap="nowrap">
                                <ActionIcon
                                  size="sm"
                                  color="teal"
                                  variant="filled"
                                  aria-label="Сохранить пункт"
                                  onClick={() => handleSaveEditEntry(item.id)}
                                >
                                  <IconCheck size={14} />
                                </ActionIcon>
                                <ActionIcon
                                  size="sm"
                                  color="gray"
                                  variant="subtle"
                                  aria-label="Отменить редактирование"
                                  onClick={() => setEditingItemId(null)}
                                >
                                  <IconX size={14} />
                                </ActionIcon>
                              </Group>
                            </Group>
                          </Stack>
                        ) : (
                          <Group justify="space-between" align="center" wrap="nowrap" gap="xs">
                            <Box style={{ flex: 1, minWidth: 0 }}>
                              <Text size="xs" fw={600} lineClamp={1}>
                                {item.label}
                              </Text>
                            </Box>
                            <Group gap={6} wrap="nowrap">
                              {activeDictMeta.kind === 'priced' && (
                                <Badge
                                  size="xs"
                                  variant="light"
                                  color="blue"
                                  className="tabular-nums"
                                >
                                  {priceVal === 0 ? '0 ₽' : formatMoney(priceVal)}
                                </Badge>
                              )}
                              {activeDictMeta.kind === 'offset' && (
                                <Badge
                                  size="xs"
                                  variant="light"
                                  color="indigo"
                                  className="tabular-nums"
                                >
                                  +{item.offsetDays ?? 0} дн.
                                </Badge>
                              )}
                              <ActionIcon
                                size="sm"
                                variant="subtle"
                                color="blue"
                                aria-label={`Изменить ${item.label}`}
                                onClick={() => handleStartEditEntry(item)}
                              >
                                <IconPencil size={13} />
                              </ActionIcon>
                              <ActionIcon
                                size="sm"
                                variant="subtle"
                                color="red"
                                aria-label={`Удалить ${item.label}`}
                                data-testid={`section-dict-remove-${item.id}`}
                                onClick={() =>
                                  removeOption(
                                    section,
                                    activeDictMeta.key as keyof CrmModuleConfigV1[typeof section]['dictionaries'] &
                                      string,
                                    item.id,
                                  )
                                }
                              >
                                <IconX size={13} />
                              </ActionIcon>
                            </Group>
                          </Group>
                        )}
                      </Paper>
                    );
                  })}
                </Stack>
              </>
            )}
          </Stack>
          )}
        </Tabs.Panel>

        {/* Вкладка 3: Логика и свои поля */}
        <Tabs.Panel value="logic">
          <Stack gap="sm">
            <Text size="xs" fw={700} c="dimmed" tt="uppercase">
              Правила и автоматика раздела
            </Text>

            {section === 'pos' && (
              <Stack gap="xs">
                <Paper p="xs" radius="md" withBorder style={{ borderColor: '#E2E8F0' }}>
                  <Group justify="space-between" wrap="nowrap" gap="sm">
                    <Box style={{ flex: 1 }}>
                      <Text size="xs" fw={600}>
                        Строгий запрос IMEI / S/N при продаже техники
                      </Text>
                      <Text size="11px" c="dimmed">
                        Запрашивать серийный номер или IMEI для серийных категорий на кассе.
                      </Text>
                    </Box>
                    <Switch
                      size="sm"
                      checked={config.pos.logic.requireImeiForSerial}
                      data-testid="section-logic-pos-requireImeiForSerial"
                      onChange={(e) =>
                        setLogic('pos', { requireImeiForSerial: e.currentTarget.checked })
                      }
                    />
                  </Group>
                </Paper>

                <Paper p="xs" radius="md" withBorder style={{ borderColor: '#E2E8F0' }}>
                  <Group justify="space-between" wrap="nowrap" gap="sm">
                    <Box style={{ flex: 1 }}>
                      <Text size="xs" fw={600}>
                        Звуковой сигнал сканера штрихкодов
                      </Text>
                      <Text size="11px" c="dimmed">
                        Звуковое подтверждение успешного сканирования и ошибок на кассе.
                      </Text>
                    </Box>
                    <Switch
                      size="sm"
                      checked={config.pos.logic.scannerSoundEnabled}
                      data-testid="section-logic-pos-scannerSoundEnabled"
                      onChange={(e) => {
                        const nextOn = e.currentTarget.checked;
                        setLogic('pos', { scannerSoundEnabled: nextOn });
                        setScannerSoundEnabled(nextOn);
                      }}
                    />
                  </Group>
                </Paper>

                <Paper p="xs" radius="md" withBorder style={{ borderColor: '#E2E8F0' }}>
                  <Group justify="space-between" wrap="nowrap" gap="sm">
                    <Box style={{ flex: 1 }}>
                      <Text size="xs" fw={600}>
                        Автопечать чека сразу после продажи
                      </Text>
                      <Text size="11px" c="dimmed">
                        Автоматически запускать печать кассового чека 80 мм после проведения оплаты.
                      </Text>
                    </Box>
                    <Switch
                      size="sm"
                      checked={config.pos.logic.autoPrintAfterSale}
                      data-testid="section-logic-pos-autoPrintAfterSale"
                      onChange={(e) =>
                        setLogic('pos', { autoPrintAfterSale: e.currentTarget.checked })
                      }
                    />
                  </Group>
                </Paper>
              </Stack>
            )}

            {section === 'stock' && (
              <Stack gap="xs">
                <Paper p="xs" radius="md" withBorder style={{ borderColor: '#E2E8F0' }}>
                  <Group justify="space-between" wrap="nowrap" gap="sm">
                    <Box style={{ flex: 1 }}>
                      <Text size="xs" fw={600}>
                        Автодобавление по скану по умолчанию
                      </Text>
                      <Text size="11px" c="dimmed">
                        Включать потоковое автодобавление при открытии окна приёмки товара.
                      </Text>
                    </Box>
                    <Switch
                      size="sm"
                      checked={config.stock.logic.defaultAutoAddOnScan}
                      data-testid="section-logic-stock-defaultAutoAddOnScan"
                      onChange={(e) =>
                        setLogic('stock', { defaultAutoAddOnScan: e.currentTarget.checked })
                      }
                    />
                  </Group>
                </Paper>

                <SimpleGrid cols={{ base: 1, xs: 2 }} spacing="xs">
                  <SafeNumberInput
                    size="xs"
                    label="Порог внимания (дней)"
                    description="Оранжевый индикатор залежалости"
                    min={1}
                    max={3650}
                    allowDecimal={false}
                    value={config.stock.logic.staleDaysWarning}
                    data-testid="section-logic-stock-staleDaysWarning"
                    onChange={(val) => {
                      const nextWarn = Math.max(1, Math.round(val || 30));
                      const nextCrit = Math.max(
                        nextWarn + 1,
                        config.stock.logic.staleDaysCritical,
                      );
                      setLogic('stock', {
                        staleDaysWarning: nextWarn,
                        staleDaysCritical: nextCrit,
                      });
                    }}
                  />
                  <SafeNumberInput
                    size="xs"
                    label="Критичный порог (дней)"
                    description="Красный индикатор «неликвид»"
                    min={2}
                    max={3650}
                    allowDecimal={false}
                    value={config.stock.logic.staleDaysCritical}
                    data-testid="section-logic-stock-staleDaysCritical"
                    onChange={(val) => {
                      const minAllowed = config.stock.logic.staleDaysWarning + 1;
                      setLogic('stock', {
                        staleDaysCritical: Math.max(minAllowed, Math.round(val || 60)),
                      });
                    }}
                  />
                </SimpleGrid>

                <SafeNumberInput
                  size="xs"
                  label="Защита от падения цены при импорте прайса (%)"
                  description="Блокировать автовыбор позиции, если новая цена ниже текущей более чем на указанный %"
                  min={1}
                  max={99}
                  allowDecimal={false}
                  value={config.stock.logic.maxPriceDropPercent}
                  data-testid="section-logic-stock-maxPriceDropPercent"
                  onChange={(val) =>
                    setLogic('stock', {
                      maxPriceDropPercent: Math.min(99, Math.max(1, Math.round(val || 40))),
                    })
                  }
                />

                <Divider my={4} label="Внешний IMEI-API (Nginx-прокси)" labelPosition="left" />

                <Paper p="xs" radius="md" withBorder style={{ borderColor: '#E2E8F0' }}>
                  <Group justify="space-between" wrap="nowrap" gap="sm">
                    <Box style={{ flex: 1 }}>
                      <Text size="xs" fw={600}>
                        Включить внешний IMEI-API
                      </Text>
                      <Text size="11px" c="dimmed">
                        Определяет точную модель, память, цвет, SIM/eSIM, FMI и SIM-Lock через серверный прокси.
                      </Text>
                    </Box>
                    <Switch
                      size="sm"
                      checked={config.stock.logic.externalImeiEnabled}
                      data-testid="section-logic-stock-externalImeiEnabled"
                      onChange={(e) =>
                        setLogic('stock', { externalImeiEnabled: e.currentTarget.checked })
                      }
                    />
                  </Group>
                </Paper>

                <SimpleGrid cols={{ base: 1, xs: 2 }} spacing="xs">
                  <SafeSelect
                    size="xs"
                    label="Режим проверки IMEI"
                    value={config.stock.logic.externalImeiMode}
                    onChange={(val) =>
                      setLogic('stock', {
                        externalImeiMode: val === 'auto_on_scan' ? 'auto_on_scan' : 'manual',
                      })
                    }
                    data={[
                      { value: 'manual', label: 'По кнопке «Проверить IMEI»' },
                      { value: 'auto_on_scan', label: 'Автоматически при скане' },
                    ]}
                  />
                  <SafeSelect
                    size="xs"
                    label="Провайдер IMEI-API"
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
                </SimpleGrid>

                <SimpleGrid cols={{ base: 1, xs: 2 }} spacing="xs">
                  <TextInput
                    size="xs"
                    label="Endpoint прокси"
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
                    data-testid="section-logic-stock-externalImeiDailyLimit"
                    onChange={(val) =>
                      setLogic('stock', {
                        externalImeiDailyLimit: Math.max(0, Math.min(5000, Math.round(val))),
                      })
                    }
                  />
                </SimpleGrid>

                <Group gap={6} wrap="wrap">
                  <Badge
                    size="xs"
                    variant="light"
                    color={imeiUsage.limitReached ? 'red' : 'blue'}
                    className="tabular-nums"
                    data-testid="section-imei-usage-today"
                  >
                    Сегодня: {imeiUsage.todayApiCalls}
                    {imeiUsage.dailyLimit > 0 ? ` / ${imeiUsage.dailyLimit}` : ' (без лимита)'}
                  </Badge>
                  <Badge
                    size="xs"
                    variant="light"
                    color="teal"
                    className="tabular-nums"
                    data-testid="section-imei-cache-saved"
                  >
                    Сэкономлено кэшем: {imeiUsage.todayCacheHits} (всего {imeiUsage.totalCacheHits})
                  </Badge>
                  <Button
                    type="button"
                    size="compact-xs"
                    variant="subtle"
                    color="gray"
                    onClick={() => {
                      resetExternalImeiUsageStats();
                      setImeiUsageVersion((v) => v + 1);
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
                    loading={imeiTesting}
                    data-testid="section-stock-test-imei-api-btn"
                    onClick={async () => {
                      setImeiTesting(true);
                      try {
                        const res = await testExternalImeiConnection(
                          config.stock.logic.externalImeiEndpoint,
                          config.stock.logic.externalImeiProvider,
                        );
                        notifications.show({
                          color: res.ok ? 'teal' : 'orange',
                          title: res.ok ? 'IMEI-API доступен' : 'IMEI-API недоступен',
                          message: res.message,
                        });
                      } finally {
                        setImeiTesting(false);
                      }
                    }}
                  >
                    Тест подключения IMEI-API
                  </Button>
                  <Group gap="xs" wrap="nowrap">
                    <Badge size="xs" variant="light" color="gray" className="tabular-nums">
                      В кэше: {imeiCacheCount} IMEI
                    </Badge>
                    <Button
                      type="button"
                      size="compact-xs"
                      variant="subtle"
                      color="red"
                      onClick={() => {
                        clearExternalImeiCache();
                        setImeiCacheCount(0);
                        notifications.show({
                          color: 'blue',
                          title: 'Кэш IMEI очищен',
                          message: 'Локальный кэш проверок внешнего IMEI-API очищен',
                        });
                      }}
                    >
                      Очистить кэш
                    </Button>
                  </Group>
                </Group>
              </Stack>
            )}

            {section === 'repairs' && (
              <Stack gap="xs">
                <Paper p="xs" radius="md" withBorder style={{ borderColor: '#E2E8F0' }}>
                  <Group justify="space-between" wrap="nowrap" gap="sm">
                    <Box style={{ flex: 1 }}>
                      <Text size="xs" fw={600}>
                        Автообучение базы TAC по принятым ремонтам
                      </Text>
                      <Text size="11px" c="dimmed">
                        Запоминать связку первых 8 цифр IMEI и модели устройства для следующих приёмок.
                      </Text>
                    </Box>
                    <Switch
                      size="sm"
                      checked={config.repairs.logic.autoLearnTac}
                      data-testid="section-logic-repairs-autoLearnTac"
                      onChange={(e) =>
                        setLogic('repairs', { autoLearnTac: e.currentTarget.checked })
                      }
                    />
                  </Group>
                </Paper>

                <Paper p="xs" radius="md" withBorder style={{ borderColor: '#E2E8F0' }}>
                  <Group justify="space-between" wrap="nowrap" gap="sm">
                    <Box style={{ flex: 1 }}>
                      <Text size="xs" fw={600}>
                        Автопечать квитанции A4 при сохранении заказа
                      </Text>
                      <Text size="11px" c="dimmed">
                        Автоматически формировать печатный акт приёма на 1 лист A4 сразу после создания ремонта.
                      </Text>
                    </Box>
                    <Switch
                      size="sm"
                      checked={config.repairs.logic.autoPrintA4OnSave}
                      data-testid="section-logic-repairs-autoPrintA4OnSave"
                      onChange={(e) =>
                        setLogic('repairs', { autoPrintA4OnSave: e.currentTarget.checked })
                      }
                    />
                  </Group>
                </Paper>

                <Paper
                  p="xs"
                  radius="md"
                  withBorder
                  style={{ borderColor: '#E2E8F0', backgroundColor: '#F8FAFC' }}
                >
                  <Stack gap="xs">
                    <Box>
                      <Text size="xs" fw={600}>
                        Шаблоны сообщений клиенту (WhatsApp / Telegram)
                      </Text>
                      <Text size="11px" c="dimmed">
                        Переменные: {'{clientName}'}, {'{model}'}, {'{orderNumber}'}, {'{sum}'},{' '}
                        {'{storeName}'}
                      </Text>
                    </Box>
                    <Textarea
                      size="xs"
                      minRows={2}
                      autosize
                      label="Готов к выдаче"
                      value={config.repairs.logic.statusMessageTemplates.ready}
                      data-testid="section-logic-repairs-tpl-ready"
                      onChange={(e) =>
                        setLogic('repairs', {
                          statusMessageTemplates: {
                            ...config.repairs.logic.statusMessageTemplates,
                            ready: e.currentTarget.value,
                          },
                        })
                      }
                    />
                    <Textarea
                      size="xs"
                      minRows={2}
                      autosize
                      label="Согласование стоимости / диагностики"
                      value={config.repairs.logic.statusMessageTemplates.awaitingApproval}
                      data-testid="section-logic-repairs-tpl-approval"
                      onChange={(e) =>
                        setLogic('repairs', {
                          statusMessageTemplates: {
                            ...config.repairs.logic.statusMessageTemplates,
                            awaitingApproval: e.currentTarget.value,
                          },
                        })
                      }
                    />
                    <Textarea
                      size="xs"
                      minRows={2}
                      autosize
                      label="Принят в ремонт"
                      value={config.repairs.logic.statusMessageTemplates.accepted}
                      data-testid="section-logic-repairs-tpl-accepted"
                      onChange={(e) =>
                        setLogic('repairs', {
                          statusMessageTemplates: {
                            ...config.repairs.logic.statusMessageTemplates,
                            accepted: e.currentTarget.value,
                          },
                        })
                      }
                    />
                  </Stack>
                </Paper>
              </Stack>
            )}

            {section === 'preorders' && (
              <Stack gap="xs">
                <Paper p="xs" radius="md" withBorder style={{ borderColor: '#E2E8F0' }}>
                  <Group justify="space-between" wrap="nowrap" gap="sm">
                    <Box style={{ flex: 1 }}>
                      <Text size="xs" fw={600}>
                        Обязательная предоплата при создании предзаказа
                      </Text>
                      <Text size="11px" c="dimmed">
                        Не позволять оформлять предзаказ с нулевым авансом.
                      </Text>
                    </Box>
                    <Switch
                      size="sm"
                      checked={config.preorders.logic.requirePrepaymentOnCreate}
                      data-testid="section-logic-preorders-requirePrepaymentOnCreate"
                      onChange={(e) =>
                        setLogic('preorders', {
                          requirePrepaymentOnCreate: e.currentTarget.checked,
                        })
                      }
                    />
                  </Group>
                </Paper>

                <SafeNumberInput
                  size="xs"
                  label="Подсветка просрочки даты поступления (дней)"
                  description="Подсвечивать просроченный предзаказ, если ожидаемая дата прошла на N или более дней"
                  min={0}
                  max={365}
                  allowDecimal={false}
                  value={config.preorders.logic.highlightOverdueDays}
                  data-testid="section-logic-preorders-highlightOverdueDays"
                  onChange={(val) =>
                    setLogic('preorders', {
                      highlightOverdueDays: Math.max(0, Math.min(365, Math.round(val || 0))),
                    })
                  }
                />
              </Stack>
            )}

            {section === 'shifts' && (
              <Stack gap="xs">
                <Paper p="xs" radius="md" withBorder style={{ borderColor: '#E2E8F0' }}>
                  <Group justify="space-between" wrap="nowrap" gap="sm">
                    <Box style={{ flex: 1 }}>
                      <Text size="xs" fw={600}>
                        Предупреждать о незакрытой вчерашней смене
                      </Text>
                      <Text size="11px" c="dimmed">
                        Показывать предупреждение, если текущая смена была открыта до полуночи (в прошлые сутки).
                      </Text>
                    </Box>
                    <Switch
                      size="sm"
                      checked={config.shifts.logic.warnMidnightOpenShift}
                      data-testid="section-logic-shifts-warnMidnightOpenShift"
                      onChange={(e) =>
                        setLogic('shifts', {
                          warnMidnightOpenShift: e.currentTarget.checked,
                        })
                      }
                    />
                  </Group>
                </Paper>

                <Paper p="xs" radius="md" withBorder style={{ borderColor: '#E2E8F0' }}>
                  <Group justify="space-between" wrap="nowrap" gap="sm">
                    <Box style={{ flex: 1 }}>
                      <Text size="xs" fw={600}>
                        Блокировать продажи без открытой смены
                      </Text>
                      <Text size="11px" c="dimmed">
                        Требовать открытия кассовой смены перед проведением чеков и приёмом авансов.
                      </Text>
                    </Box>
                    <Switch
                      size="sm"
                      checked={config.shifts.logic.blockSalesWithoutOpenShift}
                      data-testid="section-logic-shifts-blockSalesWithoutOpenShift"
                      onChange={(e) =>
                        setLogic('shifts', {
                          blockSalesWithoutOpenShift: e.currentTarget.checked,
                        })
                      }
                    />
                  </Group>
                </Paper>
              </Stack>
            )}

            {section === 'clients' && (
              <Stack gap="xs">
                <Paper p="xs" radius="md" withBorder style={{ borderColor: '#E2E8F0' }}>
                  <Group justify="space-between" wrap="nowrap" gap="sm">
                    <Box style={{ flex: 1 }}>
                      <Text size="xs" fw={600}>
                        Автоматически применять скидку по тегу клиента
                      </Text>
                      <Text size="11px" c="dimmed">
                        Подставлять процент скидки из таблицы тегов при выборе клиента.
                      </Text>
                    </Box>
                    <Switch
                      size="sm"
                      checked={config.clients.logic.autoApplyTagDiscount}
                      data-testid="section-logic-clients-autoApplyTagDiscount"
                      onChange={(e) =>
                        setLogic('clients', {
                          autoApplyTagDiscount: e.currentTarget.checked,
                        })
                      }
                    />
                  </Group>
                </Paper>

                <Paper p="xs" radius="md" withBorder style={{ borderColor: '#E2E8F0', backgroundColor: '#F8FAFC' }}>
                  <Stack gap={6}>
                    <Text size="xs" fw={600}>
                      Скидки по тегам (%)
                    </Text>
                    {config.clients.dictionaries.clientTags
                      .filter((t) => !t.hidden)
                      .map((tag) => (
                        <Group key={tag.id} justify="space-between" wrap="nowrap" gap="xs">
                          <Text size="xs" fw={500} lineClamp={1} style={{ flex: 1 }}>
                            {tag.label}
                          </Text>
                          <SafeNumberInput
                            size="xs"
                            w={96}
                            min={0}
                            max={99}
                            suffix=" %"
                            hideControls
                            value={Number(config.clients.logic.tagDiscounts[tag.label] ?? 0)}
                            onChange={(val) =>
                              setLogic('clients', {
                                tagDiscounts: {
                                  ...config.clients.logic.tagDiscounts,
                                  [tag.label]: Math.max(0, Math.min(99, Number(val) || 0)),
                                },
                              })
                            }
                          />
                        </Group>
                      ))}
                  </Stack>
                </Paper>
              </Stack>
            )}

            {section === 'tradeIn' && (
              <Stack gap="xs">
                <Paper p="xs" radius="md" withBorder style={{ borderColor: '#E2E8F0' }}>
                  <Group justify="space-between" wrap="nowrap" gap="sm">
                    <Box style={{ flex: 1 }}>
                      <Text size="xs" fw={600}>
                        Блокировать выкуп без отметки FMI Off
                      </Text>
                      <Text size="11px" c="dimmed">
                        Запрещать завершение выкупа / Trade-In, пока не подтверждено отключение «Найти iPhone» (FMI Off).
                      </Text>
                    </Box>
                    <Switch
                      size="sm"
                      checked={config.tradeIn.logic.blockBuybackWithoutFmiOff}
                      data-testid="section-logic-tradeIn-blockBuybackWithoutFmiOff"
                      onChange={(e) =>
                        setLogic('tradeIn', {
                          blockBuybackWithoutFmiOff: e.currentTarget.checked,
                        })
                      }
                    />
                  </Group>
                </Paper>

                <Textarea
                  size="xs"
                  minRows={2}
                  autosize
                  label="Текст подписи карточки Авито по умолчанию"
                  description="Подставляется в генератор карточки Б/У для Авито (оплата только полная, без кредитных формулировок)."
                  value={config.tradeIn.logic.avitoDefaultFooterText}
                  data-testid="section-logic-tradeIn-avitoDefaultFooterText"
                  onChange={(e) =>
                    setLogic('tradeIn', {
                      avitoDefaultFooterText: e.currentTarget.value,
                    })
                  }
                />
              </Stack>
            )}

            {(section === 'summary' || section === 'analytics') && (
              <Stack gap="xs">
                <SafeSelect
                  size="xs"
                  label="Период по умолчанию"
                  allowDeselect={false}
                  value={config.summary.logic.defaultPeriod}
                  data-testid="section-logic-summary-defaultPeriod"
                  data={[
                    { value: 'today', label: 'Сегодня' },
                    { value: '7d', label: '7 дней' },
                    { value: '30d', label: '30 дней' },
                  ]}
                  onChange={(val) => {
                    if (val === 'today' || val === '7d' || val === '30d') {
                      setLogic(section, { defaultPeriod: val });
                    }
                  }}
                />

                <SimpleGrid cols={{ base: 1, xs: 2 }} spacing="xs">
                  <MoneyInput
                    size="xs"
                    label="Дневной план выручки (₽)"
                    description="0 — использовать план точки"
                    hideControls
                    currencySymbol="₽"
                    value={config.summary.logic.dailyRevenueTarget}
                    data-testid="section-logic-summary-dailyRevenueTarget"
                    onChange={(val) =>
                      setLogic(section, { dailyRevenueTarget: Math.max(0, Math.round(val || 0)) })
                    }
                  />
                  <MoneyInput
                    size="xs"
                    label="Месячный план выручки (₽)"
                    description="Показывает прогресс в Аналитике"
                    hideControls
                    currencySymbol="₽"
                    value={config.summary.logic.monthlyRevenueTarget}
                    data-testid="section-logic-summary-monthlyRevenueTarget"
                    onChange={(val) =>
                      setLogic(section, { monthlyRevenueTarget: Math.max(0, Math.round(val || 0)) })
                    }
                  />
                </SimpleGrid>

                <Paper p="xs" radius="md" withBorder style={{ borderColor: '#E2E8F0' }}>
                  <Group justify="space-between" wrap="nowrap" gap="sm">
                    <Box style={{ flex: 1 }}>
                      <Text size="xs" fw={600}>
                        Вычитать расходы из чистой прибыли
                      </Text>
                      <Text size="11px" c="dimmed">
                        Учитывать операционные и кассовые расходы при расчёте чистой прибыли.
                      </Text>
                    </Box>
                    <Switch
                      size="sm"
                      checked={config.summary.logic.deductExpensesFromNetProfit}
                      data-testid="section-logic-summary-deductExpensesFromNetProfit"
                      onChange={(e) =>
                        setLogic(section, {
                          deductExpensesFromNetProfit: e.currentTarget.checked,
                        })
                      }
                    />
                  </Group>
                </Paper>
              </Stack>
            )}

            {(section === 'print' || section === 'priceMonitor') && (
              <Stack gap="xs">
                <TextInput
                  size="xs"
                  label="ID шаблона этикетки по умолчанию (1-клик)"
                  placeholder="Оставьте пустым для системного шаблона"
                  value={config.print.logic.defaultLabelTemplateId}
                  data-testid="section-logic-print-defaultLabelTemplateId"
                  onChange={(e) =>
                    setLogic(section, { defaultLabelTemplateId: e.currentTarget.value })
                  }
                />
                <TextInput
                  size="xs"
                  label="ID шаблона ценника по умолчанию (1-клик)"
                  placeholder="Оставьте пустым для системного шаблона"
                  value={config.print.logic.defaultPriceTagTemplateId}
                  data-testid="section-logic-print-defaultPriceTagTemplateId"
                  onChange={(e) =>
                    setLogic(section, { defaultPriceTagTemplateId: e.currentTarget.value })
                  }
                />
                <TextInput
                  size="xs"
                  label="ID шаблона A4 (квитанция / акт) по умолчанию"
                  placeholder="Оставьте пустым для системного шаблона"
                  value={config.print.logic.defaultA4TemplateId}
                  data-testid="section-logic-print-defaultA4TemplateId"
                  onChange={(e) =>
                    setLogic(section, { defaultA4TemplateId: e.currentTarget.value })
                  }
                />
                <SafeNumberInput
                  size="xs"
                  label="Порог подсветки отклонения цены от конкурентов (%)"
                  description="Подсвечивать позицию в мониторинге, если наша цена отличается от рынка на N% и выше"
                  min={1}
                  max={99}
                  allowDecimal={false}
                  value={config.print.logic.priceDiffAlertPercent}
                  data-testid="section-logic-print-priceDiffAlertPercent"
                  onChange={(val) =>
                    setLogic(section, {
                      priceDiffAlertPercent: Math.max(1, Math.min(99, Math.round(val || 5))),
                    })
                  }
                />
              </Stack>
            )}

            <Divider my={4} />

            {/* Конструктор произвольных полей */}
            <Group justify="space-between" align="center">
              <Box>
                <Text size="xs" fw={700} c="dimmed" tt="uppercase">
                  Свои поля раздела
                </Text>
                <Text size="11px" c="dimmed">
                  Сериализуются в существующее текстовое поле без изменения схемы БД.
                </Text>
              </Box>
              <Button
                size="compact-xs"
                variant={newFieldOpen ? 'filled' : 'light'}
                color="blue"
                leftSection={<IconPlus size={12} />}
                data-testid="section-custom-field-open-btn"
                onClick={() => setNewFieldOpen((v) => !v)}
              >
                Добавить поле
              </Button>
            </Group>

            {newFieldOpen && (
              <Paper
                p="xs"
                radius="md"
                withBorder
                style={{ borderColor: '#BFDBFE', backgroundColor: '#EFF6FF' }}
              >
                <Stack gap="xs">
                  <TextInput
                    size="xs"
                    label="Название поля"
                    placeholder="Например: Номер ячейки хранения"
                    value={newFieldLabel}
                    data-testid="section-custom-field-label"
                    onChange={(e) => setNewFieldLabel(e.currentTarget.value)}
                  />
                  <SimpleGrid cols={2} spacing="xs">
                    <SafeSelect
                      size="xs"
                      label="Тип поля"
                      allowDeselect={false}
                      value={newFieldType}
                      data={CUSTOM_FIELD_TYPE_OPTIONS}
                      data-testid="section-custom-field-type"
                      onChange={(val) => {
                        if (val) setNewFieldType(val as CustomFieldType);
                      }}
                    />
                    <Box pt={22}>
                      <Checkbox
                        size="xs"
                        label="Обязательное"
                        checked={newFieldRequired}
                        data-testid="section-custom-field-required"
                        onChange={(e) => setNewFieldRequired(e.currentTarget.checked)}
                      />
                    </Box>
                  </SimpleGrid>

                  {newFieldType === 'select' && (
                    <TextInput
                      size="xs"
                      label="Варианты списка (через запятую)"
                      placeholder="Полка А, Полка Б, Сейф"
                      value={newFieldOptionsRaw}
                      data-testid="section-custom-field-options"
                      onChange={(e) => setNewFieldOptionsRaw(e.currentTarget.value)}
                    />
                  )}

                  <Group justify="flex-end" gap="xs">
                    <Button
                      size="xs"
                      variant="default"
                      onClick={() => setNewFieldOpen(false)}
                    >
                      Отмена
                    </Button>
                    <Button
                      size="xs"
                      color="blue"
                      data-testid="section-custom-field-submit"
                      onClick={handleCreateCustomField}
                    >
                      Сохранить поле
                    </Button>
                  </Group>
                </Stack>
              </Paper>
            )}

            {sectionData.customFields.length === 0 ? (
              <Text size="xs" c="dimmed">
                Пользовательские поля ещё не добавлены.
              </Text>
            ) : (
              <Stack gap={6}>
                {sectionData.customFields.map((cf) => (
                  <Paper
                    key={cf.id}
                    px="xs"
                    py={6}
                    radius="sm"
                    withBorder
                    style={{ borderColor: '#E2E8F0', backgroundColor: '#FFFFFF' }}
                  >
                    <Group justify="space-between" align="center" wrap="nowrap" gap="xs">
                      <Box style={{ flex: 1, minWidth: 0 }}>
                        <Group gap={6} wrap="wrap">
                          <Text size="xs" fw={600}>
                            {cf.label}
                          </Text>
                          <Badge size="xs" variant="light" color="gray">
                            {CUSTOM_FIELD_TYPE_OPTIONS.find((o) => o.value === cf.type)?.label ??
                              cf.type}
                          </Badge>
                          {cf.required && (
                            <Badge size="xs" variant="light" color="red">
                              Обязательное
                            </Badge>
                          )}
                        </Group>
                      </Box>
                      <Group gap={6} wrap="nowrap">
                        <Switch
                          size="xs"
                          checked={!cf.hidden}
                          aria-label={`Активность поля ${cf.label}`}
                          onChange={(e) =>
                            toggleCustomFieldHidden(section, cf.id, !e.currentTarget.checked)
                          }
                        />
                        <ActionIcon
                          size="sm"
                          variant="subtle"
                          color="red"
                          aria-label={`Удалить поле ${cf.label}`}
                          data-testid={`section-custom-field-remove-${cf.id}`}
                          onClick={() => removeCustomField(section, cf.id)}
                        >
                          <IconTrash size={13} />
                        </ActionIcon>
                      </Group>
                    </Group>
                  </Paper>
                ))}
              </Stack>
            )}
          </Stack>
        </Tabs.Panel>
      </Tabs>
    </SafeDrawer>
  );
}

export interface SectionSettingsButtonProps {
  section: ModuleSectionKey;
  staff?: StaffProfile | null;
  'data-testid'?: string;
}

export function SectionSettingsButton({
  section,
  staff,
  'data-testid': dataTestId,
}: SectionSettingsButtonProps) {
  const perms = usePermissions(staff);
  const [opened, setOpened] = useState(false);

  if (!perms.canManageSettings) {
    return null;
  }

  return (
    <>
      <Tooltip label="Настройки раздела" withArrow>
        <ActionIcon
          variant="subtle"
          color="gray"
          size="lg"
          radius="md"
          aria-label="Настройки раздела"
          data-testid={dataTestId ?? `section-settings-btn-${section}`}
          onClick={() => setOpened(true)}
        >
          <IconSettings size={20} stroke={1.8} />
        </ActionIcon>
      </Tooltip>

      <SectionSettingsDrawer
        section={section}
        opened={opened}
        onClose={() => setOpened(false)}
        staff={staff}
      />
    </>
  );
}
