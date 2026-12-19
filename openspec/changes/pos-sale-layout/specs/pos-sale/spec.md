## ADDED Requirements
### Requirement: Sale and checkout
The POS SHALL use the supplied phone and desktop layouts with one shared receipt.
#### Scenario: Phone
- **WHEN** a cashier adds a product and opens the basket
- **THEN** the total and quantity match the receipt and changes reach payment
#### Scenario: Desktop
- **WHEN** a cashier switches catalog modes
- **THEN** the receipt stays visible on wide screens

### Requirement: Register scope
The register SHALL omit repair shortcuts and repair prompts without changing financial totals or global CRM permissions.
#### Scenario: Operations
- **WHEN** an owner opens register operations
- **THEN** the drawer shows sales and shift controls without repair links, and global navigation remains accessible
#### Scenario: Receipt tools
- **WHEN** the cashier opens a phone receipt
- **THEN** the total is prominent and the receipt title opens secondary actions
