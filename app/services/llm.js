const { readSettings } = require('./settings');
const fs = require('fs');
const path = require('path');

// 進度事件鈎子:由 main.js 注入,發送粗粒度進度(agent:event → 聊天面板)
let progressHandler = null;
function setProgressHandler(fn) { progressHandler = fn; }
function emitEvent(event) { if (progressHandler) { try { progressHandler(event); } catch {} } }
function emitProgress(toolName) { emitEvent({ type: 'tool_execution_start', toolName }); }

function safeName(value) { return String(value || 'llm').replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'llm'; }
function artifactStamp() { return new Date().toISOString().replace(/[:.]/g, '-'); }
function saveArtifact(context, folder, operation, extension, content) {
  if (!context || !context.dir) return null;
  const root = path.join(context.dir, '.taskflow', folder);
  fs.mkdirSync(root, { recursive: true });
  const name = `${artifactStamp()}-${safeName(operation)}.${extension}`;
  const file = path.join(root, name);
  fs.writeFileSync(file, content);
  return path.relative(context.dir, file);
}

function savePrompt(context, operation, system, user) {
  const file = saveArtifact(context, 'prompts', operation, 'json', JSON.stringify({ operation, at: new Date().toISOString(), system, user }, null, 2));
  if (file) emitEvent({ type: 'prompt_saved', operation, path: file, preview: `System:\n${system}\n\nUser:\n${user}`.slice(0, 3500) });
  return file;
}

// token 用量累計(成本計量)
let usage = { promptTokens: 0, completionTokens: 0, calls: 0 };
function addUsage(promptTokens, completionTokens) {
  usage.promptTokens += promptTokens || 0;
  usage.completionTokens += completionTokens || 0;
  usage.calls += 1;
}
function getUsage() { return Object.assign({}, usage); }
function resetUsage() { usage = { promptTokens: 0, completionTokens: 0, calls: 0 }; }

const { extractJSON, stripFences } = require('./jsonutil');

// 供應商預設(均為 OpenAI 兼容格式,除 anthropic)
const PRESETS = {
  openai:    { baseUrl: 'https://api.openai.com/v1',            model: 'gpt-4o' },
  deepseek:  { baseUrl: 'https://api.deepseek.com/v1',          model: 'deepseek-chat' },
  glm:       { baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4-flash' },
  kimi:      { baseUrl: 'https://api.moonshot.cn/v1',           model: 'moonshot-v1-8k' },
  anthropic: { baseUrl: '',                                     model: 'claude-sonnet-4-20250514' },
};

// 通用 LLM 調用(openai 兼容系 / anthropic),零 SDK 依賴
async function callLLM({ system, user }, settings, context = {}) {
  const s = settings || readSettings();
  const provider = (s.provider || 'openai').toLowerCase();
  const preset = PRESETS[provider] || PRESETS.openai;
  const operation = context.operation || 'LLM';
  const model = s.model || preset.model;
  const started = Date.now();
  emitEvent({ type: 'llm_request_start', operation, provider, model });
  if (!s.apiKey) {
    const error = new Error('未設定 API key — 請在菜單 Setting(Cmd+,)填入');
    emitEvent({ type: 'llm_error', operation, durationMs: 0, message: error.message });
    throw error;
  }

  const ctrl = new AbortController();
  const abortFromJob = () => ctrl.abort(context.signal.reason);
  if (context.signal) {
    if (context.signal.aborted) abortFromJob();
    else context.signal.addEventListener('abort', abortFromJob, { once: true });
  }
  const timer = setTimeout(() => ctrl.abort(), 120000);
  try {
    if (provider === 'anthropic') {
      const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      signal: ctrl.signal,
      headers: {
        'x-api-key': s.apiKey,
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model,
        max_tokens: 12000,
        system,
        messages: [{ role: 'user', content: user }],
      }),
    });
      if (!r.ok) { const e = await r.text(); throw new Error(`LLM 錯誤 ${r.status}: ${e.slice(0, 200)}`); }
      const data = await r.json();
      if (data.usage) addUsage(data.usage.input_tokens, data.usage.output_tokens);
      const output = data.content.map((c) => c.text || '').join('');
      emitEvent({ type: 'llm_response', operation, status: r.status, durationMs: Date.now() - started, chars: output.length });
      emitEvent({ type: 'llm_output', operation, text: output.slice(0, 4000), truncated: output.length > 4000 });
      return output;
    }

    // openai 兼容(openai / deepseek / glm / kimi / 自訂 baseUrl)
    const base = s.baseUrl || preset.baseUrl;
    const wantsJSON = /规格|JSON|UI 规划/.test(operation);
    const needsCompleteOutput = wantsJSON || /^UI /.test(operation);
    const requestBody = {
      model,
      temperature: 0.3,
      max_tokens: needsCompleteOutput ? 16384 : 8192,
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
    };
    if (wantsJSON) requestBody.response_format = { type: 'json_object' };
    // DeepSeek V4 默认开启 thinking，推理 token 会挤占 JSON 输出预算。
    // 结构化生成更需要完整、可解析的响应，因此显式关闭思考模式。
    if (provider === 'deepseek' && needsCompleteOutput) requestBody.thinking = { type: 'disabled' };
    const r = await fetch(base + '/chat/completions', {
      method: 'POST',
      signal: ctrl.signal,
      headers: { authorization: `Bearer ${s.apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify(requestBody),
    });
    if (!r.ok) { const e = await r.text(); throw new Error(`LLM 錯誤 ${r.status}: ${e.slice(0, 200)}`); }
    const data = await r.json();
    if (data.usage) addUsage(data.usage.prompt_tokens, data.usage.completion_tokens);
    const choice = data.choices[0];
    const output = choice.message.content || '';
    emitEvent({
      type: 'llm_response', operation, status: r.status, durationMs: Date.now() - started,
      chars: output.length, finishReason: choice.finish_reason || '',
      promptTokens: data.usage && data.usage.prompt_tokens,
      completionTokens: data.usage && data.usage.completion_tokens,
    });
    emitEvent({ type: 'llm_output', operation, text: output.slice(0, 4000), truncated: output.length > 4000 });
    return output;
  } catch (e) {
    if (e.name === 'AbortError' && context.signal && context.signal.aborted) throw context.signal.reason || e;
    if (e.name === 'AbortError') e = new Error('生成逾時(120s)— 建議改用非推理模型(如 deepseek-chat / glm-4-flash)');
    emitEvent({ type: 'llm_error', operation, durationMs: Date.now() - started, message: e.message || String(e) });
    throw e;
  } finally {
    clearTimeout(timer);
    if (context.signal) context.signal.removeEventListener('abort', abortFromJob);
  }
}

const SPEC_SYSTEM = `你是全棧架構師。把需求轉為嚴格結構的 spec.json(只輸出 JSON,不要任何說明):
- features: 功能列表,每項 {id:"F-01", name, description, priority:"P0|P1", dependsOn:[]}
- dataModels: 數據模型,每表 {table, fields:[{name, type, constraints:[], fk:"表.欄位 或空", enumValues:"逗號分隔或空"}]};type 從 uuid/string/text/int/float/boolean/datetime/date/enum/jsonb 選
- apiContracts: 每端點 {path, method, auth, request, response};必須 RESTful:資源複數命名、語意狀態碼(201/204/401/403/404)、巢狀資源用 :projectId/:taskId、列表接口帶分頁 query
- techStack: {selected, options:[{id,label,frontend,backend,db,auth}] 5 個候選, customStack:{frontend,backend,db,auth}, rationale, extraRequirement}
- deployment: {target:"local", options:[{id,label,desc}] 含 local, customTarget:"", envVars:[], ciCd:true}
資料庫默認 SQLite(零安裝)。生成 app 用 Express + better-sqlite3 + 純 HTML/JS 前端(無構建步驟)。`;

async function generateSpec(requirement, settings, context) {
  emitProgress('分析需求');
  const user = `需求:\n${requirement}`;
  savePrompt(context, 'spec-generate', SPEC_SYSTEM, user);
  const text = await callLLM({ system: SPEC_SYSTEM, user }, settings, { ...context, operation: '规格生成' });
  let spec;
  try {
    spec = extractJSON(text);
  } catch (error) {
    const rawPath = saveArtifact(context, 'llm-failures', 'spec-invalid-json', 'txt', text);
    emitEvent({ type: 'llm_parse_error', operation: '规格生成', message: error.message, path: rawPath });
    const repairSystem = '你是 JSON 修复器。把输入修复为一个语法正确的 JSON 对象，只输出 JSON，不要 markdown 或说明；不得删除原有业务内容。';
    const repairUser = `待修复输出:\n${text}`;
    savePrompt(context, 'spec-json-repair', repairSystem, repairUser);
    const repaired = await callLLM({ system: repairSystem, user: repairUser }, settings, { ...context, operation: '规格 JSON 修复' });
    try { spec = extractJSON(repaired); }
    catch (repairError) {
      const repairPath = saveArtifact(context, 'llm-failures', 'spec-repair-invalid-json', 'txt', repaired);
      emitEvent({ type: 'llm_parse_error', operation: '规格 JSON 修复', message: repairError.message, path: repairPath });
      throw repairError;
    }
  }
  spec.meta = { name: '', version: '1', createdAt: new Date().toISOString() };
  return spec;
}

// 設計系統精華(取自 ui-ux-pro-max 設計庫,按需求類型選用)
const DESIGN_INTEL = `設計參考(依需求類型選用):
- 企業官網/專業服務:主色 #0F172A + 強調 #0369A1,底 #F8FAFC;字體 Inter 系(Modern Professional);氛圍現代/專業/可信
- ERP/管理後台/數據密集:深色數據風底 #020617 + 強調 #22C55E;字體技術系;氛圍精確/數據/技術
- 電子商城/零售:主 #15803D + 強調 #0369A1,底 #F0FDF4;字體 E-commerce Clean;氛圍乾淨/轉化導向
- SaaS/工具後台:主 #0F172A + 強調 #22C55E;字體 Inter;氛圍精確/現代
- MES/工業/製造:主 #334155 + 強調 #059669,底 #F8FAFC;氛圍專業/層次分明
- CMS/內容:白底深字,強調用品牌色;內容閱讀優先
通用 UX 規則:文字對比 ≥4.5:1、每屏一個主行動按鈕、交互有即時回饋、間距用 8px 倍數、重要操作按鈕置於視覺焦點`;

const UI_SYSTEM = `你是資深前端設計師。為需求生成前端 UI 預覽(純靜態 HTML/CSS/JS,無後端、無構建步驟),用於 UI 確認。

第一步:判斷需求類型,採用對應佈局模式(不要套用通用 CRUD 模板):
- 企業官網:首屏 Hero + 導航 + 產品/服務區塊 + 關於/團隊 + 新聞 + 聯絡 + Footer
- ERP/管理後台:側邊導航 + 頂欄 + 內容區(數據表格/表單/儀表板/權限視圖)
- CMS:前台展示頁 + 後台內容管理介面(文章列表/編輯)
- 電子商城:商品卡網格 + 商品詳情 + 購物車 + 結帳 + 訂單管理
- MES/工業:實時監控看板卡片 + 工單/報表表格 + 車間狀態
- SaaS/工具:登入 + 儀表板 + 核心功能頁
- 其他:依 features 自行設計,不套模板

第二步:依 spec.features 推導完整頁面/區塊清單(每條 feature 至少對應一個頁面或區塊),中文文案。

${DESIGN_INTEL}

產出:
- index.html: 所有頁面與區塊(可單頁多區塊或切頁),引用 style.css 與 app.js
- style.css: 完整現代樣式,配色與氛圍依需求類型從設計參考中選用
- app.js: mock 數據渲染與交互,不調用真實 API

只輸出 JSON: { "files": { "路徑": "內容" } }`;
const UI_PLAN = `你是前端設計師。依 spec 判斷需求類型與頁面清單,輸出 JSON: { "type": "企業官網|ERP|CMS|電子商城|MES|SaaS|其他", "pages": ["頁面/區塊名…"] }。中文。只輸出 JSON。`;
const UI_HTML_SYSTEM = `你是前端工程師。依 spec 與頁面清單生成 index.html(所有頁面/區塊,中文文案,引用 style.css 與 app.js)。${DESIGN_INTEL}。只輸出 HTML 代碼,不要 markdown 包裝與說明。`;
const UI_CSS_SYSTEM = `你是前端工程師。依 spec 與 HTML 結構生成 style.css,完整現代樣式,配色依設計參考。只輸出 CSS 代碼。`;
const UI_JS_SYSTEM = `你是前端工程師。依 spec 與 HTML 結構生成 app.js,mock 數據渲染列表/表單/交互,不調用真實 API。只輸出 JS 代碼。`;
// 微調描述(多欄位)+ 微調清單 → prompt 註記
function tweakDesc(t) {
  const parts = [];
  if (t.text) parts.push(`文字改為 "${t.text}"`);
  if (t.fontSize) parts.push(`字型改為 ${t.fontSize}`);
  if (t.color) parts.push(`文字顏色改為 ${t.color}`);
  if (t.bg) parts.push(`背景改為 ${t.bg}`);
  return `- 元素 ${t.sel} ${parts.join('、')}`;
}
function tweakNoteText(tweaks) {
  return (tweaks && tweaks.length) ? `\n\nUI 微調要求(務必套用):\n${tweaks.map(tweakDesc).join('\n')}` : '';
}
async function generateUI(spec, tweaks, settings, context) {
  emitProgress('生成 UI 預覽');
  const tweakNote = tweakNoteText(tweaks);
  const user = `spec.json:\n${JSON.stringify(spec, null, 2)}${tweakNote}`;
  // 1) 規劃頁面清單
  let pages = [];
  const planContext = { ...context, operation: 'UI 规划' };
  savePrompt(context, 'ui-plan', UI_PLAN, user);
  try { pages = extractJSON(await callLLM({ system: UI_PLAN, user }, settings, planContext)).pages || []; } catch (e) { if (context && context.signal && context.signal.aborted) throw e; }
  const pageNote = pages.length ? `\n\n頁面清單:${pages.join('、')}` : '';
  // 2) 逐文件生成(每文件 ≤8K token,避免截斷)
  const htmlUser = user + pageNote;
  savePrompt(context, 'ui-html', UI_HTML_SYSTEM, htmlUser);
  const html = stripFences(await callLLM({ system: UI_HTML_SYSTEM, user: htmlUser }, settings, { ...context, operation: 'UI HTML' }));
  if (!html.trim() || !/<html[\s>]/i.test(html) || !/<body[\s>]/i.test(html)) {
    const failure = saveArtifact(context, 'llm-failures', 'ui-invalid-html', 'html', html);
    emitEvent({ type: 'llm_parse_error', operation: 'UI HTML', message: 'HTML 为空或缺少 html/body 结构', path: failure });
    throw new Error('UI 生成失败：HTML 为空或结构不完整，请重跑');
  }
  const ref = html.slice(0, 6000);
  const cssUser = user + `\n\nHTML 結構(節選):\n${ref}`;
  savePrompt(context, 'ui-css', UI_CSS_SYSTEM, cssUser);
  const css = stripFences(await callLLM({ system: UI_CSS_SYSTEM, user: cssUser }, settings, { ...context, operation: 'UI CSS' }));
  if (!css.trim()) throw new Error('UI 生成失败：CSS 为空，请重跑');
  const jsUser = user + `\n\nHTML 結構(節選):\n${ref}`;
  savePrompt(context, 'ui-js', UI_JS_SYSTEM, jsUser);
  const js = stripFences(await callLLM({ system: UI_JS_SYSTEM, user: jsUser }, settings, { ...context, operation: 'UI JavaScript' }));
  try { new Function(js); }
  catch (error) {
    const failure = saveArtifact(context, 'llm-failures', 'ui-invalid-javascript', 'js', js);
    emitEvent({ type: 'llm_parse_error', operation: 'UI JavaScript', message: error.message, path: failure });
    throw new Error(`UI 生成失败：JavaScript 不完整（${error.message}）`);
  }
  return { files: { 'index.html': html, 'style.css': css, 'app.js': js } };
}

const TEST_SYSTEM = `你是測試工程師。為 Express + SQLite 應用寫 API 集成測試:
- 用 Node 內建 node:test 與全域 fetch,零額外依賴
- 測試文件 api.test.js:before 用 child_process spawn 啟動 server.js(env PORT=3199,cwd 為專案根),等待輸出 'listening on';after 結束時 kill
- 依 spec.apiContracts 逐端點測:正確狀態碼、關鍵響應欄位、權限(401/403/404)
- 額外測:GET / 應返回 200 且含 HTML(驗證前端靜態檔被正確服務)
- 斷言用 assert
只輸出 JSON: { "files": { "api.test.js": "內容" } }`;
const FASTAPI_TEST_SYSTEM = `你是測試工程師。為 FastAPI + SQLite 應用寫 API 集成測試:
- 用 pytest + fastapi TestClient,零額外依賴
- 測試文件 test_api.py:from main import app;用 TestClient(app) 呼叫各端點
- 依 spec.apiContracts 逐端點測:正確狀態碼、關鍵響應欄位、權限(401/403/404)
- 額外測:GET / 應返回 200 且含 HTML(驗證前端靜態檔被正確服務)
- 斷言用 assert
只輸出 JSON: { "files": { "test_api.py": "內容" } }`;
async function generateTests(spec, settings, context) {
  emitProgress('生成測試');
  const isPy = spec && spec.techStack && spec.techStack.selected === 'python';
  const system = isPy ? FASTAPI_TEST_SYSTEM : TEST_SYSTEM;
  const text = await callLLM({ system, user: `spec.json:\n${JSON.stringify(spec, null, 2)}` }, settings, context);
  return extractJSON(text);
}

const REVIEW_SYSTEM = `你是資深全棧代碼審查員。審查項目代碼與 spec,輸出 JSON: { "findings": [ { "severity":"high|mid|low", "file":"相對路徑", "line":"行號或片段", "desc":"問題與建議(中文)" } ] },最多 8 條,高→低排序,只輸出 JSON。`;
async function reviewCode({ files, spec }, settings, context) {
  emitProgress('審查代碼');
  const body = files.map((f) => `--- ${f.path} ---\n${f.content}`).join('\n\n').slice(0, 40000);
  const text = await callLLM({
    system: REVIEW_SYSTEM,
    user: `spec:\n${JSON.stringify(spec, null, 2).slice(0, 8000)}\n\n代碼:\n${body}`,
  }, settings, context);
  const r = extractJSON(text);
  return Array.isArray(r.findings) ? r.findings : [];
}

module.exports = { callLLM, extractJSON, generateSpec, generateUI, generateTests, reviewCode, PRESETS, setProgressHandler, emitProgress, emitEvent, saveArtifact, savePrompt, getUsage, resetUsage, tweakNoteText };
