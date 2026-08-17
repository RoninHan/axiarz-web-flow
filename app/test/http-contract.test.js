const test = require('node:test');
const assert = require('node:assert/strict');
const { probeContracts, requestBody } = require('../services/http-contract');

test('HTTP 契約逐端點驗證狀態碼與響應欄位', async () => {
  const spec = { apiContracts: [{ method: 'GET', path: '/api/items', response: { 200: { items: 'array' } } }] };
  const fetchImpl = async () => new Response(JSON.stringify({ items: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
  const report = await probeContracts('http://app.test', spec, { fetchImpl });
  assert.equal(report.pass, 1);
  assert.equal(report.fail, 0);
});

test('HTTP 契約报告不符合的状态码', async () => {
  const spec = { apiContracts: [{ method: 'POST', path: '/api/items', response: { 201: { id: 'string' } } }] };
  const fetchImpl = async () => new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
  const report = await probeContracts('http://app.test', spec, { fetchImpl });
  assert.equal(report.fail, 1);
  assert.match(report.results[0].issues.join(' '), /狀態碼 200/);
});

test('HTTP 契約报告缺失的响应字段', async () => {
  const spec = { apiContracts: [{ method: 'POST', path: '/api/items', response: { 201: { id: 'string' } } }] };
  const fetchImpl = async () => new Response('{}', { status: 201, headers: { 'content-type': 'application/json' } });
  const report = await probeContracts('http://app.test', spec, { fetchImpl });
  assert.equal(report.fail, 1);
  assert.match(report.results[0].issues.join(' '), /缺少欄位 id/);
});

test('请求 schema 生成最小可发送样例', () => {
  assert.deepEqual(requestBody({ request: { body: { email: 'string', active: 'boolean', count: 'integer' } } }), {
    email: 'test@example.com', active: true, count: 1,
  });
});

test('认证编排提取 Token、注入 Authorization 并验证未授权场景', async () => {
  const calls = [];
  const spec = { apiContracts: [
    { method: 'GET', path: '/api/projects/:projectId', auth: 'member', response: { 200: { id: 'string' }, 401: { error: 'string' } } },
    { method: 'POST', path: '/api/auth/login', auth: 'none', request: { email: 'string', password: 'string' }, response: { 200: { token: 'string' }, 401: { error: 'string' } } },
    { method: 'POST', path: '/api/auth/register', auth: 'none', request: { email: 'string', password: 'string' }, response: { 201: { id: 'string' } } },
    { method: 'POST', path: '/api/projects', auth: 'member', request: { name: 'string' }, response: { 201: { id: 'string' }, 401: { error: 'string' } } },
  ] };
  const json = (body, status) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    const pathname = new URL(url).pathname;
    if (pathname.endsWith('/register')) return json({ id: 'user-1' }, 201);
    if (pathname.endsWith('/login')) return json({ token: 'jwt-123' }, 200);
    if (!init.headers.authorization) return json({ error: 'unauthorized' }, 401);
    if (pathname === '/api/projects') return json({ id: 'project-42' }, 201);
    return json({ id: 'project-42' }, 200);
  };
  const report = await probeContracts('http://app.test', spec, { fetchImpl, credentials: { email: 'a@b.test', username: 'a', password: 'pw' } });
  assert.equal(report.fail, 0);
  assert.equal(report.auth.tokenCaptured, true);
  assert.equal(report.resources.projectId, 'project-42');
  assert.ok(calls.some((call) => call.url.endsWith('/api/projects/project-42') && call.init.headers.authorization === 'Bearer jwt-123'));
  assert.ok(report.results.some((result) => result.scenario === 'unauthorized' && result.status === 401));
});

test('角色矩阵验证 admin 放行、guest 401 与 member 403', async () => {
  const spec = { apiContracts: [{
    method: 'DELETE', path: '/api/admin/projects/:projectId', auth: 'admin',
    response: { 204: '', 401: { error: 'string' }, 403: { error: 'string' } },
  }] };
  const fetchImpl = async (_url, init) => {
    const auth = init.headers.authorization;
    if (!auth) return new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401, headers: { 'content-type': 'application/json' } });
    if (auth === 'Bearer member-token') return new Response(JSON.stringify({ error: 'forbidden' }), { status: 403, headers: { 'content-type': 'application/json' } });
    return new Response(null, { status: 204 });
  };
  const report = await probeContracts('http://app.test', spec, { actors: [
    { role: 'member', token: 'member-token', register: false },
    { role: 'admin', token: 'admin-token', register: false },
  ], fetchImpl });
  assert.equal(report.fail, 0);
  assert.deepEqual(report.results.map((result) => [result.scenario, result.actor, result.status]), [
    ['authorized', 'admin', 204], ['unauthorized', null, 401], ['forbidden', 'member', 403],
  ]);
});

test('跨租户矩阵禁止租户 B 读取租户 A 资源', async () => {
  const spec = { features: [{ name: 'multi-tenant projects' }], apiContracts: [
    { method: 'POST', path: '/api/projects', auth: 'member', request: { name: 'string' }, response: { 201: { id: 'string' }, 401: { error: 'string' } } },
    { method: 'GET', path: '/api/projects', auth: 'member', response: { 200: { items: 'array' }, 401: { error: 'string' } } },
    { method: 'GET', path: '/api/projects/:projectId', auth: 'member', response: { 200: { id: 'string' }, 401: { error: 'string' }, 404: { error: 'string' } } },
    { method: 'PATCH', path: '/api/projects/:projectId', auth: 'member', request: { name: 'string' }, response: { 200: { id: 'string' }, 401: { error: 'string' }, 404: { error: 'string' } } },
  ] };
  const json = (body, status) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const fetchImpl = async (url, init) => {
    const auth = init.headers.authorization;
    if (!auth) return json({ error: 'unauthorized' }, 401);
    const pathname = new URL(url).pathname;
    if (init.method === 'POST') return json({ id: 'tenant-a-project' }, 201);
    if (pathname === '/api/projects') return json({ items: auth === 'Bearer tenant-a-token' ? [{ id: 'tenant-a-project' }] : [] }, 200);
    if (auth === 'Bearer tenant-b-token' && pathname.endsWith('/tenant-a-project')) return json({ error: 'not found' }, 404);
    return json({ id: 'tenant-a-project' }, 200);
  };
  const report = await probeContracts('http://app.test', spec, { actors: [
    { role: 'member', tenantId: 'tenant-a', token: 'tenant-a-token', register: false },
    { role: 'member', tenantId: 'tenant-b', token: 'tenant-b-token', register: false },
  ], fetchImpl });
  assert.equal(report.fail, 0);
  const crossTenant = report.results.find((result) => result.scenario === 'cross_tenant_read');
  assert.equal(crossTenant.actor, 'member');
  assert.equal(crossTenant.tenantId, 'tenant-b');
  assert.equal(crossTenant.endpoint, '/api/projects/tenant-a-project');
  assert.equal(crossTenant.status, 404);
  assert.ok(report.results.some((result) => result.scenario.startsWith('cross_tenant_list') && result.ok));
  assert.ok(report.results.some((result) => result.scenario === 'cross_tenant_write' && result.status === 404));
});

test('跨租户列表检测其他租户资源泄漏', async () => {
  const spec = { features: [{ name: 'tenant workspace' }], apiContracts: [
    { method: 'POST', path: '/api/projects', auth: 'member', request: { name: 'string' }, response: { 201: { id: 'string' } } },
    { method: 'GET', path: '/api/projects', auth: 'member', response: { 200: { items: 'array' } } },
  ] };
  const json = (body, status) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const fetchImpl = async (_url, init) => init.method === 'POST'
    ? json({ id: 'tenant-a-secret' }, 201)
    : json({ items: [{ id: 'tenant-a-secret' }] }, 200);
  const report = await probeContracts('http://app.test', spec, { actors: [
    { role: 'member', tenantId: 'tenant-a', token: 'a', register: false },
    { role: 'member', tenantId: 'tenant-b', token: 'b', register: false },
  ], fetchImpl });
  const leaked = report.results.find((result) => result.scenario.startsWith('cross_tenant_list'));
  assert.equal(leaked.ok, false);
  assert.match(leaked.issues.join(' '), /列表洩漏其他租戶資源/);
});

test('分页列表扫描后续页并发现租户泄漏', async () => {
  const spec = { features: [{ name: 'tenant records' }], apiContracts: [
    { method: 'POST', path: '/api/records', auth: 'member', request: { name: 'string' }, response: { 201: { id: 'string' } } },
    { method: 'GET', path: '/api/records', auth: 'member', request: { query: { page: 'integer', limit: 'integer' } }, response: { 200: { items: 'array' } } },
  ] };
  const json = (body, status) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const fetchImpl = async (url, init) => {
    if (init.method === 'POST') return json({ id: 'tenant-a-record' }, 201);
    const page = new URL(url).searchParams.get('page');
    return json({ items: page === '2' ? [{ id: 'tenant-a-record' }] : [] }, 200);
  };
  const report = await probeContracts('http://app.test', spec, { actors: [
    { role: 'member', tenantId: 'tenant-a', token: 'a' }, { role: 'member', tenantId: 'tenant-b', token: 'b' },
  ], fetchImpl });
  const page2 = report.results.find((result) => result.scenario === 'cross_tenant_list_page_2');
  assert.equal(page2.ok, false);
  assert.match(page2.issues.join(' '), /列表洩漏/);
});

test('搜索与统计接口检测文本标记和正数聚合泄漏', async () => {
  const spec = { features: [{ name: 'multi-tenant analytics' }], apiContracts: [
    { method: 'POST', path: '/api/items', auth: 'member', request: { name: 'string' }, response: { 201: { id: 'string' } } },
    { method: 'GET', path: '/api/items/stats', auth: 'member', response: { 200: { total: 'integer' } } },
  ] };
  const json = (body, status) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const fetchImpl = async (_url, init) => init.method === 'POST' ? json({ id: 'item-a' }, 201) : json({ total: 1 }, 200);
  const report = await probeContracts('http://app.test', spec, { actors: [
    { role: 'member', tenantId: 'tenant-a', token: 'a' }, { role: 'member', tenantId: 'tenant-b', token: 'b' },
  ], fetchImpl });
  const aggregate = report.results.find((result) => result.scenario === 'cross_tenant_aggregate');
  assert.equal(aggregate.ok, false);
  assert.match(aggregate.issues.join(' '), /聚合結果疑似/);
});

test('cursor 分页追踪 nextCursor 并扫描后续页', async () => {
  const spec = { features: [{ name: 'tenant cursor feed' }], apiContracts: [
    { method: 'POST', path: '/api/events', auth: 'member', request: { title: 'string' }, response: { 201: { id: 'string' } } },
    { method: 'GET', path: '/api/events', auth: 'member', request: { query: { cursor: 'string', limit: 'integer' } }, response: { 200: { items: 'array' } } },
  ] };
  const json = (body, status) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const seen = [];
  const fetchImpl = async (url, init) => {
    if (init.method === 'POST') return json({ id: 'event-a' }, 201);
    const cursor = new URL(url).searchParams.get('cursor');
    seen.push(cursor);
    if (!cursor) return json({ items: [], nextCursor: 'cursor-2' }, 200);
    return json({ items: [{ id: 'event-a' }] }, 200);
  };
  const report = await probeContracts('http://app.test', spec, { actors: [
    { role: 'member', tenantId: 'tenant-a', token: 'a' }, { role: 'member', tenantId: 'tenant-b', token: 'b' },
  ], fetchImpl });
  assert.ok(seen.includes('cursor-2'));
  const second = report.results.find((result) => result.scenario === 'cross_tenant_list_cursor_2');
  assert.equal(second.ok, false);
  assert.match(second.issues.join(' '), /列表洩漏/);
});
