# Use a single Hub gallery across projects

Status: blocked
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

The local migration is complete. Hub `047c68b6917b504e11d7d0f532656f26978b316c` and Fleet `7bf36ca1454d1abf9f2cc11044f28f2889766482` cover one registered folder per project, the shared submission rule and newest-first navigation. All 46 local checkouts read the rule. Forbidden City submitted new studies. Garden stays in Scenes.

The migration added 57 standard museum views and three Airport comparisons. All 15 legacy links opened the intended project. All 46 picker selections worked. The check verified 1,046 distinct original files by size and hash, the 100-study limit and the retained feedback references. [Desktop comparison](http://127.0.0.1:4810/?project=hub#review/hub/shared-desk-1920) and [phone comparison](http://127.0.0.1:4810/?project=hub#review/hub/shared-desk-390) are available on this machine.

Hub passed 29 automated tests and its desktop and phone browser checks. A separate 4,600-entry test used one shared image to exercise filtering and navigation. Fleet passed 650 tests with one platform skip. Both review CLIs timed out. The [independent review](reviews/1_integration.md) and [repair check](reviews/2_integration.md) approved the code. Hub pins worked. The disappearing cursor in the native browser annotation overlay remains unverified.

The SF build and local evidence check passed. Airport passed type checking, build, dependency audit and all 39 gallery and cleanup tests. Its full suite reported eight failures during concurrent edits. An isolated rerun on Airport `260a716afa1b7289fda54752b8ec9377b6e2aa51` plus the migration files passed 85 of 86 tests. Only the arrivals curb rendering check exceeded its 180-second limit. Its imports do not include the changed gallery tools.

The local viewer remains available on loopback port 4810. Publication is pending explicit approval for the GitHub update. Keep other projects' concurrent changes local.
