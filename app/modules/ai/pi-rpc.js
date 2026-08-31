const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { PRESETS } = require('./llm');
const { resolveCapabilities } = require('./model-capabilities');
const { resolvePiRuntime } = require('./pi-runtime');

// pi 可執行檔:打包版可指到內建 pi,否則用 PATH 上的 pi(需系統 Node >= 22.19)
function piRuntime() { return resolvePiRuntime({ resourcesPath: process.resourcesPath }); }

// 隔離用:為 TaskFlow 建乾淨 pi 設定目錄(不載入用戶個人 packages)
// 返回 agentDir 路徑
function ensureAgentDir(userData, settings) {
  const dir = path.join(userData, 'pi-agent');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'settings.json'), '{}');   // 空設定 → 不載入 packages
  const s = settings || {};
  const provider = String(s.provider || 'openai').toLowerCase();
  const preset = PRESETS[provider] || PRESETS.openai;
  const model = s.model || preset.model;
  const capabilities = resolveCapabilities(provider, model);
  let models = {};
  if (provider !== 'anthropic') {   // anthropic 用 pi 內建 + env key
    models = {
      providers: {
        [provider]: {
          baseUrl: s.baseUrl || preset.baseUrl,
          api: 'openai-completions',
          apiKey: '$TASKFLOW_LLM_KEY',
          models: [{ id: model, name: model, contextWindow: capabilities.contextWindow, maxTokens: capabilities.maxOutput }],
        },
      },
    };
  }
  fs.writeFileSync(path.join(dir, 'models.json'), JSON.stringify(models, null, 2));
  return dir;
}

// pi --mode rpc 子進程 client(JSONL over stdio)
// 用法: const pi = startPi({ cwd, provider, model, apiKey, agentDir, onEvent }); await pi.prompt(text); pi.dispose();
function startPi({ cwd, provider, model, apiKey, agentDir, onEvent, authorizeEvent, timeoutMs = 300000, signal, registerCleanup }) {
  const runtime = piRuntime();
  const args = [...runtime.prefixArgs, '--mode', 'rpc', '--no-session'];
  if (provider) args.push('--provider', provider);
  if (model) args.push('--model', model);
  const env = { ...process.env };
  if (agentDir) env.PI_CODING_AGENT_DIR = agentDir;
  if (apiKey) { env.TASKFLOW_LLM_KEY = apiKey; env.ANTHROPIC_API_KEY = apiKey; }
  const child = spawn(runtime.bin, args, { cwd: cwd || process.cwd(), stdio: ['pipe', 'pipe', 'pipe'], env });

  let buf = '';
  let pending = null;   // { resolve, reject, text, timer }
  let exited = false;

  function rejectPending(err) {
    if (pending) { const p = pending; pending = null; clearTimeout(p.timer); p.reject(err); }
  }

  function handle(ev) {
    if (authorizeEvent && ev && ev.type === 'tool_execution_start') {
      try {
        const decision = authorizeEvent(ev);
        if (decision === false || (decision && decision.allowed === false)) {
          const reason = decision && decision.reason ? decision.reason : '工具操作未获授权';
          const error = new Error(`Agent 安全门禁：${reason}`);
          error.code = 'AGENT_SECURITY_DENIED';
          rejectPending(error);
          try { child.kill(); } catch {}
          exited = true;
          return;
        }
      } catch (error) {
        rejectPending(error);
        try { child.kill(); } catch {}
        exited = true;
        return;
      }
    }
    if (onEvent) { try { onEvent(ev); } catch {} }
    if (!pending) return;
    if (ev.type === 'message_update' && ev.assistantMessageEvent && ev.assistantMessageEvent.type === 'text_delta') {
      pending.text += ev.assistantMessageEvent.delta;
    }
    if (ev.type === 'agent_settled') {
      const p = pending; pending = null;
      clearTimeout(p.timer);
      p.resolve({ text: p.text });
    }
  }

  child.stdout.on('data', (d) => {
    buf += d.toString();
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).replace(/\r$/, ''); buf = buf.slice(i + 1);
      if (!line.trim()) continue;
      let ev; try { ev = JSON.parse(line); } catch { continue; }
      handle(ev);
    }
  });
  child.stderr.on('data', () => {});
  child.on('error', (e) => { exited = true; rejectPending(e); });
  child.on('exit', (code) => { exited = true; rejectPending(new Error('pi 進程已退出 code=' + code)); });
  const cancel = () => {
    rejectPending(signal && signal.reason ? signal.reason : new Error('工作已取消'));
    try { child.kill(); } catch {}
  };
  if (signal) signal.addEventListener('abort', cancel, { once: true });
  const unregister = registerCleanup ? registerCleanup(cancel) : () => {};

  return {
    prompt(text) {
      if (exited) return Promise.reject(new Error('pi 進程未運行'));
      if (pending) return Promise.reject(new Error('pi 已有進行中的 prompt'));
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          if (pending) { const p = pending; pending = null; p.reject(new Error(`pi 逾時(${timeoutMs}ms)`)); }
        }, timeoutMs);
        pending = { resolve, reject, text: '', timer };
        try { child.stdin.write(JSON.stringify({ type: 'prompt', message: text }) + '\n'); }
        catch (e) { const p = pending; pending = null; clearTimeout(p.timer); p.reject(e); }
      });
    },
    dispose() {
      unregister();
      if (signal) signal.removeEventListener('abort', cancel);
      rejectPending(new Error('pi 已停止'));
      try { child.stdin.end(); } catch {}
      setTimeout(() => { try { child.kill(); } catch {} }, 300);
    },
  };
}

module.exports = { startPi, ensureAgentDir, piRuntime };
