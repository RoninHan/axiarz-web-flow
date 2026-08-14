# Changelog

本文件記錄 TaskFlow 應用版本變更(版本源:`app/package.json` 的 `version` 欄位)。

## [0.1.0] - 2026-08-14

### 新增
- Phase 1 核心鏈路:選專案 → 需求 → 規格 → 代碼 → 契約 → 本機預覽 → docs → 續跑
- 引擎抽象層(`engine.js`):自建 prompt 與 pi RPC 子進程雙引擎,`settings.engine` 切換
- pi 子進程 client(`pi-rpc.js`):JSONL over stdio + 隔離 agentDir,繞開 undici/Node 版本衝突
- 複雜度分級(輕量模式,`complexity.js`):依 spec.json 規則判定 S/M/L,輕量需求自動跳過多餘閘門
- 單元測試框架(`node --test`,零依賴):`npm test`

### 已知限制
- API key 以明文存於設定檔(Phase 1 改為安全存儲)
- 契約一致性檢查為字串匹配級(未解析路由/狀態碼)
- pi 引擎需系統 Node ≥ 22.19;打包分發尚未內建 pi + 相容 runtime
