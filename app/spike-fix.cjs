// Phase 3 self-check:修復閉環 wiring(pi 針對現有代碼做 fix,帶回饋)
const { app } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const project = require('./modules/workspace/project');
const settings = require('./infrastructure/settings');
const engine = require('./modules/codegen/engine');

const hash = (f) => { try { return crypto.createHash('md5').update(fs.readFileSync(f)).digest('hex').slice(0, 8); } catch { return ''; } };

app.whenReady().then(async () => {
  const orig = settings.readSettings();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-fix-'));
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
    const stats = {};
    engine.setEventHandler((ev) => { stats[ev.type] = (stats[ev.type] || 0) + 1; });

    console.log('[1] codegen…');
    const t0 = Date.now();
    const gen = await engine.generateCode(dir);
    console.log('[2] codegen', Date.now() - t0, 'ms, contract=', gen.contract.length);

    const serverPath = path.join(dir, 'server.js');
    const before = hash(serverPath);
    console.log('[3] fix(review)…');
    const t1 = Date.now();
    const fx = await engine.fix(dir, 'review', [{ severity: 'high', file: 'server.js', line: '1', desc: '錯誤響應未統一 JSON 格式,應集中處理並返回 {error} 結構' }]);
    const after = hash(serverPath);
    console.log('[4] fix', Date.now() - t1, 'ms, written=', fx.written.length, 'server.js changed=', before !== after);
    console.log('[5] events=', stats);
    console.log('[6] SPIKE_FIX_OK');
    app.exit(0);
  } catch (e) {
    console.error('[FAIL]', e);
    app.exit(1);
  } finally {
    settings.writeSettings(orig);
  }
});
