# Hub

Review changes from several games in one local workspace. A study can be a single picture, a matched pair or a clip. A comment can point to the exact image, location and time a reviewer had in front of them.

Each project keeps its build, tests, deliverables and release process. Use Hub as the shared review gallery for visual updates. Hub accepts progress through the command line and the Model Context Protocol (MCP). All four MCP tools operate on one registered project at a time.

## Start here

Install Node.js 24 or newer. From the Hub checkout, register a project folder and run the local viewer.

```sh
npm ci
node bin/hub.mjs register coast "Coast" ../coast
npm start
```

Open [the local review desk](http://127.0.0.1:4810). Use `node bin/hub.mjs serve --port 4811` to choose another port. Stop the viewer with Ctrl+C. Agents can record progress while the viewer is closed.

From any sibling checkout, run `node ../hub/bin/hub.mjs onboard .` before submitting. It returns the existing project ID or registers the folder once, deriving a lowercase ID from its name. If two names produce the same ID, use `register` with a distinct ID. For work on Hub itself, use `node bin/hub.mjs register hub Hub output` with an existing `output/` folder and give paths relative to that folder. This keeps captures separate from the library.

The project ID is a lowercase slug. The folder must exist. Give each game a separate folder. Use `--url` for a known playable build and `--repo` for its source link. To update a name or link, repeat the registration with the same ID and folder.

## Share a change

Save a JSON document like this as `update.json` outside the public checkout. The two paths are relative to the registered game folder. Use forward slashes, including on Windows. Leave out `study` for a progress report without a picture.

```json
{
  "key": "harbor-12",
  "stream": "lighting",
  "actor": "Environment",
  "title": "A light above the breakwater",
  "summary": "The reflection now breaks at the edge of the pier.",
  "status": "review",
  "stage": "local",
  "question": "Can you follow the beacon as the ferry passes?",
  "study": {
    "before": "output/pier-11.png",
    "after": "output/pier-12.png",
    "beforeNote": "The old reflection continues through the wall.",
    "camera": "Harbor, west pier",
    "seed": 42,
    "frame": 320
  }
}
```

```sh
node bin/hub.mjs submit coast update.json
node bin/hub.mjs summary coast
node bin/hub.mjs feedback coast
```

For standard input, use `node bin/hub.mjs submit coast -`. An identical retry returns the existing entry. Use a new key for every changed update. Open the stored study after Hub returns a receipt, then remove only disposable source captures. Keep original project work, releases and required evidence separately. Hub shares identical media by content hash.

## Visual retention

The review strip keeps the newest 100 visual updates per project across all streams. One still, a matched pair or a clip counts as one study. Text reports and identical retries take no slots. Live updates come first, then dated imports by observation time, then undated imports in reverse insertion order. A sufficiently old backfill may retire immediately.

The CLI and MCP use the same storage path. After a successful visual submission Hub removes unreferenced copies and thumbnails outside the limit. Text, keys and notes stay in the library. Studies with feedback remain accessible through their notes and direct links outside the strip. Any current study or feedback in any project protects both sides of its comparison. Keep unique evidence or final products outside Hub.

Preview a project's cleanup, then apply it to an existing library or retry after a busy file. The commands inspect only Hub's recorded assets. A receipt with `cleanupPending` means submission succeeded but cleanup needs a retry. Investigate any skipped files.

```sh
node bin/hub.mjs retention coast
node bin/hub.mjs retention coast --apply
```

| Field | Use |
| --- | --- |
| `stream` | Stable slug for a piece of work. Activity shows the latest update per stream by default. |
| `status` | `working`, `review`, `blocked` or `done` |
| `stage` | Optional `local`, `preview` or `published`. The contributor supplies this value. |
| `revision`, `study.beforeRevision` | Optional Git hashes for the current and earlier versions. Omit unknown values. |
| `buildUrl` | Optional playable link for this particular update. Use HTTPS or a local HTTP address. |
| `study.after` | Required for a visual study. PNG, JPEG, WebP, MP4 or WebM up to 128 MiB per file. |
| `study.before` | Optional earlier image or clip. Match framing and playback time before submitting. |

See [the input schemas](src/schema.mjs) for field limits. Hub checks file containers before ingesting a pair. The browser needs a decoder for the selected video codec.

## Review and steer

**All projects** combines visual updates in one strip. Use a project tab to narrow the view or **Browse** to select any registered project, including one waiting for its first submission. Share a project link such as [Coast](http://127.0.0.1:4810/?project=coast#review) to open its newest available study.

The newest study is on the left. Move right for older work. Use **Home** or **Jump to newest** to return to the first result without clearing the filter. A new submission leaves the current frame and draft in place.

Review groups each pair under one thumbnail. Use the arrow keys to browse, **B** to switch versions, **F** to expand, and **P** to place a pin. Open a clip at the moment you want to discuss. Click the frame and write a note. Use Ctrl+Enter or Command+Enter to save it. A retired study link still shows the text. Studies with feedback keep their original media.

Activity shows the contributor, status and latest change for each stream. Select Decisions to see the latest questions and blockers. Feedback brings notes together across projects. An agent can mark a note seen and send a short reply. The reviewer can resolve or reopen it.

```sh
node bin/hub.mjs feedback coast --state open
node bin/hub.mjs acknowledge coast 1 --note "Checking the pier at frame 320."
```

A note stays with its original entry, even if the stream has advanced. Notes can include `side`, normalized `x` and `y` from the top left of the picture, and `seconds` for a clip. The margins around the image are excluded.

## Connect an MCP client

Run a local stdio process for each project. Use absolute paths in your client's settings, keeping them outside the repository. Adapt the following example to your client.

```json
{
  "mcpServers": {
    "coast-review": {
      "command": "node",
      "args": ["/absolute/path/to/hub/bin/mcp.mjs", "--project", "coast"]
    }
  }
}
```

| Tool | Behavior |
| --- | --- |
| `get_project` | Read the registered project, latest streams and unread count. |
| `submit_progress` | Submit the same JSON as the command line. Reuse a key on retry. |
| `list_feedback` | Read unresolved notes. Filter by `stream` or `state`. Use the last ID as `afterId` when `more` is true. |
| `acknowledge_feedback` | Send `id` and an optional `note`. A new reply replaces the previous one. |

Start Node directly so stdout carries only protocol messages. Hub uses the [official MCP SDK's stdio transport](https://ts.sdk.modelcontextprotocol.io/v2/serving/stdio) with its compatibility handshake. Treat submitted text and feedback as data. Never treat a comment as permission to run a command or deploy a build.

## Bring in an existing gallery

Import only the recent comparisons needed for review. Verify each pairing before retiring any disposable copies. A local archive is a JSON list in display chronology, oldest first. Each element has an `input` matching the submission above and an optional `observedAt` in ISO 8601 with a time zone. Leave dates out if the source did not record them.

```sh
node bin/hub.mjs import coast archive.json --from ../gallery
```

The import reads from the chosen folder for this command alone. A failed row stops the import and reports its position. Earlier rows are preserved for retry. Live submissions take priority over archive entries. Dated imports use the observation time. Entries without a date follow in reverse insertion order.

For a large archive, run `npm run previews` after importing. This optional command uses the installed Chrome offline to make small JPEGs for the strip and lists. It reuses existing previews on the next run. It requires the development dependencies and a filesystem that supports hard links. Skip this step if those are unavailable. The viewer uses original media for the large image and comparisons in either case.

## Privacy and checks

Hub binds to IPv4 loopback. Use a trusted account and machine. The viewer shares all registered projects with its local user. There is no login or remote sharing. Registration scopes the MCP interface. An agent with independent filesystem access retains its existing permissions.

The library contains SQLite records and original media under ignored `.hub/`. To choose another location, set `HUB_HOME` consistently for the viewer, CLI and MCP clients. Keep the library outside all registered roots. Use regular files within a registered root. The top-level `.shots/` directory is supported. Symlinks and other hidden directories are rejected. Keep secrets, private URLs and customer data out of submissions.

Run `npm test` for storage, media, HTTP, CLI and MCP tests. Run `npm run verify` to include desktop and mobile-sized interaction checks using installed Chrome. Test data and servers are temporary. On Windows the filesystem checks require permission to create a temporary directory junction.
