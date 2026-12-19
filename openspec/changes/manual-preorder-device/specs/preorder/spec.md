## ADDED Requirements
### Requirement: Manual device
A seller SHALL be able to preorder an unlisted device.
#### Scenario: First request
- **WHEN** a seller enters a device name and valid order
- **THEN** a serial product and linked preorder are saved together without publishing stock

### Requirement: Additional entry points
Staff SHALL be able to create missing catalog entries from purchasing and receipts and convert unlisted web requests.
#### Scenario: Inquiry retry
- **WHEN** a linked inquiry is submitted again
- **THEN** the existing preorder is returned without a second deposit
#### Scenario: Inbound product
- **WHEN** staff explicitly create an item
- **THEN** its card remains unpublished and the draft receives a line without changing balances
