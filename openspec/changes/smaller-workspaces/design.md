## Context
The app has a shared shell, dedicated till views, and dialogs outside the main container.
## Goals / Non-Goals
Expose more content without affecting input behavior, scrolling, print or offline logic. No alternative UI or scale setting.
## Decisions
Reduce typography and spacing in component rules and shared screen tokens. Retain at least 16px editable text on phones and existing mobile tap targets. Compare the same synthetic records before and after, and exercise narrow and wide dialogs.
## Risks / Trade-offs
Smaller controls can clip text and hide focus rings. Check long names, amounts, action footers, keyboard heights and responsive breakpoints. Revise both cache references together.
