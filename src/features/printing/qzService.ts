import qz from 'qz-tray';
import type {
  PriceTagPreferredFormat,
  PrintTemplateType,
  QzRoutingSettings,
} from './types';

const QZ_SETTINGS_KEY = 'icase_qz_settings_v1';

const DEFAULT_QZ_SETTINGS: QzRoutingSettings = {
  enabled: false,
  printers: {
    label: '',
    price_tag: '',
    receipt: '',
    document: '',
  },
  priceTagFormat: undefined,
  siteUrl: '',
};

let connectInFlight: Promise<boolean> | null = null;
let securityConfigured = false;

function configureQzSecurityOnce(): void {
  if (securityConfigured) return;
  securityConfigured = true;
  try {
    qz.security.setCertificatePromise((resolve) => {
      // В локальной сети магазина используется режим совместимости с QZ Tray
      // (при подключении корпоративного сертификата заменить на загрузку PEM).
      resolve('');
    });
    qz.security.setSignaturePromise(() => (resolve) => {
      resolve('');
    });
  } catch {
    // ignore if qz-tray runtime is stubbed
  }
}

export function loadQzSettings(): QzRoutingSettings {
  try {
    const raw = localStorage.getItem(QZ_SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_QZ_SETTINGS, printers: { ...DEFAULT_QZ_SETTINGS.printers } };
    const parsed = JSON.parse(raw) as Partial<QzRoutingSettings>;
    const rawFormat = parsed.priceTagFormat;
    const priceTagFormat: PriceTagPreferredFormat | undefined =
      rawFormat === 'thermal' || rawFormat === 'showcase' ? rawFormat : undefined;
    return {
      enabled: Boolean(parsed.enabled),
      printers: {
        label: String(parsed.printers?.label ?? ''),
        price_tag: String(parsed.printers?.price_tag ?? ''),
        receipt: String(parsed.printers?.receipt ?? ''),
        document: String(parsed.printers?.document ?? ''),
      },
      priceTagFormat,
      siteUrl: typeof parsed.siteUrl === 'string' ? parsed.siteUrl.trim() : '',
    };
  } catch {
    return { ...DEFAULT_QZ_SETTINGS, printers: { ...DEFAULT_QZ_SETTINGS.printers } };
  }
}

export function saveQzSettings(settings: QzRoutingSettings): QzRoutingSettings {
  try {
    localStorage.setItem(QZ_SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage quota errors
  }
  return settings;
}

/**
 * Определяет предпочтительный формат ценника (термо 58×40 или витринный 75×120 сеткой на А4)
 * по настройкам принтеров точки.
 */
export function resolvePreferredPriceTagFormat(
  settings: QzRoutingSettings = loadQzSettings(),
): PriceTagPreferredFormat {
  if (settings.priceTagFormat === 'thermal' || settings.priceTagFormat === 'showcase') {
    return settings.priceTagFormat;
  }
  if (settings.enabled && Boolean(settings.printers.price_tag || settings.printers.label)) {
    return 'thermal';
  }
  return 'showcase';
}

export function getQzPrinterForType(type: PrintTemplateType): string {
  return loadQzSettings().printers[type] || '';
}

export function isQzConnected(): boolean {
  try {
    return Boolean(qz.websocket.isActive());
  } catch {
    return false;
  }
}

export async function connectQz(timeoutMs = 2200): Promise<boolean> {
  if (isQzConnected()) return true;
  if (connectInFlight) return connectInFlight;

  configureQzSecurityOnce();

  connectInFlight = (async () => {
    try {
      await Promise.race([
        qz.websocket.connect({ retries: 0, delay: 0 }),
        new Promise<never>((_, reject) =>
          window.setTimeout(() => reject(new Error('QZ Tray timeout')), timeoutMs),
        ),
      ]);
      return isQzConnected();
    } catch {
      return false;
    } finally {
      connectInFlight = null;
    }
  })();

  return connectInFlight;
}

export async function getPrinters(): Promise<string[]> {
  const connected = await connectQz();
  if (!connected) return [];
  try {
    const result = await qz.printers.find();
    if (Array.isArray(result)) {
      return result.map(String).filter(Boolean);
    }
    return result ? [String(result)] : [];
  } catch {
    return [];
  }
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const res = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = res.indexOf(',');
      resolve(commaIdx >= 0 ? res.slice(commaIdx + 1) : res);
    };
    reader.onerror = () => reject(new Error('Не удалось прочитать PDF для отправки в QZ Tray'));
    reader.readAsDataURL(blob);
  });
}

export async function printPdfViaQz(
  printerName: string,
  pdfBlob: Blob,
  size: { widthMm: number; heightMm: number },
): Promise<void> {
  if (!printerName.trim()) {
    throw new Error('Не выбран принтер в настройках QZ Tray');
  }
  const connected = await connectQz();
  if (!connected) {
    throw new Error('QZ Tray не найден на этом компьютере');
  }

  const base64Pdf = await blobToBase64(pdfBlob);
  const config = qz.configs.create(printerName, {
    units: 'mm',
    size: { width: size.widthMm, height: size.heightMm },
    margins: 0,
    scaleContent: true,
    rasterize: false,
  });

  await qz.print(config, [
    {
      type: 'pixel',
      format: 'pdf',
      flavor: 'base64',
      data: base64Pdf,
    },
  ]);
}
