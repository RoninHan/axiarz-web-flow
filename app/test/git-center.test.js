const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const center = require('../modules/workspace/git-center');

test('Git 变更中心识别工作区修改并创建只读检查点', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-git-')); execFileSync('git', ['init', '-q', dir]);
  execFileSync('git', ['-C', dir, 'config', 'user.email', 'test@example.com']); execFileSync('git', ['-C', dir, 'config', 'user.name', 'Test']);
  fs.writeFileSync(path.join(dir, 'a.txt'), 'one\n'); execFileSync('git', ['-C', dir, 'add', 'a.txt']); execFileSync('git', ['-C', dir, 'commit', '-qm', 'init']); fs.writeFileSync(path.join(dir, 'a.txt'), 'two\n');
  const status = center.summary(dir); assert.equal(status.available, true); assert.equal(status.files.length, 1);
  assert.match(center.diff(dir, 'a.txt').content, /-one/); const checkpoint = center.checkpoint(dir); assert.ok(checkpoint.patchBytes > 0); assert.ok(fs.existsSync(path.join(dir, checkpoint.path)));
});
