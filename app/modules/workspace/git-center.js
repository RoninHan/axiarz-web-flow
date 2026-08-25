const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

function git(dir, args, maxBuffer = 4 * 1024 * 1024) {
  return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', timeout: 15000, maxBuffer, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } });
}
function available(dir) { try { return git(dir, ['rev-parse', '--is-inside-work-tree']).trim() === 'true'; } catch { return false; } }
function parseStatus(raw) {
  return String(raw).split('\0').filter(Boolean).map((record) => {
    const code = record.slice(0, 2); const value = record.slice(3); const parts = value.split('\0');
    return { code, path: parts[parts.length - 1], staged: code[0] !== ' ' && code[0] !== '?', working: code[1] !== ' ', untracked: code === '??' };
  });
}
function summary(dir) {
  if (!available(dir)) return { available: false, branch: null, head: null, files: [], staged: 0, working: 0, untracked: 0 };
  const files = parseStatus(git(dir, ['status', '--porcelain=v1', '-z']));
  let branch = null; let head = null;
  try { branch = git(dir, ['branch', '--show-current']).trim() || null; } catch {}
  try { head = git(dir, ['rev-parse', '--short', 'HEAD']).trim() || null; } catch {}
  return { available: true, branch, head, files, staged: files.filter((x) => x.staged).length, working: files.filter((x) => x.working && !x.untracked).length, untracked: files.filter((x) => x.untracked).length };
}
function diff(dir, rel, staged = false) {
  if (!available(dir)) throw new Error('当前工作区不是 Git 仓库');
  const args = ['diff', '--no-ext-diff', '--unified=3']; if (staged) args.push('--cached');
  if (rel) args.push('--', rel);
  let content = git(dir, args, 8 * 1024 * 1024);
  if (!content && rel && fs.existsSync(path.join(dir, rel))) content = `未追踪文件：${rel}\n\n${fs.readFileSync(path.join(dir, rel), 'utf8').slice(0, 200000)}`;
  return { content: content.slice(0, 500000), truncated: content.length > 500000 };
}
function checkpoint(dir) {
  if (!available(dir)) throw new Error('当前工作区不是 Git 仓库');
  const patch = `${git(dir, ['diff', '--binary'])}\n${git(dir, ['diff', '--cached', '--binary'])}`;
  const status = summary(dir); const id = `${new Date().toISOString().replace(/[:.]/g, '-')}-${crypto.randomUUID().slice(0, 8)}`;
  const root = path.join(dir, '.taskflow', 'git-checkpoints'); fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, `${id}.patch`), patch); fs.writeFileSync(path.join(root, `${id}.json`), JSON.stringify({ id, at: new Date().toISOString(), branch: status.branch, head: status.head, files: status.files, patchBytes: Buffer.byteLength(patch) }, null, 2));
  return { id, path: `.taskflow/git-checkpoints/${id}.patch`, files: status.files.length, patchBytes: Buffer.byteLength(patch) };
}
module.exports = { available, parseStatus, summary, diff, checkpoint };
