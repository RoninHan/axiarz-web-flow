// 使用桌面应用当前保存的 LLM 配置做一次真实规格生成。
// 产物写入临时目录，不修改用户项目，也不输出 API key。
const { app } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');

// 直接执行脚本时 Electron 默认名为 Electron；显式对齐桌面应用的 userData。
app.setName('taskflow');
app.commandLine.appendSwitch('no-sandbox');
app.commandLine.appendSwitch('disable-gpu');
app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});

const REQUIREMENT = '一个内部工单系统：员工登录和提交工单，主管分派与处理，支持状态追踪、列表分页、统计仪表板，以及员工、主管、管理员角色权限。';

app.whenReady().then(async () => {
  const { readSettings } = require('./infrastructure/settings');
  const { generateSpec, setProgressHandler } = require('./modules/ai/llm');
  const settings = readSettings();
  if (!settings.apiKey) {
    console.error('FAIL 当前桌面应用未保存可读取的 API key（userData=' + app.getPath('userData') + '）');
    app.exit(2);
    return;
  }

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-real-spec-'));
  setProgressHandler((event) => {
    if (['prompt_saved', 'llm_request_start', 'llm_response', 'llm_parse_error', 'llm_error'].includes(event.type)) {
      const safe = { ...event };
      delete safe.preview;
      console.log('EVENT ' + JSON.stringify(safe));
    }
  });

  try {
    const spec = await generateSpec(REQUIREMENT, settings, { dir, stageId: 2 });
    console.log(`PASS provider=${settings.provider || 'openai'} model=${settings.model || 'default'} features=${(spec.features || []).length} models=${(spec.dataModels || []).length} apis=${(spec.apiContracts || []).length}`);
    console.log('INFO artifacts=' + path.join(dir, '.taskflow'));
    app.exit(0);
  } catch (error) {
    console.error('FAIL ' + (error && error.message ? error.message : String(error)));
    console.error('INFO artifacts=' + path.join(dir, '.taskflow'));
    app.exit(1);
  }
});
