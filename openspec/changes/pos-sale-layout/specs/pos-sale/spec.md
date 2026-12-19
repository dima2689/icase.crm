## ADDED Requirements
### Requirement: Sale and checkout
The POS SHALL use the supplied phone and desktop layouts with one shared receipt.
#### Scenario: Phone
- **WHEN** a cashier adds a product and opens the basket
- **THEN** the total and quantity match the receipt and changes reach payment
#### Scenario: Desktop
- **WHEN** a cashier switches catalog modes
- **THEN** the receipt stays visible on wide screens
