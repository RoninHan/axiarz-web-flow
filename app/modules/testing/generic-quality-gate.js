const fs = require('fs');
const path = require('path');
const project = require('../workspace/project');
const { staticCheck } = require('./static-check');

const SOURCE_EXCLUDES = new Set(['node_modules', '.taskflow', '.git', 'docs', 'dist', 'build', '.next', 'coverage', 'vendor', 'target']);
const MANIFESTS = ['package.json', 'pyproject.toml', 'requirements.txt', 'Pipfile', 'pom.xml', 'build.gradle', 'build.gradle.kts', 'composer.json', 'go.mod', 'Cargo.toml'];

function exists(dir, relative) { return fs.existsSync(path.join(dir, relative)); }
function readJson(dir, relative) { try { return JSON.parse(fs.readFileSync(path.join(dir, relative), 'utf8')); } catch { return null; } }

function sourceFiles(dir) {
  const out = [];
  const walk = (current, base = '') => {
    let names;
    try { names = fs.readdirSync(current); } catch { return; }
    for (const name of names) {
      if (SOURCE_EXCLUDES.has(name)) continue;
      const full = path.join(current, name);
      const relative = base ? `${base}/${name}` : name;
      let stat;
      try { stat = fs.lstatSync(full); } catch { continue; }
      if (stat.isSymbolicLink()) continue;
      if (stat.isDirectory()) walk(full, relative);
      else if (stat.isFile() && stat.size <= 2 * 1024 * 1024) out.push(relative);
    }
  };
  walk(dir);
  return out.sort();
}

function sourceCorpus(dir, files) {
  let corpus = '';
  for (const relative of files) {
    if (!/\.(?:js|jsx|mjs|cjs|ts|tsx|py|java|kt|kts|php|go|rs|sql|prisma|json|ya?ml)$/i.test(relative)) continue;
    try {
      corpus += `\n/* ${relative} */\n${fs.readFileSync(path.join(dir, relative), 'utf8')}`;
      if (corpus.length >= 12 * 1024 * 1024) break;
    } catch {}
  }
  return corpus;
}

function pathCandidates(apiPath) {
  const raw = String(apiPath || '').trim();
  if (!raw) return [];
  return [...new Set([
    raw,
    raw.replace(/:([A-Za-z_][\w-]*)/g, '{$1}'),
    raw.replace(/:([A-Za-z_][\w-]*)/g, '[$1]'),
    raw.replace(/:([A-Za-z_][\w-]*)/g, '${$1}'),
  ])];
}

function normalizedRoute(value) {
  return String(value || '')
    .replace(/\\/g, '/')
    .replace(/\[(?:\.\.\.)?([^\]]+)\]/g, ':$1')
    .replace(/\{([^}]+)\}/g, ':$1')
    .replace(/\/$/, '') || '/';
}

function routeFromFile(relative) {
  const value = String(relative || '').replace(/\\/g, '/');
  let match = value.match(/(?:^|\/)app\/(api\/.*?)\/route\.[^.]+$/i);
  if (match) return `/${match[1]}`;
  match = value.match(/(?:^|\/)pages\/(api\/.*?)\.[^.]+$/i);
  if (match) return `/${match[1].replace(/\/index$/i, '')}`;
  return null;
}

function methodPattern(method) {
  const lower = String(method || '').toLowerCase();
  const title = lower.charAt(0).toUpperCase() + lower.slice(1);
  return new RegExp([
    `(?:@|\\.)${lower}\\s*\\(`,
    `@${title}(?:Mapping)?\\s*\\(`,
    `Route\\s*::\\s*${lower}\\s*\\(`,
    `(?:export\\s+)?(?:async\\s+)?function\\s+${String(method || '').toUpperCase()}\\b`,
    `(?:export\\s+)?const\\s+${String(method || '').toUpperCase()}\\b`,
    `\\bmethod\\s*[:=]{1,3}\\s*['\"]${String(method || '').toUpperCase()}['\"]`,
    `\\bfunc\\s+\\([^)]*\\)\\s+${title}\\s*\\(`,
  ].join('|'), 'i');
}

function hasApiContract(dir, files, api) {
  const expectedPath = normalizedRoute(api && api.path);
  const candidates = pathCandidates(api && api.path);
  const method = String(api && api.method || '').trim();
  const methodRe = method ? methodPattern(method) : null;
  for (const relative of files) {
    if (!/\.(?:js|jsx|mjs|cjs|ts|tsx|py|java|kt|kts|php|go|rs)$/i.test(relative)) continue;
    let content;
    try { content = fs.readFileSync(path.join(dir, relative), 'utf8'); } catch { continue; }
    const fileRoute = routeFromFile(relative);
    const pathMatched = candidates.some((candidate) => content.includes(candidate))
      || (fileRoute && normalizedRoute(fileRoute) === expectedPath);
    if (pathMatched && (!methodRe || methodRe.test(content))) return true;
  }
  return false;
}

function genericContractCheck(dir, spec, files = sourceFiles(dir)) {
  const corpus = sourceCorpus(dir, files);
  const issues = [];
  if (!MANIFESTS.some((manifest) => exists(dir, manifest))) issues.push('缺工程清单（package.json、pyproject.toml、pom.xml、go.mod 等）');
  if (!exists(dir, 'README.md')) issues.push('缺 README.md');
  if (!exists(dir, '.gitignore')) issues.push('缺 .gitignore');
  for (const model of spec && spec.dataModels || []) {
    const table = String(model && model.table || '').trim();
    if (table && !corpus.includes(table)) issues.push(`缺数据模型 ${table}`);
  }
  for (const api of spec && spec.apiContracts || []) {
    const apiPath = String(api && api.path || '').trim();
    const method = String(api && api.method || '').toUpperCase();
    if (!apiPath) continue;
    if (!hasApiContract(dir, files, api)) issues.push(`缺 API ${method || 'ANY'} ${apiPath}`);
  }
  return issues;
}

function hasTestArtifacts(files) {
  return files.some((relative) => /(?:^|\/)(?:tests?|__tests__)(?:\/|$)|\.(?:test|spec)\.[^.]+$/i.test(relative) || /_test\.go$/i.test(relative));
}

function command(id, label, executable, args, timeoutMs = 300000) {
  return { id, label, command: executable, args, timeoutMs };
}

function nodeCommands(dir, files) {
  const pkg = readJson(dir, 'package.json') || {};
  const scripts = pkg.scripts || {};
  const manager = exists(dir, 'pnpm-lock.yaml') ? 'pnpm' : exists(dir, 'yarn.lock') ? 'yarn' : 'npm';
  const argsFor = (script) => manager === 'npm' ? ['run', script] : ['run', script];
  const commands = [];
  if (scripts.typecheck) commands.push(command('node-typecheck', 'TypeScript 类型检查', manager, argsFor('typecheck')));
  if (scripts.build) commands.push(command('node-build', '前后端构建', manager, argsFor('build')));
  if (scripts.test && hasTestArtifacts(files)) commands.push(command('node-test', '现有测试回归', manager, manager === 'npm' ? ['test'] : ['test']));
  const typedSources = files.some((relative) => /\.(?:ts|tsx|jsx)$/i.test(relative));
  const issues = typedSources && !scripts.typecheck && !scripts.build
    ? ['检测到 TypeScript/JSX 源码，但 package.json 缺少 typecheck 或 build 脚本'] : [];
  return { commands, issues };
}

function planQualityCommands(dir, profile, files = sourceFiles(dir)) {
  if (exists(dir, 'package.json')) return nodeCommands(dir, files);
  if (exists(dir, 'pom.xml')) {
    const executable = exists(dir, 'mvnw') ? './mvnw' : 'mvn';
    return { commands: [command('maven-test', 'Maven 编译与测试', executable, ['test', '--batch-mode'])], issues: [] };
  }
  if (exists(dir, 'build.gradle') || exists(dir, 'build.gradle.kts')) {
    const executable = exists(dir, 'gradlew') ? './gradlew' : 'gradle';
    return { commands: [command('gradle-test', 'Gradle 编译与测试', executable, ['test', '--console=plain'])], issues: [] };
  }
  if (exists(dir, 'go.mod')) return { commands: [command('go-test', 'Go 编译与测试', 'go', ['test', './...', '-count=1'])], issues: [] };
  if (exists(dir, 'Cargo.toml')) return { commands: [command('cargo-check', 'Rust 编译检查', 'cargo', ['check', '--color', 'never'])], issues: [] };
  if (exists(dir, 'composer.json')) {
    const commands = [command('composer-validate', 'Composer 清单检查', 'composer', ['validate', '--no-interaction'])];
    if (exists(dir, 'artisan') && hasTestArtifacts(files)) commands.push(command('laravel-test', 'Laravel 测试回归', 'php', ['artisan', 'test']));
    return { commands, issues: [] };
  }
  if (exists(dir, 'pyproject.toml') || exists(dir, 'requirements.txt') || exists(dir, 'Pipfile') || (profile && profile.languages || []).includes('Python')) {
    const commands = [];
    if (hasTestArtifacts(files)) commands.push(command('python-test', 'Python 测试回归', 'python3', ['-m', 'pytest', '-q']));
    return { commands, issues: [] };
  }
  return { commands: [], issues: ['无法识别工程类型，不能执行构建或类型检查'] };
}

function syntaxForProfile(dir, profile, files, commands) {
  const languages = profile && profile.languages || [];
  if (languages.includes('Python')) return staticCheck(dir, { lang: 'python' });
  if (languages.includes('JavaScript / TypeScript') || exists(dir, 'package.json')) {
    const hasTranspiledSources = files.some((relative) => /\.(?:ts|tsx|jsx)$/i.test(relative));
    if (hasTranspiledSources && commands.some((item) => item.id === 'node-build' || item.id === 'node-typecheck')) {
      return { ok: true, checked: 0, errors: [], delegated: '由 build/typecheck 验证 TypeScript/JSX 语法' };
    }
    return staticCheck(dir, { lang: 'node' });
  }
  return { ok: true, checked: 0, errors: [], delegated: '由语言构建命令验证语法' };
}

function inspectGenericQuality(dir, spec) {
  project.invalidateTree(dir);
  const files = sourceFiles(dir);
  const profile = require('../workspace/project-profile').detectProject(dir);
  const planned = planQualityCommands(dir, profile, files);
  return {
    profile,
    contract: genericContractCheck(dir, spec, files),
    syntax: syntaxForProfile(dir, profile, files, planned.commands),
    commands: planned.commands,
    issues: planned.issues,
  };
}

module.exports = {
  MANIFESTS,
  sourceFiles,
  pathCandidates,
  routeFromFile,
  hasApiContract,
  genericContractCheck,
  planQualityCommands,
  inspectGenericQuality,
};
