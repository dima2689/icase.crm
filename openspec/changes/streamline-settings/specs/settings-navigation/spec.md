## ADDED Requirements
### Requirement: Settings navigation
Settings SHALL render only permitted sections and support narrow screens.
#### Scenario: Section is unavailable
- **WHEN** a manager opens the owner-only staff section
- **THEN** staff content is not rendered
### Requirement: Safe changes
The store form SHALL preserve pending changes when switching sections and keep unrelated settings intact.
#### Scenario: Return to shop
- **WHEN** a user leaves the shop tab with edits and returns
- **THEN** unsaved inputs are still present and saving does not write receipt text
