const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { resolveRuntime, resolveDesignSkill, status, importPreview, generateDesign, analyzeDesign, modifyDesign, prepareCodegenContext, codegenPrompt, writeCodegenLock, validateBlueprint, compilePenDocument, validateOperations, planBlueprintIncrementally, buildDesignHandoff, analyzeBlueprintVisualQuality, normalizeBlueprintVisualPatterns } = require('../modules/design/openpencil');
const { createSkeletonJSX, validateDesignJSX, generateWithDesignAgent, analyzeGeneratedCopy, normalizeLayoutJSX, normalizeDecorativeGeometry, classifyRenderWarnings, classifyOverlapFindings, renderWithRepair, buildVisualReviewBundle } = require('../modules/design/openpencil-agent');

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-openpencil-'));
  const cli = path.join(root, 'node_modules', '@open-pencil', 'cli', 'bin');
  fs.mkdirSync(cli, { recursive: true });
  fs.writeFileSync(path.join(cli, 'openpencil.js'), '');
  fs.writeFileSync(path.join(root, 'openpencil-runner.cjs'), '');
  const node = path.join(root, 'node22');
  fs.writeFileSync(node, '');
  return { root, node };
}

test('OpenPencil runtime 解析本地 CLI 與獨立 Node', () => {
  const fx = fixture();
  const runtime = resolveRuntime({ roots: [fx.root], nodeBin: fx.node });
  assert.equal(runtime.node, fx.node);
  assert.match(runtime.cli, /openpencil\.js$/);
  assert.match(runtime.runner, /openpencil-runner\.cjs$/);
});

test('OpenPencil status 返回版本', async () => {
  const fx = fixture();
  const result = await status({ roots: [fx.root], nodeBin: fx.node, runCommand: async () => ({ code: 0, output: '0.14.0\n' }) });
  assert.equal(result.available, true);
  assert.equal(result.version, '0.14.0');
  assert.equal(result.source, 'development');
  assert.equal(result.error, null);
  assert.equal(result.skill.available, true);
  assert.equal(result.skill.name, 'openpencil-design');
});

test('OpenPencil Design Agent 拒绝可执行 JSX 并生成确定性页面插槽', () => {
  const blueprint = validateBlueprint({ productName: '实验室', platform: 'desktop-web', theme: { primary: '#0B1220', accent: '#0F766E', background: '#F8FAFC' }, screens: [{ id: 'work', name: '工作台', type: 'workspace', surface: 'app' }] }, {});
  assert.match(createSkeletonJSX(blueprint), /Slot · work/);
  assert.match(validateDesignJSX('{"jsx":"<Frame name=\\"A\\"><Text>安全</Text></Frame>"}'), /^<Frame/);
  assert.throws(() => validateDesignJSX('<Frame><script>bad()</script></Frame>'), /可执行或嵌入元素/);
  assert.throws(() => validateDesignJSX('<Frame onClick={run}><Text>A</Text></Frame>'), /事件处理器/);
});

test('文案门禁只阻止真实占位词，并把缺少真实联系方式降为可追踪警告', () => {
  const findings = analyzeGeneratedCopy(['服务卡片采用横向布局', 'contact@company.com', '按钮']);
  assert.equal(findings.filter((item) => item.severity === 'major').length, 1);
  assert.match(findings.find((item) => item.severity === 'major').message, /按钮/);
  assert.equal(findings.filter((item) => item.severity === 'warning').length, 1);
  assert.equal(analyzeGeneratedCopy(['采用卡片式信息层级']).length, 0);
});

test('OpenPencil 装饰图形的已忽略坐标属性不会误触发结构门禁', () => {
  const warnings = classifyRenderWarnings([
    'Unsupported prop "x1" on <line> is ignored.',
    'Unsupported prop "orientation" on <Line> is ignored.',
    'Unsupported prop "rx" on <ellipse> is ignored.',
    'Unsupported prop "foo" on <Frame> is ignored.',
  ]);
  assert.equal(warnings.ignored.length, 3);
  assert.deepEqual(warnings.blocking, ['Unsupported prop "foo" on <Frame> is ignored.']);
});

test('OpenPencil 自动补齐 Grid 与 grow 横向容器所需宽度', () => {
  const jsx = '<Frame w={1440} flex="col"><Frame grid columns="1fr 1fr"><Frame w="fill"><Text>A</Text></Frame></Frame><Frame flex="col"><Frame flex="row"><Frame grow={1}><Text>B</Text></Frame></Frame></Frame><Frame flex="row"><Text>C</Text></Frame><Line w={48} /></Frame>';
  const normalized = normalizeLayoutJSX(jsx);
  assert.match(normalized, /<Frame grid columns="1fr 1fr" w="fill">/);
  assert.match(normalized, /<Frame grid columns="1fr 1fr" w="fill"><Frame><Text>A/);
  assert.match(normalized, /<Frame flex="col" w="fill"><Frame flex="row" w="fill">/);
  assert.match(normalized, /<Frame flex="row" w="fill"><Frame grow=\{1\}>/);
  assert.match(normalized, /<Frame flex="row"><Text>C/);
  assert.match(normalized, /<Line w=\{48\}\s+h=\{1\} \/>/);
});

test('OpenPencil 自动修正低于 WCAG AA 的文字与背景对比度', () => {
  const source = '<Frame w={480} bg="#F8FAFC"><Frame bg="#FFFFFF"><Text color="#94A3B8">搜索产品名称或关键词</Text></Frame><Frame bg="#0F172A"><Text color="#64748B">深色区文字</Text></Frame></Frame>';
  const normalized = normalizeLayoutJSX(source);
  assert.match(normalized, /bg="#FFFFFF"><Text color="#0F172A">搜索产品名称或关键词<\/Text>/);
  assert.match(normalized, /bg="#0F172A"><Text color="#FFFFFF">深色区文字<\/Text>/);
});

test('OpenPencil 长页面视觉评审同时发送整页与代表性分区截图', async () => {
  const root = { id: 'screen', children: [
    { id: 'nav', name: '导航', x: 0, y: 0, width: 1440, height: 72 },
    { id: 'hero', name: '首屏', x: 0, y: 72, width: 1440, height: 600 },
    { id: 'features', name: '功能', x: 0, y: 672, width: 1440, height: 720 },
    { id: 'contact', name: '联系', x: 0, y: 1392, width: 1440, height: 520 },
    { id: 'footer', name: '页脚', x: 0, y: 1912, width: 1440, height: 96 },
  ] };
  const figma = { currentPage: { findOne: (predicate) => predicate(root) ? root : null } };
  const calls = [];
  const core = { headlessRenderNodes: async (_graph, _pageId, ids) => { calls.push(ids[0]); return Buffer.from(ids[0]); } };
  const bundle = await buildVisualReviewBundle(core, figma, {}, 'page', root.id, Buffer.from('full'));
  assert.deepEqual(bundle.sectionNames, ['首屏', '功能', '联系']);
  assert.equal(bundle.images.length, 4);
  assert.deepEqual(calls, ['hero', 'features', 'contact']);
});

test('受约束纵向容器内的长正文会自动获得可换行宽度', () => {
  const normalized = normalizeLayoutJSX('<Frame w={800} flex="col"><Frame name="Content" flex="col"><Text size={16}>这是一段超过三十二个字符的产品正文，用于验证内容不会以自动宽度越过文章容器边界。</Text></Frame></Frame>');
  assert.match(normalized, /<Frame name="Content" flex="col" w="fill"><Text size=\{16\} w="fill">/);
});

test('SVG 风格的 Line 与 Ellipse 坐标会转换为 OpenPencil 几何属性', () => {
  const normalized = normalizeDecorativeGeometry('<Frame><Frame position="absolute" top={40} right={120} bottom={0} mt={24} w={80} /><Line x1={0} y1={200} x2={560} y2={200} stroke="#000" /><Ellipse cx={80} cy={60} rx={20} ry={10} bg="#000" /></Frame>');
  assert.match(normalized, /<Line stroke="#000"\s+x=\{0\} y=\{200\} w=\{560\} h=\{1\} \/>/);
  assert.match(normalized, /<Ellipse bg="#000"\s+x=\{60\} y=\{50\} w=\{40\} h=\{20\} \/>/);
  assert.doesNotMatch(normalized, /\bx1=|\bcx=/);
  assert.doesNotMatch(normalized, /\bright=|\bbottom=|\bmt=/);
});

test('重叠门禁忽略图标内部路径与微小边界，保留真实文本溢出', () => {
  const nodes = [{ id: 'root' }, { id: 'text' }, { id: 'contained' }, { id: 'v1' }, { id: 'v2' }, { id: 'l1' }, { id: 'l2' }, { id: 'line' }, { id: 'panel' }, { id: 'shape' }];
  const root = { id: 'root', findAll: () => nodes.slice(1) };
  const figma = { currentPage: { findOne: (predicate) => predicate(root) ? root : null } };
  const result = classifyOverlapFindings(figma, 'root', { overlaps: [
    { category: 'sibling-overlap', ratio: 1, nodeA: { id: 'v1', type: 'VECTOR', parentId: 'icon' }, nodeB: { id: 'v2', type: 'VECTOR', parentId: 'icon' } },
    { category: 'sibling-overlap', ratio: 1, nodeA: { id: 'l1', type: 'LINE', parentId: 'decoration' }, nodeB: { id: 'l2', type: 'LINE', parentId: 'decoration' } },
    { category: 'sibling-overlap', ratio: 1, nodeA: { id: 'line', type: 'LINE', width: 400, height: 1, opacity: 0.2 }, nodeB: { id: 'panel', type: 'FRAME', width: 300, height: 200 } },
    { category: 'parent-overflow', ratio: 0.3, nodeA: { id: 'contained', type: 'TEXT', parentId: 'root', x: 10, y: 0, width: 30, height: 20 }, nodeB: { id: 'root', type: 'FRAME', width: 100, height: 20 } },
    { category: 'parent-overflow', ratio: 0.08, nodeA: { id: 'shape', type: 'FRAME' }, nodeB: { id: 'root', type: 'FRAME' } },
    { category: 'parent-overflow', ratio: 0.2, nodeA: { id: 'text', type: 'TEXT' }, nodeB: { id: 'root', type: 'FRAME' } },
  ] });
  assert.equal(result.ignored.length, 5);
  assert.equal(result.blocking.length, 1);
  assert.equal(result.blocking[0].nodeA.id, 'text');
});

test('Design Agent 将 JSX 解析错误反馈给模型并自动修复一次', async () => {
  const screen = { id: 'home', name: '首页', type: 'marketing', surface: 'public', layoutMode: 'long-page', sections: [] };
  const blueprint = { productName: '品牌站', productType: 'marketing', platform: 'responsive-web', designDirection: {}, theme: {}, screens: [screen] };
  const root = { id: 'screen', type: 'FRAME', name: 'Screen · home · 首页', width: 1440, height: 1800, findAll: () => [
    { type: 'TEXT', characters: '品牌首页', width: 100, height: 24 },
    { type: 'TEXT', characters: '精密视觉检测', width: 140, height: 24 },
    { type: 'TEXT', characters: '了解解决方案', width: 120, height: 24 },
    { type: 'TEXT', characters: '预约现场评估与部署咨询', width: 180, height: 24 },
  ] };
  const figma = { currentPage: { findOne: (predicate) => predicate(root) ? root : null } };
  let renders = 0;
  const result = await renderWithRepair(null, figma, blueprint, screen, 'slot', {}, {}, {
    jsxReference: '', skillText: '',
    callLLM: async () => JSON.stringify({ jsx: '<Frame name="Screen · home · 首页" w={1440} h={1800}><Text>品牌首页</Text></Frame>' }),
    renderTool: { execute: async () => { renders++; if (renders === 1) throw new Error('Unexpected token (12:4)'); return { id: 'screen', warnings: [] }; } },
  });
  assert.equal(renders, 2);
  assert.match(result.attempts[0].renderError, /Unexpected token/);
});

test('OpenPencil Design Agent 使用真实 Core 生成可编辑 FIG、JSX、PNG 与质量报告', async () => {
  const runtimeRoot = path.join(__dirname, '..', 'resources', 'openpencil-runtime');
  if (!fs.existsSync(path.join(runtimeRoot, 'node_modules', '@open-pencil', 'core', 'dist', 'index.js'))) return;
  const designDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-openpencil-jsx-agent-'));
  const blueprint = validateBlueprint({
    productName: '轨道实验室', productType: 'tool', platform: 'desktop-web',
    designDirection: { tone: '精密实验性', density: 'comfortable', navigation: 'canvas', composition: 'technical', visualHook: '青色数据轨道' },
    theme: { primary: '#0B1220', accent: '#0F766E', background: '#E8EEF4' },
    screens: [{ id: 'workspace', name: '实验工作台', type: 'workspace', surface: 'app', layoutMode: 'immersive', description: '构建数据实验', actions: ['运行实验'], sections: [{ title: '实验画布', items: ['数据源', '过滤器'] }] }],
  }, {});
  const jsx = '<Frame name="Screen · workspace · 实验工作台" w={1440} h={960} flex="col" bg="#0B1220"><Frame name="Topbar" w="fill" h={72} flex="row" justify="between" items="center" px={32}><Text size={22} weight="bold" color="#F8FAFC">轨道实验室</Text><Frame bg="#0F766E" rounded={8} px={18} py={10}><Text color="#FFFFFF">运行实验</Text></Frame></Frame><Frame name="Workspace" w="fill" h="fill" flex="row"><Frame w={260} h="fill" flex="col" gap={12} p={20} bg="#111C2D"><Text color="#94A3B8">数据源</Text><Text color="#F8FAFC">生产事件流</Text><Text color="#F8FAFC">客户画像 v3</Text></Frame><Frame w="fill" h="fill" flex="col" justify="center" items="center"><Text color="#2DD4BF">LIVE PIPELINE</Text><Text size={30} weight="bold" color="#F8FAFC">数据清洗 → 分群 → 激活</Text><Text color="#94A3B8">18,420 条记录 · 延迟 124ms · 无错误</Text></Frame></Frame></Frame>';
  const result = await generateWithDesignAgent({
    runtime: { root: runtimeRoot, version: '0.14.0' }, blueprint, settings: {}, designDir, visualReview: false,
    callLLM: async () => JSON.stringify({ jsx, rationale: '工作区优先' }),
  });
  assert.ok(result.bytes > 1000);
  assert.equal(result.records[0].mechanical.pass, true);
  assert.equal(result.overlap.summary.overlapCount, 0);
  assert.equal(fs.readFileSync(path.join(designDir, 'preview.png')).subarray(1, 4).toString(), 'PNG');
  assert.match(fs.readFileSync(path.join(designDir, 'source.jsx'), 'utf8'), /Screen · workspace/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(designDir, 'agent-report.json'))).generator, 'openpencil-jsx-agent');
});

test('OpenPencil 正常生成默认走 JSX Design Agent 而非固定 Pen 模板', async () => {
  const fx = fixture();
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-openpencil-default-agent-'));
  fs.mkdirSync(path.join(project, '.taskflow'), { recursive: true });
  fs.writeFileSync(path.join(project, '.taskflow', 'spec.json'), JSON.stringify({ name: '公开品牌站', features: ['浏览案例'] }));
  let agentCalled = false;
  const runCommand = async ({ args }) => {
    const command = args[1];
    if (command === 'tree') return { code: 0, output: '[{"id":"0:1","name":"Gallery","type":"FRAME","width":1600,"height":1200}]' };
    if (command === 'lint') return { code: 0, output: '{"errorCount":0,"warningCount":0,"messages":[]}' };
    if (command === 'export') { fs.writeFileSync(args[args.indexOf('--output') + 1], '<svg/>'); return { code: 0, output: '' }; }
    if (command === 'info') return { code: 0, output: '{"pages":1,"totalNodes":20}' };
    return { code: 0, output: '{}' };
  };
  const result = await generateDesign(project, {}, {}, {
    roots: [fx.root], nodeBin: fx.node, runCommand,
    planBlueprint: async () => ({ productName: '公开品牌站', productType: 'marketing', platform: 'responsive-web', designDirection: { tone: '编辑感', density: 'comfortable', navigation: 'public', composition: 'editorial', visualHook: '巨型纵排编号' }, theme: { primary: '#0F172A', accent: '#0F766E', background: '#F8FAFC' }, screens: [{ id: 'home', name: '首页', type: 'marketing', surface: 'public', sections: [{ title: '客户案例', pattern: 'editorial', items: ['钢铁表面缺陷检测'] }] }] }),
    generateWithDesignAgent: async ({ designDir }) => {
      agentCalled = true;
      fs.writeFileSync(path.join(designDir, 'source.fig'), 'FIG-AGENT');
      fs.writeFileSync(path.join(designDir, 'source.jsx'), '<Frame/>');
      fs.writeFileSync(path.join(designDir, 'preview.png'), 'PNG');
      fs.writeFileSync(path.join(designDir, 'agent-report.json'), JSON.stringify({ status: 'passed' }));
      return { report: { status: 'passed' } };
    },
  });
  assert.equal(agentCalled, true);
  assert.equal(result.manifest.generator, 'openpencil-jsx-agent');
  assert.equal(result.manifest.pen, null);
  assert.equal(fs.existsSync(path.join(project, '.taskflow', 'design', 'source.pen')), false);
  assert.equal(JSON.parse(fs.readFileSync(path.join(project, '.taskflow', 'design', 'handoff.json'))).schemaVersion, 2);
});

test('OpenPencil 蓝图按页面拆分生成并合并，避免单次大 JSON', async () => {
  const calls = [];
  const prompts = [];
  const outputs = [
    { productName: '工单系统', productType: 'saas', platform: 'responsive-web', designDirection: { tone: '高效克制', density: 'compact', navigation: 'sidebar' }, theme: { primary: '#0F172A', accent: '#0F766E', background: '#F8FAFC' }, screens: [{ id: 'login', name: '登录', type: 'auth', description: '员工登录' }, { id: 'dashboard', name: '仪表板', type: 'dashboard', description: '业务总览' }] },
    { fields: [{ label: '邮箱', kind: 'email', required: true }], actions: ['登录'], columns: [], stats: [], sections: [] },
    { fields: [], actions: ['新建工单'], columns: [], stats: [{ label: '待处理', value: '12' }], sections: [{ title: '最近动态', items: ['工单已分派'] }] },
  ];
  const result = await planBlueprintIncrementally({ name: '工单系统', features: [] }, {}, {}, { callLLM: async (prompt, _settings, context) => { prompts.push(prompt); calls.push(context); return JSON.stringify(outputs.shift()); } });
  assert.equal(calls.length, 3);
  assert.equal(calls[0].responseFormat, 'json');
  assert.match(calls[0].operation, /页面目录/);
  assert.match(prompts[0].system, /OpenPencil Design Agent/);
  assert.doesNotMatch(prompts[0].system, /你是资深 SaaS 产品设计师/);
  assert.match(prompts[0].system, /productType/);
  assert.match(prompts[1].system, /公开内容 `public`、用户产品 `app`、真实管理后台 `admin`、移动体验 `mobile`/);
  assert.deepEqual(result.screens.map((item) => item.id), ['login', 'dashboard']);
  assert.equal(result.screens[0].fields[0].label, '邮箱');
  assert.equal(result.productType, 'saas');
});

test('OpenPencil Skill 生成包含客户端、后台、状态与质量门禁的工程交接', () => {
  const skill = resolveDesignSkill();
  const blueprint = validateBlueprint({ productName: '企业官网', screens: [
    { id: 'home', name: '首页', type: 'marketing', surface: 'client', description: '公开官网' },
    { id: 'admin', name: '管理后台', type: 'dashboard', surface: 'admin', description: '内容管理' },
  ] }, {});
  const handoff = buildDesignHandoff(blueprint, skill);
  assert.deepEqual(handoff.surfaces.sort(), ['admin', 'client']);
  assert.deepEqual(handoff.screens[0].states, ['loading', 'empty', 'error', 'ready']);
  assert.match(handoff.screens[0].responsive, /单列/);
  assert.equal(handoff.skill.hash.length, 64);
  assert.ok(handoff.qualityGates.some((item) => /lint/.test(item)));
});

test('OpenPencil import 生成受控 design 产物与 manifest', async () => {
  const fx = fixture();
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-openpencil-project-'));
  const preview = path.join(project, '.taskflow', 'ui-preview');
  fs.mkdirSync(preview, { recursive: true });
  fs.writeFileSync(path.join(preview, 'index.html'), '<html><body>UI</body></html>');
  fs.writeFileSync(path.join(preview, 'style.css'), 'body{}');
  const result = await importPreview(project, {}, {
    roots: [fx.root], nodeBin: fx.node,
    runCommand: async ({ args }) => {
      const output = args[args.indexOf('--output') + 1];
      fs.writeFileSync(output, 'FIG');
      return { code: 0, output: '{"pages":1}\n' };
    },
  });
  assert.equal(result.path, '.taskflow/design/source.fig');
  assert.equal(result.bytes, 3);
  assert.equal(JSON.parse(fs.readFileSync(path.join(project, '.taskflow', 'design', 'manifest.json'))).summary.pages, 1);
});

test('规格设计蓝图被校验并编译为固定尺寸原生 Pen 节点', () => {
  const blueprint = validateBlueprint({
    productName: '工单系统', theme: { primary: '#0f172a', accent: '#2563eb', background: '#f8fafc' },
    screens: [{ id: 'tickets', name: '工单列表', type: 'list', description: '查看工单', sections: [{ title: '列表', items: ['标题', '状态'] }] }],
  }, {});
  const pen = compilePenDocument(blueprint);
  assert.equal(pen.children[0].width, 1440);
  assert.ok(pen.children[0].height >= 880);
  assert.equal(pen.children[0].children[0].width, 1360);
  assert.equal(pen.children[0].children[0].height, 800);
  assert.equal(pen.variables['--accent'].value, '#2563EB');
  assert.match(JSON.stringify(pen), /fill_container/);
  assert.doesNotMatch(JSON.stringify(pen), /<html|javascript/i);
});

test('设计蓝图拒绝空页面并限制非法颜色和类型', () => {
  assert.throws(() => validateBlueprint({ screens: [] }, {}), /没有有效页面/);
  const result = validateBlueprint({ theme: { primary: 'red', accent: '#FFFF00' }, screens: [{ name: 'A', type: 'unknown', sections: [] }] }, {});
  assert.equal(result.theme.primary, '#0F172A');
  assert.equal(result.theme.accent, '#0F766E');
  assert.equal(result.screens[0].type, 'custom');
});

test('通用产品画像不会把电商、工具和移动端强制编译成 SaaS 后台', () => {
  const ecommerce = validateBlueprint({
    productName: '山野集', productType: 'ecommerce', platform: 'responsive-web',
    designDirection: { tone: '自然编辑感', density: 'comfortable', navigation: 'topbar' },
    screens: [{ id: 'shop', name: '探索商品', type: 'catalog', surface: 'app', sections: [{ title: '本周精选', items: ['轻量徒步包', '防风外套', '露营灯'] }] }, { id: 'checkout', name: '确认订单', type: 'checkout', surface: 'app', fields: [{ label: '收货地址', kind: 'text', required: true }] }],
  }, {});
  const ecommercePen = JSON.stringify(compilePenDocument(ecommerce));
  assert.equal(ecommerce.productType, 'ecommerce');
  assert.match(ecommercePen, /Experience Navigation/);
  assert.match(ecommercePen, /Product Grid/);
  assert.doesNotMatch(ecommercePen, /Application Sidebar|最近工单/);

  const tool = validateBlueprint({ productName: '画布工具', productType: 'tool', platform: 'desktop-web', screens: [{ name: '编辑器', type: 'canvas', surface: 'app', actions: ['选择', '绘制'] }] }, {});
  const toolPen = JSON.stringify(compilePenDocument(tool));
  assert.match(toolPen, /Tool Rail/);
  assert.match(toolPen, /Workspace Canvas/);
  assert.doesNotMatch(toolPen, /Metric Grid/);

  const mobile = validateBlueprint({ productName: '随行记', productType: 'mobile', platform: 'native-mobile', screens: [{ name: '今日', type: 'feed', surface: 'mobile' }] }, {});
  const mobilePen = compilePenDocument(mobile);
  assert.equal(mobilePen.children[0].width, 470);
  assert.equal(mobilePen.children[0].children[0].width, 390);
  assert.match(JSON.stringify(mobilePen), /Bottom Navigation/);
});

test('官网客户端与管理后台使用独立页面结构', () => {
  const blueprint = validateBlueprint({ productName: '企业官网', screens: [
    { id: 'home', name: '首页', type: 'marketing', description: '向访客展示产品与服务', actions: ['了解产品', '联系我们'], sections: [{ title: '产品与服务', items: ['智能制造方案', '工业自动化系统', '技术咨询服务'] }] },
    { id: 'admin', name: '管理后台', type: 'dashboard', description: '运营人员管理内容' },
  ] }, {});
  assert.equal(blueprint.screens[0].type, 'marketing');
  const screens = compilePenDocument(blueprint).children[0].children;
  const client = JSON.stringify(screens[0]);
  const admin = JSON.stringify(screens[1]);
  assert.match(client, /Public Navigation/);
  assert.match(client, /Marketing Hero/);
  assert.match(client, /Public Footer/);
  assert.doesNotMatch(client, /Application Sidebar|Signed In User|工作空间/);
  assert.match(admin, /Application Sidebar/);
});

test('官网使用动态长页面且根画布完整容纳所有页面', () => {
  const blueprint = validateBlueprint({ productName: '企业官网', screens: [
    { id: 'home', name: '首页', type: 'marketing', sections: [{ title: '产品服务', items: ['产品一', '产品二', '产品三'] }] },
    { id: 'contact', name: '联系我们', type: 'marketing', fields: [{ label: '姓名', kind: 'text', required: true }], actions: ['提交留言'] },
    { id: 'admin', name: '管理后台', type: 'dashboard' },
  ] }, {});
  const pen = compilePenDocument(blueprint);
  const root = pen.children[0];
  const [home, contact, admin] = root.children;
  assert.equal(blueprint.screens[0].surface, 'public');
  assert.equal(blueprint.screens[0].layoutMode, 'long-page');
  assert.ok(home.height >= 2000);
  assert.ok(contact.height > 1000);
  assert.equal(admin.height, 800);
  assert.ok(root.height >= home.height + contact.height + admin.height + 80);
  assert.match(JSON.stringify(contact), /Public Contact Form/);
  assert.match(JSON.stringify(home), /Marketing CTA/);
});

test('官网蓝图编译多种区块构图并为长标题保留换行高度', () => {
  const blueprint = validateBlueprint({
    productName: '星云科技', productType: 'marketing',
    designDirection: { tone: '技术编辑感', composition: 'editorial', visualHook: '贯穿页面的数据轨道与超大章节编号' },
    screens: [{ id: 'home', name: '首页', type: 'marketing', sections: [
      { title: '核心能力', pattern: 'split', description: '从复杂数据中建立可执行的判断。', items: ['智能数据分析平台提供实时洞察与异常预警并帮助跨区域团队及时形成一致且可执行的经营判断', '云基础设施保障关键业务连续性', '物联网方案连接现场设备'] },
      { title: '行业方法', pattern: 'bento', items: ['诊断', '设计', '交付'] },
      { title: '合作方式', pattern: 'editorial', items: ['联合定义目标', '建立验证路径', '持续迭代'] },
      { title: '里程碑', pattern: 'timeline', items: ['启动', '验证', '上线', '优化'] },
    ] }],
  }, {});
  const pen = compilePenDocument(blueprint);
  const serialized = JSON.stringify(pen);
  assert.match(serialized, /· split/);
  assert.match(serialized, /· bento/);
  assert.match(serialized, /· editorial/);
  assert.match(serialized, /· timeline/);
  let longTitle;
  const visit = (node) => { if (node.name === 'Split Title' && String(node.content).startsWith('智能数据')) longTitle = node; (node.children || []).forEach(visit); };
  pen.children.forEach(visit);
  assert.ok(longTitle.height > longTitle.fontSize * 1.5);
});

test('视觉门禁识别连续模板版式、占位文案与弱记忆点', () => {
  const blueprint = validateBlueprint({ productName: '模板站', productType: 'marketing', designDirection: { visualHook: '简洁现代' }, screens: [{ name: '首页', type: 'marketing', sections: [
    { title: '一', pattern: 'cards', items: ['核心能力'] },
    { title: '二', pattern: 'cards', items: ['应用场景'] },
    { title: '三', pattern: 'cards', items: ['了解相关能力'] },
  ] }] }, {});
  const quality = analyzeBlueprintVisualQuality(blueprint);
  assert.equal(quality.errorCount, 1);
  assert.ok(quality.warningCount >= 2);
  assert.ok(quality.findings.some((item) => item.ruleId === 'weak-visual-hook'));
});

test('蓝图自动纠偏打破连续卡片版式并记录可追溯变更', () => {
  const blueprint = validateBlueprint({
    productName: '工业视觉', productType: 'marketing', designDirection: { visualHook: '纵向检测轨道' },
    screens: [{ id: 'products', name: '产品服务', type: 'catalog', surface: 'public', sections: [
      { title: '检测系统', pattern: 'cards', items: ['表面缺陷'] },
      { title: '部署方式', pattern: 'cards', items: ['边缘部署'] },
      { title: '交付流程', pattern: 'cards', items: ['现场标定'] },
    ] }],
  }, {});
  assert.equal(analyzeBlueprintVisualQuality(blueprint).errorCount, 1);
  const corrected = normalizeBlueprintVisualPatterns(blueprint);
  assert.equal(analyzeBlueprintVisualQuality(corrected).errorCount, 0);
  assert.notEqual(corrected.screens[0].sections[2].pattern, 'cards');
  assert.deepEqual(corrected.qualityCorrections[0].ruleId, 'repeated-section-pattern');
});

test('生产页面编译为真实认证控件、应用导航、指标和数据表格', () => {
  const blueprint = validateBlueprint({ productName: '工单系统', screens: [
    { name: '登录', type: 'auth', sections: [] },
    { name: '总览', type: 'dashboard', sections: [] },
    { name: '工单列表', type: 'list', columns: ['编号', '标题', '状态', '负责人'], sections: [] },
    { name: '创建工单', type: 'form', fields: [{ label: '标题', kind: 'text', required: true }], actions: ['提交', '取消'], sections: [] },
  ] }, {});
  const serialized = JSON.stringify(compilePenDocument(blueprint));
  assert.match(serialized, /Input · email/);
  assert.match(serialized, /Input · password/);
  assert.match(serialized, /Application Sidebar/);
  assert.match(serialized, /Metric Grid/);
  assert.match(serialized, /Data Table/);
  assert.match(serialized, /Form Footer/);
  assert.doesNotMatch(serialized, /indicator/);
  assert.doesNotMatch(serialized, /Nav Icon/);
  const textNodes = [];
  const visit = (node) => { if (node.type === 'text') textNodes.push(node); (node.children || []).forEach(visit); };
  const pen = compilePenDocument(blueprint);
  pen.children.forEach(visit);
  assert.ok(textNodes.every((node) => node.width > 0 && node.height >= node.fontSize));
  const find = (name) => {
    let found;
    const search = (node) => { if (!found && node.name === name) found = node; (node.children || []).forEach(search); };
    pen.children.forEach(search);
    return found;
  };
  const findPrefix = (prefix) => {
    let found;
    const search = (node) => { if (!found && node.name.startsWith(prefix)) found = node; (node.children || []).forEach(search); };
    pen.children.forEach(search);
    return found;
  };
  assert.deepEqual(find('Application Sidebar').padding, [26, 18, 26, 18]);
  assert.deepEqual(find('Nav · 总览').padding, [0, 12, 0, 12]);
  assert.equal(find('Metric Grid').height, 140);
  assert.equal(findPrefix('Metric ·').height, 140);
  assert.deepEqual(find('Pagination').padding, [0, 16, 0, 16]);
});

test('OpenPencil analyze 汇总质量门禁并导出预览', async () => {
  const fx = fixture();
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-openpencil-analyze-'));
  const design = path.join(project, '.taskflow', 'design');
  fs.mkdirSync(design, { recursive: true });
  fs.writeFileSync(path.join(design, 'source.fig'), 'FIG');
  const runCommand = async ({ args }) => {
    const command = args[1];
    if (command === 'export') {
      fs.writeFileSync(args[args.indexOf('--output') + 1], 'PNG');
      return { code: 0, output: '' };
    }
    if (command === 'lint') return { code: 0, output: '{"errorCount":0,"warningCount":2,"infoCount":1,"messages":[]}' };
    if (command === 'info') return { code: 0, output: '{"pages":1,"totalNodes":8}' };
    if (command === 'tree') return { code: 0, output: '[{"id":"0:1","name":"Desktop","type":"FRAME","width":1280,"height":720}]' };
    return { code: 0, output: '{}' };
  };
  const report = await analyzeDesign(project, {}, { roots: [fx.root], nodeBin: fx.node, runCommand });
  assert.equal(report.info.totalNodes, 8);
  assert.equal(report.lint.warningCount, 2);
  assert.equal(fs.readFileSync(path.join(design, 'preview.svg'), 'utf8'), 'PNG');
  assert.equal(JSON.parse(fs.readFileSync(path.join(design, 'quality-report.json'))).lint.errorCount, 0);
  assert.equal(report.previewRoot.id, '0:1');
});

test('OpenPencil 折叠为 100x100 时拒绝展示失真预览', async () => {
  const fx = fixture();
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-openpencil-invalid-preview-'));
  const design = path.join(project, '.taskflow', 'design');
  fs.mkdirSync(design, { recursive: true });
  fs.writeFileSync(path.join(design, 'source.fig'), 'FIG');
  fs.writeFileSync(path.join(design, 'preview.svg'), 'STALE');
  let exported = false;
  const runCommand = async ({ args }) => {
    const command = args[1];
    if (command === 'export') { exported = true; return { code: 0, output: '' }; }
    if (command === 'tree') return { code: 0, output: '[{"id":"0:4","name":"app","type":"FRAME","width":100,"height":100}]' };
    if (command === 'lint') return { code: 0, output: '{"errorCount":0,"warningCount":0,"infoCount":0,"messages":[]}' };
    if (command === 'info') return { code: 0, output: '{"pages":1,"totalNodes":8}' };
    return { code: 0, output: '{}' };
  };
  const report = await analyzeDesign(project, {}, { roots: [fx.root], nodeBin: fx.node, runCommand });
  assert.equal(report.previewValid, false);
  assert.match(report.previewError, /100×100/);
  assert.equal(report.previewDataUrl, '');
  assert.equal(exported, false);
  assert.equal(fs.existsSync(path.join(design, 'preview.svg')), false);
});

test('OpenPencil lint 有规则问题并返回非零时仍生成质量报告', async () => {
  const fx = fixture();
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-openpencil-lint-findings-'));
  const design = path.join(project, '.taskflow', 'design');
  fs.mkdirSync(design, { recursive: true });
  fs.writeFileSync(path.join(design, 'source.fig'), 'FIG');
  let lintLimit = 0;
  const streamed = [];
  const runCommand = async ({ args, maxOutputBytes }) => {
    const command = args[1];
    if (command === 'export') { fs.writeFileSync(args[args.indexOf('--output') + 1], 'PNG'); return { code: 0, output: '' }; }
    if (command === 'lint') { lintLimit = maxOutputBytes; return { code: 1, output: '{"errorCount":0,"warningCount":2,"infoCount":1,"messages":[{"ruleId":"no-hardcoded-colors"}]}' }; }
    if (command === 'info') return { code: 0, output: '{"pages":1,"totalNodes":8}' };
    return { code: 0, output: '{}' };
  };
  const report = await analyzeDesign(project, { onOutput: (text) => streamed.push(text) }, { roots: [fx.root], nodeBin: fx.node, runCommand });
  assert.equal(report.lint.warningCount, 2);
  assert.equal(report.lint.messages[0].ruleId, 'no-hardcoded-colors');
  assert.equal(lintLimit, 5000000);
  assert.match(streamed.at(-1), /警告 2/);
});

test('OpenPencil 全量 lint JSON 截断时按规则分批合并', async () => {
  const fx = fixture();
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-openpencil-lint-split-'));
  const design = path.join(project, '.taskflow', 'design');
  fs.mkdirSync(design, { recursive: true });
  fs.writeFileSync(path.join(design, 'source.fig'), 'FIG');
  let ruleCalls = 0;
  const runCommand = async ({ args }) => {
    const command = args[1];
    if (command === 'export') { fs.writeFileSync(args[args.indexOf('--output') + 1], 'PNG'); return { code: 0, output: '' }; }
    if (command === 'lint' && !args.includes('--rule')) return { code: 1, output: '{"messages":[' };
    if (command === 'lint') {
      ruleCalls += 1;
      const rule = args[args.indexOf('--rule') + 1];
      return { code: 1, output: JSON.stringify({ messages: rule === 'color-contrast' ? [{ ruleId: rule, severity: 'error' }] : [] }) };
    }
    if (command === 'info') return { code: 0, output: '{"pages":1,"totalNodes":8}' };
    return { code: 0, output: '{}' };
  };
  const report = await analyzeDesign(project, {}, { roots: [fx.root], nodeBin: fx.node, runCommand });
  assert.equal(ruleCalls, 17);
  assert.equal(report.lint.errorCount, 1);
  assert.equal(report.lint.messages[0].ruleId, 'color-contrast');
});

test('设计 Agent 拒绝任意操作、未知节点与越界值', () => {
  const nodes = [{ id: '0:1', type: 'TEXT', name: 'Title' }];
  assert.throws(() => validateOperations([{ op: 'eval', nodeId: '0:1', value: 'process.exit()' }], nodes), /不支持/);
  assert.throws(() => validateOperations([{ op: 'set_text', nodeId: '9:9', value: 'x' }], nodes), /不存在/);
  assert.throws(() => validateOperations([{ op: 'set_font_size', nodeId: '0:1', value: 999 }], nodes), /范围/);
  assert.deepEqual(validateOperations([{ op: 'set_text_align', nodeId: '0:1', value: 'CENTER' }], nodes), [{ op: 'set_text_align', nodeId: '0:1', value: 'CENTER' }]);
  assert.throws(() => validateOperations([{ op: 'set_text_align', nodeId: '0:1', value: 'MIDDLE' }], nodes), /LEFT/);
});

test('设计 Agent 备份、白名单写回、复检并保留历史', async () => {
  const fx = fixture();
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-openpencil-agent-'));
  const design = path.join(project, '.taskflow', 'design');
  fs.mkdirSync(design, { recursive: true });
  fs.writeFileSync(path.join(design, 'source.fig'), 'ORIGINAL');
  let evalCode = '';
  let treeCaptured = false;
  const runCommand = async ({ args, captureOutput }) => {
    const command = args[1];
    if (command === 'tree') { treeCaptured = captureOutput; return { code: 0, output: '[{"id":"0:1","name":"Title","type":"TEXT"}]' }; }
    if (command === 'eval') { evalCode = args[args.indexOf('--code') + 1]; return { code: 0, output: '{"changed":1}' }; }
    if (command === 'export') { fs.writeFileSync(args[args.indexOf('--output') + 1], 'PNG'); return { code: 0, output: '' }; }
    if (command === 'info') return { code: 0, output: '{"pages":1,"totalNodes":1}' };
    if (command === 'lint') return { code: 0, output: '{"errorCount":0,"warningCount":0,"messages":[]}' };
    return { code: 0, output: '{}' };
  };
  const result = await modifyDesign(project, '标题改为完成', null, {}, {
    roots: [fx.root], nodeBin: fx.node, runCommand,
    planOperations: async () => ({ summary: '更新标题', operations: [{ op: 'set_text', nodeId: '0:1', value: '完成' }] }),
  });
  assert.equal(result.summary, '更新标题');
  assert.equal(treeCaptured, true);
  assert.match(evalCode, /set_text/);
  assert.equal(fs.readdirSync(path.join(design, 'revisions')).length, 1);
  assert.equal(JSON.parse(fs.readFileSync(path.join(design, 'changes.json'))).length, 1);
});

test('设计 Agent 在节点树无法解析时停止调用模型并返回明确错误', async () => {
  const fx = fixture();
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-openpencil-empty-tree-'));
  const design = path.join(project, '.taskflow', 'design');
  fs.mkdirSync(design, { recursive: true });
  fs.writeFileSync(path.join(design, 'source.fig'), 'FIG');
  let planned = false;
  await assert.rejects(modifyDesign(project, '按钮文字居中', null, {}, {
    roots: [fx.root], nodeBin: fx.node,
    runCommand: async () => ({ code: 0, output: '' }),
    planOperations: async () => { planned = true; return { operations: [] }; },
  }), /节点树读取失败/);
  assert.equal(planned, false);
});

test('代码生成上下文包含设计哈希、节点、Token 与最近变更', async () => {
  const fx = fixture();
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-openpencil-codegen-'));
  const design = path.join(project, '.taskflow', 'design');
  fs.mkdirSync(design, { recursive: true });
  fs.writeFileSync(path.join(design, 'source.fig'), 'FIG-V1');
  fs.writeFileSync(path.join(design, 'quality-report.json'), JSON.stringify({ colors: { unique: ['#2563EB'] }, typography: { fonts: ['Inter'] }, lint: { errorCount: 0 } }));
  fs.writeFileSync(path.join(design, 'handoff.json'), JSON.stringify({ skill: { name: 'openpencil-design' }, screens: [{ id: 'home' }] }));
  fs.writeFileSync(path.join(design, 'changes.json'), JSON.stringify([{ instruction: '标题改为完成' }]));
  const result = await prepareCodegenContext(project, {}, {
    roots: [fx.root], nodeBin: fx.node,
    runCommand: async () => ({ code: 0, output: '[{"id":"0:1","name":"完成","type":"TEXT"}]' }),
  });
  assert.equal(result.designHash.length, 64);
  assert.equal(result.tree[0].name, '完成');
  assert.deepEqual(result.tokens.colors.unique, ['#2563EB']);
  assert.equal(result.handoff.skill.name, 'openpencil-design');
  assert.match(codegenPrompt(result), /唯一基准/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(design, 'codegen-context.json'))).designHash, result.designHash);
});

test('代码生成锁记录实际使用的设计版本', () => {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-openpencil-lock-'));
  fs.mkdirSync(path.join(project, '.taskflow', 'design'), { recursive: true });
  const lock = writeCodegenLock(project, { designHash: 'abc' }, { written: ['public/index.html'], contract: [], rounds: 1 });
  assert.equal(lock.designHash, 'abc');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(project, '.taskflow', 'design', 'codegen-lock.json'))).written, ['public/index.html']);
});

test('无效 OpenPencil 布局不会覆盖已确认 HTML/CSS 几何结构', () => {
  const prompt = codegenPrompt({ layoutValid: false, layoutWarning: '根节点 100×100', designHash: 'abc' });
  assert.match(prompt, /不要采用其中的坐标、宽高或层级/);
  assert.match(prompt, /HTML\/CSS 预览为准/);
  assert.doesNotMatch(prompt, /唯一基准/);
});
