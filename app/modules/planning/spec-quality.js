const crypto = require('crypto');
const { hasStack, resolveStack } = require('./stacks');

const REQUIREMENT_SCHEMA_VERSION = 2;
const SPEC_QUALITY_VERSION = 2;
const SUPPORTED_STACKS = Object.freeze({
  'fullstack-js': { code: true, test: true, deploy: ['local'], label: 'Express + SQLite + Vanilla JS' },
});

function stackCapability(spec) {
  const tech = spec && spec.techStack || {};
  const selected = tech.selected;
  if (hasStack(selected)) {
    const adapter = resolveStack(selected);
    return { supported: true, id: selected, code: adapter.capabilities.codegen, test: adapter.capabilities.test, deploy: ['local'], label: adapter.label, capabilities: adapter.capabilities, mode: adapter.mode || 'native-adapter', reason: adapter.mode === 'generic-agent' ? '由通用工程 Agent 按自定义技术栈动态实施' : undefined };
  }
  if (String(selected || '').startsWith('custom-')) return { supported: false, id: selected, reason: '自定义技术栈适配器尚未注册或已被移除' };
  const option = (Array.isArray(tech.options) ? tech.options : []).find((item) => item.id === selected) || (selected === 'custom' ? tech.customStack : null);
  const backend = String(option && option.backend || '').toLowerCase();
  const db = String(option && option.db || '').toLowerCase();
  const frontend = String(option && option.frontend || '').toLowerCase();
  if ((backend.includes('express') || backend.includes('node')) && db.includes('sqlite') && (!frontend || frontend.includes('html') || frontend.includes('vanilla') || frontend.includes('javascript') || frontend === 'js')) {
    return { supported: true, id: selected, code: true, test: true, deploy: ['local'], label: option.label || 'Express + SQLite + Vanilla JS' };
  }
  if (option && (frontend || backend)) {
    return {
      supported: true,
      id: selected,
      code: true,
      test: true,
      deploy: ['local'],
      label: option.label || [option.frontend, option.backend, option.db].filter(Boolean).join(' + ') || selected,
      mode: 'generic-agent',
      reason: '由通用工程 Agent 动态实施，并在运行时探测测试、构建与启动命令',
    };
  }
  return { supported: false, id: selected || '', reason: '所选技术栈尚未接入代码生成器与测试适配器' };
}

function list(value) {
  if (Array.isArray(value)) return value.map((item) => String(item || '').trim()).filter(Boolean);
  return String(value || '').split(/\r?\n|，|,/).map((item) => item.trim()).filter(Boolean);
}

function id(prefix, value) {
  return `${prefix}-${crypto.createHash('sha1').update(String(value)).digest('hex').slice(0, 8)}`;
}

const CLARIFICATION_OPTIONS = Object.freeze({
  summary: ['面向内部员工提升核心业务处理效率', '面向客户提供自助服务并降低人工成本'],
  goals: ['缩短核心流程处理时间并降低错误率', '提升用户自助完成率与服务满意度'],
  roles: ['普通用户与管理员', '员工、主管与管理员'],
  workflows: ['登录、完成核心任务、查看处理结果', '提交申请、审核处理、通知结果'],
  acceptanceCriteria: ['核心成功路径可通过自动化测试验证', '成功与失败路径均需通过自动化测试验证'],
  nonFunctional: ['采用常规生产级安全、性能与可用性要求', '本期仅满足基础可用性，无额外非功能指标'],
  constraints: ['无指定技术栈或交付约束', '优先使用当前内置技术栈并支持本地部署'],
});

function migrateRequirement(value, fallbackText = '') {
  const now = new Date().toISOString();
  const source = value && typeof value === 'object' ? value : {};
  const acceptanceCriteria = (source.acceptanceCriteria || []).map((item, index) => typeof item === 'string'
    ? { id: `AC-${String(index + 1).padStart(2, '0')}`, text: item, priority: 'P0' }
    : { id: item.id || `AC-${String(index + 1).padStart(2, '0')}`, text: String(item.text || ''), priority: item.priority === 'P1' ? 'P1' : 'P0' });
  return {
    schemaVersion: REQUIREMENT_SCHEMA_VERSION,
    revision: Number(source.revision || 1),
    title: String(source.title || '').trim(),
    summary: String(source.summary || source.rawText || fallbackText || '').trim(),
    goals: list(source.goals),
    roles: list(source.roles),
    workflows: list(source.workflows),
    permissions: list(source.permissions),
    acceptanceCriteria,
    nonFunctional: list(source.nonFunctional),
    constraints: list(source.constraints),
    outOfScope: list(source.outOfScope),
    clarifications: Array.isArray(source.clarifications) ? source.clarifications.map((item) => ({
      id: item.id || id('CL', item.question || item.topic || JSON.stringify(item)),
      topic: String(item.topic || '需求'), question: String(item.question || ''), answer: String(item.answer || ''),
      options: list(item.options).slice(0, 4),
      severity: ['blocker', 'warning', 'info'].includes(item.severity) ? item.severity : 'warning',
      status: ['answered', 'ignored'].includes(item.status) ? item.status : 'open',
    })) : [],
    createdAt: source.createdAt || now,
    updatedAt: now,
  };
}

function analyzeRequirement(asset) {
  const issues = [];
  const add = (field, severity, message, question) => issues.push({ id: id('RQ', `${field}:${message}`), field, severity, message, question });
  if (asset.summary.length < 20) add('summary', 'blocker', '需求摘要至少需要 20 个字符', '这个产品要解决什么问题，目标用户是谁？');
  if (!asset.goals.length) add('goals', 'blocker', '缺少可衡量的业务目标', '项目成功后应改善哪些指标或结果？');
  if (!asset.roles.length) add('roles', 'blocker', '缺少用户角色', '哪些角色会使用系统？');
  if (!asset.workflows.length) add('workflows', 'blocker', '缺少核心业务流程', '用户完成核心任务需要哪些步骤？');
  if (!asset.acceptanceCriteria.length) add('acceptanceCriteria', 'blocker', '缺少验收标准', '至少列出一个可验证的 P0 验收标准。');
  if (!asset.nonFunctional.length) add('nonFunctional', 'warning', '缺少性能、安全或可用性要求', '是否有性能、安全、兼容性或审计要求？');
  if (!asset.constraints.length) add('constraints', 'warning', '缺少技术或交付约束', '是否限定技术栈、部署环境或交付周期？');
  const unresolved = (asset.clarifications || []).filter((item) => item.status === 'open' && item.severity === 'blocker');
  const required = 5;
  const present = [asset.summary.length >= 20, asset.goals.length > 0, asset.roles.length > 0, asset.workflows.length > 0, asset.acceptanceCriteria.length > 0].filter(Boolean).length;
  const completeness = Math.round((present / required) * 100);
  return { version: 1, completeness, issues, unresolvedBlockers: unresolved.length, gate: { ok: completeness >= 80 && !issues.some((issue) => issue.severity === 'blocker') && unresolved.length === 0, issues: [...issues.filter((issue) => issue.severity === 'blocker').map((issue) => issue.message), ...unresolved.map((item) => `未回答：${item.question}`)] } };
}

function buildClarifications(asset) {
  const analysis = analyzeRequirement(asset);
  const existing = new Set((asset.clarifications || []).map((item) => item.question));
  return analysis.issues.filter((issue) => issue.question && !existing.has(issue.question)).map((issue) => ({
    id: id('CL', issue.question), topic: issue.field, question: issue.question, answer: '', options: CLARIFICATION_OPTIONS[issue.field] || [], severity: issue.severity, status: 'open',
  }));
}

function issue(code, severity, path, message) { return { id: id('SP', `${code}:${path}:${message}`), code, severity, path, message }; }

function featureRequiresBackend(feature) {
  const text = `${feature && feature.name || ''} ${feature && feature.description || ''}`.toLowerCase();
  return /(管理|创建|新增|编辑|删除|发布|提交|保存|登录|注册|认证|授权|用户|账号|表单|留言|上传|搜索|支付|订单|工单|审批|审核|数据|统计|同步|通知|api|crud|admin|login|register|auth|manage|create|update|delete|submit|search|upload|payment)/i.test(text);
}

function validateSpec(spec) {
  const errors = [];
  const warnings = [];
  const push = (entry) => (entry.severity === 'error' ? errors : warnings).push(entry);
  if (!spec || typeof spec !== 'object') return { version: SPEC_QUALITY_VERSION, score: 0, errors: [issue('SPEC_TYPE', 'error', '/', '规格必须是 JSON 对象')], warnings, traceability: { rows: [], p0Coverage: 0, uncoveredP0: [] }, stack: { supported: false, reason: '缺少技术栈' }, gate: { ok: false, issues: ['规格格式无效'] } };
  const features = Array.isArray(spec.features) ? spec.features : [];
  const models = Array.isArray(spec.dataModels) ? spec.dataModels : [];
  const apis = Array.isArray(spec.apiContracts) ? spec.apiContracts : [];
  if (!features.length) push(issue('FEATURES_EMPTY', 'error', '/features', '至少需要一个功能'));
  if (!models.length) push(issue('MODELS_EMPTY', 'error', '/dataModels', '至少需要一个数据模型'));
  if (!apis.length) push(issue('APIS_EMPTY', 'error', '/apiContracts', '至少需要一个 API 契约'));
  const featureIds = new Set();
  features.forEach((feature, index) => {
    const path = `/features/${index}`;
    if (!/^F-\d{2,}$/.test(String(feature.id || ''))) push(issue('FEATURE_ID', 'error', `${path}/id`, '功能 ID 必须符合 F-01 格式'));
    if (featureIds.has(feature.id)) push(issue('FEATURE_DUPLICATE', 'error', `${path}/id`, `功能 ID 重复：${feature.id}`));
    featureIds.add(feature.id);
    if (!String(feature.name || '').trim()) push(issue('FEATURE_NAME', 'error', `${path}/name`, '功能名称不能为空'));
    if (!['P0', 'P1'].includes(feature.priority)) push(issue('FEATURE_PRIORITY', 'error', `${path}/priority`, '优先级必须是 P0 或 P1'));
  });
  const graph = new Map(features.map((feature) => [feature.id, Array.isArray(feature.dependsOn) ? feature.dependsOn : []]));
  for (const [fid, deps] of graph) for (const dep of deps) if (!graph.has(dep)) push(issue('FEATURE_DEPENDENCY', 'error', `/features/${fid}/dependsOn`, `依赖不存在：${dep}`));
  const visiting = new Set(); const visited = new Set();
  const cycle = (node) => { if (visiting.has(node)) return true; if (visited.has(node)) return false; visiting.add(node); for (const dep of graph.get(node) || []) if (cycle(dep)) return true; visiting.delete(node); visited.add(node); return false; };
  for (const fid of graph.keys()) if (cycle(fid)) { push(issue('FEATURE_CYCLE', 'error', '/features', '功能依赖存在循环')); break; }
  const modelFields = new Set();
  models.forEach((model, mi) => {
    if (!String(model.table || '').trim()) push(issue('MODEL_NAME', 'error', `/dataModels/${mi}/table`, '数据表名称不能为空'));
    const fields = Array.isArray(model.fields) ? model.fields : [];
    if (!fields.length) push(issue('MODEL_FIELDS', 'error', `/dataModels/${mi}/fields`, '数据表至少需要一个字段'));
    fields.forEach((field) => modelFields.add(`${model.table}.${field.name}`));
    if (!Array.isArray(model.featureIds) || !model.featureIds.length) push(issue('MODEL_TRACE', 'warning', `/dataModels/${mi}/featureIds`, '数据模型未关联功能 ID'));
    else for (const fid of model.featureIds) if (!featureIds.has(fid)) push(issue('MODEL_FEATURE', 'error', `/dataModels/${mi}/featureIds`, `关联功能不存在：${fid}`));
  });
  models.forEach((model, mi) => (model.fields || []).forEach((field, fi) => {
    if (field.fk && !modelFields.has(field.fk)) push(issue('FOREIGN_KEY', 'error', `/dataModels/${mi}/fields/${fi}/fk`, `外键不存在：${field.fk}`));
  }));
  const endpointKeys = new Set();
  apis.forEach((api, index) => {
    const path = `/apiContracts/${index}`;
    const method = String(api.method || '').toUpperCase(); const url = String(api.path || '');
    if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) push(issue('API_METHOD', 'error', `${path}/method`, 'API 方法无效'));
    if (!/^\/api\/[a-z0-9:_/-]+$/i.test(url)) push(issue('API_PATH', 'error', `${path}/path`, 'API 路径必须以 /api/ 开头'));
    const key = `${method} ${url}`; if (endpointKeys.has(key)) push(issue('API_DUPLICATE', 'error', path, `API 重复：${key}`)); endpointKeys.add(key);
    if (api.request == null || typeof api.request !== 'object') push(issue('API_REQUEST', 'error', `${path}/request`, '请求契约必须是对象'));
    if (api.response == null || typeof api.response !== 'object' || !Object.keys(api.response).length) push(issue('API_RESPONSE', 'error', `${path}/response`, '响应契约不能为空'));
    const responseText = JSON.stringify(api.response || {});
    if (method === 'POST' && !/\/auth\/(login|logout)/.test(url) && !/201/.test(responseText)) push(issue('API_STATUS_CREATE', 'error', `${path}/response`, 'POST 创建接口必须声明 201 状态码'));
    if (method === 'DELETE' && !/204/.test(responseText)) push(issue('API_STATUS_DELETE', 'error', `${path}/response`, 'DELETE 接口必须声明 204 状态码'));
    if (String(api.auth || '').toLowerCase() !== 'none' && !/401|403/.test(responseText)) push(issue('API_AUTH_STATUS', 'warning', `${path}/response`, '受保护接口建议声明 401/403 响应'));
    if (!String(api.auth || '').trim()) push(issue('API_AUTH', 'error', `${path}/auth`, '必须声明权限，公开接口使用 none'));
    if (!Array.isArray(api.featureIds) || !api.featureIds.length) push(issue('API_TRACE', 'warning', `${path}/featureIds`, 'API 未关联功能 ID'));
    else for (const fid of api.featureIds) if (!featureIds.has(fid)) push(issue('API_FEATURE', 'error', `${path}/featureIds`, `关联功能不存在：${fid}`));
  });
  const rows = features.map((feature, featureIndex) => {
    const linkedApis = apis.filter((api) => Array.isArray(api.featureIds) && api.featureIds.includes(feature.id));
    const linkedModels = models.filter((model) => Array.isArray(model.featureIds) && model.featureIds.includes(feature.id));
    const criteria = Array.isArray(feature.acceptanceCriteria) ? feature.acceptanceCriteria.filter(Boolean) : [];
    const requiresBackend = featureRequiresBackend(feature);
    const permissionCovered = !requiresBackend || (linkedApis.length > 0 && linkedApis.every((api) => String(api.auth || '').trim().length > 0));
    const missing = [];
    if (!criteria.length) missing.push('验收标准');
    if (requiresBackend && !linkedModels.length) missing.push('关联数据模型');
    if (requiresBackend && !linkedApis.length) missing.push('关联 API 契约');
    if (requiresBackend && linkedApis.length > 0 && !permissionCovered) missing.push('API 权限声明');
    const covered = missing.length === 0;
    return { featureId: feature.id, featureIndex, priority: feature.priority, name: feature.name, modelCount: linkedModels.length, apiCount: linkedApis.length, acceptanceCount: criteria.length, permissionCovered, requiresBackend, missing, covered };
  });
  const p0 = rows.filter((row) => row.priority === 'P0');
  const uncoveredRows = p0.filter((row) => !row.covered);
  const uncoveredP0 = uncoveredRows.map((row) => row.featureId);
  const p0Coverage = p0.length ? Math.round(((p0.length - uncoveredP0.length) / p0.length) * 100) : 100;
  uncoveredRows.forEach((row) => push(issue(
    'P0_COVERAGE',
    'error',
    `/features/${row.featureIndex}`,
    `${row.featureId}「${row.name || '未命名功能'}」无法通过 P0 门禁：缺少${row.missing.join('、')}`,
  )));
  const stack = stackCapability(spec);
  if (!stack.supported) push(issue('STACK_UNSUPPORTED', 'error', '/techStack/selected', stack.reason));
  const score = Math.max(0, 100 - errors.length * 12 - warnings.length * 3);
  const gateIssues = [...errors.map((entry) => entry.message), ...(p0Coverage < 100 ? [`P0 覆盖率 ${p0Coverage}%`] : [])];
  return { version: SPEC_QUALITY_VERSION, score, errors, warnings, traceability: { rows, p0Coverage, uncoveredP0 }, stack, gate: { ok: errors.length === 0 && p0Coverage === 100 && stack.supported, issues: [...new Set(gateIssues)] } };
}

function diffArtifacts(before, after) {
  const stable = (value) => JSON.stringify(value || null);
  const changes = [];
  for (const key of ['features', 'dataModels', 'apiContracts', 'techStack', 'deployment']) if (stable(before && before[key]) !== stable(after && after[key])) changes.push(key);
  return { changed: changes.length > 0, sections: changes, invalidateStages: changes.length ? [3, 4, 5, 6] : [] };
}

function diffRequirement(before, after) {
  const fields = ['title', 'summary', 'goals', 'roles', 'workflows', 'permissions', 'acceptanceCriteria', 'nonFunctional', 'constraints', 'outOfScope'];
  const sections = fields.filter((field) => JSON.stringify(before && before[field] || null) !== JSON.stringify(after && after[field] || null));
  return { changed: sections.length > 0, sections, invalidateStages: sections.length ? [2, 3, 4, 5, 6] : [] };
}

function migrationPreview(oldRequirement, oldSpec, fallbackText = '') {
  const requirement = migrateRequirement(oldRequirement, fallbackText);
  const spec = JSON.parse(JSON.stringify(oldSpec || {}));
  const features = Array.isArray(spec.features) ? spec.features : [];
  const p0 = features.filter((feature) => feature.priority === 'P0');
  const fallbackFeature = (p0[0] || features[0] || {}).id;
  if (!requirement.title) requirement.title = String(spec.name || spec.projectName || '历史工作区');
  if (!requirement.goals.length) requirement.goals = ['完成核心业务流程并通过自动化验收'];
  if (!requirement.roles.length) {
    const auth = (spec.apiContracts || []).map((api) => String(api.auth || '')).filter((value) => value && value !== 'none');
    requirement.roles = [...new Set(auth.length ? auth : ['用户'])];
  }
  if (!requirement.workflows.length) requirement.workflows = features.slice(0, 8).map((feature) => String(feature.name || feature.description || '')).filter(Boolean);
  if (!requirement.acceptanceCriteria.length) requirement.acceptanceCriteria = p0.map((feature, index) => ({ id: `AC-${String(index + 1).padStart(2, '0')}`, text: `${feature.name} 的主要成功路径可由自动化测试验证`, priority: 'P0' }));
  requirement.updatedAt = new Date().toISOString();
  features.forEach((feature) => {
    if (!Array.isArray(feature.acceptanceCriteria) || !feature.acceptanceCriteria.length) feature.acceptanceCriteria = [`${feature.name} 的成功路径返回预期结果`];
    if (!Array.isArray(feature.dependsOn)) feature.dependsOn = [];
  });
  const words = (value) => String(value || '').toLowerCase().split(/[^a-z0-9\u4e00-\u9fff]+/).filter((word) => word.length > 1);
  const matchFeatures = (text) => {
    const haystack = String(text || '').toLowerCase();
    const matched = features.filter((feature) => words(`${feature.name} ${feature.description}`).some((word) => haystack.includes(word))).map((feature) => feature.id);
    return matched.length ? matched : fallbackFeature ? [fallbackFeature] : [];
  };
  (spec.dataModels || []).forEach((model) => { if (!Array.isArray(model.featureIds) || !model.featureIds.length) model.featureIds = matchFeatures(model.table); });
  (spec.apiContracts || []).forEach((api) => { if (!Array.isArray(api.featureIds) || !api.featureIds.length) api.featureIds = matchFeatures(api.path); });
  const requirementQuality = analyzeRequirement(requirement);
  const specQuality = validateSpec(spec);
  return {
    version: 1, generatedAt: new Date().toISOString(), requirement, spec, requirementQuality, specQuality,
    changes: { requirement: diffRequirement(oldRequirement, requirement), spec: diffArtifacts(oldSpec, spec) },
    warnings: ['迁移建议由规则生成，写入前应检查角色、验收标准和功能关联。'],
  };
}

module.exports = { REQUIREMENT_SCHEMA_VERSION, SPEC_QUALITY_VERSION, SUPPORTED_STACKS, stackCapability, migrateRequirement, analyzeRequirement, buildClarifications, validateSpec, diffArtifacts, diffRequirement, migrationPreview };
