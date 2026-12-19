/**
 * Section 6: Permissions-Policy must not contain the obsolete interest-cohort
 * directive while preserving the other directives.
 */
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { useTempDataDir, cleanupDir, startServer } from '../helpers.mjs';

const dir = useTempDataDir('security-headers');
let srv;

before(async () => {
  srv = await startServer({ dataDir: dir, engine: false });
});

after(async () => {
  await srv?.stop();
  cleanupDir(dir);
});

test('Permissions-Policy excludes interest-cohort and keeps other directives', async () => {
  for (const path of ['/health', '/api/health', '/api/negar/health']) {
    const res = await fetch(srv.base + path);
    const header = res.headers.get('permissions-policy') || '';
    assert.ok(!header.includes('interest-cohort'), `${path}: ${header}`);
    for (const directive of ['camera=()', 'microphone=()', 'geolocation=()', 'payment=()', 'usb=()']) {
      assert.ok(header.includes(directive), `${path} missing ${directive}: ${header}`);
    }
  }
});
