# Use a single Hub gallery across projects

Status: active
Owner: Hub coordinator
Created: 2027-01-01
Updated: 2027-01-01

## Problem and outcome

The owner wants project updates together in one local review desk, with a clear indication of which update is newest.

## Scope

Cover local project registrations, active instructions, progress entry points and the Hub viewer. Preserve product viewers, test evidence, archived work, deliveries and unrelated changes.

## Approach

Reuse IDs and register actual checkouts. Keep each project outside the library. Check earlier captures before replacing progress pages with local links. Keep the current selection when submissions arrive and make it easy to jump to the first result.

## Acceptance criteria

- Check the project list against the fleet census and the stored files against the review records.
- Verify local gallery links and instructions, including tools that could recreate an old gallery.
- Exercise newest-first navigation, filters and feedback at desktop and phone widths.

## Implementation steps

- Two read-only audits cover existing galleries and the remaining checkouts. The Hub coordinator owns edits, ingestion and final checks.
- Review the changes independently, run the gates and verify the local server and process cleanup.

## Outcome

Migration in progress.
