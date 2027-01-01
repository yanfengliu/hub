# Review defects

| Symptom | Cause and correction | Recheck |
| --- | --- | --- |
| Reviewers cannot tell which end of the strip is newest. | Mark the first result, label the direction and show the selected date. Keep the current study selected when newer work arrives. | Jump from the last result with the button and Home. Check live insertion, one-result views and a project picker with 50 empty projects. |
| The pointer reportedly disappears over Hub after enabling Codex’s Ask for changes. | Cause unconfirmed. Hub uses the default page cursor and a crosshair for its own pins. Exit the browser annotation mode and use P to leave feedback in Hub. | Hub’s pin placement, saved coordinates and keyboard submission passed. The native annotation overlay still needs a separate check. |
| Visual updates accumulate indefinitely. | Enforce one 100-study limit across all streams per project. Retire only unreferenced Hub copies after commit. | Submit 101 studies, retry, backfill and open an older feedback link. Verify protected and shared files survive. |
| The pointer misses the second comparison click. | Headings and notes can wrap differently. Lay out the stage and controls independently of the text. | Click the same coordinates repeatedly on desktop and at phone width. |
| A change takes two places in the strip. | Separate image records confuse browsing and comparing. Give one study two sides and one key. | Switch sides with B and move to another study with the arrows. Count slots before and after. |
| A comment points to the wrong picture. | A note on the earlier frame inherited current media and revision. Read both from the recorded side. | Pin the earlier frame, submit a later revision, open the note and verify the frame and revision. |
| An incoming update interrupts a draft. | A refresh rebuilt the active editor. Keep the selected study in place while the data changes. | Leave text in the editor and send a change through MCP. Check the draft, focus and play position. |

The browser regressions live in [the interaction check](../../test/browser.mjs).
