// Phase 2 self-check:pi codegen 端到端(寫全棧 + npm install + 啟動,驗證契約)
const { app } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const project = require('./modules/workspace/project');
const settings = require('./infrastructure/settings');
const engine = require('./modules/codegen/engine');

app.whenReady().then(async () => {
  const orig = settings.readSettings();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-codegen-'));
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
    settings.writeSettings({ ...orig, engine: 'pi', provider: 'deepseek', model: 'deepseek-v4-flash', apiKey: process.env.DEEPSEEK_API_KEY });
    const stats = {};
    engine.setEventHandler((ev) => { stats[ev.type] = (stats[ev.type] || 0) + 1; });

    console.log('engine=', engine.engineName(), 'dir=', dir);
    const t0 = Date.now();
    const r = await engine.generateCode(dir);
    console.log('ms=', Date.now() - t0, 'rounds=', r.rounds);
    console.log('contract=', r.contract);
    console.log('files=', r.written.join(', '));
    console.log('events=', stats);
    console.log(r.contract.length === 0 ? 'SPIKE_CODEGEN_OK' : 'SPIKE_CODEGEN_FAIL');
    app.exit(r.contract.length === 0 ? 0 : 1);
  } catch (e) {
    console.error('[FAIL]', e);
    app.exit(1);
  } finally {
    settings.writeSettings(orig);
  }
});
