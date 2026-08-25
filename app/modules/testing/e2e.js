const fs = require('fs');
const path = require('path');
const { BrowserAgentManager } = require('./browser-agent');

function has(html, pattern) { return pattern.test(String(html || '')); }
function readHtml(dir) {
  for (const rel of ['public/index.html', 'index.html', 'src/index.html']) {
    const file = path.join(dir, rel);
    if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8');
  }
  return '';
}

function generateE2EPlan(dir, spec) {
  const html = readHtml(dir);
  const features = Array.isArray(spec && spec.features) ? spec.features : [];
  const p0 = features.filter((feature) => String(feature.priority).toUpperCase() === 'P0');
  const scenarios = [{
    id: 'smoke-homepage', title: '首页可访问且非白屏', featureIds: p0.length ? p0.map((feature) => feature.id) : ['BASE'], priority: 'P0',
    steps: [
      { tool: 'open', args: { url: '/' } },
      { tool: 'assert', args: { kind: 'visible', selector: 'body' } },
      { tool: 'assert', args: { kind: 'count', selector: 'body', value: 1 } },
      { tool: 'screenshot', args: { name: 'homepage' } },
    ],
  }];
  if (has(html, /id=["']login-form["']/i)) scenarios.push({
    id: 'auth-login-form', title: '登录表单可操作', featureIds: features.filter((feature) => /登录|登入|auth/i.test(`${feature.name} ${feature.description}`)).map((feature) => feature.id), priority: 'P0',
    steps: [
      { tool: 'open', args: { url: '/' } },
      { tool: 'assert', args: { kind: 'visible', selector: '#login-form' } },
      { tool: 'fill', args: { selector: '#login-email', value: 'e2e@example.com' } },
      { tool: 'fill', args: { selector: '#login-password', value: 'E2e-password-123' } },
      { tool: 'assert', args: { kind: 'value', selector: '#login-email', value: 'e2e@example.com' } },
      { tool: 'screenshot', args: { name: 'login-form' } },
    ],
  });
  if (has(html, /id=["']show-register["']/i) && has(html, /id=["']register-form["']/i)) scenarios.push({
    id: 'auth-register-navigation', title: '注册入口与表单切换', featureIds: features.filter((feature) => /注册|register/i.test(`${feature.name} ${feature.description}`)).map((feature) => feature.id), priority: 'P0',
    steps: [
      { tool: 'open', args: { url: '/' } },
      { tool: 'click', args: { selector: '#show-register' } },
      { tool: 'assert', args: { kind: 'visible', selector: '#register-form' } },
      { tool: 'screenshot', args: { name: 'register-form' } },
    ],
  });
  const plan = { version: 1, generatedAt: new Date().toISOString(), source: { html: !!html, featureCount: features.length, p0Count: p0.length }, scenarios };
  fs.mkdirSync(path.join(dir, '.taskflow'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.taskflow', 'e2e-plan.json'), JSON.stringify(plan, null, 2));
  const testsDir = path.join(dir, 'tests', 'e2e');
  fs.mkdirSync(testsDir, { recursive: true });
  fs.writeFileSync(path.join(testsDir, 'plan.json'), JSON.stringify(plan, null, 2));
  return plan;
}

function assessE2EQuality(plan, report, spec) {
  const issues = [];
  const scenarios = Array.isArray(plan && plan.scenarios) ? plan.scenarios : [];
  const p0Ids = (spec && Array.isArray(spec.features) ? spec.features : []).filter((feature) => String(feature.priority).toUpperCase() === 'P0').map((feature) => feature.id);
  const covered = new Set(scenarios.flatMap((scenario) => scenario.featureIds || []));
  const missing = p0Ids.filter((id) => !covered.has(id));
  if (!scenarios.length) issues.push('没有生成 E2E 场景');
  if (!scenarios.some((scenario) => Array.isArray(scenario.steps) && scenario.steps.some((step) => step.tool === 'assert'))) issues.push('E2E 场景没有断言');
  if (missing.length) issues.push(`P0 功能未覆盖：${missing.join('、')}`);
  if (!report || report.total === 0) issues.push('没有执行任何 E2E 场景');
  if (report && report.fail > 0) issues.push(`${report.fail} 个 E2E 场景失败`);
  if (report && report.consoleErrors > 0) issues.push(`${report.consoleErrors} 个浏览器 Console error`);
  if (report && report.serverErrors > 0) issues.push(`${report.serverErrors} 个 5xx 请求`);
  return { ok: issues.length === 0, p0Total: p0Ids.length, p0Covered: p0Ids.length - missing.length, missingP0: missing, issues };
}

function classifyFailure(error) {
  const text = String(error || '');
  if (/selector|元素|locator|visible|不可见/i.test(text)) return 'selector';
  if (/timeout|超时/i.test(text)) return 'page-load';
  if (/401|403|认证|权限|登入|登录/i.test(text)) return 'auth';
  if (/5\d\d|server|服务/i.test(text)) return 'backend';
  if (/console|javascript|TypeError|ReferenceError/i.test(text)) return 'frontend-runtime';
  return 'assertion';
}

async function runE2E(dir, stack, spec, plan, context = {}) {
  const manager = context.manager || new BrowserAgentManager();
  const session = await manager.start(dir, stack, context);
  const results = [];
  try {
    const selected = context.onlyScenarioIds && context.onlyScenarioIds.length ? plan.scenarios.filter((scenario) => context.onlyScenarioIds.includes(scenario.id)) : plan.scenarios;
    for (const scenario of selected) {
      const started = Date.now();
      let failure = null;
      for (const step of scenario.steps) {
        try { await manager.tool(session.sessionId, step.tool, step.args); }
        catch (error) { failure = { message: error.message, category: classifyFailure(error.message), tool: step.tool, args: step.args }; break; }
      }
      let screenshot = null;
      if (failure) {
        try { screenshot = (await manager.tool(session.sessionId, 'screenshot', { name: `failure-${scenario.id}` })).path; } catch {}
      }
      results.push({ id: scenario.id, title: scenario.title, featureIds: scenario.featureIds, ok: !failure, durationMs: Date.now() - started, failure, screenshot });
    }
    const consoleResult = await manager.tool(session.sessionId, 'console');
    const networkResult = await manager.tool(session.sessionId, 'network');
    const consoleErrors = consoleResult.entries.filter((entry) => entry.level === 'error').length;
    const serverErrors = networkResult.entries.filter((entry) => entry.status >= 500).length;
    const report = { runId: session.sessionId, total: results.length, pass: results.filter((result) => result.ok).length, fail: results.filter((result) => !result.ok).length, consoleErrors, serverErrors, results, artifacts: { root: session.artifactRoot } };
    report.quality = assessE2EQuality(plan, report, spec);
    report.ok = report.quality.ok;
    const root = path.join(dir, session.artifactRoot);
    fs.writeFileSync(path.join(root, 'e2e-report.json'), JSON.stringify(report, null, 2));
    saveE2EReports(root, report);
    saveHistory(dir, report);
    return report;
  } finally {
    await manager.stop(session.sessionId);
  }
}

function saveHistory(dir, report) {
  const file = path.join(dir, '.taskflow', 'e2e-history.json');
  let history = [];
  try { history = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
  history.push({ at: new Date().toISOString(), runId: report.runId, ok: report.ok, total: report.total, pass: report.pass, fail: report.fail, consoleErrors: report.consoleErrors, serverErrors: report.serverErrors, artifactRoot: report.artifacts.root });
  fs.writeFileSync(file, JSON.stringify(history.slice(-20), null, 2));
}

function saveE2EReports(root, report) {
  const esc = (value) => String(value == null ? '' : value).replace(/[<>&"']/g, (char) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[char]));
  const cases = report.results.map((result) => `<testcase classname="TaskFlow.Browser" name="${esc(result.title)}" time="${(result.durationMs / 1000).toFixed(3)}">${result.ok ? '' : `<failure message="${esc(result.failure.message)}">${esc(JSON.stringify(result.failure))}</failure>`}</testcase>`).join('');
  fs.writeFileSync(path.join(root, 'e2e.junit.xml'), `<?xml version="1.0"?><testsuite name="TaskFlow Browser E2E" tests="${report.total}" failures="${report.fail}">${cases}</testsuite>`);
  const sarif = { version: '2.1.0', $schema: 'https://json.schemastore.org/sarif-2.1.0.json', runs: [{ tool: { driver: { name: 'TaskFlow Browser E2E', rules: [] } }, results: report.results.filter((result) => !result.ok).map((result) => ({ ruleId: `browser.${result.failure.category}`, level: 'error', message: { text: `${result.title}: ${result.failure.message}` }, locations: [{ physicalLocation: { artifactLocation: { uri: result.screenshot || 'tests/e2e/plan.json' } } }] })) }] };
  fs.writeFileSync(path.join(root, 'e2e.sarif'), JSON.stringify(sarif, null, 2));
}

module.exports = { generateE2EPlan, assessE2EQuality, classifyFailure, runE2E, saveE2EReports, saveHistory };
