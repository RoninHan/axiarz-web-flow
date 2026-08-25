const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function safeJson(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } }
function cleanName(value) { const name = String(value || '').trim().replace(/[<>:"/\\|?*\0-\x1f]/g, '-').slice(0, 80); if (!name) throw new Error('模板名称不能为空'); return name; }
function templateFile(root, id) { if (!/^[a-f0-9-]{36}$/.test(String(id))) throw new Error('模板标识无效'); return path.join(root, `${id}.json`); }
function digest(data) { return crypto.createHash('sha256').update(JSON.stringify(data)).digest('hex'); }
function create(root, dir, name, description = '') {
  const state = path.join(dir, '.taskflow'); const requirement = safeJson(path.join(state, 'requirement.json')); const spec = safeJson(path.join(state, 'spec.json')); if (!requirement && !spec) throw new Error('当前工作区没有可复用的需求或规格');
  const payload = { requirement, spec, qualityPolicy: safeJson(path.join(state, 'quality-policy.json')), uiTweaks: safeJson(path.join(state, 'ui-tweaks.json')) };
  const item = { schemaVersion: 1, id: crypto.randomUUID(), name: cleanName(name), description: String(description || '').slice(0, 500), createdAt: new Date().toISOString(), sourceName: path.basename(dir), payload, sha256: digest(payload) };
  fs.mkdirSync(root, { recursive: true }); fs.writeFileSync(templateFile(root, item.id), JSON.stringify(item, null, 2)); return metadata(item);
}
function metadata(item) { return { id: item.id, name: item.name, description: item.description, createdAt: item.createdAt, sourceName: item.sourceName, hasRequirement: !!item.payload?.requirement, hasSpec: !!item.payload?.spec, stack: item.payload?.spec?.stack?.selected || null }; }
function list(root) { try { return fs.readdirSync(root).filter((name) => name.endsWith('.json')).map((name) => safeJson(path.join(root, name))).filter((item) => item?.schemaVersion === 1 && item.payload && digest(item.payload) === item.sha256).map(metadata).sort((a, b) => b.createdAt.localeCompare(a.createdAt)); } catch { return []; } }
function preview(root, id, targetDir) { const item = safeJson(templateFile(root, id)); if (!item || item.schemaVersion !== 1 || digest(item.payload) !== item.sha256) throw new Error('模板损坏或完整性校验失败'); const state = path.join(targetDir, '.taskflow'); const conflicts = ['requirement.json', 'spec.json', 'quality-policy.json', 'ui-tweaks.json'].filter((name) => fs.existsSync(path.join(state, name))); return { template: metadata(item), conflicts, writes: Object.entries({ 'requirement.json': item.payload.requirement, 'spec.json': item.payload.spec, 'quality-policy.json': item.payload.qualityPolicy, 'ui-tweaks.json': item.payload.uiTweaks }).filter(([, value]) => value != null).map(([name]) => `.taskflow/${name}`), token: crypto.createHash('sha256').update(`${item.sha256}\0${path.resolve(targetDir)}`).digest('hex') };
}
function apply(root, id, targetDir, token) { const checked = preview(root, id, targetDir); if (checked.token !== token) throw new Error('模板预览已失效，请重新确认'); if (checked.conflicts.length) throw new Error(`目标工作区已有配置：${checked.conflicts.join('、')}`); const item = safeJson(templateFile(root, id)); const state = path.join(targetDir, '.taskflow'); fs.mkdirSync(state, { recursive: true }); for (const [name, value] of Object.entries({ 'requirement.json': item.payload.requirement, 'spec.json': item.payload.spec, 'quality-policy.json': item.payload.qualityPolicy, 'ui-tweaks.json': item.payload.uiTweaks })) if (value != null) fs.writeFileSync(path.join(state, name), JSON.stringify(value, null, 2)); return { applied: checked.writes, template: checked.template };
}
function remove(root, id) { const file = templateFile(root, id); if (fs.existsSync(file)) fs.unlinkSync(file); return { removed: true }; }
module.exports = { create, list, preview, apply, remove, cleanName, digest };
