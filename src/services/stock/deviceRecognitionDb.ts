import { z } from 'zod';
import { createStorageSlot } from '../../core/storage/createStorageSlot';
import Fuse from 'fuse.js';
import type { CategoryRecord, StockListResponse } from '../../api/types';

export type CatalogProduct = StockListResponse['products'][number];
import rawTacJson from '../../data/tacDatabase.json';
import {
  classifyScannedCode,
  type BarcodeCodeType,
  type ClassifiedBarcode,
} from '../../utils/barcodeClassifier';
import {
  BUILTIN_TAC_DICTIONARY,
  extractColorFromText,
  extractStorageFromText,
  findCatalogProductForTac,
  findSiblingProductForStorage,
  formatSuggestedTacProductName,
  getLoadedGsmaTacCount,
  inferBrandFromModelName,
  isAccessoryOrSparePartName,
  lookupGsmaPackedTac,
  lookupServerPartHint,
  lookupServerTacHint,
  lookupTacModel,
  resolveBestCategoryForDevice,
  type TacLookupResult,
} from './tacDatabase';

export const LEARNED_EAN_STORAGE_KEY = 'crm_learned_ean_map_v1';
export const LEARNED_TAC_STORAGE_KEY = 'crm_learned_tac_map_v1';

export const SIM_TYPE_VALUES = ['SIM + eSIM', 'eSIM', 'Dual SIM'] as const;
export type DeviceSimType = (typeof SIM_TYPE_VALUES)[number];

export interface LearnedEanEntry {
  code: string;
  codeType: 'ean' | 'mpn';
  modelId: string;
  modelName: string;
  categoryId: string;
  brand: string;
  storage: string;
  color: string;
  simType?: string;
  lastRetailPrice?: number;
  lastPurchasePrice?: number;
  updatedAt: string;
}

export interface LearnedTacEntry {
  tac: string;
  modelId: string;
  modelName: string;
  categoryId: string;
  brand: string;
  storage?: string;
  color?: string;
  simType?: string;
  lastRetailPrice?: number;
  lastPurchasePrice?: number;
  updatedAt: string;
}

export type LearnedEanMap = Record<string, LearnedEanEntry>;
export type LearnedTacMap = Record<string, LearnedTacEntry>;

export interface BuiltinMpnDefinition {
  brand: 'Apple' | 'Samsung';
  model: string;
  storage?: string;
  color?: string;
}

export interface DeviceLookupMatch {
  source: 'learned_ean' | 'learned_tac' | 'catalog_barcode' | 'builtin_mpn' | 'builtin_tac';
  codeType: BarcodeCodeType;
  codeValue: string;
  brand: string;
  modelName: string;
  modelId: string | null;
  categoryId: string | null;
  storage: string;
  color: string;
  simType?: string;
  retailPrice: number | null;
  purchasePrice: number | null;
  matchedProduct: CatalogProduct | null;
}

export interface LearnDeviceInput {
  ean?: string | null;
  mpn?: string | null;
  boxCode?: string | null;
  imei?: string | null;
  modelId?: string | number | null;
  modelName: string;
  categoryId?: string | number | null;
  brand?: string | null;
  storage?: string | null;
  color?: string | null;
  simType?: string | null;
  retailPrice?: number | null;
  purchasePrice?: number | null;
}

const EXPANDED_TAC_JSON = rawTacJson as Readonly<
  Record<string, { brand: string; model: string }>
>;

/**
 * Словарь 5-символьных базовых артикулов Apple MPN (независимо от региона ZP/A, LL/A, CH/A, QN/A, J/A, RU/A).
 * Позволяет одним 5-буквенным ключом распознавать коробки для всех стран поставки.
 */
const APPLE_MPN_STEM_DICTIONARY: Readonly<Record<string, BuiltinMpnDefinition>> = {
  // === iPhone 16 Pro ===
  MYND3: { brand: 'Apple', model: 'iPhone 16 Pro', storage: '128GB', color: 'Black Titanium' },
  MYNE3: { brand: 'Apple', model: 'iPhone 16 Pro', storage: '128GB', color: 'White Titanium' },
  MYNF3: { brand: 'Apple', model: 'iPhone 16 Pro', storage: '128GB', color: 'Natural Titanium' },
  MYNG3: { brand: 'Apple', model: 'iPhone 16 Pro', storage: '128GB', color: 'Desert Titanium' },
  MYNH3: { brand: 'Apple', model: 'iPhone 16 Pro', storage: '256GB', color: 'Black Titanium' },
  MYNJ3: { brand: 'Apple', model: 'iPhone 16 Pro', storage: '256GB', color: 'White Titanium' },
  MYNK3: { brand: 'Apple', model: 'iPhone 16 Pro', storage: '256GB', color: 'Natural Titanium' },
  MYNL3: { brand: 'Apple', model: 'iPhone 16 Pro', storage: '256GB', color: 'Desert Titanium' },
  MYNM3: { brand: 'Apple', model: 'iPhone 16 Pro', storage: '512GB', color: 'Black Titanium' },
  MYNN3: { brand: 'Apple', model: 'iPhone 16 Pro', storage: '512GB', color: 'White Titanium' },
  MYNP3: { brand: 'Apple', model: 'iPhone 16 Pro', storage: '512GB', color: 'Natural Titanium' },
  MYNQ3: { brand: 'Apple', model: 'iPhone 16 Pro', storage: '512GB', color: 'Desert Titanium' },
  MYNR3: { brand: 'Apple', model: 'iPhone 16 Pro', storage: '1TB', color: 'Black Titanium' },
  MYNT3: { brand: 'Apple', model: 'iPhone 16 Pro', storage: '1TB', color: 'White Titanium' },
  MYNU3: { brand: 'Apple', model: 'iPhone 16 Pro', storage: '1TB', color: 'Natural Titanium' },
  MYNV3: { brand: 'Apple', model: 'iPhone 16 Pro', storage: '1TB', color: 'Desert Titanium' },

  // === iPhone 16 Pro Max ===
  MYWV3: { brand: 'Apple', model: 'iPhone 16 Pro Max', storage: '256GB', color: 'Black Titanium' },
  MYWW3: { brand: 'Apple', model: 'iPhone 16 Pro Max', storage: '256GB', color: 'White Titanium' },
  MYWX3: { brand: 'Apple', model: 'iPhone 16 Pro Max', storage: '256GB', color: 'Natural Titanium' },
  MYWY3: { brand: 'Apple', model: 'iPhone 16 Pro Max', storage: '256GB', color: 'Desert Titanium' },
  MYX03: { brand: 'Apple', model: 'iPhone 16 Pro Max', storage: '512GB', color: 'Black Titanium' },
  MYX13: { brand: 'Apple', model: 'iPhone 16 Pro Max', storage: '512GB', color: 'White Titanium' },
  MYX23: { brand: 'Apple', model: 'iPhone 16 Pro Max', storage: '512GB', color: 'Natural Titanium' },
  MYX33: { brand: 'Apple', model: 'iPhone 16 Pro Max', storage: '512GB', color: 'Desert Titanium' },
  MYX43: { brand: 'Apple', model: 'iPhone 16 Pro Max', storage: '1TB', color: 'Black Titanium' },
  MYX53: { brand: 'Apple', model: 'iPhone 16 Pro Max', storage: '1TB', color: 'White Titanium' },
  MYX63: { brand: 'Apple', model: 'iPhone 16 Pro Max', storage: '1TB', color: 'Natural Titanium' },
  MYX73: { brand: 'Apple', model: 'iPhone 16 Pro Max', storage: '1TB', color: 'Desert Titanium' },

  // === iPhone 16 & 16 Plus & 16e ===
  MYE73: { brand: 'Apple', model: 'iPhone 16', storage: '128GB', color: 'Black' },
  MYE93: { brand: 'Apple', model: 'iPhone 16', storage: '128GB', color: 'White' },
  MYEA3: { brand: 'Apple', model: 'iPhone 16', storage: '128GB', color: 'Pink' },
  MYEC3: { brand: 'Apple', model: 'iPhone 16', storage: '128GB', color: 'Ultramarine' },
  MYED3: { brand: 'Apple', model: 'iPhone 16', storage: '128GB', color: 'Teal' },
  MYEE3: { brand: 'Apple', model: 'iPhone 16', storage: '256GB', color: 'Black' },
  MYEF3: { brand: 'Apple', model: 'iPhone 16', storage: '256GB', color: 'White' },
  MYEG3: { brand: 'Apple', model: 'iPhone 16', storage: '256GB', color: 'Pink' },
  MYEH3: { brand: 'Apple', model: 'iPhone 16', storage: '256GB', color: 'Ultramarine' },
  MYEJ3: { brand: 'Apple', model: 'iPhone 16', storage: '256GB', color: 'Teal' },
  MXVU3: { brand: 'Apple', model: 'iPhone 16 Plus', storage: '128GB', color: 'Black' },
  MXVV3: { brand: 'Apple', model: 'iPhone 16 Plus', storage: '128GB', color: 'White' },
  MXWN3: { brand: 'Apple', model: 'iPhone 16 Plus', storage: '256GB', color: 'Black' },
  MD1Q4: { brand: 'Apple', model: 'iPhone 16e', storage: '128GB', color: 'Black' },
  MD1R4: { brand: 'Apple', model: 'iPhone 16e', storage: '128GB', color: 'White' },
  MD1T4: { brand: 'Apple', model: 'iPhone 16e', storage: '256GB', color: 'Black' },

  // === iPhone 15 Pro & 15 Pro Max ===
  MTV03: { brand: 'Apple', model: 'iPhone 15 Pro', storage: '128GB', color: 'Black Titanium' },
  MTV13: { brand: 'Apple', model: 'iPhone 15 Pro', storage: '128GB', color: 'White Titanium' },
  MTV43: { brand: 'Apple', model: 'iPhone 15 Pro', storage: '128GB', color: 'Blue Titanium' },
  MTV53: { brand: 'Apple', model: 'iPhone 15 Pro', storage: '128GB', color: 'Natural Titanium' },
  MTUX3: { brand: 'Apple', model: 'iPhone 15 Pro', storage: '256GB', color: 'Natural Titanium' },
  MTUV3: { brand: 'Apple', model: 'iPhone 15 Pro', storage: '256GB', color: 'Black Titanium' },
  MTUW3: { brand: 'Apple', model: 'iPhone 15 Pro', storage: '256GB', color: 'White Titanium' },
  MTV63: { brand: 'Apple', model: 'iPhone 15 Pro', storage: '256GB', color: 'Blue Titanium' },
  MTV73: { brand: 'Apple', model: 'iPhone 15 Pro', storage: '512GB', color: 'Black Titanium' },
  MTV83: { brand: 'Apple', model: 'iPhone 15 Pro', storage: '512GB', color: 'White Titanium' },
  MTV93: { brand: 'Apple', model: 'iPhone 15 Pro', storage: '512GB', color: 'Natural Titanium' },
  MTVA3: { brand: 'Apple', model: 'iPhone 15 Pro', storage: '512GB', color: 'Blue Titanium' },
  MU773: { brand: 'Apple', model: 'iPhone 15 Pro Max', storage: '256GB', color: 'Black Titanium' },
  MU783: { brand: 'Apple', model: 'iPhone 15 Pro Max', storage: '256GB', color: 'White Titanium' },
  MU793: { brand: 'Apple', model: 'iPhone 15 Pro Max', storage: '256GB', color: 'Natural Titanium' },
  MU7A3: { brand: 'Apple', model: 'iPhone 15 Pro Max', storage: '256GB', color: 'Blue Titanium' },
  MU7C3: { brand: 'Apple', model: 'iPhone 15 Pro Max', storage: '512GB', color: 'Black Titanium' },
  MU7E3: { brand: 'Apple', model: 'iPhone 15 Pro Max', storage: '512GB', color: 'Natural Titanium' },
  MU7G3: { brand: 'Apple', model: 'iPhone 15 Pro Max', storage: '1TB', color: 'Black Titanium' },
  MU7J3: { brand: 'Apple', model: 'iPhone 15 Pro Max', storage: '1TB', color: 'Natural Titanium' },

  // === iPhone 15 & 15 Plus ===
  MTP03: { brand: 'Apple', model: 'iPhone 15', storage: '128GB', color: 'Black' },
  MTP13: { brand: 'Apple', model: 'iPhone 15', storage: '128GB', color: 'Pink' },
  MTP23: { brand: 'Apple', model: 'iPhone 15', storage: '128GB', color: 'Yellow' },
  MTP43: { brand: 'Apple', model: 'iPhone 15', storage: '128GB', color: 'Blue' },
  MTP53: { brand: 'Apple', model: 'iPhone 15', storage: '128GB', color: 'Green' },
  MTP63: { brand: 'Apple', model: 'iPhone 15', storage: '256GB', color: 'Black' },
  MTP73: { brand: 'Apple', model: 'iPhone 15', storage: '256GB', color: 'Pink' },
  MTP93: { brand: 'Apple', model: 'iPhone 15', storage: '256GB', color: 'Blue' },
  MU083: { brand: 'Apple', model: 'iPhone 15 Plus', storage: '128GB', color: 'Black' },
  MU0D3: { brand: 'Apple', model: 'iPhone 15 Plus', storage: '128GB', color: 'Blue' },

  // === iPhone 14, 14 Plus, 14 Pro, 14 Pro Max ===
  MPUF3: { brand: 'Apple', model: 'iPhone 14', storage: '128GB', color: 'Midnight' },
  MPUR3: { brand: 'Apple', model: 'iPhone 14', storage: '128GB', color: 'Starlight' },
  MPVA3: { brand: 'Apple', model: 'iPhone 14', storage: '128GB', color: 'Red' },
  MPVN3: { brand: 'Apple', model: 'iPhone 14', storage: '128GB', color: 'Blue' },
  MPUJ3: { brand: 'Apple', model: 'iPhone 14', storage: '128GB', color: 'Purple' },
  MR3X3: { brand: 'Apple', model: 'iPhone 14', storage: '128GB', color: 'Yellow' },
  MPVX3: { brand: 'Apple', model: 'iPhone 14', storage: '256GB', color: 'Midnight' },
  MPW43: { brand: 'Apple', model: 'iPhone 14', storage: '256GB', color: 'Starlight' },
  MPWH3: { brand: 'Apple', model: 'iPhone 14', storage: '256GB', color: 'Blue' },
  MPWA3: { brand: 'Apple', model: 'iPhone 14', storage: '256GB', color: 'Purple' },
  MQ4X3: { brand: 'Apple', model: 'iPhone 14 Plus', storage: '128GB', color: 'Midnight' },
  MQ4Y3: { brand: 'Apple', model: 'iPhone 14 Plus', storage: '128GB', color: 'Starlight' },
  MQ523: { brand: 'Apple', model: 'iPhone 14 Plus', storage: '128GB', color: 'Blue' },
  MQ503: { brand: 'Apple', model: 'iPhone 14 Plus', storage: '128GB', color: 'Purple' },
  MQ533: { brand: 'Apple', model: 'iPhone 14 Plus', storage: '256GB', color: 'Midnight' },
  MQ553: { brand: 'Apple', model: 'iPhone 14 Plus', storage: '256GB', color: 'Starlight' },
  MPXT3: { brand: 'Apple', model: 'iPhone 14 Pro', storage: '128GB', color: 'Space Black' },
  MPXU3: { brand: 'Apple', model: 'iPhone 14 Pro', storage: '128GB', color: 'Silver' },
  MPXV3: { brand: 'Apple', model: 'iPhone 14 Pro', storage: '128GB', color: 'Gold' },
  MPXW3: { brand: 'Apple', model: 'iPhone 14 Pro', storage: '128GB', color: 'Deep Purple' },
  MQ0T3: { brand: 'Apple', model: 'iPhone 14 Pro', storage: '256GB', color: 'Space Black' },
  MQ0X3: { brand: 'Apple', model: 'iPhone 14 Pro', storage: '256GB', color: 'Silver' },
  MQ183: { brand: 'Apple', model: 'iPhone 14 Pro', storage: '256GB', color: 'Gold' },
  MQ0G3: { brand: 'Apple', model: 'iPhone 14 Pro', storage: '256GB', color: 'Deep Purple' },
  MQ1M3: { brand: 'Apple', model: 'iPhone 14 Pro', storage: '512GB', color: 'Space Black' },
  MQ233: { brand: 'Apple', model: 'iPhone 14 Pro', storage: '512GB', color: 'Deep Purple' },
  MQ9P3: { brand: 'Apple', model: 'iPhone 14 Pro Max', storage: '128GB', color: 'Space Black' },
  MQ9Q3: { brand: 'Apple', model: 'iPhone 14 Pro Max', storage: '128GB', color: 'Silver' },
  MQ9R3: { brand: 'Apple', model: 'iPhone 14 Pro Max', storage: '128GB', color: 'Gold' },
  MQ9S3: { brand: 'Apple', model: 'iPhone 14 Pro Max', storage: '128GB', color: 'Deep Purple' },
  MQ9T3: { brand: 'Apple', model: 'iPhone 14 Pro Max', storage: '256GB', color: 'Space Black' },
  MQ9U3: { brand: 'Apple', model: 'iPhone 14 Pro Max', storage: '256GB', color: 'Silver' },
  MQ9V3: { brand: 'Apple', model: 'iPhone 14 Pro Max', storage: '256GB', color: 'Gold' },
  MQ9X3: { brand: 'Apple', model: 'iPhone 14 Pro Max', storage: '256GB', color: 'Deep Purple' },
  MQAF3: { brand: 'Apple', model: 'iPhone 14 Pro Max', storage: '512GB', color: 'Space Black' },
  MQAM3: { brand: 'Apple', model: 'iPhone 14 Pro Max', storage: '512GB', color: 'Deep Purple' },

  // === iPhone 13, 13 mini, 13 Pro, 13 Pro Max ===
  MLPF3: { brand: 'Apple', model: 'iPhone 13', storage: '128GB', color: 'Midnight' },
  MLPG3: { brand: 'Apple', model: 'iPhone 13', storage: '128GB', color: 'Starlight' },
  MLPH3: { brand: 'Apple', model: 'iPhone 13', storage: '128GB', color: 'Pink' },
  MLPJ3: { brand: 'Apple', model: 'iPhone 13', storage: '128GB', color: 'Red' },
  MLPK3: { brand: 'Apple', model: 'iPhone 13', storage: '128GB', color: 'Blue' },
  MNGK3: { brand: 'Apple', model: 'iPhone 13', storage: '128GB', color: 'Green' },
  MLQ63: { brand: 'Apple', model: 'iPhone 13', storage: '256GB', color: 'Midnight' },
  MLQ73: { brand: 'Apple', model: 'iPhone 13', storage: '256GB', color: 'Starlight' },
  MLQ83: { brand: 'Apple', model: 'iPhone 13', storage: '256GB', color: 'Pink' },
  MLQ93: { brand: 'Apple', model: 'iPhone 13', storage: '256GB', color: 'Red' },
  MLQA3: { brand: 'Apple', model: 'iPhone 13', storage: '256GB', color: 'Blue' },
  MNGQ3: { brand: 'Apple', model: 'iPhone 13', storage: '256GB', color: 'Green' },
  MLK03: { brand: 'Apple', model: 'iPhone 13 mini', storage: '128GB', color: 'Midnight' },
  MLK13: { brand: 'Apple', model: 'iPhone 13 mini', storage: '128GB', color: 'Starlight' },
  MLK23: { brand: 'Apple', model: 'iPhone 13 mini', storage: '128GB', color: 'Pink' },
  MLK43: { brand: 'Apple', model: 'iPhone 13 mini', storage: '128GB', color: 'Blue' },
  MLV93: { brand: 'Apple', model: 'iPhone 13 Pro', storage: '128GB', color: 'Graphite' },
  MLVA3: { brand: 'Apple', model: 'iPhone 13 Pro', storage: '128GB', color: 'Gold' },
  MLVC3: { brand: 'Apple', model: 'iPhone 13 Pro', storage: '128GB', color: 'Silver' },
  MLVD3: { brand: 'Apple', model: 'iPhone 13 Pro', storage: '128GB', color: 'Sierra Blue' },
  MNDT3: { brand: 'Apple', model: 'iPhone 13 Pro', storage: '128GB', color: 'Alpine Green' },
  MLVE3: { brand: 'Apple', model: 'iPhone 13 Pro', storage: '256GB', color: 'Graphite' },
  MLVF3: { brand: 'Apple', model: 'iPhone 13 Pro', storage: '256GB', color: 'Gold' },
  MLVG3: { brand: 'Apple', model: 'iPhone 13 Pro', storage: '256GB', color: 'Silver' },
  MLVH3: { brand: 'Apple', model: 'iPhone 13 Pro', storage: '256GB', color: 'Sierra Blue' },
  MNDX3: { brand: 'Apple', model: 'iPhone 13 Pro', storage: '256GB', color: 'Alpine Green' },
  MLL63: { brand: 'Apple', model: 'iPhone 13 Pro Max', storage: '128GB', color: 'Graphite' },
  MLL73: { brand: 'Apple', model: 'iPhone 13 Pro Max', storage: '128GB', color: 'Gold' },
  MLL83: { brand: 'Apple', model: 'iPhone 13 Pro Max', storage: '128GB', color: 'Silver' },
  MLL93: { brand: 'Apple', model: 'iPhone 13 Pro Max', storage: '128GB', color: 'Sierra Blue' },
  MLLA3: { brand: 'Apple', model: 'iPhone 13 Pro Max', storage: '256GB', color: 'Graphite' },
  MLLC3: { brand: 'Apple', model: 'iPhone 13 Pro Max', storage: '256GB', color: 'Gold' },
  MLLD3: { brand: 'Apple', model: 'iPhone 13 Pro Max', storage: '256GB', color: 'Silver' },
  MLLE3: { brand: 'Apple', model: 'iPhone 13 Pro Max', storage: '256GB', color: 'Sierra Blue' },

  // === iPhone 12, 12 mini, 12 Pro, 12 Pro Max ===
  MGJ53: { brand: 'Apple', model: 'iPhone 12', storage: '64GB', color: 'Black' },
  MGJ63: { brand: 'Apple', model: 'iPhone 12', storage: '64GB', color: 'White' },
  MGJ73: { brand: 'Apple', model: 'iPhone 12', storage: '64GB', color: 'Red' },
  MGJ83: { brand: 'Apple', model: 'iPhone 12', storage: '64GB', color: 'Blue' },
  MGJ93: { brand: 'Apple', model: 'iPhone 12', storage: '64GB', color: 'Green' },
  MJNM3: { brand: 'Apple', model: 'iPhone 12', storage: '64GB', color: 'Purple' },
  MGJA3: { brand: 'Apple', model: 'iPhone 12', storage: '128GB', color: 'Black' },
  MGJC3: { brand: 'Apple', model: 'iPhone 12', storage: '128GB', color: 'White' },
  MGJD3: { brand: 'Apple', model: 'iPhone 12', storage: '128GB', color: 'Red' },
  MGJE3: { brand: 'Apple', model: 'iPhone 12', storage: '128GB', color: 'Blue' },
  MGJF3: { brand: 'Apple', model: 'iPhone 12', storage: '128GB', color: 'Green' },
  MJNP3: { brand: 'Apple', model: 'iPhone 12', storage: '128GB', color: 'Purple' },
  MGJG3: { brand: 'Apple', model: 'iPhone 12', storage: '256GB', color: 'Black' },
  MGJH3: { brand: 'Apple', model: 'iPhone 12', storage: '256GB', color: 'White' },
  MGJK3: { brand: 'Apple', model: 'iPhone 12', storage: '256GB', color: 'Blue' },
  MGDX3: { brand: 'Apple', model: 'iPhone 12 mini', storage: '64GB', color: 'Black' },
  MGDY3: { brand: 'Apple', model: 'iPhone 12 mini', storage: '64GB', color: 'White' },
  MGE33: { brand: 'Apple', model: 'iPhone 12 mini', storage: '128GB', color: 'Black' },
  MGE43: { brand: 'Apple', model: 'iPhone 12 mini', storage: '128GB', color: 'White' },
  MGMK3: { brand: 'Apple', model: 'iPhone 12 Pro', storage: '128GB', color: 'Graphite' },
  MGML3: { brand: 'Apple', model: 'iPhone 12 Pro', storage: '128GB', color: 'Silver' },
  MGMM3: { brand: 'Apple', model: 'iPhone 12 Pro', storage: '128GB', color: 'Gold' },
  MGMN3: { brand: 'Apple', model: 'iPhone 12 Pro', storage: '128GB', color: 'Blue' },
  MGMP3: { brand: 'Apple', model: 'iPhone 12 Pro', storage: '256GB', color: 'Graphite' },
  MGMQ3: { brand: 'Apple', model: 'iPhone 12 Pro', storage: '256GB', color: 'Silver' },
  MGMR3: { brand: 'Apple', model: 'iPhone 12 Pro', storage: '256GB', color: 'Gold' },
  MGMT3: { brand: 'Apple', model: 'iPhone 12 Pro', storage: '256GB', color: 'Blue' },
  MGD73: { brand: 'Apple', model: 'iPhone 12 Pro Max', storage: '128GB', color: 'Graphite' },
  MGD83: { brand: 'Apple', model: 'iPhone 12 Pro Max', storage: '128GB', color: 'Silver' },
  MGD93: { brand: 'Apple', model: 'iPhone 12 Pro Max', storage: '128GB', color: 'Gold' },
  MGDA3: { brand: 'Apple', model: 'iPhone 12 Pro Max', storage: '128GB', color: 'Blue' },
  MGDC3: { brand: 'Apple', model: 'iPhone 12 Pro Max', storage: '256GB', color: 'Graphite' },
  MGDD3: { brand: 'Apple', model: 'iPhone 12 Pro Max', storage: '256GB', color: 'Silver' },
  MGDE3: { brand: 'Apple', model: 'iPhone 12 Pro Max', storage: '256GB', color: 'Gold' },
  MGDF3: { brand: 'Apple', model: 'iPhone 12 Pro Max', storage: '256GB', color: 'Blue' },

  // === iPhone 11 (Slim Box 2020+ MHD*3 & Original Box MWL*2/MWM*2), 11 Pro, 11 Pro Max, SE ===
  MHDA3: { brand: 'Apple', model: 'iPhone 11', storage: '64GB', color: 'Black' },
  MHDC3: { brand: 'Apple', model: 'iPhone 11', storage: '64GB', color: 'White' },
  MHDD3: { brand: 'Apple', model: 'iPhone 11', storage: '64GB', color: 'Red' },
  MHDE3: { brand: 'Apple', model: 'iPhone 11', storage: '64GB', color: 'Yellow' },
  MHDF3: { brand: 'Apple', model: 'iPhone 11', storage: '64GB', color: 'Purple' },
  MHDG3: { brand: 'Apple', model: 'iPhone 11', storage: '64GB', color: 'Green' },
  MHDH3: { brand: 'Apple', model: 'iPhone 11', storage: '128GB', color: 'Black' },
  MHDJ3: { brand: 'Apple', model: 'iPhone 11', storage: '128GB', color: 'White' },
  MHDK3: { brand: 'Apple', model: 'iPhone 11', storage: '128GB', color: 'Red' },
  MHDL3: { brand: 'Apple', model: 'iPhone 11', storage: '128GB', color: 'Yellow' },
  MHDM3: { brand: 'Apple', model: 'iPhone 11', storage: '128GB', color: 'Purple' },
  MHDN3: { brand: 'Apple', model: 'iPhone 11', storage: '128GB', color: 'Green' },
  MHDP3: { brand: 'Apple', model: 'iPhone 11', storage: '256GB', color: 'Black' },
  MHDQ3: { brand: 'Apple', model: 'iPhone 11', storage: '256GB', color: 'White' },
  MHDR3: { brand: 'Apple', model: 'iPhone 11', storage: '256GB', color: 'Red' },
  MHDT3: { brand: 'Apple', model: 'iPhone 11', storage: '256GB', color: 'Yellow' },
  MHDU3: { brand: 'Apple', model: 'iPhone 11', storage: '256GB', color: 'Purple' },
  MHDV3: { brand: 'Apple', model: 'iPhone 11', storage: '256GB', color: 'Green' },
  MWLT2: { brand: 'Apple', model: 'iPhone 11', storage: '64GB', color: 'Black' },
  MWLU2: { brand: 'Apple', model: 'iPhone 11', storage: '64GB', color: 'White' },
  MWLV2: { brand: 'Apple', model: 'iPhone 11', storage: '64GB', color: 'Red' },
  MWLW2: { brand: 'Apple', model: 'iPhone 11', storage: '64GB', color: 'Yellow' },
  MWLX2: { brand: 'Apple', model: 'iPhone 11', storage: '64GB', color: 'Purple' },
  MWLY2: { brand: 'Apple', model: 'iPhone 11', storage: '64GB', color: 'Green' },
  MWM02: { brand: 'Apple', model: 'iPhone 11', storage: '128GB', color: 'Black' },
  MWM22: { brand: 'Apple', model: 'iPhone 11', storage: '128GB', color: 'White' },
  MWM32: { brand: 'Apple', model: 'iPhone 11', storage: '128GB', color: 'Red' },
  MWM42: { brand: 'Apple', model: 'iPhone 11', storage: '128GB', color: 'Yellow' },
  MWM52: { brand: 'Apple', model: 'iPhone 11', storage: '128GB', color: 'Purple' },
  MWM62: { brand: 'Apple', model: 'iPhone 11', storage: '128GB', color: 'Green' },
  MWC22: { brand: 'Apple', model: 'iPhone 11 Pro', storage: '64GB', color: 'Space Gray' },
  MWC32: { brand: 'Apple', model: 'iPhone 11 Pro', storage: '64GB', color: 'Silver' },
  MWC52: { brand: 'Apple', model: 'iPhone 11 Pro', storage: '64GB', color: 'Gold' },
  MWC62: { brand: 'Apple', model: 'iPhone 11 Pro', storage: '64GB', color: 'Green' },
  MWC72: { brand: 'Apple', model: 'iPhone 11 Pro', storage: '256GB', color: 'Space Gray' },
  MWC82: { brand: 'Apple', model: 'iPhone 11 Pro', storage: '256GB', color: 'Silver' },
  MWC92: { brand: 'Apple', model: 'iPhone 11 Pro', storage: '256GB', color: 'Gold' },
  MWCC2: { brand: 'Apple', model: 'iPhone 11 Pro', storage: '256GB', color: 'Green' },
  MWH42: { brand: 'Apple', model: 'iPhone 11 Pro Max', storage: '64GB', color: 'Space Gray' },
  MWH52: { brand: 'Apple', model: 'iPhone 11 Pro Max', storage: '64GB', color: 'Silver' },
  MWH62: { brand: 'Apple', model: 'iPhone 11 Pro Max', storage: '64GB', color: 'Gold' },
  MWH72: { brand: 'Apple', model: 'iPhone 11 Pro Max', storage: '64GB', color: 'Green' },
  MWHJ2: { brand: 'Apple', model: 'iPhone 11 Pro Max', storage: '256GB', color: 'Space Gray' },
  MWHM2: { brand: 'Apple', model: 'iPhone 11 Pro Max', storage: '256GB', color: 'Green' },
  MHGP3: { brand: 'Apple', model: 'iPhone SE 2020', storage: '64GB', color: 'Black' },
  MHGQ3: { brand: 'Apple', model: 'iPhone SE 2020', storage: '64GB', color: 'White' },
  MHGR3: { brand: 'Apple', model: 'iPhone SE 2020', storage: '64GB', color: 'Red' },
  MHGT3: { brand: 'Apple', model: 'iPhone SE 2020', storage: '128GB', color: 'Black' },
  MHGU3: { brand: 'Apple', model: 'iPhone SE 2020', storage: '128GB', color: 'White' },
  MHGV3: { brand: 'Apple', model: 'iPhone SE 2020', storage: '128GB', color: 'Red' },
  MMX53: { brand: 'Apple', model: 'iPhone SE 2022', storage: '64GB', color: 'Midnight' },
  MMX63: { brand: 'Apple', model: 'iPhone SE 2022', storage: '64GB', color: 'Starlight' },
  MMX73: { brand: 'Apple', model: 'iPhone SE 2022', storage: '64GB', color: 'Red' },
  MMX83: { brand: 'Apple', model: 'iPhone SE 2022', storage: '128GB', color: 'Midnight' },
  MMX93: { brand: 'Apple', model: 'iPhone SE 2022', storage: '128GB', color: 'Starlight' },
  MMXA3: { brand: 'Apple', model: 'iPhone SE 2022', storage: '128GB', color: 'Red' },

  // === AirPods, Watch, iPad, Adapters ===
  MTJV3: { brand: 'Apple', model: 'AirPods Pro 2 USB-C' },
  MXP63: { brand: 'Apple', model: 'AirPods 4' },
  MXP93: { brand: 'Apple', model: 'AirPods 4 ANC' },
  MWW43: { brand: 'Apple', model: 'AirPods Max USB-C', color: 'Midnight' },
  MWW53: { brand: 'Apple', model: 'AirPods Max USB-C', color: 'Starlight' },
  MX4P3: { brand: 'Apple', model: 'Apple Watch Ultra 2', color: 'Black Titanium' },
  MREG3: { brand: 'Apple', model: 'Apple Watch Ultra 2', color: 'Natural Titanium' },
  MUW33: { brand: 'Apple', model: 'iPad Air 11 (M2)', storage: '128GB', color: 'Space Gray' },
  MVX23: { brand: 'Apple', model: 'iPad Pro 11 (M4)', storage: '256GB', color: 'Space Black' },
  MHJE3: { brand: 'Apple', model: 'Адаптер питания Apple 20W USB-C' },
  MU7V2: { brand: 'Apple', model: 'Адаптер питания Apple 20W USB-C' },
};

/**
 * Встроенный справочник заводских UPC-A (12 цифр без ведущего нуля) коробок Apple.
 */
const BUILTIN_APPLE_UPC_DICTIONARY: Readonly<Record<string, BuiltinMpnDefinition>> = {
  '194252097380': { brand: 'Apple', model: 'iPhone 11', storage: '64GB', color: 'Black' },
  '194252097922': { brand: 'Apple', model: 'iPhone 11', storage: '64GB', color: 'White' },
  '194252098462': { brand: 'Apple', model: 'iPhone 11', storage: '64GB', color: 'Red' },
  '194252098981': { brand: 'Apple', model: 'iPhone 11', storage: '128GB', color: 'Black' },
  '194252099469': { brand: 'Apple', model: 'iPhone 11', storage: '128GB', color: 'White' },
  '194252100004': { brand: 'Apple', model: 'iPhone 11', storage: '128GB', color: 'Red' },
  '194252100523': { brand: 'Apple', model: 'iPhone 11', storage: '128GB', color: 'Green' },
  '194252101049': { brand: 'Apple', model: 'iPhone 11', storage: '128GB', color: 'Yellow' },
  '194252101568': { brand: 'Apple', model: 'iPhone 11', storage: '128GB', color: 'Purple' },
  '195949052484': { brand: 'Apple', model: 'AirPods Pro 2 USB-C' },
  '195949689413': { brand: 'Apple', model: 'AirPods 4' },
  '195949689567': { brand: 'Apple', model: 'AirPods 4 ANC' },
  '194252157039': { brand: 'Apple', model: 'Адаптер питания Apple 20W USB-C' },
};

/**
 * Словарь префиксов артикулов Samsung (SM-XXXX -> модель).
 */
const SAMSUNG_MODEL_PREFIX_MAP: Readonly<Record<string, string>> = {
  'SM-S948': 'Galaxy S26 Ultra',
  'SM-S946': 'Galaxy S26+',
  'SM-S941': 'Galaxy S26',
  'SM-S741': 'Galaxy S26 FE',
  'SM-S938': 'Galaxy S25 Ultra',
  'SM-S937': 'Galaxy S25 Edge',
  'SM-S936': 'Galaxy S25+',
  'SM-S931': 'Galaxy S25',
  'SM-S731': 'Galaxy S25 FE',
  'SM-S928': 'Galaxy S24 Ultra',
  'SM-S926': 'Galaxy S24+',
  'SM-S921': 'Galaxy S24',
  'SM-S721': 'Galaxy S24 FE',
  'SM-S918': 'Galaxy S23 Ultra',
  'SM-S916': 'Galaxy S23+',
  'SM-S911': 'Galaxy S23',
  'SM-S711': 'Galaxy S23 FE',
  'SM-S908': 'Galaxy S22 Ultra',
  'SM-S906': 'Galaxy S22+',
  'SM-S901': 'Galaxy S22',
  'SM-G998': 'Galaxy S21 Ultra',
  'SM-G996': 'Galaxy S21+',
  'SM-G991': 'Galaxy S21',
  'SM-G990': 'Galaxy S21 FE',
  'SM-F966': 'Galaxy Z Fold 7',
  'SM-F956': 'Galaxy Z Fold 6',
  'SM-F946': 'Galaxy Z Fold 5',
  'SM-F936': 'Galaxy Z Fold 4',
  'SM-F766': 'Galaxy Z Flip 7',
  'SM-F741': 'Galaxy Z Flip 6',
  'SM-F731': 'Galaxy Z Flip 5',
  'SM-F721': 'Galaxy Z Flip 4',
  'SM-A566': 'Galaxy A56',
  'SM-A556': 'Galaxy A55',
  'SM-A546': 'Galaxy A54',
  'SM-A366': 'Galaxy A36',
  'SM-A356': 'Galaxy A35',
  'SM-A346': 'Galaxy A34',
  'SM-A266': 'Galaxy A26',
  'SM-A256': 'Galaxy A25',
  'SM-A166': 'Galaxy A16',
  'SM-A165': 'Galaxy A16',
  'SM-A156': 'Galaxy A15',
  'SM-A155': 'Galaxy A15',
  'SM-R640': 'Galaxy Buds4 Pro',
  'SM-R540': 'Galaxy Buds4',
  'SM-R630': 'Galaxy Buds3 Pro',
  'SM-R530': 'Galaxy Buds3',
  'SM-L705': 'Galaxy Watch Ultra',
  'SM-L310': 'Galaxy Watch 7',
};

const SAMSUNG_COLOR_CODE_MAP: Readonly<Record<string, string>> = {
  ZK: 'Black',
  ZT: 'Titanium Gray',
  ZV: 'Titanium Violet',
  ZY: 'Titanium Yellow',
  ZS: 'Titanium Silverblue',
  ZB: 'Blue',
  ZW: 'White',
  ZG: 'Green',
  ZP: 'Pink',
  ZA: 'Silver',
  ZD: 'Pink Gold',
};

const SAMSUNG_STORAGE_LETTER_MAP: Readonly<Record<string, string>> = {
  B: '128GB',
  C: '256GB',
  D: '256GB',
  E: '512GB',
  F: '512GB',
  G: '1TB',
  H: '1TB',
};

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v && typeof v === 'object' && !Array.isArray(v));
}

export function normalizeBoxCodeKey(raw: string): string {
  const classified = classifyScannedCode(raw);
  if (classified.type === 'ean' || classified.type === 'mpn') {
    return classified.value;
  }
  return String(raw ?? '').trim().replace(/\s+/g, '').toUpperCase();
}

export function extractSimTypeFromText(rawText: string | null | undefined): DeviceSimType | '' {
  const text = String(rawText ?? '').trim();
  if (!text) return '';
  if (/(?<![a-zа-яё0-9])(?:dual\s*sim|2\s*sim|2\s*nano[\s-]*sim|два\s*сим|две\s*sim)(?![a-zа-яё0-9])/iu.test(text)) {
    return 'Dual SIM';
  }
  if (/(?:^|[\s(/\-_])(?:ch|za)\/a(?=$|[\s)/\-_])/iu.test(text)) {
    return 'Dual SIM';
  }
  if (/(?<![a-zа-яё0-9])(?:nano\s*sim\s*\+\s*esim|1\s*sim\s*\+\s*esim|sim\s*\+\s*esim|физ\.?\s*sim\s*\+\s*esim)(?![a-zа-яё0-9])/iu.test(text)) {
    return 'SIM + eSIM';
  }
  if (/(?<![a-zа-яё0-9])(?:only\s*esim|esim\s*only|только\s*esim)(?![a-zа-яё0-9])/iu.test(text)) {
    return 'eSIM';
  }
  if (/(?:^|[\s(/\-_])ll\/a(?=$|[\s)/\-_])/iu.test(text)) {
    return 'eSIM';
  }
  if (/\besim\b/iu.test(text) && !/\bsim\s*\+/iu.test(text)) {
    return 'eSIM';
  }
  return '';
}

export function isCellularSimDeviceModel(modelName: string, brand?: string | null): boolean {
  const full = `${brand ?? ''} ${modelName ?? ''}`.toLowerCase();
  if (!full.trim() || isAccessoryOrSparePartName(full)) return false;
  if (/(?<![a-zа-яё0-9])(?:airpods|earpods|buds|macbook|imac|mac\s*mini|mac\s*studio|dyson|airwrap|supersonic|airstrait|playstation|ps5|ps4|xbox|nintendo|steam\s*deck|homepod|адаптер|кабель)(?![a-zа-яё0-9])/iu.test(full)) {
    return false;
  }
  if (/\bwatch\b|(?<![a-zа-яё0-9])часы(?![a-zа-яё0-9])/iu.test(full)) {
    return /\b(?:ultra|cellular|lte)\b/iu.test(full);
  }
  if (/\bipad\b|(?<![a-zа-яё0-9])планшет(?![a-zа-яё0-9])|\btab\b/iu.test(full)) {
    return /\b(?:cellular|lte|5g|sim)\b/iu.test(full);
  }
  return /(?<![a-zа-яё0-9])(?:iphone|смартфон|телефон|galaxy\s*[sazmf]|z\s*fold|z\s*flip|pixel|xiaomi|redmi|poco|realme|oneplus|honor|huawei|nothing|cmf|oppo|vivo|tecno|infinix|motorola|zenfone|xperia)(?![a-zа-яё0-9])/iu.test(
    full,
  );
}

export function inferSimTypeFromMpnOrModel(params: {
  mpnOrCode?: string | null;
  modelName: string;
  brand?: string | null;
}): DeviceSimType | '' {
  const { mpnOrCode, modelName, brand } = params;
  const explicitFromName = extractSimTypeFromText(modelName);
  if (explicitFromName) return explicitFromName;

  const cleanCode = String(mpnOrCode ?? '')
    .trim()
    .toUpperCase()
    .replace(/^1P(?=[A-Z0-9]{5})/i, '');

  const cellular = isCellularSimDeviceModel(modelName, brand);

  if (cleanCode) {
    // Региональные суффиксы Apple Part Number (MYNK3LL/A, MYNK3CH/A, MYNK3ZA/A, MYNK3ZP/A)
    if (/(?:LL\/A|[A-Z0-9]{5}LL)$/i.test(cleanCode)) {
      if (cellular || /\b(?:iphone|ipad)\b/iu.test(modelName)) return 'eSIM';
    }
    if (/(?:(?:CH|ZA)\/A|[A-Z0-9]{5}(?:CH|ZA))$/i.test(cleanCode)) {
      if (cellular || /\biphone\b/iu.test(modelName)) return 'Dual SIM';
    }
    if (/^[A-Z0-9]{5}[A-Z]{1,2}\/A$/i.test(cleanCode) && cellular) {
      return 'SIM + eSIM';
    }
    // Samsung MPN (SM-S928B/DS, SM-A556E/DS)
    if (cleanCode.startsWith('SM-') && cellular) {
      if (/\/DS$|DS$/i.test(cleanCode) || /^SM-A/i.test(cleanCode)) {
        return 'Dual SIM';
      }
      return 'SIM + eSIM';
    }
  }

  if (!cellular) return '';

  const lower = `${brand ?? ''} ${modelName}`.toLowerCase();
  if (/\b(?:iphone|pixel|galaxy\s*s2[0-9]|galaxy\s*z\s*(?:fold|flip))\b/iu.test(lower)) {
    return 'SIM + eSIM';
  }
  return 'Dual SIM';
}

export function normalizeLearnedEanMap(raw: unknown): LearnedEanMap {
  if (!isPlainObject(raw)) return {};
  const out: LearnedEanMap = {};
  for (const [key, val] of Object.entries(raw)) {
    if (!isPlainObject(val)) continue;
    const normKey = normalizeBoxCodeKey(String(val.code ?? key));
    const modelName = String(val.modelName ?? val.model ?? '').trim();
    if (!normKey || !modelName) continue;
    const rawSim = val.simType != null ? String(val.simType).trim() : '';
    out[normKey] = {
      code: normKey,
      codeType: val.codeType === 'mpn' ? 'mpn' : 'ean',
      modelId: val.modelId != null ? String(val.modelId).trim() : '',
      modelName,
      categoryId: val.categoryId != null ? String(val.categoryId).trim() : '',
      brand: String(val.brand ?? inferBrandFromModelName(modelName)).trim(),
      storage: String(val.storage ?? '').trim(),
      color: String(val.color ?? '').trim(),
      simType: rawSim || undefined,
      lastRetailPrice:
        typeof val.lastRetailPrice === 'number' && val.lastRetailPrice > 0
          ? val.lastRetailPrice
          : undefined,
      lastPurchasePrice:
        typeof val.lastPurchasePrice === 'number' && val.lastPurchasePrice >= 0
          ? val.lastPurchasePrice
          : undefined,
      updatedAt: String(val.updatedAt ?? new Date().toISOString()),
    };
  }
  return out;
}

export function normalizeLearnedTacMap(raw: unknown): LearnedTacMap {
  if (!isPlainObject(raw)) return {};
  const out: LearnedTacMap = {};
  for (const [key, val] of Object.entries(raw)) {
    if (!isPlainObject(val)) continue;
    const digits = String(val.tac ?? key).replace(/\D+/g, '').slice(0, 8);
    const modelName = String(val.modelName ?? val.model ?? '').trim();
    if (digits.length !== 8 || !modelName) continue;
    const rawSim = val.simType != null ? String(val.simType).trim() : '';
    out[digits] = {
      tac: digits,
      modelId: val.modelId != null ? String(val.modelId).trim() : '',
      modelName,
      categoryId: val.categoryId != null ? String(val.categoryId).trim() : '',
      brand: String(val.brand ?? inferBrandFromModelName(modelName)).trim(),
      storage: val.storage != null ? String(val.storage).trim() : undefined,
      color: val.color != null ? String(val.color).trim() : undefined,
      simType: rawSim || undefined,
      lastRetailPrice:
        typeof val.lastRetailPrice === 'number' && val.lastRetailPrice > 0
          ? val.lastRetailPrice
          : undefined,
      lastPurchasePrice:
        typeof val.lastPurchasePrice === 'number' && val.lastPurchasePrice >= 0
          ? val.lastPurchasePrice
          : undefined,
      updatedAt: String(val.updatedAt ?? new Date().toISOString()),
    };
  }
  return out;
}

export const learnedEanStorageSlot = createStorageSlot<LearnedEanMap>({
  key: LEARNED_EAN_STORAGE_KEY,
  schema: z.unknown().refine((v) => isPlainObject(v), 'Expected map').transform((v) => normalizeLearnedEanMap(v)),
  fallback: () => ({}),
});

export const learnedTacStorageSlot = createStorageSlot<LearnedTacMap>({
  key: LEARNED_TAC_STORAGE_KEY,
  schema: z.unknown().refine((v) => isPlainObject(v), 'Expected map').transform((v) => normalizeLearnedTacMap(v)),
  fallback: () => ({}),
});

export function loadLearnedEanMap(): LearnedEanMap {
  return learnedEanStorageSlot.read();
}

export function loadLearnedTacMap(): LearnedTacMap {
  return learnedTacStorageSlot.read();
}

export function parseBuiltinMpn(mpnCode: string): BuiltinMpnDefinition | null {
  const clean = String(mpnCode ?? '').trim().toUpperCase();
  if (!clean) return null;

  // 1. Samsung MPN: SM-S928BZKDSER, SM-S938B/DS, SM-A556EZKACAU
  if (clean.startsWith('SM-')) {
    const prefix7 = clean.slice(0, 7);
    const model = SAMSUNG_MODEL_PREFIX_MAP[prefix7];
    if (!model) return null;

    // Например: SM-S928B ZKD SER -> символ 7 ('B'/'E'/'U'), символы 8..9 цвет ('ZK'), символ 10 память ('D')
    const tail = clean.slice(7).replace(/[\/\-]/g, '');
    let color: string | undefined;
    let storage: string | undefined;
    if (tail.length >= 3) {
      const colorCode = tail.slice(1, 3);
      if (SAMSUNG_COLOR_CODE_MAP[colorCode]) {
        color = SAMSUNG_COLOR_CODE_MAP[colorCode];
      }
    }
    if (tail.length >= 4 && prefix7.startsWith('SM-S9')) {
      const memLetter = tail.slice(3, 4);
      if (SAMSUNG_STORAGE_LETTER_MAP[memLetter]) {
        storage = SAMSUNG_STORAGE_LETTER_MAP[memLetter];
      }
    }

    return {
      brand: 'Samsung',
      model,
      storage,
      color,
    };
  }

  // 2. Apple MPN: сопоставление по 5-символьному префиксу (MYND3ZP/A -> MYND3)
  const stem5 = clean.replace(/[^A-Z0-9]/g, '').slice(0, 5);
  if (stem5.length === 5 && APPLE_MPN_STEM_DICTIONARY[stem5]) {
    return APPLE_MPN_STEM_DICTIONARY[stem5];
  }

  return null;
}

export function lookupExpandedTac(tacOrImei: string): {
  tac: string;
  brand: string;
  model: string;
} | null {
  const digits = String(tacOrImei ?? '').replace(/\D+/g, '');
  if (digits.length < 8) return null;
  const tac = digits.slice(0, 8);

  const serverHint = lookupServerTacHint(tac);
  if (serverHint) {
    return { tac, brand: serverHint.brand, model: serverHint.modelName };
  }

  const jsonHit = EXPANDED_TAC_JSON[tac];
  if (jsonHit) {
    return { tac, brand: jsonHit.brand, model: jsonHit.model };
  }

  const tsHit = BUILTIN_TAC_DICTIONARY[tac];
  if (tsHit) {
    return { tac, brand: tsHit.brand, model: tsHit.model };
  }

  const gsmaHit = lookupGsmaPackedTac(tac);
  if (gsmaHit) {
    return gsmaHit;
  }

  const legacyHit = lookupTacModel(digits);
  if (legacyHit) {
    return { tac: legacyHit.tac, brand: legacyHit.brand, model: legacyHit.model };
  }

  return null;
}

function resolveBestCatalogProduct(
  brand: string,
  model: string,
  storage: string,
  color: string,
  preferredModelId: string | undefined,
  catalogItems: ReadonlyArray<CatalogProduct>,
  categories: ReadonlyArray<CategoryRecord> = [],
): CatalogProduct | null {
  if (catalogItems.length === 0) return null;
  const targetIsAccessory = isAccessoryOrSparePartName(model);

  if (preferredModelId) {
    const exactById = catalogItems.find(
      (p) =>
        String(p.id) === String(preferredModelId) &&
        (targetIsAccessory || (p.trackSerial !== false && !isAccessoryOrSparePartName(p.name))),
    );
    if (exactById) {
      if (storage) {
        const sibling = findSiblingProductForStorage(exactById, storage, catalogItems);
        if (sibling) return sibling;
      }
      return exactById;
    }
  }

  const tacAdapter: TacLookupResult = {
    tac: '00000000',
    brand,
    model,
    source: 'builtin',
    storage: storage || undefined,
    color: color || undefined,
  };

  let candidate = findCatalogProductForTac(tacAdapter, catalogItems, categories);

  // Если базовый поиск нашёл модель, переключаем на вариант с нужным объёмом памяти (и цветом, если есть)
  if (candidate && storage) {
    const withStorage = findSiblingProductForStorage(candidate, storage, catalogItems);
    if (withStorage) {
      candidate = withStorage;
    }
  }

  if (candidate && color) {
    const colorLower = color.toLowerCase();
    const targetStorage = storage || extractStorageFromText(candidate.name);
    const sameModelWithColor = catalogItems.find((p) => {
      const nameLower = p.name.toLowerCase();
      if (!nameLower.includes(model.toLowerCase())) return false;
      if (targetStorage && extractStorageFromText(p.name) !== targetStorage) return false;
      return nameLower.includes(colorLower);
    });
    if (sameModelWithColor) {
      candidate = sameModelWithColor;
    }
  }

  if (candidate) return candidate;

  // Fallback через Fuse.js для нестандартно названных карточек
  const queryTitle = [brand, model, storage, color].filter(Boolean).join(' ').trim();
  const fuse = new Fuse([...catalogItems], {
    keys: ['name', 'model', 'brand'],
    threshold: 0.28,
    ignoreLocation: true,
  });
  const fuseHits = fuse.search(queryTitle);
  for (const hit of fuseHits) {
    if (!targetIsAccessory) {
      if (hit.item.trackSerial === false) continue;
      if (isAccessoryOrSparePartName(hit.item.name)) continue;
    }
    const lowerName = hit.item.name.toLowerCase();
    const lowerModel = model.toLowerCase();
    // Защита от склеивания Pro и Pro Max / Plus
    if (/\bmax\b/.test(lowerModel) !== /\bmax\b/.test(lowerName)) continue;
    if (/\bpro\b/.test(lowerModel) !== /\bpro\b/.test(lowerName)) continue;
    if (/\bplus\b|\+/.test(lowerModel) !== /\bplus\b|\+/.test(lowerName)) continue;
    if (/\bultra\b/.test(lowerModel) !== /\bultra\b/.test(lowerName)) continue;
    if (/\bmini\b/.test(lowerModel) !== /\bmini\b/.test(lowerName)) continue;
    return hit.item;
  }

  return null;
}

function resolveBestCategoryId(
  preferredCategoryId: string | undefined,
  matchedProduct: CatalogProduct | null,
  brand: string,
  modelTitle: string,
  categories: ReadonlyArray<CategoryRecord>,
): string | null {
  const catSet = new Set(categories.map((c) => String(c.id)));
  if (preferredCategoryId && (catSet.size === 0 || catSet.has(String(preferredCategoryId)))) {
    return String(preferredCategoryId);
  }
  if (matchedProduct?.categoryId) {
    const prodCat = String(matchedProduct.categoryId).trim();
    if (prodCat && (catSet.size === 0 || catSet.has(prodCat))) {
      return prodCat;
    }
  }
  return resolveBestCategoryForDevice({
    brand,
    modelName: modelTitle,
    condition: 'new',
    categories,
  });
}

/**
 * Единый поиск устройства по классифицированному коду (EAN, MPN, IMEI):
 * 1. Самообучаемый кэш магазина (`crm_learned_ean_map_v1` / `crm_learned_tac_map_v1` + `device_hints` из PostgreSQL) — высший приоритет
 * 2. Прямое совпадение штрихкода / артикула в каталоге CRM
 * 3. Локальная база MPN (Apple/Samsung), `tacDatabase.json` и полный справочник GSMA TAC (78 000+ кодов)
 * 4. Сопоставление с каталогом CRM (точное + `fuse.js`) с приведением ID строго к `String(id)`
 */
export function lookupDeviceByCode(
  input: string | ClassifiedBarcode,
  catalogItems: ReadonlyArray<CatalogProduct> = [],
  categories: ReadonlyArray<CategoryRecord> = [],
): DeviceLookupMatch | null {
  const classified = typeof input === 'string' ? classifyScannedCode(input) : input;
  if (!classified.value || classified.type === 'unknown' || classified.type === 'serial') {
    return null;
  }

  // === ВЕТКА 1: EAN-13 / UPC-A или MPN коробки ===
  if (classified.type === 'ean' || classified.type === 'mpn') {
    const learnedMap = loadLearnedEanMap();
    const learned = learnedMap[classified.value];
    if (learned) {
      const brand = learned.brand || inferBrandFromModelName(learned.modelName);
      const matchedProd = resolveBestCatalogProduct(
        brand,
        learned.modelName,
        learned.storage,
        learned.color,
        learned.modelId || undefined,
        catalogItems,
        categories,
      );
      const categoryId = resolveBestCategoryId(
        learned.categoryId || undefined,
        matchedProd,
        brand,
        learned.modelName,
        categories,
      );
      const storage =
        learned.storage ||
        (matchedProd ? extractStorageFromText(matchedProd.name) : '') ||
        extractStorageFromText(learned.modelName);
      const color =
        learned.color ||
        (matchedProd ? extractColorFromText(matchedProd.name) : '') ||
        extractColorFromText(learned.modelName);

      return {
        source: 'learned_ean',
        codeType: classified.type,
        codeValue: classified.value,
        brand,
        modelName: matchedProd?.name || learned.modelName,
        modelId: matchedProd
          ? String(matchedProd.id)
          : learned.modelId
            ? String(learned.modelId)
            : null,
        categoryId,
        storage,
        color,
        simType:
          learned.simType ||
          inferSimTypeFromMpnOrModel({
            mpnOrCode: classified.type === 'mpn' ? classified.value : undefined,
            modelName: matchedProd?.name || learned.modelName,
            brand,
          }),
        retailPrice:
          learned.lastRetailPrice ??
          (matchedProd && matchedProd.price > 0 ? matchedProd.price : null),
        purchasePrice: learned.lastPurchasePrice ?? null,
        matchedProduct: matchedProd,
      };
    }

    // Серверная история артикулов Apple из public.device_hints ('part:MYNK3')
    if (classified.type === 'mpn') {
      const serverPart = lookupServerPartHint(classified.value);
      if (serverPart) {
        const matchedProd = resolveBestCatalogProduct(
          serverPart.brand,
          serverPart.modelName,
          serverPart.storage ?? '',
          serverPart.color ?? '',
          serverPart.modelId,
          catalogItems,
        );
        const categoryId = resolveBestCategoryId(
          undefined,
          matchedProd,
          serverPart.brand,
          serverPart.modelName,
          categories,
        );
        return {
          source: 'learned_ean',
          codeType: 'mpn',
          codeValue: classified.value,
          brand: serverPart.brand,
          modelName: matchedProd?.name || serverPart.modelName,
          modelId: matchedProd ? String(matchedProd.id) : null,
          categoryId,
          storage:
            serverPart.storage ||
            (matchedProd ? extractStorageFromText(matchedProd.name) : '') ||
            extractStorageFromText(serverPart.modelName),
          color:
            serverPart.color ||
            (matchedProd ? extractColorFromText(matchedProd.name) : '') ||
            extractColorFromText(serverPart.modelName),
          simType: inferSimTypeFromMpnOrModel({
            mpnOrCode: classified.value,
            modelName: matchedProd?.name || serverPart.modelName,
            brand: serverPart.brand,
          }),
          retailPrice: matchedProd && matchedProd.price > 0 ? matchedProd.price : null,
          purchasePrice: null,
          matchedProduct: matchedProd,
        };
      }
    }

    // Прямое совпадение по полю barcode в каталоге CRM
    const directBarcodeProd = catalogItems.find(
      (p) => p.barcode && p.barcode.trim().toUpperCase() === classified.value.toUpperCase(),
    );
    if (directBarcodeProd) {
      const storage = extractStorageFromText(directBarcodeProd.name);
      const color = extractColorFromText(directBarcodeProd.name);
      const brand = directBarcodeProd.brand || inferBrandFromModelName(directBarcodeProd.name);
      return {
        source: 'catalog_barcode',
        codeType: classified.type,
        codeValue: classified.value,
        brand,
        modelName: directBarcodeProd.name,
        modelId: String(directBarcodeProd.id),
        categoryId: directBarcodeProd.categoryId ? String(directBarcodeProd.categoryId) : null,
        storage,
        color,
        retailPrice: directBarcodeProd.price > 0 ? directBarcodeProd.price : null,
        purchasePrice: null,
        matchedProduct: directBarcodeProd,
      };
    }

    // Встроенный справочник заводских UPC-A / EAN-13 коробок Apple
    if (classified.type === 'ean') {
      const upc12 =
        classified.value.length === 13 && classified.value.startsWith('0')
          ? classified.value.slice(1)
          : classified.value;
      const upcDef = BUILTIN_APPLE_UPC_DICTIONARY[upc12];
      if (upcDef) {
        const storage = upcDef.storage ?? '';
        const color = upcDef.color ?? '';
        const matchedProd = resolveBestCatalogProduct(
          upcDef.brand,
          upcDef.model,
          storage,
          color,
          undefined,
          catalogItems,
          categories,
        );
        const displayModel =
          matchedProd?.name ||
          formatSuggestedTacProductName({ brand: upcDef.brand, model: upcDef.model });
        const categoryId = resolveBestCategoryId(
          undefined,
          matchedProd,
          upcDef.brand,
          displayModel,
          categories,
        );
        return {
          source: 'builtin_mpn',
          codeType: 'ean',
          codeValue: classified.value,
          brand: upcDef.brand,
          modelName: displayModel,
          modelId: matchedProd ? String(matchedProd.id) : null,
          categoryId,
          storage:
            storage ||
            (matchedProd ? extractStorageFromText(matchedProd.name) : '') ||
            extractStorageFromText(displayModel),
          color: color || (matchedProd ? extractColorFromText(matchedProd.name) : ''),
          simType: inferSimTypeFromMpnOrModel({
            modelName: displayModel,
            brand: upcDef.brand,
          }),
          retailPrice: matchedProd && matchedProd.price > 0 ? matchedProd.price : null,
          purchasePrice: null,
          matchedProduct: matchedProd,
        };
      }
    }

    // Встроенный парсер MPN Apple / Samsung
    if (classified.type === 'mpn') {
      const mpnDef = parseBuiltinMpn(classified.value);
      if (mpnDef) {
        const storage = mpnDef.storage ?? '';
        const color = mpnDef.color ?? '';
        const matchedProd = resolveBestCatalogProduct(
          mpnDef.brand,
          mpnDef.model,
          storage,
          color,
          undefined,
          catalogItems,
          categories,
        );
        const displayModel =
          matchedProd?.name || formatSuggestedTacProductName({ brand: mpnDef.brand, model: mpnDef.model });
        const categoryId = resolveBestCategoryId(
          undefined,
          matchedProd,
          mpnDef.brand,
          displayModel,
          categories,
        );

        return {
          source: 'builtin_mpn',
          codeType: 'mpn',
          codeValue: classified.value,
          brand: mpnDef.brand,
          modelName: displayModel,
          modelId: matchedProd ? String(matchedProd.id) : null,
          categoryId,
          storage:
            storage ||
            (matchedProd ? extractStorageFromText(matchedProd.name) : '') ||
            extractStorageFromText(displayModel),
          color: color || (matchedProd ? extractColorFromText(matchedProd.name) : ''),
          simType: inferSimTypeFromMpnOrModel({
            mpnOrCode: classified.value,
            modelName: displayModel,
            brand: mpnDef.brand,
          }),
          retailPrice: matchedProd && matchedProd.price > 0 ? matchedProd.price : null,
          purchasePrice: null,
          matchedProduct: matchedProd,
        };
      }
    }

    return null;
  }

  // === ВЕТКА 2: 15-значный IMEI (по 8-значному TAC) ===
  if (classified.type === 'imei') {
    const tac = classified.tac || classified.value.slice(0, 8);
    const learnedTacMap = loadLearnedTacMap();
    const learnedTac = learnedTacMap[tac];

    if (learnedTac) {
      const brand = learnedTac.brand || inferBrandFromModelName(learnedTac.modelName);
      const matchedProd = resolveBestCatalogProduct(
        brand,
        learnedTac.modelName,
        learnedTac.storage ?? '',
        learnedTac.color ?? '',
        learnedTac.modelId || undefined,
        catalogItems,
        categories,
      );
      const categoryId = resolveBestCategoryId(
        learnedTac.categoryId || undefined,
        matchedProd,
        brand,
        learnedTac.modelName,
        categories,
      );

      return {
        source: 'learned_tac',
        codeType: 'imei',
        codeValue: classified.value,
        brand,
        modelName: matchedProd?.name || learnedTac.modelName,
        modelId: matchedProd
          ? String(matchedProd.id)
          : learnedTac.modelId
            ? String(learnedTac.modelId)
            : null,
        categoryId,
        storage:
          learnedTac.storage ||
          (matchedProd ? extractStorageFromText(matchedProd.name) : '') ||
          extractStorageFromText(learnedTac.modelName),
        color:
          learnedTac.color ||
          (matchedProd ? extractColorFromText(matchedProd.name) : ''),
        simType:
          learnedTac.simType ||
          inferSimTypeFromMpnOrModel({
            modelName: matchedProd?.name || learnedTac.modelName,
            brand,
          }),
        retailPrice:
          learnedTac.lastRetailPrice ??
          (matchedProd && matchedProd.price > 0 ? matchedProd.price : null),
        purchasePrice: learnedTac.lastPurchasePrice ?? null,
        matchedProduct: matchedProd,
      };
    }

    const serverTac = lookupServerTacHint(tac);
    if (serverTac) {
      const matchedProd = resolveBestCatalogProduct(
        serverTac.brand,
        serverTac.modelName,
        serverTac.storage ?? '',
        serverTac.color ?? '',
        serverTac.modelId,
        catalogItems,
        categories,
      );
      const categoryId = resolveBestCategoryId(
        undefined,
        matchedProd,
        serverTac.brand,
        serverTac.modelName,
        categories,
      );
      return {
        source: 'learned_tac',
        codeType: 'imei',
        codeValue: classified.value,
        brand: serverTac.brand,
        modelName: matchedProd?.name || serverTac.modelName,
        modelId: matchedProd ? String(matchedProd.id) : null,
        categoryId,
        storage:
          serverTac.storage ||
          (matchedProd ? extractStorageFromText(matchedProd.name) : '') ||
          extractStorageFromText(serverTac.modelName),
        color:
          serverTac.color ||
          (matchedProd ? extractColorFromText(matchedProd.name) : '') ||
          extractColorFromText(serverTac.modelName),
        retailPrice: matchedProd && matchedProd.price > 0 ? matchedProd.price : null,
        purchasePrice: null,
        matchedProduct: matchedProd,
      };
    }

    const builtinTac = lookupExpandedTac(classified.value);
    if (builtinTac) {
      const cleanBaseModel = formatSuggestedTacProductName(builtinTac);
      const matchedProd = resolveBestCatalogProduct(
        builtinTac.brand,
        builtinTac.model,
        '',
        '',
        undefined,
        catalogItems,
        categories,
      );
      const categoryId = resolveBestCategoryId(
        undefined,
        matchedProd,
        builtinTac.brand,
        cleanBaseModel,
        categories,
      );
      // По голому TAC (без штрихкода коробки UPC/MPN) известны только Бренд и Модель — не выдумываем память и цвет из случайной модификации
      const isGenericCardWithoutVariant =
        matchedProd !== null &&
        !extractStorageFromText(matchedProd.name) &&
        !extractColorFromText(matchedProd.name);

      return {
        source: 'builtin_tac',
        codeType: 'imei',
        codeValue: classified.value,
        brand: builtinTac.brand,
        modelName: isGenericCardWithoutVariant && matchedProd ? matchedProd.name : cleanBaseModel,
        modelId: isGenericCardWithoutVariant && matchedProd ? String(matchedProd.id) : null,
        categoryId,
        storage: '',
        color: '',
        simType: inferSimTypeFromMpnOrModel({
          modelName: cleanBaseModel,
          brand: builtinTac.brand,
        }),
        retailPrice:
          isGenericCardWithoutVariant && matchedProd && matchedProd.price > 0
            ? matchedProd.price
            : null,
        purchasePrice: null,
        matchedProduct: isGenericCardWithoutVariant ? matchedProd : null,
      };
    }
  }

  return null;
}

/**
 * Автообучение магазина при сохранении приёмки:
 * - связывает отсканированный EAN и/или MPN коробки с точной модификацией (модель, категория, память, цвет, цена);
 * - связывает 8-значный TAC из 15-значного IMEI с моделью и категорией.
 */
export function learnDeviceFromReceipt(input: LearnDeviceInput): void {
  const cleanModelName = String(input.modelName ?? '').trim();
  if (!cleanModelName) return;

  const modelId =
    input.modelId != null && String(input.modelId).trim() ? String(input.modelId).trim() : '';
  const categoryId =
    input.categoryId != null && String(input.categoryId).trim()
      ? String(input.categoryId).trim()
      : '';
  const brand = String(input.brand || inferBrandFromModelName(cleanModelName)).trim();
  const storage = String(input.storage || extractStorageFromText(cleanModelName)).trim();
  const color = String(input.color || extractColorFromText(cleanModelName)).trim();
  const simType = String(
    input.simType ||
      inferSimTypeFromMpnOrModel({
        mpnOrCode: input.mpn,
        modelName: cleanModelName,
        brand,
      }),
  ).trim();
  const nowIso = new Date().toISOString();

  const retailPrice =
    typeof input.retailPrice === 'number' && input.retailPrice > 0
      ? input.retailPrice
      : undefined;
  const purchasePrice =
    typeof input.purchasePrice === 'number' && input.purchasePrice >= 0
      ? input.purchasePrice
      : undefined;

  // 1. Запоминаем EAN и/или MPN коробки в crm_learned_ean_map_v1
  const rawBoxCodes = [input.ean, input.mpn, input.boxCode].filter(
    (c): c is string => Boolean(c && String(c).trim()),
  );

  if (rawBoxCodes.length > 0) {
    const eanMap = loadLearnedEanMap();
    let changed = false;

    for (const rawBox of rawBoxCodes) {
      const classified = classifyScannedCode(rawBox);
      const codeKey =
        classified.type === 'ean' || classified.type === 'mpn'
          ? classified.value
          : normalizeBoxCodeKey(rawBox);
      if (!codeKey || codeKey.length < 5) continue;

      const resolvedType: 'ean' | 'mpn' =
        classified.type === 'mpn' || /[A-Z/]/.test(codeKey) ? 'mpn' : 'ean';

      const prev = eanMap[codeKey];
      eanMap[codeKey] = {
        code: codeKey,
        codeType: resolvedType,
        modelId: modelId || prev?.modelId || '',
        modelName: cleanModelName,
        categoryId: categoryId || prev?.categoryId || '',
        brand: brand || prev?.brand || '',
        storage: storage || prev?.storage || '',
        color: color || prev?.color || '',
        simType: simType || prev?.simType,
        lastRetailPrice: retailPrice ?? prev?.lastRetailPrice,
        lastPurchasePrice: purchasePrice ?? prev?.lastPurchasePrice,
        updatedAt: nowIso,
      };
      changed = true;
    }

    if (changed) {
      learnedEanStorageSlot.write(eanMap);
    }
  }

  // 2. Запоминаем 8-значный TAC из 15-значного IMEI в crm_learned_tac_map_v1 (только для реальных устройств, не аксессуаров)
  if (input.imei && !isAccessoryOrSparePartName(cleanModelName)) {
    const imeiDigits = String(input.imei).replace(/\D+/g, '');
    if (imeiDigits.length === 15) {
      const tac = imeiDigits.slice(0, 8);
      const tacMap = loadLearnedTacMap();
      const prev = tacMap[tac];
      tacMap[tac] = {
        tac,
        modelId: modelId || prev?.modelId || '',
        modelName: cleanModelName,
        categoryId: categoryId || prev?.categoryId || '',
        brand: brand || prev?.brand || '',
        storage: storage || prev?.storage,
        color: color || prev?.color,
        simType: simType || prev?.simType,
        lastRetailPrice: retailPrice ?? prev?.lastRetailPrice,
        lastPurchasePrice: purchasePrice ?? prev?.lastPurchasePrice,
        updatedAt: nowIso,
      };
      learnedTacStorageSlot.write(tacMap);
    }
  }
}

export function getBuiltinRecognitionStats(): {
  tacCount: number;
  appleMpnStemsCount: number;
  samsungMpnPrefixesCount: number;
} {
  const combinedTacKeys = new Set([
    ...Object.keys(EXPANDED_TAC_JSON),
    ...Object.keys(BUILTIN_TAC_DICTIONARY),
  ]);
  const loadedGsma = getLoadedGsmaTacCount();
  return {
    tacCount: Math.max(combinedTacKeys.size, loadedGsma),
    appleMpnStemsCount: Object.keys(APPLE_MPN_STEM_DICTIONARY).length,
    samsungMpnPrefixesCount: Object.keys(SAMSUNG_MODEL_PREFIX_MAP).length,
  };
}
