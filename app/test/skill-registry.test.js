const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { loadBuiltinSkill, parseFrontmatter, skillPrompt } = require('../packages/application/skill-registry');

test('内置 OpenPencil Skill 可校验、版本化并生成提示词', () => {
  const skill = loadBuiltinSkill('openpencil-design');
  assert.equal(skill.name, 'openpencil-design');
  assert.equal(skill.version, '1.0.0');
  assert.equal(skill.hash.length, 64);
  assert.match(skill.instructions, /设计文件/);
  assert.match(skillPrompt(skill), /openpencil-design@1\.0\.0/);
});

test('Skill Registry 拒绝路径穿越和无 frontmatter 文件', () => {
  assert.throws(() => loadBuiltinSkill('../secret'), /非法 Skill 名称/);
  assert.throws(() => parseFrontmatter('# no metadata'), /frontmatter/);
  const resourcesPath = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-skills-'));
  const directory = path.join(resourcesPath, 'skills', 'broken');
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, 'SKILL.md'), '---\nname: other\ndescription: broken\n---\nbody');
  assert.throws(() => loadBuiltinSkill('broken', { resourcesPath }), /名称不匹配/);
});
