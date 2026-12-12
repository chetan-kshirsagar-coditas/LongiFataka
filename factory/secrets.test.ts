import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { findSecretFiles, hideSecretFiles, restoreSecretFiles, withSecretsHidden } from './secrets.ts';

function repoWith(files: Record<string, string>, tracked: string[] = []): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lf-secrets-'));
  spawnSync('git', ['init', '-q'], { cwd: dir });
  for (const [rel, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), body);
  }
  if (tracked.length) spawnSync('git', ['add', ...tracked], { cwd: dir });
  return dir;
}
const stash = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lf-stash-')), 's');

test('finds untracked secret files and npmrc tokens, skips examples, node_modules and tracked files', () => {
  const repo = repoWith(
    { '.env': 'S=1', '.env.example': 'S=', 'api/.env.local': 'S=2', 'node_modules/x/.env': 'S=3', '.npmrc': '//r/:_authToken=fake', 'tracked/.env': 'S=4' },
    ['tracked/.env'],
  );
  assert.deepEqual(findSecretFiles(repo).sort(), ['.env', '.npmrc', 'api/.env.local']);
});

test('withSecretsHidden hides files during the call and restores them after, even on error', async () => {
  const repo = repoWith({ '.env': 'SECRET=1', 'src/a.ts': 'x' });
  const s = stash();
  await withSecretsHidden(repo, s, async () => {
    assert.ok(!fs.existsSync(path.join(repo, '.env')));
    assert.ok(fs.existsSync(path.join(repo, 'src/a.ts')));
  });
  assert.equal(fs.readFileSync(path.join(repo, '.env'), 'utf8'), 'SECRET=1');
  await assert.rejects(withSecretsHidden(repo, s, async () => { throw new Error('boom'); }));
  assert.equal(fs.readFileSync(path.join(repo, '.env'), 'utf8'), 'SECRET=1');
  assert.ok(!fs.existsSync(s));
});

test('restore after a crash puts files back and never overwrites a file that exists again', () => {
  const repo = repoWith({ '.env': 'OLD', '.env.local': 'L' });
  const s = stash();
  hideSecretFiles(repo, s); // simulate a killed run: no restore
  fs.writeFileSync(path.join(repo, '.env'), 'NEW');
  assert.deepEqual(restoreSecretFiles(repo, s), ['.env']);
  assert.equal(fs.readFileSync(path.join(repo, '.env'), 'utf8'), 'NEW');
  assert.equal(fs.readFileSync(path.join(repo, '.env.local'), 'utf8'), 'L');
});
