import { supabase, supabaseConfig } from '../../api/client';
import {
  extractColorFromText,
  extractStorageFromText,
  formatSuggestedTacProductName,
  inferBrandFromModelName,
  registerServerDeviceHints,
  type ServerDeviceHintRecord,
} from './tacDatabase';

export interface ServerDeviceLookupResult {
  kind: 'imei' | 'part' | 'serial' | 'unknown';
  code: string;
  tac?: string;
  valid?: boolean;
  brand: string;
  modelName: string;
  storage: string;
  color: string;
  existingUnit?: {
    id: string;
    status: string;
    productId: string;
    name: string;
  };
}

interface RawDeviceHintRow {
  key: string;
  name?: string | null;
  brand?: string | null;
  stats?: {
    memory?: Record<string, number | string>;
    color?: Record<string, number | string>;
  } | null;
  hits?: number | null;
}

interface RawDeviceLookupRpcPayload {
  kind?: string;
  code?: string;
  tac?: string;
  valid?: boolean;
  ref?: {
    brand?: string;
    model?: string;
    model_no?: string;
    year?: number;
  };
  learned?: {
    model_id?: string;
    name?: string;
    brand?: string;
    hits?: number;
    stats?: {
      memory?: Record<string, number | string>;
      color?: Record<string, number | string>;
    };
    best?: {
      memory?: { value?: string; n?: number; of?: number };
      color?: { value?: string; n?: number; of?: number };
    };
  };
  model?: {
    id?: string;
    family?: string;
    name?: string;
  };
  unit?: {
    id?: string;
    status?: string;
    product_id?: string;
    name?: string;
  };
}

let lastHintsSyncAt = 0;
let hintsSyncPromise: Promise<number> | null = null;
const rpcLookupCache = new Map<string, ServerDeviceLookupResult | null>();

function pickDominantStatValue(
  bucket: Record<string, number | string> | undefined,
  minShare = 0.6,
): string {
  if (!bucket || typeof bucket !== 'object') return '';
  let bestKey = '';
  let bestCount = 0;
  let total = 0;
  for (const [k, rawVal] of Object.entries(bucket)) {
    const count = Number(rawVal) || 0;
    if (count <= 0 || !k.trim()) continue;
    total += count;
    if (count > bestCount) {
      bestCount = count;
      bestKey = k.trim();
    }
  }
  if (!bestKey || total <= 0) return '';
  return bestCount / total >= minShare ? bestKey : '';
}

/**
 * Подтягивает накопленную таблицу `public.device_hints` из PostgreSQL
 * (автоматически обучаемую триггером `units_learn` на каждой приёмке со всех компьютеров и телефонов магазина)
 * в быстрый синхронный кэш распознавания TAC и артикулов коробок.
 */
export async function syncServerDeviceHints(force = false): Promise<number> {
  if (!supabaseConfig.isConfigured) return 0;
  const now = Date.now();
  if (!force && lastHintsSyncAt > 0 && now - lastHintsSyncAt < 5 * 60_000) {
    return 0;
  }
  if (hintsSyncPromise) return hintsSyncPromise;

  hintsSyncPromise = (async () => {
    try {
      const { data, error } = await supabase
        .from('device_hints')
        .select('key,name,brand,stats,hits')
        .order('hits', { ascending: false })
        .limit(2500);

      if (error || !Array.isArray(data)) {
        return 0;
      }

      const parsed: ServerDeviceHintRecord[] = [];
      for (const raw of data as RawDeviceHintRow[]) {
        const key = String(raw.key ?? '').trim();
        const modelName = String(raw.name ?? '').trim();
        if (!key || !modelName) continue;
        const dominantMem =
          extractStorageFromText(pickDominantStatValue(raw.stats?.memory, 0.6)) ||
          extractStorageFromText(modelName);
        const dominantCol =
          pickDominantStatValue(raw.stats?.color, 0.75) ||
          extractColorFromText(modelName);

        parsed.push({
          key,
          brand: String(raw.brand ?? '').trim() || inferBrandFromModelName(modelName),
          modelName,
          storage: dominantMem || undefined,
          color: dominantCol || undefined,
          hits: Number(raw.hits) || 1,
        });
      }

      if (parsed.length > 0) {
        registerServerDeviceHints(parsed);
      }
      lastHintsSyncAt = Date.now();
      return parsed.length;
    } catch {
      return 0;
    } finally {
      hintsSyncPromise = null;
    }
  })();

  return hintsSyncPromise;
}

/**
 * Вызывает штатную серверную функцию PostgreSQL `public.device_lookup(p_code)`,
 * которая проверяет `public.tac_db`, `public.device_hints`, `public.apple_models` и `public.units`.
 */
export async function queryServerDeviceLookup(
  rawCode: string,
): Promise<ServerDeviceLookupResult | null> {
  if (!supabaseConfig.isConfigured) return null;
  const cleanCode = String(rawCode ?? '').trim().replace(/\s+/g, '').toUpperCase();
  if (cleanCode.length < 5) return null;

  if (rpcLookupCache.has(cleanCode)) {
    return rpcLookupCache.get(cleanCode) ?? null;
  }

  try {
    const { data, error } = await supabase.rpc('device_lookup', { p_code: cleanCode });
    if (error || !data || typeof data !== 'object') {
      return null;
    }

    const payload = data as RawDeviceLookupRpcPayload;
    const rawKind = payload.kind;
    const kind: ServerDeviceLookupResult['kind'] =
      rawKind === 'imei' || rawKind === 'part' || rawKind === 'serial' ? rawKind : 'unknown';

    const unitName = String(payload.unit?.name ?? '').trim();
    const learnedName = String(payload.learned?.name ?? '').trim();
    const catalogModelName = String(payload.model?.name ?? '').trim();
    const refBrand = String(payload.ref?.brand ?? '').trim();
    const refModel = String(payload.ref?.model ?? '').trim();

    const brand =
      String(payload.learned?.brand ?? '').trim() ||
      refBrand ||
      inferBrandFromModelName(unitName || learnedName || catalogModelName || refModel);

    const modelName =
      unitName ||
      learnedName ||
      (refModel ? formatSuggestedTacProductName({ brand, model: refModel }) : '') ||
      catalogModelName;

    if (!modelName && !payload.unit?.id) {
      rpcLookupCache.set(cleanCode, null);
      return null;
    }

    const bestMemoryRaw =
      payload.learned?.best?.memory?.value ||
      pickDominantStatValue(payload.learned?.stats?.memory, 0.6) ||
      '';
    const bestColorRaw =
      payload.learned?.best?.color?.value ||
      pickDominantStatValue(payload.learned?.stats?.color, 0.75) ||
      '';

    const storage =
      extractStorageFromText(bestMemoryRaw) || extractStorageFromText(modelName) || '';
    const color = bestColorRaw.trim() || extractColorFromText(modelName) || '';

    const result: ServerDeviceLookupResult = {
      kind,
      code: String(payload.code ?? cleanCode),
      tac: payload.tac,
      valid: payload.valid,
      brand,
      modelName,
      storage,
      color,
      existingUnit:
        payload.unit?.id && payload.unit?.product_id
          ? {
              id: String(payload.unit.id),
              status: String(payload.unit.status ?? ''),
              productId: String(payload.unit.product_id),
              name: unitName || modelName,
            }
          : undefined,
    };

    if (result.tac && result.modelName) {
      registerServerDeviceHints([
        {
          key: `tac:${result.tac}`,
          brand: result.brand,
          modelName: result.modelName,
          storage: result.storage || undefined,
          color: result.color || undefined,
          hits: Number(payload.learned?.hits) || 1,
        },
      ]);
    }

    rpcLookupCache.set(cleanCode, result);
    return result;
  } catch {
    return null;
  }
}
