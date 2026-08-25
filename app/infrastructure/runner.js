const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { containerCommand } = require('./sandbox');

function terminate(proc) {
  if (!proc || proc.killed) return;
  const kill = (signal) => {
    try {
      // npm/node test runners spawn their own workers. On POSIX the child is made
      // a process-group leader below, so kill the whole group instead of leaving
      // workers alive after a timeout or cancellation.
      if (process.platform !== 'win32' && proc.pid) process.kill(-proc.pid, signal);
      else proc.kill(signal);
    } catch {
      try { proc.kill(signal); } catch {}
    }
  };
  kill('SIGTERM');
  const timer = setTimeout(() => { if (!proc.killed) kill('SIGKILL'); }, 1000);
  if (timer.unref) timer.unref();
}

function isolatedEnv(extra) {
  const env = { ...process.env, ...(extra || {}) };
  for (const key of ['TASKFLOW_LLM_KEY', 'ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'DEEPSEEK_API_KEY']) {
    if (!extra || !Object.prototype.hasOwnProperty.call(extra, key)) delete env[key];
  }
  if (!extra || !Object.prototype.hasOwnProperty.call(extra, 'ELECTRON_RUN_AS_NODE')) delete env.ELECTRON_RUN_AS_NODE;
  return env;
}

function runCommand({ cmd, args = [], cwd, env, timeoutMs = 90000, signal, onOutput, registerCleanup, sandbox, maxOutputBytes = 100000, captureOutput = false }) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) { reject(signal.reason || new Error('工作已取消')); return; }
    let command;
    try { command = sandbox ? containerCommand(cmd, args, cwd, sandbox) : { cmd, args, cwd, sandboxed: false }; }
    catch (error) { reject(error); return; }
    const capturePath = captureOutput ? path.join(os.tmpdir(), `taskflow-output-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.log`) : null;
    const captureFd = capturePath ? fs.openSync(capturePath, 'w') : null;
    const proc = spawn(command.cmd, command.args, {
      cwd,
      env: isolatedEnv(env),
      shell: process.platform === 'win32' && !command.sandboxed,
      detached: process.platform !== 'win32',
      stdio: ['ignore', captureFd === null ? 'pipe' : captureFd, 'pipe'],
    });
    if (captureFd !== null) fs.closeSync(captureFd);
    let output = command.warning ? `[sandbox] ${command.warning}\n` : '';
    let settled = false;
    const cleanupRegistration = registerCleanup ? registerCleanup(() => terminate(proc)) : () => {};
    const finish = (err, result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanupRegistration();
      if (signal) signal.removeEventListener('abort', onAbort);
      if (capturePath) { try { fs.unlinkSync(capturePath); } catch {} }
      if (err) reject(err); else resolve(result);
    };
    const collect = (chunk) => {
      const text = String(chunk);
      output = (output + text).slice(-Math.max(1000, maxOutputBytes));
      if (onOutput) onOutput(text);
    };
    const onAbort = () => { terminate(proc); finish(signal.reason || new Error('工作已取消')); };
    if (proc.stdout) proc.stdout.on('data', collect);
    proc.stderr.on('data', collect);
    proc.on('error', (error) => finish(error));
    // close 在 stdout/stderr 管道全部排空后触发；exit 可能早于剩余大块 JSON 被读取。
    proc.on('close', (code, exitSignal) => {
      if (capturePath) {
        try {
          const captured = fs.readFileSync(capturePath, 'utf8');
          if (captured) output = captured;
        } catch {}
      }
      finish(null, { code, signal: exitSignal, output });
    });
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
