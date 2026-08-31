const DEFAULT = { contextWindow: 128000, maxOutput: 16384, recommendedOutput: 8192, supportsJsonMode: true, supportsThinkingToggle: false, supportsVision: false, supportsTools: false };

const PROVIDERS = {
  openai: { ...DEFAULT, contextWindow: 128000, recommendedOutput: 12000, supportsVision: true, supportsTools: true },
  deepseek: { ...DEFAULT, contextWindow: 128000, maxOutput: 32768, recommendedOutput: 12000, supportsThinkingToggle: true, supportsTools: true },
  glm: { ...DEFAULT, contextWindow: 128000, recommendedOutput: 8000 },
  kimi: { ...DEFAULT, contextWindow: 128000, recommendedOutput: 8000 },
  mimo: { ...DEFAULT, contextWindow: 1000000, maxOutput: 131072, recommendedOutput: 12000, supportsThinkingToggle: true, supportsTools: true },
  anthropic: { ...DEFAULT, contextWindow: 200000, maxOutput: 32000, recommendedOutput: 12000, supportsJsonMode: false, supportsVision: true, supportsTools: true },
};

function resolveCapabilities(provider, model) {
  const providerName = String(provider || '').toLowerCase();
  const base = { ...(PROVIDERS[providerName] || DEFAULT) };
  const name = String(model || '').toLowerCase();
  // 1M 是上下文容量，不等于建议单次输出量；仍使用保守的工程生成预算。
  if (name.includes('deepseek-v4')) Object.assign(base, { contextWindow: 1000000, maxOutput: 384000, recommendedOutput: 12000, supportsThinkingToggle: true });
  if (name.includes('flash')) base.recommendedOutput = Math.min(base.recommendedOutput, 8000);
  if (providerName === 'deepseek' && /(?:^|[-_.])vision(?:[-_.]|$)|(?:^|[-_.])vl(?:[-_.]|$)/i.test(name)) base.supportsVision = true;
  if (providerName === 'mimo') {
    // mimo-v2.5 是原生多模态模型；mimo-v2.5-pro 当前仅支持文本输入。
    base.supportsVision = name === 'mimo-v2.5';
    if (name === 'mimo-v2.5-pro') base.recommendedOutput = 16000;
  }
  if (['glm', 'kimi'].includes(providerName)) {
    base.supportsVision = /vision|\bvl\b|4v|k1\.5|k2\.5/i.test(name);
    base.supportsTools = /tool|agent|glm-4|kimi-k2/i.test(name);
  }
  return base;
}

function compactText(text, maxChars) {
  const value = String(text || '');
  if (value.length <= maxChars) return value;
  const head = Math.floor(maxChars * 0.65);
  const tail = maxChars - head;
  return `${value.slice(0, head)}\n\n[中间上下文已在恢复重试中省略]\n\n${value.slice(-tail)}`;
}

function recoveryDirective(code, responseFormat) {
  const format = responseFormat === 'json' ? '返回一个完整、可解析的 JSON 对象' : '返回完整且可直接写入的代码';
  if (code === 'LLM_OUTPUT_TRUNCATED') return `上次输出达到上限。请显著缩短实现，只处理当前任务，不重复说明，${format}。`;
  if (code === 'LLM_TIMEOUT') return `上次请求超时。请减少冗余和实现规模，只处理当前任务，${format}。`;
  return `上次没有产生有效最终内容。关闭长篇推理，直接${format}。`;
}

module.exports = { DEFAULT, PROVIDERS, resolveCapabilities, compactText, recoveryDirective };
