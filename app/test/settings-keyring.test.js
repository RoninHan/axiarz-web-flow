const test = require('node:test');
const assert = require('node:assert/strict');
const { migrateLegacyKeys, providerName } = require('../infrastructure/settings');
const { validatePayload } = require('../infrastructure/ipc-security');

test('旧版单一加密 Key 只迁移到当时选中的供应商', () => {
  const result = migrateLegacyKeys({ provider: 'DeepSeek', apiKeyEnc: 'encrypted-deepseek' });
  assert.equal(result.changed, true);
  assert.deepEqual(result.settings.apiKeysEnc, { deepseek: 'encrypted-deepseek' });
  assert.equal(result.settings.apiKeyEnc, undefined);
  assert.equal(providerName(' Xiaomi.MiMo '), 'xiaomi.mimo');
});

test('迁移不会覆盖其他供应商已经保存的 Key', () => {
  const result = migrateLegacyKeys({ provider: 'mimo', apiKeyEnc: 'legacy-mimo', apiKeysEnc: { openai: 'openai-key', mimo: 'new-mimo' } });
  assert.deepEqual(result.settings.apiKeysEnc, { openai: 'openai-key', mimo: 'new-mimo' });
});

test('设置 IPC 允许按供应商读取 Key 并校验完整设置字段', () => {
  assert.equal(validatePayload('settings:get-provider-key', ['mimo']), true);
  assert.equal(validatePayload('settings:get-provider-key', ['../mimo']), false);
  assert.equal(validatePayload('settings:set', [{ provider: 'mimo', model: 'mimo-v2.5', apiKey: 'secret', baseUrl: 'https://api.example/v1', engine: 'auto', keyStorage: 'system', stageModels: { design: '' }, temperature: 1.5, maxTokens: 131072, compactExplorer: true, reduceMotion: false, theme: 'light' }]), true);
  assert.equal(validatePayload('settings:set', [{ provider: 'mimo', model: 'mimo-v2.5', apiKey: '', theme: 'sepia' }]), false);
});
