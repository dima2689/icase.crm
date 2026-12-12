## ADDED Requirements

### Requirement: Checkout readiness
The register SHALL enable adding an in-stock product and opening payment once the active warehouse, catalog, configuration, shift and customer data are ready. The register SHALL guard actions that depend on sales and return history until that data is ready.

#### Scenario: History response is delayed
- **WHEN** sales history is pending and transaction data are available
- **THEN** the cashier can search for an available product, add it to the receipt and choose a valid payment method
- **AND** history-dependent figures and actions show a loading or retry state

#### Scenario: Other CRM screens load slowly
- **WHEN** the last CRM script is delayed and the checkout code and transaction data are ready
- **THEN** the cashier can add the search result and open payment for the exact total
- **AND** completion of the remaining scripts preserves the draft and payment dialog

### Requirement: Validated payment and receipt fields
The register SHALL confirm a sale only when its allocation matches the amount due to the kopeck and the declared cash tender covers the cash portion. It SHALL show the catalog warranty as read-only and send edited warranty for manual lines to the server.

#### Scenario: Mixed payment includes insufficient received cash
- **WHEN** the allocation matches the amount due but the cashier enters less cash than the cash allocation
- **THEN** the register displays the shortfall and does not send the sale request
- **AND** entering sufficient cash displays change and enables confirmation

#### Scenario: Warranty in the receipt
- **WHEN** the receipt has catalog and manual lines
- **THEN** the catalog line displays its configured warranty and the manual line accepts a warranty in whole months

### Requirement: One register tab
The CRM SHALL show a single responsive register for authorized users in the navigation and on direct entry, regardless of stored layout choices.

#### Scenario: Changing tabs and expanding the register
- **WHEN** a cashier adds goods, adjusts discounts, expands and restores the screen and visits a different tab
- **THEN** returning to the register keeps the same receipt and amount
- **AND** there is no alternate checkout selector

#### Scenario: CRM tab restarted offline
- **WHEN** a cashier reopens the CRM register tab offline with an eligible saved shift
- **THEN** the same cashier screen is restored with only authorized offline operations and queued sales survive reconnect
- **AND** successful reauthorization restores the explicit or saved CRM workspace

#### Scenario: Online access revoked
- **WHEN** the server denies staff access or requires a password change
- **THEN** a subsequent offline restart cannot reopen the previous shift even with a cached session

#### Scenario: Short landscape window
- **WHEN** a cashier rotates a phone to landscape
- **THEN** products and receipt actions remain reachable by scrolling

#### Scenario: Touch and desktop sale
- **WHEN** the cashier browses categories, tiles, favorites or all items and selects an item
- **THEN** the register enforces inventory and serial restrictions, shows the adjusted total and offers existing payment methods
- **AND** the menu exposes shift, history, returns and local synchronization according to permissions

#### Scenario: Fractional discount
- **WHEN** the cashier enters a 2.5 percent discount on a receipt of 900 rubles
- **THEN** the preview and shared checkout use the same total of 877 rubles and 50 kopecks

### Requirement: Draft before the payment script
An authorized cashier SHALL be able to add a verified in-stock search result without waiting for the payment script. The draft SHALL preserve its lines, serial numbers and total when the full checkout becomes ready.

#### Scenario: Payment script stalled on a cold connection
- **WHEN** the register has confirmed catalog, warehouse, local reservations, settings and shifts while the checkout script is held
- **THEN** a tap or exact barcode adds a line and displays the total without another request
- **AND** duplicate serials and quantities above available stock remain blocked
- **AND** no sale is sent and payment is unavailable until all mandatory checks are ready

#### Scenario: Payment bundle unavailable twice
- **WHEN** the payment bundle fails on the first load and automatic retry with items already in the draft
- **THEN** the cashier can retry in place, including when opening the seller's default workspace
- **AND** confirming after recovery submits the unchanged lines once and clears the draft on acknowledgment

### Requirement: Prioritize payment over optional downloads
A cold register SHALL let the cashier reach payment independently of the external font and SHALL retain all session, inventory, shift and tender checks.

#### Scenario: Opening a direct register link
- **WHEN** a signed-in cashier opens the register while the payment bundle is pending
- **THEN** optional typography does not consume the checkout connection
- **AND** after checkout initializes, the font may load without blocking receipt editing or payment

#### Scenario: Static release variants
- **WHEN** a client requests a startup asset with compression enabled
- **THEN** it receives HTTP 200 and its decoded bytes match the original versioned file
- **AND** the same URL works without compression and from the offline shell

### Requirement: Three workspace choices
The standard workspace switcher SHALL show Ремонт, Касса and CRM in that order, restricted to authorized choices.
#### Scenario: Return to a draft
- **WHEN** a cashier moves between these workspaces and returns to Касса
- **THEN** the selected workspace, URL, title and home screen agree, the draft remains and the receipt can be paid
#### Scenario: Restricted access
- **WHEN** an employee lacks a permission or opens a restored register offline
- **THEN** the switcher cannot grant access to the restricted workspace
