const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const extensions = require('../modules/extensions/extensions');

test('restricted extension host enforces declared capabilities and write root', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'taskflow-ext-')); fs.mkdirSync(path.join(dir, '.taskflow'));
  fs.writeFileSync(path.join(dir, '.taskflow', 'spec.json'), '{"name":"demo"}'); fs.writeFileSync(path.join(dir, '.taskflow', 'test-report.json'), '{"ok":true}');
  extensions.configure(path.join(dir, 'registry.json'));
  extensions.register({ taskflowExtension: 1, id: 'ext-audit-export', name: 'Audit Export', version: '1.0.0', description: '', capabilities: ['read:reports', 'write:artifacts'] });
  const host = extensions.createHost(dir, 'ext-audit-export');
  assert.equal(host.readReport('test-report.json').ok, true);
  assert.throws(() => host.readSpec(), /未获能力/);
  assert.throws(() => host.readReport('settings.json'), /白名单/);
  assert.match(host.writeArtifact('summary.json', { ok: true }), /^\.taskflow\/extension-data\/ext-audit-export/);
  assert.throws(() => host.writeArtifact('../escape.txt', 'x'));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('extension manifests reject executable fields and unknown capabilities', () => {
  assert.throws(() => extensions.validateManifest({ taskflowExtension: 1, id: 'ext-shell', name: 'Shell', version: '1.0.0', capabilities: ['read:spec'], main: 'index.js' }), /不可执行字段/);
  assert.throws(() => extensions.validateManifest({ taskflowExtension: 1, id: 'ext-network', name: 'Network', version: '1.0.0', capabilities: ['network'] }), /未知或空能力/);
});
