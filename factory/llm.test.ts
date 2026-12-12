import { test } from 'node:test';
import assert from 'node:assert/strict';
import { opencodeConfig, opencodeMessage } from './llm.ts';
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
