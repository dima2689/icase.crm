export type SourceRole = 'supplier' | 'competitor';
export type SourceType = 'telegram' | 'website';
export type BrandKey = 'Apple' | 'Samsung' | 'Dyson' | 'Other';

export interface PriceSourceConfig {
  id: string;
  name: string;
  type: SourceType;
  target: string;
  enabled: boolean;
}

export interface SourcesConfigFile {
  suppliers: PriceSourceConfig[];
  competitors: PriceSourceConfig[];
}

export interface RawParsedOffer {
  sourceId: string;
  sourceName: string;
  sourceRole: SourceRole;
  rawTitle: string;
  price: number;
  oldPrice?: number | null;
  url?: string;
  postedAt?: string;
  simVariant?: string;
}

export interface NormalizedDeviceIdentity {
  normalizedKey: string;
  brand: BrandKey;
  category: string;
  model: string;
  storage: string;
  displayName: string;
}

export interface SourceParseResult {
  source: PriceSourceConfig;
  role: SourceRole;
  ok: boolean;
  offers: Array<RawParsedOffer & NormalizedDeviceIdentity>;
  lastPostDate?: string;
  error?: string;
}

export interface SourceStatusEntry {
  id: string;
  name: string;
  role: SourceRole;
  type: SourceType;
  target: string;
  enabled: boolean;
  ok: boolean;
  itemsCount: number;
  error?: string;
  lastPostDate?: string;
}

export interface SupplierOfferEntry {
  sourceId: string;
  sourceName: string;
  price: number;
  rawLine?: string;
  postedAt?: string;
  simVariant?: string;
}

export interface CompetitorOfferDetail {
  sourceId: string;
  sourceName: string;
  price: number;
  oldPrice?: number | null;
  url?: string;
  postedAt?: string;
}

export interface NormalizedMarketItem {
  normalizedKey: string;
  brand: BrandKey;
  category: string;
  model: string;
  storage: string;
  displayName: string;
  bestSupplierPrice: number | null;
  bestSupplierName: string | null;
  suppliers: SupplierOfferEntry[];
  competitors: Record<string, number | undefined>;
  competitorDetails?: Record<string, CompetitorOfferDetail>;
  minCompetitorPrice: number | null;
  minCompetitorName?: string | null;
}

export interface MarketPricesSnapshot {
  updatedAt: string;
  sourcesStatus: SourceStatusEntry[];
  items: NormalizedMarketItem[];
}
