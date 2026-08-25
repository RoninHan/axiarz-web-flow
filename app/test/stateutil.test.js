const { test } = require('node:test');
const assert = require('node:assert');
const { initialProjectState } = require('../infrastructure/stateutil');

test('新專案建立新版 renderer 可恢復的初始狀態', () => {
  const state = initialProjectState(null, '2026-08-17T00:00:00.000Z');
  assert.equal(state.activeStage, 1);
  assert.equal(state.statuses[1], 'review');
  assert.equal(state.createdAt, '2026-08-17T00:00:00.000Z');
});

test('開啟既有專案不覆蓋續跑狀態', () => {
  const existing = {
    activeStage: 4,
    statuses: { 1: 'done', 2: 'done', 3: 'done', 4: 'interrupted' },
    reqText: '既有需求',
  };
  assert.equal(initialProjectState(existing), existing);
  assert.equal(existing.activeStage, 4);
});

test('舊版 stage 狀態遷移為新版 statuses', () => {
  const state = initialProjectState({ stage: 3, createdAt: 'old' }, 'now');
  assert.equal(state.activeStage, 3);
  assert.equal(state.statuses[1], 'done');
  assert.equal(state.statuses[2], 'done');
  assert.equal(state.statuses[3], 'review');
  assert.equal(state.statuses[4], 'idle');
  assert.equal(state.createdAt, 'old');
});
