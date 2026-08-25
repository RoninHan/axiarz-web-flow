const fs = require('fs');
const path = require('path');

function json(file, fallback = null) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } }
function root(dir) { return path.join(dir, '.taskflow'); }
function text(value) { return JSON.stringify(value, null, 2); }

function versions(dir) {
  const base = root(dir); const out = [];
  for (const type of ['requirement', 'spec']) {
    const current = json(path.join(base, `${type}.json`));
    if (current) out.push({ id: `${type}:current`, type, current: true, at: current.updatedAt || current.createdAt || null, summary: '当前版本' });
    const history = json(path.join(base, `${type}-history.json`), []);
    history.forEach((entry, index) => out.push({ id: `${type}:${index}`, type, current: false, at: entry.savedAt || null, summary: `历史版本 ${index + 1}` }));
  }
  return out;
}
function snapshot(dir, id) {
  const [type, raw] = String(id).split(':');
  if (!['requirement', 'spec'].includes(type)) throw new Error('不支持的产物类型');
  const base = root(dir); let value;
  if (raw === 'current') value = json(path.join(base, `${type}.json`));
  else value = (json(path.join(base, `${type}-history.json`), [])[Number(raw)] || {}).snapshot;
  if (!value) throw new Error('版本不存在');
  const current = json(path.join(base, `${type}.json`));
  const before = text(current).split('\n'); const after = text(value).split('\n');
  let changed = 0; for (let i = 0; i < Math.max(before.length, after.length); i++) if (before[i] !== after[i]) changed++;
  return { id, type, value, content: text(value), diff: { changedLines: changed, currentLines: before.length, selectedLines: after.length } };
}
function rollback(dir, id, project) {
  const selected = snapshot(dir, id);
  if (id.endsWith(':current')) throw new Error('当前版本无需回滚');
  if (selected.type === 'requirement') project.writeRequirement(dir, selected.value); else project.writeSpec(dir, selected.value);
  return { ok: true, type: selected.type, restored: selected.value };
}
function trends(dir) {
  const base = root(dir);
  return {
    contract: json(path.join(base, 'http-contract-history.json'), []).slice(-20),
    e2e: json(path.join(base, 'e2e-history.json'), []).slice(-20),
    review: json(path.join(base, 'review-history.json'), []).slice(-20),
    llm: json(path.join(base, 'llm-metrics.json'), []).slice(-50),
  };
}
function recordLLM(dir, entry) {
  if (!dir) return; const file = path.join(root(dir), 'llm-metrics.json');
  const values = json(file, []); values.push({ at: new Date().toISOString(), ...entry });
  fs.mkdirSync(root(dir), { recursive: true }); fs.writeFileSync(file, JSON.stringify(values.slice(-200), null, 2));
}
module.exports = { versions, snapshot, rollback, trends, recordLLM };
