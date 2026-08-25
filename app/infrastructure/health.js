const fs = require('fs');
const path = require('path');

function readableVersion(value) { return value == null || value === '' ? '未知' : String(value); }
function inspect(options) {
  const checks = [];
  const add = (id, label, ok, detail, required = true) => checks.push({ id, label, ok: !!ok, detail: readableVersion(detail), required });
  const writable = (dir) => { try { fs.accessSync(dir, fs.constants.R_OK | fs.constants.W_OK); return true; } catch { return false; } };
  add('workspace', '工作区读写', !!options.dir && fs.existsSync(options.dir) && writable(options.dir), options.dir || '未打开工作区');
  add('userData', '应用数据目录', !!options.userData && fs.existsSync(options.userData) && writable(options.userData), options.userData || '不可用');
  let freeBytes = null;
  try { const stat = fs.statfsSync(options.dir || options.userData); freeBytes = Number(stat.bavail) * Number(stat.bsize); } catch {}
  add('disk', '可用磁盘空间', freeBytes == null || freeBytes >= 512 * 1024 * 1024, freeBytes == null ? '无法读取' : `${(freeBytes / 1024 / 1024 / 1024).toFixed(1)} GB`, false);
  add('agentHarness', 'TaskFlow Agent Harness', options.agentHarnessAvailable, options.agentHarnessDetail || '不可用');
  add('pi', 'Pi 兼容运行时', options.piAvailable, options.piDetail, false);
  add('openpencil', 'OpenPencil', options.openPencilAvailable, options.openPencilDetail, false);
  add('browser', 'Chromium 测试运行时', options.browserAvailable, options.browserDetail);
  add('secureStorage', '系统安全存储', options.encryptionAvailable, options.encryptionAvailable ? '可加密 API Key' : '仅支持会话密钥', false);
  add('model', '模型配置', options.modelConfigured, options.modelDetail || '未配置', false);
  const jobs = Array.isArray(options.jobs) ? options.jobs : [];
  const active = jobs.filter((job) => job.status === 'running').length; const queued = jobs.filter((job) => job.status === 'queued').length; const interrupted = jobs.filter((job) => job.status === 'interrupted').length;
  add('queue', '后台任务队列', true, `运行 ${active} · 排队 ${queued} · 中断 ${interrupted}`, false);
  return { schemaVersion: 1, checkedAt: new Date().toISOString(), status: checks.some((check) => check.required && !check.ok) ? 'unhealthy' : checks.some((check) => !check.ok) ? 'degraded' : 'healthy', runtime: options.runtime || {}, checks };
}
module.exports = { inspect };
