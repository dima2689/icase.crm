## ADDED Requirements
### Requirement: Consistent repair navigation
The service workspace SHALL keep all three modes reachable from the register.
#### Scenario: Explicit entry
- **WHEN** a user enters service from a different workspace
- **THEN** the complete authorized register opens with no stale search
#### Scenario: Contextual navigation
- **WHEN** a user follows a filtered repair shortcut
- **THEN** its selected status applies
#### Scenario: Repaint
- **WHEN** data refreshes on the home screen
- **THEN** open summaries stay open
#### Scenario: Phone register
- **WHEN** a user opens orders on a phone
- **THEN** selected fields and status controls fit without horizontal scrolling and sorting remains available
