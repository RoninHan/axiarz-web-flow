const { app } = require('electron');
const fs = require('fs');
const path = require('path');
const { resolveIn } = require('../../infrastructure/pathutil');
const { initialProjectState } = require('../../infrastructure/stateutil');

const STATE_DIR = '.taskflow';
const treeCache = new Map();
const TREE_TTL_MS = 3000;
const TREE_MAX_FILES = 20000;
function invalidateTree(dir) { treeCache.delete(path.resolve(dir)); }

function recentFile() { return path.join(app.getPath('userData'), 'recent.json'); }

function listProjects() {
  try {
    const raw = JSON.parse(fs.readFileSync(recentFile(), 'utf8'));
    if (!Array.isArray(raw)) return [];
    return raw.map((entry) => typeof entry === 'string' ? { dir: entry, lastOpenedAt: null } : entry)
      .filter((entry) => entry && typeof entry.dir === 'string')
      .map((entry) => ({
        dir: entry.dir,
        name: path.basename(entry.dir),
        lastOpenedAt: entry.lastOpenedAt || null,
        available: fs.existsSync(entry.dir),
        pinned: entry.pinned === true,
      })).sort((a, b) => Number(b.pinned) - Number(a.pinned) || String(b.lastOpenedAt || '').localeCompare(String(a.lastOpenedAt || '')));
  } catch { return []; }
}
function addRecent(dir) {
  const existing = listProjects();
  const current = existing.find((entry) => entry.dir === dir);
  const list = [
    { dir, lastOpenedAt: new Date().toISOString(), pinned: current?.pinned === true },
    ...existing.filter((entry) => entry.dir !== dir).map(({ dir: recentDir, lastOpenedAt, pinned }) => ({ dir: recentDir, lastOpenedAt, pinned })),
  ].slice(0, 12);
  fs.writeFileSync(recentFile(), JSON.stringify(list, null, 2));
}
function updateRecent(dir, action) {
  let list = listProjects();
  if (action === 'remove') list = list.filter((entry) => entry.dir !== dir);
  else if (action === 'pin' || action === 'unpin') list = list.map((entry) => entry.dir === dir ? { ...entry, pinned: action === 'pin' } : entry);
  fs.writeFileSync(recentFile(), JSON.stringify(list.map(({ dir: recentDir, lastOpenedAt, pinned }) => ({ dir: recentDir, lastOpenedAt, pinned })), null, 2));
  return list;
}

// 階段 0:開啟/建立專案資料夾,初始化 .taskflow 與 docs/
function openProject(dir) {
  fs.mkdirSync(path.join(dir, STATE_DIR), { recursive: true });
  const stateFile = path.join(dir, STATE_DIR, 'state.json');
  let state = null;
  try { state = JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch {}
  // renderer 新版狀態使用 activeStage/statuses，不能再以舊欄位 stage 判斷後覆蓋續跑資料。
  state = initialProjectState(state);
  fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));
  fs.mkdirSync(path.join(dir, 'docs'), { recursive: true });
  const p0 = path.join(dir, 'docs', '00-project.md');
  if (!fs.existsSync(p0)) {
    fs.writeFileSync(p0, `# 工作區資訊\n\n- 路徑:${dir}\n- 建立:${new Date().toISOString()}\n- 工具:TaskFlow\n`);
  }
  addRecent(dir);
  return { dir, name: path.basename(dir), state };
}

function readSpec(dir) {
  try { return JSON.parse(fs.readFileSync(path.join(dir, STATE_DIR, 'spec.json'), 'utf8')); } catch { return null; }
}
function writeSpec(dir, spec) {
  fs.mkdirSync(path.join(dir, STATE_DIR), { recursive: true });
  const current = readSpec(dir);
  if (current && JSON.stringify(current) !== JSON.stringify(spec)) appendHistory(dir, 'spec-history', current);
  fs.writeFileSync(path.join(dir, STATE_DIR, 'spec.json'), JSON.stringify(spec, null, 2));
  return spec;
}
function appendHistory(dir, name, snapshot) {
  const file = path.join(dir, STATE_DIR, `${name}.json`);
  let history = [];
  try { history = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
  if (!Array.isArray(history)) history = [];
  history.unshift({ savedAt: new Date().toISOString(), snapshot });
  fs.writeFileSync(file, JSON.stringify(history.slice(0, 20), null, 2));
}
function readRequirement(dir) {
  try { return JSON.parse(fs.readFileSync(path.join(dir, STATE_DIR, 'requirement.json'), 'utf8')); } catch { return null; }
}
function writeRequirement(dir, requirement) {
  fs.mkdirSync(path.join(dir, STATE_DIR), { recursive: true });
  const current = readRequirement(dir);
  if (current && JSON.stringify(current) !== JSON.stringify(requirement)) appendHistory(dir, 'requirement-history', current);
  fs.writeFileSync(path.join(dir, STATE_DIR, 'requirement.json'), JSON.stringify(requirement, null, 2));
  return requirement;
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
  invalidateTree(dir);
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
  invalidateTree(dir);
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
  invalidateTree(dir);
}

// 遞迴列出專案檔案(排除 node_modules/.taskflow/.git;含 docs,供文件樹 UI 用)
// 與 contract.js 的 walk() 不同:walk 額外排除 docs,避免契約檢查把文檔表名誤判為代碼
function tree(dir) {
  const key = path.resolve(dir); const cached = treeCache.get(key);
  if (cached && Date.now() - cached.at < TREE_TTL_MS) return cached.files.slice();
  const out = [];
  const walk = (d, base) => {
    if (out.length >= TREE_MAX_FILES) return;
    let names; try { names = fs.readdirSync(d); } catch { return; }
    for (const name of names) {
      const fp = path.join(d, name);
      const rel = base ? path.join(base, name) : name;
      if (['node_modules', '.taskflow', '.git'].includes(name)) continue;
      let st; try { st = fs.lstatSync(fp); } catch { continue; }
      if (st.isSymbolicLink()) continue;
      if (st.isDirectory()) walk(fp, rel);
      else out.push(rel);
      if (out.length >= TREE_MAX_FILES) break;
    }
  };
  walk(dir, '');
  const files = out.sort(); treeCache.set(key, { at: Date.now(), files }); return files.slice();
}
function treeInfo(dir) { const startedAt = Date.now(); const existing = treeCache.get(path.resolve(dir)); const wasCached = !!existing && Date.now() - existing.at < TREE_TTL_MS; const files = tree(dir); return { files: files.length, truncated: files.length >= TREE_MAX_FILES, durationMs: Date.now() - startedAt, cached: wasCached }; }
function readFile(dir, rel) {
  return fs.readFileSync(resolveIn(dir, rel), 'utf8');
}

function writeFile(dir, rel, content) {
  if (typeof content !== 'string' || content.length > 5 * 1024 * 1024 || content.includes('\0')) throw Object.assign(new Error('文件内容无效或超过 5 MB'), { code: 'PROJECT_WRITE_INVALID' });
  const normalized = String(rel || '').replace(/\\/g, '/');
  if (!normalized || /^(?:\.taskflow|\.git|node_modules)(?:\/|$)/i.test(normalized) || /(^|\/)\.env(?:\.|$)/i.test(normalized) && !/\.env\.example$/i.test(normalized) || /\.(?:pem|key|p12|pfx)$/i.test(normalized)) {
    throw Object.assign(new Error('该文件受保护，不能在编辑器中写入'), { code: 'PROJECT_WRITE_PROTECTED' });
  }
  const target = resolveIn(dir, normalized);
  if (!fs.existsSync(target) || !fs.statSync(target).isFile()) throw Object.assign(new Error('只能保存工作区中已有的文件'), { code: 'PROJECT_WRITE_NOT_FOUND' });
  const temp = `${target}.taskflow-save-${process.pid}-${Date.now()}`;
  try {
    fs.writeFileSync(temp, content, 'utf8');
    fs.renameSync(temp, target);
  } finally { try { if (fs.existsSync(temp)) fs.unlinkSync(temp); } catch {} }
  invalidateTree(dir);
  return { path: normalized, bytes: Buffer.byteLength(content, 'utf8') };
}

function listPrompts(dir) {
  const root = path.join(dir, STATE_DIR, 'prompts');
  try {
    return fs.readdirSync(root).filter((name) => name.endsWith('.json')).sort().reverse().slice(0, 100).map((name) => {
      try {
        const value = JSON.parse(fs.readFileSync(path.join(root, name), 'utf8'));
        return { id: name, operation: value.operation || name, at: value.at || null, model: value.model || null, provider: value.provider || null, promptVersion: value.promptVersion || null };
      } catch { return { id: name, operation: name, at: null, model: null, provider: null, promptVersion: null }; }
    });
  } catch { return []; }
}
function readPrompt(dir, id) {
  if (!/^[a-zA-Z0-9_.-]+\.json$/.test(String(id || ''))) throw new Error('Prompt 版本标识无效');
  return JSON.parse(fs.readFileSync(resolveIn(path.join(dir, STATE_DIR, 'prompts'), id), 'utf8'));
}

module.exports = { openProject, listProjects, updateRecent, readSpec, writeSpec, readRequirement, writeRequirement, appendHistory, writeDocs, tree, treeInfo, invalidateTree, readFile, writeFile, saveState, readState, writeUI, saveTweaks, readTweaks, saveChangeRequests, readChangeRequests, saveJson, readJson, writeFiles, writeTests, resolveIn, listPrompts, readPrompt };
