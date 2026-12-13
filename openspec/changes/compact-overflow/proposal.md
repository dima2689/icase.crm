## Why
The reduced UI has to fit long product names, order data and amounts at phone and desktop widths. Existing checks mainly cover control sizes and outer containers.
## What Changes
- Measure rendered text, neighboring controls and accessible scroll regions on responsive layouts.
- Fix reproduced clipping or collisions while keeping compact spacing and existing tap sizes.
## Capabilities
### New Capabilities
- `compact-geometry` — regression coverage for compact content.
### Modified Capabilities
None.
## Impact
Screen CSS, UI tests and shell asset revision. No changes to stored business data.
