const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { generateSpec, generateTests, callLLM, callLLMWithRecovery, setProgressHandler, assertCompleteOutput, settingsForOperation, normalizeImage, openAIUserContent, anthropicUserContent } = require('../modules/ai/llm');
const { resolveCapabilities, compactText } = require('../modules/ai/model-capabilities');

test('阶段模型路由按操作类型选择独立模型', () => {
  const settings = { model: 'default', stageModels: { analysis: 'analysis-model', design: 'design-model', designVision: 'vision-model', code: 'code-model', test: 'test-model', review: 'review-model' } };
  assert.equal(settingsForOperation(settings, '规格生成').model, 'analysis-model');
  assert.equal(settingsForOperation(settings, 'OpenPencil 页面构建 · 首页').model, 'design-model');
  assert.equal(settingsForOperation(settings, 'OpenPencil 视觉评审 · 首页').model, 'vision-model');
  assert.equal(settingsForOperation(settings, '前端 CSS').model, 'code-model');
  assert.equal(settingsForOperation(settings, 'AI Test · 结构化测试生成').model, 'test-model');
  assert.equal(settingsForOperation(settings, 'AI Review · 安全').model, 'review-model');
  assert.equal(settingsForOperation({ provider: 'deepseek', model: 'deepseek-v4-flash', stageModels: { design: 'deepseek-v4-flash' } }, 'OpenPencil 视觉复验 · 首页').model, 'deepseek-v4-flash-vision-exp');
  assert.equal(settingsForOperation({ provider: 'mimo', model: 'mimo-v2.5-pro', stageModels: { design: 'mimo-v2.5-pro' } }, 'OpenPencil 视觉复验 · 首页').model, 'mimo-v2.5');
});

function response(content, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => content,
    json: async () => ({ choices: [{ message: { content } }], usage: { prompt_tokens: 2, completion_tokens: 3 } }),
  };
}

function completion(content, finishReason = 'stop') {
  return {
    ok: true, status: 200, text: async () => content,
    json: async () => ({ choices: [{ message: { content }, finish_reason: finishReason }], usage: { prompt_tokens: 2, completion_tokens: 3 } }),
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

test('长度截断或只有推理内容时拒绝作为有效生成结果', () => {
  assert.throws(() => assertCompleteOutput('', 'length', 8191), (error) => error.code === 'LLM_OUTPUT_TRUNCATED' && /全部消耗在推理/.test(error.message));
  assert.throws(() => assertCompleteOutput('', 'stop', 2048), (error) => error.code === 'LLM_EMPTY_OUTPUT' && /只返回推理內容/.test(error.message));
  assert.equal(assertCompleteOutput('final answer', 'stop'), 'final answer');
});

test('代码生成请求显式关闭 DeepSeek thinking 并使用完整输出预算', async () => {
  const originalFetch = global.fetch;
  let body;
  global.fetch = async (_url, options) => {
    body = JSON.parse(options.body);
    return response('{"files":{"server.js":"ok"}}');
  };
  try {
    await callLLM({ system: 's', user: 'u' }, { provider: 'deepseek', model: 'm', baseUrl: 'http://llm.test', apiKey: 'secret' }, { operation: 'AI Coding · 后端骨架', codeGeneration: true, responseFormat: 'json' });
    assert.equal(body.max_tokens, 16384);
    assert.deepEqual(body.response_format, { type: 'json_object' });
    assert.deepEqual(body.thinking, { type: 'disabled' });
  } finally {
    global.fetch = originalFetch;
  }
});

test('代码批次可以使用独立输出预算', async () => {
  const originalFetch = global.fetch;
  let body;
  global.fetch = async (_url, options) => {
    body = JSON.parse(options.body);
    return response('body{}');
  };
  try {
    await callLLM({ system: 'css', user: 'html' }, { provider: 'deepseek', model: 'm', baseUrl: 'http://llm.test', apiKey: 'secret' }, { operation: 'AI Coding · 前端 CSS', codeGeneration: true, responseFormat: 'text', maxTokens: 7000, timeoutMs: 180000 });
    assert.equal(body.max_tokens, 7000);
    assert.equal(body.response_format, undefined);
    assert.deepEqual(body.thinking, { type: 'disabled' });
  } finally {
    global.fetch = originalFetch;
  }
});

test('AI Test 结构化生成关闭推理并限制单次输出预算', async () => {
  const originalFetch = global.fetch;
  let body;
  global.fetch = async (_url, options) => {
    body = JSON.parse(options.body);
    return response('{"files":{"api.test.js":"const test = require(\\"node:test\\");"}}');
  };
  try {
    const result = await generateTests({ spec: { techStack: { selected: 'custom' }, apiContracts: [] }, files: [] }, { provider: 'deepseek', model: 'deepseek-v4-flash', baseUrl: 'http://llm.test', apiKey: 'secret' }, {});
    assert.ok(result.files['api.test.js']);
    assert.equal(body.max_tokens, 12000);
    assert.deepEqual(body.response_format, { type: 'json_object' });
    assert.deepEqual(body.thinking, { type: 'disabled' });
  } finally {
    global.fetch = originalFetch;
  }
});

test('截断后自动缩小上下文并重试当前任务', async () => {
  const originalFetch = global.fetch;
  const events = [];
  const bodies = [];
  let calls = 0;
  global.fetch = async (_url, options) => {
    bodies.push(JSON.parse(options.body));
    calls++;
    return calls === 1 ? completion('partial css', 'length') : completion('body{color:red}', 'stop');
  };
  setProgressHandler((event) => events.push(event));
  try {
    const output = await callLLMWithRecovery({ system: 'CSS', user: 'x'.repeat(50000) }, { provider: 'deepseek', model: 'deepseek-v4-flash', baseUrl: 'http://llm.test', apiKey: 'secret' }, { operation: 'CSS task', codeGeneration: true, maxTokens: 3500 });
    assert.equal(output, 'body{color:red}');
    assert.equal(calls, 2);
    assert.ok(bodies[1].messages[1].content.length <= 30100);
    assert.ok(events.some((event) => event.type === 'llm_recovery' && event.code === 'LLM_OUTPUT_TRUNCATED'));
  } finally {
    global.fetch = originalFetch;
    setProgressHandler(null);
  }
});

test('AbortError 被分类为超时并自动恢复', async () => {
  const originalFetch = global.fetch;
  let calls = 0;
  global.fetch = async () => {
    calls++;
    if (calls === 1) { const error = new Error('aborted'); error.name = 'AbortError'; throw error; }
    return completion('{"files":{"a.js":"ok"}}');
  };
  try {
    const output = await callLLMWithRecovery({ system: 's', user: 'u' }, { provider: 'openai', model: 'm', baseUrl: 'http://llm.test', apiKey: 'secret' }, { operation: 'timeout task', responseFormat: 'json' });
    assert.match(output, /a\.js/);
    assert.equal(calls, 2);
  } finally { global.fetch = originalFetch; }
});

test('瞬时 fetch 连接失败会有限重试，而不是直接终止整个阶段', async () => {
  const originalFetch = global.fetch;
  let calls = 0;
  global.fetch = async () => {
    calls++;
    if (calls === 1) throw new TypeError('fetch failed');
    return completion('{"ok":true}');
  };
  try {
    const output = await callLLMWithRecovery({ system: 's', user: 'u' }, { provider: 'openai', model: 'm', baseUrl: 'http://llm.test', apiKey: 'secret' }, { operation: 'network task', responseFormat: 'json', retryDelayMs: 0 });
    assert.equal(output, '{"ok":true}');
    assert.equal(calls, 2);
  } finally { global.fetch = originalFetch; }
});

test('模型能力区分 1M 上下文和建议单次输出', () => {
  const capability = resolveCapabilities('deepseek', 'deepseek-v4-flash');
  assert.equal(capability.contextWindow, 1000000);
  assert.equal(capability.maxOutput, 384000);
  assert.equal(capability.recommendedOutput, 8000);
  assert.ok(compactText('x'.repeat(50000), 10000).length < 11000);
});

test('MiMo 使用官方 Chat 参数、API Key 鉴权与思考开关', async () => {
  const originalFetch = global.fetch;
  let requestBody;
  let requestHeaders;
  global.fetch = async (_url, options) => {
    requestBody = JSON.parse(options.body);
    requestHeaders = options.headers;
    return completion('{"files":{"index.js":"ok"}}');
  };
  try {
    await callLLM({ system: 's', user: 'u' }, { provider: 'mimo', model: 'mimo-v2.5-pro', baseUrl: 'http://llm.test', apiKey: 'secret', temperature: 2 }, { operation: 'AI Coding · 前端 JavaScript', codeGeneration: true, responseFormat: 'json' });
    assert.equal(requestBody.max_completion_tokens, 16384);
    assert.equal(requestBody.max_tokens, undefined);
    assert.equal(requestBody.temperature, 1.5);
    assert.deepEqual(requestBody.thinking, { type: 'disabled' });
    assert.equal(requestHeaders['api-key'], 'secret');
    assert.equal(requestHeaders.authorization, undefined);
  } finally { global.fetch = originalFetch; }
});

test('视觉输入按 OpenAI 与 Anthropic 协议编码，并支持 DeepSeek Vision 实验模型', async () => {
  const image = normalizeImage('data:image/png;base64,YWJj\n');
  assert.equal(openAIUserContent('检查', [image])[1].type, 'image_url');
  assert.equal(anthropicUserContent('检查', [image])[1].source.media_type, 'image/png');
  assert.equal(resolveCapabilities('openai', 'gpt-4o').supportsVision, true);
  assert.equal(resolveCapabilities('anthropic', 'claude-sonnet-4').supportsVision, true);
  assert.equal(resolveCapabilities('deepseek', 'deepseek-v4-flash').supportsVision, false);
  assert.equal(resolveCapabilities('deepseek', 'deepseek-v4-flash-vision-exp').supportsVision, true);
  assert.equal(resolveCapabilities('deepseek', 'deepseek-v4-flash').supportsTools, true);
  assert.equal(resolveCapabilities('mimo', 'mimo-v2.5').supportsVision, true);
  assert.equal(resolveCapabilities('mimo', 'mimo-v2.5-pro').supportsVision, false);
  assert.equal(resolveCapabilities('mimo', 'mimo-v2.5-pro').contextWindow, 1000000);
  assert.equal(resolveCapabilities('mimo', 'mimo-v2.5-pro').maxOutput, 131072);
  await assert.rejects(callLLM({ system: 's', user: 'u' }, { provider: 'deepseek', model: 'deepseek-v4-flash', apiKey: 'secret' }, { operation: '普通图片调用', images: ['data:image/png;base64,YWJj'] }), (error) => error.code === 'LLM_VISION_UNSUPPORTED');

  const originalFetch = global.fetch;
  let requestBody;
  global.fetch = async (_url, options) => {
    requestBody = JSON.parse(options.body);
    return completion('{"score":90,"decision":"pass"}');
  };
  try {
    await callLLM({ system: 's', user: '检查' }, { provider: 'deepseek', model: 'deepseek-v4-flash-vision-exp', baseUrl: 'http://llm.test', apiKey: 'secret' }, { operation: 'OpenPencil 视觉评审', responseFormat: 'json', images: ['data:image/png;base64,YWJj'] });
    assert.equal(requestBody.messages[1].content[1].type, 'image_url');
    assert.equal(requestBody.messages[1].content[1].image_url.detail, 'high');
  } finally { global.fetch = originalFetch; }
});
