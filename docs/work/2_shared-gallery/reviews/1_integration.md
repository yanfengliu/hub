# Review 1: integration

## Target

Hub `86747b6338d3a5ba14054bfeccd689dfd574111a` against `4322ee2353d82f1ed2b3fa6b446be5a9fff2e84a`, the shared rules and the two project adapters. The matching changes are in Fleet `7bf36ca1454d1abf9f2cc11044f28f2889766482`, SF `2961b2314a53e6bea8507e58b5e800db7116c159745c4a4697aac1e0e1dccb7c` and Airport `a14e135e5a3b8f3b93ac2fef343905cec5bcd418` (`tools/visual/gallery.mjs`). The [next round](2_integration.md) covers the Airport evidence check.

## Reviewers and coverage

An independent read-only reviewer checked the exact Hub revision and the companion source files after the CLI timeouts. The coordinator ran the tests.

## Reports

The reviewer approved the implementation. Folder reuse and collision checks run inside the write transaction in `src/store.mjs` lines 122–143. The project picker includes empty projects and the strip identifies the first item in `web/desk.js` lines 73–98 and `web/review.js` lines 94–116. Existing ordering and feedback protection in `src/retention.mjs` lines 5–27 remain intact. Both project commands preserve source evidence.

## Findings and disposition

F0 was an optional improvement. Reuse the date formatter across thumbnails. Accepted and checked in the [follow-up](2_integration.md).

## Verification

The coordinator checked concurrent registrations through the existing transaction boundary, ran 29 tests and exercised the desktop and phone controls, including 50 empty projects. The existing publication check in one project still expected its former page. The follow-up covers that repair.

## Round outcome

Approved with one optional performance improvement. The independent review covered source code only.
