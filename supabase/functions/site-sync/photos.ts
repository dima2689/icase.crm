import type { FeedItem, Rpc, Woo } from "./sync.ts";

type Image = { id: number; src: string };
const positive = (n: unknown): n is number => Number.isSafeInteger(n) && Number(n) > 0;
const valid = (src: unknown): src is string => {
  if (typeof src !== "string") return false;
  try {
    const url = new URL(src);
    return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password;
  } catch { return false; }
};

export function imageSources(it: FeedItem) {
  if (!it.photos?.length) return [];
  if (!Array.isArray(it.photos) || !it.photos.every(valid)) throw Error("Проверьте ссылки на фото товара");
  return [...new Set(it.photos)].map(src => ({ src }));
}

// Scope claims to the destination and exact ordered sources. Never store signed URLs.
async function deliveryKey(site: string, it: FeedItem, sources: {src:string}[]) {
  const data = JSON.stringify([site.replace(/\/+$/, ""), it.kind, it.crm_id, it.sku, sources]);
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(data));
  return Array.from(new Uint8Array(bytes), x => x.toString(16).padStart(2, "0")).join("");
}

// Read before writes and after upload. A lost response must not turn a retry
// into another media import. Unprovable matches stay available for review.
export async function deliverPhotos(
  rpc: Rpc, woo: Woo, site: string, it: FeedItem, create: boolean, update: boolean,
  payload: (existing: boolean) => Promise<Record<string, unknown>>,
) {
  const waiting = "Фото не подтверждено. Сверьте галерею Woo по артикулу. Повторная загрузка остановлена.";
  const mismatch = "Проверьте артикул и номер карточки Woo";
  const sources = imageSources(it);
  const key = await deliveryKey(site, it, sources);
  const sameProduct = (p: any, id?: number | null) => {
    if (p?.error || !positive(p?.id) || p.sku !== it.sku || (id != null && p.id !== id)) throw Error(mismatch);
  };
  const read = async (id: number): Promise<Image[]> => {
    const p = await woo("GET", "products/" + id);
    sameProduct(p, id);
    if (!Array.isArray(p.images) || !p.images.every((x: Image) => positive(x?.id) && valid(x.src))) throw Error(waiting);
    return p.images;
  };
  if (!it.sku?.trim()) throw Error(mismatch);
  let id = it.woo_id;
  if (id == null) {
    const rows = await woo("GET", "products?sku=" + encodeURIComponent(it.sku) + "&status=any");
    if (!Array.isArray(rows) || rows.length > 1) throw Error(mismatch);
    if (rows.length) { sameProduct(rows[0]); id = rows[0].id; }
  }
  if (id == null && (!it.visible || (it.kind === "unit" && it.qty <= 0))) return null;
  const existing = id != null;
  const body = await payload(existing);
  const state = await rpc("site_photo_state", { p_key: key });
  const requested = existing ? update : create;
  const verify = requested || state.pending || state.media;
  const gallery = existing && verify ? await read(id!) : [];
  const matches = (images: Image[], media?: number[]) =>
    images.length === sources.length && sources.every(({src}, i) =>
      images[i].src === src || (media?.length === sources.length && images[i].id === media[i]));
  if (state.woo && state.woo !== id) throw Error(mismatch);
  let upload = false;
  delete body.images;
  if (verify && (!existing || !matches(gallery, state.media))) {
    if (state.pending || state.media || !requested) throw Error(waiting);
    const refs = sources.map(({src}) => {
      const known = gallery.find(x => x.src === src);
      return known ? {id: known.id} : {src};
    });
    const claim = await rpc("site_photo_state", {p_key:key,p_claim:true});
    if (!claim?.first) throw Error(waiting);
    body.images = refs;
    upload = true;
  }
  const result = existing ? await woo("PUT", "products/" + id, body) : await woo("POST", "products", body);
  sameProduct(result, id);
  id = result.id;
  if (verify) {
    // Only accept transformed URLs through ordered Woo attachment IDs returned
    // by this write. An unchanged, unrelated pre-existing ID is not evidence.
    let media = state.media;
    if (upload && Array.isArray(result.images) && result.images.length === sources.length &&
      result.images.every((x: Image, i: number) => positive(x?.id) && valid(x.src) &&
        !gallery.some(y => y.id === x.id && y.src !== sources[i].src)) &&
      new Set(result.images.map((x: Image) => x.id)).size === sources.length) {
      media = result.images.map((x: Image) => x.id);
      await rpc("site_photo_state", {p_key:key,p_woo:id,p_media:media});
    }
    const after = await read(id!);
    if (!matches(after, media)) throw Error(waiting);
    if (!media && (upload || state.pending)) {
      await rpc("site_photo_state", {p_key:key,p_woo:id,p_media:after.map(x => x.id)});
    }
  }
  if (!it.woo_id) await rpc("site_set_woo", {p_kind:it.kind,p_id:it.crm_id,p_woo:id});
  return existing ? "updated" : "created";
}
