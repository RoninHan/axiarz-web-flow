const { app, safeStorage } = require('electron');
const fs = require('fs');
const path = require('path');

function file() { return path.join(app.getPath('userData'), 'settings.json'); }
let sessionApiKey = '';

// 是否可用系統安全存儲(macOS Keychain / Windows DPAPI / Linux libsecret)
// 不可用時(如 headless Linux 無 keyring)降級為明文存儲
function canEncrypt() {
  try { return safeStorage.isEncryptionAvailable(); } catch { return false; }
}

// 讀取設定:apiKeyEnc 解密回 apiKey 欄位,對外統一走 apiKey
function readSettings() {
  let s = {};
  try { s = JSON.parse(fs.readFileSync(file(), 'utf8')); } catch { s = {}; }
  const hadEncryptedKey = !!s.apiKeyEnc;
  if (s.apiKeyEnc) {
    try {
      s.apiKey = safeStorage.decryptString(Buffer.from(s.apiKeyEnc, 'base64'));
    } catch {
      s.apiKey = '';   // 解密失敗(如更換系統 keyring)→ 視為未設定
    }
    delete s.apiKeyEnc;
  }
  // 旧版本可能保存过明文：读入当前会话后立即从磁盘移除，绝不继续保留。
  if (s.apiKey && !hadEncryptedKey) {
    sessionApiKey = String(s.apiKey);
    delete s.apiKey;
    try { fs.writeFileSync(file(), JSON.stringify(s, null, 2)); } catch {}
  }
  return { ...s, apiKey: s.apiKey || sessionApiKey, encryptionAvailable: canEncrypt(), keyStorage: s.keyStorage || (canEncrypt() ? 'system' : 'session') };
}

// 寫入設定:apiKey 加密落盤(不存明文);無法加密時降級明文
function writeSettings(s) {
  const out = Object.assign({}, s);
  if (out.apiKey) {
    if (canEncrypt()) {
      out.apiKeyEnc = safeStorage.encryptString(out.apiKey).toString('base64');
      out.keyStorage = 'system';
      sessionApiKey = '';
      delete out.apiKey;
    } else if (out.keyStorage === 'session') {
      sessionApiKey = String(out.apiKey);
      delete out.apiKey;
      delete out.apiKeyEnc;
      out.keyStorage = 'session';
    } else {
      const error = new Error('系统安全存储不可用，API Key 只能选择“仅当前会话”且不会写入磁盘');
      error.code = 'SECURE_STORAGE_UNAVAILABLE';
      throw error;
    }
  } else if (out.apiKeyEnc) {
    delete out.apiKeyEnc;   // key 清空時一併清除加密值
  }
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  delete out.encryptionAvailable;
  fs.writeFileSync(file(), JSON.stringify(out, null, 2));
  return { encryptionAvailable: canEncrypt(), keyStorage: out.keyStorage || 'system' };
}

module.exports = { readSettings, writeSettings, canEncrypt };
