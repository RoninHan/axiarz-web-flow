# Changelog

本文件記錄 TaskFlow 應用版本變更(版本源:`app/package.json` 的 `version` 欄位)。

## [0.1.0] - 2026-08-14

### 新增
- 渲染器遷移 React(`app/src/`):Vite + React 19 + TypeScript + Zustand;五階段完成(構建鏈/狀態機/六面板/對話串流/桌面 IPC 回歸)
- 後端分層架構(Controller/Service/Model/Routes)與多技術棧(Node/Express + Python/FastAPI)
- UI 確認三連改(四欄微調 / UI 預覽作為前端基準 / webview 修復)
- AI Coding 工程化強化(.gitignore/schema.sql/seed.js/完整 README)
- Stage 5/6 深度打磨(靜態檢查 + 測試冒煙)
- Phase 1 核心鏈路:選專案 → 需求 → 規格 → 代碼 → 契約 → 本機預覽 → docs → 續跑
- 引擎抽象層(`engine.js`):自建 prompt 與 pi RPC 子進程,預設「自動路由」
- pi 子進程 client(`pi-rpc.js`):JSONL over stdio + 隔離 agentDir + exit/dispose 兜底
- 複雜度分級(輕量模式,`complexity.js`):依 spec.json 規則判定 S/M/L,輕量需求自動跳過多餘閘門
- 契約檢查(`contract.js`):method+path 正則匹配 + 語意狀態碼(201/204/401/403/404)驗證
- 單元測試框架(`node --test`,零依賴):`npm test`(22 例)
- 真機冒煙驗證(`smoke.cjs`):`npm run smoke`(17 例,無需 API key)
- 真 LLM 鏈路冒煙(`smoke-llm.cjs`):`npm run smoke:llm`(有 key 跑「示例→規格→代碼→契約」,無 key 跳過)
- CI:三平台(win/mac/linux)測試 + 打包矩陣
- 示例需求(待辦事項 API / 內部工單)+ 無 key 演示模式(子視窗 mock 流程)+ token 成本計量

### 安全
- API key 以 `safeStorage` 加密落盤(不可用時降級明文)
- 路徑穿越防護(`pathutil.resolveIn`):readFile/writeFiles/writeTests/generateCode/serveUI/file:open-external 統一防越界

### 已知限制
- pi 引擎需本機安裝 `pi` CLI;打包分發尚未內建 pi + 相容 runtime
- 渲染器為單文件 vanilla JS(1941+ 行),未遷 React
- 審查回修驗證為 file+line 比對(整包重生成後行號漂移可能誤判)
