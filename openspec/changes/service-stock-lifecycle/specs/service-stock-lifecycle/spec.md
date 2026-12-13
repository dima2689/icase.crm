## ADDED Requirements

### Requirement: Posting and reversal
The database SHALL change service stock only for valid documents and maintain the correct repair request state.

#### Scenario: Partial delivery and cancellation
- **WHEN** two documents together fulfil a pending request and the latest delivery is reversed before installation
- **THEN** the request becomes pending again and the warehouse reflects only the remaining delivery

#### Scenario: Invalid transfer
- **WHEN** the source and destination are identical or the source has insufficient stock
- **THEN** neither warehouse nor the request changes

### Requirement: Service part lifecycle
The system SHALL use server costs, honour the order's warehouse, and prevent duplicate, closed-order and invalid operations.

#### Scenario: Repeated installation
- **WHEN** a technician retries the same installation without access to purchase prices
- **THEN** exactly one unit leaves service and its correct cost is recorded privately

#### Scenario: Return and cancellation
- **WHEN** a part is returned and then the repair cancelled
- **THEN** the source receives the part once and retail stock stays unchanged

#### Scenario: Mobile and desktop
- **WHEN** staff open receipt, transfer and repair forms
- **THEN** the expected warehouse is selected and ineligible devices cannot be picked for service

#### Scenario: Purchase order reconciliation
- **WHEN** a service receipt from a supplier order is cancelled
- **THEN** received quantities and status reflect posted deliveries and the previous cost is restored for a new priced receipt
- **AND** the system rejects cancellation that would overwrite newer purchasing data
