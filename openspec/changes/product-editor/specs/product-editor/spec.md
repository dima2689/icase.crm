## ADDED Requirements
### Requirement: Product editor
The editor SHALL preserve editable fields and distinguish product creation from opening stock.
#### Scenario: Receipt response lost
- **WHEN** a user retries an interrupted opening receipt
- **THEN** check for the original document before posting, without inserting a second product
