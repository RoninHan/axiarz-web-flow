const { spawn } = require('child_process');
const { containerCommand } = require('./sandbox');

function terminate(proc) {
  if (!proc || proc.killed) return;
  try { proc.kill('SIGTERM'); } catch {}
  const timer = setTimeout(() => { try { if (!proc.killed) proc.kill('SIGKILL'); } catch {} }, 1000);
  if (timer.unref) timer.unref();
}

function isolatedEnv(extra) {
  const env = { ...process.env, ...(extra || {}) };
  for (const key of ['TASKFLOW_LLM_KEY', 'ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'DEEPSEEK_API_KEY']) {
    if (!extra || !Object.prototype.hasOwnProperty.call(extra, key)) delete env[key];
  }
  return env;
}

function runCommand({ cmd, args = [], cwd, env, timeoutMs = 90000, signal, onOutput, registerCleanup, sandbox }) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) { reject(signal.reason || new Error('工作已取消')); return; }
    let command;
    try { command = sandbox ? containerCommand(cmd, args, cwd, sandbox) : { cmd, args, cwd, sandboxed: false }; }
    catch (error) { reject(error); return; }
    const proc = spawn(command.cmd, command.args, {
      cwd,
      env: isolatedEnv(env),
      shell: process.platform === 'win32' && !command.sandboxed,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = command.warning ? `[sandbox] ${command.warning}\n` : '';
    let settled = false;
    const cleanupRegistration = registerCleanup ? registerCleanup(() => terminate(proc)) : () => {};
    const finish = (err, result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanupRegistration();
      if (signal) signal.removeEventListener('abort', onAbort);
      if (err) reject(err); else resolve(result);
    };
    const collect = (chunk) => {
      const text = String(chunk);
      output = (output + text).slice(-100000);
      if (onOutput) onOutput(text);
    };
    const onAbort = () => { terminate(proc); finish(signal.reason || new Error('工作已取消')); };
    proc.stdout.on('data', collect);
    proc.stderr.on('data', collect);
    proc.on('error', (error) => finish(error));
    proc.on('exit', (code, exitSignal) => finish(null, { code, signal: exitSignal, output }));
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => {
      terminate(proc);
      const error = new Error(`命令逾時(${timeoutMs}ms)`);
      error.code = 'RUNNER_TIMEOUT';
      finish(error);
    }, timeoutMs);
  });
}

module.exports = { runCommand, terminate, isolatedEnv };
