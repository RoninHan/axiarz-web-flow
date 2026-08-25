const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const POLICIES = {
  fast: { id: 'fast', label: '快速验证', requireUnit: true, requireContract: false, requireE2E: false, requireReview: false, maxHigh: 0, maxMid: 99 },
  balanced: { id: 'balanced', label: '平衡（推荐）', requireUnit: true, requireContract: true, requireE2E: true, requireReview: true, maxHigh: 0, maxMid: 10 },
  strict: { id: 'strict', label: '生产严格', requireUnit: true, requireContract: true, requireE2E: true, requireReview: true, maxHigh: 0, maxMid: 0 },
};
function root(dir) { return path.join(dir, '.taskflow'); }
function read(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } }
function getPolicy(dir) { const saved = read(path.join(root(dir), 'quality-policy.json')); return saved && POLICIES[saved.id] ? { ...POLICIES[saved.id], ...saved } : { ...POLICIES.balanced }; }
function savePolicy(dir, id) { if (!POLICIES[id]) throw new Error('未知质量策略'); const policy = { ...POLICIES[id], updatedAt: new Date().toISOString() }; fs.mkdirSync(root(dir), { recursive: true }); fs.writeFileSync(path.join(root(dir), 'quality-policy.json'), JSON.stringify(policy, null, 2)); return policy; }
function evaluate(dir) {
  const policy = getPolicy(dir); const test = read(path.join(root(dir), 'test-report.json')); const contract = read(path.join(root(dir), 'http-contract-report.json')); const e2eHistory = read(path.join(root(dir), 'e2e-history.json')) || []; const e2e = e2eHistory[e2eHistory.length - 1] || null; const review = read(path.join(root(dir), 'review.json')); const checks = [];
  if (policy.requireUnit) checks.push({ id: 'unit', label: '单元测试', ok: !!test?.ok && test.fail === 0, detail: test ? `${test.pass || 0} 通过 / ${test.fail || 0} 失败` : '尚未运行' });
  if (policy.requireContract) checks.push({ id: 'contract', label: 'HTTP 契约', ok: !!contract && contract.fail === 0 && (contract.results || []).length > 0, detail: contract ? `${contract.pass || 0} 通过 / ${contract.fail || 0} 失败` : '尚未运行' });
  if (policy.requireE2E) checks.push({ id: 'e2e', label: '浏览器 E2E', ok: !!e2e?.ok && e2e.fail === 0, detail: e2e ? `${e2e.pass || 0} 通过 / ${e2e.fail || 0} 失败` : '尚未运行' });
  if (policy.requireReview) checks.push({ id: 'review', label: 'AI Review', ok: !!review?.gate?.ok && Number(review?.counts?.high || 0) <= policy.maxHigh && Number(review?.counts?.mid || 0) <= policy.maxMid, detail: review ? `高 ${review.counts?.high || 0} / 中 ${review.counts?.mid || 0}` : '尚未运行' });
  return { policy, ok: checks.every((check) => check.ok), checks, evaluatedAt: new Date().toISOString() };
}
function ciContent(dir) {
  const policy = getPolicy(dir); const isPython = fs.existsSync(path.join(dir, 'requirements.txt')) || fs.existsSync(path.join(dir, 'pyproject.toml'));
  const install = isPython ? 'python -m pip install -r requirements.txt' : 'npm ci'; const test = isPython ? 'pytest -q' : 'npm test';
  return `name: TaskFlow Quality\non:\n  pull_request:\n  push:\n    branches: [main]\npermissions:\n  contents: read\njobs:\n  quality:\n    runs-on: ubuntu-latest\n    timeout-minutes: 20\n    steps:\n      - uses: actions/checkout@v4\n      - uses: ${isPython ? 'actions/setup-python@v5\n        with:\n          python-version: \'3.12\'' : 'actions/setup-node@v4\n        with:\n          node-version: 22\n          cache: npm'}\n      - name: Install dependencies\n        run: ${install}\n      - name: Run tests\n        run: ${test}\n      - name: Upload TaskFlow reports\n        if: always()\n        uses: actions/upload-artifact@v4\n        with:\n          name: taskflow-reports\n          path: |\n            .taskflow/*.json\n            .taskflow/*.xml\n            .taskflow/*.sarif\n          if-no-files-found: ignore\n# TaskFlow policy: ${policy.id}\n`;
}
function previewCI(dir) { const content = ciContent(dir); return { path: '.github/workflows/taskflow-quality.yml', content, sha256: crypto.createHash('sha256').update(content).digest('hex'), policy: getPolicy(dir) }; }
function applyCI(dir, expectedHash) { const preview = previewCI(dir); if (preview.sha256 !== expectedHash) throw new Error('CI 预览已变化，请重新确认'); const target = path.join(dir, preview.path); fs.mkdirSync(path.dirname(target), { recursive: true }); if (fs.existsSync(target)) fs.copyFileSync(target, path.join(root(dir), `ci-backup-${Date.now()}.yml`)); fs.writeFileSync(target, preview.content); const manifest = { schemaVersion: 1, generatedAt: new Date().toISOString(), policy: preview.policy, files: [{ path: preview.path, sha256: preview.sha256 }] }; fs.mkdirSync(root(dir), { recursive: true }); fs.writeFileSync(path.join(root(dir), 'delivery-manifest.json'), JSON.stringify(manifest, null, 2)); return { ...preview, manifest };
}
module.exports = { POLICIES, getPolicy, savePolicy, evaluate, previewCI, applyCI };
