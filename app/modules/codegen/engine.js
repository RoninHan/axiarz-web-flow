const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { generateCode: promptCode } = require('./generate');
const { contractCheck } = require('./contract');
const { staticCheck } = require('../testing/static-check');
const { resolveStack, hasStack } = require('../planning/stacks');
const projectProfile = require('../workspace/project-profile');
const { runGenericAgent, fileSnapshot, changedFiles } = require('./generic-agent');
const { detectTestAdapter, isTestArtifact } = require('../testing/test-adapter');
const { runtimeGate } = require('../testing/runtime-gate');
const { generateTests: promptTests } = require('../ai/llm');
const { startPi, ensureAgentDir, piRuntime } = require('../ai/pi-rpc');
const { readSettings } = require('../../infrastructure/settings');
const project = require('../workspace/project');
const openpencil = require('../design/openpencil');
const { createNativeCodingSessionFactory } = require('./native-coding-session');
const { runCodeAgent, runTestAgent, runReviewAgent, runRepairAgent } = require('../agents/stage-agents');
const agentSecurity = require('./agent-security');

// 引擎抽象层：TaskFlow Agent Harness 为通用编码默认值；Pi 仅作为显式兼容引擎。
// settings.engine: 'auto'(默认)| 'taskflow' | 'prompt' | 'pi'
function engineName() { return String((readSettings() || {}).engine || 'auto').toLowerCase(); }

function repairStrategy() {
  if (usePiFor('fix')) return 'agent-batches';
  return engineName() === 'prompt' ? 'structured-project' : 'harness-batches';
}

// pi CLI 是否可用。失败只做短时缓存，避免一次启动竞态让整个应用会话永久不可用。
let piAvailableCache = { value: null, checkedAt: 0 };
function piAvailable() {
  const ttl = piAvailableCache.value ? 30000 : 3000;
  if (piAvailableCache.value !== null && Date.now() - piAvailableCache.checkedAt < ttl) return piAvailableCache.value;
  try {
    const runtime = piRuntime();
    const r = spawnSync(runtime.bin, [...runtime.prefixArgs, '--version'], { timeout: 3000, stdio: 'ignore' });
    piAvailableCache = { value: r.status === 0, checkedAt: Date.now() };
  } catch { piAvailableCache = { value: false, checkedAt: Date.now() }; }
  return piAvailableCache.value;
}

// 依任务路由：auto/taskflow 使用专属 Harness；只有用户明确选择 pi 才启用兼容运行时。
function usePiFor(task) {
  const e = engineName();
  if (e === 'pi') return true;
  return false;
}

let eventHandler = null;
function setEventHandler(fn) { eventHandler = fn; }
function piLog(ev) { if (eventHandler) { try { eventHandler(ev); } catch {} } }

function userDataDir() {
  try { return require('electron').app.getPath('userData'); } catch { return require('os').homedir(); }
}

// 統一建 pi 子進程:隔離 agentDir(不載入用戶 packages)+ 橋接 TaskFlow 的 provider/model/apiKey
function spawnPi(dir, context = {}) {
  const s = readSettings() || {};
  const agentDir = ensureAgentDir(userDataDir(), s);
  return startPi({ cwd: dir, provider: s.provider, model: s.model, apiKey: s.apiKey, agentDir, authorizeEvent: context.authorizePiEvent, onEvent: (event) => { piLog(event); if (context.onPiEvent) context.onPiEvent(event); }, signal: context.signal, registerCleanup: context.registerCleanup });
}

const CODE_PROMPT = (spec) => `你是全棧工程師。依 .taskflow/spec.json 在「目前專案資料夾」生成完整可運行的 app,生成後自行 npm install 並啟動確認可跑,再停止伺服器:
- server.js: Express + better-sqlite3,依 apiContracts 實現 RESTful 路由與權限(正確狀態碼 201/204/401/403/404);綁 127.0.0.1,PORT=process.env.PORT||3000;啟動輸出 console.log('listening on http://127.0.0.1:'+port)
- db.js: better-sqlite3 依 dataModels 建表(含 constraints 與 fk)
- public/index.html + style.css + app.js: 純前端調用後端 API,中文文案
- package.json: 依賴 express、better-sqlite3,scripts.start="node server.js"

spec.json:
${JSON.stringify(spec, null, 2)}`;

const TEST_PROMPT = (spec) => `你是測試工程師。依 .taskflow/spec.json 在「目前專案資料夾」寫 tests/api.test.js(API 集成測試):
- 必须实际创建 tests/ 目录和 tests/api.test.js；未写入文件不得结束任务
- 用 Node 內建 node:test 與全域 fetch,零額外依賴
- before 用 child_process spawn server.js(env PORT=3199,cwd 為專案根),等輸出 'listening on';after kill
- 依 apiContracts 逐端點測:正確狀態碼、關鍵響應欄位、權限(401/403/404)
- 斷言用 assert

spec.json:
${JSON.stringify(spec, null, 2)}`;

const PYTHON_TEST_PROMPT = (spec) => `你是測試工程師。先读取目前專案的 FastAPI 实现、路由、认证和数据库代码，再依 .taskflow/spec.json 写 tests/test_api.py:
- 必须实际创建 tests/ 目录和 tests/test_api.py；未写入文件不得结束任务
- 使用 pytest 与 FastAPI TestClient，测试真实 app 导入路径
- 覆盖 apiContracts 的成功、认证、权限、404 与关键响应字段
- 不得 skip、only 或使用恒真断言；生成后执行 pytest -q 并修正到通过

spec.json:
${JSON.stringify(spec, null, 2)}`;

function testSourceContext(dir) {
  const preferred = /(^|\/)(server|app|main|db|database|routes?|controllers?|services?|models?|auth)(\/|\.|$)/i;
  return project.tree(dir)
    .filter((rel) => (preferred.test(rel) || /(?:package\.json|pyproject\.toml|pom\.xml|build\.gradle|composer\.json|go\.mod|Cargo\.toml)$/i.test(rel)) && /\.(?:[cm]?[jt]s|py|java|kt|php|go|rs|json|toml|xml)$/i.test(rel) && !rel.includes('node_modules/') && !agentSecurity.isSensitivePath(rel) && !agentSecurity.isProtectedPath(rel))
    .slice(0, 30)
    .map((rel) => ({ path: rel, content: project.readFile(dir, rel).slice(0, 6000) }));
}

async function generateCode(dir, context = {}) {
  const selectedSpec = project.readSpec(dir);
  if (!selectedSpec) throw new Error('缺少 .taskflow/spec.json — 請先完成規格確認');
  const selectedStack = selectedSpec.techStack && selectedSpec.techStack.selected;
  if (!hasStack(selectedStack) || resolveStack(selectedStack).mode === 'generic-agent') {
    const usePiCompatibility = engineName() === 'pi';
    if (usePiCompatibility && !piAvailable()) throw new Error('TaskFlow Coding Agent 的 Pi 兼容会话适配器不可用');
    const profile = projectProfile.detectProject(dir);
    if (hasStack(selectedStack)) profile.targetAdapter = resolveStack(selectedStack);
    const designContext = await openpencil.prepareCodegenContext(dir, context);
    return runGenericAgent({
      dir, spec: selectedSpec, profile, changes: project.readChangeRequests(dir), designNote: openpencil.codegenPrompt(designContext), context: { ...context, onAgentEvent: piLog },
      createSession: usePiCompatibility
        ? (sessionContext) => spawnPi(dir, sessionContext)
        : createNativeCodingSessionFactory(dir, { context }),
    });
  }
  if (!usePiFor('code')) {
    if (engineName() === 'prompt') return promptCode(dir, undefined, undefined, context);
    return runCodeAgent(dir, selectedSpec, () => promptCode(dir, undefined, undefined, context), { ...context, onAgentEvent: piLog });
  }
  const spec = selectedSpec;
  const MAX_ROUNDS = 3;
  const designContext = await openpencil.prepareCodegenContext(dir, context);
  const designNote = openpencil.codegenPrompt(designContext);
  let contract = [];
  let rounds = 0;
  for (rounds = 1; rounds <= MAX_ROUNDS; rounds++) {
    const prompt = rounds === 1
      ? CODE_PROMPT(spec) + designNote
      : CODE_PROMPT(spec) + designNote + `\n\n上次生成缺失以下項目,請在現有代碼上補齊(不要重寫全部):\n${contract.map(i => '- ' + i).join('\n')}`;
    const pi = spawnPi(dir, context);
    try { await pi.prompt(prompt); } finally { pi.dispose(); }
    contract = contractCheck(dir, spec);
    const syntax = staticCheck(dir, resolveStack((spec.techStack && spec.techStack.selected) || 'fullstack-js'));
    for (const error of syntax.errors) contract.push(`語法錯誤 ${error.file}: ${error.message}`);
    if (!contract.length) break;
  }
  const stack = resolveStack((spec.techStack && spec.techStack.selected) || 'fullstack-js');
  const syntax = staticCheck(dir, stack);
  let runtime = { ok: false, steps: [], issues: ['契約或語法未通過，跳過可運行性探測'], logs: '' };
  if (!contract.length && syntax.ok) {
    runtime = await runtimeGate(dir, stack, { ...context, spec });
    for (const issue of runtime.issues) contract.push(`可運行性門禁: ${issue}`);
  }
  const result = { success: contract.length === 0 && syntax.ok && runtime.ok, written: project.tree(dir), contract, rounds: Math.min(rounds, MAX_ROUNDS), batchErrors: [], validation: { contractPassed: contract.length === 0, syntax, runtime }, designHash: designContext && designContext.designHash };
  openpencil.writeCodegenLock(dir, designContext, result);
  return result;
}

async function generateTests(dir, spec, context = {}) {
  const sources = testSourceContext(dir);
  const selected = spec && spec.techStack && spec.techStack.selected;
  const stack = hasStack(selected) ? resolveStack(selected) : null;
  const adapter = detectTestAdapter(dir, stack);
  if (usePiFor('test')) {
    if (!piAvailable()) throw new Error('TaskFlow Test Agent 的 Pi 兼容会话适配器不可用');
    const before = fileSnapshot(dir);
    const prompt = adapter.id === 'pytest' ? PYTHON_TEST_PROMPT(spec) : adapter.id === 'node' ? TEST_PROMPT(spec)
      : `你是测试工程师。读取当前项目和 .taskflow/spec.json，使用 ${adapter.label} 创建并执行完整自动化测试。必须实际写入测试文件，覆盖 P0、认证、权限、失败路径和边界条件；不得修改业务代码，不得 skip 或使用恒真断言。\n\nspec.json:\n${JSON.stringify(spec, null, 2)}`;
    const pi = spawnPi(dir, context);
    try { await pi.prompt(prompt); } finally { pi.dispose(); }
    const written = changedFiles(before, fileSnapshot(dir));
    if (!written.length) throw new Error('Pi 测试兼容会话没有写入任何测试文件');
    const invalid = written.filter((relative) => !isTestArtifact(adapter, relative));
    if (invalid.length) throw new Error(`Pi 测试兼容会话修改了非测试文件：${invalid.join('、')}`);
    return { direct: true, written, adapter: { id: adapter.id, label: adapter.label } };
  }
  if (engineName() === 'prompt') {
    const generated = await promptTests({ spec, files: sources }, undefined, context);
    if (!generated || !generated.files || !Object.keys(generated.files).length) throw new Error('结构化测试生成返回零文件');
    return generated;
  }
  return runTestAgent(dir, spec, adapter, sources, { ...context, onAgentEvent: piLog });
}

async function reviewCode(dir, files, spec, context = {}) {
  if (!usePiFor('review')) {
    const result = await runReviewAgent(dir, files, spec, { ...context, onAgentEvent: piLog });
    return result.findings;
  }
  const body = files.map((f) => `--- ${f.path} ---\n${f.content}`).join('\n\n').slice(0, 40000);
  const pi = spawnPi(dir, context);
  let text = '';
  try {
    const r = await pi.prompt(`你是 TaskFlow 资深代码审查员。只报告能由下列代码直接证明的问题；禁止猜测、泛化建议和重复根因。只輸出 JSON(不要 markdown):{"findings":[{"ruleId":"稳定英文规则ID","severity":"high|mid|low","category":"auth|security|logic|contract|quality","file":"下方提供的相对路径","line":"数字行号","desc":"问题及影响(中文)","evidence":"代码原文片段","rationale":"违反规则的原因","remediation":"最小修复建议","confidence":0.0}]},confidence 低于 0.7 不输出，high 必须有逐字可验证 evidence，同文件同根因只输出一次，最多 8 条。

spec:
${JSON.stringify(spec, null, 2).slice(0, 8000)}

代碼:
${body}`);
    text = r.text;
  } finally { pi.dispose(); }
  try {
    const j = JSON.parse(text.replace(/^```json\s*/, '').replace(/\n?```\s*$/, ''));
    return Array.isArray(j.findings) ? j.findings : [];
  } catch {
    const error = new Error('AI Review 返回无效或空 JSON，审查结果不可采信');
    error.code = 'AI_REVIEW_INVALID_OUTPUT';
    throw error;
  }
}

const FIX_TEST_PROMPT = (output) => `測試失敗。請讀取目前專案代碼與測試,依下列失敗輸出修復,然後重跑 node --test 確認通過(最多 3 輪;若 node_modules 缺失先 npm install)。修完簡短總結改了哪些檔案。

失敗輸出:
${String(output).slice(0, 4000)}`;

const FIX_REVIEW_PROMPT = (findings) => `修復下列代碼審查問題,修完重跑 node --test 確認不破壞功能(若 node_modules 缺失先 npm install)。只改必要檔案,修完簡短總結。

審查問題:
${(findings || []).map((f) => `- [${f.severity}] ${f.file}${f.line ? ':' + f.line : ''} ${f.desc}`).join('\n')}`;

async function fix(dir, kind, payload, context = {}) {
  if (!usePiFor('fix') && engineName() === 'prompt') {
    // prompt 引擎:顯式注入修復上下文(不再依賴呼叫方預先 saveJson)
    const inject = kind === 'test' ? { testOutput: payload } : { reviewFindings: payload };
    return promptCode(dir, undefined, inject, context);
  }
  if (!usePiFor('fix')) return runRepairAgent(dir, kind, payload, { ...context, onAgentEvent: piLog });
  const pi = spawnPi(dir, context);
  try { await pi.prompt(kind === 'test' ? FIX_TEST_PROMPT(payload) : FIX_REVIEW_PROMPT(payload)); } finally { pi.dispose(); }
  return { written: project.tree(dir), contract: [], rounds: 1 };
}

module.exports = { generateCode, generateTests, reviewCode, fix, engineName, repairStrategy, setEventHandler };
