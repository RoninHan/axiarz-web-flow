const path = require('path');

const MAX_TEXT = 1024 * 1024;
const DIR_CHANNELS = new Set([
  'project:open-path', 'project:tree', 'state:read', 'spec:read', 'requirement:read',
  'migration:preview', 'preview:start', 'openpencil:read-state', 'ui:serve',
  'openpencil:import-preview', 'openpencil:analyze', 'change:read', 'e2e:generate',
  'diagnostics:get', 'diagnostics:export', 'prompt:list', 'insights:versions', 'insights:trends', 'git:summary', 'git:checkpoint', 'delivery:get', 'delivery:ci-preview', 'backup:export', 'project:index-info',
  'audit:preview',
  'health:get',
  'retention:trash',
]);

function plainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
}

function validString(value, max = MAX_TEXT) {
  return typeof value === 'string' && value.length <= max && !value.includes('\0');
}

function validDir(value) {
  return validString(value, 4096) && path.isAbsolute(value);
}

function validatePayload(channel, args) {
  if (!Array.isArray(args)) return false;
  const value = args[0];
  if (DIR_CHANNELS.has(channel)) return validDir(value);
  if (channel === 'project:read' || channel === 'file:open-external') {
    return plainObject(value) && validDir(value.dir) && validString(value.rel, 4096);
  }
  if (channel === 'project:write') return plainObject(value) && validDir(value.dir) && validString(value.rel, 4096) && validString(value.content, 5 * 1024 * 1024);
  if (channel === 'editor:inline-complete') return plainObject(value) && validDir(value.dir) && validString(value.rel, 4096)
    && validString(value.before, 20000) && validString(value.after, 4000) && validString(value.language, 100);
  if (channel === 'prompt:read') return plainObject(value) && validDir(value.dir) && /^[a-zA-Z0-9_.-]+\.json$/.test(String(value.id || ''));
  if (channel === 'insights:snapshot' || channel === 'insights:rollback') return plainObject(value) && validDir(value.dir) && /^(requirement|spec):(current|\d+)$/.test(String(value.id || ''));
  if (channel === 'git:diff') return plainObject(value) && validDir(value.dir) && validString(value.rel || '', 4096) && typeof value.staged === 'boolean';
  if (channel === 'git:mutate') return plainObject(value) && validDir(value.dir)
    && ['stage', 'unstage', 'stage-all', 'unstage-all', 'commit'].includes(value.action)
    && validString(value.rel || '', 4096) && validString(value.message || '', 500);
  if (channel === 'delivery:set-policy') return plainObject(value) && validDir(value.dir) && ['fast', 'balanced', 'strict'].includes(value.id);
  if (channel === 'delivery:ci-apply') return plainObject(value) && validDir(value.dir) && /^[a-f0-9]{64}$/.test(String(value.sha256 || ''));
  if (channel === 'backup:restore') return plainObject(value) && validDir(value.dir) && /^[a-f0-9-]{36}$/.test(String(value.id || ''));
  if (channel === 'template:create') return plainObject(value) && validDir(value.dir) && validString(value.name, 80) && validString(value.description || '', 500);
  if (channel === 'template:choose-target' || channel === 'template:remove') return /^[a-f0-9-]{36}$/.test(String(value || ''));
  if (channel === 'template:apply') return plainObject(value) && validDir(value.dir) && /^[a-f0-9-]{36}$/.test(String(value.id || '')) && /^[a-f0-9]{64}$/.test(String(value.token || ''));
  if (channel === 'stack:list') return args.length === 0;
  if (channel === 'job:list') return args.length === 0;
  if (channel === 'extension:list') return args.length === 0;
  if (channel === 'extension:marketplace-list') return args.length === 0;
  if (channel === 'extension:runtime-catalog') return args.length === 0;
  if (channel === 'extension:marketplace-search') return plainObject(value) && validString(value.query || '', 200)
    && Number.isInteger(value.offset) && value.offset >= 0 && value.offset <= 10000
    && Number.isInteger(value.size) && value.size >= 1 && value.size <= 50;
  if (['extension:marketplace-detail', 'extension:marketplace-install'].includes(channel)) return plainObject(value)
    && /^[a-z0-9][a-z0-9._-]{0,99}$/.test(String(value.namespace || ''))
    && /^[a-z0-9][a-z0-9._-]{0,99}$/.test(String(value.name || ''))
    && (value.version === undefined || value.version === 'latest' || /^[a-z0-9][a-z0-9._-]{0,99}$/.test(String(value.version)));
  if (channel === 'extension:marketplace-remove') return plainObject(value)
    && /^[a-z0-9][a-z0-9._-]{0,99}$/.test(String(value.namespace || ''))
    && /^[a-z0-9][a-z0-9._-]{0,99}$/.test(String(value.name || ''));
  if (channel === 'extension:marketplace-enable') return plainObject(value)
    && /^[a-z0-9][a-z0-9._-]{0,99}$/.test(String(value.namespace || ''))
    && /^[a-z0-9][a-z0-9._-]{0,99}$/.test(String(value.name || '')) && typeof value.enabled === 'boolean';
  if (channel === 'extension:remove') return /^ext-[a-z0-9][a-z0-9-]{1,39}$/.test(String(value || ''));
  if (channel === 'extension:register') {
    if (!plainObject(value)) return false;
    const allowed = new Set(['taskflowExtension', 'id', 'name', 'version', 'description', 'capabilities']);
    return Object.keys(value).every((key) => allowed.has(key)) && value.taskflowExtension === 1
      && /^ext-[a-z0-9][a-z0-9-]{1,39}$/.test(String(value.id || '')) && validString(value.name, 60)
      && /^\d+\.\d+\.\d+$/.test(String(value.version || '')) && validString(value.description || '', 300)
      && Array.isArray(value.capabilities) && value.capabilities.length <= 3 && value.capabilities.every((entry) => ['read:spec', 'read:reports', 'write:artifacts'].includes(entry));
  }
  if (channel === 'stack:remove') return /^custom-[a-z0-9][a-z0-9-]{1,39}$/.test(String(value || ''));
  if (channel === 'stack:save') {
    if (!plainObject(value)) return false;
    const allowed = new Set(['id', 'label', 'family', 'entry', 'depFile']);
    return Object.keys(value).every((key) => allowed.has(key))
      && /^custom-[a-z0-9][a-z0-9-]{1,39}$/.test(String(value.id || ''))
      && validString(value.label, 60) && ['fullstack-js', 'python'].includes(value.family)
      && validString(value.entry || '', 160) && validString(value.depFile || '', 160);
  }
  if (channel === 'audit:create') return plainObject(value) && validDir(value.dir) && /^[a-f0-9]{64}$/.test(String(value.token || ''));
  if (channel === 'retention:preview' || channel === 'retention:apply') {
    if (!plainObject(value) || !validDir(value.dir) || !plainObject(value.policy) || !Number.isFinite(value.policy.days) || value.policy.days < 1 || value.policy.days > 365 || !Array.isArray(value.policy.categories) || !value.policy.categories.every((item) => ['llm', 'tests', 'bundles', 'checkpoints'].includes(item))) return false;
    return channel === 'retention:preview' || /^[a-f0-9]{64}$/.test(String(value.token || ''));
  }
  if (channel === 'retention:restore') return plainObject(value) && validDir(value.dir) && /^\d{4}-\d{2}-\d{2}T[0-9-]+Z$/.test(String(value.runId || ''));
  if (channel === 'project:recent-update') return plainObject(value) && validDir(value.dir) && ['pin', 'unpin', 'remove'].includes(value.action);
  if (channel === 'settings:set') {
    if (!plainObject(value)) return false;
    const allowed = new Set(['engine', 'provider', 'baseUrl', 'apiKey', 'model', 'keyStorage', 'stageModels', 'temperature', 'maxTokens', 'compactExplorer', 'reduceMotion', 'theme']);
    return Object.keys(value).every((key) => allowed.has(key))
      && Object.entries(value).every(([key, entry]) => {
        if (key === 'stageModels') return plainObject(entry) && Object.values(entry).every((model) => validString(model, 256));
        if (key === 'temperature') return Number.isFinite(entry) && entry >= 0 && entry <= 2;
        if (key === 'maxTokens') return Number.isInteger(entry) && entry >= 1024 && entry <= 384000;
        if (key === 'compactExplorer' || key === 'reduceMotion') return typeof entry === 'boolean';
        if (key === 'theme') return entry === 'dark' || entry === 'light';
        return entry == null || validString(entry, 8192);
      });
  }
  if (channel === 'settings:get-provider-key') return validString(value, 64) && /^[a-z0-9._-]+$/i.test(value);
  if (channel === 'settings:test') return plainObject(value) && validString(value.provider, 64) && validString(value.model, 256) && validString(value.apiKey, 8192);
  if (plainObject(value) && Object.prototype.hasOwnProperty.call(value, 'dir') && !validDir(value.dir)) return false;
  return true;
}

module.exports = { validatePayload, validDir, validString };
