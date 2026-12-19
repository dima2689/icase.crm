## ADDED Requirements
### Requirement: Employee access
The owner SHALL be able to restrict individual actions and hide sections within the assigned role.
#### Scenario: Denied operation
- **WHEN** an employee tries to perform a prohibited transaction
- **THEN** the database rejects it even if the UI is bypassed
#### Scenario: Hidden section
- **WHEN** an employee navigates to a hidden view
- **THEN** the CRM opens an allowed view instead

### Requirement: First login
Employee creation SHALL assign individual restrictions before the first session can use the CRM.
#### Scenario: Temporary password
- **WHEN** a new employee signs in using the temporary password
- **THEN** they must change it before working and receive only the assigned role and restricted navigation
