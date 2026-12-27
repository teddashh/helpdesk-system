# Helpdesk Helper interface

## Visual theme

Keep the navigation and actions stable while staff move between support and inventory. Use a white header with five personal and team views, an understated navigation rail and a compact command bar. The active view has a brand-colored underline. Keep read state visible in the title weight and label status beside its vertical rule. Dense tables keep the asset tag, assignee and action in view.

## Palette

Use the tokens in style.css. Ink #182939, muted #566878, canvas #eef2f6, surface #fff, navigation #fafafa, action #0665b5 and border #d6dfe7. Use red for errors and overdue work, green for success and amber for pending work or private notes. Print the state in text.

## Typography

Use Segoe UI, system sans and the local Traditional Chinese fallback. The main title uses 24 px, section titles 17 px, body text 14 px and labels 12 px. Use tabular numerals for counts.

## Controls

One filled primary action per context. Use icons with labels. Give icon buttons accessible names, visible focus rings and keyboard activation. Show validation errors in place. Display the author and time with each contribution.

## Layout

Use a 4 px spacing unit. Keep list views wide and group edits in a single column on phones. Ticket conversations have a secondary properties panel. The asset view separates assignments, history and associated tickets.

## Elevation

Use one-pixel dividers between records. Reserve shadows for dialogs and navigation drawers.

## Guardrails

Keep actions next to the relevant record. Never decorate an empty list with invented data. Distinguish a private note in both the editor and conversation.

## Responsive behavior

Below 960 px, collapse navigation to a drawer. On phones use full-width forms, 16 px inputs, 44 px tap targets and scoped scrolling for wide tables.

## Extending the UI

Start new lists with the shared toolbar and table. Use the shared dialog for a short edit and a full page for detailed records. Reuse the status badges and field labels.
