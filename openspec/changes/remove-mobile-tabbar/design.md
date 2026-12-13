## Context
Mobile renders navigation on every render and reserves additional bottom space.

## Goals / Non-Goals
Remove repeated navigation while retaining the role-aware rail. Preserve checkout, form controls and desktop navigation.

## Decisions
Remove the tab renderer and configuration. Use the existing menu and scanner handler. Keep device safe areas independently of the navigation. Scroll the whole side menu on short phones so the profile cannot squeeze the links into a single row.

## Risks / Trade-offs
Switches take one extra tap. Check short viewports, expanded POS, hidden navigation, scanning, and checkout in isolated browser sessions.
