## ADDED Requirements

### Requirement: Resolve ambiguous online sales
The register SHALL never transfer a pending sale key to another receipt or shift.

#### Scenario: No recorded sale
- **WHEN** a lookup returns null after a restart
- **THEN** block checkout until explicit reconciliation atomically closes the key or returns the actual sale
- **AND** a subsequent sale uses a fresh key
