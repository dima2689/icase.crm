## ADDED Requirements
### Requirement: Live update warning
The client SHALL display interrupted live update status and a manual reload action only at the bottom of the workspace side menu.

#### Scenario: Interrupted updates
- **WHEN** an active subscription disconnects or times out repeatedly
- **THEN** one manual reload action is available below the staff card and the main banner remains unchanged

#### Scenario: Reconnection
- **WHEN** the subscription reconnects
- **THEN** the warning disappears and the application refreshes missed data without dismissing unrelated errors
