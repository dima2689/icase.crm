## ADDED Requirements

### Requirement: Compact sales screen
The catalog SHALL omit PIN setup and routine cache dates and retain actionable offline notices.

#### Scenario: Online shift
- **WHEN** a cashier opens a saved online shift
- **THEN** the catalog reserves no row for setup or cache status and Operations → Sync shows both

#### Scenario: Offline shift
- **WHEN** a cashier restarts offline
- **THEN** the stock timestamp and any required sign-in remain available without a PIN setup prompt

#### Scenario: Compact list
- **WHEN** a cashier uses the list on mobile or desktop
- **THEN** rows use less space and names, prices, search and checkout remain usable
