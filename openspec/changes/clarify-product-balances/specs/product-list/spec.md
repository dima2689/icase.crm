## ADDED Requirements
### Requirement: Product list quantities
The list SHALL distinguish free and reserved units in the current selection.
#### Scenario: Stock has reservations
- **WHEN** a product has reservations
- **THEN** show free and reserved quantities matching its detail without changing stock

### Requirement: Search eligibility
Product search SHALL match only available-to-view stocked and reserved units in scope.
#### Scenario: Warehouse selected
- **WHEN** an identifier belongs to another warehouse
- **THEN** the product is not matched through that identifier
