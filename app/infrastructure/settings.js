const { app, safeStorage } = require('electron');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function file() { return path.join(app.getPath('userData'), 'settings.json'); }
const sessionApiKeys = Object.create(null);

function canEncrypt() {
  try { return safeStorage.isEncryptionAvailable(); } catch { return false; }
}

function providerName(value) {
  return String(value || 'openai').trim().toLowerCase() || 'openai';
}

function modelFingerprint(settings, apiKey) {
  return crypto.createHash('sha256').update([providerName(settings.provider), String(settings.model || ''), String(settings.baseUrl || ''), String(apiKey || '')].join('\0')).digest('hex');
}

function readRawSettings() {
  try { return JSON.parse(fs.readFileSync(file(), 'utf8')); } catch { return {}; }
}

function writeRawSettings(value) {
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  fs.writeFileSync(file(), JSON.stringify(value, null, 2));
}

// 旧版只有一个 apiKey/apiKeyEnc。迁移时只归入当时选中的供应商，绝不复制给其他供应商。
function migrateLegacyKeys(value) {
  const settings = { ...value };
  const provider = providerName(settings.provider);
  const apiKeysEnc = settings.apiKeysEnc && typeof settings.apiKeysEnc === 'object' && !Array.isArray(settings.apiKeysEnc)
    ? { ...settings.apiKeysEnc }
    : {};
  let changed = false;
  if (settings.apiKeyEnc) {
    if (!apiKeysEnc[provider]) apiKeysEnc[provider] = settings.apiKeyEnc;
    delete settings.apiKeyEnc;
    changed = true;
  }
  // 旧版明文 Key 只读入当前会话，随后立即从磁盘移除。
  if (settings.apiKey) {
    sessionApiKeys[provider] = String(settings.apiKey);
    delete settings.apiKey;
    changed = true;
  }
  if (Object.keys(apiKeysEnc).length) settings.apiKeysEnc = apiKeysEnc;
  else delete settings.apiKeysEnc;
  return { settings, changed };
}

function decryptProviderKey(settings, provider) {
  const encrypted = settings.apiKeysEnc && settings.apiKeysEnc[provider];
  if (encrypted) {
    try { return safeStorage.decryptString(Buffer.from(encrypted, 'base64')); } catch { return ''; }
  }
  return sessionApiKeys[provider] || '';
}

function readSettings() {
  const migrated = migrateLegacyKeys(readRawSettings());
  if (migrated.changed) { try { writeRawSettings(migrated.settings); } catch {} }
  const settings = migrated.settings;
  const provider = providerName(settings.provider);
  const publicSettings = { ...settings };
  delete publicSettings.apiKeysEnc;
  return {
    ...publicSettings,
    apiKey: decryptProviderKey(settings, provider),
    modelReady: !!settings.modelValidation && settings.modelValidation.fingerprint === modelFingerprint(settings, decryptProviderKey(settings, provider)),
    modelValidation: settings.modelValidation ? { provider: settings.modelValidation.provider, model: settings.modelValidation.model, testedAt: settings.modelValidation.testedAt } : null,
    encryptionAvailable: canEncrypt(),
    keyStorage: settings.keyStorage || (canEncrypt() ? 'system' : 'session'),
  };
}

function readProviderApiKey(providerValue) {
  const migrated = migrateLegacyKeys(readRawSettings());
  if (migrated.changed) { try { writeRawSettings(migrated.settings); } catch {} }
  return decryptProviderKey(migrated.settings, providerName(providerValue));
}

function writeSettings(input) {
  const migrated = migrateLegacyKeys(readRawSettings());
  const existing = migrated.settings;
  const out = { ...existing, ...input };
  const provider = providerName(out.provider);
  const apiKeysEnc = existing.apiKeysEnc && typeof existing.apiKeysEnc === 'object' && !Array.isArray(existing.apiKeysEnc)
    ? { ...existing.apiKeysEnc }
    : {};
  const hasApiKey = Object.prototype.hasOwnProperty.call(input, 'apiKey');
  const previousKey = decryptProviderKey(existing, providerName(existing.provider));
  const changesModelIdentity = ['provider', 'model', 'baseUrl'].some((key) => Object.prototype.hasOwnProperty.call(input, key) && input[key] !== existing[key])
    || (hasApiKey && String(input.apiKey || '') !== String(previousKey || ''));
  if (changesModelIdentity) delete out.modelValidation;

  if (hasApiKey && input.apiKey) {
    if (out.keyStorage === 'session') {
      sessionApiKeys[provider] = String(input.apiKey);
      delete apiKeysEnc[provider];
      out.keyStorage = 'session';
    } else if (canEncrypt()) {
      apiKeysEnc[provider] = safeStorage.encryptString(String(input.apiKey)).toString('base64');
      delete sessionApiKeys[provider];
      out.keyStorage = 'system';
    } else {
      const error = new Error('系统安全存储不可用，API Key 只能选择“仅当前会话”且不会写入磁盘');
      error.code = 'SECURE_STORAGE_UNAVAILABLE';
      throw error;
    }
  } else if (hasApiKey) {
    delete apiKeysEnc[provider];
    delete sessionApiKeys[provider];
  }

  if (Object.keys(apiKeysEnc).length) out.apiKeysEnc = apiKeysEnc;
  else delete out.apiKeysEnc;
  delete out.apiKey;
  delete out.apiKeyEnc;
  delete out.encryptionAvailable;
  writeRawSettings(out);
  return { encryptionAvailable: canEncrypt(), keyStorage: out.keyStorage || 'system' };
}

function markModelValidated(candidate) {
  const migrated = migrateLegacyKeys(readRawSettings());
  const settings = migrated.settings;
  settings.modelValidation = { provider: providerName(candidate.provider), model: String(candidate.model || ''), testedAt: new Date().toISOString(), fingerprint: modelFingerprint(candidate, candidate.apiKey) };
  writeRawSettings(settings);
  return settings.modelValidation;
}

module.exports = { readSettings, readProviderApiKey, writeSettings, markModelValidated, canEncrypt, providerName, migrateLegacyKeys };
