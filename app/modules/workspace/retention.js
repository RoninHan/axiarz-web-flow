const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const CATEGORIES = Object.freeze({
  llm: { label: 'LLM 原始输出', root: 'llm-outputs' },
  tests: { label: '测试运行证据', root: 'test-runs' },
  bundles: { label: '历史交付包', root: 'delivery-bundles' },
  checkpoints: { label: 'AI Coding 检查点', root: 'code-agent-checkpoints' },
});
function normalizePolicy(value = {}) { const days = Math.max(1, Math.min(365, Number(value.days) || 30)); const categories = [...new Set(Array.isArray(value.categories) ? value.categories : ['llm', 'tests'])].filter((item) => CATEGORIES[item]); return { days, categories }; }
function folderSize(target) { let bytes = 0; const walk = (current) => { const stat = fs.lstatSync(current); if (stat.isSymbolicLink()) return; if (stat.isDirectory()) for (const name of fs.readdirSync(current)) walk(path.join(current, name)); else bytes += stat.size; }; try { walk(target); } catch {} return bytes; }
function candidates(dir, policyValue) {
  const policy = normalizePolicy(policyValue); const cutoff = Date.now() - policy.days * 86400000; const items = [];
  for (const category of policy.categories) {
    const base = path.join(dir, '.taskflow', CATEGORIES[category].root); if (!fs.existsSync(base)) continue;
    for (const name of fs.readdirSync(base)) {
      if (name.startsWith('.') || name.includes('..')) continue;
      const target = path.join(base, name); let stat; try { stat = fs.lstatSync(target); } catch { continue; }
      if (stat.isSymbolicLink() || stat.mtimeMs >= cutoff) continue;
      items.push({ category, label: CATEGORIES[category].label, path: path.relative(path.join(dir, '.taskflow'), target).replace(/\\/g, '/'), bytes: folderSize(target), mtimeMs: stat.mtimeMs });
    }
  }
  return { policy, items: items.sort((a, b) => a.path.localeCompare(b.path)) };
}
function tokenOf(policy, items) { return crypto.createHash('sha256').update(JSON.stringify({ policy, items: items.map(({ category, path: rel, bytes, mtimeMs }) => ({ category, path: rel, bytes, mtimeMs })) })).digest('hex'); }
function preview(dir, value) { const { policy, items } = candidates(dir, value); return { policy, items, totalBytes: items.reduce((sum, item) => sum + item.bytes, 0), token: tokenOf(policy, items), recoverable: true }; }
function apply(dir, value, token) {
  const current = preview(dir, value); if (current.token !== token) throw new Error('清理范围已变化，请重新预览'); if (!current.items.length) return { moved: 0, bytes: 0, runId: null };
  const runId = new Date().toISOString().replace(/[:.]/g, '-'); const trash = path.join(dir, '.taskflow', 'trash', runId); fs.mkdirSync(trash, { recursive: true });
  for (const item of current.items) { const source = path.join(dir, '.taskflow', item.path); const target = path.join(trash, item.path); fs.mkdirSync(path.dirname(target), { recursive: true }); fs.renameSync(source, target); }
  const manifest = { schemaVersion: 1, runId, createdAt: new Date().toISOString(), policy: current.policy, items: current.items, totalBytes: current.totalBytes };
  fs.writeFileSync(path.join(trash, 'manifest.json'), JSON.stringify(manifest, null, 2)); fs.writeFileSync(path.join(dir, '.taskflow', 'retention-policy.json'), JSON.stringify({ ...current.policy, updatedAt: new Date().toISOString() }, null, 2));
  return { moved: current.items.length, bytes: current.totalBytes, runId };
}
function listTrash(dir) {
  const root = path.join(dir, '.taskflow', 'trash'); if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root).map((runId) => { try { return JSON.parse(fs.readFileSync(path.join(root, runId, 'manifest.json'), 'utf8')); } catch { return null; } }).filter(Boolean).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}
function restore(dir, runId) {
  if (!/^\d{4}-\d{2}-\d{2}T[0-9-]+Z$/.test(runId)) throw new Error('回收站记录无效'); const root = path.join(dir, '.taskflow', 'trash', runId); const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
  const conflicts = manifest.items.filter((item) => fs.existsSync(path.join(dir, '.taskflow', item.path))).map((item) => item.path); if (conflicts.length) throw new Error(`恢复目标已存在：${conflicts.join('、')}`);
  for (const item of manifest.items) { const source = path.join(root, item.path); const target = path.join(dir, '.taskflow', item.path); fs.mkdirSync(path.dirname(target), { recursive: true }); fs.renameSync(source, target); }
  fs.rmSync(root, { recursive: true, force: true }); return { restored: manifest.items.length };
}
module.exports = { CATEGORIES, normalizePolicy, preview, apply, listTrash, restore };
