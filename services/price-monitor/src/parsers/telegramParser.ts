import * as dns from 'node:dns';
try { dns.setDefaultResultOrder('ipv4first'); } catch { /* ignore */ }
import * as cheerio from 'cheerio';
import {
  extractPriceFromLine,
  extractSimVariant,
  isExcludedNoiseLine,
  normalizeModelLine,
} from '../normalizer';
import type {
  NormalizedDeviceIdentity,
  PriceSourceConfig,
  RawParsedOffer,
  SourceParseResult,
  SourceRole,
} from '../types';

const DEFAULT_BROWSER_UA =
  process.env.PRICE_MONITOR_USER_AGENT ||
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_RECENT_MESSAGES = 20;
const REQUEST_TIMEOUT_MS = Math.max(3_000, Number(process.env.PRICE_MONITOR_TELEGRAM_TIMEOUT_MS || process.env.PRICE_MONITOR_HTTP_TIMEOUT_MS || 15_000));

export function normalizeTelegramUsername(target: string): string {
  const trimmed = String(target ?? '').trim();
  const urlMatch = /t\.me\/(?:s\/)?([A-Za-z0-9_]{3,64})/i.exec(trimmed);
  if (urlMatch) return urlMatch[1];
  return trimmed.replace(/^@+/, '').replace(/[^A-Za-z0-9_]/g, '');
}

interface ExtractedTelegramPost {
  text: string;
  postedAt: string;
  timestampMs: number;
}

/**
 * Разбирает HTML публичной ленты `https://t.me/s/{username}` и извлекает нормализованные позиции с ценами.
 * Выделено в чистую функцию для детерминированного тестирования на слепках HTML.
 */
export function parseTelegramChannelHtml(
  html: string,
  source: PriceSourceConfig,
  role: SourceRole,
  nowMs = Date.now(),
): {
  offers: Array<RawParsedOffer & NormalizedDeviceIdentity>;
  lastPostDate?: string;
} {
  const $ = cheerio.load(html);
  const allPosts: ExtractedTelegramPost[] = [];

  $('.tgme_widget_message_wrap, .tgme_widget_message').each((_, wrapEl) => {
    const $msg = $(wrapEl);
    const $text = $msg.find('.tgme_widget_message_text').first();
    if ($text.length === 0) return;

    const $clone = $text.clone();
    $clone.find('br').replaceWith('\n');
    const plainText = $clone.text().trim();
    if (!plainText) return;

    const rawDatetime =
      $msg.find('time[datetime]').first().attr('datetime') ||
      $msg.find('time').first().attr('datetime') ||
      '';
    const parsedTs = rawDatetime ? Date.parse(rawDatetime) : NaN;
    const timestampMs = Number.isFinite(parsedTs) ? parsedTs : 0;

    allPosts.push({
      text: plainText,
      postedAt: Number.isFinite(parsedTs) ? new Date(parsedTs).toISOString() : '',
      timestampMs,
    });
  });

  if (allPosts.length === 0) {
    return { offers: [] };
  }

  // Дедупликация на случай вложенности .tgme_widget_message внутри .tgme_widget_message_wrap
  const uniquePosts: ExtractedTelegramPost[] = [];
  const seenPostKeys = new Set<string>();
  for (const p of allPosts) {
    const sig = `${p.postedAt}::${p.text.slice(0, 120)}`;
    if (seenPostKeys.has(sig)) continue;
    seenPostKeys.add(sig);
    uniquePosts.push(p);
  }

  uniquePosts.sort((a, b) => a.timestampMs - b.timestampMs);
  const tailPosts = uniquePosts.slice(-MAX_RECENT_MESSAGES);
  const cutoffMs = nowMs - SEVEN_DAYS_MS;

  const recent7d = tailPosts.filter((p) => p.timestampMs === 0 || p.timestampMs >= cutoffMs);
  // Если у всех постов дата старше 7 дней (например, прайс закреплён в канале), берём последние 15 сообщений
  const postsToParse = recent7d.length > 0 ? recent7d : uniquePosts.slice(-15);

  const latestWithDate = [...uniquePosts].reverse().find((p) => Boolean(p.postedAt));
  const bestByKey = new Map<string, RawParsedOffer & NormalizedDeviceIdentity>();

  for (const post of postsToParse) {
    let activeSectionHeader = '';
    const lines = post.text.split(/\r?\n/);

    for (const rawLine of lines) {
      const line = rawLine.replace(/\u00A0/g, ' ').trim();
      if (!line) continue;

      const { price, titlePart } = extractPriceFromLine(line);

      // Если строка без цены выглядит как заголовок линейки (например: "🔥 iPhone 16 Pro Max" или "MacBook Air M3"):
      if (price === null) {
        if (line.length <= 56 && !isExcludedNoiseLine(line)) {
          const headerIdentity = normalizeModelLine(line);
          if (headerIdentity && !headerIdentity.storage) {
            activeSectionHeader = headerIdentity.model;
          }
        }
        continue;
      }

      let identity = normalizeModelLine(titlePart) || normalizeModelLine(line);
      if (!identity && activeSectionHeader) {
        identity = normalizeModelLine(`${activeSectionHeader} ${titlePart}`);
      }
      if (!identity) continue;

      const simVariant = extractSimVariant(line);
      const candidate: RawParsedOffer & NormalizedDeviceIdentity = {
        ...identity,
        sourceId: source.id,
        sourceName: source.name,
        sourceRole: role,
        rawTitle: line.slice(0, 180),
        price,
        postedAt: post.postedAt || latestWithDate?.postedAt,
        simVariant,
      };

      const existing = bestByKey.get(identity.normalizedKey);
      if (!existing) {
        bestByKey.set(identity.normalizedKey, candidate);
      } else {
        // Если более свежий пост или в том же окне более выгодная цена конфигурации
        const existingTs = existing.postedAt ? Date.parse(existing.postedAt) || 0 : 0;
        const candTs = candidate.postedAt ? Date.parse(candidate.postedAt) || 0 : 0;
        const isSameDayOrNewer = candTs >= existingTs - 12 * 3600 * 1000;
        if (candTs > existingTs + 24 * 3600 * 1000 || (isSameDayOrNewer && candidate.price < existing.price)) {
          bestByKey.set(identity.normalizedKey, candidate);
        }
      }
    }
  }

  return {
    offers: Array.from(bestByKey.values()),
    lastPostDate: latestWithDate?.postedAt,
  };
}

/**
 * Загружает и парсит публичную веб-версию Telegram-канала `https://t.me/s/{username}`.
 */
export async function parseTelegramSource(
  source: PriceSourceConfig,
  role: SourceRole,
): Promise<SourceParseResult> {
  const username = normalizeTelegramUsername(source.target || source.id);
  if (!username) {
    return {
      source,
      role,
      ok: false,
      offers: [],
      error: 'Некорректный username Telegram-канала',
    };
  }

  const url = `https://t.me/s/${username}`;
  let lastErr: unknown = null;
  let html = '';

  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const response = await fetch(url, {
        method: 'GET',
        headers: {
          'User-Agent': DEFAULT_BROWSER_UA,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7',
          Connection: 'keep-alive',
        },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });

      if (!response.ok) {
        if (response.status >= 500 && attempt < 3) {
          await new Promise((r) => setTimeout(r, 600 * attempt));
          continue;
        }
        return {
          source,
          role,
          ok: false,
          offers: [],
          error: `HTTP ${response.status} при загрузке ${url}`,
        };
      }

      html = await response.text();
      lastErr = null;
      break;
    } catch (err) {
      lastErr = err;
      if (attempt < 3) {
        await new Promise((r) => setTimeout(r, 700 * attempt));
      }
    }
  }

  if (lastErr) {
    return {
      source,
      role,
      ok: false,
      offers: [],
      error: lastErr instanceof Error ? lastErr.message : 'Ошибка сети при обращении к t.me',
    };
  }

  try {
    const { offers, lastPostDate } = parseTelegramChannelHtml(html, source, role);

    if (offers.length === 0 && !html.includes('tgme_widget_message')) {
      return {
        source,
        role,
        ok: false,
        offers: [],
        lastPostDate,
        error: 'Публичный предпросмотр канала недоступен или пуст',
      };
    }

    return {
      source,
      role,
      ok: true,
      offers,
      lastPostDate,
    };
  } catch (err) {
    return {
      source,
      role,
      ok: false,
      offers: [],
      error: err instanceof Error ? err.message : 'Ошибка сети при обращении к t.me',
    };
  }
}
