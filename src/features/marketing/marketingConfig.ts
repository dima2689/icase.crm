import { isClientSecretAccessBlocked } from '../../utils/clientSecretHygiene';
import { pushCloudUiSetting } from '../settings/cloudConfigSync';
import type { StockRow } from '../../api/types';
import { syncExtProxySecretsToServer } from '../../utils/extProxyAuth';
import { getLocationOverrideById } from '../locations/useVisibleLocations';
import {
  loadTelegramAlertsConfig,
  normalizeTelegramTargetId,
} from '../notifications/telegramBotService';

export const MARKETING_CONFIG_STORAGE_KEY = 'crm_marketing_export_config_v1';
export const MARKETING_UPDATED_EVENT = 'crm-marketing-config-updated';

export type AvitoListingFeeMode = 'Package' | 'PackageSingle' | 'Single';

export interface MarketingExportConfig {
  // 1. Telegram-канал
  channelId: string;
  /** Опциональный отдельный токен бота для канала; если пуст — берётся botToken из crm_telegram_alerts_config или серверного прокси */
  customBotToken: string;
  hasServerBotToken?: boolean;
  storeName: string;
  storeAddress: string;
  managerContact: string;
  newPostTemplate: string;
  usedPostTemplate: string;

  // 2. Авито XML (Автозагрузка v3)
  avitoAddress: string;
  avitoContactPhone: string;
  avitoManagerName: string;
  avitoListingFee: AvitoListingFeeMode;
  avitoConditionNew: string;
  avitoConditionUsed: string;

  // 3. Локальные отметки опубликованных в Telegram позиций (ключ -> ISO timestamp)
  publishedTelegramMap: Record<string, string>;
}

export const DEFAULT_NEW_POST_TEMPLATE = `✨ {{model}}
💾 Память / цвет: {{storage}} {{color}}

💰 Цена: {{price}} ₽
🏷 Старая цена: {{old_price}} ₽
📝 {{comment}}

✓ Оригинал • Гарантия 1 год
✓ Перенос данных в подарок

📍 {{store_name}} — {{store_address}}
📩 Бронь и вопросы: {{manager_contact}}`;

export const DEFAULT_USED_POST_TEMPLATE = `🔥 Б/У • ПРОВЕРЕНО
📱 {{model}}
💾 Память / цвет: {{storage}} {{color}}
🔋 АКБ: {{battery}}%
✨ Состояние и комплект: {{condition}}
📝 {{comment}}

💰 Цена: {{price}} ₽
🏷 Старая цена: {{old_price}} ₽

✓ Гарантия • Перенос данных в подарок

📍 {{store_name}} — {{store_address}}
📩 Бронь и живые фото в ЛС: {{manager_contact}}`;

export const TELEGRAM_TEMPLATE_VARIABLES: ReadonlyArray<{
  token: string;
  label: string;
}> = [
  { token: '{{model}}', label: 'Модель' },
  { token: '{{storage}}', label: 'Память' },
  { token: '{{color}}', label: 'Цвет' },
  { token: '{{price}}', label: 'Цена' },
  { token: '{{old_price}}', label: 'Старая цена' },
  { token: '{{battery}}', label: '% АКБ' },
  { token: '{{condition}}', label: 'Состояние / комплект' },
  { token: '{{comment}}', label: 'Комментарий' },
  { token: '{{store_name}}', label: 'Магазин' },
  { token: '{{store_address}}', label: 'Адрес' },
  { token: '{{manager_contact}}', label: 'Контакт менеджера' },
];

export function createDefaultMarketingConfig(): MarketingExportConfig {
  return {
    channelId: '',
    customBotToken: '',
    hasServerBotToken: false,
    storeName: 'iCase',
    storeAddress: 'Дзержинск, ТЦ Союз, Циолковского 76А, 1 этаж',
    managerContact: '@iCase152',
    newPostTemplate: DEFAULT_NEW_POST_TEMPLATE,
    usedPostTemplate: DEFAULT_USED_POST_TEMPLATE,
    avitoAddress: 'Нижегородская область, Дзержинск, проспект Циолковского, 76А',
    avitoContactPhone: '+7 (986) 152-52-52',
    avitoManagerName: 'Менеджер iCase',
    avitoListingFee: 'Package',
    avitoConditionNew: 'Новое',
    avitoConditionUsed: 'Б/у',
    publishedTelegramMap: {},
  };
}

function isValidListingFee(val: unknown): val is AvitoListingFeeMode {
  return val === 'Package' || val === 'PackageSingle' || val === 'Single';
}

function sanitizePublishedMap(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object') return {};
  const out: Record<string, string> = {};
  const entries = Object.entries(raw as Record<string, unknown>).slice(-2000);
  for (const [k, v] of entries) {
    if (k && typeof v === 'string' && v) {
      out[k] = v;
    }
  }
  return out;
}

export function normalizeTelegramChannelId(rawChannel: string): string {
  return normalizeTelegramTargetId(rawChannel);
}

export function normalizeTelegramBotToken(rawToken: string): string {
  const trimmed = String(rawToken ?? '').trim();
  if (/^bot\d+:/i.test(trimmed)) {
    return trimmed.slice(3);
  }
  return trimmed;
}

export function loadMarketingConfig(): MarketingExportConfig {
  const defaults = createDefaultMarketingConfig();
  if (typeof window === 'undefined') return defaults;

  try {
    const raw = window.localStorage.getItem(MARKETING_CONFIG_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<MarketingExportConfig>;
    if (!parsed || typeof parsed !== 'object') return defaults;

    const resolvedCustomToken =
      !isClientSecretAccessBlocked() && typeof parsed.customBotToken === 'string'
        ? normalizeTelegramBotToken(parsed.customBotToken)
        : '';

    return {
      channelId:
        typeof parsed.channelId === 'string'
          ? normalizeTelegramChannelId(parsed.channelId)
          : defaults.channelId,
      customBotToken: resolvedCustomToken,
      hasServerBotToken: Boolean(parsed.hasServerBotToken || resolvedCustomToken),
      storeName:
        typeof parsed.storeName === 'string' && parsed.storeName.trim()
          ? parsed.storeName.trim()
          : defaults.storeName,
      storeAddress:
        typeof parsed.storeAddress === 'string' && parsed.storeAddress.trim()
          ? parsed.storeAddress.trim()
          : defaults.storeAddress,
      managerContact:
        typeof parsed.managerContact === 'string' && parsed.managerContact.trim()
          ? parsed.managerContact.trim()
          : defaults.managerContact,
      newPostTemplate:
        typeof parsed.newPostTemplate === 'string' && parsed.newPostTemplate.trim()
          ? parsed.newPostTemplate
          : defaults.newPostTemplate,
      usedPostTemplate:
        typeof parsed.usedPostTemplate === 'string' && parsed.usedPostTemplate.trim()
          ? parsed.usedPostTemplate
          : defaults.usedPostTemplate,
      avitoAddress:
        typeof parsed.avitoAddress === 'string' && parsed.avitoAddress.trim()
          ? parsed.avitoAddress.trim()
          : defaults.avitoAddress,
      avitoContactPhone:
        typeof parsed.avitoContactPhone === 'string' && parsed.avitoContactPhone.trim()
          ? parsed.avitoContactPhone.trim()
          : defaults.avitoContactPhone,
      avitoManagerName:
        typeof parsed.avitoManagerName === 'string' && parsed.avitoManagerName.trim()
          ? parsed.avitoManagerName.trim()
          : defaults.avitoManagerName,
      avitoListingFee: isValidListingFee(parsed.avitoListingFee)
        ? parsed.avitoListingFee
        : defaults.avitoListingFee,
      avitoConditionNew:
        typeof parsed.avitoConditionNew === 'string' && parsed.avitoConditionNew.trim()
          ? parsed.avitoConditionNew.trim()
          : defaults.avitoConditionNew,
      avitoConditionUsed:
        typeof parsed.avitoConditionUsed === 'string' && parsed.avitoConditionUsed.trim()
          ? parsed.avitoConditionUsed.trim()
          : defaults.avitoConditionUsed,
      publishedTelegramMap: sanitizePublishedMap(parsed.publishedTelegramMap),
    };
  } catch {
    return defaults;
  }
}

export function saveMarketingConfig(next: MarketingExportConfig): MarketingExportConfig {
  const defaults = createDefaultMarketingConfig();
  const prevStored = loadMarketingConfig();
  const cleanCustomToken = normalizeTelegramBotToken(next.customBotToken);
  const nextHasServerToken = Boolean(
    cleanCustomToken || next.hasServerBotToken || prevStored.hasServerBotToken,
  );

  const clean: MarketingExportConfig = {
    channelId: normalizeTelegramChannelId(next.channelId),
    customBotToken: isClientSecretAccessBlocked() ? '' : cleanCustomToken,
    hasServerBotToken: nextHasServerToken,
    storeName: String(next.storeName ?? '').trim() || defaults.storeName,
    storeAddress: String(next.storeAddress ?? '').trim() || defaults.storeAddress,
    managerContact: String(next.managerContact ?? '').trim() || defaults.managerContact,
    newPostTemplate: String(next.newPostTemplate ?? '').trim() || defaults.newPostTemplate,
    usedPostTemplate: String(next.usedPostTemplate ?? '').trim() || defaults.usedPostTemplate,
    avitoAddress: String(next.avitoAddress ?? '').trim() || defaults.avitoAddress,
    avitoContactPhone: String(next.avitoContactPhone ?? '').trim() || defaults.avitoContactPhone,
    avitoManagerName: String(next.avitoManagerName ?? '').trim() || defaults.avitoManagerName,
    avitoListingFee: isValidListingFee(next.avitoListingFee)
      ? next.avitoListingFee
      : defaults.avitoListingFee,
    avitoConditionNew: String(next.avitoConditionNew ?? '').trim() || defaults.avitoConditionNew,
    avitoConditionUsed: String(next.avitoConditionUsed ?? '').trim() || defaults.avitoConditionUsed,
    publishedTelegramMap: sanitizePublishedMap(next.publishedTelegramMap),
  };

  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(MARKETING_CONFIG_STORAGE_KEY, JSON.stringify(clean));
      window.dispatchEvent(new CustomEvent(MARKETING_UPDATED_EVENT));
      // Строго очищаем customBotToken перед записью в общий settings.fin_config.crm_ui
      pushCloudUiSetting('marketing_config', {
        ...clean,
        customBotToken: '',
      });
      if (cleanCustomToken) {
        syncExtProxySecretsToServer({ telegramBotToken: cleanCustomToken });
      }
    } catch {
      // ignore storage quota error
    }
  }

  return clean;
}

/**
 * Возвращает эффективный токен Telegram-бота: отдельный токен канала, общий botToken из Telegram-уведомлений,
 * либо признак настроенного серверного токена (`/ext/telegram`).
 */
export function resolveMarketingBotToken(config?: MarketingExportConfig): {
  token: string;
  source: 'custom' | 'shared_alerts' | 'server_proxy' | 'none';
  hasServerToken: boolean;
} {
  const cfg = config ?? loadMarketingConfig();
  const custom = normalizeTelegramBotToken(cfg.customBotToken);
  if (custom) {
    return { token: custom, source: 'custom', hasServerToken: true };
  }
  const alertsCfg = loadTelegramAlertsConfig();
  const shared = normalizeTelegramBotToken(alertsCfg.botToken);
  if (shared) {
    return { token: shared, source: 'shared_alerts', hasServerToken: true };
  }
  if (cfg.hasServerBotToken || alertsCfg.hasServerBotToken) {
    return { token: '', source: 'server_proxy', hasServerToken: true };
  }
  return { token: '', source: 'none', hasServerToken: false };
}

export function getStockRowPublishKey(row: Pick<StockRow, 'rowId' | 'unitId' | 'imei' | 'productId'>): string {
  return row.unitId || row.imei || row.rowId || row.productId;
}

export function isStockRowPublishedToTelegram(
  row: Pick<StockRow, 'rowId' | 'unitId' | 'imei' | 'productId'>,
  publishedMap: Record<string, string>,
): boolean {
  const key = getStockRowPublishKey(row);
  return Boolean(publishedMap[key] || publishedMap[row.rowId]);
}

export function markStockRowPublishedToTelegram(
  row: Pick<StockRow, 'rowId' | 'unitId' | 'imei' | 'productId'>,
): MarketingExportConfig {
  const current = loadMarketingConfig();
  const ts = new Date().toISOString();
  const key = getStockRowPublishKey(row);
  const nextMap = {
    ...current.publishedTelegramMap,
    [key]: ts,
    [row.rowId]: ts,
  };
  return saveMarketingConfig({
    ...current,
    publishedTelegramMap: nextMap,
  });
}

/* ── Извлечение памяти и цвета из карточки товара / названия модели ───────── */

const COLOR_DICTIONARY: ReadonlyArray<{ pattern: RegExp; display: string; avito: string }> = [
  { pattern: /(?<![a-zа-яё0-9])(?:desert\s*titanium|пустынн[а-яё]*\s*титан[а-яё]*)(?![a-zа-яё0-9])/iu, display: 'Desert Titanium', avito: 'Золотой' },
  { pattern: /(?<![a-zа-яё0-9])(?:natural\s*titanium|натуральн[а-яё]*\s*титан[а-яё]*)(?![a-zа-яё0-9])/iu, display: 'Natural Titanium', avito: 'Серый' },
  { pattern: /(?<![a-zа-яё0-9])(?:black\s*titanium|ч[её]рн[а-яё]*\s*титан[а-яё]*)(?![a-zа-яё0-9])/iu, display: 'Black Titanium', avito: 'Чёрный' },
  { pattern: /(?<![a-zа-яё0-9])(?:white\s*titanium|бел[а-яё]*\s*титан[а-яё]*)(?![a-zа-яё0-9])/iu, display: 'White Titanium', avito: 'Белый' },
  { pattern: /(?<![a-zа-яё0-9])(?:blue\s*titanium|син[а-яё]*\s*титан[а-яё]*)(?![a-zа-яё0-9])/iu, display: 'Blue Titanium', avito: 'Синий' },
  { pattern: /(?<![a-zа-яё0-9])(?:cosmic\s*orange|космическ[а-яё]*\s*оранжев[а-яё]*)(?![a-zа-яё0-9])/iu, display: 'Cosmic Orange', avito: 'Оранжевый' },
  { pattern: /(?<![a-zа-яё0-9])(?:space\s*black|jet\s*black|midnight|т[её]мн[а-яё]*\s*ночь|black|ч[её]рн[а-яё]*|графит[а-яё]*|graphite)(?![a-zа-яё0-9])/iu, display: 'Black', avito: 'Чёрный' },
  { pattern: /(?<![a-zа-яё0-9])(?:starlight|сияющ[а-яё]*\s*звезд[а-яё]*|white|бел[а-яё]*|сияющ[а-яё]*)(?![a-zа-яё0-9])/iu, display: 'White', avito: 'Белый' },
  { pattern: /(?<![a-zа-яё0-9])(?:silver|серебр[а-яё]*)(?![a-zа-яё0-9])/iu, display: 'Silver', avito: 'Серебристый' },
  { pattern: /(?<![a-zа-яё0-9])(?:space\s*gray|space\s*grey|сер[а-яё]*|gray|grey|titanium|титан[а-яё]*)(?![a-zа-яё0-9])/iu, display: 'Gray', avito: 'Серый' },
  { pattern: /(?<![a-zа-яё0-9])(?:ultramarine|ультрамарин[а-яё]*|deep\s*blue|mist\s*blue|sierra\s*blue|pacific\s*blue|teal|blue|син[а-яё]*|голуб[а-яё]*|бирюз[а-яё]*)(?![a-zа-яё0-9])/iu, display: 'Blue', avito: 'Синий' },
  { pattern: /(?<![a-zа-яё0-9])(?:deep\s*purple|purple|lavender|violet|фиолетов[а-яё]*|лаванд[а-яё]*|пурпурн[а-яё]*|сиренев[а-яё]*)(?![a-zа-яё0-9])/iu, display: 'Purple', avito: 'Фиолетовый' },
  { pattern: /(?<![a-zа-яё0-9])(?:alpine\s*green|midnight\s*green|sage|mint|green|зел[её]н[а-яё]*|шалфей[а-яё]*|мятн[а-яё]*)(?![a-zа-яё0-9])/iu, display: 'Green', avito: 'Зелёный' },
  { pattern: /(?<![a-zа-яё0-9])(?:rose\s*gold|pink|розов[а-яё]*)(?![a-zа-яё0-9])/iu, display: 'Pink', avito: 'Розовый' },
  { pattern: /(?<![a-zа-яё0-9])(?:gold|золот[а-яё]*)(?![a-zа-яё0-9])/iu, display: 'Gold', avito: 'Золотой' },
  { pattern: /(?<![a-zа-яё0-9])(?:yellow|ж[её]лт[а-яё]*)(?![a-zа-яё0-9])/iu, display: 'Yellow', avito: 'Жёлтый' },
  { pattern: /(?<![a-zа-яё0-9])(?:product\s*red|coral|red|красн[а-яё]*|коралл[а-яё]*)(?![a-zа-яё0-9])/iu, display: 'Red', avito: 'Красный' },
  { pattern: /(?<![a-zа-яё0-9])(?:orange|оранжев[а-яё]*)(?![a-zа-яё0-9])/iu, display: 'Orange', avito: 'Оранжевый' },
];

export interface ParsedDeviceSpecs {
  storageDisplay: string;
  avitoMemorySize: string;
  colorDisplay: string;
  avitoColor: string;
}

export function extractDeviceSpecs(row: Pick<StockRow, 'model' | 'memory' | 'color'>): ParsedDeviceSpecs {
  const rawMemory = String(row.memory ?? '').trim();
  const rawColor = String(row.color ?? '').trim();
  const sourceText = `${rawMemory} ${row.model} ${rawColor}`;

  let storageDisplay = rawMemory;
  let avitoMemorySize = '';

  const slashMemMatch = /(?<![a-zа-яё0-9])\d{1,2}\s*\/\s*(64|128|256|512|1024)(?:\s*(?:gb|гб))?(?![a-zа-яё0-9])/iu.exec(sourceText);
  const stdMemMatch = /(?<![a-zа-яё0-9])(32|64|128|256|512|1024)\s*(gb|гб)(?![a-zа-яё0-9])/iu.exec(sourceText);
  const tbMatch = /(?<![a-zа-яё0-9])(1|2)\s*(tb|тб)(?![a-zа-яё0-9])/iu.exec(sourceText);

  if (tbMatch) {
    const num = tbMatch[1];
    if (!storageDisplay) storageDisplay = `${num} ТБ`;
    avitoMemorySize = `${num} ТБ`;
  } else if (stdMemMatch) {
    const num = stdMemMatch[1];
    if (!storageDisplay) storageDisplay = num === '1024' ? '1 ТБ' : `${num} ГБ`;
    avitoMemorySize = num === '1024' ? '1 ТБ' : `${num} ГБ`;
  } else if (slashMemMatch) {
    const num = slashMemMatch[1];
    if (!storageDisplay) storageDisplay = num === '1024' ? '1 ТБ' : `${num} ГБ`;
    avitoMemorySize = num === '1024' ? '1 ТБ' : `${num} ГБ`;
  }

  let colorDisplay = rawColor;
  let avitoColor = '';
  for (const entry of COLOR_DICTIONARY) {
    if (entry.pattern.test(rawColor || row.model)) {
      if (!colorDisplay) colorDisplay = entry.display;
      avitoColor = entry.avito;
      break;
    }
  }

  return {
    storageDisplay,
    avitoMemorySize,
    colorDisplay,
    avitoColor,
  };
}

function formatPriceDigits(price: number): string {
  const rounded = Math.max(0, Math.round(Number(price) || 0));
  return rounded.toLocaleString('ru-RU').replace(/[\u00A0\u202F]/g, ' ');
}

export interface RenderTelegramPostOptions {
  oldPrice?: number | string | null;
  customComment?: string;
}

/**
 * Заполняет шаблон поста для Telegram-канала и автоматически удаляет строки,
 * в которых все переменные оказались пустыми (например old_price, battery у нового товара или comment).
 */
export function renderTelegramPostTemplate(
  template: string,
  row: StockRow,
  config: MarketingExportConfig,
  options?: RenderTelegramPostOptions,
): string {
  const specs = extractDeviceSpecs(row);

  const rawOldNum =
    options?.oldPrice !== undefined && options?.oldPrice !== null && String(options.oldPrice).trim() !== ''
      ? Number(String(options.oldPrice).replace(/\s+/g, ''))
      : 0;
  const oldPriceFormatted =
    Number.isFinite(rawOldNum) && rawOldNum > 0 ? formatPriceDigits(rawOldNum) : '';

  const batteryFormatted =
    row.batteryHealth != null && Number(row.batteryHealth) > 0
      ? String(Math.round(Number(row.batteryHealth)))
      : '';

  const conditionParts: string[] = [];
  if (row.conditionKind === 'used') {
    const condText =
      row.rawCondition && row.rawCondition.toLowerCase() !== 'used'
        ? row.rawCondition
        : 'Отличное, проверено';
    conditionParts.push(condText);
  } else {
    conditionParts.push('Новое, оригинал');
  }
  if (row.kit && row.kit.trim()) {
    conditionParts.push(`Комплект: ${row.kit.trim()}`);
  }

  const commentText =
    options?.customComment !== undefined
      ? options.customComment.trim()
      : [row.diagnostics?.trim(), row.note?.trim()].filter(Boolean).join(' • ');

  const vars: Record<string, string> = {
    model: String(row.model ?? '').trim(),
    storage: specs.storageDisplay,
    color: specs.colorDisplay,
    price: formatPriceDigits(row.price),
    old_price: oldPriceFormatted,
    battery: batteryFormatted,
    condition: conditionParts.join(' • '),
    comment: commentText,
    store_name: getLocationOverrideById(row.pointId)?.displayName || config.storeName,
    store_address: getLocationOverrideById(row.pointId)?.address || config.storeAddress,
    manager_contact: config.managerContact,
  };

  const tokenRegex = /\{\{\s*([a-z_]+)\s*\}\}/gi;
  const outputLines: string[] = [];

  for (const rawLine of template.split(/\r?\n/)) {
    const matches = Array.from(rawLine.matchAll(tokenRegex));
    if (matches.length === 0) {
      outputLines.push(rawLine);
      continue;
    }

    const resolvedValues = matches.map((m) => {
      const key = m[1].toLowerCase();
      return vars[key] ?? '';
    });

    if (resolvedValues.every((v) => v === '')) {
      continue;
    }

    const replaced = rawLine
      .replace(tokenRegex, (_, rawKey: string) => vars[rawKey.toLowerCase()] ?? '')
      .replace(/[ \t]{2,}/g, ' ')
      .replace(/\s+([,.;:!?])/g, '$1')
      .trimEnd();

    if (replaced.trim()) {
      outputLines.push(replaced);
    }
  }

  return outputLines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
