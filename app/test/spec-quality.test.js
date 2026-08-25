const test = require('node:test');
const assert = require('node:assert/strict');
const { migrateRequirement, analyzeRequirement, buildClarifications, validateSpec, diffArtifacts, diffRequirement, migrationPreview } = require('../modules/planning/spec-quality');

test('旧自由文本迁移为版本化需求资产', () => {
  const asset = migrateRequirement(null, '建立一个内部工单管理系统，供员工和主管协作处理服务请求。');
  assert.equal(asset.schemaVersion, 2);
  assert.match(asset.summary, /工单/);
  assert.ok(Array.isArray(asset.clarifications));
});

test('需求门禁要求目标、角色、流程与验收标准', () => {
  const incomplete = migrateRequirement({ summary: '建立一个内部工单管理系统，供员工和主管协作处理服务请求。' });
  assert.equal(analyzeRequirement(incomplete).gate.ok, false);
  assert.ok(buildClarifications(incomplete).some((item) => item.severity === 'blocker'));
  const complete = migrateRequirement({ summary: incomplete.summary, goals: ['减少处理时长'], roles: ['员工'], workflows: ['提交并处理工单'], acceptanceCriteria: ['提交后返回工单编号'] });
  assert.equal(analyzeRequirement(complete).gate.ok, true);
});

test('需求澄清提供可选择答案并兼容旧版与自定义选项', () => {
  const incomplete = migrateRequirement({ summary: '建立一个内部工单管理系统，供员工和主管协作处理服务请求。' });
  const generated = buildClarifications(incomplete);
  assert.ok(generated.length > 0);
  assert.ok(generated.every((item) => Array.isArray(item.options) && item.options.length >= 2));
  const migrated = migrateRequirement({ clarifications: [{ topic: '角色', question: '谁使用？', options: ['员工', '主管', '员工'], answer: '员工' }] });
  assert.deepEqual(migrated.clarifications[0].options, ['员工', '主管', '员工']);
  assert.equal(migrated.clarifications[0].answer, '员工');
});

function validSpec() {
  return {
    features: [{ id: 'F-01', name: '工单列表', description: '查看工单', priority: 'P0', dependsOn: [], acceptanceCriteria: ['登录后可查看列表'] }],
    dataModels: [{ table: 'tickets', featureIds: ['F-01'], fields: [{ name: 'id', type: 'uuid', constraints: ['pk'], fk: '' }] }],
    apiContracts: [{ method: 'GET', path: '/api/tickets', auth: 'member', request: {}, response: { items: [] }, featureIds: ['F-01'] }],
    techStack: { selected: 'fullstack-js' }, deployment: { target: 'local' },
  };
}

test('完整规格通过结构、语义、追踪和能力门禁', () => {
  const quality = validateSpec(validSpec());
  assert.equal(quality.gate.ok, true);
  assert.equal(quality.traceability.p0Coverage, 100);
});

test('已描述的非原生技术栈由通用工程 Agent 接管', () => {
  const spec = validSpec();
  spec.techStack = {
    selected: 'next-postgres',
    options: [{ id: 'next-postgres', label: 'Next.js + PostgreSQL', frontend: 'React', backend: 'Next.js', db: 'PostgreSQL' }],
  };
  const quality = validateSpec(spec);
  assert.equal(quality.stack.supported, true);
  assert.equal(quality.stack.mode, 'generic-agent');
  assert.equal(quality.stack.code, true);
  assert.equal(quality.gate.ok, true);
});

test('纯展示功能只要求验收标准，不强制关联后端模型和 API', () => {
  const spec = validSpec();
  spec.features.push({ id: 'F-02', name: '关于我们页面', description: '展示企业使命、愿景和发展历程', priority: 'P0', dependsOn: [], acceptanceCriteria: ['访问页面时可查看企业介绍'] });
  const quality = validateSpec(spec);
  const row = quality.traceability.rows.find((item) => item.featureId === 'F-02');
  assert.equal(row.requiresBackend, false);
  assert.deepEqual(row.missing, []);
  assert.equal(quality.traceability.p0Coverage, 100);
});

test('动态 P0 功能明确报告具体缺失项', () => {
  const spec = validSpec();
  spec.features.push({ id: 'F-02', name: '新闻动态管理', description: '管理员发布和编辑新闻', priority: 'P0', dependsOn: [], acceptanceCriteria: [] });
  const quality = validateSpec(spec);
  const row = quality.traceability.rows.find((item) => item.featureId === 'F-02');
  assert.deepEqual(row.missing, ['验收标准', '关联数据模型', '关联 API 契约']);
  assert.match(quality.errors.find((item) => item.code === 'P0_COVERAGE').message, /F-02.*验收标准.*数据模型.*API/);
});

test('规格识别循环依赖、无效外键、缺失追踪与不支持技术栈', () => {
  const spec = validSpec();
  spec.features[0].dependsOn = ['F-01'];
  spec.dataModels[0].fields[0].fk = 'users.id';
  spec.apiContracts[0].featureIds = [];
  spec.techStack.selected = 'next';
  const quality = validateSpec(spec);
  assert.equal(quality.gate.ok, false);
  for (const code of ['FEATURE_CYCLE', 'FOREIGN_KEY', 'P0_COVERAGE', 'STACK_UNSUPPORTED']) assert.ok(quality.errors.some((entry) => entry.code === code), code);
});

test('规格变更准确标记下游设计、代码、测试和 Review 失效', () => {
  const before = validSpec(); const after = structuredClone(before); after.features[0].name = '我的工单';
  assert.deepEqual(diffArtifacts(before, after).invalidateStages, [3, 4, 5, 6]);
  assert.equal(diffArtifacts(before, structuredClone(before)).changed, false);
});

test('需求变更标记规格到 Review 全部下游失效', () => {
  const before = migrateRequirement({ summary: '建立一个完整的内部工单系统用于跟踪请求和处理结果。' });
  const after = { ...before, roles: ['员工'] };
  assert.deepEqual(diffRequirement(before, after).invalidateStages, [2, 3, 4, 5, 6]);
});

test('历史工作区迁移只生成预览并补齐验收与追踪关系', () => {
  const old = validSpec();
  delete old.features[0].acceptanceCriteria;
  delete old.dataModels[0].featureIds;
  delete old.apiContracts[0].featureIds;
  const preview = migrationPreview(null, old, '一个供员工处理内部工单的管理系统，需要登录、列表和状态跟踪。');
  assert.equal(preview.version, 1);
  assert.ok(preview.requirement.acceptanceCriteria.length > 0);
  assert.deepEqual(preview.spec.dataModels[0].featureIds, ['F-01']);
  assert.deepEqual(preview.spec.apiContracts[0].featureIds, ['F-01']);
  assert.equal(preview.specQuality.traceability.p0Coverage, 100);
  assert.notEqual(preview.spec, old);
});
