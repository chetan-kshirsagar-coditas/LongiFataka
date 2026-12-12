// Separate process. Writes status.md from run data (git + state.json), never from agent claims.
import fs from 'node:fs';
import path from 'node:path';
import { git, statusText } from './util.ts';
import { floorTarget, postFloor, buildEvent, pipelineEvent, floorStage } from './floor.ts';
import type { RunState } from '../shared/types.ts';

const [runDir, repo, everyMs] = process.argv.slice(2);

function tick(): void {
  try {
    const stateFile = path.join(runDir, 'state.json');
    const state = JSON.parse(fs.readFileSync(stateFile, 'utf8')) as RunState;
    const commits = git(['rev-list', '--count', `${state.baseSha}..HEAD`], repo).out || '0';
    let txt = statusText(state, commits);
    const staleMin = (Date.now() - fs.statSync(stateFile).mtimeMs) / 60000;
    if (!state.finished && staleMin > 10) txt = txt.replace(/stuck on:.*/, `stuck on:  no progress for ${Math.round(staleMin)} min`);
    fs.writeFileSync(path.join(runDir, 'status.md'), txt);
    fs.appendFileSync(path.join(runDir, 'status-history.md'), txt + '\n');
  } catch (e) {
    fs.writeFileSync(path.join(runDir, 'status.md'), `# status · reporter error: ${(e as Error).message}\n`);
  }
}
tick();
setInterval(tick, Number(everyMs) || 180000);

// Factory Floor: pipeline once, a heartbeat every 60 s, and an extra message the moment the stage changes.
// Runs here, outside the agent loop, so it keeps going while an agent is busy. The final "done" is sent by the
// orchestrator, because killing this process on Windows does not let it clean up.
const target = floorTarget();
if (target) {
  const run = path.basename(runDir);
  const readState = (): RunState | null => { try { return JSON.parse(fs.readFileSync(path.join(runDir, 'state.json'), 'utf8')) as RunState; } catch { return null; } };
  let lastStage = '';
  const send = async (type: string): Promise<void> => {
    const s = readState();
    if (!s || s.finished) return;
    lastStage = floorStage(s.station);
    await postFloor(target, buildEvent(type, s, runDir, repo), { run });
  };
  const first = readState();
  if (first) void postFloor(target, pipelineEvent(first), { run }).then(() => send('heartbeat'));
  setInterval(() => void send('heartbeat'), Number(process.env.FACTORY_FLOOR_EVERY_MS) || 60000);
  setInterval(() => { const s = readState(); if (s && !s.finished && floorStage(s.station) !== lastStage) void send('stage_change'); }, 5000);
}
process.on('SIGTERM', () => { tick(); process.exit(0); });
