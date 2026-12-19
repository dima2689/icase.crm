## ADDED Requirements

### Requirement: Mobile form readability
Dialogs SHALL provide an opaque background and keep labels, values and actions reachable throughout scrolling and viewport changes.
#### Scenario: Product entry
- **WHEN** the user scrolls from the name to pricing and opening stock
- **THEN** the underlying page cannot show through, controls fit and the selected category remains clear
#### Scenario: Compact screens
- **WHEN** the viewport shrinks or the user opens a long order
- **THEN** fields and actions are reachable without horizontal scrolling

### Requirement: Till readability
The till SHALL separate inventory information from prices and group operations without changing their actions.
#### Scenario: Long product metadata
- **WHEN** a product has a long name and code
- **THEN** price, favorite and stock remain accessible and the customer can still be served
#### Scenario: Realtime interruption
- **WHEN** automatic updates stop
- **THEN** a compact warning offers manual refresh and stays until automatic updates resume unless a higher priority error takes its place

### Requirement: Aligned form controls
Paired controls SHALL have aligned top and bottom edges and maintain readable labels.
#### Scenario: Ordering or receiving on desktop
- **WHEN** date shortcuts or barcode actions accompany a field
- **THEN** the input aligns with its neighbour regardless of shortcut height
#### Scenario: Phone
- **WHEN** fields stack
- **THEN** inputs share page gutters and scanner actions remain reachable
