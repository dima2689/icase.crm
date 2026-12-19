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

### Requirement: Repair workspace integrity
The repair workspace SHALL keep customer, device, work items, parts and payment information consistent across supported screen sizes.
#### Scenario: Intake and diagnostics
- **WHEN** an operator changes a matched phone, device, model or part selection
- **THEN** the previous match cannot silently supply stale details or prices
- **AND** changing a field or receiving refreshed data does not erase unrelated unfinished input
#### Scenario: Settlement and inventory
- **WHEN** staff take an advance, issue a device or cancel a repair
- **THEN** only valid amounts are accepted, outstanding requests do not survive cancellation, and stock and payments reflect each operation once
#### Scenario: Mobile and desktop access
- **WHEN** authorized staff search, inspect, edit, check or print a repair
- **THEN** controls remain reachable and the chosen record and documents show consistent data

### Requirement: Customer identity and order drafts
The form SHALL prevent carrying personal details to a different customer and silently losing pending manual lines.
#### Scenario: Another phone
- **WHEN** a matched phone is replaced
- **THEN** the former contact details are removed
#### Scenario: Pending line
- **WHEN** a manual order line is collapsed
- **THEN** the draft remains available and saving requires resolving it

#### Scenario: Another device
- **WHEN** another catalog device replaces the first in a buyout
- **THEN** the device name and automatic sale price follow the selection

### Requirement: Current import preview
An import SHALL invalidate old rows before reading another file.
#### Scenario: Invalid replacement
- **WHEN** a bank statement or CSV is replaced with invalid input
- **THEN** the former rows and their import action disappear
#### Scenario: Toggle payment
- **WHEN** a payment is unchecked
- **THEN** the proposed import totals exclude it

### Requirement: Safe customer and stock changes
The server SHALL retain customers linked to history and allow management to delete unused cards.
#### Scenario: History exists
- **WHEN** a linked customer is deleted
- **THEN** the customer and related rows remain
#### Scenario: Blank financial field
- **WHEN** a user clears a positive price or cost during edits
- **THEN** accidental replacement by zero is prevented
#### Scenario: Insufficient stock
- **WHEN** a user posts an excessive writeoff
- **THEN** stock and movements stay unchanged

### Requirement: Receipt profit
The sale detail and sales list SHALL show the same profit after all linked returns.
#### Scenario: Refund in a later period
- **WHEN** a paid sale is fully refunded later
- **THEN** receipt profit is zero and the original period retains its original profit
