const test = require('node:test');
const assert = require('node:assert/strict');
const { validatePayload } = require('../infrastructure/ipc-security');

test('IPC security accepts expected project payloads', () => {
  assert.equal(validatePayload('project:open-path', ['/tmp/project']), true);
  assert.equal(validatePayload('project:read', [{ dir: '/tmp/project', rel: 'docs/spec.md' }]), true);
});

test('IPC security rejects relative paths and malformed settings', () => {
  assert.equal(validatePayload('project:open-path', ['../project']), false);
  assert.equal(validatePayload('project:read', [{ dir: '/tmp/project', rel: 'bad\0file' }]), false);
  assert.equal(validatePayload('settings:set', [{ provider: 'openai', unexpected: true }]), false);
});
