const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { resolveIn } = require('../../infrastructure/pathutil');

const SKIP_DIRS = new Set(['node_modules', '.git', 'build', 'dist', 'coverage', '.venv', '__pycache__']);
const SKIP_FILES = [/^\.env(?:\.|$)/, /\.(?:db|sqlite|sqlite3|pem|key)$/i];
const MAX_FILES = 10000; const MAX_BYTES = 50 * 1024 * 1024;
function hash(content) { return crypto.createHash('sha256').update(content).digest('hex'); }
function collect(dir) {
  const files = []; let bytes = 0;
  const walk = (current, base = '') => { for (const entry of fs.readdirSync(current, { withFileTypes: true })) { if (entry.isDirectory() && SKIP_DIRS.has(entry.name)) continue; if (!base && entry.name === '.taskflow') { walk(path.join(current, entry.name), entry.name); continue; } if (entry.name === 'restore-backups' || entry.name === 'workspace-backups') continue; const rel = base ? path.join(base, entry.name) : entry.name; const absolute = path.join(current, entry.name); if (entry.isDirectory()) walk(absolute, rel); else { if (SKIP_FILES.some((re) => re.test(entry.name))) continue; const content = fs.readFileSync(absolute); bytes += content.length; if (files.length >= MAX_FILES || bytes > MAX_BYTES) throw new Error('工作区超过备份限制（最多 10000 文件 / 50MB）'); files.push({ path: rel.split(path.sep).join('/'), bytes: content.length, sha256: hash(content), content: content.toString('base64') }); } } };
  walk(dir); return { files, bytes };
}
function create(dir) { const captured = collect(dir); const archive = { schemaVersion: 1, createdAt: new Date().toISOString(), workspaceName: path.basename(dir), files: captured.files }; const raw = Buffer.from(JSON.stringify(archive)); return { buffer: zlib.gzipSync(raw, { level: 9 }), manifest: { schemaVersion: 1, createdAt: archive.createdAt, workspaceName: archive.workspaceName, files: captured.files.length, bytes: captured.bytes, archiveSha256: hash(raw) } }; }
function inspectBuffer(buffer) {
  let archive; try { archive = JSON.parse(zlib.gunzipSync(buffer).toString('utf8')); } catch { throw new Error('备份文件无法解析或已损坏'); }
  if (archive?.schemaVersion !== 1 || !Array.isArray(archive.files)) throw new Error('不支持的备份版本'); let bytes = 0;
  for (const file of archive.files) { if (!file || typeof file.path !== 'string' || !/^[a-f0-9]{64}$/.test(file.sha256)) throw new Error('备份清单无效'); const content = Buffer.from(file.content, 'base64'); if (hash(content) !== file.sha256) throw new Error(`文件校验失败：${file.path}`); bytes += content.length; if (bytes > MAX_BYTES) throw new Error('备份内容超过安全限制'); }
  return { archive, preview: { schemaVersion: 1, createdAt: archive.createdAt, workspaceName: archive.workspaceName, files: archive.files.length, bytes, paths: archive.files.slice(0, 200).map((file) => file.path), truncated: archive.files.length > 200 } };
}
function restore(dir, archive) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-'); const backupRoot = path.join(dir, '.taskflow', 'restore-backups', stamp); let restored = 0; let overwritten = 0;
  for (const file of archive.files) { const target = resolveIn(dir, file.path); const content = Buffer.from(file.content, 'base64'); if (fs.existsSync(target)) { const previous = resolveIn(backupRoot, file.path); fs.mkdirSync(path.dirname(previous), { recursive: true }); fs.copyFileSync(target, previous); overwritten++; } fs.mkdirSync(path.dirname(target), { recursive: true }); const temp = `${target}.taskflow-restore-${process.pid}`; fs.writeFileSync(temp, content); fs.renameSync(temp, target); restored++; }
  return { restored, overwritten, backupRoot: path.relative(dir, backupRoot) };
}
module.exports = { create, inspectBuffer, restore, collect };
