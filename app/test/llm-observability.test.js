const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { generateSpec, callLLM, setProgressHandler } = require('../services/llm');

function response(content, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => content,
    json: async () => ({ choices: [{ message: { content } }], usage: { prompt_tokens: 2, completion_tokens: 3 } }),
  };
}

test('规格非法 JSON 会留档、显示事件并自动修复', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-llm-observe-'));
  const events = [];
  const originalFetch = global.fetch;
  let calls = 0;
  const bodies = [];
  global.fetch = async (_url, options) => {
    calls++;
    bodies.push(JSON.parse(options.body));
    return calls === 1 ? response('抱歉，本次没有输出 JSON') : response('{"features":[],"dataModels":[],"apiContracts":[],"techStack":{},"deployment":{}}');
  };
  setProgressHandler((event) => events.push(event));
  try {
    const spec = await generateSpec('真实需求', { provider: 'deepseek', model: 'test-model', baseUrl: 'http://llm.test', apiKey: 'secret' }, { dir });
    assert.equal(calls, 2);
    assert.deepEqual(bodies[0].response_format, { type: 'json_object' });
    assert.deepEqual(bodies[0].thinking, { type: 'disabled' });
    assert.equal(bodies[0].max_tokens, 16384);
    assert.deepEqual(spec.features, []);
    assert.equal(fs.readdirSync(path.join(dir, '.taskflow', 'prompts')).length, 2);
    assert.equal(fs.readdirSync(path.join(dir, '.taskflow', 'llm-failures')).length, 1);
    assert.ok(events.some((event) => event.type === 'llm_parse_error'));
    assert.ok(events.some((event) => event.type === 'llm_request_start' && event.model === 'test-model'));
    assert.ok(events.some((event) => event.type === 'llm_response' && event.status === 200));
    assert.equal(JSON.stringify(events).includes('secret'), false);
  } finally {
    global.fetch = originalFetch;
    setProgressHandler(null);
  }
});

test('LLM HTTP 错误产生可展示的失败事件', async () => {
  const events = [];
  const originalFetch = global.fetch;
  global.fetch = async () => response('rate limited', 429);
  setProgressHandler((event) => events.push(event));
  try {
    await assert.rejects(callLLM({ system: 's', user: 'u' }, { provider: 'openai', model: 'm', baseUrl: 'http://llm.test', apiKey: 'secret' }, { operation: '测试调用' }), /429/);
    assert.ok(events.some((event) => event.type === 'llm_error' && /429/.test(event.message)));
  } finally {
    global.fetch = originalFetch;
    setProgressHandler(null);
  }
});
