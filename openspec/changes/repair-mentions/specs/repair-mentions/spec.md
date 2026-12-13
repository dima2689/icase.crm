## ADDED Requirements

### Requirement: Addressed comments
A shared comment SHALL notify each distinct eligible mentioned colleague once, atomically with the comment.
#### Scenario: Retry
- **WHEN** an author retries a comment with repeated mentions
- **THEN** one history entry and one notification per recipient exist
#### Scenario: Private or removed mention
- **WHEN** a comment is private or a mention is removed
- **THEN** no notification is sent for it

### Requirement: Personal inbox
Only the recipient with current repair access SHALL see or acknowledge their notification.
#### Scenario: Open from another workspace
- **WHEN** the employee opens an unread mention on a phone or desktop
- **THEN** the corresponding repair opens directly and the item stays read across reloads
#### Scenario: Revocation
- **WHEN** access is lost or the operator changes
- **THEN** the previous operator's inbox is inaccessible
