import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { opencodeConfig, opencodeMessage, retryDelayMs } from './llm.ts';
import type { FactoryConfig } from '../shared/types.ts';

const cfg = (llm?: FactoryConfig['llm']): FactoryConfig => ({
  team: 't', backend: 'opencode', retries: 1, timeoutMs: 1000, statusEveryMs: 1000, 'claude-cli': {}, opencode: { chain: ['llm/m'] }, ...(llm ? { llm } : {}),
});

test('no OpenAI-compatible endpoint configured means no inline config', () => {
  assert.equal(opencodeConfig(cfg()), null);
});

test('the endpoint becomes provider "llm" with its URL, model and limits, and the key is only a reference', () => {
  const raw = opencodeConfig(cfg({ baseUrl: 'https://llm.example/v1', model: 'm', apiKeyEnv: 'LLM_API_KEY', context: 1000, output: 100 })) as string;
  const j = JSON.parse(raw);
  assert.equal(j.provider.llm.npm, '@ai-sdk/openai-compatible');
  assert.equal(j.provider.llm.options.baseURL, 'https://llm.example/v1');
  assert.equal(j.provider.llm.options.apiKey, '{env:LLM_API_KEY}');
  assert.deepEqual(j.provider.llm.models.m.limit, { context: 1000, output: 100 });
  assert.equal(j.provider.llm.models.m.tool_call, true);
});

test('the real key never appears in the config, even when it is set in the environment', () => {
  process.env.LLM_TEST_KEY = 'llm_supersecretvalue123';
  const raw = opencodeConfig(cfg({ baseUrl: 'https://llm.example/v1', model: 'm', apiKeyEnv: 'LLM_TEST_KEY' })) as string;
  assert.doesNotMatch(raw, /supersecretvalue123/);
  assert.match(raw, /\{env:LLM_TEST_KEY\}/);
  delete process.env.LLM_TEST_KEY;
});

test('limits default to the common 131072 context and 8192 output', () => {
  const j = JSON.parse(opencodeConfig(cfg({ baseUrl: 'u', model: 'm', apiKeyEnv: 'K' })) as string);
  assert.deepEqual(j.provider.llm.models.m.limit, { context: 131072, output: 8192 });
});

test('the message tells the model where to work, so files are not created next to the attached prompt', () => {
  const m = opencodeMessage('C:/work/repo');
  assert.match(m, /attached file/);
  assert.match(m, /working directory is C:\/work\/repo/);
  assert.match(m, /never next to the attached file/);
});

test('opencode waits long enough between tries for a restarting GPU, the Claude CLI keeps its short backoff', () => {
  assert.deepEqual([0, 1, 2].map((i) => retryDelayMs('opencode', i)), [15000, 15000, 15000]);
  assert.deepEqual([0, 1, 2].map((i) => retryDelayMs('claude-cli', i)), [2000, 4000, 8000]);
});

// Models the organisers allow on the team's OpenRouter credit; any other name is refused by their key.
const OPENROUTER_ALLOWED = ['deepseek/deepseek-v4.1-flash', 'z-ai/glm-5.3-flash', 'qwen/qwen4-35b-a3b', 'meta/muse-ember'];

test('the chain uses only allowed models and always ends with the team model, calls time out within 15 minutes, and questions wait a few minutes', () => {
  const cfg = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, '..', 'factory.json'), 'utf8'));
  const chain: string[] = cfg.opencode.chain;
  assert.equal(chain[chain.length - 1], 'llm/' + cfg.llm.model, 'the team model is the last resort, so runs keep going when the OpenRouter credit runs out');
  for (const m of chain.slice(0, -1)) assert.ok(m.startsWith('openrouter/') && OPENROUTER_ALLOWED.includes(m.slice('openrouter/'.length)), m);
  assert.ok(cfg.timeoutMs >= 180000 && cfg.timeoutMs <= 900000, String(cfg.timeoutMs)); // up to 15 min: the shared model slows down a lot under load
  assert.ok(cfg.questionTimeoutMs >= 60000 && cfg.questionTimeoutMs <= 300000, String(cfg.questionTimeoutMs));
});

test('the team model may write long replies: output limit of 16384 tokens, well inside its 131072 context', () => {
  const cfg = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, '..', 'factory.json'), 'utf8'));
  assert.equal(cfg.llm.output, 16384);
  assert.ok(cfg.llm.output < cfg.llm.context / 4);
  const j = JSON.parse(opencodeConfig(cfg) as string);
  assert.equal(j.provider.llm.models[cfg.llm.model].limit.output, 16384, 'and OpenCode is actually given it');
});
