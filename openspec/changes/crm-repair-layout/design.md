## Context
The shell composes a sticky header, view controls, dynamic tables and modal forms. Some workspace rules override common styles.
## Goals / Non-Goals
Make filters, labels, actions and records readable on phones and desktops. Preserve accounting, POS and print layouts.
## Decisions
Use existing CSS and view hooks, scoped overrides for specialized pages. Inspect rendered layouts and measure actual bounds. Keep scrolling local to intentionally wide content.
## Risks / Trade-offs
Bigger targets take more space. Check narrow widths, tablet breakpoints, long names, keyboard height, desktop density and route changes.
