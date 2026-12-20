## ADDED Requirements
### Requirement: Warehouse search and receiving
Warehouse search SHALL reflect visible product rows and the primary receipt action SHALL preserve the destination.
#### Scenario: Secondary code
- **WHEN** a user searches for the second IMEI or serial number
- **THEN** the matching item and its stock totals appear
#### Scenario: Receipt
- **WHEN** a user opens receiving from an available warehouse
- **THEN** receiving uses that warehouse without replacing another unfinished receipt
#### Scenario: Draft-only receipt
- **WHEN** an employee can receive but has an explicit posting restriction
- **THEN** the full form allows a draft and neither quick nor full receipt offers posting
#### Scenario: Draft deletion
- **WHEN** a warehouse operator confirms filtered draft removal
- **THEN** only displayed drafts are eligible and a changed status stops the entire operation
#### Scenario: Mixed barcode list
- **WHEN** a pasted list includes unknown non-IMEI codes or conflicting catalog matches
- **THEN** preserve the list for correction before adding products

### Requirement: Return valuation
A restocked non-serialized product SHALL combine its historical receipt cost with current stock at weighted average cost without changing last purchase price.
#### Scenario: Another purchase between sale and return
- **WHEN** two items sold at cost 70.25 return after receiving two at 130.25
- **THEN** cost becomes 100.25 and the original receipt stays unchanged
#### Scenario: Defective unit
- **WHEN** a refund writes off a defective item
- **THEN** available stock and average are unchanged and the loss uses sale cost once

### Requirement: Historical cost review
Cost readers SHALL be able to isolate sales containing goods with no positive cost and remaining sold quantity.
#### Scenario: Partial return
- **WHEN** a zero-cost product has one of two units returned
- **THEN** its receipt remains in review until the second unit is returned

### Requirement: Samsung receiving
The receiver SHALL use a known device or review an editable suggested model without publishing device identifiers.
#### Scenario: Unknown serial
- **WHEN** a new Samsung serial has no match
- **THEN** keep the serial and accept an IMEI, box code or manual model without guessing memory or color

### Requirement: Photo of Samsung label
Receiving SHALL offer camera and file input with local recognition of model, storage, color, IMEI1, IMEI2 and S/N.
#### Scenario: Label review
- **WHEN** a single label is legible
- **THEN** populate empty fields for review without creating a product
#### Scenario: Uncertain input
- **WHEN** results conflict or identifiers are invalid
- **THEN** protect existing edits and indicate that the operator must check the label

### Requirement: iPhone box intake
The receiving form SHALL offer local photo recognition for iPhone model, capacity, color, IMEI, IMEI2 and serial.
#### Scenario: Operator review
- **WHEN** the operator selects an iPhone label
- **THEN** show unambiguous fields for review, preserve manual input and require confirmation before creating a product
