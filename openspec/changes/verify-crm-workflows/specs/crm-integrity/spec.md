## ADDED Requirements
### Requirement: Navigable CRM
The application SHALL render each permitted navigation destination without runtime errors.
#### Scenario: Desktop and mobile
- **WHEN** the employee visits each available view
- **THEN** the expected view and actions are available with no page overflow

### Requirement: Precise settlements
CRM SHALL preserve kopeks and reject mismatched payment totals.
#### Scenario: Split and partial payments
- **WHEN** a repair, preorder or online order has a fractional balance
- **THEN** the displayed and submitted amounts agree with the balance and even a one-kopek difference prevents completion

### Requirement: Purchase order integrity
Purchasing SHALL save complete documents or retain the original state.
#### Scenario: Failed edit
- **WHEN** an invalid line or a write failure occurs
- **THEN** the prior draft and lines remain intact and no fractional quantity is rounded

### Requirement: Related customer records
Merging clients SHALL keep related tasks, orders, repairs, requests, debt and bonus entries attached to the surviving customer.
#### Scenario: Duplicate profile
- **WHEN** two existing customers are merged
- **THEN** linked records use the surviving profile and repeated merging does not introduce a cycle

### Requirement: Receiving
Stock documents SHALL keep header, products, lines and posting consistent on failure.
#### Scenario: Invalid receipt
- **WHEN** a supplier invoice differs by one kopek or contains fractional quantities
- **THEN** show the discrepancy and reject fractional units
- **AND** a failed posting preserves the original draft and stock

#### Scenario: Lost response
- **WHEN** the same new receipt or purchase form is resubmitted after a committed request
- **THEN** the same request ID prevents a duplicate document, stock movement or payment and the user can inspect the saved record

### Requirement: Repair issue summary
The repair issue screen SHALL distinguish an estimate, an approved price and a warranty case without assuming the absence of itemised work means free service.
#### Scenario: Repairs without itemised lines
- **WHEN** a repair has only an estimate or approved price
- **THEN** the summary identifies that price source and the payment section shows the remaining balance
- **AND** warranty wording appears only for a warranty repair and never promises free service when the amount changes
