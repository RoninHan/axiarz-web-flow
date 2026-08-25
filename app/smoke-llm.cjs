// 真 LLM 鏈路冒煙變體:有 API key 時跑「示例需求 → 規格 → 代碼 → 契約檢查」端到端。
// 用法: cd app && DEEPSEEK_API_KEY=sk-... npm run smoke:llm
// 無 key 時跳過(exit 0);需真實出網調用 LLM(deepseek),會產生少量 token 成本。
const { app } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');

app.setName('taskflow');
const envKey = process.env.DEEPSEEK_API_KEY || process.env.TASKFLOW_LLM_KEY || '';
const savedUserData = path.join(app.getPath('appData'), 'taskflow');
const isolatedUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-llm-ud-'));
app.setPath('userData', savedUserData);

// 受限環境下停用 GPU / Chromium sandbox,避免啟動噪音
app.commandLine.appendSwitch('no-sandbox');
app.commandLine.appendSwitch('disable-gpu');
app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});

// 示例需求:單表、無認證 → 預期 S 級(輕量),生成快且可靠
const REQUIREMENT = '一個極簡待辦事項 API:列出 / 新增 / 勾選完成待辦。單一資料表 todos(id、標題 title、是否完成 done、建立時間 createdAt),RESTful,本機 SQLite,純 HTML 前端。';

app.whenReady().then(async () => {
  const { readSettings } = require('./infrastructure/settings');
  const stored = readSettings() || {};
  const key = envKey || stored.apiKey || '';
  // 密钥只在原应用身份下解密；后续项目/最近列表写入切换到隔离目录。
  app.setPath('userData', isolatedUserData);
  if (!key) {
    console.log('SKIP  应用设置与环境变量均无可用 API Key — 跳过真 LLM 链路验证');
    app.exit(0);
    return;
  }

  const { generateSpec } = require('./modules/ai/llm');
  const { generateCode } = require('./modules/codegen/generate');
  const { assessComplexity } = require('./modules/planning/complexity');
  const project = require('./modules/workspace/project');

  // prompt 引擎(便宜快,不依賴本機 pi);优先复用应用当前 provider/model。
  const runSettings = {
    provider: envKey ? 'deepseek' : (stored.provider || 'deepseek'),
    model: envKey ? 'deepseek-chat' : (stored.model || 'deepseek-chat'),
    baseUrl: stored.baseUrl,
    apiKey: key,
    engine: 'prompt',
  };
  console.log(`INFO 模型:${runSettings.provider}/${runSettings.model}`);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-llm-proj-'));
  project.openProject(dir);

  try {
    console.log('RUN  生成規格…');
    const spec = await generateSpec(REQUIREMENT, runSettings, { dir });
    const cx = assessComplexity(spec);
    console.log('INFO 規格:tables=' + (spec.dataModels || []).length + ' endpoints=' + (spec.apiContracts || []).length);
    console.log('INFO 複雜度:' + cx.tier + ' score=' + cx.score + ' | ' + (cx.reasons || []).join('、'));
    project.writeSpec(dir, spec);

    console.log('RUN  生成全棧代碼(最多 3 輪契約重試)…');
    const gen = await generateCode(dir, runSettings, undefined, { dir });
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
