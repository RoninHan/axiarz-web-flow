const fs = require('fs');
const path = require('path');
const { writeBatchAtomic } = require('../../infrastructure/atomic-write');
const { resolveIn } = require('../../infrastructure/pathutil');

const ALLOWED_OPS = new Set(['create_file', 'replace_file', 'replace_block', 'append_block', 'delete_block']);
const PROTECTED_PREFIXES = ['.taskflow/', '.git/', 'node_modules/'];
const MAX_OPERATIONS = 20;
const MAX_CONTENT_CHARS = 120000;

function normalizePath(value) {
  const relative = String(value || '').replace(/\\/g, '/').replace(/^\.\//, '');
  if (!relative || path.isAbsolute(relative) || relative.split('/').includes('..')) throw new Error(`非法文件路径: ${value}`);
  if (PROTECTED_PREFIXES.some((prefix) => relative === prefix.slice(0, -1) || relative.startsWith(prefix))) throw new Error(`禁止修改受保护路径: ${relative}`);
  return relative;
}

function normalizeContent(value, relative, index) {
  if (typeof value === 'string') return value;
  // 部分模型会把 package.json 等 JSON 文件内容直接返回为结构化对象。
  // 对 JSON 文件做无损序列化，避免把有效内容误报为“缺少 content”；
  // 其他源码文件仍要求字符串，防止静默写入 [object Object]。
  if (relative.toLowerCase().endsWith('.json') && value !== null && typeof value === 'object') {
    return `${JSON.stringify(value, null, 2)}\n`;
  }
  throw new Error(`第 ${index + 1} 个操作缺少有效的字符串 content`);
}

function validatePlan(value) {
  if (!value || typeof value !== 'object' || !Array.isArray(value.operations)) throw new Error('操作响应必须包含 operations 数组');
  if (!value.operations.length) throw new Error('operations 不能为空');
  if (value.operations.length > MAX_OPERATIONS) throw new Error(`单轮操作不能超过 ${MAX_OPERATIONS} 个`);
  return {
    summary: String(value.summary || ''),
    operations: value.operations.map((operation, index) => {
      if (!operation || !ALLOWED_OPS.has(operation.op)) throw new Error(`第 ${index + 1} 个操作类型无效`);
      const normalized = { ...operation, path: normalizePath(operation.path) };
      if (['create_file', 'replace_file', 'append_block', 'replace_block'].includes(normalized.op)) {
        normalized.content = normalizeContent(normalized.content, normalized.path, index);
      }
      if (['replace_block', 'delete_block'].includes(normalized.op) && (typeof normalized.anchor !== 'string' || !normalized.anchor)) {
        throw new Error(`第 ${index + 1} 个操作缺少 anchor`);
      }
      if (String(normalized.content || '').length > MAX_CONTENT_CHARS) throw new Error(`第 ${index + 1} 个操作内容过大`);
      return normalized;
    }),
  };
}

function replaceUnique(source, anchor, content, remove = false) {
  const first = source.indexOf(anchor);
  if (first < 0) throw new Error('未找到指定 anchor');
  if (source.indexOf(anchor, first + anchor.length) >= 0) throw new Error('anchor 不唯一，拒绝模糊修改');
  return source.slice(0, first) + (remove ? '' : content) + source.slice(first + anchor.length);
}

function applyOperations(dir, rawPlan) {
  const plan = validatePlan(rawPlan);
  const pending = new Map();
  const exists = (relative) => pending.has(relative) || fs.existsSync(resolveIn(dir, relative));
  const read = (relative) => pending.has(relative) ? pending.get(relative) : fs.readFileSync(resolveIn(dir, relative), 'utf8');

  for (const operation of plan.operations) {
    const relative = operation.path;
    if (operation.op === 'create_file') {
      if (exists(relative)) throw new Error(`文件已存在，不能 create_file: ${relative}`);
      pending.set(relative, operation.content);
    } else if (operation.op === 'replace_file') {
      if (!exists(relative)) throw new Error(`文件不存在，不能 replace_file: ${relative}`);
      pending.set(relative, operation.content);
    } else if (operation.op === 'append_block') {
      if (!exists(relative)) throw new Error(`文件不存在，不能 append_block: ${relative}`);
      const source = read(relative);
      pending.set(relative, `${source}${source.endsWith('\n') ? '' : '\n'}${operation.content}`);
    } else if (operation.op === 'replace_block') {
      if (!exists(relative)) throw new Error(`文件不存在，不能 replace_block: ${relative}`);
      pending.set(relative, replaceUnique(read(relative), operation.anchor, operation.content));
    } else if (operation.op === 'delete_block') {
      if (!exists(relative)) throw new Error(`文件不存在，不能 delete_block: ${relative}`);
      pending.set(relative, replaceUnique(read(relative), operation.anchor, '', true));
    }
  }
  const files = Object.fromEntries(pending);
  const written = writeBatchAtomic(dir, files, resolveIn);
  return { summary: plan.summary, written, operationCount: plan.operations.length };
}

module.exports = { ALLOWED_OPS, MAX_OPERATIONS, normalizePath, normalizeContent, validatePlan, applyOperations };
