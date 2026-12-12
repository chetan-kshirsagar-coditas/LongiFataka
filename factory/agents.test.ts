import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentInitial, agentLabel } from '../web/src/agents.ts';

test('labels are "Name (Role)"', () => {
  assert.equal(agentLabel('supervisor'), 'Agarbatti (Supervisor)');
  assert.equal(agentLabel('manager'), 'Rocket (Manager)');
  assert.equal(agentLabel('tester'), 'Tikli (Tester)');
  assert.equal(agentLabel('builder'), 'Anar (Builder)');
  assert.equal(agentLabel('reviewer'), 'Sutli Bomb (Reviewer)');
});

test('unknown roles fall back to the capitalised role', () => {
  assert.equal(agentLabel('planner'), 'Planner');
  assert.equal(agentInitial('planner'), 'P');
});

test('avatar initial comes from the agent name', () => {
  assert.equal(agentInitial('supervisor'), 'A');
  assert.equal(agentInitial('reviewer'), 'S');
});
