const { app } = require('electron');
const fs = require('fs');
const path = require('path');
const { resolveIn } = require('./pathutil');
const { initialProjectState } = require('./stateutil');

const STATE_DIR = '.taskflow';

function recentFile() { return path.join(app.getPath('userData'), 'recent.json'); }

function listProjects() {
  try { return JSON.parse(fs.readFileSync(recentFile(), 'utf8')); } catch { return []; }
}
function addRecent(dir) {
  const list = [dir, ...listProjects().filter((p) => p !== dir)].slice(0, 8);
  fs.writeFileSync(recentFile(), JSON.stringify(list));
}

// 階段 0:開啟/建立專案資料夾,初始化 .taskflow 與 docs/
function openProject(dir) {
  fs.mkdirSync(path.join(dir, STATE_DIR), { recursive: true });
  addRecent(dir);
  const stateFile = path.join(dir, STATE_DIR, 'state.json');
  let state = null;
  try { state = JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch {}
  // renderer 新版狀態使用 activeStage/statuses，不能再以舊欄位 stage 判斷後覆蓋續跑資料。
  state = initialProjectState(state);
  fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));
  fs.mkdirSync(path.join(dir, 'docs'), { recursive: true });
  const p0 = path.join(dir, 'docs', '00-project.md');
  if (!fs.existsSync(p0)) {
    fs.writeFileSync(p0, `# 專案資訊\n\n- 資料夾:${dir}\n- 建立:${new Date().toISOString()}\n- 工具:TaskFlow\n`);
  }
  return { dir, name: path.basename(dir), state };
}

function readSpec(dir) {
  try { return JSON.parse(fs.readFileSync(path.join(dir, STATE_DIR, 'spec.json'), 'utf8')); } catch { return null; }
}
function writeSpec(dir, spec) {
  fs.mkdirSync(path.join(dir, STATE_DIR), { recursive: true });
  fs.writeFileSync(path.join(dir, STATE_DIR, 'spec.json'), JSON.stringify(spec, null, 2));
  return spec;
}
// 流水線狀態續跑(renderer 定期寫入)
function saveState(dir, state) {
  fs.mkdirSync(path.join(dir, STATE_DIR), { recursive: true });
  fs.writeFileSync(path.join(dir, STATE_DIR, 'state.json'), JSON.stringify(state, null, 2));
}
function readState(dir) {
  try { return JSON.parse(fs.readFileSync(path.join(dir, STATE_DIR, 'state.json'), 'utf8')); } catch { return null; }
}
// 通用 JSON 讀寫(.taskflow 下)
function saveJson(dir, name, data) {
  fs.mkdirSync(path.join(dir, STATE_DIR), { recursive: true });
  fs.writeFileSync(path.join(dir, STATE_DIR, name + '.json'), JSON.stringify(data, null, 2));
}
function readJson(dir, name) {
  try { return JSON.parse(fs.readFileSync(path.join(dir, STATE_DIR, name + '.json'), 'utf8')); } catch { return null; }
}
// 寫入專案子目錄(如 ui-preview / tests)
function writeFiles(dir, files, subdir) {
  const root = path.join(dir, STATE_DIR, subdir);
  for (const [p, c] of Object.entries(files)) {
    if (typeof c !== 'string') continue;
    let fp;
    try { fp = resolveIn(root, p); } catch { continue; }   // 越界路徑跳過
    fs.mkdirSync(path.dirname(fp), { recursive: true });
    fs.writeFileSync(fp, c);
  }
}
// UI 預覽文件寫入 .taskflow/ui-preview/
function writeUI(dir, files) { writeFiles(dir, files, 'ui-preview'); }
// UI 微調清單(確認後作為階段 4 生成參考)
function saveTweaks(dir, tweaks) {
  fs.mkdirSync(path.join(dir, STATE_DIR), { recursive: true });
  fs.writeFileSync(path.join(dir, STATE_DIR, 'ui-tweaks.json'), JSON.stringify(tweaks, null, 2));
}
// 測試文件寫入專案根 tests/(非 .taskflow;兼容鍵名帶不帶 tests/ 前綴)
function writeTests(dir, files) {
  const root = path.join(dir, 'tests');
  for (const [p, c] of Object.entries(files)) {
    if (typeof c !== 'string') continue;
    const rel = String(p).replace(/^tests[\\/]/, '');
    let fp;
    try { fp = resolveIn(root, rel); } catch { continue; }
    fs.mkdirSync(path.dirname(fp), { recursive: true });
    fs.writeFileSync(fp, c);
  }
}
function readTweaks(dir) {
  try { return JSON.parse(fs.readFileSync(path.join(dir, STATE_DIR, 'ui-tweaks.json'), 'utf8')); } catch { return []; }
}
// 聊天修改指令(下次代碼生成時套用)
function saveChangeRequests(dir, list) {
  fs.mkdirSync(path.join(dir, STATE_DIR), { recursive: true });
  fs.writeFileSync(path.join(dir, STATE_DIR, 'change-requests.json'), JSON.stringify(list, null, 2));
}
function readChangeRequests(dir) {
  try { return JSON.parse(fs.readFileSync(path.join(dir, STATE_DIR, 'change-requests.json'), 'utf8')); } catch { return []; }
}
function writeDocs(dir, name, md) {
  fs.mkdirSync(path.join(dir, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'docs', name), md);
}

// 遞迴列出專案檔案(排除 node_modules/.taskflow/.git;含 docs,供文件樹 UI 用)
// 與 contract.js 的 walk() 不同:walk 額外排除 docs,避免契約檢查把文檔表名誤判為代碼
function tree(dir) {
  const out = [];
  const walk = (d, base) => {
    for (const name of fs.readdirSync(d)) {
      const fp = path.join(d, name);
      const rel = base ? path.join(base, name) : name;
      if (['node_modules', '.taskflow', '.git'].includes(name)) continue;
      const st = fs.statSync(fp);
      if (st.isDirectory()) walk(fp, rel);
      else out.push(rel);
    }
  };
  walk(dir, '');
  return out.sort();
}
function readFile(dir, rel) {
  return fs.readFileSync(resolveIn(dir, rel), 'utf8');
}

module.exports = { openProject, listProjects, readSpec, writeSpec, writeDocs, tree, readFile, saveState, readState, writeUI, saveTweaks, readTweaks, saveChangeRequests, readChangeRequests, saveJson, readJson, writeFiles, writeTests, resolveIn };
