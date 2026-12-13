## ADDED Requirements
### Requirement: Readable compact content
The application SHALL keep essential text, amounts and actions readable and reachable without overlap in CRM, repairs and POS.
#### Scenario: Long data on narrow screens
- **WHEN** a user opens a record containing a long unbroken name or large amount
- **THEN** values stay within their content area and do not obscure adjacent text or actions.
#### Scenario: Reduced height
- **WHEN** a user works in landscape or with reduced visible height
- **THEN** the user can scroll to the remaining content and reach the primary action.
