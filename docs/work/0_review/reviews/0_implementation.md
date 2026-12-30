# Review 0: implementation

## Target

Project storage and MCP transport at `14605c36ef3ba1cf87b7ee773aab6ab41e1ac185`.

## Reviewers and coverage

An independent code reviewer traced project registration, media ingestion, retries, project selection, timing and the feedback contract. The web viewer was outside the review.

## Reports

The reviewer found overlapping project roots, archive ordering that could favor missing dates and feedback without enough detail to locate the observed revision. A legitimate hidden capture folder was inaccessible. A media extension or a short header could also mask a damaged file.

## Findings and disposition

Changes `52af649` and `b2d91be` separate the project directories, prioritize known dates, support the capture directory, return the observed revisions and test media containers before recording them. Decoding still depends on the browser.

## Verification

The storage, media and MCP checks passed as part of the 16 tests at `dbc736a`. Verification included interruption, retries, two writers and a real stdio connection.

## Round outcome

Proceed with the local pilot on trusted machines. A project registration sets the scope of this interface. It cannot restrict a process that already has filesystem access.
