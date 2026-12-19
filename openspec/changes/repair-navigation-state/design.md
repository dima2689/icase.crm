## Context
0c13a2a starts at the register.
## Goals / Non-Goals
Keep order IDs, permissions and document flow unchanged.
## Decisions
Use one tab renderer, standard rail and explicit reset on fresh workspace selection. Preserve status shortcuts and internal Back.
## Risks / Trade-offs
Test narrow screens and long orders. Check panel state across renders.

## Phone layout
Use the existing permission-filtered order rows and stored column choices. Below and including 800px, wrap fields inside the row. Move column sorting into the existing manager/date popover. Keep opening, export, and desktop table on the same row IDs. The primary navigation stays the standard service rail.

## Release boundary
Local branch only. No push or deployment requested for this change.
