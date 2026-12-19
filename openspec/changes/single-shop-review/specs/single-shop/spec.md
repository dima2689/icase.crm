## ADDED Requirements
### Requirement: One active warehouse
The store SHALL keep one active warehouse, with distinct purposes for merchandise and service parts.
#### Scenario: Used warehouse
- **WHEN** a warehouse has references, balances, reservations or history
- **THEN** deletion is refused with specific reasons
#### Scenario: Service inventory
- **WHEN** a part is received
- **THEN** it is available for repairs and excluded from retail and web publication
### Requirement: Shared availability
The register and storefront SHALL use the same available retail quantity.
#### Scenario: Last item held
- **WHEN** an order reserves the last item
- **THEN** no further sale or website order may claim it until released

### Requirement: Received repair parts
The warehouse SHALL reserve received quantities for their open repair and account for installed parts once.
#### Scenario: Another repair tries to consume the last held part
- **WHEN** another repair attempts installation without free stock
- **THEN** the transaction fails and the original repair can install the part
### Requirement: Unified navigation
The staff menu SHALL resolve authorized screens through the existing routes.
#### Scenario: Service context
- **WHEN** the user opens a service parts link
- **THEN** the link preserves the service context and the sidebar continues to offer authorized sections

### Requirement: Product publication
The shared product card SHALL expose the publication choice to stock editors only and distinguish it from confirmation by the external shop.
#### Scenario: Service only
- **WHEN** a caller enables publication of a part without retail membership
- **THEN** the database rejects the change and the item stays off the storefront
### Requirement: Receipt purpose
The receipt SHALL select the authorized zone from the chosen purpose.
#### Scenario: Populated receipt
- **WHEN** the operator has already added lines
- **THEN** the destination cannot be switched silently

### Requirement: Automatic storefront exchange
The system SHALL synchronize published products, prices and available quantities automatically and preserve orders on retry.
#### Scenario: Lost response
- **WHEN** a site retries a committed checkout with the same external key
- **THEN** it receives the existing order and no second reservation
#### Scenario: Delivery failure
- **WHEN** the receiver fails or the worker stops
- **THEN** eligible updates remain recoverable without a manual refresh
