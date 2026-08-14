const { app, safeStorage } = require('electron');
const fs = require('fs');
const path = require('path');

function file() { return path.join(app.getPath('userData'), 'settings.json'); }

// 是否可用系統安全存儲(macOS Keychain / Windows DPAPI / Linux libsecret)
// 不可用時(如 headless Linux 無 keyring)降級為明文存儲
function canEncrypt() {
  try { return safeStorage.isEncryptionAvailable(); } catch { return false; }
}

// 讀取設定:apiKeyEnc 解密回 apiKey 欄位,對外統一走 apiKey
function readSettings() {
  let s = {};
  try { s = JSON.parse(fs.readFileSync(file(), 'utf8')); } catch { return {}; }
  if (s.apiKeyEnc) {
    try {
      s.apiKey = safeStorage.decryptString(Buffer.from(s.apiKeyEnc, 'base64'));
    } catch {
      s.apiKey = '';   // 解密失敗(如更換系統 keyring)→ 視為未設定
    }
    delete s.apiKeyEnc;
  }
  return s;
}

// 寫入設定:apiKey 加密落盤(不存明文);無法加密時降級明文
function writeSettings(s) {
  const out = Object.assign({}, s);
  if (out.apiKey) {
    if (canEncrypt()) {
      try {
        out.apiKeyEnc = safeStorage.encryptString(out.apiKey).toString('base64');
        delete out.apiKey;
      } catch { /* 加密失敗 → 保留明文 */ }
    }
  } else if (out.apiKeyEnc) {
    delete out.apiKeyEnc;   // key 清空時一併清除加密值
  }
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  fs.writeFileSync(file(), JSON.stringify(out, null, 2));
}

module.exports = { readSettings, writeSettings, canEncrypt };
