const test = require('node:test');
const assert = require('node:assert/strict');
const { isFatalPreviewLog } = require('../infrastructure/preview-util');

test('预览不会把普通 error 文本误判为启动失败', () => {
  assert.equal(isFatalPreviewLog('compiled with 0 errors'), false);
  assert.equal(isFatalPreviewLog('error boundary initialized'), false);
});

test('预览识别端口占用和致命异常', () => {
  assert.equal(isFatalPreviewLog('listen EADDRINUSE: address already in use'), true);
  assert.equal(isFatalPreviewLog('Fatal Error: startup failed'), true);
});
