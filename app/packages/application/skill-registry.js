const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const SKILL_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function parseFrontmatter(source) {
  const text = String(source || '').replace(/^\uFEFF/, '');
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
  if (!match) throw new Error('SKILL.md 缺少有效 YAML frontmatter');
  const metadata = {};
  for (const line of match[1].split(/\r?\n/)) {
    const separator = line.indexOf(':');
    if (separator < 1) continue;
    const key = line.slice(0, separator).trim();
    let value = line.slice(separator + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    metadata[key] = value;
  }
  return { metadata, instructions: match[2].trim() };
}

function skillRoots(options = {}) {
  return [
    options.resourcesPath && path.join(options.resourcesPath, 'skills'),
    path.join(__dirname, '..', '..', 'resources', 'skills'),
  ].filter(Boolean);
}

function loadBuiltinSkill(name, options = {}) {
  if (!SKILL_NAME_PATTERN.test(String(name || ''))) throw new Error(`非法 Skill 名称：${name || '(空)'}`);
  const root = skillRoots(options).find((candidate) => fs.existsSync(path.join(candidate, name, 'SKILL.md')));
  if (!root) throw new Error(`内置 Skill 不可用：${name}`);
  const directory = path.resolve(root, name);
  const file = path.join(directory, 'SKILL.md');
  const source = fs.readFileSync(file, 'utf8');
  if (!source.trim() || Buffer.byteLength(source) > 128 * 1024) throw new Error(`Skill 文件为空或超过 128KB：${name}`);
  const { metadata, instructions } = parseFrontmatter(source);
  if (metadata.name !== name || !SKILL_NAME_PATTERN.test(metadata.name || '')) throw new Error(`Skill 名称不匹配：期望 ${name}`);
  if (!metadata.description || !instructions) throw new Error(`Skill 缺少 description 或正文：${name}`);
  return Object.freeze({
    name,
    description: metadata.description,
    version: metadata.version || '1.0.0',
    instructions,
    hash: crypto.createHash('sha256').update(source).digest('hex'),
    source: root === skillRoots(options)[0] && options.resourcesPath ? 'bundled' : 'development',
    file,
  });
}

function skillPrompt(skill) {
  return `\n\n以下是必须遵守的内置 Skill（${skill.name}@${skill.version}，sha256:${skill.hash.slice(0, 12)}）：\n${skill.instructions}`;
}

module.exports = { loadBuiltinSkill, parseFrontmatter, skillPrompt, skillRoots };
