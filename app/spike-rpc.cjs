// P0 spike: pi --mode rpc 子進程方案(避開 Electron 內嵌 undici 衝突)
// 用法: node spike-rpc.cjs  或  npx electron spike-rpc.cjs
const { spawn } = require('child_process');
const t0 = Date.now();

function runRpc() {
  return new Promise((resolve, reject) => {
    const child = spawn('pi', ['--mode', 'rpc', '--no-session', '--provider', 'deepseek', '--model', 'deepseek-v4-flash'], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    let buf = '';
    let firstTokenAt = 0;
    let text = '';
    const eventStats = {};
    let settled = false;
    let promptAccepted = false;

    const timer = setTimeout(() => { cleanup('TIMEOUT'); }, 60000);

    function cleanup(reason) {
      clearTimeout(timer);
      try { child.stdin.end(); } catch {}
      setTimeout(() => { try { child.kill(); } catch {} }, 500);
      resolve({ reason, text, eventStats, firstTokenAt, total: Date.now() - t0, promptAccepted });
    }

    child.stdout.on('data', (d) => {
      buf += d.toString();
      let idx;
      while ((idx = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, idx).replace(/\r$/, '');
        buf = buf.slice(idx + 1);
        if (!line.trim()) continue;
        let ev;
        try { ev = JSON.parse(line); } catch { continue; }
        eventStats[ev.type] = (eventStats[ev.type] || 0) + 1;
        if (ev.type === 'response' && ev.command === 'prompt') promptAccepted = true;
        if (ev.type === 'message_update' && ev.assistantMessageEvent && ev.assistantMessageEvent.type === 'text_delta') {
          if (!firstTokenAt) firstTokenAt = Date.now() - t0;
          text += ev.assistantMessageEvent.delta;
        }
        if (ev.type === 'agent_settled' && !settled) {
          settled = true;
          cleanup('agent_settled');
        }
      }
    });

    child.stderr.on('data', (d) => { /* 忽略 pi 的 stderr 噪音 */ });

    child.on('error', (e) => { clearTimeout(timer); reject(e); });

    // 等進程啟動後發 prompt
    setTimeout(() => {
      child.stdin.write(JSON.stringify({ id: 'req-1', type: 'prompt', message: '只回覆兩個字:OK' }) + '\n');
    }, 800);
  });
}

if (process.versions && process.versions.electron) {
  const { app } = require('electron');
  app.whenReady().then(() => runRpc().then((r) => {
    console.log(`[1] exit reason=${r.reason}, total=${r.total}ms, firstToken=${r.firstTokenAt}ms, promptAccepted=${r.promptAccepted}`);
    console.log(`[2] reply=${JSON.stringify(r.text)}`);
    console.log(`[3] events=`, r.eventStats);
    console.log('[4] SPIKE_RPC_OK');
    app.exit(0);
  }).catch((e) => { console.error('[SPIKE_FAIL]', e); app.exit(1); }));
} else {
  runRpc().then((r) => {
    console.log(`[1] exit reason=${r.reason}, total=${r.total}ms, firstToken=${r.firstTokenAt}ms, promptAccepted=${r.promptAccepted}`);
    console.log(`[2] reply=${JSON.stringify(r.text)}`);
    console.log(`[3] events=`, r.eventStats);
    console.log('[4] SPIKE_RPC_OK');
    process.exit(0);
  }).catch((e) => { console.error('[SPIKE_FAIL]', e); process.exit(1); });
}
