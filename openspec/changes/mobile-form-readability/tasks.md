## 1. UI
- [x] 1.1 Reproduce long forms, check scroll and viewport constraints
- [x] 1.2 Fix modal, product entry and till ergonomics
## 2. Verification
- [x] 2.1 Inspect desktop and mobile screens, run regression tests and review

## 3. Field alignment
- [x] 3.1 Measure initial offsets
- [x] 3.2 Align rows and gaps
- [x] 3.3 Verify across workspaces

v212 local verification on synthetic data. Original price/date offset 22px, corrected to 0px. Run python3 tests/ui/form_fields.py, python3 tests/ui/mobile_readability.py and python3 tests/ui/dialog_audit.py with Chrome and Playwright. Alignment passed in packaged UI at 320, 390, 768 and 1440. Dialog audit ran 936 checks at six sizes, with zero issues reported. No production writes.
