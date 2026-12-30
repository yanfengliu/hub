# Review 1: implementation

## Target

The first local review desk, through `dbc736a1c118db49f433ebe6b07d67e033dd8990`. Check the comparison controls, original media, isolation between games and steering through the same project interface.

## Reviewers and coverage

Two independent reviewers checked the storage boundary and the real review experience respectively. The maintainer tested the changes in a fresh library and again with an existing gallery.

## Reports

The storage review of `14605c36ef3ba1cf87b7ee773aab6ab41e1ac185` found that roots could overlap, undated imports could displace dated work, common capture directories could fail and file headers alone gave little assurance a comparison would load. Feedback also needed enough context for an agent to identify the original capture.

The visual review of `8f40ab7c106cc3efc1c7f508eab4de7e34a9bb21` covered seven screenshots. Earlier versions could lead to the wrong thumbnail and revision in the inbox. A live change could interrupt a draft or clip. The expanded view could cover pins, the strip could expose partial targets and the mobile project switcher needed a clearer route to every game.

## Findings and disposition

Changes `52af649` and `b2d91be` separate the project directories, prioritize known dates, support a dedicated capture folder, return the observed revisions and test media containers before recording them. Decoding still depends on the browser. Change `dbc736a` keeps draft, playback and frame context when the desk refreshes and adjusts controls at narrow widths.

## Verification

On Node 24, `npm run verify` passed 16 tests and a real MCP client and browser exercise at 1280 × 900 and 390 × 844. A second check used 200 studies from four local libraries. Eight alternating clicks at each of 1440, 1280 and 390 pixels kept the button in place, changed the selected side and left the number of slots unchanged. No console or page errors appeared in that check.

## Round outcome

Proceed with the local pilot. Preserve old galleries while contributors try submitting a new result and checking for feedback. Keep private fixtures and records out of the public checkout.
