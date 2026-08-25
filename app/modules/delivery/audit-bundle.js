const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT_FILES = new Set(['workflow.json', 'requirement-quality.json', 'spec-quality.json', 'test-report.json', 'test.junit.xml', 'test.sarif', 'http-contract-report.json', 'http-contract-history.json', 'http-contract.junit.xml', 'http-contract.sarif', 'e2e-plan.json', 'e2e-history.json', 'review.json', 'review-report.md', 'quality-policy.json', 'delivery-manifest.json']);
const SAFE_EXT = new Set(['.json', '.xml', '.sarif', '.md', '.txt', '.png', '.jpg', '.jpeg', '.webp']);
function hash(buffer) { return crypto.createHash('sha256').update(buffer).digest('hex'); }

function sources(dir) {
  const root = path.join(dir, '.taskflow'); const items = []; let bytes = 0;
  const add = (file, rel) => {
    if (items.length >= 500) return;
    const data = fs.readFileSync(file); if (data.length > 10 * 1024 * 1024 || bytes + data.length > 25 * 1024 * 1024) return;
    bytes += data.length; items.push({ source: file, path: rel.replace(/\\/g, '/'), bytes: data.length, sha256: hash(data) });
  };
  if (!fs.existsSync(root)) return items;
  for (const name of ROOT_FILES) { const file = path.join(root, name); if (fs.existsSync(file) && fs.statSync(file).isFile()) add(file, name); }
  const evidenceRoot = path.join(root, 'test-runs');
  const walk = (current, rel = 'test-runs') => {
    if (!fs.existsSync(current) || items.length >= 500) return;
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue;
      const file = path.join(current, entry.name); const nextRel = path.join(rel, entry.name);
      if (entry.isDirectory()) walk(file, nextRel);
      else if (SAFE_EXT.has(path.extname(entry.name).toLowerCase())) add(file, nextRel);
    }
  };
  walk(evidenceRoot);
  return items.sort((a, b) => a.path.localeCompare(b.path));
}

function preview(dir) {
  const files = sources(dir);
  const signature = hash(Buffer.from(JSON.stringify(files.map(({ path: file, bytes, sha256 }) => ({ path: file, bytes, sha256 })))));
  return { schemaVersion: 1, generatedAt: new Date().toISOString(), files: files.map(({ source, ...item }) => item), totalBytes: files.reduce((sum, item) => sum + item.bytes, 0), token: signature, excluded: ['API Key 与设置', 'LLM 原始输出', 'Prompt 内容', '源码与数据库', '工作区备份'] };
}

function create(dir, token) {
  const files = sources(dir); const current = hash(Buffer.from(JSON.stringify(files.map(({ path: file, bytes, sha256 }) => ({ path: file, bytes, sha256 })))));
  if (!files.length) throw new Error('当前工作区没有可交付的审计证据');
  if (current !== token) throw new Error('审计证据已变化，请重新预览');
  const id = `${new Date().toISOString().replace(/[:.]/g, '-')}-${current.slice(0, 8)}`;
  const target = path.join(dir, '.taskflow', 'delivery-bundles', id); fs.mkdirSync(target, { recursive: true });
  for (const item of files) { const out = path.join(target, 'evidence', item.path); fs.mkdirSync(path.dirname(out), { recursive: true }); fs.copyFileSync(item.source, out); }
  const manifest = { schemaVersion: 1, id, createdAt: new Date().toISOString(), workspace: path.basename(dir), integrity: 'sha256', files: files.map(({ source, ...item }) => item), totalBytes: files.reduce((sum, item) => sum + item.bytes, 0) };
  fs.writeFileSync(path.join(target, 'index.json'), JSON.stringify(manifest, null, 2));
  const rows = manifest.files.map((item) => `<tr><td>${escapeHtml(item.path)}</td><td>${item.bytes}</td><td><code>${item.sha256}</code></td></tr>`).join('');
  fs.writeFileSync(path.join(target, 'index.html'), `<!doctype html><meta charset="utf-8"><title>TaskFlow 审计证据</title><style>body{font:14px system-ui;margin:40px;color:#172033}table{border-collapse:collapse;width:100%}td,th{padding:9px;border-bottom:1px solid #ddd;text-align:left}code{font-size:11px}</style><h1>TaskFlow 审计交付包</h1><p>${escapeHtml(manifest.workspace)} · ${manifest.createdAt}</p><table><thead><tr><th>证据</th><th>字节</th><th>SHA-256</th></tr></thead><tbody>${rows}</tbody></table>`);
  return { id, path: path.relative(dir, target).replace(/\\/g, '/'), files: files.length, totalBytes: manifest.totalBytes };
}
function escapeHtml(value) { return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char])); }
module.exports = { preview, create };
