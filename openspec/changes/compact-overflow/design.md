## Context
CRM, service and POS share the PWA shell. Several components switch layout independently.
## Goals / Non-Goals
Prevent accidental overlap and loss of text or controls. Keep intentional scrolling and print layout.
## Decisions
Use the existing isolated Chromium harness, synthetic records, long strings, large amounts and portrait, landscape and desktop viewports. Confirm findings using geometry and screenshots. Prefer component fixes, preserving keyboard scrolling.
## Risks / Trade-offs
Text wrapping adds height. Recheck dense displays and short screen reachability including POS checkout. Exclude intentional overlays and nested scrolling from collision checks.
