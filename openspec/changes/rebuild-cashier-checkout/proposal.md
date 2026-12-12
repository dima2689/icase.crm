## Why

The register waits for sales history before the cashier can add a product, accepts cash shortfalls, and offers warranty changes that the server ignores for catalog products.

## What Changes

- Make checkout available once the catalog, configuration, shift and customer data are ready, while sales history loads independently.
- Validate payment and change in kopecks and show when the sale can be confirmed.
- Align receipt fields with the sale API and cover the cashier journey with browser regression tests.

## Capabilities

### New Capabilities

- `cashier-checkout`: readiness, receipt editing and payment confirmation for the register.

### Modified Capabilities

None.

## Follow-up on slow networks

A cold checkout still waits for the scripts of unrelated screens for about 8.5 seconds after a search result appears. Prioritize the checkout scripts and allow payment while the remaining screens load.

## Register layouts

Expose a single responsive register tab in CRM. Use the same screen for direct links, the seller workspace, pilot and offline restore. Replace layout switching with an optional expanded view.

## First search result

Allow adding a stock-checked result during cold startup, even when the remaining checkout script takes several seconds to arrive. Keep the existing payment gate.

## Cold payment

Reduce the elapsed time from opening the register with no cache to a usable payment confirmation on constrained connections, on narrow and wide screens.

Restore the three standard workspace choices Ремонт, Касса and CRM. Keep a single responsive checkout, current permissions and offline recovery.
