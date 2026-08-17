const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { generateCode: promptCode } = require('./generate');
const { contractCheck } = require('./contract');
const { generateTests: promptTests, reviewCode: promptReview } = require('./llm');
const { startPi, ensureAgentDir, piRuntime } = require('./pi-rpc');
const { readSettings } = require('./settings');
const project = require('./project');
const openpencil = require('./openpencil');

// 引擎抽象層:自建 prompt(promptEngine)vs pi RPC 子進程(piEngine)
// settings.engine: 'auto'(預設,依任務路由)| 'prompt' | 'pi'
function engineName() { return String((readSettings() || {}).engine || 'auto').toLowerCase(); }

// pi CLI 是否可用(一次偵測,快取;pi 為獨立進程,與 Electron 內建 Node 版本無關)
let piAvailableCache = null;
function piAvailable() {
  if (piAvailableCache !== null) return piAvailableCache;
  try {
    const runtime = piRuntime();
    const r = spawnSync(runtime.bin, [...runtime.prefixArgs, '--version'], { timeout: 3000, stdio: 'ignore' });
    piAvailableCache = r.status === 0;
  } catch { piAvailableCache = false; }
  return piAvailableCache;
}

// 依任務路由:代碼生成用 prompt(便宜快);測試/審查/修復需真 agent 循環,auto 時走 pi(可用才用)
function usePiFor(task) {
  const e = engineName();
  if (e === 'pi') return true;
  if (e === 'prompt') return false;
  if (task === 'code') return false;
  return piAvailable();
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
  return startPi({ cwd: dir, provider: s.provider, model: s.model, apiKey: s.apiKey, agentDir, onEvent: piLog, signal: context.signal, registerCleanup: context.registerCleanup });
}

const CODE_PROMPT = (spec) => `你是全棧工程師。依 .taskflow/spec.json 在「目前專案資料夾」生成完整可運行的 app,生成後自行 npm install 並啟動確認可跑,再停止伺服器:
- server.js: Express + better-sqlite3,依 apiContracts 實現 RESTful 路由與權限(正確狀態碼 201/204/401/403/404);綁 127.0.0.1,PORT=process.env.PORT||3000;啟動輸出 console.log('listening on http://127.0.0.1:'+port)
- db.js: better-sqlite3 依 dataModels 建表(含 constraints 與 fk)
- public/index.html + style.css + app.js: 純前端調用後端 API,中文文案
- package.json: 依賴 express、better-sqlite3,scripts.start="node server.js"

spec.json:
${JSON.stringify(spec, null, 2)}`;

const TEST_PROMPT = (spec) => `你是測試工程師。依 .taskflow/spec.json 在「目前專案資料夾」寫 tests/api.test.js(API 集成測試):
- 用 Node 內建 node:test 與全域 fetch,零額外依賴
- before 用 child_process spawn server.js(env PORT=3199,cwd 為專案根),等輸出 'listening on';after kill
- 依 apiContracts 逐端點測:正確狀態碼、關鍵響應欄位、權限(401/403/404)
- 斷言用 assert

spec.json:
${JSON.stringify(spec, null, 2)}`;

async function generateCode(dir, context = {}) {
  if (!usePiFor('code')) return promptCode(dir, undefined, undefined, context);
  const spec = project.readSpec(dir);
  if (!spec) throw new Error('缺少 .taskflow/spec.json — 請先完成規格確認');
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
    if (!contract.length) break;
  }
  const result = { written: project.tree(dir), contract, rounds, designHash: designContext && designContext.designHash };
  openpencil.writeCodegenLock(dir, designContext, result);
  return result;
}

async function generateTests(dir, spec, context = {}) {
  if (!usePiFor('test')) return promptTests(spec, undefined, context);
  const pi = spawnPi(dir, context);
  try { await pi.prompt(TEST_PROMPT(spec)); } finally { pi.dispose(); }
  const fp = path.join(dir, 'tests', 'api.test.js');
  return { files: fs.existsSync(fp) ? { 'api.test.js': fs.readFileSync(fp, 'utf8') } : {} };
}

async function reviewCode(dir, files, spec, context = {}) {
  if (!usePiFor('review')) return promptReview({ files, spec }, undefined, context);
  const body = files.map((f) => `--- ${f.path} ---\n${f.content}`).join('\n\n').slice(0, 40000);
  const pi = spawnPi(dir, context);
  let text = '';
  try {
    const r = await pi.prompt(`你是資深全棧代碼審查員。審查下列代碼與 spec,只輸出 JSON(不要 markdown):{"findings":[{"severity":"high|mid|low","file":"相對路徑","line":"行號","desc":"問題與建議(中文)"}]},最多 8 條,高→低排序。

spec:
${JSON.stringify(spec, null, 2).slice(0, 8000)}

代碼:
${body}`);
    text = r.text;
  } finally { pi.dispose(); }
  try {
    const j = JSON.parse(text.replace(/^```json\s*/, '').replace(/\n?```\s*$/, ''));
    return Array.isArray(j.findings) ? j.findings : [];
  } catch { return []; }
}

const FIX_TEST_PROMPT = (output) => `測試失敗。請讀取目前專案代碼與測試,依下列失敗輸出修復,然後重跑 node --test 確認通過(最多 3 輪;若 node_modules 缺失先 npm install)。修完簡短總結改了哪些檔案。

失敗輸出:
${String(output).slice(0, 4000)}`;

const FIX_REVIEW_PROMPT = (findings) => `修復下列代碼審查問題,修完重跑 node --test 確認不破壞功能(若 node_modules 缺失先 npm install)。只改必要檔案,修完簡短總結。

審查問題:
${(findings || []).map((f) => `- [${f.severity}] ${f.file}${f.line ? ':' + f.line : ''} ${f.desc}`).join('\n')}`;

async function fix(dir, kind, payload, context = {}) {
  if (!usePiFor('fix')) {
    // prompt 引擎:顯式注入修復上下文(不再依賴呼叫方預先 saveJson)
    const inject = kind === 'test' ? { testOutput: payload } : { reviewFindings: payload };
    return promptCode(dir, undefined, inject, context);
  }
  const pi = spawnPi(dir, context);
  try { await pi.prompt(kind === 'test' ? FIX_TEST_PROMPT(payload) : FIX_REVIEW_PROMPT(payload)); } finally { pi.dispose(); }
  return { written: project.tree(dir), contract: [], rounds: 1 };
}

module.exports = { generateCode, generateTests, reviewCode, fix, engineName, setEventHandler };
