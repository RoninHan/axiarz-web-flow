const { test } = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { resolveIn } = require('../infrastructure/pathutil');

const BASE = '/tmp/tf-root';

test('正常相對路徑在 base 內', () => {
  assert.equal(resolveIn(BASE, 'a/b.js'), path.resolve(BASE, 'a/b.js'));
});

test('../ 越界被拒絕', () => {
  assert.throws(() => resolveIn(BASE, '../etc/passwd'), /非法路徑/);
  assert.throws(() => resolveIn(BASE, 'a/../../x'), /非法路徑/);
});

test('絕對路徑被拒絕', () => {
  assert.throws(() => resolveIn(BASE, '/etc/passwd'), /非法路徑/);
});

test('前綴相似目錄不誤判(/a/b vs /a/bc)', () => {
  // resolveIn('/a/b', 'c') 應在 /a/b/c;不應被 /a/bc 誤判
  assert.equal(resolveIn(path.join(BASE, 'b'), 'c.js'), path.resolve(BASE, 'b/c.js'));
  // 從 /a/b 越到 /a/bc 應被拒
  assert.throws(() => resolveIn(path.join(BASE, 'b'), '../bc/x'), /非法路徑/);
});

test('空 rel 返回 base 本身', () => {
  assert.equal(resolveIn(BASE, ''), path.resolve(BASE));
});

test('URL 路徑需去前導斜線再解析(serveUI 回歸用例)', () => {
  // 帶前導斜線會被 path.resolve 視為絕對路徑 → 拋錯(這是 serveUI 曾踩的坑)
  assert.throws(() => resolveIn(BASE, '/index.html'), /非法路徑/);
  // 去前導斜線後即可正確解析
  const rel = '/index.html'.replace(/^\/+/, '');
  assert.equal(resolveIn(BASE, rel), path.resolve(BASE, 'index.html'));
});
