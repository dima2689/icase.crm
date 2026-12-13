## 1. Reproduction
- [x] 1.1 Inspect all workspace routes and dialog scenarios with stress data.
- [x] 1.2 Capture regressions with failing checks.
## 2. Fixes
- [x] 2.1 Fix verified collisions and clipping, retain compact layout and update cache.
## 3. Verification
- [x] 3.1 Recheck layouts and workflows on phone and desktop.
- [x] 3.2 Review, validate OpenSpec and run project gate.

## Evidence
- Before the fix at 320px a 274px repair summary had 510px of content and the warehouse summary had 252px of text in 54px. At 360px the preorder amount labels collided. At 390px a notice after modal close covered the receipt. Reproduced these with isolated records.
- Fixed wrapping and narrow card layout, scrollable catalog search, placement of batch actions and POS notice lifecycle. Review also identified a collapsed register with a long message at 390 × 320. The test now clicks through to the receipt at that size.
- Passed workspace_layout with 19 CRM and 6 service screens plus 62 tabs at six widths, compact_geometry at six viewport sizes, mobile_readability, dialog_audit with 157 scenarios at six viewport sizes, pos_workflows, cashier_checkout and Node tests. No print templates or business operations changed.
