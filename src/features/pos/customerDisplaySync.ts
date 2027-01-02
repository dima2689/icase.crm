import { z } from 'zod';
import { createStorageSlot } from '../../core/storage/createStorageSlot';
import { terminalId } from '../../core/workspace/identity';
import { generateUuid } from '../../utils/format';
import { safeStorageSetItem } from '../../utils/storageQuotaGuard';
import { getCurrentTabInstanceId } from '../../utils/tabSyncChannel';

// У каждой кассовой вкладки отдельный канал. Ссылка не содержит сведений о сотруднике или чеке.
const displaySlot = createStorageSlot({
  key: 'icase_display_link', storage: 'session', version: 1, schema: z.string().uuid().or(z.literal('')), fallback: '',
});
function displayBinding() {
  const page = typeof window !== 'undefined' ? window.location : null;
  if (page && (page.pathname.includes('customer-display') || page.hash.includes('customer-display'))) {
    const linked = new URLSearchParams(page.search).get('display');
    return z.string().uuid().safeParse(linked).success ? linked! : terminalId();
  }
  const id = displaySlot.read() || generateUuid();
  displaySlot.write(id);
  return id;
}
export const displayId = displayBinding();
export const CUSTOMER_DISPLAY_CHANNEL = 'icase_customer_display:' + displayId;
export const CUSTOMER_DISPLAY_STORAGE_KEY = 'icase_customer_display_state_v1:' + displayId;

export interface CustomerDisplayLine {
  id: string;
  name: string;
  qty: number;
  unitPriceKopeks: number;
  lineTotalKopeks: number;
  discountKopeks: number;
  isService?: boolean;
}

export interface CustomerDisplayState {
  storeName: string;
  updatedAt: number;
  status: 'idle' | 'active' | 'paid';
  items: CustomerDisplayLine[];
  grossKopeks: number;
  discountKopeks: number;
  tradeInEnabled: boolean;
  tradeInDevice: string;
  tradeInKopeks: number;
  totalKopeks: number;
  paymentMode?: 'cash' | 'card' | 'sbp' | 'split';
  senderTabId?: string;
}

export const DEFAULT_CUSTOMER_DISPLAY_STATE: CustomerDisplayState = {
  storeName: 'iCase',
  updatedAt: 0,
  status: 'idle',
  items: [],
  grossKopeks: 0,
  discountKopeks: 0,
  tradeInEnabled: false,
  tradeInDevice: '',
  tradeInKopeks: 0,
  totalKopeks: 0,
};

let lastPublishedSignature = '';
let sharedPublisherChannel: BroadcastChannel | null = null;

function getPublisherChannel(): BroadcastChannel | null {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') {
    return null;
  }
  if (!sharedPublisherChannel) {
    try {
      sharedPublisherChannel = new BroadcastChannel(CUSTOMER_DISPLAY_CHANNEL);
    } catch {
      sharedPublisherChannel = null;
    }
  }
  return sharedPublisherChannel;
}

function buildStateSignature(state: CustomerDisplayState): string {
  const { updatedAt: _ignoredUpdatedAt, senderTabId: _ignoredTab, ...comparable } = state;
  void _ignoredUpdatedAt;
  void _ignoredTab;
  return JSON.stringify(comparable);
}

export function readCustomerDisplayState(): CustomerDisplayState {
  if (typeof window === 'undefined') return DEFAULT_CUSTOMER_DISPLAY_STATE;
  try {
    const raw = window.localStorage.getItem(CUSTOMER_DISPLAY_STORAGE_KEY);
    if (!raw) return DEFAULT_CUSTOMER_DISPLAY_STATE;
    const parsed = JSON.parse(raw) as Partial<CustomerDisplayState>;
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.items)) {
      return DEFAULT_CUSTOMER_DISPLAY_STATE;
    }
    return {
      ...DEFAULT_CUSTOMER_DISPLAY_STATE,
      ...parsed,
    };
  } catch {
    return DEFAULT_CUSTOMER_DISPLAY_STATE;
  }
}

export function publishCustomerDisplayState(state: CustomerDisplayState): void {
  if (typeof window === 'undefined') return;

  const nextSignature = buildStateSignature(state);
  if (nextSignature === lastPublishedSignature && state.status !== 'paid') {
    return;
  }
  lastPublishedSignature = nextSignature;

  const payloadWithTab: CustomerDisplayState = {
    ...state,
    senderTabId: getCurrentTabInstanceId(),
  };

  try {
    safeStorageSetItem(
      window.localStorage,
      CUSTOMER_DISPLAY_STORAGE_KEY,
      JSON.stringify(payloadWithTab),
    );
  } catch {
    // ignore quota / private mode storage errors
  }

  try {
    const ch = getPublisherChannel();
    ch?.postMessage(payloadWithTab);
  } catch {
    sharedPublisherChannel = null;
  }
}

export function subscribeCustomerDisplayState(
  onUpdate: (state: CustomerDisplayState) => void,
): () => void {
  if (typeof window === 'undefined') return () => undefined;

  const myTabId = getCurrentTabInstanceId();
  let lastReceivedSig = '';
  let ch: BroadcastChannel | null = null;

  const deliverIfChanged = (candidate: CustomerDisplayState) => {
    const sig = buildStateSignature(candidate);
    if (sig === lastReceivedSig && candidate.status !== 'paid') return;
    lastReceivedSig = sig;
    onUpdate(candidate);
  };

  try {
    if (typeof BroadcastChannel !== 'undefined') {
      ch = new BroadcastChannel(CUSTOMER_DISPLAY_CHANNEL);
      ch.onmessage = (event: MessageEvent<unknown>) => {
        const data = event.data as Partial<CustomerDisplayState> | null;
        if (!data || typeof data !== 'object' || !Array.isArray(data.items)) return;
        if (data.senderTabId && data.senderTabId === myTabId) return;
        deliverIfChanged({ ...DEFAULT_CUSTOMER_DISPLAY_STATE, ...data });
      };
    }
  } catch {
    ch = null;
  }

  const handleStorage = (event: StorageEvent) => {
    if (event.key !== CUSTOMER_DISPLAY_STORAGE_KEY) return;
    deliverIfChanged(readCustomerDisplayState());
  };
  window.addEventListener('storage', handleStorage);

  return () => {
    window.removeEventListener('storage', handleStorage);
    ch?.close();
  };
}
