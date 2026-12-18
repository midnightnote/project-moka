// Codex P2-2 (round 2): an unresolved Promise does not keep Node alive, so the watchdog must stay ref'd
// until cleanup completes. Verified in a REAL child process (no mock timers).
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const child = fileURLToPath(new URL('./fixtures/shutdown-child.mjs', import.meta.url));
const run = (mode) => { const t0 = Date.now(); const r = spawnSync(process.execPath, [child, mode], { encoding: 'utf8', timeout: 10000 }); return { ...r, ms: Date.now() - t0 }; };

for (const mode of ['never-close', 'never-disconnect']) {
  test(`${mode} without other handles: watchdog fires -> non-zero + diagnostic, bounded`, () => {
    const r = run(mode);
    assert.equal(r.status, 1); assert.match(r.stderr, /did not complete naturally/); assert.equal(r.stdout, '');
    assert.ok(r.ms < 5000, `bounded (${r.ms}ms)`);
  });
}
test('normal cleanup exits naturally with 0 before the watchdog, no stderr', () => {
  const r = run('normal');
  assert.equal(r.status, 0); assert.equal(r.stderr, '');
});
test('existing non-zero exitCode preserved on natural exit', () => {
  const r = run('nonzero');
  assert.equal(r.status, 7); assert.equal(r.stderr, '');
});
