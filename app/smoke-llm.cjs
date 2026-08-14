// 真 LLM 鏈路冒煙變體:有 API key 時跑「示例需求 → 規格 → 代碼 → 契約檢查」端到端。
// 用法: cd app && DEEPSEEK_API_KEY=sk-... npm run smoke:llm
// 無 key 時跳過(exit 0);需真實出網調用 LLM(deepseek),會產生少量 token 成本。
const { app } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');

const key = process.env.DEEPSEEK_API_KEY || process.env.TASKFLOW_LLM_KEY || '';
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'tf-llm-ud-')));

// 受限環境下停用 GPU / Chromium sandbox,避免啟動噪音
app.commandLine.appendSwitch('no-sandbox');
app.commandLine.appendSwitch('disable-gpu');
app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});

// 示例需求:單表、無認證 → 預期 S 級(輕量),生成快且可靠
const REQUIREMENT = '一個極簡待辦事項 API:列出 / 新增 / 勾選完成待辦。單一資料表 todos(id、標題 title、是否完成 done、建立時間 createdAt),RESTful,本機 SQLite,純 HTML 前端。';

app.whenReady().then(async () => {
  if (!key) {
    console.log('SKIP  未設定 DEEPSEEK_API_KEY / TASKFLOW_LLM_KEY — 跳過真 LLM 鏈路驗證');
    app.exit(0);
    return;
  }

  const { writeSettings } = require('./services/settings');
  const { generateSpec } = require('./services/llm');
  const { generateCode } = require('./services/generate');
  const { assessComplexity } = require('./services/complexity');
  const project = require('./services/project');

  // prompt 引擎(便宜快,不依賴本機 pi),deepseek-chat 非推理模型
  writeSettings({ provider: 'deepseek', model: 'deepseek-chat', apiKey: key, engine: 'prompt' });

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-llm-proj-'));
  project.openProject(dir);

  try {
    console.log('RUN  生成規格…');
    const spec = await generateSpec(REQUIREMENT);
    const cx = assessComplexity(spec);
    console.log('INFO 規格:tables=' + (spec.dataModels || []).length + ' endpoints=' + (spec.apiContracts || []).length);
    console.log('INFO 複雜度:' + cx.tier + ' score=' + cx.score + ' | ' + (cx.reasons || []).join('、'));
    project.writeSpec(dir, spec);

    console.log('RUN  生成全棧代碼(最多 3 輪契約重試)…');
    const gen = await generateCode(dir);
    console.log('INFO 寫入 ' + gen.written.length + ' 個文件 | 輪數 ' + gen.rounds + ' | 契約缺失 ' + gen.contract.length);

    if (gen.contract.length) {
      console.log('FAIL 契約缺失:' + gen.contract.join('; '));
      app.exit(1);
      return;
    }
    console.log('PASS 契約檢查通過(表/API 路徑/必要文件齊全)');
    console.log('PASS 文件:' + gen.written.join(', '));
    console.log('OK   真 LLM 鏈路(示例→規格→代碼→契約)驗證通過');
    app.exit(0);
  } catch (e) {
    console.error('FAIL ' + (e && e.message ? e.message : e));
    app.exit(1);
  }
});
