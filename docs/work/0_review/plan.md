# A single place to review a build

Status: active
Owner: Hub maintainer
Created: 2026-12-30
Updated: 2026-12-30

## Problem and outcome

The owner wants one local interface for review and steering across game projects. Each team should be able to submit a change through the same MCP tools while keeping its own checks and publishing process.

## Scope

Public code must be usable without access to the author's machine. Keep local review data out of version control and the public repository. Run the tests from a fresh checkout before delivery. The pilot covers still images, clips, reviewer comments, an agent inbox and import of earlier work. The owner keeps control of releases and of closing feedback.

## Approach

Use explicit project registration and a local data store. Test two writers, interrupted submissions, retries, missing files, old links, input validation and restart. Check the same submission through the real MCP transport and the browser. Then bring in other galleries one at a time and leave the original tools usable.

## Acceptance criteria

Start with one real gallery. A pair must take one slot. The reviewer can hold the pointer still and alternate the two images without the controls or framing moving. A note belongs to a specific revision and side even after new submissions arrive. Verify this in Chrome with a pointer, keyboard and different viewport sizes.

## Implementation steps

- [x] Register independent project folders and add the command line and MCP transports.
- [x] Verify comments, revisions, comparison and feedback in the browser.
- [x] Import a first group of studies and check the captions against their sources.
- [ ] Complete a review cycle on a live update, check the mobile comparison when scrolled and confirm the public checkout works in isolation.

## Outcome

The first browser and MCP checks passed on `dbc736a`. Two independent reviews covered the storage boundary and interaction design. The pilot identified additional work on preview loading and navigation. No private gallery or project registration is required to run the tests.
