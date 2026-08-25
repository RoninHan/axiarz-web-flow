// TaskFlow 扩展只能声明数据能力；不加载扩展 JavaScript，也不执行扩展命令。
const fs = require('fs');
const path = require('path');
const { resolveIn } = require('../../infrastructure/pathutil');

const ALLOWED_CAPABILITIES = Object.freeze(['read:spec', 'read:reports', 'write:artifacts']);
const REPORTS = new Set(['requirement-quality.json', 'spec-quality.json', 'test-report.json', 'http-contract-report.json', 'review.json', 'e2e-history.json']);
let registryFile = null;
const registry = new Map();

function validateManifest(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('扩展清单必须是对象');
  const allowed = new Set(['taskflowExtension', 'id', 'name', 'version', 'description', 'capabilities']);
  if (Object.keys(value).some((key) => !allowed.has(key))) throw new Error('扩展清单含有不可执行字段');
  if (value.taskflowExtension !== 1) throw new Error('扩展清单版本必须为 1');
  const id = String(value.id || '').toLowerCase();
  if (!/^ext-[a-z0-9][a-z0-9-]{1,39}$/.test(id)) throw new Error('扩展 ID 必须以 ext- 开头');
  const name = String(value.name || '').trim(); if (name.length < 2 || name.length > 60) throw new Error('扩展名称长度必须为 2–60');
  const version = String(value.version || ''); if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('扩展版本必须符合 semver');
  const capabilities = [...new Set(Array.isArray(value.capabilities) ? value.capabilities : [])];
  if (!capabilities.length || capabilities.some((item) => !ALLOWED_CAPABILITIES.includes(item))) throw new Error('扩展声明了未知或空能力');
  return Object.freeze({ taskflowExtension: 1, id, name, version, description: String(value.description || '').slice(0, 300), capabilities });
}
function persist() {
  if (!registryFile) return;
  fs.mkdirSync(path.dirname(registryFile), { recursive: true }); const temp = `${registryFile}.tmp`;
  fs.writeFileSync(temp, JSON.stringify({ version: 1, extensions: [...registry.values()] }, null, 2), { mode: 0o600 }); fs.renameSync(temp, registryFile);
}
function configure(file) {
  registryFile = path.resolve(file); registry.clear();
  try { const parsed = JSON.parse(fs.readFileSync(registryFile, 'utf8')); for (const raw of parsed.extensions || []) { try { const item = validateManifest(raw); registry.set(item.id, item); } catch {} } } catch {}
  return list();
}
function register(value) { const manifest = validateManifest(value); registry.set(manifest.id, manifest); persist(); return manifest; }
function remove(id) { const removed = registry.delete(String(id || '')); if (removed) persist(); return { removed }; }
function list() { return [...registry.values()]; }
function createHost(dir, id) {
  const manifest = registry.get(id); if (!manifest) throw new Error('扩展未注册');
  const has = (capability) => { if (!manifest.capabilities.includes(capability)) throw new Error(`扩展未获能力：${capability}`); };
  return Object.freeze({
    manifest,
    readSpec() { has('read:spec'); try { return JSON.parse(fs.readFileSync(path.join(dir, '.taskflow', 'spec.json'), 'utf8')); } catch { return null; } },
    readReport(name) { has('read:reports'); if (!REPORTS.has(name)) throw new Error('报告不在扩展白名单'); try { return JSON.parse(fs.readFileSync(path.join(dir, '.taskflow', name), 'utf8')); } catch { return null; } },
    writeArtifact(rel, data) { has('write:artifacts'); const target = resolveIn(path.join(dir, '.taskflow', 'extension-data', id), rel); const content = typeof data === 'string' ? data : JSON.stringify(data, null, 2); if (Buffer.byteLength(content) > 1024 * 1024) throw new Error('扩展产物超过 1MB'); fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, content); return path.relative(dir, target).replace(/\\/g, '/'); },
  });
}
module.exports = { ALLOWED_CAPABILITIES, validateManifest, configure, register, remove, list, createHost };
