/**
 * Every route.ts under server/notes/src/app/api must load through the NetWatch
 * bridge (tsx + shared runtime) without ERR_MODULE_NOT_FOUND.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT } from '../helpers.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'netwatch-notes-import-'));
process.env.NETWATCH_DATA_DIR = dir;

test('all notes route handlers load through the bridge without missing modules', async () => {
  const { ensureTsx } = await import('../../notes-runtime.js');
  await ensureTsx();
  const root = path.join(ROOT, 'server/notes/src/app/api');
  const files = [];
  const walk = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name === 'route.ts') files.push(full);
    }
  };
  walk(root);
  assert.ok(files.length >= 40, `expected all notes routes, found ${files.length}`);
  for (const file of files) {
    try {
      const mod = await import(pathToFileURL(file).href);
      assert.ok(typeof mod === 'object', file);
      assert.ok(
        ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].some((name) => typeof mod[name] === 'function'),
        `${file} exports no route handler`,
      );
    } catch (error) {
      assert.fail(`${path.relative(ROOT, file)} failed to load: ${error.message}`);
    }
  }
  // Close the shared notes PGlite connection so the test process can exit cleanly.
  try {
    const client = await import(pathToFileURL(path.join(ROOT, 'server/notes/src/lib/db/client.ts')).href);
    await client.closeNotesDatabase();
  } catch {
    /* best effort */
  }
  fs.rmSync(dir, { recursive: true, force: true });
});
