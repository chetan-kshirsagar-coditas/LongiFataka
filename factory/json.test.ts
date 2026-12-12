import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractJson, repairJson } from './util.ts';
import { jsonFixPrompt } from './roles.ts';
import { stageOf, buildEvent, pipelineEvent } from './floor.ts';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { RunState } from '../shared/types.ts';

// Shaped like the real failing reply from the dry run: a code fence inside the repoMap string, and `"type": "module"`
// written with a stray quote, so the block is not valid JSON.
const BAD = 'I will inspect the repo and create the plan.\n```json\n{\n  "repoMap": "# Toy\\n\\n**Folder layout:**\\n```\\nsrc/\\n  index.js\\n```\\n\\n**Conventions:**\\n- ES modules (`type: \\"module"` in package.json)",\n  "commands": {"install": "", "test": "node --test"},\n  "tasks": [{"id": "t1", "title": "Add slugify", "criteria": ["slugify(\'  Hi  \') returns \'hi\'"]}],\n  "blockers": [],\n  "questions": [],\n}\n```\n';

test('a valid fenced block is read as before', () => {
  assert.deepEqual(extractJson('text\n```json\n{"a":1,"b":[2]}\n```\nmore'), { a: 1, b: [2] });
  assert.deepEqual(extractJson('no fence {"a": 1} after'), { a: 1 });
  assert.equal(extractJson('nothing here'), null);
  assert.equal(extractJson(''), null);
});

test('the real broken reply (inner code fence, stray quote, trailing comma) is now read', () => {
  assert.throws(() => JSON.parse(BAD.slice(BAD.indexOf('{'), BAD.lastIndexOf('}') + 1)), 'it really is invalid JSON');
  const j = extractJson(BAD) as any;
  assert.ok(j, 'the plan is recovered');
  assert.equal(j.commands.test, 'node --test');
  assert.equal(j.tasks[0].id, 't1');
  assert.match(j.repoMap, /ES modules/);
  assert.deepEqual(j.blockers, []);
});

test('repair escapes stray quotes, raw line breaks and bad backslashes, and drops trailing commas', () => {
  assert.deepEqual(JSON.parse(repairJson('{"a": "say "hi" now", "b": 2}')), { a: 'say "hi" now', b: 2 });
  assert.deepEqual(JSON.parse(repairJson('{"a": "line1\nline2\ttab"}')), { a: 'line1\nline2\ttab' });
  assert.deepEqual(JSON.parse(repairJson('{"p": "C:\\path\\x"}')), { p: 'C:\\path\\x' });
  assert.deepEqual(JSON.parse(repairJson('{"a": [1, 2,], "b": {"c": 3,},}')), { a: [1, 2], b: { c: 3 } });
});

test('repair leaves already-valid JSON unchanged, and never invents structure', () => {
  const ok = '{"a":"x \\"q\\" y","b":[1,2,{"c":"d"}],"e":null}';
  assert.equal(repairJson(ok), ok);
  assert.equal(extractJson('{"a": 1, "b": '), null, 'a truncated reply stays unreadable');
  assert.equal(extractJson('``` not json at all ```'), null);
});

test('the re-ask hands the model its own reply and forbids tools, instead of restarting the whole job', () => {
  const p = jsonFixPrompt('MY OLD ANSWER');
  assert.match(p, /Do NOT use any tools/);
  assert.match(p, /do NOT redo the work/);
  assert.match(p, /MY OLD ANSWER/);
  assert.ok(jsonFixPrompt('x'.repeat(50000)).length < 13000, 'a huge reply is cut');
});

const state = (o: Partial<RunState> = {}): RunState => ({
  id: 'r', team: 't', repo: 'x', backend: 'opencode', started: '', tasks: [], done: [], stuck: [], station: 'plan', taskIndex: 0,
  tests: { pass: 0, total: 0 }, costUsd: 0, tokens: 0, calls: 0, finished: false, stuckOn: '', ...o,
});

test('a run that ended reports the stage it ended in to Factory Floor, not final-checks', () => {
  assert.equal(stageOf(state({ station: 'plan' })), 'plan');
  assert.equal(stageOf(state({ station: 'done', lastStation: 'plan' })), 'plan', 'a planning failure stays on plan');
  assert.equal(stageOf(state({ station: 'done', lastStation: 'review' })), 'review');
  assert.equal(stageOf(state({ station: 'done' })), 'final-checks', 'unknown: the old fallback');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'lf-json-'));
  fs.writeFileSync(path.join(d, 'events.jsonl'), ''); fs.writeFileSync(path.join(d, 'ticket.md'), '# t');
  const ended = state({ station: 'done', lastStation: 'plan', finished: true, result: 'error: manager produced no usable plan' });
  assert.equal((buildEvent('stage_change', ended, d, d) as any).stage, 'plan');
  assert.equal((pipelineEvent(ended) as any).stage, 'plan');
});
