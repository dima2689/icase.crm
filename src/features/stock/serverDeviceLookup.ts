import { supabase, supabaseConfig } from '../../api/client';
import {
  extractColorFromText,
  extractStorageFromText,
  formatSuggestedTacProductName,
  inferBrandFromModelName,
  isAccessoryOrSparePartName,
  registerServerAppleModels,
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

interface RawAppleModelRow {
  name?: string | null;
  memories?: string[] | null;
  colors?: string[] | null;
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

function pickHighConfidenceStatValue(
  bucket: Record<string, number | string> | undefined,
  minHits = 2,
  minShare = 0.85,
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
  if (!bestKey || total < minHits) return '';
  return bestCount / total >= minShare ? bestKey : '';
}

/**
 * Подтягивает `public.device_hints` и справочник `public.apple_models` из PostgreSQL.
 * Любые случайно попавшие в старую статистику аксессуары отсекаются фильтром `isAccessoryOrSparePartName`.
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
      const [hintsRes, appleModelsRes] = await Promise.all([
        supabase
          .from('device_hints')
          .select('key,name,brand,stats,hits')
          .order('hits', { ascending: false })
          .limit(2500),
        supabase
          .from('apple_models')
          .select('name,memories,colors')
          .eq('is_active', true)
          .limit(300),
      ]);

      if (!appleModelsRes.error && Array.isArray(appleModelsRes.data)) {
        const specs = (appleModelsRes.data as RawAppleModelRow[])
          .filter((r) => Boolean(r.name && String(r.name).trim()))
          .map((r) => ({
            name: String(r.name).trim(),
            memories: Array.isArray(r.memories) ? r.memories : [],
            colors: Array.isArray(r.colors) ? r.colors : [],
          }));
        if (specs.length > 0) {
          registerServerAppleModels(specs);
        }
      }

      if (hintsRes.error || !Array.isArray(hintsRes.data)) {
        return 0;
      }

      const parsed: ServerDeviceHintRecord[] = [];
      for (const raw of hintsRes.data as RawDeviceHintRow[]) {
        const key = String(raw.key ?? '').trim();
        const modelName = String(raw.name ?? '').trim();
        if (!key || !modelName) continue;
        // Защита: если когда-то по ошибке под IMEI оприходовали стекло/чехол — игнорируем испорченный hint
        if (key.startsWith('tac:') && isAccessoryOrSparePartName(modelName)) continue;

        const isPart = key.startsWith('part:');
        const verifiedMem = isPart
          ? extractStorageFromText(pickHighConfidenceStatValue(raw.stats?.memory, 1, 0.8)) ||
            extractStorageFromText(modelName)
          : extractStorageFromText(pickHighConfidenceStatValue(raw.stats?.memory, 3, 0.9));
        const verifiedCol = isPart
          ? pickHighConfidenceStatValue(raw.stats?.color, 1, 0.8) || extractColorFromText(modelName)
          : pickHighConfidenceStatValue(raw.stats?.color, 3, 0.9);

        parsed.push({
          key,
          brand: String(raw.brand ?? '').trim() || inferBrandFromModelName(modelName),
          modelName,
          storage: verifiedMem || undefined,
          color: verifiedCol || undefined,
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
 * которая проверяет `public.tac_db`, `public.apple_models`, `public.device_hints` и `public.units`.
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
    const rawLearnedName = String(payload.learned?.name ?? '').trim();
    const learnedName =
      kind === 'imei' && isAccessoryOrSparePartName(rawLearnedName) ? '' : rawLearnedName;
    const catalogModelName = String(payload.model?.name ?? '').trim();
    const refBrand = String(payload.ref?.brand ?? '').trim();
    const refModel = String(payload.ref?.model ?? '').trim();

    const brand =
      (learnedName ? String(payload.learned?.brand ?? '').trim() : '') ||
      refBrand ||
      inferBrandFromModelName(unitName || catalogModelName || refModel || learnedName);

    // Для нового IMEI приоритет у чистого эталонного названия модели из apple_models / tac_db,
    // а для уже существующего в базе экземпляра (unit) — точное название карточки этого экземпляра.
    const modelName =
      unitName ||
      catalogModelName ||
      (refModel ? formatSuggestedTacProductName({ brand, model: refModel }) : '') ||
      learnedName;

    if (!modelName && !payload.unit?.id) {
      rpcLookupCache.set(cleanCode, null);
      return null;
    }

    // Память и цвет берём ТОЛЬКО из точного экземпляра unit или из артикула коробки (part), не угадывая для нового IMEI
    const storage =
      unitName
        ? extractStorageFromText(unitName)
        : kind === 'part'
          ? extractStorageFromText(payload.learned?.best?.memory?.value) ||
            extractStorageFromText(learnedName)
          : '';
    const color =
      unitName
        ? extractColorFromText(unitName)
        : kind === 'part'
          ? String(payload.learned?.best?.color?.value ?? '').trim() ||
            extractColorFromText(learnedName)
          : '';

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
        payload.unit?.id && payload.unit?.product_id && !isAccessoryOrSparePartName(unitName)
          ? {
              id: String(payload.unit.id),
              status: String(payload.unit.status ?? ''),
              productId: String(payload.unit.product_id),
              name: unitName || modelName,
            }
          : undefined,
    };

    rpcLookupCache.set(cleanCode, result);
    return result;
  } catch {
    return null;
  }
}
