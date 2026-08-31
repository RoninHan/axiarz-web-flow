const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const center = require('../modules/workspace/git-center');

test('一键初始化 Git 使用 main 分支且不自动暂存文件', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-git-init-'));
  fs.writeFileSync(path.join(dir, 'existing.txt'), 'keep me\n');
  const result = center.initialize(dir, 'main');
  assert.equal(result.initialized, true);
  assert.equal(result.available, true);
  assert.equal(result.branch, 'main');
  assert.equal(result.staged, 0);
  assert.equal(result.untracked, 1);
  assert.equal(fs.readFileSync(path.join(dir, 'existing.txt'), 'utf8'), 'keep me\n');
  assert.equal(center.initialize(dir, 'main').initialized, false);
});

test('Git 变更中心识别工作区修改并创建只读检查点', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-git-')); execFileSync('git', ['init', '-q', dir]);
  execFileSync('git', ['-C', dir, 'config', 'user.email', 'test@example.com']); execFileSync('git', ['-C', dir, 'config', 'user.name', 'Test']);
  fs.writeFileSync(path.join(dir, 'a.txt'), 'one\n'); execFileSync('git', ['-C', dir, 'add', 'a.txt']); execFileSync('git', ['-C', dir, 'commit', '-qm', 'init']); fs.writeFileSync(path.join(dir, 'a.txt'), 'two\n');
  const status = center.summary(dir); assert.equal(status.available, true); assert.equal(status.files.length, 1);
  assert.match(center.diff(dir, 'a.txt').content, /-one/); const checkpoint = center.checkpoint(dir); assert.ok(checkpoint.patchBytes > 0); assert.ok(fs.existsSync(path.join(dir, checkpoint.path)));
});

test('Git 变更中心支持暂存、取消暂存与提交', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-git-mutate-')); execFileSync('git', ['init', '-q', dir]);
  execFileSync('git', ['-C', dir, 'config', 'user.email', 'test@example.com']); execFileSync('git', ['-C', dir, 'config', 'user.name', 'Test']);
  fs.writeFileSync(path.join(dir, 'a.txt'), 'one\n'); center.mutate(dir, 'stage', 'a.txt');
  assert.equal(center.summary(dir).staged, 1); center.mutate(dir, 'unstage-all'); assert.equal(center.summary(dir).staged, 0);
  center.mutate(dir, 'stage-all'); center.mutate(dir, 'commit', '', 'initial commit');
  assert.equal(center.summary(dir).files.length, 0);
});
