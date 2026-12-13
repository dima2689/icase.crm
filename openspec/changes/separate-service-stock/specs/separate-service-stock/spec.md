## ADDED Requirements

### Requirement: Independent stock per point
The system SHALL keep distinct retail and service warehouses without changing existing retail balances or posted movements.

#### Scenario: Existing shared point
- **WHEN** the migration runs
- **THEN** the point retains its shop and gets an empty service warehouse

#### Scenario: Creation retry
- **WHEN** a point is created twice with the same ID
- **THEN** there are exactly two distinct warehouses for that point

### Requirement: Service assortment
The service workspace SHALL restrict stock and part lookup to the service warehouse of the relevant point.

#### Scenario: Retail search or scan
- **WHEN** an employee searches for a retail-only item in service
- **THEN** it is absent even for a manager and cannot be picked by code

#### Scenario: Depleted part
- **WHEN** a service part runs out
- **THEN** the employee can request it without using retail stock

### Requirement: Order isolation
The database SHALL reject incorrect repair stock sources and attribute incoming parts to the correct service warehouse.

#### Scenario: Wrong warehouse
- **WHEN** a repair attempts to use a retail or foreign warehouse
- **THEN** the transaction fails without a movement or partial work

#### Scenario: Retail receipt
- **WHEN** a store receives a product ordered for repair
- **THEN** the request stays pending until receipt at the repair warehouse
