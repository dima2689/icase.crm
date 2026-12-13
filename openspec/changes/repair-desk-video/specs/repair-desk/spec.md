## ADDED Requirements

### Requirement: Repair overview
The service workspace SHALL show live repair metrics and shortcuts without changing the other workspaces.
#### Scenario: Order lookup
- **WHEN** a user selects a status, master or date group and then an order
- **THEN** a summary opens above the filtered results with actions for that order and closing it preserves the list
#### Scenario: Search and register
- **WHEN** a user opens search by keyboard or pointer
- **THEN** they can find orders, customers, parts and commands, reopen recent orders and switch to the register or board
#### Scenario: Device categories
- **WHEN** a repair appears in results, the register or details
- **THEN** a device-specific icon represents the device or a tools icon is used as fallback

### Requirement: Repair comments
Staff SHALL be able to add comments to a repair without losing the form content.
#### Scenario: Private note
- **WHEN** an authorized employee marks a note as private
- **THEN** only that employee and the owner can read it and the text never enters public history
#### Scenario: Session change
- **WHEN** the operator changes or signs out
- **THEN** any open discussion closes and a pending response cannot display the previous operator's notes
#### Scenario: Closed repairs
- **WHEN** a seller or technician retries an acknowledged private comment after closure
- **THEN** an exact retry succeeds without a duplicate and a new write is rejected
#### Scenario: Team note
- **WHEN** a shared comment is submitted
- **THEN** the order history and comment view display the new entry
