const path = require('path');

// 安全解析相對路徑到 base 之下;越界(../、絕對路徑)拋錯
// 純函數,不依賴 Electron,可單元測試
function resolveIn(base, rel) {
  const root = path.resolve(base);
  const fp = path.resolve(root, String(rel || ''));
  if (fp !== root && !fp.startsWith(root + path.sep)) throw new Error('非法路徑');
  return fp;
}

module.exports = { resolveIn };
