const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const AdmZip = require('adm-zip');

const REGISTRY_ORIGIN = 'https://open-vsx.org';
const MAX_JSON_BYTES = 5 * 1024 * 1024;
const MAX_TEXT_BYTES = 256 * 1024;
const MAX_PACKAGE_BYTES = 150 * 1024 * 1024;
let registryFile = null;
let packageRoot = null;
const installed = new Map();

function safePart(value) {
  const part = String(value || '').toLowerCase();
  if (!/^[a-z0-9][a-z0-9._-]{0,99}$/.test(part)) throw new Error('扩展标识格式无效');
  return part;
}

function extensionId(namespace, name) {
  return `${safePart(namespace)}.${safePart(name)}`;
}

function registryUrl(pathname) {
  const url = new URL(pathname, REGISTRY_ORIGIN);
  if (url.origin !== REGISTRY_ORIGIN) throw new Error('扩展市场地址不受信任');
  return url;
}

async function fetchResponse(url, options = {}) {
  const target = url instanceof URL ? url : new URL(String(url));
  if (target.origin !== REGISTRY_ORIGIN) throw new Error('扩展资源地址不受信任');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs || 20000);
  try {
    const response = await fetch(target, { signal: controller.signal, headers: { accept: options.accept || 'application/json', 'user-agent': 'TaskFlow-Extension-Marketplace/1.0' } });
    if (!response.ok) throw new Error(`扩展市场请求失败：HTTP ${response.status}`);
    const length = Number(response.headers.get('content-length') || 0);
    if (length && length > (options.maxBytes || MAX_JSON_BYTES)) throw new Error('扩展市场响应超过安全限制');
    return response;
  } catch (error) {
    if (error?.name === 'AbortError') throw new Error('扩展市场请求超时');
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchBuffer(url, options = {}) {
  const maxBytes = options.maxBytes || MAX_JSON_BYTES;
  const response = await fetchResponse(url, { ...options, maxBytes });
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length > maxBytes) throw new Error('扩展市场响应超过安全限制');
  return buffer;
}

async function fetchJson(url) {
  const buffer = await fetchBuffer(url, { accept: 'application/json', maxBytes: MAX_JSON_BYTES });
  try { return JSON.parse(buffer.toString('utf8')); } catch { throw new Error('扩展市场返回了无效 JSON'); }
}

async function fetchText(url) {
  return (await fetchBuffer(url, { accept: 'text/plain, text/markdown', maxBytes: MAX_TEXT_BYTES })).toString('utf8');
}

function normalize(raw) {
  const namespace = safePart(raw?.namespace);
  const name = safePart(raw?.name);
  const files = raw?.files && typeof raw.files === 'object' ? raw.files : {};
  return {
    kind: 'open-vsx', id: extensionId(namespace, name), namespace, name,
    displayName: String(raw?.displayName || raw?.name || '').slice(0, 120),
    version: String(raw?.version || '').slice(0, 80),
    description: String(raw?.description || '').slice(0, 1000),
    verified: raw?.verified === true, deprecated: raw?.deprecated === true,
    downloadCount: Number(raw?.downloadCount || 0), averageRating: Number(raw?.averageRating || 0), reviewCount: Number(raw?.reviewCount || 0),
    timestamp: String(raw?.timestamp || ''), categories: Array.isArray(raw?.categories) ? raw.categories.slice(0, 20).map(String) : [], tags: Array.isArray(raw?.tags) ? raw.tags.slice(0, 30).map(String) : [],
    license: typeof raw?.license === 'string' ? raw.license.slice(0, 120) : '', homepage: typeof raw?.homepage === 'string' ? raw.homepage : '', repository: typeof raw?.repository === 'string' ? raw.repository : '',
    iconUrl: typeof files.icon === 'string' && files.icon.startsWith(`${REGISTRY_ORIGIN}/`) ? files.icon : '',
    downloadUrl: typeof files.download === 'string' && files.download.startsWith(`${REGISTRY_ORIGIN}/`) ? files.download : '',
    sha256Url: typeof files.sha256 === 'string' && files.sha256.startsWith(`${REGISTRY_ORIGIN}/`) ? files.sha256 : '',
    readmeUrl: typeof files.readme === 'string' && files.readme.startsWith(`${REGISTRY_ORIGIN}/`) ? files.readme : '',
    changelogUrl: typeof files.changelog === 'string' && files.changelog.startsWith(`${REGISTRY_ORIGIN}/`) ? files.changelog : '',
  };
}

function publicRecord(record) {
  const { packagePath, extractedPath, manifest, ...safe } = record;
  return safe;
}

function safeExtract(archive, destination) {
  const zip = new AdmZip(archive);
  const entries = zip.getEntries();
  if (entries.length > 20000) throw new Error('扩展包文件数量超过安全限制');
  let total = 0;
  fs.rmSync(destination, { recursive: true, force: true });
  fs.mkdirSync(destination, { recursive: true });
  for (const entry of entries) {
    const name = String(entry.entryName || '').replace(/\\/g, '/');
    if (!name || name.startsWith('/') || name.split('/').includes('..')) throw new Error('扩展包包含越界路径');
    const target = path.resolve(destination, name);
    if (!target.startsWith(`${path.resolve(destination)}${path.sep}`)) throw new Error('扩展包包含越界路径');
    if (entry.isDirectory) { fs.mkdirSync(target, { recursive: true }); continue; }
    const data = entry.getData(); total += data.length;
    if (total > MAX_PACKAGE_BYTES * 2) throw new Error('扩展解压后超过安全限制');
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, data, { mode: 0o600 });
  }
}

function loadManifest(extractedPath) {
  const file = path.join(extractedPath, 'extension', 'package.json');
  if (!fs.existsSync(file)) throw new Error('VSIX 缺少 extension/package.json');
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  const contributes = raw.contributes && typeof raw.contributes === 'object' ? raw.contributes : {};
  return {
    name: String(raw.name || ''), publisher: String(raw.publisher || ''), version: String(raw.version || ''),
    main: typeof raw.main === 'string' ? raw.main : null, browser: typeof raw.browser === 'string' ? raw.browser : null,
    activationEvents: Array.isArray(raw.activationEvents) ? raw.activationEvents.slice(0, 200).map(String) : [],
    contributes,
  };
}

function contributionSummary(manifest) {
  const c = manifest?.contributes || {};
  const count = (value) => Array.isArray(value) ? value.length : value && typeof value === 'object' ? Object.keys(value).length : 0;
  const summary = { themes: count(c.themes), iconThemes: count(c.iconThemes), languages: count(c.languages), grammars: count(c.grammars), snippets: count(c.snippets), commands: count(c.commands) };
  return { ...summary, declarative: summary.themes + summary.iconThemes + summary.languages + summary.grammars + summary.snippets, requiresRuntime: Boolean(manifest?.main || manifest?.browser) };
}

function persist() {
  if (!registryFile) return;
  fs.mkdirSync(path.dirname(registryFile), { recursive: true });
  const temp = `${registryFile}.${process.pid}.tmp`;
  fs.writeFileSync(temp, JSON.stringify({ version: 1, extensions: [...installed.values()] }, null, 2), { mode: 0o600 });
  fs.renameSync(temp, registryFile);
}

function configure(root) {
  const base = path.resolve(root);
  registryFile = path.join(base, 'marketplace-extensions.json');
  packageRoot = path.join(base, 'extension-packages');
  installed.clear();
  try {
    const parsed = JSON.parse(fs.readFileSync(registryFile, 'utf8'));
    for (const raw of parsed.extensions || []) {
      try {
        const id = extensionId(raw.namespace, raw.name);
        if (typeof raw.packagePath !== 'string' || !path.resolve(raw.packagePath).startsWith(`${packageRoot}${path.sep}`)) continue;
        let record = { ...raw, id, kind: 'open-vsx', enabled: raw.enabled !== false };
        if (fs.existsSync(record.packagePath) && (!record.extractedPath || !record.manifest)) {
          const extractedPath = path.join(packageRoot, id, `active-${safePart(record.version || 'latest')}`);
          safeExtract(fs.readFileSync(record.packagePath), extractedPath);
          const manifest = loadManifest(extractedPath); const contributions = contributionSummary(manifest);
          record = { ...record, extractedPath, manifest, contributions, runtimeStatus: contributions.requiresRuntime ? 'api-compatibility-required' : 'declarative-active' };
        }
        installed.set(id, record);
      } catch {}
    }
  } catch {}
  persist();
  return list();
}

async function search(options = {}) {
  const query = String(options.query || '').trim().slice(0, 200);
  const offset = Math.max(0, Math.min(10000, Number(options.offset) || 0));
  const size = Math.max(1, Math.min(50, Number(options.size) || 20));
  const url = registryUrl('/api/-/search');
  if (query) url.searchParams.set('query', query);
  url.searchParams.set('offset', String(offset));
  url.searchParams.set('size', String(size));
  url.searchParams.set('sortBy', query ? 'relevance' : 'downloadCount');
  const result = await fetchJson(url);
  return { entries: (Array.isArray(result.extensions) ? result.extensions : []).map(normalize), offset: Number(result.offset || offset), total: Number(result.totalSize || 0) };
}

async function detail(namespace, name, version = 'latest') {
  const ns = safePart(namespace); const extension = safePart(name); const selectedVersion = version === 'latest' ? 'latest' : safePart(version);
  const raw = await fetchJson(registryUrl(`/api/${encodeURIComponent(ns)}/${encodeURIComponent(extension)}/${encodeURIComponent(selectedVersion)}`));
  const item = normalize(raw);
  const [readme, changelog] = await Promise.all([
    item.readmeUrl ? fetchText(item.readmeUrl).catch(() => '') : '',
    item.changelogUrl ? fetchText(item.changelogUrl).catch(() => '') : '',
  ]);
  return { ...item, readme, changelog };
}

function list() {
  return [...installed.values()].map(publicRecord);
}

async function install(namespace, name, version = 'latest') {
  if (!registryFile || !packageRoot) throw new Error('扩展市场尚未初始化');
  const item = await detail(namespace, name, version);
  if (!item.downloadUrl || !item.sha256Url) throw new Error('扩展缺少可校验的安装包');
  const [archive, expectedText] = await Promise.all([
    fetchBuffer(item.downloadUrl, { accept: 'application/octet-stream', maxBytes: MAX_PACKAGE_BYTES, timeoutMs: 120000 }),
    fetchText(item.sha256Url),
  ]);
  const expected = expectedText.trim().split(/\s+/)[0].toLowerCase();
  const actual = crypto.createHash('sha256').update(archive).digest('hex');
  if (!/^[a-f0-9]{64}$/.test(expected) || actual !== expected) throw new Error('扩展安装包 SHA-256 校验失败');
  const id = extensionId(item.namespace, item.name);
  const directory = path.join(packageRoot, id);
  fs.mkdirSync(directory, { recursive: true });
  const target = path.join(directory, `${safePart(item.version)}.vsix`);
  const temp = `${target}.${process.pid}.tmp`;
  fs.writeFileSync(temp, archive, { mode: 0o600 });
  fs.renameSync(temp, target);
  const extractedPath = path.join(directory, safePart(item.version));
  safeExtract(archive, extractedPath);
  const manifest = loadManifest(extractedPath);
  const previous = installed.get(id);
  if (previous?.packagePath && previous.packagePath !== target) { try { fs.unlinkSync(previous.packagePath); } catch {} }
  const contributions = contributionSummary(manifest);
  const record = { ...item, readme: undefined, changelog: undefined, installedAt: new Date().toISOString(), enabled: previous?.enabled !== false, packageSha256: actual, packageBytes: archive.length, packagePath: target, extractedPath, manifest, contributions, runtimeStatus: contributions.requiresRuntime ? 'api-compatibility-required' : 'declarative-active' };
  installed.set(id, record); persist();
  return publicRecord(record);
}

function remove(namespace, name) {
  const id = extensionId(namespace, name);
  const record = installed.get(id);
  const removed = installed.delete(id);
  if (removed) {
    if (record?.packagePath) { try { fs.unlinkSync(record.packagePath); } catch {} }
    if (record?.extractedPath) { try { fs.rmSync(record.extractedPath, { recursive: true, force: true }); } catch {} }
    try { fs.rmdirSync(path.join(packageRoot, id)); } catch {}
    persist();
  }
  return { removed };
}

function readContributionFile(record, relative, maxBytes = 1024 * 1024) {
  const root = path.join(record.extractedPath, 'extension');
  const target = path.resolve(root, String(relative || ''));
  if (!target.startsWith(`${root}${path.sep}`) || !fs.existsSync(target)) return null;
  const stat = fs.statSync(target); if (!stat.isFile() || stat.size > maxBytes) return null;
  return fs.readFileSync(target, 'utf8');
}

function runtimeCatalog() {
  const themes = []; const languages = []; const snippets = [];
  for (const record of installed.values()) {
    if (record.enabled === false || !record.extractedPath || !record.manifest) continue;
    const c = record.manifest.contributes || {};
    for (const theme of Array.isArray(c.themes) ? c.themes : []) {
      const text = readContributionFile(record, theme.path);
      if (text) themes.push({ extensionId: record.id, id: `${record.id}:${theme.id || theme.label}`, label: String(theme.label || theme.id || record.displayName), uiTheme: String(theme.uiTheme || 'vs-dark'), content: text });
    }
    for (const language of Array.isArray(c.languages) ? c.languages : []) languages.push({ extensionId: record.id, id: String(language.id || ''), aliases: Array.isArray(language.aliases) ? language.aliases.map(String) : [], extensions: Array.isArray(language.extensions) ? language.extensions.map(String) : [] });
    for (const contribution of Array.isArray(c.snippets) ? c.snippets : []) {
      const text = readContributionFile(record, contribution.path);
      if (text) snippets.push({ extensionId: record.id, language: String(contribution.language || ''), content: text });
    }
  }
  return { themes, languages, snippets };
}

function setEnabled(namespace, name, enabled) {
  const id = extensionId(namespace, name);
  const record = installed.get(id);
  if (!record) throw new Error('扩展尚未安装');
  const next = { ...record, enabled: enabled === true };
  installed.set(id, next); persist();
  return publicRecord(next);
}

module.exports = { REGISTRY_ORIGIN, configure, search, detail, list, install, remove, setEnabled, runtimeCatalog, extensionId, normalize, safeExtract, contributionSummary };
