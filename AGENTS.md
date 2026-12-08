# AGENTS.md - Principal Engineering Rules (icase.crm + Storefront Sync)

## 1. Hybrid Stack & Architecture
- `db/` & `tests/`: PostgreSQL / PLpgSQL migrations, RPCs, triggers, and `fingerprint.prod.md5` schema check.
- `supabase/functions/`: Edge Functions (`site-api`, `site-sync`, webhooks).
- `index.html`, `styles.css`, `js/`, `sw.js`, `manifest*.webmanifest`: Multi-manifest PWA (CRM, POS, Service).
- `openspec/`, `prisma/`, `integrations/nextjs/`: Formal contracts, ORM, and storefront bridge (`icase52.ru` / `cms.icase52.ru` `icase/v1`).

## 2. Mandatory Invariants
- **Money:** Integer minor units (kopeks, `BIGINT`/`INTEGER`) or `NUMERIC(12,2)` only; never `FLOAT` or `parseFloat()`. Use `tabular-nums` in UI.
- **PLpgSQL & RLS:** Pin `SET search_path = public, pg_temp` on every `SECURITY DEFINER` function, keep Supabase `RLS` enabled, and update `fingerprint.prod.md5` on every `db/*.sql` change.
- **Atomic Stock & Cash:** Serialized `IMEI`/`SN` reservation/sale + `CashTransaction` + append-only `TimelineEvent` must run in one ACID transaction checking `IN_STOCK` / matching `RESERVED`.
- **Site <-> CRM Sync:** Upsert leads by unique `(external_source, external_id)` and call `/crm/ack` strictly after DB commit. Preserve `icase52.ru` Bento design (`#B8FF00` lime CTA with `#000000` text, `#4A7A00` olive, modal cart, 5-step Trade-In).
- **PWA `sw.js` & Auth:** Never store auth tokens in `localStorage`. Keep API/RPC `Network-First` and bump `CACHE_VERSION` in `sw.js` whenever `js/`, `styles.css`, or `index.html` changes.
- **Verification:** Run `python3 scripts/principal_gate.py .` before merging.
