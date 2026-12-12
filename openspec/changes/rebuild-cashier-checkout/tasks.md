## 1. Regression checks

- [x] 1.1 Reproduce payment and receipt field defects in browser tests.
- [x] 1.2 Reproduce checkout blocked by delayed sales history.

## 2. Implementation

- [x] 2.1 Share payment validation across modal feedback and sale confirmation.
- [x] 2.2 Align editable receipt fields with the persisted sale contract.
- [x] 2.3 Load history independently and guard operations that use it.

## 3. Verification

- [x] 3.1 Run browser checkout and cold startup checks, OpenSpec validation and Principal Gate.

## 4. Checkout before other screens

- [x] 4.1 Reproduce the wait with the last script held in Chromium.
- [x] 4.2 Separate checkout code and preserve startup, navigation and recovery.
- [x] 4.3 Verify payment, cold start and shell updates before release.

## 5. Responsive register
- [x] 5.1 Add mobile and desktop browser journeys for catalog, receipt editing and layout switching.
- [x] 5.2 Build two responsive layouts on the shared POS controller and add a reversible preference.
- [x] 5.3 Connect menu, shift, history, discounts, payment and offline states.
- [x] 5.4 Verify responsive layouts, offline access, checkout and release gates.

## 6. Cold search to cart
- [x] 6.1 Reproduce the gap by holding the payment script and checking the visible draft.
- [x] 6.2 Share validated cart additions across startup and full checkout without bypassing payment or inventory checks.
- [x] 6.3 Verify cold mobile and desktop checkout, offline reservations, failed reads and release gates.

## 7. Cold payment
- [x] 7.1 Trace first-load requests and reproduce competition for bandwidth in a browser test.
- [x] 7.2 Defer optional downloads and reduce transfer bytes while keeping session and checkout safeguards.
- [x] 7.3 Verify compressed and ordinary delivery, cold payment, offline startup and release gates.

## 8. One CRM register tab
- [x] 8.1 Cover CRM navigation, former preferences, direct entry, expanded view and offline restart.
- [x] 8.2 Retire the duplicate renderer and integrate the responsive register with shared navigation, styling and offline access.
- [x] 8.3 Verify mobile and desktop register, checkout guards, cache, replay and release checks.

## 9. Restore three workspaces
- [x] 9.1 Reproduce the missing selector and cover permissions and switching on mobile and desktop.
- [x] 9.2 Restore the three labels, URLs, installed app metadata and navigation without dropping an active receipt.
- [x] 9.3 Verify the release build, checkout, offline restrictions and review.
