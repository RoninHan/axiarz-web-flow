const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { staticCheck } = require('../modules/testing/static-check');

function makeDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'tf-static-')); }

test('語法正確的 JS 檔通過靜態檢查', () => {
  const dir = makeDir();
  fs.writeFileSync(path.join(dir, 'server.js'), 'const x = 1; console.log(x);');
  const r = staticCheck(dir, { lang: 'node' });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.equal(r.checked, 1);
});

test('語法錯誤的 JS 檔被偵測', () => {
  const dir = makeDir();
  fs.writeFileSync(path.join(dir, 'broken.js'), 'const = 1;');
  const r = staticCheck(dir, { lang: 'node' });
  assert.equal(r.ok, false);
  assert.ok(r.errors.length >= 1, JSON.stringify(r.errors));
  assert.equal(r.errors[0].file, 'broken.js');
});

test('ES module import/export 不会被误判为语法错误', () => {
  const dir = makeDir();
  fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
  fs.writeFileSync(path.join(dir, 'module.js'), 'export const value = 1;');
  const r = staticCheck(dir, { lang: 'node' });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.equal(r.checked, 1);
});

test('排除 node_modules/.taskflow 等目錄', () => {
  const dir = makeDir();
  fs.mkdirSync(path.join(dir, 'node_modules'));
  fs.writeFileSync(path.join(dir, 'node_modules', 'bad.js'), 'const = ;;;');
  fs.writeFileSync(path.join(dir, 'ok.js'), 'const a = 1;');
  const r = staticCheck(dir, { lang: 'node' });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.equal(r.checked, 1);   // 只檢查 ok.js
});
