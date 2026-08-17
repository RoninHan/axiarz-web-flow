const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { resolveRuntime, status, importPreview } = require('../services/openpencil');

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-openpencil-'));
  const cli = path.join(root, 'node_modules', '@open-pencil', 'cli', 'bin');
  fs.mkdirSync(cli, { recursive: true });
  fs.writeFileSync(path.join(cli, 'openpencil.js'), '');
  fs.writeFileSync(path.join(root, 'openpencil-runner.cjs'), '');
  const node = path.join(root, 'node22');
  fs.writeFileSync(node, '');
  return { root, node };
}

test('OpenPencil runtime 解析本地 CLI 與獨立 Node', () => {
  const fx = fixture();
  const runtime = resolveRuntime({ roots: [fx.root], nodeBin: fx.node });
  assert.equal(runtime.node, fx.node);
  assert.match(runtime.cli, /openpencil\.js$/);
  assert.match(runtime.runner, /openpencil-runner\.cjs$/);
});

test('OpenPencil status 返回版本', async () => {
  const fx = fixture();
  const result = await status({ roots: [fx.root], nodeBin: fx.node, runCommand: async () => ({ code: 0, output: '0.14.0\n' }) });
  assert.deepEqual(result, { available: true, version: '0.14.0', source: 'development', error: null });
});

test('OpenPencil import 生成受控 design 产物与 manifest', async () => {
  const fx = fixture();
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-openpencil-project-'));
  const preview = path.join(project, '.taskflow', 'ui-preview');
  fs.mkdirSync(preview, { recursive: true });
  fs.writeFileSync(path.join(preview, 'index.html'), '<html><body>UI</body></html>');
  fs.writeFileSync(path.join(preview, 'style.css'), 'body{}');
  const result = await importPreview(project, {}, {
    roots: [fx.root], nodeBin: fx.node,
    runCommand: async ({ args }) => {
      const output = args[args.indexOf('--output') + 1];
      fs.writeFileSync(output, 'FIG');
      return { code: 0, output: '{"pages":1}\n' };
    },
  });
  assert.equal(result.path, '.taskflow/design/source.fig');
  assert.equal(result.bytes, 3);
  assert.equal(JSON.parse(fs.readFileSync(path.join(project, '.taskflow', 'design', 'manifest.json'))).summary.pages, 1);
});
