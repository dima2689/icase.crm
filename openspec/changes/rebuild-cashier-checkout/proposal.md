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
