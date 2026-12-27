import { useMemo } from 'react';
import {
  Alert,
  Badge,
  Box,
  Checkbox,
  Group,
  Paper,
  Select,
  Stack,
  Text,
} from '@mantine/core';
import Fuse from 'fuse.js';
import { BellRing, BookmarkCheck, Phone, User } from 'lucide-react';
import { formatMoney, formatPhoneDisplay } from '../../utils/format';
import {
  areColorsEquivalent,
  extractColorFromText,
  isAccessoryOrSparePartName,
  stripRecognizedColorsFromText,
} from '../../services/stock/tacDatabase';

export interface PreorderMatchCandidate {
  id: string;
  num?: string;
  status?: string;
  dbStatus?: string;
  productId?: string | number | null;
  modelId?: string | number | null;
  productName?: string;
  displayModelName?: string;
  modelName?: string;
  memory?: string;
  storage?: string;
  color?: string;
  specsSummary?: string;
  customerName: string;
  customerPhone?: string;
  customerPhoneDisplay?: string;
  depositPaid?: number;
  price?: number;
  remainingAmount?: number;
  rawNote?: string;
  comment?: string;
  fulfilledSaleNum?: string;
  closedAt?: string | null;
  createdAt?: string;
}

export interface FindMatchingPreordersParams {
  modelId?: string | number | null;
  modelName?: string | null;
  storage?: string | null;
  color?: string | null;
}

const INACTIVE_PREORDER_STATUSES = new Set([
  'completed',
  'issued',
  'done',
  'cancelled',
  'canceled',
  'closed',
  'archived',
]);

const TIER_TOKENS = [
  'pro',
  'max',
  'plus',
  'ultra',
  'mini',
  'air',
  'fe',
  'se',
  'fold',
  'flip',
  'lite',
  'watch',
  'ipad',
  'macbook',
  'airpods',
] as const;

const NOISE_COLOR_WORDS = [
  'natural titanium',
  'black titanium',
  'white titanium',
  'desert titanium',
  'blue titanium',
  'cosmic orange',
  'deep blue',
  'space black',
  'space gray',
  'space grey',
  'midnight',
  'starlight',
  'ultramarine',
  'teal',
  'pink',
  'silver',
  'gold',
  'graphite',
  'sierra blue',
  'alpine green',
  'deep purple',
  'phantom black',
  'titanium gray',
  'titanium black',
  'titanium violet',
  'titanium yellow',
  'titanium silverblue',
  'titanium whitesilver',
  'titanium jadegreen',
  'натуральный титан',
  'черный титан',
  'чёрный титан',
  'белый титан',
  'пустынный титан',
  'черный',
  'чёрный',
  'белый',
  'синий',
  'зелёный',
  'зеленый',
  'розовый',
  'золотой',
  'серебристый',
  'фиолетовый',
];

export function normalizePreorderStorageToken(raw: string | null | undefined): string {
  const text = String(raw ?? '').toUpperCase();
  if (!text) return '';
  if (/(?<![A-ZА-ЯЁ0-9])(?:2\s*(?:TB|ТБ)|2048(?:\s*(?:GB|ГБ))?)(?![A-ZА-ЯЁ0-9])/iu.test(text)) {
    return '2TB';
  }
  if (/(?<![A-ZА-ЯЁ0-9])(?:1\s*(?:TB|ТБ)|1024(?:\s*(?:GB|ГБ))?)(?![A-ZА-ЯЁ0-9])/iu.test(text)) {
    return '1TB';
  }
  const match = /(?<![A-ZА-ЯЁ0-9])(64|128|256|512)(?:\s*(?:GB|ГБ))?(?![A-ZА-ЯЁ0-9])/iu.exec(text);
  return match ? `${match[1]}GB` : '';
}

function normalizeModelCore(rawTitle: string): string {
  let s = stripRecognizedColorsFromText(rawTitle)
    .toLowerCase()
    .replace(/ё/g, 'е');

  // Убираем брендовые и служебные приставки (с поддержкой кириллических границ)
  s = s.replace(
    /(?<![a-zа-я0-9])(?:смартфон|телефон|планшет|ноутбук|часы|наушники|apple|samsung)(?![a-zа-я0-9])/giu,
    ' ',
  );

  // Убираем объём памяти и тип SIM
  s = s.replace(/(?<![a-zа-я0-9])(?:64|128|256|512|1024|2048)(?:\s*(?:gb|гб))?(?![a-zа-я0-9])/giu, ' ');
  s = s.replace(/(?<![a-zа-я0-9])(?:1|2)\s*(?:tb|тб)(?![a-zа-я0-9])/giu, ' ');
  s = s.replace(
    /(?<![a-zа-я0-9])(?:dual\s*sim|nano[\s-]*sim|esim|sim\s*\+\s*esim|2\s*sim|global|ростест|eac|рст|ru|eu|usa|jp)(?![a-zа-я0-9])/giu,
    ' ',
  );

  // Убираем оставшиеся названия цветов с поддержкой кириллических границ
  for (const col of NOISE_COLOR_WORDS) {
    s = s.replace(
      new RegExp(`(?<![a-zа-я0-9])${col.replace(/\s+/g, '\\s+')}(?![a-zа-я0-9])`, 'giu'),
      ' ',
    );
  }

  s = s.replace(/[^a-zа-я0-9+]+/g, ' ').replace(/\s+/g, ' ').trim();
  // Нормализуем '+' в 'plus' (например, S24+ -> s24 plus)
  s = s.replace(/(\d)\+/g, '$1 plus');
  return s.replace(/\s+/g, ' ').trim();
}

function extractTierSignature(coreText: string): string {
  const words = new Set(coreText.split(/\s+/).filter(Boolean));
  return TIER_TOKENS.filter((t) => words.has(t)).join(':');
}

function extractGenerationNumbers(coreText: string): string {
  const matches = coreText.match(/\d+/g);
  return matches ? matches.join(':') : '';
}

function isPreorderActive(po: PreorderMatchCandidate): boolean {
  const eff = String(po.status ?? '').trim().toLowerCase();
  const db = String(po.dbStatus ?? '').trim().toLowerCase();
  if (eff && INACTIVE_PREORDER_STATUSES.has(eff)) return false;
  if (db && INACTIVE_PREORDER_STATUSES.has(db)) return false;
  if (po.fulfilledSaleNum && String(po.fulfilledSaleNum).trim()) return false;
  if (po.closedAt && String(po.closedAt).trim()) return false;
  return true;
}

/**
 * Чистая функция поиска активных предзаказов клиентов под принимаемое устройство:
 * - исключает выданные (`completed`, `issued`, `done`) и отменённые (`cancelled`);
 * - сопоставляет по `modelId` либо по нормализованному названию модели + `fuse.js`;
 * - учитывает объём памяти (`storage`), отдавая наивысший приоритет полному совпадению модели и памяти.
 */
export function findMatchingPreorders<T extends PreorderMatchCandidate>(
  params: FindMatchingPreordersParams,
  preorders: readonly T[],
): T[] {
  if (!Array.isArray(preorders) || preorders.length === 0) return [];

  const queryId =
    params.modelId !== undefined && params.modelId !== null
      ? String(params.modelId).trim()
      : '';
  const rawQueryName = String(params.modelName ?? '').trim();
  if (!queryId && rawQueryName.length < 2) return [];

  const queryIsAccessory = isAccessoryOrSparePartName(rawQueryName);
  const queryStorage =
    normalizePreorderStorageToken(params.storage) ||
    normalizePreorderStorageToken(rawQueryName);
  const queryColorRaw = String(params.color ?? '').trim() || extractColorFromText(rawQueryName);
  const queryColor = queryColorRaw.toLowerCase();
  const queryCore = normalizeModelCore(rawQueryName);
  const queryTier = extractTierSignature(queryCore);
  const queryNums = extractGenerationNumbers(queryCore);

  interface IndexedCandidate {
    po: T;
    poId: string;
    fullTitle: string;
    coreTitle: string;
    tierSig: string;
    numSig: string;
    poStorage: string;
    poColor: string;
  }

  const activeIndexed: IndexedCandidate[] = [];
  for (const po of preorders) {
    if (!isPreorderActive(po)) continue;
    const rawTitle =
      po.displayModelName || po.modelName || po.productName || '';
    // Аксессуары (чехол / защитное стекло iPhone 16 Pro) никогда не должны матчиться на предзаказ смартфона и наоборот
    if (rawQueryName && rawTitle && queryIsAccessory !== isAccessoryOrSparePartName(rawTitle)) {
      continue;
    }
    const poId = String(po.productId ?? po.modelId ?? '').trim();
    const poStorage =
      normalizePreorderStorageToken(po.memory || po.storage) ||
      normalizePreorderStorageToken(rawTitle);
    const poColorResolved = String(po.color ?? '').trim() || extractColorFromText(rawTitle);
    const poColor = poColorResolved.toLowerCase();
    const coreTitle = normalizeModelCore(rawTitle);

    activeIndexed.push({
      po,
      poId,
      fullTitle: rawTitle.toLowerCase().trim(),
      coreTitle,
      tierSig: extractTierSignature(coreTitle),
      numSig: extractGenerationNumbers(coreTitle),
      poStorage,
      poColor,
    });
  }

  if (activeIndexed.length === 0) return [];

  const fuseScoreByPreorderId = new Map<string, number>();
  if (queryCore.length >= 2) {
    const fuse = new Fuse(activeIndexed, {
      keys: [
        { name: 'coreTitle', weight: 0.75 },
        { name: 'fullTitle', weight: 0.25 },
      ],
      threshold: 0.28,
      ignoreLocation: true,
      includeScore: true,
    });
    for (const hit of fuse.search(queryCore)) {
      fuseScoreByPreorderId.set(String(hit.item.po.id), hit.score ?? 0.28);
    }
  }

  const scored: Array<{ po: T; score: number; createdTs: number }> = [];

  for (const cand of activeIndexed) {
    const idMatched = Boolean(queryId && cand.poId && queryId === cand.poId);

    // Если в запросе и в предзаказе явно задана РАЗНАЯ память (например, принимаем 128GB, а клиент ждёт 512GB) — пропускаем несовместимую память
    if (queryStorage && cand.poStorage && queryStorage !== cand.poStorage) {
      continue;
    }

    let modelMatched = idMatched;
    let baseModelScore = idMatched ? 100 : 0;

    if (!modelMatched && queryCore.length >= 2 && cand.coreTitle.length >= 2) {
      const tiersCompatible = queryTier === cand.tierSig;
      const numsCompatible = !queryNums || !cand.numSig || queryNums === cand.numSig;

      if (cand.coreTitle === queryCore) {
        modelMatched = true;
        baseModelScore = 95;
      } else if (
        tiersCompatible &&
        numsCompatible &&
        (cand.coreTitle.includes(queryCore) || queryCore.includes(cand.coreTitle))
      ) {
        modelMatched = true;
        baseModelScore = 85;
      } else if (tiersCompatible && numsCompatible) {
        const fScore = fuseScoreByPreorderId.get(String(cand.po.id));
        if (fScore !== undefined && fScore <= 0.28) {
          modelMatched = true;
          baseModelScore = Math.round(80 - fScore * 50);
        }
      }
    }

    if (!modelMatched) continue;

    let totalScore = baseModelScore;

    // Приоритет полного совпадения по памяти
    if (queryStorage && cand.poStorage && queryStorage === cand.poStorage) {
      totalScore += 35;
    } else if (!cand.poStorage) {
      totalScore += 5;
    }

    // Приоритет при двуязычном RU <-> EN совпадении цвета (например Blue Titanium <-> Синий титан)
    if (
      queryColor &&
      cand.poColor &&
      (areColorsEquivalent(queryColor, cand.poColor) ||
        cand.poColor.includes(queryColor) ||
        queryColor.includes(cand.poColor))
    ) {
      totalScore += 20;
    }
    const statusLow = String(cand.po.status ?? cand.po.dbStatus ?? 'waiting').toLowerCase();
    if (statusLow === 'waiting' || statusLow === 'pending' || statusLow === 'active') {
      totalScore += 15;
    }

    const createdTs = cand.po.createdAt ? Date.parse(cand.po.createdAt) || 0 : 0;
    scored.push({ po: cand.po, score: totalScore, createdTs });
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.createdTs - b.createdTs;
  });

  return scored.map((entry) => entry.po);
}

/**
 * Формирует готовый текст уведомления клиенту о поступлении устройства по предзаказу.
 */
export function buildPreorderReadyClientMessage(params: {
  clientName?: string | null;
  modelName?: string | null;
  storeName?: string | null;
}): string {
  const rawClient = String(params.clientName ?? '').trim();
  const hasName = Boolean(rawClient && rawClient.toLowerCase() !== 'без имени' && rawClient.toLowerCase() !== 'покупатель');
  const greeting = hasName ? `Здравствуйте, ${rawClient}!` : 'Здравствуйте!';
  const cleanModel = String(params.modelName ?? '').trim() || 'заказанный товар';

  const rawStore = String(params.storeName ?? '').trim();
  let storeDisplay = 'iCase (ТЦ Союз)';
  if (rawStore) {
    if (/^icase$/i.test(rawStore)) {
      storeDisplay = 'iCase (ТЦ Союз)';
    } else if (/icase/i.test(rawStore)) {
      const cleanedSub = rawStore.replace(/^icase\s*[·•—-]?\s*/i, '').trim();
      storeDisplay = cleanedSub ? `iCase (${cleanedSub})` : rawStore;
    } else {
      storeDisplay = `iCase (${rawStore})`;
    }
  }

  return `${greeting} Ваш ${cleanModel} поступил в магазин ${storeDisplay}, можно забирать`;
}

export interface PreorderMatchBannerProps<T extends PreorderMatchCandidate = PreorderMatchCandidate> {
  matches: readonly T[];
  selectedPreorderId: string | null;
  onSelectPreorderId: (preorderId: string) => void;
  reserveOnSave: boolean;
  onReserveOnSaveChange: (checked: boolean) => void;
}

export function PreorderMatchBanner<T extends PreorderMatchCandidate>({
  matches,
  selectedPreorderId,
  onSelectPreorderId,
  reserveOnSave,
  onReserveOnSaveChange,
}: PreorderMatchBannerProps<T>) {
  const activePreorder = useMemo(() => {
    if (matches.length === 0) return null;
    if (selectedPreorderId) {
      const hit = matches.find((m) => String(m.id) === String(selectedPreorderId));
      if (hit) return hit;
    }
    return matches[0];
  }, [matches, selectedPreorderId]);

  const selectData = useMemo(() => {
    const seen = new Set<string>();
    const list: Array<{ value: string; label: string }> = [];
    for (const po of matches) {
      const idStr = String(po.id);
      if (!idStr || seen.has(idStr)) continue;
      seen.add(idStr);
      const modelTitle = po.displayModelName || po.modelName || po.productName || 'Устройство';
      const dep = Number(po.depositPaid) || 0;
      const numPart = po.num ? `№${po.num} · ` : '';
      list.push({
        value: idStr,
        label: `${numPart}${po.customerName} — ${modelTitle}${dep > 0 ? ` (аванс ${formatMoney(dep)})` : ''}`,
      });
    }
    return list;
  }, [matches]);

  if (!activePreorder) return null;

  const phoneText =
    activePreorder.customerPhoneDisplay && activePreorder.customerPhoneDisplay !== '—'
      ? activePreorder.customerPhoneDisplay
      : activePreorder.customerPhone
        ? formatPhoneDisplay(activePreorder.customerPhone)
        : 'Телефон не указан';

  const configText =
    activePreorder.displayModelName ||
    activePreorder.modelName ||
    activePreorder.productName ||
    'Устройство';

  const depositRub = Math.max(0, Number(activePreorder.depositPaid) || 0);
  const priceRub = Math.max(0, Number(activePreorder.price) || 0);

  return (
    <Alert
      color={reserveOnSave ? 'teal' : 'yellow'}
      variant="light"
      radius="md"
      p="sm"
      data-testid="preorder-match-banner"
      icon={reserveOnSave ? <BookmarkCheck size={18} /> : <BellRing size={18} />}
      styles={{
        root: {
          border: reserveOnSave ? '1px solid #5EEAD4' : '1px solid #FDE047',
        },
      }}
    >
      <Stack gap={8}>
        <Group justify="space-between" align="center" wrap="wrap" gap={6}>
          <Text size="xs" fw={800} c="dark.9">
            Эту модель ждёт клиент по предзаказу
          </Text>
          <Group gap={6} wrap="wrap">
            {activePreorder.num && (
              <Badge size="xs" color="blue" variant="light" className="tabular-nums">
                {activePreorder.num}
              </Badge>
            )}
            {matches.length > 1 && (
              <Badge size="xs" color="orange" variant="filled" className="tabular-nums">
                Ожидают: {matches.length} чел.
              </Badge>
            )}
          </Group>
        </Group>

        {matches.length > 1 && (
          <Select
            size="xs"
            aria-label="Выбор предзаказа клиента"
            data={selectData}
            value={String(activePreorder.id)}
            allowDeselect={false}
            comboboxProps={{ withinPortal: true, zIndex: 1000 }}
            onChange={(val) => {
              if (val) onSelectPreorderId(String(val));
            }}
          />
        )}

        <Paper
          p="xs"
          radius="sm"
          style={{
            backgroundColor: 'rgba(255, 255, 255, 0.85)',
            border: '1px solid rgba(15, 23, 42, 0.08)',
          }}
        >
          <Stack gap={4}>
            <Group justify="space-between" align="center" wrap="wrap" gap="xs">
              <Group gap={6} wrap="wrap" style={{ minWidth: 0 }}>
                <User size={13} color="#2563EB" />
                <Text size="xs" fw={700} c="dark.9">
                  {activePreorder.customerName}
                </Text>
              </Group>
              <Group gap={4} wrap="nowrap">
                <Phone size={12} color="#64748B" />
                <Text size="xs" c="dimmed" className="tabular-nums">
                  {phoneText}
                </Text>
              </Group>
            </Group>

            <Group justify="space-between" align="center" wrap="wrap" gap="xs">
              <Box style={{ minWidth: 0, flex: '1 1 160px' }}>
                <Text size="xs" c="dark.7" fw={600} lineClamp={2}>
                  Запрос: {configText}
                  {activePreorder.specsSummary &&
                  !configText.toLowerCase().includes(activePreorder.specsSummary.toLowerCase())
                    ? ` (${activePreorder.specsSummary})`
                    : ''}
                </Text>
              </Box>
              <Group gap={6} wrap="wrap">
                <Badge
                  size="xs"
                  color={depositRub > 0 ? 'teal' : 'gray'}
                  variant="light"
                  className="tabular-nums"
                >
                  Предоплата: {formatMoney(depositRub)}
                </Badge>
                {priceRub > 0 && (
                  <Text size="11px" c="dimmed" className="tabular-nums">
                    из {formatMoney(priceRub)}
                  </Text>
                )}
              </Group>
            </Group>
          </Stack>
        </Paper>

        <Checkbox
          size="xs"
          color="teal"
          data-testid="preorder-reserve-checkbox"
          checked={reserveOnSave}
          onChange={(e) => onReserveOnSaveChange(e.currentTarget.checked)}
          label={
            <Text size="xs" fw={700} c="dark.9">
              Сразу отложить в резерв под этот предзаказ и перевести в «Готов к выдаче»
            </Text>
          }
        />
      </Stack>
    </Alert>
  );
}
