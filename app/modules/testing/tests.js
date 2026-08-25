const { runCommand } = require('../../infrastructure/runner');
const { assessTestQuality } = require('./quality-gate');
const { detectTestAdapter, parseTestOutput, parseTestReports } = require('./test-adapter');

// 執行 tests/ 下的測試並解析 pass/fail(依技術棧命令)
async function runTests(dir, timeoutMs = 90000, stack, context = {}) {
  const adapter = context.adapter || detectTestAdapter(dir, stack);
  const { cmd, args } = adapter.run;
  const env = undefined;
  const sandbox = context.sandbox ? { image: adapter.sandboxImage, ...context.sandbox } : undefined;
  const quality = assessTestQuality(dir, adapter);
  const execute = context.runCommand || runCommand;
  const result = await execute({ cmd, args, cwd: dir, env, timeoutMs, signal: context.signal, registerCleanup: context.registerCleanup, sandbox });
  const out = result.output;
  const code = result.code;
  let { pass, fail } = parseTestOutput(adapter, out, code);
  if (pass + fail === 0) {
    const reports = parseTestReports(dir, adapter);
    pass = reports.pass; fail = reports.fail;
  }
  const issues = [...quality.issues];
  if (code !== 0 && fail === 0) issues.push(`测试进程异常退出（code=${code}），但未解析到失败计数`);
  if (pass + fail === 0) issues.push('测试运行完成但没有执行任何用例');
  if (issues.length && fail === 0) fail = 1;
  const ok = code === 0 && pass > 0 && fail === 0 && quality.ok;
  return { ok, pass, fail, code, issues, quality, adapter: { id: adapter.id, label: adapter.label, command: [adapter.run.cmd, ...adapter.run.args].join(' ') }, output: out.slice(-4000) };
}

async function prepareTestEnvironment(dir, stack, context = {}) {
  const adapter = context.adapter || detectTestAdapter(dir, stack);
  if (!adapter.install || context.skipInstall) return { adapter, installed: false };
  const execute = context.runCommand || runCommand;
  const result = await execute({ ...adapter.install, cwd: dir, timeoutMs: context.timeoutMs || 180000, signal: context.signal, registerCleanup: context.registerCleanup, onOutput: context.onOutput });
  if (result.code !== 0) throw new Error(`${adapter.label} 依赖准备失败：${String(result.output || '').slice(-800)}`);
  return { adapter, installed: true };
}

module.exports = { runTests, prepareTestEnvironment };
