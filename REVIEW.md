# TaskFlow 改造回顧與驗收清單

日期:2026-08-14 | 範圍:五階段工程改造 + AI-DLC 輕量模式 + 三層測試

本文記錄本次對 TaskFlow 的改動總覽、驗收方式與已知限制,供開發者/負責人交接與驗證。

---

## 一、改動總覽(21 個提交,由舊到新)

| # | Commit | 內容 |
|---|---|---|
| 1 | `555633e` | **Phase 0 工程地基**:git init + `.gitignore` + `CHANGELOG.md` + README 同步 |
| 2 | `38a0e06` | **Phase 1 信任與安全**:API key `safeStorage` 加密落盤 + 路徑穿越修復 + 隱私措辭收斂 |
| 3 | `01f0bf7` | **Phase 2 引擎**:pi-rpc 健壯性 + pi 契約重試 + 引擎自動路由 + prompt 進度事件 |
| 4 | `184b516` | **Phase 3 工程品質**:抽可測純邏輯 + 契約檢查升級 + CI 三平台矩陣 |
| 5 | `6c53206` | **Phase 4 產品體驗**:示例需求 + 無 key 演示模式 + token 成本計量 |
| 6 | `fa84576` | **真機冒煙驗證**:`smoke.cjs`(17 例,無需 key) |
| 7 | `01d2304` | **真 LLM 鏈路冒煙**:`smoke-llm.cjs`(有 key 端到端,無 key 跳過) |
| 8 | `53b8a3a` | **回顧文檔**:`REVIEW.md` 改造回顧與驗收清單 |
| 9 | `c43b4ec` | **規格編輯落盤**:`spec:save` IPC + `collectSpec` 重建完整規格 + `stripFences` 去重 |
| 10 | `bc71a11` | **P1 收尾**:`fix()` 解耦注入 + 移除 `callLLM` 未用 `json` 參數 + tree/walk 差異註解 |
| 11 | `dfc2da1` | **方案 A(rawSpec 保真)**:feature/API 編輯寫回 + request/response 唯讀 + rawSpec 落盤 |
| 12 | `c46c864` | **P2 收尾**:串流持久化 + 審查優先序/語意回驗 + spike 文檔修正 |
| 13 | `8b253b1` | **回顧文檔同步**:REVIEW.md 補至 12 提交 + 已知限制/建議更新 |
| 14 | `5187c8a` | **UI 多欄微調**:文字/字型/顏色/背景 四欄,兌現 PRD 微調承諾 |
| 15 | `7281c1a` | **方案 A(UI 作為前端基準)**:Stage 4 前端採用確認過的 UI 預覽 |
| 16 | `d50c96a` | **修復 UI 預覽空白**:serveUI 路徑解析回歸(URL 去前導斜線) |
| 17 | `a53c908` | **AI Coding 工程化**:.gitignore/schema.sql/seed.js/完整 README + 契約強制 |
| 18 | `9ae36a9` | **回顧文檔同步**:REVIEW.md 補至 17 提交 |
| 19 | `e35cead` | **後端分層架構**:Controller/Service/Model/Routes 四層 |
| 20 | `e0011d9` | **多技術棧**:Node/Express + Python/FastAPI 生成/契約/測試/預覽依棧動態化 |
| 21 | `d45e754` | **審查依棧採集**:修復 FastAPI 專案審查漏掉 Python 後端的盲區 |

> AI-DLC 的「複雜度分級 + 快路徑」(輕量模式)在 commit `555633e` 與 `01f0bf7` 中落地:規格確認時依 spec.json 自動判定 S/M/L,輕量需求只保留「規格確認」一個人工閘門,其餘階段自動跑通並出報告。

---

## 二、新增 / 修改文件

**新增(源碼)**
- `app/services/complexity.js` — 複雜度分級(純函數)
- `app/services/pathutil.js` — 安全路徑解析(純函數)
- `app/services/jsonutil.js` — LLM JSON 提取(純函數)
- `app/services/contract.js` — 契約檢查(純函數)
- `app/test/*.test.js` — 4 個單元測試檔
- `app/smoke.cjs` / `app/smoke-llm.cjs` — 冒煙驗證腳本
- `.github/workflows/ci.yml` — CI 三平台矩陣

**新增(文檔/配置)**
- `.gitignore`、`CHANGELOG.md`

**修改**
- `app/main.js`、`app/preload.js`、`app/package.json`
- `app/services/settings.js`、`project.js`、`generate.js`、`llm.js`、`engine.js`、`pi-rpc.js`
- `index.html`(渲染層)、`README.md`、`PRD.md`

---

## 三、驗收清單

### A. 自動化驗證(本機即可,無需 key)

| 檢查 | 命令 | 狀態 |
|---|---|---|
| 單元測試 | `cd app && npm test` | ✅ 24/24 |
| 真機冒煙(服務層 + 渲染層 + IPC 橋接) | `cd app && npm run smoke` | ✅ 17/17 |
| 真 LLM 鏈路冒煙(需 key,無 key 自動 SKIP) | `cd app && DEEPSEEK_API_KEY=sk-... npm run smoke:llm` | ⬜ 待本機執行 |

### B. 手動驗證(需真機 + API key)

| 檢查 | 操作 | 預期 |
|---|---|---|
| 完整鏈路 | `npm start` → 選專案 → 點「示例」→「重新分析」→ 確認規格 → 生成 → 預覽 | 一路跑通,header 顯示 token 用量 |
| UI 確認(真渲染 + 微調) | 階段 3 → webview 渲染 → 點擊元素 → 改文字/字型/顏色/背景 → 套用 → 確認 | webview 正常顯示;微調即時生效並記錄 |
| 前端基準(方案 A) | 確認 UI 後進入階段 4 生成 | 生成的 `public/index.html`/`style.css` 與預覽一致 |
| 工程化產物 | 階段 4 完成後看專案資料夾 | 含 `.gitignore`、`seed.js`、`schema.sql`、完整 `README.md` |
| 後端分層 | 看生成的後端 | Controller/Service/Model/Routes 四層分離 |
| 多技術棧 | 規格選「Python 全棧」→ 生成 | 產出 `main.py`/`routers`/`models` + `requirements.txt`;`pytest` 可跑 |
| 輕量模式 | 用「待辦事項 API」示例(單表)→ 確認規格後 | 階段 3/4/5/6 自動完成,僅規格一個閘門 |
| 引擎自動路由 | `Cmd+,` → 引擎選「自動路由(預設)」 | 代碼走 prompt,測試/審查在有 pi 時走 pi |
| 演示模式 | 無 key 啟動 → 啟動畫面「進入演示模式」 | 子視窗走 mock 流程 |
| key 加密 | 設定 key → 檢查 `userData/settings.json` | 檔案內無明文 key(有 keyring 時) |

### C. 待驗證(需外部條件)

| 檢查 | 條件 | 狀態 |
|---|---|---|
| CI 打包矩陣 | 推送到 GitHub(尚未 remote) | ⬜ 待推送後生效 |
| 三平台安裝包 | CI 或本機 `npm run dist` | ⬜ 待驗證 |
| pi 引擎端到端 | 本機裝 `pi` + Node ≥22.19 | ⬜ 待驗證 |

---

## 四、已知限制與遺留

1. **pi 打包分發**:`pi` CLI 需本機安裝;打包未內建 pi + 相容 runtime(PRD 屬 Phase 4+)。
2. **渲染器已遷移 React**(`app/src/`,五階段完成):舊版單文件 vanilla 已移除;store 單檔 ~500 行,可再拆分。
3. **API 契約 request/response 為唯讀摘要**(方案 B 未做):方法/路徑/權限可編輯,但 request body 目前是唯讀顯示,完整編輯留待有需求再上。
4. **safeStorage 降級**:無 keyring 環境(如 headless Linux)會降級為明文存儲。
5. **prompt 引擎非逐 token 串流**:改以「粗粒度進度事件」(`tool_execution_start`)提供進度感,未做 SSE 逐字串流(pi 引擎已是逐 token 串流且會持久化)。
6. **技術棧僅兩類實作**:Node/Express 與 Python/FastAPI;next/vue/supabase 目前回退 Express(標記規劃中)。FastAPI 前端仍為純 HTML/JS,且 pip 用全域環境(未建 venv)。

---

## 五、建議下一步(按性價比)

1. **推 GitHub → 跑 CI 打包矩陣**(解鎖三平台安裝包驗證)。
2. **真機走查一遍完整鏈路 + `smoke:llm`**(補齊 A/B 的 ⬜)。
3. **渲染器拆分 / 遷 React**(在加測試/審查 UI 前,設行數臨界點觸發)。
4. **pi 打包策略**:內建 pi + Node22,或明確標註「pi 引擎需自裝」。
5. **API 契約 request/response 真編輯(方案 B)**:若有真實用戶想改請求體再上。
