// Phase 1 self-check:引擎 pi 路徑 wiring(在 Electron 下跑)
// 驗證 engineName() 路由 + pi 子進程寫檔 + 讀回,不跑 npm install(快)
const { app } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const project = require('./modules/workspace/project');
const settings = require('./infrastructure/settings');
const engine = require('./modules/codegen/engine');

app.whenReady().then(async () => {
  const orig = settings.readSettings();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-spike-'));
  try {
    project.openProject(dir);
    const spec = {
      features: [{ id: 'F-01', name: '備忘錄', priority: 'P0' }],
      dataModels: [{ table: 'notes', fields: [{ name: 'id', type: 'int', constraints: ['pk'] }, { name: 'content', type: 'text', constraints: [] }] }],
      apiContracts: [{ method: 'GET', path: '/api/notes', auth: 'none', request: '', response: '200: Note[]' }],
      techStack: { selected: 'fullstack-js' },
      deployment: { target: 'local' },
    };
    project.writeSpec(dir, spec);
    settings.writeSettings({ ...orig, engine: 'pi', provider: 'deepseek', model: 'deepseek-v4-flash' });

    console.log('engine=', engine.engineName(), 'dir=', dir);
    const t0 = Date.now();
    const out = await engine.generateTests(dir, spec);
    const fp = path.join(dir, 'tests', 'api.test.js');
    const ok = fs.existsSync(fp);
    console.log('ms=', Date.now() - t0, 'files=', Object.keys(out.files || {}), 'exists=', ok);
    if (ok) console.log('preview=', fs.readFileSync(fp, 'utf8').slice(0, 200).replace(/\n/g, ' '));
    console.log(ok ? 'SPIKE_ENGINE_OK' : 'SPIKE_ENGINE_FAIL');
    app.exit(ok ? 0 : 1);
  } catch (e) {
    console.error('[FAIL]', e);
    app.exit(1);
  } finally {
    settings.writeSettings(orig);   // 還原用戶設定
  }
});
