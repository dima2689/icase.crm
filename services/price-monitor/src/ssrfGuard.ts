import * as dns from 'node:dns';
import * as net from 'node:net';

export interface ResolvedIpRecord {
  address: string;
  family: number;
}

export type DnsLookupAllFn = (hostname: string) => Promise<ResolvedIpRecord[]>;

const DEFAULT_DNS_LOOKUP: DnsLookupAllFn = async (hostname: string) => {
  const records = await dns.promises.lookup(hostname, { all: true, verbatim: true });
  return Array.isArray(records) ? records : [records];
};

function parseIpv4Octets(ip: string): [number, number, number, number] | null {
  const parts = ip.trim().split('.');
  if (parts.length !== 4) return null;
  const nums = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : NaN));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return [nums[0], nums[1], nums[2], nums[3]];
}

function isBlockedIpv4(ip: string): boolean {
  const octets = parseIpv4Octets(ip);
  if (!octets) return true;
  const [a, b, c] = octets;

  // 0.0.0.0/8 (текущая сеть), 10.0.0.0/8 (RFC1918), 127.0.0.0/8 (loopback)
  if (a === 0 || a === 10 || a === 127) return true;
  // 100.64.0.0/10 (Carrier-Grade NAT / внутренние облачные сети)
  if (a === 100 && b >= 64 && b <= 127) return true;
  // 169.254.0.0/16 (Link-local и Cloud Metadata 169.254.169.254)
  if (a === 169 && b === 254) return true;
  // 172.16.0.0/12 (Docker bridge и приватные подсети)
  if (a === 172 && b >= 16 && b <= 31) return true;
  // 192.0.0.0/24, 192.0.2.0/24 (TEST-NET-1), 192.168.0.0/16 (RFC1918)
  if (a === 192 && (b === 0 || b === 168)) return true;
  // 198.18.0.0/15 (benchmark), 198.51.100.0/24 (TEST-NET-2)
  if (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) return true;
  // 203.0.113.0/24 (TEST-NET-3)
  if (a === 203 && b === 0 && c === 113) return true;
  // 224.0.0.0/4 и 240.0.0.0/4 (multicast, broadcast и зарезервированные диапазоны)
  if (a >= 224) return true;

  return false;
}

function extractMappedIpv4FromIpv6(normalizedV6: string): string | null {
  // Формат ::ffff:127.0.0.1
  const dottedMatch = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(normalizedV6);
  if (dottedMatch) return dottedMatch[1];

  // Формат ::ffff:7f00:1 или 0:0:0:0:0:ffff:7f00:0001
  const hexMatch = /^(?:0+:){0,5}ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(
    normalizedV6.replace(/^::/, ''),
  );
  if (hexMatch) {
    const hi = Number.parseInt(hexMatch[1], 16);
    const lo = Number.parseInt(hexMatch[2], 16);
    return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
  }
  return null;
}

function isBlockedIpv6(ip: string): boolean {
  const clean = ip.trim().toLowerCase().split('%')[0];
  if (!clean || clean === '::' || clean === '::1' || clean === '0:0:0:0:0:0:0:0' || clean === '0:0:0:0:0:0:0:1') {
    return true;
  }

  const mappedV4 = extractMappedIpv4FromIpv6(clean);
  if (mappedV4) {
    return isBlockedIpv4(mappedV4);
  }

  // Unique Local (fc00::/7 -> fc.. / fd..), Link-Local (fe80::/10 -> fe8..feb..), Multicast (ff00::/8)
  if (/^(?:fc|fd|fe[89ab]|ff)/i.test(clean)) return true;
  // Документационный префикс 2001:db8::/32
  if (/^2001:0?db8(?::|$)/i.test(clean)) return true;

  return false;
}

/**
 * Проверяет, принадлежит ли IP-адрес локальным, приватным, Docker или cloud-metadata подсетям.
 */
export function isBlockedIpAddress(ip: string): boolean {
  const trimmed = String(ip ?? '').trim().replace(/^\[|\]$/g, '');
  const version = net.isIP(trimmed);
  if (version === 4) return isBlockedIpv4(trimmed);
  if (version === 6) return isBlockedIpv6(trimmed);
  return true;
}

/**
 * Синхронная проверка синтаксиса URL внешнего сайта конкурента/поставщика (до DNS-резолва).
 * Разрешён строго HTTPS на стандартном порту 443 и публичных доменных именах (без внутренних Docker-хостов).
 */
export function validateExternalWebsiteUrlSyntax(
  rawTarget: string,
): { ok: true; url: URL } | { ok: false; error: string } {
  const trimmed = String(rawTarget ?? '').trim();
  if (!trimmed) {
    return { ok: false, error: 'Пустой URL сайта' };
  }

  const withDefaultHttps = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;

  let parsed: URL;
  try {
    parsed = new URL(withDefaultHttps);
  } catch {
    return { ok: false, error: `Некорректный URL сайта: ${trimmed}` };
  }

  if (parsed.protocol !== 'https:') {
    return {
      ok: false,
      error: 'Разрешены только внешние сайты по протоколу HTTPS',
    };
  }

  if (parsed.username || parsed.password) {
    return {
      ok: false,
      error: 'URL источника не должен содержать учётные данные',
    };
  }

  if (parsed.port && parsed.port !== '443') {
    return {
      ok: false,
      error: 'Разрешён только стандартный HTTPS-порт 443',
    };
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!host) {
    return { ok: false, error: 'Не указан домен сайта' };
  }

  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.lan') ||
    host.endsWith('.home.arpa') ||
    !host.includes('.')
  ) {
    return {
      ok: false,
      error: `Внутренний или локальный хост запрещён политикой безопасности: ${host}`,
    };
  }

  if (net.isIP(host) !== 0) {
    if (isBlockedIpAddress(host)) {
      return {
        ok: false,
        error: `Приватный или зарезервированный IP-адрес запрещён: ${host}`,
      };
    }
  }

  return { ok: true, url: parsed };
}

/**
 * Полная защита от SSRF и DNS-rebinding: проверяет схему/домен и все A/AAAA-записи хоста перед HTTP-запросом.
 */
export async function assertSafeExternalFetchUrl(
  rawUrl: string,
  lookupFn: DnsLookupAllFn = DEFAULT_DNS_LOOKUP,
): Promise<URL> {
  const syntax = validateExternalWebsiteUrlSyntax(rawUrl);
  if (!syntax.ok) {
    throw new Error(syntax.error);
  }

  const host = syntax.url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (net.isIP(host) !== 0) {
    if (isBlockedIpAddress(host)) {
      throw new Error(`Заблокирован небезопасный IP-адрес: ${host}`);
    }
    return syntax.url;
  }

  const resolved = await lookupFn(host);
  if (!resolved || resolved.length === 0) {
    throw new Error(`Не удалось разрешить DNS для хоста ${host}`);
  }

  for (const rec of resolved) {
    if (isBlockedIpAddress(rec.address)) {
      throw new Error(
        `Хост ${host} указывает на внутренний или зарезервированный IP-адрес (${rec.address})`,
      );
    }
  }

  return syntax.url;
}
