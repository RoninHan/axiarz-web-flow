const fs = require('fs');
const path = require('path');

let logFile = null;
function redact(value) {
  if (Array.isArray(value)) return value.map(redact);
  if (!value || typeof value !== 'object') return typeof value === 'string' ? value.replace(/(sk-[a-z0-9_-]{8,}|bearer\s+[a-z0-9._-]+)/ig, '[REDACTED]') : value;
  const out = {};
  for (const [key, item] of Object.entries(value)) out[key] = /key|token|secret|password|authorization/i.test(key) ? '[REDACTED]' : redact(item);
  return out;
}
function init(userData) {
  const dir = path.join(userData, 'diagnostics'); fs.mkdirSync(dir, { recursive: true });
  logFile = path.join(dir, 'main.jsonl');
  try { if (fs.existsSync(logFile) && fs.statSync(logFile).size > 2 * 1024 * 1024) fs.renameSync(logFile, path.join(dir, 'main.previous.jsonl')); } catch {}
  return logFile;
}
function record(type, detail = {}) { if (logFile) try { fs.appendFileSync(logFile, JSON.stringify(redact({ at: new Date().toISOString(), type, ...detail })) + '\n'); } catch {} }
function tail(lines = 200) { try { return fs.readFileSync(logFile, 'utf8').trim().split('\n').slice(-lines).map((line) => { try { return JSON.parse(line); } catch { return { raw: '[INVALID LOG]' }; } }); } catch { return []; } }
function safeJson(file) { try { return redact(JSON.parse(fs.readFileSync(file, 'utf8'))); } catch { return null; } }
function createBundle(projectDir) {
  const tf = projectDir ? path.join(projectDir, '.taskflow') : null; const artifacts = {};
  for (const name of ['state.json', 'workflow.json', 'requirement-quality.json', 'spec-quality.json', 'test-report.json', 'http-contract-report.json', 'review.json']) if (tf) artifacts[name] = safeJson(path.join(tf, name));
  if (tf) try { artifacts['events.jsonl'] = fs.readFileSync(path.join(tf, 'events.jsonl'), 'utf8').trim().split('\n').slice(-100).map((line) => { try { return redact(JSON.parse(line)); } catch { return '[INVALID EVENT]'; } }); } catch { artifacts['events.jsonl'] = null; }
  return redact({ schemaVersion: 1, createdAt: new Date().toISOString(), app: { platform: process.platform, arch: process.arch, electron: process.versions.electron, node: process.versions.node, chrome: process.versions.chrome }, projectDir, mainLog: tail(), artifacts });
}
module.exports = { init, record, tail, createBundle, redact };
