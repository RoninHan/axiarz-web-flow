const fs = require('fs');
const path = require('path');
const { runCommand } = require('./runner');

function resolveRuntime(options = {}) {
  const env = options.env || process.env;
  const roots = options.roots || [
    options.resourcesPath && path.join(options.resourcesPath, 'openpencil-runtime'),
    path.join(__dirname, '..', 'resources', 'openpencil-runtime'),
  ];
  const nodeCandidates = [
    env.TASKFLOW_OPENPENCIL_NODE,
    options.nodeBin,
    options.resourcesPath && path.join(options.resourcesPath, 'pi-runtime', 'node_modules', 'node', 'bin', process.platform === 'win32' ? 'node.exe' : 'node'),
    path.join(__dirname, '..', 'resources', 'pi-runtime', 'node_modules', 'node', 'bin', process.platform === 'win32' ? 'node.exe' : 'node'),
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
  });
  if (result.code !== 0) throw new Error(`OpenPencil ${args[0]} 失敗：${result.output.trim().slice(-1000)}`);
  return result;
}

async function status(options = {}) {
  const runtime = resolveRuntime(options);
  if (!runtime) return { available: false, version: null, source: null, error: 'OpenPencil CLI 或 Node 22.19 運行時不可用' };
  try {
    const result = await (options.runCommand || runCommand)({ cmd: runtime.node, args: [runtime.runner, '--version'], cwd: options.cwd || path.dirname(runtime.cli), env: { TASKFLOW_OPENPENCIL_CLI: runtime.cli }, timeoutMs: 15000 });
    if (result.code !== 0) throw new Error(result.output.trim() || `exit ${result.code}`);
    return { available: true, version: result.output.trim() || runtime.version, source: runtime.source, error: null };
  } catch (error) {
    return { available: false, version: null, source: runtime.source, error: error.message };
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

async function analyzeDesign(projectDir, context = {}, options = {}) {
  const runtime = resolveRuntime(options);
  if (!runtime) throw new Error('OpenPencil CLI 不可用，請先準備本地運行時');
  const designDir = path.join(projectDir, '.taskflow', 'design');
  const source = path.join(designDir, 'source.fig');
  if (!fs.existsSync(source) || fs.statSync(source).size === 0) throw new Error('缺少 OpenPencil source.fig，請先生成可編輯設計');
  const common = { ...options, cwd: designDir, projectDir };
  const [infoResult, lintResult, colorsResult, typographyResult, spacingResult] = await Promise.all([
    runCLI(runtime, ['info', source, '--json'], context, common),
    runCLI(runtime, ['lint', source, '--json'], context, common),
    runCLI(runtime, ['analyze', 'colors', source, '--json'], context, common),
    runCLI(runtime, ['analyze', 'typography', source, '--json'], context, common),
    runCLI(runtime, ['analyze', 'spacing', source, '--json'], context, common),
  ]);
  const preview = path.join(designDir, 'preview.png');
  await runCLI(runtime, ['export', source, '--format', 'png', '--output', preview, '--scale', '1'], context, common);
  const report = {
    schemaVersion: 1,
    tool: 'openpencil',
    version: runtime.version,
    analyzedAt: new Date().toISOString(),
    design: '.taskflow/design/source.fig',
    preview: '.taskflow/design/preview.png',
    info: parseJSON(infoResult.output),
    lint: parseJSON(lintResult.output),
    colors: parseJSON(colorsResult.output),
    typography: parseJSON(typographyResult.output),
    spacing: parseJSON(spacingResult.output),
  };
  fs.writeFileSync(path.join(designDir, 'quality-report.json'), JSON.stringify(report, null, 2));
  return { ...report, previewDataUrl: `data:image/png;base64,${fs.readFileSync(preview).toString('base64')}` };
}

module.exports = { resolveRuntime, status, importPreview, analyzeDesign, parseJSON };
