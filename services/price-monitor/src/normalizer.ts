import type { BrandKey, NormalizedDeviceIdentity } from './types';

export const MIN_VALID_DEVICE_PRICE_RUB = 5_000;
export const MAX_VALID_DEVICE_PRICE_RUB = 550_000;

const WB_START = '(?:^|[^A-Za-zА-Яа-яЁё0-9])';
const WB_END = '(?=$|[^A-Za-zА-Яа-яЁё0-9])';

const NOISE_OR_USED_PATTERNS: readonly RegExp[] = [
  new RegExp(
    `${WB_START}(?:б\\/у|б\\.у\\.|used|бу|витрин[аы]?|реф|ref|refurb|обменк[аи]?|активирован\\w*|уценк[аи]?)${WB_END}`,
    'i',
  ),
  new RegExp(`${WB_START}акб\\s*\\d{2,3}\\s*%`, 'i'),
  new RegExp(
    `${WB_START}(?:замена|ремонт|скупка|выкуп|аренда|рассрочк\\w*|кредит\\s+от)${WB_END}`,
    'i',
  ),
  // Чехлы, стёкла, ремешки, кабели, клавиатуры, стилусы (RU + EN)
  new RegExp(
    `${WB_START}(?:чехол|чехлы|стекло|стёкла|стекла|защитн[а-яё]+\\s+стекл[а-яё]*|защита\\s+линз|плёнк[аи]|пленк[аи]|кабель|шнур|ремешок|брелок|переходник|держатель|адаптер|сзу|блок\\s+питания|док-станц[а-яё]*|повербанк|аккумулятор|батаре[яи]|клавиатур[аы]|стилус)${WB_END}`,
    'i',
  ),
  new RegExp(
    `\\b(?:case|cover|bumper|pouch|sleeve|folio|wallet|techwoven|finewoven|rimowa|pitaka|spigen|uag|benks|uniq|remax|baseus|anker|belkin|ugreen|screen\\s*protector|tempered\\s*glass|magic\\s*keyboard|smart\\s*keyboard|apple\\s*pencil|airtag|power\\s*bank|magsafe\\s*charger|charger|adapter|strap|band)\\b`,
    'i',
  ),
  new RegExp(
    `(?:^|\\s)(?:для|for)\\s+(?:apple\\s+|samsung\\s+)?(?:iphone|ipad|airpods|macbook|apple\\s*watch|watch|galaxy)\\b`,
    'i',
  ),
  // Windows / PC ноутбуки, консоли и сторонние гаджеты, содержащие числа 14/15/16/18 и 512GB/1TB/2TB
  new RegExp(
    `\\b(?:intel|core\\s+i[3579]|core\\s+ultra|ryzen|geforce|rtx\\s*\\d{3,4}|gtx\\s*\\d{3,4}|windows\\s*1[01]|freedos|msi|asus|acer|lenovo|legion|thinkpad|ideapad|vivobook|zenbook|rog|tuf|omen|victus|alienware|gigabyte|aorus|thunderobot|machinike|huawei\\s*matebook|honor\\s*magicbook|playstation|ps5|xbox|steam\\s*deck|nintendo)\\b`,
    'i',
  ),
  /код\s+вендора/i,
  // Рекламные акции и условия скидок в Telegram-постах
  /(?:совершить\s+покупку|получи(?:те)?\s+скидк|скидк[ауи]\s+(?:от|до|на)\s+\d|подарок\s+при\s+покупке|розыгрыш|конкурс\s+в)/i,
];

/**
 * Отсекает Б/У позиции, услуги ремонта, скупку, чехлы/клавиатуры, Windows-ноутбуки и промо-строки.
 */
export function isExcludedNoiseLine(rawText: string): boolean {
  const clean = rawText.trim();
  if (clean.length < 4) return true;
  return NOISE_OR_USED_PATTERNS.some((rx) => rx.test(clean));
}

/**
 * Проверяет адекватность рублевой цены нового устройства для конкретной категории и линейки.
 * Исключает склейки модели и памяти ("15 128" -> 15128 ₽), промо-скидки (10 000 ₽ на Fold 7 / AirPods Max)
 * и случайные цены дорогих комплектов (319 490 ₽ на AirPods Pro 2).
 */
export function isValidPriceForDevice(
  identity: Pick<NormalizedDeviceIdentity, 'category' | 'model'>,
  price: number,
): boolean {
  if (!Number.isFinite(price) || price < MIN_VALID_DEVICE_PRICE_RUB || price > MAX_VALID_DEVICE_PRICE_RUB) {
    return false;
  }

  const cat = identity.category;
  const model = identity.model;

  if (cat === 'iPhone') {
    return price >= 28_000 && price <= 350_000;
  }
  if (cat === 'AirPods') {
    if (/\bmax\b/i.test(model)) {
      return price >= 32_000 && price <= 110_000;
    }
    return price >= 7_500 && price <= 48_000;
  }
  if (cat === 'Apple Watch') {
    return price >= 14_000 && price <= 145_000;
  }
  if (cat === 'iPad') {
    return price >= 22_000 && price <= 340_000;
  }
  if (cat === 'MacBook') {
    return price >= 48_000 && price <= 550_000;
  }
  if (cat === 'Dyson') {
    return price >= 18_000 && price <= 135_000;
  }
  if (cat === 'Samsung' || cat === 'Samsung Galaxy') {
    if (/\bbuds/i.test(model)) {
      return price >= 5_500 && price <= 38_000;
    }
    if (/\bz\s*(?:fold|flip)/i.test(model)) {
      return price >= 45_000 && price <= 290_000;
    }
    if (/\bs2[3456]/i.test(model)) {
      return price >= 32_000 && price <= 250_000;
    }
    if (/\ba[35][56]/i.test(model)) {
      return price >= 14_000 && price <= 75_000;
    }
    return price >= 14_000 && price <= 290_000;
  }

  return price >= MIN_VALID_DEVICE_PRICE_RUB && price <= MAX_VALID_DEVICE_PRICE_RUB;
}

/**
 * Вырезает из текста объёмы памяти ("15 128 ГБ", "16 256GB", "12/256"), артикулы вендоров и телефоны,
 * чтобы регулярное выражение цен с разделителем тысяч не склеивало поколение модели и память ("15 128" -> 15128).
 */
export function stripNonPriceNumbersFromText(rawText: string): string {
  if (!rawText) return '';
  return rawText
    .replace(/код\s*вендора[\s:]*[A-Za-z0-9-]+/gi, ' | ')
    .replace(/\b[A-Za-z0-9]{2,5}-\d{5,7}(?:-\d+)?\b/g, ' | ')
    .replace(/(?:\+7|8)\s*\(?\d{3}\)?[\s-]*\d{3}[\s-]*\d{2}[\s-]*\d{2}/g, ' | ')
    .replace(
      /\b(?:8|12|16|18|24|32|36|48|64|96|128)\s*\/\s*(?:64|128|256|512|1024)\s*(?:ГБ|гб|гиг\w*|GB|gb|G)?(?=$|[^A-Za-zА-Яа-яЁё0-9])/g,
      ' | ',
    )
    .replace(
      /(?:^|[^\d])(?:64|128|256|512|1024)\s*(?:ГБ|гб|гиг\w*|GB|gb|G)(?=$|[^A-Za-zА-Яа-яЁё0-9])/g,
      ' | ',
    )
    .replace(
      /\b(iphone|айфон|ipad|айпад|s2[3456]|fold|flip)\s*(1[1-9]|[5-8])\s+(64|128|256|512|1024)(?!\s*\d{3}\b)(?=$|[\s.,)-]|[^\d])/gi,
      '$1 $2 | ',
    );
}

function slugifyToken(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

/**
 * Извлекает канонический объём памяти (например: "128GB", "256GB", "512GB", "1TB", "2TB" или "16/512GB" для MacBook).
 * Учитывает, что `\b` в JS-регулярках не работает после кириллических «ГБ» / «ТБ».
 */
export function extractCanonicalStorage(text: string, allowRamSlash = false): string {
  const normalized = text
    .replace(/(\d)\s*(?:гб|гиг\w*|gb|g)(?=$|[^A-Za-zА-Яа-яЁё0-9])/gi, '$1GB')
    .replace(/(\d)\s*(?:тб|тер\w*|tb|t)(?=$|[^A-Za-zА-Яа-яЁё0-9])/gi, '$1TB');

  if (allowRamSlash) {
    const ramSsd = /\b(8|16|18|24|32|36|48|64|96|128)\s*\/\s*(256|512|1024)\s*(?:GB)?\b/i.exec(
      normalized,
    );
    if (ramSsd) {
      const ram = ramSsd[1];
      const ssd = ramSsd[2] === '1024' ? '1TB' : `${ramSsd[2]}GB`;
      return `${ram}/${ssd}`;
    }
    const ramTb = /\b(16|18|24|32|36|48|64|96|128)\s*\/\s*(1|2|4|8)\s*TB\b/i.exec(normalized);
    if (ramTb) {
      return `${ramTb[1]}/${ramTb[2]}TB`;
    }
  }

  // Формат Samsung 12/256 -> для смартфонов оставляем объём накопителя 256GB для единого сравнения с ритейлом
  const phoneRamRom = /\b(?:8|12|16)\s*\/\s*(128|256|512|1024)\s*(?:GB)?\b/i.exec(normalized);
  if (phoneRamRom && !allowRamSlash) {
    return phoneRamRom[1] === '1024' ? '1TB' : `${phoneRamRom[1]}GB`;
  }

  const tbMatch = /(?:^|[^0-9])(1|2|4|8)\s*TB\b/i.exec(normalized);
  if (tbMatch) {
    return `${tbMatch[1]}TB`;
  }

  if (/\b1024\s*(?:GB)?\b/i.test(normalized)) {
    return '1TB';
  }

  const explicitGb = /(?:^|[^0-9])(64|128|256|512)\s*GB\b/i.exec(normalized);
  if (explicitGb) {
    return `${explicitGb[1]}GB`;
  }

  const bareStorage = /(?:^|[\s/(-])(64|128|256|512)(?=$|[\s/.,)-]|[^\dA-Za-zА-Яа-яЁё])/i.exec(
    normalized,
  );
  if (bareStorage) {
    return `${bareStorage[1]}GB`;
  }

  return '';
}

function normalizeCyrillicAliases(raw: string): string {
  return raw
    .replace(/айфон/gi, 'iPhone')
    .replace(/про\s*макс/gi, 'Pro Max')
    .replace(/(?:^|\s)про(?=\s|$|\d)/gi, ' Pro')
    .replace(/макс(?=\s|$)/gi, 'Max')
    .replace(/плюс/gi, 'Plus')
    .replace(/макбук/gi, 'MacBook')
    .replace(/айпад/gi, 'iPad')
    .replace(/аирподс|эйрподс/gi, 'AirPods')
    .replace(/вотч/gi, 'Watch')
    .replace(/дайсон/gi, 'Dyson')
    .replace(/самсунг/gi, 'Samsung')
    .replace(/ультра/gi, 'Ultra');
}

/**
 * Извлекает версию SIM из строки оптового прайса (для отображения в деталях поставщика).
 */
export function extractSimVariant(raw: string): string | undefined {
  const s = raw.toLowerCase();
  if (/\b(?:2\s*sim|dual\s*sim|sim\s*\+\s*sim)\b/i.test(s)) return '2SIM';
  if (/\b(?:sim\s*\+\s*esim|nano\s*sim\s*\+\s*esim|физ\s*\+\s*esim)\b/i.test(s)) return 'SIM+eSIM';
  if (/\besim\b/i.test(s) || /🇺🇸/.test(raw)) return 'eSIM';
  if (/🇯🇵|🇦🇪|🇭🇰|🇨🇳/.test(raw)) {
    if (/🇭🇰|🇨🇳/.test(raw)) return '2SIM';
    return 'SIM+eSIM';
  }
  return undefined;
}

export interface NormalizeModelOptions {
  allowHeaderShorthand?: boolean;
}

/**
 * Приводит сырое название из Telegram-прайса или карточки сайта конкурента к единому `normalizedKey`.
 */
export function normalizeModelLine(
  rawInput: string,
  options?: NormalizeModelOptions,
): NormalizedDeviceIdentity | null {
  const cleaned = normalizeCyrillicAliases(
    String(rawInput ?? '')
      .replace(/[\u200B-\u200D\uFEFF]/g, '')
      .replace(/\s+/g, ' ')
      .trim(),
  );

  if (!cleaned || isExcludedNoiseLine(cleaned)) {
    return null;
  }

  // 1. Dyson (стайлеры, фены, выпрямители, пылесосы)
  if (/\bdyson\b|\bairwrap\b|\bsupersonic\b|\bairstrait\b|\b(?:hs0[589]|hd0[78]|hd1[56789]|ht01)\b/i.test(cleaned)) {
    const brand: BrandKey = 'Dyson';
    let model = '';

    if (/\bhs09\b|coanda\s*2x/i.test(cleaned)) {
      model = 'Dyson Airwrap Coanda 2x HS09';
    } else if (/\bhs08\b|airwrap\s+i\.?d\.?/i.test(cleaned)) {
      model = 'Dyson Airwrap i.d. HS08';
    } else if (/\bhs05\b|airwrap/i.test(cleaned)) {
      model = 'Dyson Airwrap Complete Long HS05';
    } else if (/\bht01\b|airstrait/i.test(cleaned)) {
      model = 'Dyson Airstrait HT01';
    } else if (/\bhd16\b|nural/i.test(cleaned)) {
      model = 'Dyson Supersonic Nural HD16';
    } else if (/\bhd15\b/i.test(cleaned)) {
      model = 'Dyson Supersonic HD15';
    } else if (/\bhd07\b|\bhd08\b|supersonic/i.test(cleaned)) {
      model = /\bhd08\b/i.test(cleaned) ? 'Dyson Supersonic HD08' : 'Dyson Supersonic HD07';
    } else if (/\bv15\b/i.test(cleaned)) {
      model = 'Dyson V15 Detect';
    } else if (/\bwash\s*g1\b/i.test(cleaned)) {
      model = 'Dyson WashG1';
    }

    if (!model) return null;
    return {
      brand,
      category: 'Dyson',
      model,
      storage: '',
      displayName: model,
      normalizedKey: slugifyToken(`dyson_${model.replace(/^dyson\s+/i, '')}`),
    };
  }

  // 2. Samsung Galaxy
  if (/\bsamsung\b|\bgalaxy\b|\bs2[3456]\s*(?:ultra|plus|\+|fe|edge)?\b|\bz\s*(?:fold|flip)\s*[5678]\b/i.test(cleaned)) {
    const brand: BrandKey = 'Samsung';
    const storage = extractCanonicalStorage(cleaned, false);
    let model = '';

    const sMatch = /\b(?:galaxy\s+)?s(2[3456])\s*(ultra|plus|\+|fe|edge)?\b/i.exec(cleaned);
    const zMatch = /\b(?:galaxy\s+)?z\s*(fold|flip)\s*([5678])\s*(ultra|fe)?\b/i.exec(cleaned);
    const aMatch = /\b(?:galaxy\s+)?a(3[56]|5[56])\b/i.exec(cleaned);

    if (sMatch) {
      const gen = sMatch[1];
      const rawSuffix = (sMatch[2] || '').toLowerCase();
      const suffix =
        rawSuffix === 'ultra'
          ? ' Ultra'
          : rawSuffix === 'plus' || rawSuffix === '+'
            ? ' Plus'
            : rawSuffix === 'fe'
              ? ' FE'
              : rawSuffix === 'edge'
                ? ' Edge'
                : '';
      model = `Galaxy S${gen}${suffix}`;
    } else if (zMatch) {
      const line = zMatch[1].toLowerCase() === 'fold' ? 'Fold' : 'Flip';
      const gen = zMatch[2];
      const sub = zMatch[3] ? ` ${zMatch[3].toUpperCase() === 'FE' ? 'FE' : 'Ultra'}` : '';
      model = `Galaxy Z ${line} ${gen}${sub}`;
    } else if (aMatch) {
      model = `Galaxy A${aMatch[1]}`;
    }

    if (!model) return null;
    const keyParts = ['samsung', slugifyToken(model)];
    if (storage) keyParts.push(slugifyToken(storage));
    return {
      brand,
      category: 'Samsung',
      model: `Samsung ${model}`,
      storage,
      displayName: storage ? `Samsung ${model} ${storage}` : `Samsung ${model}`,
      normalizedKey: keyParts.join('_'),
    };
  }

  // 3. Apple MacBook (включая оптовые сокращения Горбушки: "Air 15 MDVH4", "Pro 14 M4 16/512", "Pro 16 MX2X3", "Neo 13 MHFF4")
  const hasMacIndicator =
    /\bm[123456](?:\s*(?:pro|max))?\b/i.test(cleaned) ||
    /\b(?:8|16|18|24|32|36|48|64|96|128)\s*\/\s*(?:256|512|1024|[1248]\s*tb)\b/i.test(cleaned) ||
    /\bM[A-Z0-9]{3}[234]\b/.test(cleaned) ||
    /\bneo\s*1[35]\b/i.test(cleaned);

  const isShorthandMac =
    !/\b(?:iphone|ipad)\b/i.test(cleaned) &&
    hasMacIndicator &&
    /\b(?:(?:air|neo)\s*1[35]|pro\s*1[46])\b/i.test(cleaned);

  if (/\bmacbook\b|\bmba\s*1[35]\b|\bmbp\s*1[46]\b/i.test(cleaned) || isShorthandMac) {
    const isNeo = /\bmacbook\s+neo\b|\bneo\s*1[35]\b/i.test(cleaned);
    const isPro = !isNeo && (/\bmacbook\s+pro\b|\bmbp\b|\bpro\s*1[46]\b/i.test(cleaned));
    const line = isNeo ? 'MacBook Neo' : isPro ? 'MacBook Pro' : 'MacBook Air';
    const screenMatch = /\b(13|14|15|16)(?:[.,]\d)?(?:"|''|”|\s|$)/i.exec(cleaned);
    const screen = screenMatch ? ` ${screenMatch[1]}` : isPro ? ' 14' : ' 13';
    const chipMatch = /\b(m[123456])(?:\s*(pro|max))?\b/i.exec(cleaned);
    const chip = chipMatch
      ? ` ${chipMatch[1].toUpperCase()}${chipMatch[2] ? ` ${chipMatch[2][0].toUpperCase()}${chipMatch[2].slice(1).toLowerCase()}` : ''}`
      : '';
    const storage = extractCanonicalStorage(cleaned, true);
    const model = `${line}${screen}${chip}`.trim();
    const keyParts = ['apple', slugifyToken(model)];
    if (storage) keyParts.push(slugifyToken(storage));
    return {
      brand: 'Apple',
      category: 'MacBook',
      model,
      storage,
      displayName: storage ? `${model} ${storage}` : model,
      normalizedKey: keyParts.join('_'),
    };
  }

  // 4. Apple iPad
  if (/\bipad\b/i.test(cleaned)) {
    const storage = extractCanonicalStorage(cleaned, false);
    let model = '';
    if (/\bipad\s+pro\b/i.test(cleaned)) {
      const size = /\b13\b/.test(cleaned) ? ' 13' : ' 11';
      const chipMatch = /\b(m[245])\b/i.exec(cleaned);
      const chip = chipMatch ? ` ${chipMatch[1].toUpperCase()}` : '';
      model = `iPad Pro${size}${chip}`;
    } else if (/\bipad\s+air\b/i.test(cleaned)) {
      const size = /\b13\b/.test(cleaned) ? ' 13' : ' 11';
      const chipMatch = /\b(m[234])\b/i.exec(cleaned);
      const chip = chipMatch ? ` ${chipMatch[1].toUpperCase()}` : '';
      model = `iPad Air${size}${chip}`;
    } else if (/\bipad\s+mini\b/i.test(cleaned)) {
      const gen = /\b7\b|a17/i.test(cleaned) ? ' 7' : ' 6';
      model = `iPad mini${gen}`;
    } else if (/\bipad\s*(?:11|a16)\b/i.test(cleaned)) {
      model = 'iPad 11 (A16)';
    } else if (/\bipad\s*10\b/i.test(cleaned)) {
      model = 'iPad 10';
    }
    if (!model) return null;
    const keyParts = ['apple', slugifyToken(model)];
    if (storage) keyParts.push(slugifyToken(storage));
    return {
      brand: 'Apple',
      category: 'iPad',
      model,
      storage,
      displayName: storage ? `${model} ${storage}` : model,
      normalizedKey: keyParts.join('_'),
    };
  }

  // 5. Apple AirPods
  if (/\bairpods\b/i.test(cleaned)) {
    let model = '';
    if (/\bmax\b/i.test(cleaned)) {
      model = /\b2\b|usb-?c|2024/i.test(cleaned) ? 'AirPods Max USB-C' : 'AirPods Max';
    } else if (/\bpro\s*3\b/i.test(cleaned)) {
      model = 'AirPods Pro 3';
    } else if (/\bpro\s*2\b|\bpro\b/i.test(cleaned)) {
      model = 'AirPods Pro 2 USB-C';
    } else if (/\bairpods\s*4\b/i.test(cleaned)) {
      const hasAnc = /\banc\b|шумоподав/i.test(cleaned) && !/без\s+шумоподав/i.test(cleaned);
      model = hasAnc ? 'AirPods 4 ANC' : 'AirPods 4';
    } else if (/\bairpods\s*3\b/i.test(cleaned)) {
      model = 'AirPods 3';
    }
    if (!model) return null;
    return {
      brand: 'Apple',
      category: 'AirPods',
      model,
      storage: '',
      displayName: model,
      normalizedKey: `apple_${slugifyToken(model)}`,
    };
  }

  // 5b. Samsung Galaxy Buds
  if (
    /\b(?:galaxy\s+|samsung\s+)?buds\s*(?:[234]|fe|pro|live)\b|\bbuds[234]\b/i.test(cleaned) &&
    !/\bredmi|xiaomi|huawei|freebuds|oneplus|nothing\b/i.test(cleaned)
  ) {
    let model = '';
    const isPro = /\bpro\b/i.test(cleaned);
    if (/\bbuds\s*4\b/i.test(cleaned)) {
      model = isPro ? 'Galaxy Buds4 Pro' : 'Galaxy Buds4';
    } else if (/\bbuds\s*3\b/i.test(cleaned)) {
      model = isPro ? 'Galaxy Buds3 Pro' : 'Galaxy Buds3';
    } else if (/\bbuds\s*fe\b/i.test(cleaned)) {
      model = 'Galaxy Buds FE';
    } else if (/\bbuds\s*2\b/i.test(cleaned)) {
      model = isPro ? 'Galaxy Buds2 Pro' : 'Galaxy Buds2';
    }
    if (model) {
      return {
        brand: 'Samsung',
        category: 'Samsung Galaxy',
        model,
        storage: '',
        displayName: `Samsung ${model}`,
        normalizedKey: `samsung_${slugifyToken(model)}`,
      };
    }
  }

  // 6. Apple Watch
  if (
    /\b(?:apple\s+)?watch\b|\baw\s*(?:s?\d{1,2}|ultra|se)\b/i.test(cleaned) &&
    !/\bgalaxy|huawei|pixel|honor|oneplus\b/i.test(cleaned)
  ) {
    const mmMatch = /\b(40|41|42|44|45|46|49)\s*(?:mm|мм)?\b/i.exec(cleaned);
    const size = mmMatch ? `${mmMatch[1]}mm` : '';
    let model = '';
    if (/\bultra\s*3\b/i.test(cleaned)) {
      model = 'Apple Watch Ultra 3';
    } else if (/\bultra\s*2\b|\bultra\b/i.test(cleaned)) {
      model = 'Apple Watch Ultra 2';
    } else if (/\bse\s*3\b/i.test(cleaned)) {
      model = 'Apple Watch SE 3';
    } else if (/\bse\b/i.test(cleaned)) {
      model = 'Apple Watch SE 2';
    } else {
      const sMatch = /\b(?:series\s*|s)(9|10|11|12)\b/i.exec(cleaned);
      if (sMatch) {
        model = `Apple Watch Series ${sMatch[1]}`;
      }
    }
    if (!model) return null;
    const keyParts = ['apple', slugifyToken(model)];
    if (size && !model.includes('Ultra')) keyParts.push(slugifyToken(size));
    const displaySize = size && !model.includes('Ultra') ? size : '';
    return {
      brand: 'Apple',
      category: 'Apple Watch',
      model,
      storage: displaySize,
      displayName: displaySize ? `${model} ${displaySize}` : model,
      normalizedKey: keyParts.join('_'),
    };
  }

  // 7. Apple iPhone (с префиксом "iPhone" и сокращённые строки опта Горбушки: "16 Pro 256GB Desert", "📱17PM 256", "16 Pro Black 256")
  const storage = extractCanonicalStorage(cleaned, false);
  const iphoneExplicit =
    /\biphone\s*(1[345678])\s*(e|pro\s*max|pm|pro|plus|\+|air|mini)?(?=$|[^A-Za-z0-9])/i.exec(
      cleaned,
    );
  const iphoneAirExplicit = /\biphone\s*(?:17\s*)?air\b/i.exec(cleaned);

  // Исключаем ноутбучные строки вида '18" QHD+', 'Air 15', 'Pro 14', 'Neo 13' или '16/512' из беспрефиксного shorthand iPhone
  const looksLikeNonPhoneLaptopSpec =
    /\b1[345678](?:[.,]\d)?\s*(?:"|''|”|дюйм)/i.test(cleaned) ||
    /\b(?:air|neo)\s*1[35]\b|\bpro\s*1[46]\b/i.test(cleaned) ||
    /\b(?:16|18|24|32|36|48|64|96|128)\s*\/\s*(?:256|512|1024|[1248]\s*tb)\b/i.test(cleaned) ||
    /\bноутбук\b/i.test(cleaned);

  let iphoneShorthand: RegExpExecArray | null = null;
  if (!iphoneExplicit && !iphoneAirExplicit && !looksLikeNonPhoneLaptopSpec) {
    const shorthandCandidate =
      /(?:^|[^A-Za-zА-Яа-яЁё0-9/-])(1[345678])(?:(e)|[\s-]*(pro\s*max|pm|pro|plus|\+|air|mini))?(?=$|[^A-Za-z0-9/"”'-])/i.exec(
        cleaned,
      );
    if (shorthandCandidate) {
      const hasVariantToken = Boolean(shorthandCandidate[2] || shorthandCandidate[3]);
      if (storage || (options?.allowHeaderShorthand && hasVariantToken)) {
        iphoneShorthand = shorthandCandidate;
      }
    }
  }

  if (iphoneExplicit || iphoneAirExplicit || iphoneShorthand) {
    let model = '';

    if (iphoneAirExplicit && !iphoneExplicit) {
      model = 'iPhone 17 Air';
    } else {
      const gen = iphoneExplicit ? iphoneExplicit[1] : iphoneShorthand![1];
      const rawVariant = (
        iphoneExplicit
          ? iphoneExplicit[2] || ''
          : `${iphoneShorthand![2] || ''} ${iphoneShorthand![3] || ''}`
      )
        .trim()
        .toLowerCase()
        .replace(/\s+/g, ' ');

      if (rawVariant === 'e') {
        model = `iPhone ${gen}e`;
      } else if (rawVariant === 'pro max' || rawVariant === 'pm') {
        model = `iPhone ${gen} Pro Max`;
      } else if (rawVariant === 'pro') {
        model = `iPhone ${gen} Pro`;
      } else if (rawVariant === 'plus' || rawVariant === '+') {
        model = `iPhone ${gen} Plus`;
      } else if (rawVariant === 'air') {
        model = `iPhone ${gen} Air`;
      } else if (rawVariant === 'mini') {
        model = `iPhone ${gen} mini`;
      } else {
        model = `iPhone ${gen}`;
      }
    }

    const keyParts = ['apple', slugifyToken(model)];
    if (storage) keyParts.push(slugifyToken(storage));

    return {
      brand: 'Apple',
      category: 'iPhone',
      model,
      storage,
      displayName: storage ? `${model} ${storage}` : model,
      normalizedKey: keyParts.join('_'),
    };
  }

  return null;
}

/**
 * Извлекает рублевую цену (от 5 000 до 550 000 ₽) из строки прайса, игнорируя память ("15 128", 128/256/512) и ежемесячные платежи кредита.
 */
export function extractPriceFromLine(rawLine: string): {
  price: number | null;
  titlePart: string;
} {
  const line = rawLine.trim();
  if (!line || /\/\s*мес/i.test(line)) {
    return { price: null, titlePart: line };
  }

  // Заменяем не-ценовые числа пробелами с сохранением позиций или ищем в очищенной строке
  const sanitizedForPrice = stripNonPriceNumbersFromText(line);

  // Форматы цен в прайсах: "98500", "98 500", "58.500₽", "104,990 р.", "- 98500🇺🇸", "— 103 500"
  const priceRegex =
    /(?:[-—–:=]\s*|\s)(?:от\s*)?([1-9]\d{1,2}(?:[\s\u00A0.,]\d{3})+|[1-9]\d{4,5})\s*(?:₽|руб\.?|р\.?)?(?=\s*(?:$|[^\dA-Za-zА-Яа-яЁё/]))/gi;

  let chosenPrice: number | null = null;
  let chosenRawToken = '';
  let match: RegExpExecArray | null;

  while ((match = priceRegex.exec(sanitizedForPrice)) !== null) {
    const rawNum = match[1].replace(/[\s\u00A0.,]/g, '');
    const numeric = Number(rawNum);
    if (
      Number.isFinite(numeric) &&
      numeric >= MIN_VALID_DEVICE_PRICE_RUB &&
      numeric <= MAX_VALID_DEVICE_PRICE_RUB
    ) {
      chosenPrice = numeric;
      chosenRawToken = match[1];
    }
  }

  if (chosenPrice === null) {
    return { price: null, titlePart: line };
  }

  const tokenIdx = chosenRawToken ? line.lastIndexOf(chosenRawToken) : -1;
  const beforePrice =
    tokenIdx > 0
      ? line
          .slice(0, tokenIdx)
          .replace(/[-—–:=\s]+$/, '')
          .trim()
      : line;

  return {
    price: chosenPrice,
    titlePart: beforePrice || line,
  };
}
