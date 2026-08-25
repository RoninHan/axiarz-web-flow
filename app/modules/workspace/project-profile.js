const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const MANIFESTS = [
  'package.json', 'pnpm-lock.yaml', 'yarn.lock', 'package-lock.json',
  'pyproject.toml', 'requirements.txt', 'Pipfile',
  'pom.xml', 'build.gradle', 'build.gradle.kts',
  'composer.json', 'go.mod', 'Cargo.toml',
  'Dockerfile', 'docker-compose.yml', 'docker-compose.yaml',
];

function readText(file, limit = 256 * 1024) {
  try { return fs.readFileSync(file, 'utf8').slice(0, limit); } catch { return ''; }
}

function hasCommand(command) {
  const result = spawnSync('/usr/bin/env', ['which', command], { encoding: 'utf8', timeout: 1500 });
  return result.status === 0 ? String(result.stdout || '').trim() : '';
}

function add(target, value) { if (value && !target.includes(value)) target.push(value); }

function packageSignals(content, profile) {
  let pkg;
  try { pkg = JSON.parse(content); } catch { return; }
  const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
  add(profile.languages, 'JavaScript / TypeScript');
  if (deps.next) add(profile.frameworks, 'Next.js');
  if (deps.react) add(profile.frameworks, 'React');
  if (deps.vue) add(profile.frameworks, 'Vue');
  if (deps.svelte || deps['@sveltejs/kit']) add(profile.frameworks, 'Svelte');
  if (deps.express) add(profile.frameworks, 'Express');
  if (deps['@nestjs/core']) add(profile.frameworks, 'NestJS');
  if (deps.prisma || deps['@prisma/client']) add(profile.databases, 'Prisma');
  if (deps.pg || deps.postgres) add(profile.databases, 'PostgreSQL');
  if (deps.mysql || deps.mysql2) add(profile.databases, 'MySQL');
  if (deps.mongodb || deps.mongoose) add(profile.databases, 'MongoDB');
  if (deps['better-sqlite3'] || deps.sqlite3) add(profile.databases, 'SQLite');
  if (deps.vitest) add(profile.testFrameworks, 'Vitest');
  if (deps.jest) add(profile.testFrameworks, 'Jest');
  if (deps.playwright || deps['@playwright/test']) add(profile.testFrameworks, 'Playwright');
  if (deps.mocha) add(profile.testFrameworks, 'Mocha');
  if (pkg.packageManager) add(profile.packageManagers, String(pkg.packageManager).split('@')[0]);
}

function textSignals(manifest, content, profile) {
  const value = content.toLowerCase();
  if (/pyproject\.toml|requirements\.txt|pipfile/i.test(manifest)) {
    add(profile.languages, 'Python');
    if (/fastapi/.test(value)) add(profile.frameworks, 'FastAPI');
    if (/django/.test(value)) add(profile.frameworks, 'Django');
    if (/pytest/.test(value)) add(profile.testFrameworks, 'pytest');
    if (/psycopg|postgres/.test(value)) add(profile.databases, 'PostgreSQL');
    if (/sqlalchemy/.test(value)) add(profile.databases, 'SQLAlchemy');
  }
  if (/pom\.xml|build\.gradle/i.test(manifest)) {
    add(profile.languages, 'Java / Kotlin');
    if (/spring-boot/.test(value)) add(profile.frameworks, 'Spring Boot');
    if (/junit/.test(value)) add(profile.testFrameworks, 'JUnit');
  }
  if (manifest === 'composer.json') { add(profile.languages, 'PHP'); if (/laravel/.test(value)) add(profile.frameworks, 'Laravel'); }
  if (manifest === 'go.mod') add(profile.languages, 'Go');
  if (manifest === 'Cargo.toml') add(profile.languages, 'Rust');
}

function inferPrimary(profile) {
  const preferred = ['Next.js', 'NestJS', 'React', 'Vue', 'Svelte', 'Express', 'FastAPI', 'Django', 'Spring Boot', 'Laravel'];
  return preferred.find((item) => profile.frameworks.includes(item)) || profile.languages[0] || '尚未识别';
}

function detectProject(dir, options = {}) {
  const root = path.resolve(dir);
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) throw new Error('工作区不存在或不是目录');
  const profile = {
    version: 1, detectedAt: new Date().toISOString(), primary: '', confidence: 0,
    workspaceKind: 'empty', mode: 'generic-agent', adapterId: null,
    languages: [], frameworks: [], packageManagers: [], databases: [], testFrameworks: [], manifests: [], runtimes: [], issues: [],
  };
  for (const manifest of MANIFESTS) {
    const file = path.join(root, manifest);
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) continue;
    profile.manifests.push(manifest);
    const content = readText(file);
    if (manifest === 'package.json') packageSignals(content, profile);
    textSignals(manifest, content, profile);
  }
  if (profile.manifests.includes('pnpm-lock.yaml')) add(profile.packageManagers, 'pnpm');
  else if (profile.manifests.includes('yarn.lock')) add(profile.packageManagers, 'yarn');
  else if (profile.manifests.includes('package.json') && !profile.packageManagers.length) add(profile.packageManagers, 'npm');
  if (profile.manifests.includes('pyproject.toml')) add(profile.packageManagers, 'pip / uv');
  if (profile.manifests.includes('pom.xml')) add(profile.packageManagers, 'Maven');
  if (profile.manifests.some((item) => item.startsWith('build.gradle'))) add(profile.packageManagers, 'Gradle');
  if (profile.manifests.includes('composer.json')) add(profile.packageManagers, 'Composer');
  const commands = options.commandExists || hasCommand;
  const runtimeCandidates = [['node', 'Node.js'], ['python3', 'Python'], ['java', 'Java'], ['php', 'PHP'], ['go', 'Go'], ['cargo', 'Rust'], ['docker', 'Docker']];
  profile.runtimes = runtimeCandidates.map(([id, label]) => { const found = commands(id); return { id, label, available: Boolean(found), path: found || null }; });
  profile.workspaceKind = profile.manifests.length ? 'existing-project' : 'empty';
  profile.primary = inferPrimary(profile);
  profile.confidence = profile.frameworks.length ? 95 : profile.languages.length ? 75 : profile.manifests.length ? 50 : 20;
  if (profile.frameworks.includes('Express') && profile.databases.includes('SQLite')) { profile.mode = 'native-adapter'; profile.adapterId = 'fullstack-js'; }
  else if (profile.frameworks.includes('FastAPI') && (profile.databases.includes('SQLite') || !profile.databases.length)) { profile.mode = 'native-adapter'; profile.adapterId = 'python'; }
  if (!profile.manifests.length) profile.issues.push('当前工作区尚无工程清单，将在 AI Coding 阶段创建新项目');
  const requiredRuntime = profile.languages.includes('Python') ? 'python3' : profile.languages.includes('Java / Kotlin') ? 'java' : profile.languages.includes('PHP') ? 'php' : profile.languages.includes('Go') ? 'go' : profile.languages.includes('Rust') ? 'cargo' : profile.languages.includes('JavaScript / TypeScript') ? 'node' : null;
  if (requiredRuntime && !profile.runtimes.find((item) => item.id === requiredRuntime)?.available) profile.issues.push(`缺少 ${requiredRuntime} 运行环境`);
  if (options.persist !== false) {
    const target = path.join(root, '.taskflow', 'project-profile.json');
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const temp = `${target}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(profile, null, 2));
    fs.renameSync(temp, target);
  }
  return profile;
}

module.exports = { MANIFESTS, detectProject };
