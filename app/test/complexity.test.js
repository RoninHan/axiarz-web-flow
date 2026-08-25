const { test } = require('node:test');
const assert = require('node:assert');
const { assessComplexity, authLevelOf } = require('../modules/planning/complexity');

// 單表備忘錄:1 表 / 0 FK / 1 端點 / 無認證 → 預期 S
function memoSpec() {
  return {
    features: [{ id: 'F-01', name: '備忘錄', priority: 'P0' }],
    dataModels: [{
      table: 'notes',
      fields: [
        { name: 'id', type: 'int', constraints: ['pk'], fk: '' },
        { name: 'content', type: 'text', constraints: [], fk: '' },
      ],
    }],
    apiContracts: [
      { method: 'GET', path: '/api/notes', auth: 'none', request: '', response: '200: Note[]' },
    ],
    techStack: { selected: 'fullstack-js', extraRequirement: '' },
    deployment: { target: 'local' },
  };
}

// 任務管理:6 功能 / 3 表(含 FK)/ 10 端點 / 含 admin + member 認證 → 預期 M
function taskMgmtSpec() {
  return {
    features: [
      { id: 'F-01', name: '登入', priority: 'P0' },
      { id: 'F-02', name: '專案 CRUD', priority: 'P0' },
      { id: 'F-03', name: '任務 CRUD', priority: 'P0' },
      { id: 'F-04', name: '看板', priority: 'P1' },
      { id: 'F-05', name: '統計', priority: 'P1' },
      { id: 'F-06', name: '權限', priority: 'P0' },
    ],
    dataModels: [
      { table: 'users', fields: [
        { name: 'id', type: 'uuid', constraints: ['pk'], fk: '' },
        { name: 'email', type: 'string', constraints: ['nn', 'uq'], fk: '' },
        { name: 'role', type: 'enum', constraints: ['nn'], fk: '' },
      ] },
      { table: 'projects', fields: [
        { name: 'id', type: 'uuid', constraints: ['pk'], fk: '' },
        { name: 'ownerId', type: 'uuid', constraints: ['nn'], fk: 'users.id' },
      ] },
      { table: 'tasks', fields: [
        { name: 'id', type: 'uuid', constraints: ['pk'], fk: '' },
        { name: 'projectId', type: 'uuid', constraints: ['nn'], fk: 'projects.id' },
        { name: 'assigneeId', type: 'uuid', constraints: [], fk: 'users.id' },
        { name: 'title', type: 'string', constraints: ['nn'], fk: '' },
      ] },
    ],
    apiContracts: [
      { method: 'POST', path: '/api/v1/auth/login', auth: 'none' },
      { method: 'GET', path: '/api/v1/projects', auth: 'member+' },
      { method: 'POST', path: '/api/v1/projects', auth: 'admin' },
      { method: 'GET', path: '/api/v1/projects/:projectId', auth: 'member+' },
      { method: 'DELETE', path: '/api/v1/projects/:projectId', auth: 'admin' },
      { method: 'POST', path: '/api/v1/projects/:projectId/tasks', auth: 'member+' },
      { method: 'GET', path: '/api/v1/tasks/:taskId', auth: 'member+' },
      { method: 'PATCH', path: '/api/v1/tasks/:taskId', auth: 'assignee/admin' },
      { method: 'DELETE', path: '/api/v1/tasks/:taskId', auth: 'assignee/admin' },
      { method: 'GET', path: '/api/v1/stats', auth: 'member+' },
    ],
    techStack: { selected: 'fullstack-js', extraRequirement: '' },
    deployment: { target: 'local' },
  };
}

// N 表規格(用於測 L 規模閾值)
function manyTables(n) {
  const tables = [];
  for (let i = 0; i < n; i++) {
    tables.push({ table: 't' + i, fields: [{ name: 'id', type: 'int', constraints: ['pk'], fk: '' }] });
  }
  return {
    features: [{ id: 'F-01', name: '大系統', priority: 'P0' }],
    dataModels: tables,
    apiContracts: [{ method: 'GET', path: '/api/items', auth: 'none' }],
    techStack: { selected: 'fullstack-js', extraRequirement: '' },
    deployment: { target: 'local' },
  };
}

test('單表備忘錄 → S,階段 3/4 auto、5/6 report', () => {
  const r = assessComplexity(memoSpec());
  assert.equal(r.tier, 'S');
  assert.equal(r.gatePlan[3], 'auto');
  assert.equal(r.gatePlan[4], 'auto');
  assert.equal(r.gatePlan[5], 'report');
  assert.equal(r.gatePlan[6], 'report');
});

test('任務管理(auth + 3 表 + 10 端點)→ M,階段 3/4/5 gate', () => {
  const r = assessComplexity(taskMgmtSpec());
  assert.equal(r.tier, 'M');
  assert.equal(r.gatePlan[3], 'gate');
  assert.equal(r.gatePlan[4], 'gate');
  assert.equal(r.gatePlan[5], 'gate');
  assert.equal(r.gatePlan[6], 'report');
});

test('15 表 → L,審查(階段 6)為強制 gate', () => {
  const r = assessComplexity(manyTables(15));
  assert.equal(r.tier, 'L');
  assert.equal(r.gatePlan[6], 'gate');
});

test('單表但有登入 → 永不 S(硬規則 H1)', () => {
  const spec = memoSpec();
  spec.apiContracts.push({ method: 'POST', path: '/api/auth/login', auth: 'none' });
  spec.apiContracts.push({ method: 'GET', path: '/api/notes', auth: 'member+' });
  const r = assessComplexity(spec);
  assert.notEqual(r.tier, 'S');
  assert.equal(r.tier, 'M');
});

test('空規格 / 缺欄位不拋錯 → 保守 M', () => {
  assert.equal(assessComplexity(null).tier, 'M');
  assert.equal(assessComplexity(undefined).tier, 'M');
  assert.equal(assessComplexity({}).tier, 'M');
  assert.equal(assessComplexity({ features: [], dataModels: [], apiContracts: [] }).tier, 'M');
});

test('authLevelOf 權限等級映射', () => {
  assert.equal(authLevelOf('none'), 0);
  assert.equal(authLevelOf(''), 0);
  assert.equal(authLevelOf(undefined), 0);
  assert.equal(authLevelOf('member+'), 1);
  assert.equal(authLevelOf('member'), 1);
  assert.equal(authLevelOf('admin'), 2);
  assert.equal(authLevelOf('assignee/admin'), 2);
  assert.equal(authLevelOf('owner'), 2);
});

test('複雜集成關鍵字 → 強制 L', () => {
  const spec = memoSpec();
  spec.techStack.extraRequirement = '需要支持多租戶與支付整合';
  const r = assessComplexity(spec);
  assert.equal(r.tier, 'L');
});
