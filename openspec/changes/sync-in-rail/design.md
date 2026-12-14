## Context
A subscription failure currently shares the main banner with load errors. Navigation contents and the staff card are redrawn on updates.

## Goals / Non-Goals
Keep work stationary and retain manual and automatic reloads. Do not change how the network or offline sales are handled.

## Decisions
Create a dedicated status region after the staff card when subscribing, including on cached shells without a status node. Remove stale controls when replacing a subscription, and guard async feedback with button ownership.

## Risks / Trade-offs
The warning is less visible by design. Verify short and pinned menus, duplicate failures, unrelated errors and recovery.
