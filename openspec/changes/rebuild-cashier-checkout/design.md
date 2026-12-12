## Context

The existing POS route calls the transactional `create_pos_sale` RPC. The backend determines warranty for catalogs and accepts a custom warranty for manual lines.

## Goals / Non-Goals

- Restore search, receipt and payment in the existing cash register, on desktop and mobile.
- Keep the existing sale contract and warehouse and shift validation. Payment methods record confirmed tender, including SBP accepted outside the CRM.

## Decisions

Start historical data separately from transaction data. Guard history-dependent views and cash operations until the balances and histories they use are complete. Calculate payment allocation and change using integer kopecks, converting back to rubles for the sale RPC. Use one validation result for the payment interface and confirmation. Show catalog warranty without editing, and keep manual warranty editable.

## Risks / Trade-offs

A failed history read must surface a retry and keep history-dependent controls unavailable. Browser tests replace the sale request with a controlled response.

## Checkout scripts

Build a dedicated versioned bundle for receipt editing, serial selection and validation. Load it alongside catalog reads. Keep required data, permissions, prices, loyalty and existing sale checks on the critical path. Load the remaining screens in the background and keep active drafts and payment dialogs intact across completion and retries. Keep a single execution of each script and retain previous version bundles across updates.

## Responsive register

Use the shared CRM navigation, header, palette, cards and controls. Keep the catalog and receipt side by side on wide screens and switch between them on phones. Expand the current tab by hiding navigation only, retaining the active draft. Ignore the former layout preference. Keep the direct #pos link, local shift, PIN checks, stock and sync queue. Offline CRM links restore the restricted register only.

## Early draft

Start settings, shifts and local reservations alongside the catalog after authorization. Share one cart, price calculation and serial picker between startup and the full register. Only enable draft edits against the validated local catalog and warehouse. Opening RPC hints alone are insufficient. Do not replay clicks or persist a separate provisional sale. Payment still waits for the transaction data, online and offline validation, and checkout script.

Preload the smaller cart bundle at high priority alongside the payment bundle and the employee check. Execute it first. Retry a failed payment bundle in place when the cashier already has items.

## Payment on a constrained connection

Keep the session gate before requesting register code. Reserve bandwidth for the early cart and payment scripts by postponing Onest and the pilot Montserrat font on register starts. Use the system font during startup. Compress the static CRM responses at the existing proxy with zstd better or gzip 6. Keep API compression unchanged. Precompressed sidecars returned HTTP 206 on the deployed proxy version in a local test, which prevents Cache Storage from installing the shell. Require full HTTP 200 responses for normal GETs and preserve fallback and service worker keys. Compare fresh Chromium contexts with 512 kbit/s downstream, 320 ms latency and controlled API responses. Measure from navigation to an enabled payment after selecting a real draft line and acknowledging an external test payment.

## Restore workspaces
Use the existing service, pos and crm URLs, role filters and menu. Switch in place to retain the active draft and fetch newly required collections. Keep previously loaded data eligible for updates within the same session. Restore authorized workspaces on browser history navigation. Keep direct CRM shortcuts and the separate opt-in pilot. A restored offline register cannot switch into another workspace.
