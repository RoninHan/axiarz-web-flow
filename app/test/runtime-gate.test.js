const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { nodeManifestCheck, runtimeGate } = require('../modules/testing/runtime-gate');

function tempDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'tf-runtime-gate-')); }

test('Node 可运行性门禁拒绝无 start 脚本的依赖清单', () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ dependencies: { express: '*' } }));
  const result = nodeManifestCheck(dir);
  assert.equal(result.ok, false);
  assert.ok(result.issues.includes('package.json 缺少 scripts.start'));
});

test('依赖清单失败时不会执行安装或启动', async () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'package.json'), '{bad json');
  let calls = 0;
  const result = await runtimeGate(dir, { lang: 'fullstack-js' }, { runCommand: async () => { calls += 1; return { code: 0, output: '' }; } });
  assert.equal(result.ok, false);
  assert.equal(calls, 0);
  assert.match(result.issues.join('\n'), /package\.json 無法解析/);
});

test('完整 Node 项目通过依赖、建置与真实 HTTP 启动探测', async () => {
  const dir = tempDir();
  fs.mkdirSync(path.join(dir, 'node_modules'));
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ scripts: { start: 'node server.js' }, dependencies: {} }));
  fs.writeFileSync(path.join(dir, 'server.js'), [
    "const http = require('http');",
    "const port = Number(process.env.PORT);",
    "http.createServer((req,res)=>{if(req.url==='/api/health'){res.setHeader('content-type','application/json');res.end('{\"ok\":true}');return}res.end('ok')}).listen(port, '127.0.0.1');",
  ].join('\n'));
  const result = await runtimeGate(dir, { lang: 'fullstack-js' }, { spec: { apiContracts: [{ method: 'GET', path: '/api/health' }] } });
  assert.equal(result.ok, true, `${result.issues.join(';')}\n${result.logs}`);
  assert.deepEqual(result.steps.map((step) => [step.name, step.ok]), [
    ['依賴清單', true],
    ['依賴安裝', true],
    ['建置', true],
    ['啟動探測', true],
    ['核心 API', true],
  ]);
  assert.match(result.steps.at(-1).output, /PASS GET \/api\/health → 200/);
});

test('服务可启动但规格 API 不存在时门禁失败', async () => {
  const dir = tempDir();
  fs.mkdirSync(path.join(dir, 'node_modules'));
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ scripts: { start: 'node server.js' }, dependencies: {} }));
  fs.writeFileSync(path.join(dir, 'server.js'), "require('http').createServer((req,res)=>{res.statusCode=req.url==='/'?200:404;res.end('x')}).listen(Number(process.env.PORT),'127.0.0.1')");
  const result = await runtimeGate(dir, { lang: 'fullstack-js' }, { spec: { apiContracts: [{ method: 'GET', path: '/api/missing' }] } });
  assert.equal(result.ok, false);
  assert.ok(result.issues.includes('核心 API 冒煙失敗'));
  assert.match(result.steps.at(-1).output, /FAIL GET \/api\/missing → 404/);
});
