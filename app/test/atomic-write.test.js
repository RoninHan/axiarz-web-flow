const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { writeBatchAtomic } = require('../infrastructure/atomic-write');
const { resolveIn } = require('../infrastructure/pathutil');

function tempDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'tf-atomic-write-')); }

test('原子批次写入在全部内容有效时一次提交', () => {
  const dir = tempDir();
  const written = writeBatchAtomic(dir, { 'server.js': 'new server', 'routes/index.js': 'new routes' }, resolveIn);
  assert.deepEqual(written, ['server.js', 'routes/index.js']);
  assert.equal(fs.readFileSync(path.join(dir, 'server.js'), 'utf8'), 'new server');
  assert.equal(fs.readFileSync(path.join(dir, 'routes/index.js'), 'utf8'), 'new routes');
});

test('批次含空文件或越界路径时不会覆盖任何现有文件', () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'server.js'), 'stable');
  assert.throws(() => writeBatchAtomic(dir, { 'server.js': 'broken replacement', '../escape.js': 'bad' }, resolveIn));
  assert.equal(fs.readFileSync(path.join(dir, 'server.js'), 'utf8'), 'stable');
  assert.equal(fs.existsSync(path.join(dir, '..', 'escape.js')), false);
});

test('允许空的 .gitkeep 占位文件但继续拒绝空业务文件', () => {
  const dir = tempDir();
  const written = writeBatchAtomic(dir, { 'src/.gitkeep': '' }, resolveIn);
  assert.deepEqual(written, ['src/.gitkeep']);
  assert.equal(fs.readFileSync(path.join(dir, 'src', '.gitkeep'), 'utf8'), '');
  assert.throws(() => writeBatchAtomic(dir, { 'src/server.js': '' }, resolveIn), /文件內容為空/);
  assert.equal(fs.existsSync(path.join(dir, 'src', 'server.js')), false);
});
