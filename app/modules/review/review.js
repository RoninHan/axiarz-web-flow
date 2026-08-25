const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { rootCauseKey } = require('./review-repair');

const SKIP = new Set(['node_modules', '.taskflow', '.git', 'dist', 'build', 'coverage', '.venv']);
const REVIEW_POLICY = Object.freeze({
  version: 2,
  aiConfidenceThreshold: 0.7,
  maxAIFindings: 30,
  requireGroundedEvidenceForHigh: true,
  rulesets: ['syntax', 'security', 'dependencies', 'ai-grounded-review'],
});

function walkSources(dir) {
  const out = [];
  const walk = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      if (SKIP.has(entry.name)) continue;
      const absolute = path.join(current, entry.name);
      if (entry.isDirectory()) walk(absolute);
      else if (/\.(?:js|jsx|ts|tsx|py|html|json|env|ya?ml)$/i.test(entry.name) && entry.name !== 'package-lock.json') out.push(absolute);
    }
  };
  walk(dir);
  return out;
}

function finding(input) {
  const value = { status: 'open', category: 'quality', evidence: '', confidence: 1, remediation: '', occurrences: 1, ...input };
  const fingerprint = input.fingerprint || rootCauseKey(value);
  return { ...value, fingerprint, id: crypto.createHash('sha1').update(fingerprint).digest('hex').slice(0, 12) };
}

function scanSecurity(dir) {
  const findings = [];
  const rules = [
    { id: 'secret-hardcoded', severity: 'high', category: 'secrets', re: /(?:api[_-]?key|secret|token|password)\s*[:=]\s*['"][^'"\n]{8,}['"]/i, desc: '疑似硬编码密钥或凭证，请改用环境变量或安全存储。' },
    { id: 'dynamic-code', severity: 'high', category: 'injection', re: /\b(?:eval|Function)\s*\(/, desc: '动态代码执行可能导致代码注入。' },
    { id: 'shell-exec', severity: 'high', category: 'injection', re: /\bexec(?:Sync)?\s*\([^\n]*(?:req\.|request\.|params|query|body)/i, desc: '外部输入进入命令执行，存在命令注入风险。' },
    { id: 'sql-interpolation', severity: 'high', category: 'injection', re: /(?:SELECT|INSERT|UPDATE|DELETE)[^`\n]*\$\{|(?:query|prepare)\s*\(\s*`[^`]*\$\{/i, desc: 'SQL 使用字符串插值，必须改为参数化查询。' },
    { id: 'unsafe-html', severity: 'mid', category: 'xss', re: /(?:innerHTML\s*=|dangerouslySetInnerHTML)/, desc: '直接写入 HTML 可能导致 XSS，请使用安全文本 API 或严格净化。' },
    { id: 'weak-random', severity: 'mid', category: 'auth', re: /Math\.random\(\).*(?:token|secret|session)|(?:token|secret|session).*Math\.random\(\)/i, desc: '安全令牌不能使用 Math.random，应使用密码学安全随机数。' },
    { id: 'path-input', severity: 'mid', category: 'filesystem', re: /(?:readFile|writeFile|createReadStream|sendFile)\s*\([^\n]*(?:req\.|params|query|body)/i, desc: '文件路径包含外部输入，需限制根目录并防止路径穿越。' },
    { id: 'cors-any', severity: 'mid', category: 'auth', re: /Access-Control-Allow-Origin['"\s,:]+\*/, desc: '生产环境不应允许任意跨域来源。' },
  ];
  for (const absolute of walkSources(dir)) {
    const relative = path.relative(dir, absolute);
    let content = '';
    try { content = fs.readFileSync(absolute, 'utf8'); } catch { continue; }
    const lines = content.split(/\r?\n/);
    lines.forEach((lineText, index) => {
      for (const rule of rules) {
        if (rule.re.test(lineText) && !/example|placeholder|change-me|test/i.test(lineText)) {
          findings.push(finding({ source: 'security', ruleId: rule.id, severity: rule.severity, category: rule.category, file: relative, line: String(index + 1), desc: rule.desc, evidence: lineText.trim().slice(0, 240) }));
        }
      }
    });
  }
  return dedupe(findings);
}

function scanDependencies(dir) {
  const manifestPath = path.join(dir, 'package.json');
  if (!fs.existsSync(manifestPath)) return [];
  let manifest;
  try { manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')); } catch { return [finding({ source: 'dependency', ruleId: 'manifest-invalid', severity: 'high', category: 'dependencies', file: 'package.json', line: '', desc: 'package.json 无法解析。' })]; }
  const findings = [];
  for (const [name, version] of Object.entries({ ...(manifest.dependencies || {}), ...(manifest.devDependencies || {}) })) {
    if (version === '*' || version === 'latest' || /^(?:git|https?):/i.test(String(version))) findings.push(finding({ source: 'dependency', ruleId: 'dependency-unpinned', severity: 'mid', category: 'dependencies', file: 'package.json', line: '', desc: `依赖 ${name} 使用不可复现版本 ${version}。`, evidence: `${name}: ${version}` }));
  }
  if (!fs.existsSync(path.join(dir, 'package-lock.json')) && Object.keys(manifest.dependencies || {}).length) findings.push(finding({ source: 'dependency', ruleId: 'lockfile-missing', severity: 'mid', category: 'dependencies', file: 'package.json', line: '', desc: '缺少依赖锁文件，构建结果不可复现。' }));
  return findings;
}

function dependencyAuditFindings(audit) {
  const findings = [];
  for (const [name, item] of Object.entries(audit?.vulnerabilities || {})) {
    const severity = item.severity === 'critical' || item.severity === 'high' ? 'high' : item.severity === 'moderate' ? 'mid' : 'low';
    findings.push(finding({ source: 'dependency', ruleId: `npm-audit-${name}`, severity, category: 'dependencies', file: 'package-lock.json', line: '', desc: `依赖 ${name} 存在 ${item.severity || '未知'} 风险${item.fixAvailable ? '，有可用修复' : ''}。`, evidence: Array.isArray(item.via) ? item.via.map((via) => typeof via === 'string' ? via : via.title).filter(Boolean).join('；').slice(0, 500) : '' }));
  }
  return findings;
}

function normalizeText(value) {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

function normalizedFileIndex(files) {
  return new Map((Array.isArray(files) ? files : []).map((file) => [String(file?.path || '').replace(/^\.\//, ''), String(file?.content || '')]));
}

function evidenceIsGrounded(evidence, content) {
  const needle = normalizeText(evidence);
  if (!needle || !content) return false;
  const haystack = normalizeText(content);
  return haystack.includes(needle) || (needle.length > 80 && haystack.includes(needle.slice(0, 80)));
}

function normalizeAIFindings(items, files) {
  const fileIndex = normalizedFileIndex(files);
  const validateFiles = fileIndex.size > 0;
  const accepted = [];
  for (const item of (Array.isArray(items) ? items : []).slice(0, REVIEW_POLICY.maxAIFindings)) {
    const file = String(item?.file || '').replace(/^\.\//, '');
    const content = fileIndex.get(file);
    const confidence = Math.max(0, Math.min(1, Number(item?.confidence ?? 0.7) || 0));
    const severity = ['high', 'mid', 'low'].includes(item?.severity) ? item.severity : 'mid';
    const desc = normalizeText(item?.desc || item?.message);
    const evidence = normalizeText(item?.evidence);
    if (!file || desc.length < 8 || confidence < REVIEW_POLICY.aiConfidenceThreshold) continue;
    if (validateFiles && content === undefined) continue;
    const grounded = validateFiles ? evidenceIsGrounded(evidence, content) : !!evidence;
    if (validateFiles && !grounded) continue;
    if (severity === 'high' && REVIEW_POLICY.requireGroundedEvidenceForHigh && validateFiles && !grounded) continue;
    const lineNumber = Number.parseInt(String(item?.line || ''), 10);
    const maxLine = content ? content.split(/\r?\n/).length : Number.MAX_SAFE_INTEGER;
    accepted.push(finding({
      source: 'ai',
      ruleId: String(item?.ruleId || `ai-${item?.category || 'logic'}`).toLowerCase().replace(/[^a-z0-9_-]+/g, '-'),
      severity,
      category: String(item?.category || 'logic'),
      file,
      line: Number.isFinite(lineNumber) && lineNumber > 0 && lineNumber <= maxLine ? String(lineNumber) : '',
      desc,
      evidence,
      confidence,
      remediation: normalizeText(item?.remediation || item?.suggestion),
      rationale: normalizeText(item?.rationale || `证据与 ${file} 中的实际代码一致`),
    }));
  }
  return dedupe(accepted);
}

function dedupe(items) {
  const groups = new Map();
  const rank = { high: 3, mid: 2, low: 1 };
  for (const raw of Array.isArray(items) ? items : []) {
    const item = raw.id && raw.fingerprint ? raw : finding(raw);
    const key = item.fingerprint || rootCauseKey(item);
    const existing = groups.get(key);
    if (!existing) { groups.set(key, { ...item }); continue; }
    const preferred = (rank[item.severity] || 0) > (rank[existing.severity] || 0) ? item : existing;
    groups.set(key, {
      ...existing,
      ...preferred,
      id: existing.id,
      fingerprint: key,
      occurrences: Number(existing.occurrences || 1) + Number(item.occurrences || 1),
      confidence: Math.max(Number(existing.confidence || 0), Number(item.confidence || 0)),
      evidence: existing.evidence || item.evidence,
      remediation: existing.remediation || item.remediation,
      rationale: existing.rationale || item.rationale,
    });
  }
  return [...groups.values()];
}

function regressionFromReports(test, contract, browser) {
  const checks = {
    unit: !!test && test.ok === true && test.fail === 0,
    httpContract: !!contract && contract.fail === 0 && Array.isArray(contract.results) && contract.results.length > 0,
    browserE2E: !!browser && browser.ok === true && browser.total > 0,
  };
  return { ok: Object.values(checks).every(Boolean), checks };
}

function buildReport({ staticResult, aiFindings, securityFindings, dependencyFindings, regression, startedAt, completedAt = new Date().toISOString(), files }) {
  const syntax = (staticResult?.errors || []).map((error) => finding({ source: 'static', ruleId: 'syntax-error', severity: 'high', category: 'syntax', file: error.file, line: '', desc: error.message }));
  const findings = dedupe([...syntax, ...normalizeAIFindings(aiFindings, files), ...(securityFindings || []), ...(dependencyFindings || [])]);
  const counts = { high: findings.filter((item) => item.severity === 'high' && item.status === 'open').length, mid: findings.filter((item) => item.severity === 'mid' && item.status === 'open').length, low: findings.filter((item) => item.severity === 'low' && item.status === 'open').length };
  const issues = [];
  if (!staticResult?.ok) issues.push('静态语法检查未通过');
  if (counts.high) issues.push(`存在 ${counts.high} 个高危问题`);
  if (!regression?.ok) issues.push('回归测试未全部通过');
  return { schemaVersion: 2, policy: REVIEW_POLICY, startedAt, completedAt, durationMs: Math.max(0, new Date(completedAt).getTime() - new Date(startedAt).getTime()), findings, counts, static: staticResult, regression, gate: { ok: issues.length === 0, issues } };
}

function saveReviewReport(dir, report) {
  const root = path.join(dir, '.taskflow');
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, 'review.json'), JSON.stringify(report, null, 2));
  const md = ['# AI Review 报告', '', `- 时间：${report.completedAt}`, `- 处理时间：${report.durationMs}ms`, `- 门禁：${report.gate.ok ? '通过' : '未通过'}`, `- 风险：高 ${report.counts.high} / 中 ${report.counts.mid} / 低 ${report.counts.low}`, '', '## 问题', ...(report.findings.length ? report.findings.map((item) => `- [${item.severity}/${item.source}/${item.category}] ${item.file}${item.line ? `:${item.line}` : ''} ${item.desc}`) : ['- 未发现问题']), '', '## 回归测试', ...Object.entries(report.regression?.checks || {}).map(([name, ok]) => `- ${ok ? 'PASS' : 'FAIL'} ${name}`), '', '## 门禁', ...(report.gate.issues.length ? report.gate.issues.map((issue) => `- ${issue}`) : ['- 通过'])];
  fs.writeFileSync(path.join(root, 'review-report.md'), md.join('\n'));
  const sarif = { version: '2.1.0', $schema: 'https://json.schemastore.org/sarif-2.1.0.json', runs: [{ tool: { driver: { name: 'TaskFlow AI Review' } }, results: report.findings.map((item) => ({ ruleId: item.ruleId, level: item.severity === 'high' ? 'error' : item.severity === 'mid' ? 'warning' : 'note', message: { text: item.desc }, locations: item.file ? [{ physicalLocation: { artifactLocation: { uri: item.file }, region: item.line ? { startLine: Number(item.line) || 1 } : undefined } }] : [] })) }] };
  fs.writeFileSync(path.join(root, 'review.sarif'), JSON.stringify(sarif, null, 2));
  const historyPath = path.join(root, 'review-history.json');
  let history = [];
  try { history = JSON.parse(fs.readFileSync(historyPath, 'utf8')); } catch {}
  history.push({ at: report.completedAt, durationMs: report.durationMs, gate: report.gate, counts: report.counts });
  fs.writeFileSync(historyPath, JSON.stringify(history.slice(-20), null, 2));
  return report;
}

function loadReviewReport(dir) {
  try {
    const report = JSON.parse(fs.readFileSync(path.join(dir, '.taskflow', 'review.json'), 'utf8'));
    if (!report || ![1, 2].includes(report.schemaVersion) || !report.gate || !Array.isArray(report.findings)) return null;
    return report.schemaVersion === 2 ? report : { ...report, schemaVersion: 2, policy: REVIEW_POLICY, findings: dedupe(report.findings) };
  } catch { return null; }
}

function createReviewCheckpoint(dir) {
  const id = new Date().toISOString().replace(/[:.]/g, '-');
  const root = path.join(dir, '.taskflow', 'review-backups', id);
  const files = {};
  for (const absolute of walkSources(dir)) {
    const relative = path.relative(dir, absolute);
    const content = fs.readFileSync(absolute);
    files[relative] = { content, hash: crypto.createHash('sha256').update(content).digest('hex') };
    const target = path.join(root, relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }
  return { id, root: path.relative(dir, root), files };
}

function enforceReviewScope(dir, checkpoint, allowedFiles) {
  const allowed = new Set((allowedFiles || []).filter(Boolean));
  const reverted = [];
  for (const [relative, snapshot] of Object.entries(checkpoint.files || {})) {
    if (allowed.has(relative)) continue;
    const absolute = path.join(dir, relative);
    const current = fs.existsSync(absolute) ? fs.readFileSync(absolute) : null;
    const hash = current && crypto.createHash('sha256').update(current).digest('hex');
    if (hash !== snapshot.hash) {
      fs.mkdirSync(path.dirname(absolute), { recursive: true });
      fs.writeFileSync(absolute, snapshot.content);
      reverted.push(relative);
    }
  }
  // Agent 新建的源码同样受范围约束；否则检查点只能恢复旧文件，无法阻止无关新增文件混入工作区。
  for (const absolute of walkSources(dir)) {
    const relative = path.relative(dir, absolute);
    if (checkpoint.files?.[relative] || allowed.has(relative)) continue;
    fs.unlinkSync(absolute);
    reverted.push(relative);
  }
  return reverted;
}

function restoreReviewCheckpoint(dir, checkpoint) {
  const restored = [];
  for (const [relative, snapshot] of Object.entries(checkpoint.files || {})) {
    const absolute = path.join(dir, relative);
    const current = fs.existsSync(absolute) ? fs.readFileSync(absolute) : null;
    const hash = current && crypto.createHash('sha256').update(current).digest('hex');
    if (hash === snapshot.hash) continue;
    fs.mkdirSync(path.dirname(absolute), { recursive: true });
    fs.writeFileSync(absolute, snapshot.content);
    restored.push(relative);
  }
  for (const absolute of walkSources(dir)) {
    const relative = path.relative(dir, absolute);
    if (checkpoint.files?.[relative]) continue;
    fs.unlinkSync(absolute);
    restored.push(relative);
  }
  return restored;
}

function reviewChangeBudget(dir, checkpoint, allowedFiles, options = {}) {
  const allowed = new Set((allowedFiles || []).filter(Boolean));
  const maxFiles = Math.max(1, Number(options.maxFiles) || 3);
  const maxChangedLines = Math.max(1, Number(options.maxChangedLines) || 400);
  let changedLines = 0;
  const changedFiles = [];
  for (const relative of allowed) {
    const before = checkpoint.files?.[relative]?.content?.toString('utf8') || '';
    const absolute = path.join(dir, relative);
    const after = fs.existsSync(absolute) ? fs.readFileSync(absolute, 'utf8') : '';
    if (before === after) continue;
    changedFiles.push(relative);
    const left = before.split(/\r?\n/);
    const right = after.split(/\r?\n/);
    const length = Math.max(left.length, right.length);
    for (let index = 0; index < length; index += 1) if (left[index] !== right[index]) changedLines += 1;
  }
  return { ok: changedFiles.length <= maxFiles && changedLines <= maxChangedLines, changedFiles, changedLines, maxFiles, maxChangedLines };
}

module.exports = { REVIEW_POLICY, scanSecurity, scanDependencies, dependencyAuditFindings, normalizeAIFindings, regressionFromReports, buildReport, saveReviewReport, loadReviewReport, dedupe, createReviewCheckpoint, enforceReviewScope, restoreReviewCheckpoint, reviewChangeBudget };
