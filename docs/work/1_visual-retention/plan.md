# Keep the latest 100 visual updates per project

Status: complete
Owner: Hub maintainer
Created: 2026-12-31
Updated: 2026-12-31

## Problem and outcome

Use one local Hub for progress reviews. Keep the latest 100 visual updates across each project's streams. One before and after comparison takes one slot.

## Scope

Cover CLI and MCP submissions, archive imports and the local viewer. Protect feedback, text records, original project files, deliverables, data and unfinished work. Change no project source folders or database schema.

## Approach

Use Hub's display order for retention. Keep the original record for retry checks. Expose older feedback separately from the current gallery. Check all projects before retiring any stored media or thumbnails. Apply cleanup only after the submission commits and under a writer lock.

## Acceptance criteria

- Count per project across streams. Skip text. Do not let an old archive entry displace live work.
- Preserve both sides of comparisons with notes, shared assets, and unrelated files. Refuse links and changed content.
- Verify the live counts and the surviving media after a dry run and approved cleanup.

## Implementation steps

- Test the cutoff and hazards in isolated libraries.
- Implement the shared submission path, viewer handling and local maintenance command.
- Review the revision, run the gates and verify the approved cleanup.

## Outcome

Hub commit `71cfc7e47bf58180f8af7966a016efe22f97c7c5` passed all 28 tests and the headless desktop and mobile checks. The [review](reviews/0_implementation.md) records two timeouts and the independent source review. The local cleanup retired 81 older visual updates and removed 272 unshared media and thumbnail files. All 222 retained originals, 222 previews, four notes and prior update records matched the checks taken before cleanup. The five projects are registered. No project originals changed.
