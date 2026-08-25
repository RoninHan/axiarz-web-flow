const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { assessTestQuality } = require('../modules/testing/quality-gate');
const { runTests } = require('../modules/testing/tests');

function fixture(source) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'taskflow-test-quality-'));
  fs.mkdirSync(path.join(dir, 'tests'));
  if (source != null) fs.writeFileSync(path.join(dir, 'tests', 'api.test.js'), source);
  return dir;
}

test('rejects an empty generated test suite', () => {
  const result = assessTestQuality(fixture('console.log("nothing")'));
  assert.equal(result.ok, false);
  assert.ok(result.issues.some((issue) => issue.includes('测试用例')));
  assert.ok(result.issues.some((issue) => issue.includes('断言')));
});

test('rejects skipped, focused and tautological tests', () => {
  const result = assessTestQuality(fixture(`const test=require('node:test');const assert=require('node:assert');test.skip('a',()=>assert.ok(true));test.only('b',()=>assert.ok(true));`));
  assert.equal(result.ok, false);
  assert.equal(result.skipped, 1);
  assert.equal(result.focused, 1);
  assert.equal(result.tautologies, 2);
});

test('accepts an executable test with a meaningful assertion', () => {
  const result = assessTestQuality(fixture(`const test=require('node:test');const assert=require('node:assert/strict');test('sum',()=>assert.equal(1+1,2));`));
  assert.equal(result.ok, true);
  assert.equal(result.tests, 1);
  assert.equal(result.assertions, 1);
});

test('nonzero unparsed runner output can never be reported as passing', async () => {
  const dir = fixture(`const test=require('node:test');const assert=require('node:assert/strict');test('sum',()=>assert.equal(1+1,2));`);
  const result = await runTests(dir, 1000, { lang: 'node' }, { runCommand: async () => ({ code: 2, output: 'runner crashed' }) });
  assert.equal(result.ok, false);
  assert.ok(result.fail > 0);
  assert.ok(result.issues.some((issue) => issue.includes('异常退出')));
});

test('Node tests use the project Node command instead of Electron executable', async () => {
  const dir = fixture(`const test=require('node:test');const assert=require('node:assert/strict');test('sum',()=>assert.equal(1+1,2));`);
  let invocation;
  await runTests(dir, 1000, { lang: 'node' }, { runCommand: async (options) => {
    invocation = options;
    return { code: 0, output: '# pass 1\n# fail 0' };
  } });
  assert.equal(invocation.cmd, 'node');
  assert.equal(invocation.args[0], '--test');
  assert.equal(invocation.env, undefined);
});
