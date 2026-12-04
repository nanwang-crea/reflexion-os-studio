#!/usr/bin/env node
import path from 'node:path';

let kernel;
try {
  let core;
  try { core = await import('./core.mjs'); }
  catch (e) {
    if (e.code === 'ERR_UNKNOWN_BUILTIN_MODULE' || e.code === 'ERR_MODULE_NOT_FOUND') {
      throw Object.assign(new Error('Node with node:sqlite DatabaseSync is required (tested Node 22.21.1)'), { code: 'CAPABILITY', exit: 4 });
    }
    throw e;
  }
  const { Fault, help, openKernel, workspaceRoot, readLocal } = core;
  const args = process.argv.slice(2), command = args.shift() || 'help', options = {};
  for (let i = 0; i < args.length; i += 2) {
    const flag = args[i];
    if (!['--workspace', '--data-root', '--input'].includes(flag) || !args[i + 1] || args[i + 1].startsWith('--') || options[flag] !== undefined) throw new Fault('INPUT', 'Invalid, repeated, or incomplete CLI option');
    options[flag] = args[i + 1];
  }
  let data;
  if (command === 'help') {
    if (Object.keys(options).length) throw new Fault('INPUT', 'help takes no flags');
    data = help();
  } else {
    if (!Object.hasOwn(help().commands, command)) throw new Fault('COMMAND', 'Unknown command; use help. jobs.upsert is forbidden; use jobs.stage and jobs.approve.');
    if (!options['--workspace'] || !path.isAbsolute(options['--workspace']) || !options['--data-root']) throw new Fault('INPUT', 'Explicit absolute --workspace and relative --data-root required');
    const root = workspaceRoot(options['--workspace']);
    let text;
    if (options['--input']) text = new TextDecoder('utf-8', { fatal: true }).decode(readLocal(root, options['--input'], 2 * 1024 * 1024));
    else {
      const chunks = []; let size = 0;
      for await (const chunk of process.stdin) {
        size += chunk.length;
        if (size > 2 * 1024 * 1024) throw new Fault('INPUT', 'JSON input exceeds 2 MiB');
        chunks.push(chunk);
      }
      text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
    }
    let input;
    try { input = text.trim() ? JSON.parse(text) : {}; } catch { throw new Fault('INPUT', 'Malformed JSON input'); }
    if (command.startsWith('jobpilot.') || command === 'bosshunter.stage') {
      if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Fault('INPUT', 'Expected JSON object');
      const stage = jobs => {
        kernel = openKernel({ workspace: root, dataRoot: options['--data-root'] });
        return kernel.execute('jobs.stage', { jobs });
      };
      if (command === 'bosshunter.stage') {
        const { importBossHunter } = await import('./bosshunter.mjs');
        data = importBossHunter(root, input, stage);
      } else {
        const { jobpilot } = await import('./jobpilot.mjs');
        data = await jobpilot(command, input, stage);
      }
    } else {
      kernel = openKernel({ workspace: root, dataRoot: options['--data-root'] });
      data = kernel.execute(command, input);
    }
  }
  process.stdout.write(JSON.stringify({ ok: true, data, warnings: [] }) + '\n');
} catch (e) {
  const known = Number.isInteger(e.exit);
  const exit = known ? e.exit : e.code === 'ERR_ENCODING_INVALID_ENCODED_DATA' ? 2 : 5;
  const code = known ? e.code : exit === 2 ? 'INPUT' : 'STORAGE';
  // Do not echo private content, absolute filesystem paths, or raw SQLite messages.
  process.stdout.write(JSON.stringify({ ok: false, error: { code, message: known ? e.message : exit === 2 ? 'Input must be valid UTF-8' : 'Local storage operation failed; verify paths, permissions, and database integrity', retryable: !known && e.code === 'ERR_SQLITE_ERROR' && Number.isInteger(e.errcode) && (e.errcode & 0xff) === 5 }, data: null }) + '\n');
  process.exitCode = exit;
} finally {
  try { kernel?.close(); } catch { process.exitCode = 5; }
}
