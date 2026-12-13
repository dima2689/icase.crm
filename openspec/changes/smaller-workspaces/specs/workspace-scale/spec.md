## ADDED Requirements
### Requirement: Smaller workspace UI
The application SHALL show more content using smaller type and spacing in all three workspaces while retaining usable touch controls.
#### Scenario: Register catalog
- **WHEN** the cashier displays a regular single-line product in list mode on mobile or desktop
- **THEN** its row is at most 56 CSS pixels high with a name up to 13px and a price up to 14px, and longer names can wrap.
#### Scenario: CRM and service
- **WHEN** an employee opens a dashboard, order list or intake dialog
- **THEN** section and intake gaps are at most 12px, main titles at most 18px and order row vertical padding at most 9px.
#### Scenario: Mobile forms
- **WHEN** the user edits a form on a phone
- **THEN** editable text remains at least 16px and primary actions and inputs retain 44px touch height without horizontal page overflow.
