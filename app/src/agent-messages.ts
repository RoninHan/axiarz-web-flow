function cleanLabel(value?: string) {
  return String(value || '模型任务')
    .replace(/taskflow[-_]/gi, '')
    .replace(/[-_]agent/gi, ' Agent')
    .replace(/[-_]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseObject(text?: string): Record<string, unknown> | null {
  const source = String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  if (!source.startsWith('{') || !source.endsWith('}')) return null;
  try {
    const value = JSON.parse(source);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

function countArray(value: unknown) {
  return Array.isArray(value) ? value.length : 0;
}

export function describeModelOutput(operation?: string, text?: string, truncated = false) {
  const label = cleanLabel(operation);
  const value = parseObject(text);
  const suffix = truncated ? ' · 完整结果已保存' : '';
  if (!value) return `✓ ${label}结果已生成${suffix}`;

  const operations = countArray(value.operations);
  const tasks = countArray(value.tasks);
  const findings = countArray(value.findings);
  const files = countArray(value.files) || (value.files && typeof value.files === 'object' ? Object.keys(value.files).length : 0);
  const screens = countArray(value.screens) || countArray(value.pages);
  const details = [
    operations ? `${operations} 个文件操作` : '',
    tasks ? `${tasks} 项任务` : '',
    findings ? `${findings} 个发现` : '',
    files ? `${files} 个文件` : '',
    screens ? `${screens} 个页面` : '',
  ].filter(Boolean);
  return `✓ ${label}结果已生成${details.length ? ` · ${details.join(' · ')}` : ''}${suffix}`;
}

export function promptSavedMessage(operation?: string) {
  return `📝 ${cleanLabel(operation)} Prompt 资产已保存 · 可在 Prompt 资产中查看技术详情`;
}

// 旧工作区可能已经持久化了完整 Prompt/JSON；展示时降级为面向用户的摘要。
export function sanitizeAgentMessage(text: string) {
  const value = String(text || '');
  if (/^📝[\s\S]+已保存：/.test(value) && /\n\nSystem:\n/.test(value)) {
    const operation = value.match(/^📝\s*(.+?)\s*已保存：/)?.[1];
    return promptSavedMessage(operation);
  }
  if (/^输出（/.test(value)) {
    const operation = value.match(/^输出（(.+?)(?:，界面仅预览前 \d+ 字符)?）：/)?.[1];
    const body = value.replace(/^输出（[^\n]+）：\s*/, '').replace(/\n\n完整输出：[\s\S]*$/, '').trim();
    return describeModelOutput(operation, body, value.includes('界面仅预览'));
  }
  return value;
}
