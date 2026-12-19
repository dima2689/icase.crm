## ADDED Requirements
### Requirement: Reach authorized workspaces
The register SHALL provide direct access to permitted workspaces without completing a sale.
#### Scenario: Sale in progress
- **WHEN** a cashier switches workspace from operations and returns
- **THEN** the current receipt is unchanged and no modal blocks the new workspace
#### Scenario: Small screen
- **WHEN** the menu icon is pressed in the mobile catalog
- **THEN** the sidebar opens directly
#### Scenario: Offline restoration
- **WHEN** the cashier has only a restored session
- **THEN** no shortcuts to other workspaces appear

### Requirement: Unified register sidebar
The register SHALL expose one sidebar from the catalog and receipt without a separate operations drawer.
#### Scenario: Receipt editing
- **WHEN** a cashier opens the receipt
- **THEN** its actions are visible directly and the same sidebar opens from the header
