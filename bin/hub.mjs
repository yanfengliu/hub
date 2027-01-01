#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { Library, ReviewError } from '../src/store.mjs';

const help = `Hub · Local review desk

  node bin/hub.mjs serve [--port 4810]
  node bin/hub.mjs onboard <folder>
  node bin/hub.mjs register <id> <name> <folder> [--url <build>] [--repo <repository>]
  node bin/hub.mjs summary <id>
  node bin/hub.mjs retention <id> [--apply]
  node bin/hub.mjs submit <id> [update.json | -]
  node bin/hub.mjs feedback <id> [--stream <id>] [--state <open|seen|resolved|all>]
  node bin/hub.mjs acknowledge <id> <note-id> [--note <reply>]
  node bin/hub.mjs import <id> <archive.json> --from <gallery-folder>

Use HUB_HOME to keep the library outside the checkout. Project folders must be separate.`;

function data(name) {
  try {
    const contents = readFileSync(!name || name === '-' ? 0 : name, 'utf8').replace(/^\uFEFF/, '');
    return JSON.parse(contents);
  } catch {
    throw new ReviewError('Supply readable UTF-8 JSON in a file or on standard input.');
  }
}

function archive(library, project, file, root) {
  if (!root) throw new ReviewError('Choose a gallery directory with --from.');
  const rows = data(file);
  if (!Array.isArray(rows) || !rows.length) throw new ReviewError('Expected a nonempty JSON list.');
  let added = 0;
  for (const [i, row] of rows.entries()) {
    try {
      if (!row?.input || (row.observedAt !== undefined &&
        (typeof row.observedAt !== 'string' || !/(Z|[+-]\d\d:\d\d)$/.test(row.observedAt) ||
          !Number.isFinite(Date.parse(row.observedAt))))) {
        throw new ReviewError('Expected an input and an optional timestamp with time zone.');
      }
      const result = library.import(project, row.input, resolve(root), row.observedAt);
      if (!result.duplicate) added++;
    } catch (error) {
      const reason = error instanceof ReviewError ? error.message : 'Storage error.';
      throw new ReviewError('Stopped at row ' + (i + 1) + '. ' + reason + ' Earlier rows were saved. Retry with the same keys.');
    }
  }
  return { project, added, unchanged: rows.length - added };
}

const commands = {
  serve: [0, 0, ['port']],
  onboard: [1, 1, []],
  register: [3, 3, ['url', 'repo']],
  import: [2, 2, ['from']],
  submit: [1, 2, []],
  summary: [1, 1, []],
  retention: [1, 1, ['apply']],
  feedback: [1, 1, ['stream', 'state', 'after']],
  acknowledge: [2, 2, ['note']],
};

function take(command, args) {
  if (!Object.hasOwn(commands, command)) throw new ReviewError(help);
  const [min, max, names] = commands[command];
  const options = Object.fromEntries(names.map(option => [option, { type: option === 'apply' ? 'boolean' : 'string' }]));
  try {
    const { positionals, values } = parseArgs({ args, options, allowPositionals: true });
    if (positionals.length >= min && positionals.length <= max) return [values, ...positionals];
  } catch {
    // Report just the accepted interface. The supplied options may be private.
  }
  throw new ReviewError(help);
}

async function main([command, ...args]) {
  if (!command || ['help', '-h', '--help'].includes(command)) return console.log(help);
  const [options, project, arg, folder] = take(command, args);
  if (command === 'serve') {
    const port = Number(options.port ?? 4810);
    if (!Number.isInteger(port) || port < 0 || port > 65535) throw new ReviewError('Use a valid local port.');
    const { start } = await import('../src/http.mjs');
    const server = await start({ port });
    console.log('Hub is ready at ' + server.url);
    const stop = () => server.close().catch(() => { process.exitCode = 1; });
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    return;
  }
  const lib = new Library();
  try {
    const output = {
      onboard: () => lib.onboard(resolve(project)),
      register: () => lib.register({ id: project, name: arg, root: resolve(folder), ...options }),
      import: () => archive(lib, project, arg, options.from),
      submit: () => lib.submit(project, data(arg)),
      summary: () => lib.summary(project),
      retention: () => lib.retention(project, options),
      feedback: () => lib.feedback(project, {
        stream: options.stream, state: options.state, afterId: Number(options.after ?? 0),
      }),
      acknowledge: () => lib.acknowledge(project, { id: Number(arg), note: options.note }),
    };
    console.log(JSON.stringify(output[command](), null, 2));
  } finally {
    lib.close();
  }
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  if (error instanceof ReviewError) console.error(error.message);
  else if (error.code === 'EADDRINUSE') console.error('This local port is busy. Choose another with --port.');
  else console.error('Could not open Hub. Check the library location and permissions.');
  process.exitCode = 1;
}
