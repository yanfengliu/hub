# Hub

A local desk for reviewing game projects. Follow the latest build of each project, compare a change in place and leave feedback on the frame that prompted it.

Each game keeps its own repository, tests, release process and original files. Hub gets a small submission through the Model Context Protocol (MCP) or the command line. It keeps the review history on the machine running it.

## Development

Use Node.js 24 or newer and run `npm ci`. Browser tests use an installed Chrome. The server and client packages for the [official MCP SDK](https://ts.sdk.modelcontextprotocol.io/v2/) are pinned in the lockfile.

Do not commit review data, workspace paths or generated pictures. The working library lives in the ignored `.hub` directory by default.
