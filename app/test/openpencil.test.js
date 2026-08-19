const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { resolveRuntime, status, importPreview, analyzeDesign, modifyDesign, prepareCodegenContext, codegenPrompt, writeCodegenLock, validateBlueprint, compilePenDocument, validateOperations } = require('../services/openpencil');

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
  assert.deepEqual(result, { available: true, version: '0.14.0', source: 'development', error: null });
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
  assert.ok(pen.children[0].height >= 920);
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
  assert.equal(result.screens[0].type, 'dashboard');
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
  fs.writeFileSync(path.join(design, 'changes.json'), JSON.stringify([{ instruction: '标题改为完成' }]));
  const result = await prepareCodegenContext(project, {}, {
    roots: [fx.root], nodeBin: fx.node,
    runCommand: async () => ({ code: 0, output: '[{"id":"0:1","name":"完成","type":"TEXT"}]' }),
  });
  assert.equal(result.designHash.length, 64);
  assert.equal(result.tree[0].name, '完成');
  assert.deepEqual(result.tokens.colors.unique, ['#2563EB']);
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
