const fs = require('fs');
const path = require('path');

function exists(dir, rel) { return fs.existsSync(path.join(dir, rel)); }
function readJson(dir, rel) { try { return JSON.parse(fs.readFileSync(path.join(dir, rel), 'utf8')); } catch { return null; } }

function nodeAdapter(dir) {
  const pkg = readJson(dir, 'package.json') || {};
  const script = pkg.scripts && pkg.scripts.test;
  const manager = exists(dir, 'pnpm-lock.yaml') ? 'pnpm' : exists(dir, 'yarn.lock') ? 'yarn' : 'npm';
  const install = exists(dir, 'node_modules') ? null : manager === 'npm' ? { cmd: 'npm', args: ['install', '--no-audit', '--no-fund'] } : { cmd: manager, args: ['install'] };
  const run = script ? { cmd: manager, args: manager === 'npm' ? ['test'] : ['test'] } : { cmd: 'node', args: ['--test'] };
  const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
  const devArgs = deps.next ? ['run', 'dev', '--', '-H', '{host}', '-p', '{port}'] : ['run', 'dev', '--', '--host', '{host}', '--port', '{port}'];
  const start = pkg.scripts && pkg.scripts.start ? { cmd: manager, args: ['start'] }
    : pkg.scripts && pkg.scripts.dev ? { cmd: manager, args: manager === 'npm' ? devArgs : devArgs.slice(1) }
      : exists(dir, 'server.js') ? { cmd: 'node', args: ['server.js'] } : null;
  return { id: 'node', label: script ? `${manager} test` : 'Node Test Runner', language: 'JavaScript / TypeScript', roots: ['tests', 'test', '__tests__', 'src'], install, run, start, entry: exists(dir, 'server.js') ? 'server.js' : 'package.json', sandboxImage: 'node:22-alpine' };
}

function detectTestAdapter(dir, stack) {
  if (exists(dir, 'package.json')) return nodeAdapter(dir);
  if (exists(dir, 'pyproject.toml') || exists(dir, 'requirements.txt') || exists(dir, 'Pipfile') || (stack && stack.lang === 'python')) {
    const django = exists(dir, 'manage.py');
    return { id: 'pytest', label: 'pytest', language: 'Python', roots: ['tests', 'test'], install: null, run: { cmd: 'python3', args: ['-m', 'pytest', '-q'] }, start: django ? { cmd: 'python3', args: ['manage.py', 'runserver', '127.0.0.1:{port}', '--noreload'] } : { cmd: 'python3', args: ['-m', 'uvicorn', 'main:app', '--host', '{host}', '--port', '{port}'] }, entry: django ? 'manage.py' : 'main.py', sandboxImage: 'python:3.12-alpine' };
  }
  if (exists(dir, 'pom.xml')) { const cmd = exists(dir, 'mvnw') ? './mvnw' : 'mvn'; return { id: 'maven', label: 'Maven Test', language: 'Java / Kotlin', roots: ['src/test'], install: null, run: { cmd, args: ['test', '--batch-mode'] }, start: { cmd, args: ['spring-boot:run', '-Dspring-boot.run.arguments=--server.port={port}'] }, entry: 'pom.xml', sandboxImage: 'maven:3.9-eclipse-temurin-21-alpine' }; }
  if (exists(dir, 'build.gradle') || exists(dir, 'build.gradle.kts')) { const cmd = exists(dir, 'gradlew') ? './gradlew' : 'gradle'; return { id: 'gradle', label: 'Gradle Test', language: 'Java / Kotlin', roots: ['src/test'], install: null, run: { cmd, args: ['test', '--console=plain'] }, start: { cmd, args: ['bootRun', '--args=--server.port={port}'] }, entry: exists(dir, 'build.gradle.kts') ? 'build.gradle.kts' : 'build.gradle', sandboxImage: 'gradle:8-jdk21-alpine' }; }
  if (exists(dir, 'composer.json')) return { id: 'phpunit', label: 'PHPUnit', language: 'PHP', roots: ['tests'], install: exists(dir, 'vendor') ? null : { cmd: 'composer', args: ['install', '--no-interaction', '--no-progress'] }, run: { cmd: exists(dir, 'vendor/bin/phpunit') ? './vendor/bin/phpunit' : 'phpunit', args: [] }, start: exists(dir, 'artisan') ? { cmd: 'php', args: ['artisan', 'serve', '--host=127.0.0.1', '--port={port}'] } : null, entry: exists(dir, 'artisan') ? 'artisan' : 'composer.json', sandboxImage: 'php:8.3-cli-alpine' };
  if (exists(dir, 'go.mod')) return { id: 'go', label: 'Go Test', language: 'Go', roots: ['.'], install: { cmd: 'go', args: ['mod', 'download'] }, run: { cmd: 'go', args: ['test', './...', '-count=1'] }, start: { cmd: 'go', args: ['run', '.'] }, entry: 'go.mod', sandboxImage: 'golang:1.23-alpine' };
  if (exists(dir, 'Cargo.toml')) return { id: 'cargo', label: 'Cargo Test', language: 'Rust', roots: ['tests', 'src'], install: { cmd: 'cargo', args: ['fetch'] }, run: { cmd: 'cargo', args: ['test', '--color', 'never'] }, start: { cmd: 'cargo', args: ['run'] }, entry: 'Cargo.toml', sandboxImage: 'rust:1.83-alpine' };
  if (stack && stack.lang === 'node') return nodeAdapter(dir);
  throw new Error('无法识别测试运行器：请提供 package.json、pyproject.toml、pom.xml、build.gradle、composer.json、go.mod 或 Cargo.toml');
}

function startCommand(adapter, port, host = '127.0.0.1') {
  if (!adapter || !adapter.start) throw new Error(`${adapter && adapter.label || '当前项目'} 未识别到可用启动命令`);
  const replace = (value) => String(value).replaceAll('{port}', String(port)).replaceAll('{host}', host);
  return { cmd: replace(adapter.start.cmd), args: adapter.start.args.map(replace) };
}

function isTestArtifact(adapter, rel) {
  const value = String(rel || '').replace(/\\/g, '/');
  if (!value || value.startsWith('.taskflow/') || value.startsWith('.git/') || value.startsWith('node_modules/')) return false;
  if (['package.json', 'package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'pyproject.toml', 'requirements.txt', 'pom.xml', 'build.gradle', 'build.gradle.kts', 'composer.json', 'composer.lock', 'go.mod', 'go.sum', 'Cargo.toml', 'Cargo.lock'].includes(value)) return true;
  if (adapter.id === 'go') return /_test\.go$/i.test(value);
  if (adapter.id === 'cargo') return value.startsWith('tests/') || /(?:^|\/)tests?\.rs$/i.test(value);
  return (adapter.roots || []).some((root) => value === root || value.startsWith(`${root}/`)) || /\.(?:test|spec)\.[^.]+$/i.test(value);
}

function parseTestOutput(adapter, output, code) {
  const text = String(output || '');
  let pass = 0; let fail = 0;
  if (adapter.id === 'node') {
    pass = +(text.match(/#\s*pass\s+(\d+)/i) || text.match(/Tests?:?\s*(\d+)\s+passed/i) || text.match(/(\d+)\s+passed/i) || [])[1] || 0;
    fail = +(text.match(/#\s*fail\s+(\d+)/i) || text.match(/Tests?:?\s*(\d+)\s+failed/i) || text.match(/(\d+)\s+failed/i) || [])[1] || 0;
  } else if (adapter.id === 'pytest') {
    pass = +(text.match(/(\d+)\s+passed/i) || [])[1] || 0; fail = +(text.match(/(\d+)\s+failed/i) || [])[1] || 0;
  } else if (adapter.id === 'maven' || adapter.id === 'gradle') {
    const match = text.match(/Tests run:\s*(\d+),\s*Failures:\s*(\d+),\s*Errors:\s*(\d+)/i);
    if (match) { fail = +match[2] + +match[3]; pass = Math.max(0, +match[1] - fail); }
    else { const gradle = text.match(/(\d+)\s+tests? completed(?:,\s*(\d+)\s+failed)?/i); if (gradle) { fail = +(gradle[2] || 0); pass = +gradle[1] - fail; } }
  } else if (adapter.id === 'phpunit') {
    const match = text.match(/Tests:\s*(\d+).*?Failures:\s*(\d+)/is) || text.match(/OK\s*\((\d+)\s+tests?/i);
    if (match) { fail = match[2] ? +match[2] : 0; pass = +match[1] - fail; }
  } else if (adapter.id === 'go') {
    pass = (text.match(/^ok\s+/gm) || []).length; fail = (text.match(/^FAIL(?:\s|$)/gm) || []).length;
  } else if (adapter.id === 'cargo') {
    for (const match of text.matchAll(/test result:\s*(?:ok|FAILED)\.\s*(\d+) passed;\s*(\d+) failed/g)) { pass += +match[1]; fail += +match[2]; }
  }
  return { pass, fail };
}

function parseTestReports(dir, adapter) {
  const roots = adapter.id === 'maven' ? ['target/surefire-reports', 'target/failsafe-reports'] : adapter.id === 'gradle' ? ['build/test-results/test'] : [];
  let pass = 0; let fail = 0; let files = 0;
  for (const root of roots) {
    const full = path.join(dir, root); if (!fs.existsSync(full)) continue;
    for (const name of fs.readdirSync(full)) {
      if (!name.endsWith('.xml')) continue;
      const source = fs.readFileSync(path.join(full, name), 'utf8');
      const match = source.match(/<testsuite\b[^>]*\btests="(\d+)"[^>]*\bfailures="(\d+)"[^>]*(?:\berrors="(\d+)")?/i);
      if (!match) continue; files++; const failed = +match[2] + +(match[3] || 0); fail += failed; pass += Math.max(0, +match[1] - failed);
    }
  }
  return { pass, fail, files };
}

module.exports = { detectTestAdapter, parseTestOutput, parseTestReports, isTestArtifact, startCommand };
