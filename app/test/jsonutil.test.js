const { test } = require('node:test');
const assert = require('node:assert');
const { extractJSON } = require('../infrastructure/jsonutil');

test('提取純 JSON 物件', () => {
  assert.deepEqual(extractJSON('{"a":1,"b":[2]}'), { a: 1, b: [2] });
});

test('提取 ```json 包裝的內容', () => {
  assert.deepEqual(extractJSON('說明\n```json\n{"features":[]}\n```\n結束'), { features: [] });
});

test('提取前後有雜訊的 JSON', () => {
  assert.deepEqual(extractJSON('結果是 {"x": 1} 請確認'), { x: 1 });
});

test('無 JSON 拋錯', () => {
  assert.throws(() => extractJSON('完全沒有 JSON'), /無法解析/);
  assert.throws(() => extractJSON(''), /無法解析/);
  assert.throws(() => extractJSON(null), /無法解析/);
  assert.throws(() => extractJSON(undefined), /無法解析/);
});
