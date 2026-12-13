## 1. Baseline
- [x] 1.1 Measure the three workspaces and dialogs on mobile and desktop.
- [x] 1.2 Reproduce excess size with tighter regression checks.
## 2. Implementation
- [x] 2.1 Compact shared screens, till, repairs and forms and update PWA shell.
## 3. Verification
- [x] 3.1 Compare measurements and exercise responsive screens and dialogs.
- [x] 3.2 Review changes and run project and OpenSpec checks.

## Evidence
- Chromium at 390 × 860, same synthetic records. Catalog row 64 → 50px, order card 220 → 189px and dashboard tiles 373 → 326px. At 1440 × 860 the respective measurements are 64 → 50px, 70 → 61px and 207 → 170px.
- Workspace layout, mobile readability, dialog audit (157 scenarios at six viewport sizes), register workflows and checkout passed. Reviewed the CRM to checkout transition and kept the dialog spacing scope isolated.
- Node regression tests, principal gate and strict OpenSpec validation passed.
