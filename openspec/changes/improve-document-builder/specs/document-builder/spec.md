## ADDED Requirements
### Requirement: Consistent document identity
Documents SHALL preserve recorded identifiers and show available linked IMEI, IMEI 2 and serial numbers.
#### Scenario: Sale and warranty
- **WHEN** a serialized sale is printed
- **THEN** receipt and warranty identify the same unit
### Requirement: Safe preview
The editor SHALL use sample records and retain unsaved edits when switching forms.
#### Scenario: Switch forms
- **WHEN** the user returns to a modified form
- **THEN** its draft remains available without writing settings
