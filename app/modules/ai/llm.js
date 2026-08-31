const { readSettings } = require('../../infrastructure/settings');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { resolveCapabilities, compactText, recoveryDirective } = require('./model-capabilities');
const insights = require('../workspace/insights');

// 進度事件鈎子:由 main.js 注入,發送粗粒度進度(agent:event → 聊天面板)
let progressHandler = null;
function setProgressHandler(fn) { progressHandler = fn; }
function emitEvent(event) { if (progressHandler) { try { progressHandler(event); } catch {} } }
function emitProgress(toolName) { emitEvent({ type: 'tool_execution_start', toolName }); }

function assertCompleteOutput(output, finishReason, reasoningChars = 0) {
  const text = String(output || '');
  if (finishReason === 'length' || finishReason === 'max_tokens') {
    const error = new Error(`模型輸出達到 token 上限並被截斷${text ? `（僅收到 ${text.length} 字符）` : reasoningChars ? `（${reasoningChars} 字符全部消耗在推理，沒有最終內容）` : ''}`);
    error.code = 'LLM_OUTPUT_TRUNCATED';
    error.partialOutput = text;
    throw error;
  }
  if (!text.trim()) {
    const error = new Error(reasoningChars ? `模型只返回推理內容（${reasoningChars} 字符），沒有最終答案` : '模型返回空內容');
    error.code = 'LLM_EMPTY_OUTPUT';
    throw error;
  }
  return text;
}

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
  const settings = settingsForOperation(readSettings(), operation);
  const promptVersion = crypto.createHash('sha256').update(`${operation}\0${system}`).digest('hex').slice(0, 12);
  const file = saveArtifact(context, 'prompts', operation, 'json', JSON.stringify({ schemaVersion: 1, promptVersion, operation, at: new Date().toISOString(), provider: settings.provider || 'openai', model: settings.model || null, system, user }, null, 2));
  // Prompt 正文只保存在工作区资产中，不通过进度事件发送到面向用户的聊天界面。
  if (file) emitEvent({ type: 'prompt_saved', operation, path: file });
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

const { extractJSON, stripFences } = require('../../infrastructure/jsonutil');

// 供應商預設(均為 OpenAI 兼容格式,除 anthropic)
const PRESETS = {
  openai:    { baseUrl: 'https://api.openai.com/v1',            model: 'gpt-4o' },
  deepseek:  { baseUrl: 'https://api.deepseek.com/v1',          model: 'deepseek-chat' },
  glm:       { baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4-flash' },
  kimi:      { baseUrl: 'https://api.moonshot.cn/v1',           model: 'moonshot-v1-8k' },
  mimo:      { baseUrl: 'https://api.xiaomimimo.com/v1',        model: 'mimo-v2.5' },
  anthropic: { baseUrl: '',                                     model: 'claude-sonnet-4-20250514' },
};

function stageModelKey(operation) {
  const value = String(operation || '').toLowerCase();
  if (/视觉评审|视觉复验|visual review|visual verification/.test(value)) return 'designVision';
  if (/测试|test|e2e|contract/.test(value)) return 'test';
  if (/review|审查|審查/.test(value)) return 'review';
  if (/代码|代碼|coding|工程化|前端|后端|後端|css|javascript|html/.test(value)) return 'code';
  if (/ui|设计|設計|openpencil/.test(value)) return 'design';
  return 'analysis';
}

function settingsForOperation(settings, operation) {
  const selected = { ...settings };
  const stageModels = settings && settings.stageModels;
  const stage = stageModelKey(operation);
  const provider = String(settings?.provider || '').toLowerCase();
  const automaticVisionModel = stage !== 'designVision' ? ''
    : provider === 'deepseek' ? 'deepseek-v4-flash-vision-exp'
      : provider === 'mimo' ? 'mimo-v2.5'
        : '';
  const model = stageModels && stageModels[stage]
    || automaticVisionModel
    || stage === 'designVision' && stageModels && stageModels.design
    || '';
  if (typeof model === 'string' && model.trim()) selected.model = model.trim();
  return selected;
}

function normalizeImage(image) {
  const value = typeof image === 'string' ? image : image && (image.dataUrl || image.url);
  const match = String(value || '').match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,([a-zA-Z0-9+/=\s]+)$/);
  if (!match) throw new Error('视觉评审图片必须是 base64 data URL');
  return { dataUrl: `data:${match[1]};base64,${match[2].replace(/\s/g, '')}`, mediaType: match[1], data: match[2].replace(/\s/g, '') };
}

function openAIUserContent(user, images) {
  if (!images.length) return user;
  return [{ type: 'text', text: user }, ...images.map((item) => ({ type: 'image_url', image_url: { url: item.dataUrl, detail: 'high' } }))];
}

function anthropicUserContent(user, images) {
  if (!images.length) return user;
  return [{ type: 'text', text: user }, ...images.map((item) => ({ type: 'image', source: { type: 'base64', media_type: item.mediaType, data: item.data } }))];
}

// 通用 LLM 調用(openai 兼容系 / anthropic),零 SDK 依賴
async function callLLM({ system, user }, settings, context = {}) {
  const operation = context.operation || 'LLM';
  const s = settingsForOperation(settings || readSettings(), operation);
  const provider = (s.provider || 'openai').toLowerCase();
  const preset = PRESETS[provider] || PRESETS.openai;
  const model = s.model || preset.model;
  const capabilities = resolveCapabilities(provider, model);
  const images = (Array.isArray(context.images) ? context.images : []).map(normalizeImage);
  if (images.length && !capabilities.supportsVision) {
    const error = new Error(`当前模型 ${model} 不支持图片输入，请为 UI 设计阶段选择支持视觉的模型`);
    error.code = 'LLM_VISION_UNSUPPORTED';
    throw error;
  }
  const started = Date.now();
  const notify = context.silent === true ? () => {} : emitEvent;
  notify({ type: 'llm_request_start', operation, provider, model });
  if (!s.apiKey) {
    const error = new Error('未設定 API key — 請在菜單 Setting(Cmd+,)填入');
    notify({ type: 'llm_error', operation, durationMs: 0, message: error.message });
    throw error;
  }

  const ctrl = new AbortController();
  const abortFromJob = () => ctrl.abort(context.signal.reason);
  if (context.signal) {
    if (context.signal.aborted) abortFromJob();
    else context.signal.addEventListener('abort', abortFromJob, { once: true });
  }
  const timeoutMs = Math.max(10000, Number(context.timeoutMs) || 120000);
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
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
        max_tokens: Math.max(1000, Number(context.maxTokens) || Number(s.maxTokens) || capabilities.recommendedOutput),
        system,
        messages: [{ role: 'user', content: anthropicUserContent(user, images) }],
      }),
    });
      if (!r.ok) {
        const body = await r.text();
        const error = new Error(`LLM 錯誤 ${r.status}: ${body.slice(0, 200)}`);
        error.code = `LLM_HTTP_${r.status}`;
        error.status = r.status;
        throw error;
      }
      const data = await r.json();
      if (data.usage) addUsage(data.usage.input_tokens, data.usage.output_tokens);
      const output = assertCompleteOutput(data.content.map((c) => c.text || '').join(''), data.stop_reason || '');
      const outputPath = context.silent ? null : saveArtifact(context, 'llm-outputs', operation, 'txt', output);
      notify({ type: 'llm_response', operation, status: r.status, durationMs: Date.now() - started, chars: output.length });
      insights.recordLLM(context.dir, { operation, provider, model, durationMs: Date.now() - started, promptTokens: data.usage && data.usage.input_tokens || 0, completionTokens: data.usage && data.usage.output_tokens || 0, ok: true });
      notify({ type: 'llm_output', operation, text: output.slice(0, 4000), truncated: output.length > 4000, path: outputPath });
      return output;
    }

    // openai 兼容(openai / deepseek / glm / kimi / mimo / 自訂 baseUrl)
    const base = s.baseUrl || preset.baseUrl;
    const wantsJSON = context.responseFormat === 'json' || /规格|JSON|UI 规划/.test(operation);
    const needsCompleteOutput = wantsJSON || context.codeGeneration === true || /^UI /.test(operation);
    const requestedTokenBudget = Math.max(1000, Number(context.maxTokens) || Number(s.maxTokens) || (needsCompleteOutput ? Math.min(capabilities.maxOutput, 16384) : Math.min(8192, capabilities.recommendedOutput)));
    const tokenBudget = Math.min(capabilities.maxOutput, requestedTokenBudget);
    const requestBody = {
      model,
      temperature: Math.max(0, Math.min(provider === 'mimo' ? 1.5 : 2, Number.isFinite(Number(s.temperature)) ? Number(s.temperature) : 0.3)),
      messages: [{ role: 'system', content: system }, { role: 'user', content: openAIUserContent(user, images) }],
    };
    // MiMo 的 OpenAI Chat API 使用 max_completion_tokens；其他兼容供应商沿用 max_tokens。
    if (provider === 'mimo') requestBody.max_completion_tokens = tokenBudget;
    else requestBody.max_tokens = tokenBudget;
    if (wantsJSON) requestBody.response_format = { type: 'json_object' };
    // 部分推理模型默认开启 thinking，推理 token 会挤占 JSON 输出预算。
    // 结构化生成更需要完整、可解析的响应，因此显式关闭思考模式。
    if (capabilities.supportsThinkingToggle && needsCompleteOutput) requestBody.thinking = { type: 'disabled' };
    const r = await fetch(base + '/chat/completions', {
      method: 'POST',
      signal: ctrl.signal,
      headers: provider === 'mimo'
        ? { 'api-key': s.apiKey, 'content-type': 'application/json' }
        : { authorization: `Bearer ${s.apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify(requestBody),
    });
    if (!r.ok) {
      const body = await r.text();
      const error = new Error(`LLM 錯誤 ${r.status}: ${body.slice(0, 200)}`);
      error.code = `LLM_HTTP_${r.status}`;
      error.status = r.status;
      throw error;
    }
    const data = await r.json();
    if (data.usage) addUsage(data.usage.prompt_tokens, data.usage.completion_tokens);
    const choice = data.choices && data.choices[0];
    if (!choice || !choice.message) throw new Error('模型响应缺少 choices[0].message');
    const reasoningChars = String(choice.message.reasoning_content || '').length;
    const output = assertCompleteOutput(choice.message.content || '', choice.finish_reason || '', reasoningChars);
    const outputPath = context.silent ? null : saveArtifact(context, 'llm-outputs', operation, 'txt', output);
    notify({
      type: 'llm_response', operation, status: r.status, durationMs: Date.now() - started,
      chars: output.length, finishReason: choice.finish_reason || '',
      promptTokens: data.usage && data.usage.prompt_tokens,
      completionTokens: data.usage && data.usage.completion_tokens,
    });
    notify({ type: 'llm_output', operation, text: output.slice(0, 4000), truncated: output.length > 4000, path: outputPath });
    insights.recordLLM(context.dir, { operation, provider, model, durationMs: Date.now() - started, promptTokens: data.usage && data.usage.prompt_tokens || 0, completionTokens: data.usage && data.usage.completion_tokens || 0, ok: true });
    return output;
  } catch (e) {
    if (e.name === 'AbortError' && context.signal && context.signal.aborted) throw context.signal.reason || e;
    if (e.name === 'AbortError') {
      const timeout = new Error(`生成逾時(${Math.round(timeoutMs / 1000)}s)— 将缩小当前任务后重试`);
      timeout.code = 'LLM_TIMEOUT';
      e = timeout;
    }
    notify({ type: 'llm_error', operation, durationMs: Date.now() - started, message: e.message || String(e) });
    insights.recordLLM(context.dir, { operation, provider, model, durationMs: Date.now() - started, promptTokens: 0, completionTokens: 0, ok: false, error: e.message || String(e) });
    throw e;
  } finally {
    clearTimeout(timer);
    if (context.signal) context.signal.removeEventListener('abort', abortFromJob);
  }
}

async function callLLMWithRecovery(prompt, settings, context = {}) {
  const maxAttempts = Math.max(1, Number(context.maxAttempts) || 2);
  let current = { system: prompt.system, user: prompt.user };
  let lastError;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await callLLM(current, settings, { ...context, operation: attempt === 1 ? context.operation : `${context.operation || 'LLM'} · 恢复 ${attempt}/${maxAttempts}` });
    } catch (error) {
      lastError = error;
      const status = Number(error.status || String(error.code || '').match(/^LLM_HTTP_(\d+)$/)?.[1]);
      const transientNetwork = error.name === 'TypeError' && /fetch failed|network|socket|connect/i.test(error.message || '');
      const recoverable = ['LLM_OUTPUT_TRUNCATED', 'LLM_TIMEOUT', 'LLM_EMPTY_OUTPUT'].includes(error.code)
        || transientNetwork || status === 408 || status === 409 || status === 429 || status >= 500;
      if (!recoverable || attempt >= maxAttempts || context.signal?.aborted) throw error;
      const maxChars = error.code === 'LLM_TIMEOUT' ? 18000 : 30000;
      current = {
        system: `${prompt.system}\n\n${recoveryDirective(error.code, context.responseFormat)}`,
        user: compactText(prompt.user, maxChars),
      };
      const delayMs = Math.max(0, Number(context.retryDelayMs ?? 400)) * (2 ** (attempt - 1));
      emitEvent({ type: 'llm_recovery', operation: context.operation || 'LLM', code: error.code || 'LLM_NETWORK_ERROR', attempt: attempt + 1, maxAttempts, inputChars: current.user.length, delayMs });
      if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastError;
}

const SPEC_SYSTEM = `你是全棧架構師。把需求轉為嚴格結構的 spec.json(只輸出 JSON,不要任何說明):
- features: 功能列表,每項 {id:"F-01", name, description, priority:"P0|P1", dependsOn:[], acceptanceCriteria:["可自动验证的 Given/When/Then 标准"]}
- dataModels: 數據模型,每表 {table, featureIds:["F-01"], fields:[{name, type, constraints:[], fk:"表.欄位 或空", enumValues:"逗號分隔或空"}]};type 從 uuid/string/text/int/float/boolean/datetime/date/enum/jsonb 選
- apiContracts: 每端點 {path, method, auth, request, response:{status:200,body:{}}, featureIds:["F-01"]};必須 RESTful:資源複數命名、POST 创建使用 201、DELETE 成功使用 204，并声明 401/403/404 错误响应、巢狀資源用 :projectId/:taskId、列表接口帶分頁 query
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

async function clarifyRequirement(requirement, settings, context) {
  emitProgress('检查需求完整性与歧义');
  const system = `你是资深产品分析师。审查结构化需求，输出 JSON：{"clarifications":[{"topic":"字段","question":"需要用户回答的具体问题","options":["可直接采用的具体答案 A","可直接采用的具体答案 B"],"severity":"blocker|warning|info"}]}。
只提出会影响功能、权限、数据、验收或非功能设计的问题；不得重复已有已回答问题；最多 8 条。每个问题给出 2–4 个互斥、明确、可直接写入需求的答案选项，不要把“其他”放进 options；只输出 JSON。`;
  const user = JSON.stringify(requirement, null, 2);
  savePrompt(context, 'requirement-clarification', system, user);
  const text = await callLLMWithRecovery({ system, user }, settings, { ...context, operation: '需求澄清', responseFormat: 'json', maxTokens: 2500, maxAttempts: 2, timeoutMs: 60000 });
  const result = extractJSON(text);
  return Array.isArray(result.clarifications) ? result.clarifications : [];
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
- 測試文件 api.test.js:before 先用 net.createServer listen(0) 取得空闲端口并关闭，再用 child_process spawn 啟動真实入口(env PORT=该动态端口,cwd 為專案根),等待輸出 'listening on';after 必须 kill 并等待退出
- before 用 fs.mkdtempSync 在系统临时目录创建隔离数据目录，并向服务传 DATABASE_PATH=<临时目录>/test.db；after 删除临时目录，禁止读写项目的 data.db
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
async function generateTests(input, settings, context) {
  emitProgress('生成測試');
  const spec = input && input.spec ? input.spec : input;
  const files = input && Array.isArray(input.files) ? input.files : [];
  const isPy = spec && spec.techStack && spec.techStack.selected === 'python';
  const system = isPy ? FASTAPI_TEST_SYSTEM : TEST_SYSTEM;
  const code = files.map((file) => `--- ${file.path} ---\n${file.content}`).join('\n\n').slice(0, 36000);
  const prompt = { system: `${system}\n必须以提供的真实实现、路由、认证与数据库代码为准，不得臆造端点或启动方式。不要解释思路，直接返回简洁完整 JSON。`, user: `spec.json:\n${JSON.stringify(spec, null, 2)}\n\n当前项目真实代码:\n${code || '（未读取到代码，请基于 spec 生成并确保启动方式可验证）'}` };
  const testContext = { ...context, operation: 'AI Test · 结构化测试生成', responseFormat: 'json', maxTokens: 12000, maxAttempts: 2, timeoutMs: 90000 };
  savePrompt(context, 'test-generate', prompt.system, prompt.user);
  const text = await callLLMWithRecovery(prompt, settings, testContext);
  return extractJSON(text);
}

const REVIEW_SYSTEM = `你是 TaskFlow 资深代码审查 Agent。只报告可由所给代码直接证明、可以定位并修复的问题，禁止猜测未提供的文件、运行状态或业务意图。
审查规则：认证/授权、数据与密码安全、注入/XSS、错误处理、契约一致性、明显逻辑缺陷。样式偏好、泛化建议、重复根因和没有代码证据的问题不得输出。同一文件同一根因只输出一次。
只输出 JSON：{"findings":[{"ruleId":"稳定的英文规则ID","severity":"high|mid|low","category":"auth|security|logic|contract|quality","file":"提供过的相对路径","line":"数字行号","desc":"问题及影响（中文）","evidence":"代码中的原文片段","rationale":"为何违反规则","remediation":"最小修复建议","confidence":0.0}]}
confidence 低于 0.7 不得输出；high 必须有可在原文件逐字找到的 evidence。最多 8 条，按严重度和置信度排序，不输出 Markdown。`;
async function reviewCode({ files, spec }, settings, context) {
  emitProgress('審查代碼');
  const body = files.map((f) => `--- ${f.path} ---\n${f.content}`).join('\n\n').slice(0, 40000);
  const text = await callLLMWithRecovery({
    system: REVIEW_SYSTEM,
    user: `spec:\n${JSON.stringify(spec, null, 2).slice(0, 8000)}\n\n代碼:\n${body}`,
  }, settings, { ...context, operation: `AI Review · ${spec?.reviewDomain || '代码'}`, responseFormat: 'json', maxTokens: 6000, maxAttempts: 2, timeoutMs: 90000 });
  const r = extractJSON(text);
  return Array.isArray(r.findings) ? r.findings : [];
}

module.exports = { callLLM, callLLMWithRecovery, extractJSON, generateSpec, clarifyRequirement, generateUI, generateTests, reviewCode, PRESETS, setProgressHandler, emitProgress, emitEvent, saveArtifact, savePrompt, getUsage, resetUsage, tweakNoteText, assertCompleteOutput, stageModelKey, settingsForOperation, normalizeImage, openAIUserContent, anthropicUserContent };
