## ADDED Requirements

### Requirement: Usable workspace dialogs
The application SHALL keep fields, dialog titles and actions accessible in CRM, service and checkout on narrow and wide screens.

#### Scenario: Long form
- **WHEN** a user navigates a form on a phone or desktop
- **THEN** fields and actions are reachable without page overflow, including with reduced viewport height

#### Scenario: Dialog navigation
- **WHEN** the operator opens and dismisses a dialog or an embedded picker
- **THEN** the active layer has an accessible name and closing a picker preserves the containing form

#### Scenario: Product selection in a preorder
- **WHEN** a user replaces the selected item in a preorder
- **THEN** the selected product's price replaces the previous item's price, other customer fields survive, and a manually edited price on the same item remains available for saving

#### Scenario: Document preview
- **WHEN** a user opens a print preview above a form
- **THEN** keyboard navigation stays in the preview, blocked popup feedback is visible there and closing restores focus without losing the underlying draft
