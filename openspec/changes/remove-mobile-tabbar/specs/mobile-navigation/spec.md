## ADDED Requirements
### Requirement: Mobile workspace navigation
The application SHALL expose permitted destinations via the upper menu without rendering a bottom navigation bar or reserving space for it.

#### Scenario: Mobile workspaces
- **WHEN** CRM, service or POS opens on a phone
- **THEN** the top menu provides navigation and scanning and content uses the freed space with the device safe area preserved

#### Scenario: Checkout
- **WHEN** a cashier adds a product on a phone
- **THEN** the cart and payment actions remain reachable
