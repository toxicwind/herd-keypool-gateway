import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  isFreeModel,
  extractModel,
  applyModelAliasing,
  enforceReasoningFloor,
  stripReasoningParameters,
  applyOpenAICompat,
  REASONING_TOKEN_FLOOR,
} from '../src/virtualizer.ts';

describe('Virtualizer Module - Model Virtualization & Parameter Transformation', () => {
  test('isFreeModel accurately detects free tiers across platforms', () => {
    assert.equal(isFreeModel('openrouter/free'), true);
    assert.equal(isFreeModel('meta-llama/llama-3-8b-instruct:free'), true);
    assert.equal(isFreeModel('google/gemma-2-9b-it:free'), true);
    assert.equal(isFreeModel('openai/gpt-4o'), false);
    assert.equal(isFreeModel('anthropic/claude-3.5-sonnet'), false);
    assert.equal(isFreeModel(null), false);
  });

  test('extractModel extracts model identifier from JSON string or Buffer', () => {
    const jsonStr = JSON.stringify({ model: 'anthropic/claude-3-5-sonnet', messages: [] });
    assert.equal(extractModel(jsonStr), 'anthropic/claude-3-5-sonnet');

    const jsonBuf = Buffer.from(JSON.stringify({ model: 'google/gemini-2.5-flash' }));
    assert.equal(extractModel(jsonBuf), 'google/gemini-2.5-flash');

    assert.equal(extractModel('not-json'), null);
    assert.equal(extractModel(null), null);
  });

  test('applyModelAliasing maps custom aliases to upstream models', () => {
    const aliases = {
      'fast-coder': 'anthropic/claude-3.5-sonnet',
      'cheap-chat': 'openrouter/free',
    };
    assert.equal(applyModelAliasing('fast-coder', aliases), 'anthropic/claude-3.5-sonnet');
    assert.equal(applyModelAliasing('cheap-chat', aliases), 'openrouter/free');
    assert.equal(applyModelAliasing('standard-model', aliases), 'standard-model');
  });

  test('enforceReasoningFloor clamps max_tokens to >= 512 for reasoning models', () => {
    const reasoningModels = [
      'deepseek/ling-3.0-flash',
      'nvidia/nemotron-3-nano-omni',
      'north-mini-code',
      'vendor/dots-3-note',
      'liquid/lfm-2.5',
    ];

    for (const m of reasoningModels) {
      const doc = { model: m, max_tokens: 50 };
      const changed = enforceReasoningFloor(doc, m);
      assert.equal(changed, true);
      assert.equal(doc.max_tokens, REASONING_TOKEN_FLOOR);

      const docCompletion = { model: m, max_completion_tokens: 100 };
      enforceReasoningFloor(docCompletion, m);
      assert.equal(docCompletion.max_completion_tokens, REASONING_TOKEN_FLOOR);

      const docSufficient = { model: m, max_tokens: 1024 };
      const changedSuff = enforceReasoningFloor(docSufficient, m);
      assert.equal(changedSuff, false);
      assert.equal(docSufficient.max_tokens, 1024);
    }
  });

  test('stripReasoningParameters strips prohibited sampling parameters on o1, o3, and gpt-5', () => {
    const reasoningModels = ['openai/o1-mini', 'o1-preview', 'openai/o3-mini', 'gpt-5-turbo'];

    for (const m of reasoningModels) {
      const doc = {
        model: m,
        messages: [{ role: 'user', content: 'test' }],
        temperature: 0.7,
        top_p: 0.95,
        frequency_penalty: 0.5,
        presence_penalty: 0.5,
        max_tokens: 200,
      };

      const changed = stripReasoningParameters(doc, m);
      assert.equal(changed, true);
      assert.equal('temperature' in doc, false);
      assert.equal('top_p' in doc, false);
      assert.equal('frequency_penalty' in doc, false);
      assert.equal('presence_penalty' in doc, false);
      assert.equal(doc.max_tokens, 200);
    }
  });

  test('applyOpenAICompat coordinates aliasing, floor enforcement, and parameter stripping', () => {
    const aliases = { 'my-reasoner': 'openai/o3-mini' };
    const raw = Buffer.from(JSON.stringify({
      model: 'my-reasoner',
      messages: [{ role: 'user', content: 'solve logic puzzle' }],
      temperature: 0.5,
      max_tokens: 64,
    }));

    const adapted = JSON.parse(applyOpenAICompat('pool', 'my-reasoner', raw, aliases).toString());
    assert.equal(adapted.model, 'openai/o3-mini');
    assert.equal('temperature' in adapted, false);
  });
});
