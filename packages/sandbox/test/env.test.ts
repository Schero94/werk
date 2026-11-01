import assert from 'node:assert/strict';
import {test} from 'node:test';

import {commandEnv} from '../src/index.ts';

test('command environments drop model API keys and keep everything else', () => {
  const env = commandEnv({
    PATH: '/usr/bin',
    HOME: '/Users/dev',
    ANTHROPIC_API_KEY: 'sk-ant',
    openai_api_key: 'sk-openai',
    NPM_TOKEN: 'not-a-model-key',
  });

  assert.equal(env.PATH, '/usr/bin');
  assert.equal(env.HOME, '/Users/dev');
  assert.equal(env.NPM_TOKEN, 'not-a-model-key');
  assert.equal(env.ANTHROPIC_API_KEY, undefined);
  assert.equal(env.openai_api_key, undefined);
});
