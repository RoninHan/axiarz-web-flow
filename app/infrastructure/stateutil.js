// 專案狀態初始化規則保持為純函數，避免開啟既有專案時覆蓋 renderer 的續跑狀態。
function initialProjectState(existing, now = new Date().toISOString()) {
  if (existing && typeof existing === 'object' && !Array.isArray(existing)) {
    if (existing.statuses && typeof existing.statuses === 'object') return existing;
    // 舊版只有 stage 數字：保留原欄位並補出 renderer 新版可恢復的狀態。
    if (Number.isInteger(existing.stage) && existing.stage >= 1) {
      const statuses = {};
      for (let id = 1; id <= 6; id++) {
        statuses[id] = id < existing.stage ? 'done' : id === existing.stage ? 'review' : 'idle';
      }
      return { ...existing, activeStage: existing.stage, statuses, updatedAt: now };
    }
  }
  return {
    activeStage: 1,
    statuses: { 1: 'review' },
    createdAt: now,
    updatedAt: now,
  };
}

module.exports = { initialProjectState };
