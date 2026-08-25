const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { runCommand } = require('../../infrastructure/runner');
const { callLLM, extractJSON, savePrompt } = require('../ai/llm');
const { loadBuiltinSkill, skillPrompt } = require('../../packages/application/skill-registry');

const OPENPENCIL_SKILL = 'openpencil-design';

function resolveDesignSkill(options = {}) {
  return options.skill || loadBuiltinSkill(OPENPENCIL_SKILL, options);
}

function skillIdentity(skill) {
  return { name: skill.name, version: skill.version, hash: skill.hash, source: skill.source };
}

function resolveRuntime(options = {}) {
  const env = options.env || process.env;
  const roots = options.roots || [
    options.resourcesPath && path.join(options.resourcesPath, 'openpencil-runtime'),
    // 开发模式下 process.resourcesPath 指向 Electron.framework/Resources，
    // 实际内置运行时位于应用目录 app/resources。
    path.join(__dirname, '..', '..', 'resources', 'openpencil-runtime'),
  ];
  const nodeCandidates = [
    env.TASKFLOW_OPENPENCIL_NODE,
    options.nodeBin,
    options.resourcesPath && path.join(options.resourcesPath, 'pi-runtime', 'node_modules', 'node', 'bin', process.platform === 'win32' ? 'node.exe' : 'node'),
    path.join(__dirname, '..', '..', 'resources', 'pi-runtime', 'node_modules', 'node', 'bin', process.platform === 'win32' ? 'node.exe' : 'node'),
  ].filter(Boolean);
  for (const root of roots.filter(Boolean)) {
    const cli = path.join(root, 'node_modules', '@open-pencil', 'cli', 'bin', 'openpencil.js');
    const runner = path.join(root, 'openpencil-runner.cjs');
    if (!fs.existsSync(cli) || !fs.existsSync(runner)) continue;
    const node = nodeCandidates.find((candidate) => fs.existsSync(candidate));
    if (node) return { node, cli, runner, version: '0.14.0', source: options.resourcesPath && root.startsWith(options.resourcesPath) ? 'bundled' : 'development' };
  }
  return null;
}

function parseJSON(output) {
  try { return JSON.parse(String(output || '').trim()); } catch { return null; }
}

async function runCLI(runtime, args, context = {}, options = {}) {
  const result = await (options.runCommand || runCommand)({
    cmd: runtime.node,
    args: [runtime.runner, ...args],
    cwd: options.cwd || path.dirname(runtime.cli),
    timeoutMs: options.timeoutMs || 120000,
    signal: context.signal,
    registerCleanup: context.registerCleanup,
    env: { OPENPENCIL_MCP_ROOT: options.projectDir || options.cwd, TASKFLOW_OPENPENCIL_CLI: runtime.cli },
    onOutput: context.onOutput,
    maxOutputBytes: options.maxOutputBytes,
    captureOutput: options.captureOutput,
  });
  // lint 以非 0 表示发现规则问题；只要仍返回合法 JSON，就属于质量报告而不是执行故障。
  const reportedFindings = options.acceptNonZero || (options.acceptNonZeroJSON && parseJSON(result.output) !== null);
  if (result.code !== 0 && !reportedFindings) throw new Error(`OpenPencil ${args[0]} 失敗：${result.output.trim().slice(-1000)}`);
  return result;
}

const LINT_RULES = [
  'no-hardcoded-colors', 'no-default-names', 'prefer-auto-layout', 'consistent-spacing',
  'consistent-radius', 'color-contrast', 'touch-target-size', 'text-style-required',
  'min-text-size', 'no-hidden-layers', 'no-deeply-nested', 'no-empty-frames',
  'pixel-perfect', 'no-groups', 'effect-style-required', 'no-mixed-styles', 'no-detached-instances',
];

function mergeLintReports(reports) {
  const messages = reports.flatMap((report) => Array.isArray(report?.messages) ? report.messages : []);
  return {
    messages,
    errorCount: messages.filter((item) => item.severity === 'error').length,
    warningCount: messages.filter((item) => item.severity === 'warning').length,
    infoCount: messages.filter((item) => item.severity === 'info').length,
  };
}

async function runLint(runtime, source, context, common) {
  const result = await runCLI(runtime, ['lint', source, '--json'], context, { ...common, acceptNonZero: true, maxOutputBytes: 5000000, captureOutput: true });
  const parsed = parseJSON(result.output);
  if (parsed) return { result, report: parsed };
  const parts = [];
  for (const rule of LINT_RULES) {
    const part = await runCLI(runtime, ['lint', source, '--rule', rule, '--json'], context, { ...common, acceptNonZero: true, maxOutputBytes: 1000000, captureOutput: true });
    parts.push(parseJSON(part.output));
  }
  const valid = parts.filter(Boolean);
  if (!valid.length) throw new Error('OpenPencil lint 返回了无法解析的截断报告');
  return { result, report: mergeLintReports(valid) };
}

async function status(options = {}) {
  const runtime = resolveRuntime(options);
  let skill;
  try { skill = resolveDesignSkill(options); }
  catch (error) { return { available: false, version: null, source: null, error: error.message, skill: { available: false, error: error.message } }; }
  const skillStatus = { available: true, ...skillIdentity(skill) };
  if (!runtime) return { available: false, version: null, source: null, error: 'OpenPencil CLI 或 Node 22.19 運行時不可用', skill: skillStatus };
  try {
    const result = await (options.runCommand || runCommand)({ cmd: runtime.node, args: [runtime.runner, '--version'], cwd: options.cwd || path.dirname(runtime.cli), env: { TASKFLOW_OPENPENCIL_CLI: runtime.cli }, timeoutMs: 15000 });
    if (result.code !== 0) throw new Error(result.output.trim() || `exit ${result.code}`);
    return { available: true, version: result.output.trim() || runtime.version, source: runtime.source, error: null, skill: skillStatus };
  } catch (error) {
    return { available: false, version: null, source: runtime.source, error: error.message, skill: skillStatus };
  }
}

async function importPreview(projectDir, context = {}, options = {}) {
  const runtime = resolveRuntime(options);
  if (!runtime) throw new Error('OpenPencil CLI 不可用，請先準備本地運行時');
  const previewDir = path.join(projectDir, '.taskflow', 'ui-preview');
  const html = path.join(previewDir, 'index.html');
  const css = path.join(previewDir, 'style.css');
  if (!fs.existsSync(html) || fs.statSync(html).size === 0) throw new Error('UI 預覽 index.html 不存在或為空，請先重跑 UI 生成');
  const designDir = path.join(projectDir, '.taskflow', 'design');
  fs.mkdirSync(designDir, { recursive: true });
  const output = path.join(designDir, 'source.fig');
  const args = [runtime.runner, 'import', html, '--format', 'fig', '--output', output, '--json'];
  if (fs.existsSync(css) && fs.statSync(css).size > 0) args.push('--css', css);
  const result = await (options.runCommand || runCommand)({
    cmd: runtime.node,
    args,
    cwd: previewDir,
    timeoutMs: 120000,
    signal: context.signal,
    registerCleanup: context.registerCleanup,
    env: { OPENPENCIL_MCP_ROOT: projectDir, TASKFLOW_OPENPENCIL_CLI: runtime.cli },
    onOutput: context.onOutput,
  });
  if (result.code !== 0) throw new Error(`OpenPencil 匯入失敗：${result.output.trim().slice(-1000)}`);
  if (!fs.existsSync(output) || fs.statSync(output).size === 0) throw new Error('OpenPencil 未產生有效 source.fig');
  let summary = null;
  try { summary = JSON.parse(result.output.trim()); }
  catch {
    const line = result.output.trim().split('\n').findLast((item) => item.trim().startsWith('{'));
    try { summary = line ? JSON.parse(line) : null; } catch {}
  }
  const manifest = { schemaVersion: 1, tool: 'openpencil', version: runtime.version, createdAt: new Date().toISOString(), source: '.taskflow/ui-preview/index.html', design: '.taskflow/design/source.fig', summary };
  fs.writeFileSync(path.join(designDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  return { path: '.taskflow/design/source.fig', bytes: fs.statSync(output).size, manifest };
}

const DESIGN_SYSTEM = `你是资深 SaaS 产品设计师。根据产品规格规划可直接进入研发的桌面 Web 应用，只输出 JSON：
{"productName":"产品名","theme":{"primary":"#RRGGBB","accent":"#RRGGBB","background":"#RRGGBB"},"screens":[{"id":"英文短ID","name":"中文页面名","surface":"client|admin","layoutMode":"long-page|viewport|content","type":"marketing|auth|dashboard|list|form|detail","description":"页面目标","fields":[{"label":"字段名","kind":"text|email|password|select|textarea","placeholder":"提示","required":true}],"actions":["主要操作","次要操作"],"columns":["列表列名"],"stats":[{"label":"指标名","value":"示例值"}],"sections":[{"title":"区块标题","items":["真实内容或数据示例"]}]}]}。
生产要求：覆盖主要角色和关键任务；2–6 个页面；官网、企业官网或其他访客可见页面使用 marketing，必须包含公开导航、Hero、产品/服务内容和转化入口，禁止使用后台侧栏；后台管理使用 dashboard/list/form/detail。若需求同时包含官网与 CMS/后台，必须分别规划客户端页面和管理端页面，不得合并为同一个 dashboard。认证页必须有账号、密码、提交动作和辅助入口；列表页必须有搜索/筛选、创建动作、4–7 列和数据示例；表单页必须有真实字段、必填态、取消/提交动作；仪表盘必须有 3–4 个指标和业务数据区；详情页必须有状态、元数据和主要操作。使用真实业务文案，不得把“输入框/按钮/表格”等控件描述当作最终界面内容。颜色必须为 #RRGGBB；不要输出 HTML、CSS、JavaScript 或 Markdown。`;

const DESIGN_OUTLINE_SYSTEM = `你是资深 SaaS 产品设计师。只规划页面目录，不展开控件。只输出 JSON：
{"productName":"产品名","theme":{"primary":"#RRGGBB","accent":"#RRGGBB","background":"#RRGGBB"},"screens":[{"id":"英文短ID","name":"中文页面名","surface":"client|admin","layoutMode":"long-page|viewport|content","type":"marketing|auth|dashboard|list|form|detail","description":"页面目标"}]}。
要求：覆盖关键用户任务，2–6 个页面；官网、企业官网、产品官网等访客端首页及内容页必须使用 marketing，不能使用 dashboard；只有 CMS、运营管理或内部工作台才使用后台类型。若同时要求官网与后台，必须同时规划独立的客户端 marketing 页面和管理端页面。字段必须简短；颜色必须为 #RRGGBB；禁止输出 Markdown。`;

const DESIGN_SCREEN_SYSTEM = `你是资深 SaaS 产品设计师。只展开指定的一个页面，只输出 JSON：
{"id":"英文短ID","name":"中文页面名","surface":"client|admin","layoutMode":"long-page|viewport|content","type":"marketing|auth|dashboard|list|form|detail","description":"页面目标","fields":[{"label":"字段名","kind":"text|email|password|select|textarea","placeholder":"提示","required":true}],"actions":["主要操作","次要操作"],"columns":["列表列名"],"stats":[{"label":"指标名","value":"示例值"}],"sections":[{"title":"区块标题","items":["真实内容或数据示例"]}]}。
要求：只生成给定页面，不增加其他页面；marketing 页包含公开导航、Hero、产品/服务内容、信任信息和 CTA，不出现工作空间侧栏、工单表格或管理员信息；认证页包含账号密码与提交动作；列表页包含 4–7 列；仪表盘包含 3–4 个指标；内容必须是真实业务文案；禁止输出 Markdown。`;

async function planBlueprintIncrementally(spec, settings, context = {}, options = {}) {
  const invoke = options.callLLM || callLLM;
  const skill = resolveDesignSkill(options);
  const outlineSystem = DESIGN_OUTLINE_SYSTEM + skillPrompt(skill);
  const screenSystem = DESIGN_SCREEN_SYSTEM + skillPrompt(skill);
  const specText = JSON.stringify(spec, null, 2).slice(0, 20000);
  const outlineText = await invoke({ system: outlineSystem, user: `spec.json:\n${specText}` }, settings, { ...context, operation: 'OpenPencil 页面目录', responseFormat: 'json', maxTokens: 3000 });
  const outline = extractJSON(outlineText);
  const summaries = (Array.isArray(outline?.screens) ? outline.screens : []).slice(0, 6);
  if (!summaries.length) throw new Error('OpenPencil 页面目录没有有效页面');
  const screens = [];
  // 限制为每批两个请求，兼顾速度与模型服务的并发稳定性。
  for (let index = 0; index < summaries.length; index += 2) {
    const batch = summaries.slice(index, index + 2);
    const generated = await Promise.all(batch.map(async (screen) => {
      const user = `产品：${outline.productName || spec?.name || 'AI 产品'}\n页面摘要：${JSON.stringify(screen)}\n相关规格：${specText}`;
      const text = await invoke({ system: screenSystem, user }, settings, { ...context, operation: `OpenPencil 页面设计 · ${screen.name || screen.id}`, responseFormat: 'json', maxTokens: 3500 });
      return { ...screen, ...extractJSON(text), id: screen.id, name: screen.name, type: screen.type };
    }));
    screens.push(...generated);
  }
  return { productName: outline.productName, theme: outline.theme, screens };
}

function buildDesignHandoff(blueprint, skill) {
  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    skill: skillIdentity(skill),
    productName: blueprint.productName,
    tokens: blueprint.theme,
    surfaces: [...new Set(blueprint.screens.map((screen) => screen.surface))],
    screens: blueprint.screens.map((screen) => ({
      id: screen.id, name: screen.name, surface: screen.surface, type: screen.type, layoutMode: screen.layoutMode,
      purpose: screen.description, fields: screen.fields, actions: screen.actions, columns: screen.columns,
      responsive: screen.layoutMode === 'long-page' ? '桌面内容宽度自适应；窄屏改为单列并折叠公开导航' : '桌面优先；窄屏侧栏折叠、数据区允许横向滚动',
      states: ['loading', 'empty', 'error', 'ready'],
    })),
    implementationRules: [
      '视觉结构、文案与 Token 以 source.fig 和本文件为准',
      '业务行为、权限和接口以 spec.json 与 API 契约为准',
      '实现 loading、empty、error、ready 四类状态',
      '不得将客户端官网实现为后台 dashboard',
    ],
    qualityGates: ['OpenPencil 可解析节点树', 'lint errorCount = 0', '预览根节点尺寸有效', '所有 P0 用户旅程有对应页面'],
  };
}

function validateBlueprint(raw, spec) {
  const hex = (value, fallback) => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value.toUpperCase() : fallback;
  const luminance = (value) => {
    const channels = value.slice(1).match(/.{2}/g).map((part) => parseInt(part, 16) / 255).map((part) => part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4);
    return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
  };
  const darkForWhite = (value, fallback) => 1.05 / (luminance(value) + 0.05) >= 4.5 ? value : fallback;
  const allowedTypes = new Set(['marketing', 'auth', 'dashboard', 'list', 'form', 'detail']);
  const allowedSurfaces = new Set(['client', 'admin']);
  const allowedLayouts = new Set(['long-page', 'viewport', 'content']);
  const allowedFieldKinds = new Set(['text', 'email', 'password', 'select', 'textarea']);
  const fallbackName = String(spec?.name || spec?.projectName || 'AI 产品').slice(0, 60);
  const screens = (Array.isArray(raw?.screens) ? raw.screens : []).slice(0, 8).map((screen, index) => ({
    id: String(screen?.id || `screen-${index + 1}`).replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 40),
    name: String(screen?.name || `页面 ${index + 1}`).slice(0, 60),
    type: allowedTypes.has(screen?.type) ? screen.type : 'dashboard',
    surface: allowedSurfaces.has(screen?.surface) ? screen.surface : screen?.type === 'marketing' ? 'client' : 'admin',
    layoutMode: allowedLayouts.has(screen?.layoutMode) ? screen.layoutMode : screen?.type === 'marketing' ? 'long-page' : screen?.type === 'form' || screen?.type === 'detail' ? 'content' : 'viewport',
    description: String(screen?.description || '').slice(0, 160),
    fields: (Array.isArray(screen?.fields) ? screen.fields : []).slice(0, 8).map((field, fieldIndex) => ({
      label: String(field?.label || `字段 ${fieldIndex + 1}`).slice(0, 50),
      kind: allowedFieldKinds.has(field?.kind) ? field.kind : 'text',
      placeholder: String(field?.placeholder || `请输入${field?.label || ''}`).slice(0, 80),
      required: Boolean(field?.required),
    })),
    actions: (Array.isArray(screen?.actions) ? screen.actions : []).slice(0, 4).map((item) => String(item).slice(0, 40)),
    columns: (Array.isArray(screen?.columns) ? screen.columns : []).slice(0, 7).map((item) => String(item).slice(0, 40)),
    stats: (Array.isArray(screen?.stats) ? screen.stats : []).slice(0, 4).map((item, statIndex) => ({
      label: String(item?.label || `指标 ${statIndex + 1}`).slice(0, 40), value: String(item?.value || '—').slice(0, 24),
    })),
    sections: (Array.isArray(screen?.sections) ? screen.sections : []).slice(0, 4).map((section, sectionIndex) => ({
      title: String(section?.title || `区块 ${sectionIndex + 1}`).slice(0, 60),
      items: (Array.isArray(section?.items) ? section.items : []).slice(0, 6).map((item) => String(item).slice(0, 80)),
    })).filter((section) => section.items.length),
  }));
  if (!screens.length) throw new Error('设计蓝图没有有效页面');
  return {
    productName: String(raw?.productName || fallbackName).slice(0, 60),
    theme: {
      primary: darkForWhite(hex(raw?.theme?.primary, '#0F172A'), '#0F172A'),
      accent: darkForWhite(hex(raw?.theme?.accent, '#0F766E'), '#0F766E'),
      background: hex(raw?.theme?.background, '#F8FAFC'),
    },
    screens,
  };
}

function compilePenDocument(blueprint) {
  let sequence = 0;
  const id = (prefix) => `${prefix}-${++sequence}`;
  const text = (name, content, size = 16, color = '$--text', weight = 400, extra = {}) => {
    const lines = String(content).split('\n');
    const measuredWidth = Math.min(720, Math.max(18, Array.from(lines.slice().sort((a, b) => b.length - a.length)[0] || '').length * size));
    const measuredHeight = Math.ceil((extra.lineHeight || size * 1.35) * lines.length);
    return { id: id('text'), type: 'text', name, content, fontFamily: 'IBM Plex Sans', fontSize: size, fontWeight: weight, fill: color, width: measuredWidth, height: measuredHeight, textGrowth: 'fixed-width', ...extra };
  };
  const frame = (name, props = {}, children = []) => ({ id: id('frame'), type: 'frame', name, ...props, children });
  const button = (label, primary = true, width) => frame(`Button · ${label}`, {
    width, height: 42, layout: 'horizontal', alignItems: 'center', justifyContent: 'center', padding: [0, 20, 0, 20],
    fill: primary ? '$--accent' : '$--surface', cornerRadius: 8,
    stroke: primary ? undefined : { fill: '$--border', thickness: 1, align: 'inside' },
  }, [text('Button Label', label, 14, primary ? '#FFFFFF' : '$--text', 600)]);
  const field = (item) => frame(`Field · ${item.label}`, { width: 'fill_container', layout: 'vertical', gap: 8 }, [
    text('Field Label', `${item.label}${item.required ? ' *' : ''}`, 13, '$--text', 600),
    frame(`Input · ${item.kind}`, {
      width: 'fill_container', height: item.kind === 'textarea' ? 92 : 44, layout: 'horizontal', alignItems: 'center', padding: [0, 14, 0, 14],
      fill: '$--surface', cornerRadius: 8, stroke: { fill: '$--border-strong', thickness: 1, align: 'inside' },
    }, [text('Placeholder', item.placeholder || `请输入${item.label}`, 14, '$--muted')]),
  ]);
  const defaultFields = (screen) => screen.type === 'auth'
    ? [{ label: '电子邮箱', kind: 'email', placeholder: 'name@company.com', required: true }, { label: '密码', kind: 'password', placeholder: '请输入密码', required: true }]
    : [{ label: '标题', kind: 'text', placeholder: '请输入标题', required: true }, { label: '描述', kind: 'textarea', placeholder: '补充详细信息', required: false }];
  const sidebar = (active) => frame('Application Sidebar', { width: 224, height: 'fill_container', layout: 'vertical', gap: 12, padding: [26, 18, 26, 18], fill: '$--primary' }, [
    text('Brand', blueprint.productName, 19, '#FFFFFF', 700),
    text('Workspace', '工作空间', 11, '#FFFFFF', 600, { letterSpacing: 1.2 }),
    ...['总览', '工单', '客户', '团队', '设置'].map((label) => frame(`Nav · ${label}`, {
      width: 'fill_container', height: 42, layout: 'horizontal', alignItems: 'center', padding: [0, 12, 0, 12], cornerRadius: 8,
      fill: label === active ? '$--primary-active' : '$--primary',
    }, [text('Nav Label', label, 14, '#FFFFFF', label === active ? 600 : 400)])),
    frame('Sidebar Spacer', { width: 'fill_container', height: 'fill_container' }),
    text('Signed In User', '管理员 · admin@company.com', 12, '#FFFFFF', 400),
  ]);
  const topbar = (screen) => frame('Application Topbar', { width: 'fill_container', height: 64, layout: 'horizontal', alignItems: 'center', justifyContent: 'space-between', padding: [0, 30, 0, 30], fill: '$--surface', stroke: { fill: '$--border', thickness: { bottom: 1 } } }, [
    text('Breadcrumb', `工作空间  /  ${screen.name}`, 13, '$--muted'),
    frame('Topbar Actions', { layout: 'horizontal', gap: 12, alignItems: 'center' }, [text('Help', '帮助', 13, '$--muted'), frame('Avatar', { width: 34, height: 34, cornerRadius: 17, fill: '$--accent-soft' })]),
  ]);
  const heading = (screen, actions = []) => frame('Page Heading', { width: 'fill_container', layout: 'horizontal', alignItems: 'center', justifyContent: 'space-between' }, [
    frame('Heading Copy', { layout: 'vertical', gap: 7 }, [text('Page Title', screen.name, 28, '$--text', 700), text('Page Description', screen.description || '管理当前业务流程与数据', 14, '$--muted')]),
    frame('Page Actions', { layout: 'horizontal', gap: 10 }, actions.map((label, index) => button(label, index === 0))),
  ]);
  const table = (screen) => {
    const columns = screen.columns.length ? screen.columns : ['编号', '标题', '状态', '负责人', '更新时间'];
    const wideIndex = Math.max(0, columns.findIndex((column) => /标题|工单|名称|主题/.test(column)));
    const wideWidth = columns.length > 1 ? 244 : 1044;
    const regularWidth = columns.length > 1 ? Math.floor((1044 - wideWidth) / (columns.length - 1)) : wideWidth;
    const row = (values, header = false) => frame(header ? 'Table Header' : 'Table Row', { width: 'fill_container', height: header ? 44 : 56, layout: 'horizontal', alignItems: 'center', padding: [0, 16, 0, 16], fill: header ? '$--table-head' : '$--surface', stroke: { fill: '$--border', thickness: { bottom: 1 } } }, values.map((value, index) => text(`Cell · ${columns[index] || index}`, value, header ? 12 : 13, header ? '$--muted' : '$--text', header ? 600 : index === 0 ? 600 : 400, { width: index === wideIndex ? wideWidth : regularWidth, textGrowth: 'fixed-width' })));
    const samples = (screen.sections.flatMap((section) => section.items).filter(Boolean).slice(0, 3));
    return frame('Data Table', { width: 'fill_container', layout: 'vertical', fill: '$--surface', cornerRadius: 12, clip: true, stroke: { fill: '$--border', thickness: 1, align: 'inside' } }, [
      row(columns, true), ...[0, 1, 2, 3].map((index) => row(columns.map((column, columnIndex) => columnIndex === 0 ? `TK-${String(index + 101).padStart(4, '0')}` : columnIndex === 1 ? (samples[index % Math.max(samples.length, 1)] || `示例${screen.name} ${index + 1}`) : column.includes('状态') ? (index % 2 ? '处理中' : '待处理') : column.includes('时间') || column.includes('日期') ? `2026-08-${18 - index}` : column.includes('负责人') ? ['陈晨', '林晓', '王宁', '待分配'][index] : '—'))),
      frame('Pagination', { width: 'fill_container', height: 52, layout: 'horizontal', alignItems: 'center', justifyContent: 'space-between', padding: [0, 16, 0, 16] }, [text('Total', '共 48 条记录', 12, '$--muted'), text('Pages', '上一页   1   2   3   下一页', 12, '$--text', 500)]),
    ]);
  };
  const authScreen = (screen, index) => {
    const fields = screen.fields.length ? screen.fields : defaultFields(screen);
    const actions = screen.actions.length ? screen.actions : ['登录'];
    return frame(`Screen ${index + 1} · ${screen.name}`, { width: 1360, height: 800, layout: 'horizontal', fill: '$--surface', cornerRadius: 20, clip: true }, [
      frame('Auth Brand Panel', { width: 570, height: 'fill_container', layout: 'vertical', justifyContent: 'space-between', padding: 54, fill: '$--primary' }, [
        text('Brand', blueprint.productName, 22, '#FFFFFF', 700),
        frame('Auth Message', { width: 'fill_container', layout: 'vertical', gap: 14 }, [text('Eyebrow', 'SECURE WORKSPACE', 12, '#FFFFFF', 700, { letterSpacing: 1.6 }), text('Headline Line 1', '让服务请求清晰有序', 36, '#FFFFFF', 700), text('Headline Line 2', '让协作处理全程可追踪', 36, '#FFFFFF', 700), text('Support Line 1', '统一受理、分派和跟踪内部工单', 16, '#F8FAFC'), text('Support Line 2', '帮助团队更快解决问题。', 16, '#F8FAFC')]),
        text('Trust', '企业级权限 · 操作审计 · 数据隔离', 12, '#FFFFFF'),
      ]),
      frame('Auth Form Area', { width: 'fill_container', height: 'fill_container', layout: 'vertical', alignItems: 'center', justifyContent: 'center', fill: '$--surface' }, [
        frame('Auth Card', { width: 420, layout: 'vertical', gap: 22 }, [
          frame('Auth Heading', { width: 'fill_container', layout: 'vertical', gap: 8 }, [text('Auth Title', screen.name, 30, '$--text', 700), text('Auth Description', screen.description || '使用企业账号继续', 14, '$--muted')]),
          ...fields.map(field),
          frame('Auth Helpers', { width: 'fill_container', layout: 'horizontal', justifyContent: 'space-between' }, [text('Remember', '□ 记住我', 13, '$--muted'), text('Forgot', '忘记密码？', 13, '$--accent', 600)]),
          button(actions[0], true, 'fill_container'),
          text('Register Link', '还没有账号？ 联系管理员开通', 13, '$--muted'),
        ]),
      ]),
    ]);
  };
  const marketingScreen = (screen, index) => {
    const actions = screen.actions.length ? screen.actions : ['了解产品', '联系我们'];
    const items = screen.sections.flatMap((section) => section.items).filter(Boolean);
    const isHome = /首页|home/i.test(`${screen.id} ${screen.name}`);
    const isContact = /联系|contact/i.test(`${screen.id} ${screen.name}`);
    const stats = screen.stats.length ? screen.stats : [{ label: '服务客户', value: '500+' }, { label: '产品方案', value: '30+' }, { label: '合作伙伴', value: '120+' }];
    const sectionData = screen.sections.length ? screen.sections : [
      { title: '核心产品与服务', items: ['智能化产品平台', '行业数字化解决方案', '专业咨询与交付服务'] },
      { title: '为什么选择我们', items: ['深入理解业务场景', '稳定可靠的技术能力', '贯穿全程的专业支持'] },
      { title: '客户成功案例', items: ['制造企业效率提升案例', '服务团队协同升级案例', '集团数字化转型案例'] },
      { title: '最新动态', items: ['产品能力持续升级', '行业解决方案正式发布', '客户服务体系全面焕新'] },
    ];
    while (isHome && sectionData.length < 4) sectionData.push([
      { title: '解决方案', items: ['面向成长企业', '面向行业客户', '面向集团组织'] },
      { title: '客户成功案例', items: ['效率提升实践', '协同升级实践', '数字化转型实践'] },
      { title: '最新动态', items: ['产品能力升级', '行业方案发布', '服务体系焕新'] },
    ][sectionData.length - 1]);
    const publicNav = frame('Public Navigation', { width: 'fill_container', height: 72, layout: 'horizontal', alignItems: 'center', justifyContent: 'space-between', padding: [0, 48, 0, 48], fill: '$--surface', stroke: { fill: '$--border', thickness: { bottom: 1 } } }, [
      text('Public Brand', blueprint.productName, 20, '$--text', 700),
      frame('Public Nav Links', { layout: 'horizontal', gap: 28, alignItems: 'center' }, ['首页', '产品服务', '解决方案', '新闻动态', '关于我们'].map((label) => text(`Public Nav · ${label}`, label, 14, screen.name.includes(label) || (label === '首页' && isHome) ? '$--accent' : '$--muted', screen.name.includes(label) || (label === '首页' && isHome) ? 600 : 400))),
      button(actions[1] || '联系我们', true),
    ]);
    const hero = frame('Marketing Hero', { width: 'fill_container', height: 390, layout: 'horizontal', alignItems: 'center', justifyContent: 'space-between', gap: 48, padding: [52, 64, 52, 64], fill: '$--background' }, [
      frame('Hero Copy', { width: 650, layout: 'vertical', gap: 18 }, [
        text('Hero Eyebrow', '面向客户的产品与服务', 12, '$--accent', 700, { letterSpacing: 1.4 }),
        text('Hero Title', isHome ? `${blueprint.productName}，让业务持续向前` : screen.name, 42, '$--text', 700, { width: 620, textGrowth: 'fixed-width' }),
        text('Hero Description', screen.description || '以可靠的产品、专业的服务和持续创新，为客户创造长期价值。', 16, '$--muted', 400, { width: 610, textGrowth: 'fixed-width', lineHeight: 26 }),
        frame('Hero Actions', { layout: 'horizontal', gap: 12 }, [button(actions[0] || '了解产品', true), button(actions[1] || '联系我们', false)]),
      ]),
      frame('Hero Proof', { width: 470, height: 260, layout: 'vertical', gap: 20, padding: 30, fill: '$--primary', cornerRadius: 16 }, [
        text('Proof Label', '值得信赖的合作伙伴', 13, '#FFFFFF', 600),
        text('Proof Headline', items[3] || '用专业能力解决真实业务问题', 24, '#FFFFFF', 700, { width: 400, textGrowth: 'fixed-width' }),
        frame('Proof Metrics', { width: 'fill_container', layout: 'horizontal', gap: 14 }, stats.slice(0, 3).map((stat) => frame(`Proof Metric · ${stat.label}`, { width: 'fill_container', layout: 'vertical', gap: 4 }, [text('Proof Value', stat.value, 23, '#FFFFFF', 700), text('Proof Metric Label', stat.label, 11, '#FFFFFF', 400)]))),
      ]),
    ]);
    const contentSections = sectionData.slice(0, isHome ? 4 : 2).map((section, sectionIndex) => {
      const cards = (section.items.length ? section.items : ['核心能力', '应用场景', '客户价值']).slice(0, 3);
      return frame(`Marketing Section · ${section.title}`, { width: 'fill_container', height: 300, layout: 'vertical', gap: 24, padding: [38, 64, 38, 64], fill: sectionIndex % 2 ? '$--background' : '$--surface' }, [
        frame('Marketing Section Heading', { width: 'fill_container', layout: 'horizontal', alignItems: 'center', justifyContent: 'space-between' }, [text('Section Title', section.title, 26, '$--text', 700), text('Section Link', '查看全部 →', 13, '$--accent', 600)]),
        frame('Marketing Cards', { width: 'fill_container', layout: 'horizontal', gap: 18 }, cards.map((item, cardIndex) => frame(`Content Card ${cardIndex + 1}`, { width: 'fill_container', height: 170, layout: 'vertical', gap: 12, padding: 22, fill: '$--surface', cornerRadius: 12, stroke: { fill: '$--border', thickness: 1 } }, [text('Card Number', `0${cardIndex + 1}`, 12, '$--accent', 700), text('Card Title', item, 18, '$--text', 600, { width: 330, textGrowth: 'fixed-width' }), text('Card Description', '了解相关能力、应用场景以及可以为客户带来的实际价值。', 13, '$--muted', 400, { width: 330, textGrowth: 'fixed-width' })]))),
      ]);
    });
    const contactFields = screen.fields.length ? screen.fields : [{ label: '姓名', kind: 'text', placeholder: '请输入姓名', required: true }, { label: '邮箱', kind: 'email', placeholder: '请输入邮箱', required: true }, { label: '留言内容', kind: 'textarea', placeholder: '请描述您的需求', required: true }];
    const contactSection = isContact ? frame('Public Contact Form', { width: 'fill_container', height: 480, layout: 'horizontal', gap: 64, padding: [54, 64, 54, 64], fill: '$--surface' }, [
      frame('Contact Copy', { width: 420, layout: 'vertical', gap: 16 }, [text('Contact Eyebrow', '联系我们', 12, '$--accent', 700), text('Contact Title', '告诉我们您的业务需求', 30, '$--text', 700), text('Contact Description', '我们的顾问将在一个工作日内与您联系，为您提供进一步的产品与方案建议。', 15, '$--muted', 400, { width: 400, textGrowth: 'fixed-width', lineHeight: 25 }), text('Contact Details', '商务咨询  400-800-2026\n电子邮箱  hello@company.com\n服务时间  周一至周五 09:00–18:00', 14, '$--text', 500, { lineHeight: 30 })]),
      frame('Contact Form Card', { width: 'fill_container', layout: 'vertical', gap: 16, padding: 26, fill: '$--background', cornerRadius: 14 }, [...contactFields.slice(0, 4).map(field), button(actions[0] || '提交留言', true, 'fill_container')]),
    ]) : null;
    const cta = frame('Marketing CTA', { width: 'fill_container', height: 220, layout: 'horizontal', alignItems: 'center', justifyContent: 'space-between', padding: [44, 64, 44, 64], fill: '$--accent' }, [frame('CTA Copy', { width: 720, layout: 'vertical', gap: 12 }, [text('CTA Title', '准备好开启下一步了吗？', 30, '#FFFFFF', 700), text('CTA Description', '联系我们，获取适合您业务场景的产品演示和解决方案建议。', 15, '#FFFFFF', 400)]), button('立即联系', false)]);
    const footer = frame('Public Footer', { width: 'fill_container', height: 180, layout: 'horizontal', alignItems: 'center', justifyContent: 'space-between', padding: [36, 64, 36, 64], fill: '$--primary' }, [frame('Footer Identity', { width: 420, layout: 'vertical', gap: 12 }, [text('Footer Brand', blueprint.productName, 20, '#FFFFFF', 700), text('Footer Summary', '以专业产品与服务，为客户创造可持续的业务价值。', 13, '#FFFFFF', 400, { width: 380, textGrowth: 'fixed-width' })]), text('Footer Navigation', '产品服务\n解决方案\n新闻动态\n关于我们', 13, '#FFFFFF', 500, { lineHeight: 25 }), text('Footer Contact', '联系我们\nhello@company.com\n© 2026 版权所有', 13, '#FFFFFF', 400, { lineHeight: 25 })]);
    const children = [publicNav, hero, ...(isContact ? [contactSection] : contentSections), cta, footer].filter(Boolean);
    const pageHeight = children.reduce((sum, child) => sum + Number(child.height || 0), 0);
    return frame(`Screen ${index + 1} · ${screen.name}`, { width: 1360, height: pageHeight, layout: 'vertical', fill: '$--surface', cornerRadius: 20, clip: true }, children);
  };
  const appScreen = (screen, index) => {
    const actions = screen.actions.length ? screen.actions : screen.type === 'list' ? [`新建${screen.name.replace(/列表|管理/g, '') || '记录'}`] : screen.type === 'form' ? ['保存', '取消'] : ['导出报告'];
    let body;
    if (screen.type === 'dashboard') {
      const stats = screen.stats.length ? screen.stats : [{ label: '待处理', value: '24' }, { label: '处理中', value: '12' }, { label: '今日完成', value: '38' }, { label: '按时完成率', value: '92%' }];
      body = frame('Dashboard Body', { width: 'fill_container', layout: 'vertical', gap: 20 }, [
        frame('Metric Grid', { width: 'fill_container', height: 140, layout: 'horizontal', gap: 16 }, stats.map((stat, statIndex) => frame(`Metric · ${stat.label}`, { width: 'fill_container', height: 140, layout: 'vertical', gap: 8, padding: 18, fill: '$--surface', cornerRadius: 12, stroke: { fill: '$--border', thickness: 1 } }, [text('Metric Label', stat.label, 13, '$--muted', 500), text('Metric Value', stat.value, 30, '$--text', 700), text('Metric Trend', statIndex % 2 ? '较上周 +8%' : '需要关注', 11, statIndex % 2 ? '$--success' : '$--warning', 600)]))),
        table({ ...screen, columns: screen.columns.length ? screen.columns : ['编号', '最近工单', '状态', '负责人', '更新时间'] }),
      ]);
    } else if (screen.type === 'form') {
      const fields = screen.fields.length ? screen.fields : defaultFields(screen);
      body = frame('Form Card', { width: 820, layout: 'vertical', gap: 22, padding: 26, fill: '$--surface', cornerRadius: 12, stroke: { fill: '$--border', thickness: 1 } }, [
        text('Form Section Title', screen.sections[0]?.title || '基本信息', 18, '$--text', 600), ...fields.map(field),
        frame('Form Footer', { width: 'fill_container', layout: 'horizontal', justifyContent: 'flex-end', gap: 10 }, [button(actions[1] || '取消', false), button(actions[0] || '保存', true)]),
      ]);
    } else if (screen.type === 'detail') {
      const items = screen.sections.flatMap((section) => section.items).slice(0, 6);
      body = frame('Detail Grid', { width: 'fill_container', layout: 'horizontal', gap: 20 }, [
        frame('Primary Detail', { width: 'fill_container', layout: 'vertical', gap: 18, padding: 24, fill: '$--surface', cornerRadius: 12, stroke: { fill: '$--border', thickness: 1 } }, [text('Record Title', items[0] || `${screen.name} #TK-0101`, 20, '$--text', 600), text('Status Badge', '● 处理中', 13, '$--warning', 600), text('Description', items.slice(1).join(' · ') || '这里展示记录的完整描述、处理进展与相关信息。', 14, '$--muted', 400, { width: 650, textGrowth: 'fixed-width', lineHeight: 24 })]),
        frame('Metadata', { width: 300, layout: 'vertical', gap: 18, padding: 24, fill: '$--surface', cornerRadius: 12, stroke: { fill: '$--border', thickness: 1 } }, [text('Metadata Title', '记录信息', 16, '$--text', 600), text('Metadata Rows', '负责人   陈晨\n优先级   高\n创建时间   2026-08-18\n更新时间   10 分钟前', 13, '$--muted', 400, { lineHeight: 28 })]),
      ]);
    } else {
      body = frame('List Body', { width: 'fill_container', layout: 'vertical', gap: 16 }, [
        frame('List Toolbar', { width: 'fill_container', layout: 'horizontal', justifyContent: 'space-between', alignItems: 'center' }, [
          frame('Filters', { layout: 'horizontal', gap: 10 }, [frame('Search Input', { width: 280, height: 40, layout: 'horizontal', alignItems: 'center', padding: [0, 14, 0, 14], fill: '$--surface', cornerRadius: 8, stroke: { fill: '$--border', thickness: 1 } }, [text('Search Placeholder', `搜索${screen.name}…`, 13, '$--muted')]), button('全部状态', false)]),
          text('Result Count', '48 条结果', 12, '$--muted'),
        ]), table(screen),
      ]);
    }
    const active = screen.type === 'dashboard' ? '总览' : screen.name.includes('工单') ? '工单' : '总览';
    return frame(`Screen ${index + 1} · ${screen.name}`, { width: 1360, height: 800, layout: 'horizontal', fill: '$--background', cornerRadius: 20, clip: true }, [
      sidebar(active), frame('Application Main', { width: 'fill_container', height: 'fill_container', layout: 'vertical', fill: '$--background' }, [topbar(screen), frame('Page Content', { width: 'fill_container', layout: 'vertical', gap: 24, padding: 30 }, [heading(screen, actions), body])]),
    ]);
  };
  const screens = blueprint.screens.map((screen, index) => {
    if (screen.type === 'marketing') return marketingScreen(screen, index);
    return screen.type === 'auth' ? authScreen(screen, index) : appScreen(screen, index);
  });
  const canvasHeight = screens.reduce((sum, screen) => sum + Number(screen.height || 800), 0) + Math.max(0, screens.length - 1) * 40 + 80;
  return {
    version: '1.0',
    variables: {
      '--primary': { type: 'color', value: blueprint.theme.primary },
      '--accent': { type: 'color', value: blueprint.theme.accent },
      '--background': { type: 'color', value: blueprint.theme.background },
      '--surface': { type: 'color', value: '#FFFFFF' },
      '--text': { type: 'color', value: '#0F172A' },
      '--muted': { type: 'color', value: '#475569' },
      '--border': { type: 'color', value: '#E2E8F0' },
      '--border-strong': { type: 'color', value: '#CBD5E1' },
      '--primary-active': { type: 'color', value: '#1E293B' },
      '--accent-soft': { type: 'color', value: '#99F6E4' },
      '--table-head': { type: 'color', value: '#F1F5F9' },
      '--success': { type: 'color', value: '#15803D' },
      '--warning': { type: 'color', value: '#B45309' },
    },
    children: [frame(`${blueprint.productName} · UI Design`, {
      x: 0, y: 0, width: 1440, height: canvasHeight, layout: 'vertical', gap: 40, padding: 40, fill: '$--background',
    }, screens)],
  };
}

async function generateDesign(projectDir, settings, context = {}, options = {}) {
  const runtime = resolveRuntime(options);
  if (!runtime) throw new Error('OpenPencil CLI 不可用，无法生成原生设计');
  const skill = resolveDesignSkill(options);
  const specPath = path.join(projectDir, '.taskflow', 'spec.json');
  const spec = readJSON(specPath);
  if (!spec) throw new Error('缺少 .taskflow/spec.json — 请先完成规格确认');
  const user = `spec.json:\n${JSON.stringify(spec, null, 2).slice(0, 24000)}`;
  savePrompt(context, 'openpencil-design-plan', DESIGN_SYSTEM + skillPrompt(skill), user);
  const rawBlueprint = options.planBlueprint
    ? await options.planBlueprint(spec)
    : await planBlueprintIncrementally(spec, settings, context, { ...options, skill });
  const blueprint = validateBlueprint(rawBlueprint, spec);
  const designDir = path.join(projectDir, '.taskflow', 'design');
  fs.mkdirSync(designDir, { recursive: true });
  const penPath = path.join(designDir, 'source.pen');
  const figPath = path.join(designDir, 'source.fig');
  if (fs.existsSync(figPath) && fs.statSync(figPath).size > 0) {
    const revisionDir = path.join(designDir, 'revisions');
    fs.mkdirSync(revisionDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    fs.copyFileSync(figPath, path.join(revisionDir, `${stamp}-before-regenerate.fig`));
  }
  fs.writeFileSync(penPath, JSON.stringify(compilePenDocument(blueprint), null, 2));
  await runCLI(runtime, ['convert', penPath, '--format', 'fig', '--output', figPath], context, { ...options, cwd: designDir, projectDir, captureOutput: true });
  if (!fs.existsSync(figPath) || fs.statSync(figPath).size === 0) throw new Error('OpenPencil 未生成有效 source.fig');
  const manifest = {
    schemaVersion: 2, tool: 'openpencil', version: runtime.version, createdAt: new Date().toISOString(),
    source: '.taskflow/spec.json', blueprint: '.taskflow/design/blueprint.json', pen: '.taskflow/design/source.pen', design: '.taskflow/design/source.fig', preview: '.taskflow/design/preview.svg',
    generator: 'native-pen', skill: skillIdentity(skill), handoff: '.taskflow/design/handoff.json', screens: blueprint.screens.map(({ id, name, type, surface, layoutMode }) => ({ id, name, type, surface, layoutMode })),
  };
  fs.writeFileSync(path.join(designDir, 'blueprint.json'), JSON.stringify(blueprint, null, 2));
  fs.writeFileSync(path.join(designDir, 'handoff.json'), JSON.stringify(buildDesignHandoff(blueprint, skill), null, 2));
  fs.writeFileSync(path.join(designDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  const quality = await analyzeDesign(projectDir, context, options);
  return { path: '.taskflow/design/source.fig', bytes: fs.statSync(figPath).size, manifest, quality };
}

async function analyzeDesign(projectDir, context = {}, options = {}) {
  const runtime = resolveRuntime(options);
  if (!runtime) throw new Error('OpenPencil CLI 不可用，請先準備本地運行時');
  const designDir = path.join(projectDir, '.taskflow', 'design');
  const source = path.join(designDir, 'source.fig');
  if (!fs.existsSync(source) || fs.statSync(source).size === 0) throw new Error('缺少 OpenPencil source.fig，請先生成可編輯設計');
  const common = { ...options, cwd: designDir, projectDir };
  const quietContext = { ...context, onOutput: undefined };
  const [infoResult, treeResult, lintOutput, colorsResult, typographyResult, spacingResult] = await Promise.all([
    runCLI(runtime, ['info', source, '--json'], context, common),
    runCLI(runtime, ['tree', source, '--json', '--depth', '1'], quietContext, { ...common, captureOutput: true }),
    runLint(runtime, source, quietContext, common),
    runCLI(runtime, ['analyze', 'colors', source, '--json'], context, common),
    runCLI(runtime, ['analyze', 'typography', source, '--json'], context, common),
    runCLI(runtime, ['analyze', 'spacing', source, '--json'], context, common),
  ]);
  const roots = parseJSON(treeResult.output);
  const root = (Array.isArray(roots) ? roots : [])
    .filter((node) => node?.type === 'FRAME')
    .sort((a, b) => Number(b.width || 0) * Number(b.height || 0) - Number(a.width || 0) * Number(a.height || 0))[0] || null;
  const width = Number(root?.width || 0);
  const height = Number(root?.height || 0);
  // 官网可能是包含多个长页面的纵向设计画布；尺寸有效即可允许窄长画布预览。
  const previewValid = width >= 320 && height >= 240 && width / height >= 0.04 && width / height <= 6;
  const preview = path.join(designDir, 'preview.svg');
  if (previewValid) {
    await runCLI(runtime, ['export', source, '--format', 'svg', '--output', preview, '--node', root.id], context, common);
  } else {
    try { fs.unlinkSync(preview); } catch {}
  }
  const report = {
    schemaVersion: 1,
    tool: 'openpencil',
    version: runtime.version,
    analyzedAt: new Date().toISOString(),
    design: '.taskflow/design/source.fig',
    preview: previewValid ? '.taskflow/design/preview.svg' : null,
    previewValid,
    previewError: previewValid ? null : `OpenPencil 导入布局无效：根节点 ${root?.name || '未知'} 为 ${width || 0}×${height || 0}，无法作为设计预览`,
    previewRoot: root ? { id: root.id, name: root.name, width, height } : null,
    info: parseJSON(infoResult.output),
    lint: lintOutput.report,
    colors: parseJSON(colorsResult.output),
    typography: parseJSON(typographyResult.output),
    spacing: parseJSON(spacingResult.output),
    screens: readJSON(path.join(designDir, 'manifest.json'), {})?.screens || [],
  };
  if (context.onOutput) {
    const lint = report.lint || {};
    context.onOutput(`OpenPencil lint 完成：错误 ${lint.errorCount || 0}，警告 ${lint.warningCount || 0}，提示 ${lint.infoCount || 0}\n`);
  }
  fs.writeFileSync(path.join(designDir, 'quality-report.json'), JSON.stringify(report, null, 2));
  const previewDataUrl = previewValid && fs.existsSync(preview)
    ? `data:image/svg+xml;base64,${fs.readFileSync(preview).toString('base64')}` : '';
  return { ...report, previewDataUrl };
}

function flattenTree(nodes, out = []) {
  for (const node of Array.isArray(nodes) ? nodes : []) {
    out.push({ id: node.id, name: node.name, type: node.type });
    flattenTree(node.children, out);
  }
  return out;
}

function validateOperations(operations, nodes) {
  const allowed = new Set(['set_text', 'set_text_align', 'set_fill', 'set_font_size', 'set_corner_radius', 'set_opacity', 'set_visible']);
  const byId = new Map(nodes.map((node) => [node.id, node]));
  if (!Array.isArray(operations) || operations.length === 0 || operations.length > 20) throw new Error('设计 Agent 必须产生 1–20 个操作');
  return operations.map((operation) => {
    if (!operation || !allowed.has(operation.op)) throw new Error(`不支持的设计操作：${operation && operation.op}`);
    if (!byId.has(operation.nodeId)) throw new Error(`设计节点不存在：${operation.nodeId}`);
    const node = byId.get(operation.nodeId);
    if (operation.op === 'set_text') {
      if (node.type !== 'TEXT') throw new Error(`set_text 只能用于 TEXT：${operation.nodeId}`);
      if (typeof operation.value !== 'string' || operation.value.length > 500) throw new Error('文字必须是 500 字以内字符串');
    } else if (operation.op === 'set_text_align') {
      if (node.type !== 'TEXT') throw new Error(`set_text_align 只能用于 TEXT：${operation.nodeId}`);
      if (!['LEFT', 'CENTER', 'RIGHT'].includes(operation.value)) throw new Error('文字对齐必须是 LEFT、CENTER 或 RIGHT');
    } else if (operation.op === 'set_fill') {
      if (typeof operation.value !== 'string' || !/^#[0-9a-f]{6}$/i.test(operation.value)) throw new Error('颜色必须是 #RRGGBB');
    } else if (operation.op === 'set_visible') {
      if (typeof operation.value !== 'boolean') throw new Error('visible 必须是布尔值');
    } else {
      if (typeof operation.value !== 'number' || !Number.isFinite(operation.value)) throw new Error(`${operation.op} 必须是数字`);
      if (operation.op === 'set_font_size' && (node.type !== 'TEXT' || operation.value < 8 || operation.value > 200)) throw new Error('字号仅适用于 TEXT，范围 8–200');
      if (operation.op === 'set_corner_radius' && (operation.value < 0 || operation.value > 200)) throw new Error('圆角范围 0–200');
      if (operation.op === 'set_opacity' && (operation.value < 0 || operation.value > 1)) throw new Error('透明度范围 0–1');
    }
    return { op: operation.op, nodeId: operation.nodeId, value: operation.value };
  });
}

function compileOperations(operations) {
  return `const operations=${JSON.stringify(operations)};
const changed=[];
for (const operation of operations) {
  const node=figma.getNodeById(operation.nodeId);
  if (!node) throw new Error('node not found: '+operation.nodeId);
  if (operation.op==='set_text') node.characters=operation.value;
  else if (operation.op==='set_text_align') node.textAlignHorizontal=operation.value;
  else if (operation.op==='set_visible') node.visible=operation.value;
  else if (operation.op==='set_opacity') node.opacity=operation.value;
  else if (operation.op==='set_font_size') node.fontSize=operation.value;
  else if (operation.op==='set_corner_radius') node.cornerRadius=operation.value;
  else if (operation.op==='set_fill') {
    const hex=operation.value.slice(1);
    node.fills=[{type:'SOLID',color:{r:parseInt(hex.slice(0,2),16)/255,g:parseInt(hex.slice(2,4),16)/255,b:parseInt(hex.slice(4,6),16)/255},opacity:1,visible:true}];
  }
  changed.push({nodeId:operation.nodeId,op:operation.op});
}
return {changed};`;
}

async function planDesignOperations(instruction, tree, settings, context = {}, options = {}) {
  const skill = resolveDesignSkill(options);
  const system = `你是 OpenPencil 设计修改规划器。根据节点列表与用户要求，只输出 JSON：{"summary":"中文摘要","operations":[{"op":"set_text|set_text_align|set_fill|set_font_size|set_corner_radius|set_opacity|set_visible","nodeId":"现有节点 ID","value":"对应值"}]}。
规则：只能使用节点列表中存在的 ID；set_text/set_text_align/set_font_size 仅用于 TEXT；set_text_align 值只能是 LEFT/CENTER/RIGHT；颜色必须 #RRGGBB；透明度 0–1；最多 20 个操作；无法安全完成时 operations 为空并在 summary 说明。`;
  const user = `节点树：\n${JSON.stringify(tree, null, 2)}\n\n修改要求：\n${instruction}`;
  const skilledSystem = system + skillPrompt(skill);
  savePrompt(context, 'openpencil-design-agent', skilledSystem, user);
  const text = await callLLM({ system: skilledSystem, user }, settings, { ...context, operation: 'OpenPencil 设计 JSON' });
  return extractJSON(text);
}

async function modifyDesign(projectDir, instruction, settings, context = {}, options = {}) {
  if (!instruction || !instruction.trim()) throw new Error('请输入设计修改要求');
  const runtime = resolveRuntime(options);
  if (!runtime) throw new Error('OpenPencil CLI 不可用');
  const designDir = path.join(projectDir, '.taskflow', 'design');
  const source = path.join(designDir, 'source.fig');
  if (!fs.existsSync(source) || fs.statSync(source).size === 0) throw new Error('请先在 UI 确认页生成 OpenPencil 可编辑设计');
  const common = { ...options, cwd: designDir, projectDir };
  const treeResult = await runCLI(runtime, ['tree', source, '--json'], { ...context, onOutput: undefined }, { ...common, captureOutput: true });
  const tree = parseJSON(treeResult.output);
  const nodes = flattenTree(tree);
  if (!Array.isArray(tree) || !tree.length || !nodes.length) throw new Error('OpenPencil 节点树读取失败：source.fig 中未返回可定位节点，请重新生成设计后再试');
  const planned = options.planOperations
    ? await options.planOperations(instruction, nodes)
    : await planDesignOperations(instruction, nodes, settings, context, options);
  const operations = validateOperations(planned.operations, nodes);
  const revisionDir = path.join(designDir, 'revisions');
  fs.mkdirSync(revisionDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backup = path.join(revisionDir, `${stamp}-before.fig`);
  fs.copyFileSync(source, backup);
  await runCLI(runtime, ['eval', source, '--code', compileOperations(operations), '--write', '--json'], context, common);
  const quality = await analyzeDesign(projectDir, context, options);
  const historyPath = path.join(designDir, 'changes.json');
  let history = [];
  try { history = JSON.parse(fs.readFileSync(historyPath, 'utf8')); } catch {}
  history.push({ at: new Date().toISOString(), instruction, summary: planned.summary || '', operations, backup: path.relative(projectDir, backup) });
  fs.writeFileSync(historyPath, JSON.stringify(history.slice(-50), null, 2));
  return { summary: planned.summary || '设计修改完成', operations, quality };
}

function readJSON(file, fallback = null) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

function readDesignState(projectDir) {
  const designDir = path.join(projectDir, '.taskflow', 'design');
  const manifest = readJSON(path.join(designDir, 'manifest.json'));
  const quality = readJSON(path.join(designDir, 'quality-report.json'));
  if (!manifest || !quality) return null;
  const preview = path.join(designDir, 'preview.svg');
  return {
    path: manifest.design || '.taskflow/design/source.fig',
    manifest,
    quality: {
      ...quality,
      previewDataUrl: quality.previewValid && fs.existsSync(preview) ? `data:image/svg+xml;base64,${fs.readFileSync(preview).toString('base64')}` : '',
    },
  };
}

async function prepareCodegenContext(projectDir, context = {}, options = {}) {
  const designDir = path.join(projectDir, '.taskflow', 'design');
  const source = path.join(designDir, 'source.fig');
  if (!fs.existsSync(source) || fs.statSync(source).size === 0) return null;
  const runtime = resolveRuntime(options);
  if (!runtime) throw new Error('存在 OpenPencil 设计稿，但本地 CLI 不可用，无法同步到代码生成');
  const treeResult = await runCLI(runtime, ['tree', source, '--json', '--depth', '6'], { ...context, onOutput: undefined }, { ...options, cwd: designDir, projectDir, captureOutput: true });
  const tree = parseJSON(treeResult.output);
  if (!tree) throw new Error('OpenPencil 节点树解析失败');
  const quality = readJSON(path.join(designDir, 'quality-report.json'), {});
  const blueprint = readJSON(path.join(designDir, 'blueprint.json'));
  const handoff = readJSON(path.join(designDir, 'handoff.json'));
  const changes = readJSON(path.join(designDir, 'changes.json'), []);
  const designHash = crypto.createHash('sha256').update(fs.readFileSync(source)).digest('hex');
  const payload = {
    schemaVersion: 1,
    preparedAt: new Date().toISOString(),
    designHash,
    design: '.taskflow/design/source.fig',
    layoutValid: quality.previewValid !== false,
    layoutWarning: quality.previewError || null,
    tree,
    blueprint,
    handoff,
    tokens: { colors: quality.colors || null, typography: quality.typography || null, spacing: quality.spacing || null },
    quality: { info: quality.info || null, lint: quality.lint || null },
    recentChanges: changes.slice(-10),
  };
  fs.writeFileSync(path.join(designDir, 'codegen-context.json'), JSON.stringify(payload, null, 2));
  return payload;
}

function codegenPrompt(context) {
  if (!context) return '';
  const compact = JSON.stringify(context);
  if (context.layoutValid === false) {
    return `\n\nOpenPencil 节点树可用于文字和视觉 Token 参考，但其布局导入已被完整性检查判定无效：${context.layoutWarning || '尺寸异常'}。不要采用其中的坐标、宽高或层级作为页面布局；前端结构与几何布局以已确认的 HTML/CSS 预览为准。\n设计参考：${compact.slice(0, 16000)}`;
  }
  return `\n\n已确认的 OpenPencil 设计（这是前端视觉与结构的唯一基准，优先级高于旧 UI 预览）：\n${compact.slice(0, 24000)}\n要求：严格还原节点层级、文字、颜色、字号、间距、圆角和显隐状态；同时保留 spec 的业务功能与 API 契约。`;
}

function writeCodegenLock(projectDir, designContext, result = {}) {
  if (!designContext) return null;
  const lock = {
    schemaVersion: 1,
    designHash: designContext.designHash,
    generatedAt: new Date().toISOString(),
    written: result.written || [],
    contract: result.contract || [],
    rounds: result.rounds || 0,
  };
  const file = path.join(projectDir, '.taskflow', 'design', 'codegen-lock.json');
  fs.writeFileSync(file, JSON.stringify(lock, null, 2));
  return lock;
}

module.exports = { resolveRuntime, resolveDesignSkill, status, generateDesign, readDesignState, importPreview, analyzeDesign, modifyDesign, prepareCodegenContext, codegenPrompt, writeCodegenLock, validateBlueprint, compilePenDocument, validateOperations, compileOperations, parseJSON, planBlueprintIncrementally, buildDesignHandoff };
