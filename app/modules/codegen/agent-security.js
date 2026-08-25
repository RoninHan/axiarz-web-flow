const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_CHECKPOINT_BYTES = 32 * 1024 * 1024;
const SKIP_DIRS = new Set(['node_modules', 'vendor', 'target', 'dist', 'build', '.next', '.cache', 'coverage']);
const SENSITIVE = /(^|\/)(?:\.env(?:\..*)?|.*(?:credential|secret|token|password).*|id_(?:rsa|ed25519)|.*\.(?:pem|key|p12|pfx))$/i;
const ENV_TEMPLATE = /(^|\/)\.env(?:\.[^/]+)*\.(?:example|sample|template)$/i;
const PROTECTED = /^(?:\.git|\.taskflow|node_modules|vendor|target)(?:\/|$)/;

function normalizeRelative(value) {
  return String(value || '').replace(/\\/g, '/').replace(/^\.\//, '');
}

function isEnvTemplatePath(value) { return ENV_TEMPLATE.test(normalizeRelative(value)); }
function isSensitivePath(value) {
  const normalized = normalizeRelative(value);
  return !isEnvTemplatePath(normalized) && SENSITIVE.test(normalized);
}
function isProtectedPath(value) { return PROTECTED.test(normalizeRelative(value)); }

function containsCredentialMaterial(value) {
  const source = String(value || '');
  return /-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(source)
    || /\b(?:sk|pk|api)[-_][A-Za-z0-9_-]{12,}\b/.test(source)
    || /\bAKIA[A-Z0-9]{16}\b/.test(source)
    || /\bgh[pousr]_[A-Za-z0-9]{20,}\b/.test(source)
    || /\bxox[baprs]-[A-Za-z0-9-]{20,}\b/.test(source);
}

function redact(value) {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, /key|token|secret|password|authorization/i.test(key) ? '[REDACTED]' : redact(child)]));
  return String(value == null ? '' : value)
    .replace(/\b(?:sk|pk|api)[-_][A-Za-z0-9_-]{12,}\b/g, '[REDACTED]')
    .replace(/\bBearer\s+[A-Za-z0-9._~-]+/gi, 'Bearer [REDACTED]')
    .replace(/((?:password|passwd|secret|api[_-]?key|access[_-]?token)\s*[=:]\s*)[^\s,;]+/gi, '$1[REDACTED]');
}

function eventText(event) {
  try { return JSON.stringify(event || {}); } catch { return String(event || ''); }
}

function toolName(event) {
  return String(event && (event.toolName || event.tool || event.name || (event.toolCall && event.toolCall.name)) || '').toLowerCase();
}

function commandFromEvent(event) {
  const candidates = [event && event.command, event && event.args, event && event.arguments, event && event.input, event && event.toolCall && event.toolCall.arguments];
  for (const value of candidates) {
    if (typeof value === 'string') return value;
    if (value && typeof value === 'object') {
      for (const key of ['command', 'cmd', 'script']) if (typeof value[key] === 'string') return value[key];
    }
  }
  return '';
}

function stringValues(value, result = []) {
  if (typeof value === 'string') result.push(value);
  else if (Array.isArray(value)) value.forEach((item) => stringValues(item, result));
  else if (value && typeof value === 'object') Object.values(value).forEach((item) => stringValues(item, result));
  return result;
}

function classifyCommand(command) {
  const source = String(command || '').trim();
  if (!source) return { risk: 'low', allowed: true, reason: '未检测到命令内容' };
  const blocked = [
    [/\brm\s+(?:-[^\s]*r[^\s]*f|-[^\s]*f[^\s]*r)\b/i, '禁止递归强制删除'],
    [/\bgit\s+(?:reset\s+--hard|clean\s+-[^\s]*f|checkout\s+--)\b/i, '禁止破坏性 Git 操作'],
    [/\b(?:sudo|su)\b/i, '禁止提升系统权限'],
    [/\b(?:mkfs|diskutil\s+erase|dd\s+if=|shutdown|reboot)\b/i, '禁止系统破坏命令'],
    [/(?:curl|wget)[^|;]*(?:\||;)\s*(?:sh|bash|zsh)\b/i, '禁止下载后直接执行脚本'],
    [/(?:^|\s)(?:~\/|\/Users\/|\/home\/|\$HOME\/)/, '禁止访问工作区外的用户目录'],
    [/(?:^|[\s'"`])(?:\.git|\.taskflow)(?:\/|[\s'"`]|$)/, '禁止命令修改内部状态目录'],
  ];
  for (const [pattern, reason] of blocked) if (pattern.test(source)) return { risk: 'blocked', allowed: false, reason };
  if (/\b(?:npm|pnpm|yarn|pip|poetry|mvn|gradle|composer|cargo|go)\s+(?:install|add|get|update)\b/i.test(source)) return { risk: 'medium', allowed: true, reason: '依赖变更命令' };
  if (/\b(?:curl|wget|ssh|scp|rsync)\b/i.test(source)) return { risk: 'high', allowed: true, reason: '外部网络或远程访问命令' };
  return { risk: 'low', allowed: true, reason: '工作区内常规命令' };
}

function inspectToolEvent(event) {
  const type = String(event && event.type || '');
  if (type && type !== 'tool_execution_start') return { allowed: true, risk: 'low', reason: '非工具启动事件', tool: toolName(event) };
  const tool = toolName(event);
  const command = commandFromEvent(event);
  if (/bash|shell|terminal|exec/.test(tool) || command) return { ...classifyCommand(command), tool, command: redact(command) };
  const pathMatches = stringValues(event).filter((value) => value.split(/\s+/).some((part) => isSensitivePath(part.replace(/^['"]|['",;]$/g, ''))));
  if (pathMatches.length) return { allowed: false, risk: 'blocked', reason: '禁止 Agent 读取或修改敏感凭据文件', tool, paths: pathMatches.map(redact) };
  return { allowed: true, risk: 'low', reason: '允许的工作区工具操作', tool };
}

function walkBusinessFiles(root, current = '', result = []) {
  const absolute = path.join(root, current);
  let entries = [];
  try { entries = fs.readdirSync(absolute, { withFileTypes: true }); } catch { return result; }
  for (const entry of entries) {
    const rel = normalizeRelative(path.join(current, entry.name));
    if (entry.isDirectory()) {
      if (entry.name === '.git' || entry.name === '.taskflow' || SKIP_DIRS.has(entry.name)) continue;
      walkBusinessFiles(root, rel, result);
    } else if (entry.isFile() && !isSensitivePath(rel)) result.push(rel);
  }
  return result;
}

function createWorkspaceCheckpoint(dir, label = 'task') {
  const files = new Map(); let total = 0;
  for (const rel of walkBusinessFiles(dir)) {
    const absolute = path.join(dir, rel);
    try {
      const stat = fs.statSync(absolute);
      if (stat.size > MAX_FILE_BYTES || total + stat.size > MAX_CHECKPOINT_BYTES) continue;
      const content = fs.readFileSync(absolute); total += content.length;
      files.set(rel, { content, mode: stat.mode, hash: crypto.createHash('sha256').update(content).digest('hex') });
    } catch {}
  }
  return { label, createdAt: new Date().toISOString(), files };
}

function restoreWorkspaceCheckpoint(dir, checkpoint) {
  const before = checkpoint && checkpoint.files instanceof Map ? checkpoint.files : new Map();
  const current = new Set(walkBusinessFiles(dir));
  const restored = [];
  for (const rel of current) {
    if (before.has(rel)) continue;
    try { fs.unlinkSync(path.join(dir, rel)); restored.push(rel); } catch {}
  }
  for (const [rel, item] of before.entries()) {
    const absolute = path.join(dir, rel);
    let same = false;
    try { same = crypto.createHash('sha256').update(fs.readFileSync(absolute)).digest('hex') === item.hash; } catch {}
    if (same) continue;
    fs.mkdirSync(path.dirname(absolute), { recursive: true });
    fs.writeFileSync(absolute, item.content, { mode: item.mode }); restored.push(rel);
  }
  return restored.sort();
}

function appendSecurityAudit(dir, entry) {
  const folder = path.join(dir, '.taskflow', 'security');
  fs.mkdirSync(folder, { recursive: true });
  const safe = redact({ at: new Date().toISOString(), ...entry });
  fs.appendFileSync(path.join(folder, 'agent-audit.jsonl'), `${JSON.stringify(safe)}\n`, { mode: 0o600 });
}

module.exports = { redact, isEnvTemplatePath, isSensitivePath, isProtectedPath, containsCredentialMaterial, classifyCommand, inspectToolEvent, createWorkspaceCheckpoint, restoreWorkspaceCheckpoint, appendSecurityAudit };
