import type {
  PendingPreorderCheckoutContext, PreorderAvailableUnitOption, PreorderNoteMetadata, PreorderRecord,
} from '../../api/types';

const META_MARKER_PREFIX = '<!--icase-po:';
const META_MARKER_SUFFIX = '-->';

export function parsePreorderNote(rawNote: string | null | undefined): {
  cleanComment: string;
  meta: PreorderNoteMetadata;
} {
  const source = String(rawNote ?? '');
  const idx = source.lastIndexOf(META_MARKER_PREFIX);
  if (idx < 0) {
    return { cleanComment: source.trim(), meta: {} };
  }
  const endIdx = source.indexOf(META_MARKER_SUFFIX, idx + META_MARKER_PREFIX.length);
  if (endIdx < 0) {
    return { cleanComment: source.trim(), meta: {} };
  }

  const jsonPart = source.slice(idx + META_MARKER_PREFIX.length, endIdx).trim();
  const cleanComment = `${source.slice(0, idx)}${source.slice(endIdx + META_MARKER_SUFFIX.length)}`.trim();

  try {
    const parsed = JSON.parse(jsonPart) as Record<string, unknown>;
    const meta: PreorderNoteMetadata = {};
    if (typeof parsed.m === 'string' && parsed.m.trim()) meta.memory = parsed.m.trim();
    if (typeof parsed.c === 'string' && parsed.c.trim()) meta.color = parsed.c.trim();
    if (typeof parsed.l === 'string' && parsed.l.trim()) meta.customModelLabel = parsed.l.trim();
    if (typeof parsed.pt === 'string' && parsed.pt.trim()) meta.pointIdOverride = parsed.pt.trim();
    if (typeof parsed.r === 'boolean') meta.manualReady = parsed.r;
    if (parsed.pm === 'cash' || parsed.pm === 'card' || parsed.pm === 'sbp') {
      meta.depositMethod = parsed.pm;
    }
    if (typeof parsed.fsi === 'string' && parsed.fsi.trim()) meta.fulfilledSaleId = parsed.fsi.trim();
    if (typeof parsed.fsn === 'string' && parsed.fsn.trim()) meta.fulfilledSaleNum = parsed.fsn.trim();
    return { cleanComment, meta };
  } catch {
    return { cleanComment: source.trim(), meta: {} };
  }
}

export function encodePreorderNote(
  cleanComment: string | null | undefined,
  meta: PreorderNoteMetadata,
): string {
  const trimmedComment = String(cleanComment ?? '').trim();
  const compact: Record<string, unknown> = {};
  if (meta.memory?.trim()) compact.m = meta.memory.trim();
  if (meta.color?.trim()) compact.c = meta.color.trim();
  if (meta.customModelLabel?.trim()) compact.l = meta.customModelLabel.trim();
  if (meta.pointIdOverride?.trim()) compact.pt = meta.pointIdOverride.trim();
  if (meta.manualReady === true) compact.r = true;
  if (meta.depositMethod) compact.pm = meta.depositMethod;
  if (meta.fulfilledSaleId?.trim()) compact.fsi = meta.fulfilledSaleId.trim();
  if (meta.fulfilledSaleNum?.trim()) compact.fsn = meta.fulfilledSaleNum.trim();

  if (Object.keys(compact).length === 0) {
    return trimmedComment;
  }
  const trailer = `${META_MARKER_PREFIX}${JSON.stringify(compact)}${META_MARKER_SUFFIX}`;
  return trimmedComment ? `${trimmedComment}\n${trailer}` : trailer;
}

export function preferredUnit(order: Pick<PreorderRecord, 'availableUnits' | 'unitId'>) {
  return order.availableUnits.find(u => u.unitId === order.unitId) ?? order.availableUnits[0] ?? null;
}

export function buildPreorderCheckoutContext(
  order: PreorderRecord,
  chosenUnit: PreorderAvailableUnitOption | null,
): PendingPreorderCheckoutContext {
  const parsed = parsePreorderNote(order.rawNote);
  return {
    preorderId: order.id,
    preorderNum: order.num,
    dbStatus: order.dbStatus,
    rawNote: order.rawNote,
    cleanComment: parsed.cleanComment,
    noteMeta: parsed.meta,
    productId: chosenUnit?.productId || order.productId,
    productName: order.displayModelName,
    unitId: chosenUnit?.unitId ?? order.unitId,
    imei: chosenUnit?.imei ?? order.reservedImei,
    serialNo: chosenUnit?.serialNo ?? order.reservedSerialNo,
    trackSerial: order.trackSerial,
    availableStockQty: order.availableStockQty,
    agreedPrice: order.price,
    depositPaid: order.depositPaid,
    customerId: order.customerId,
    customerName: order.customerName,
    customerPhone: order.customerPhoneDisplay !== '—' ? order.customerPhoneDisplay : order.customerPhone,
  };
}
