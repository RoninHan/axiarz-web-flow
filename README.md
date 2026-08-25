# TaskFlow — AI 開發流水線(桌面應用)

從需求到可運行全棧應用的「帶品質閘門」AI 開發流水線。跨平台桌面應用(macOS / Windows / Linux)。

> 一句話:「與其讓 AI 亂跑 30 分鐘生成偏離需求的代碼,不如花 10 分鐘確認規格和 UI,讓生成一次到位。」

> **隱私說明**:生成代碼留在本機;但**需求文本與規格會發送給所選 LLM API**,完全離線閉環需本地模型(規劃中,F17)。

## 核心流程

```
[0 選擇專案] → [1 需求輸入] → [2 規格確認] → [3 UI 確認] → [4 AI Coding] → [5 AI Test] → [6 AI Review]
                  人工閘門         人工閘門      人工閘門     人工閘門        人工閘門        人工閘門
                  → docs/ 每階段自動生成 md(參考 AI-DLC)
```

- 每階段有結構化產物與**人工確認閘門**,可退回、級聯失效
- 規格確認 = 功能 / 數據模型 / API 契約(RESTful 硬性)/ 技術選型(選擇式)/ 部署方案
- 測試失敗自動觸發 AI 修復循環;契約缺失自動重生成
- 所有進度寫入專案 `.taskflow/`,重啟自動續跑

## 目錄結構

```
├── PRD.md            # 產品需求文檔(v0.2,桌面版)
├── CHANGELOG.md      # 應用版本變更記錄(版本源:app/package.json)
├── REVIEW.md         # 改造回顧與驗收清單
├── SPIKE-pi-p0.md    # pi 集成技術決策(為何採 RPC 子進程)
├── index.html        # 交互原型 = Electron renderer(雙模式:瀏覽器 mock / 桌面真實鏈路)
└── app/              # Electron 桌面應用
    ├── main.js           # 主進程:視窗、原生菜單(Setting Cmd+,)、IPC、本機預覽
    ├── preload.js        # contextBridge → window.taskflow
    ├── packages/
    │   ├── domain/       # Workflow 純狀態機、命令與合法轉移
    │   ├── application/  # Workflow 持久化、事件日誌與 Job 生命周期
    │   └── agent-sdk/    # 專屬 Agent Harness SDK（狀態、工具、策略、Worker）
    ├── modules/          # planning/design/codegen/testing/review/workspace 等領域模組
    ├── infrastructure/   # 進程、沙箱、文件、設定、診斷與 IPC 基礎設施
    ├── src/              # React Renderer
    ├── webview-preload.js# UI 確認閘門:捕捉 webview 元素點擊
    ├── test/             # 單元測試(node --test,零依賴;npm test)
    └── spike-*.cjs       # pi 集成自檢腳本(dev 用,見 SPIKE-pi-p0.md)
```

## 運行

```bash
cd app
npm install          # 首次
npm start            # 先建置 React 渲染器，再啟動桌面應用
npm test             # 240+ 項自動測試
npm run verify       # typecheck + 單元測試 + React 生產建置
npm run smoke        # 真機冒煙驗證(26 例,無需 API key)
npm run smoke:llm    # 真 LLM 鏈路冒煙(需 DEEPSEEK_API_KEY,示例→規格→代碼→契約)
npm run smoke:spec   # 使用桌面已保存配置做真實規格生成診斷(不輸出 API key)
```

> 渲染器為 React(`app/src/`,Vite 建置產物在 `app/build/`);舊版 vanilla 已移除(見 REACT-MIGRATION.md)。

瀏覽器演示模式(無 Electron,mock 流程):`cd app && npm run dev:web`。

## 打包(三平台安裝包)

```bash
cd app
npm run dist         # 自動 verify 後產出 dist/ 下 dmg / NSIS exe / AppImage+deb
```

## 使用

1. 啟動 → 選擇專案資料夾(原生對話框);未設定 API key 時可直接「進入演示模式」(子視窗 mock 流程,無需 key)
2. `Cmd+,` 設定 LLM(OpenAI / DeepSeek / GLM / Kimi / Anthropic,切換自動填默認)
3. 階段 1 輸入需求(可點「示例」載入範例)→ 「重新分析」→ AI 生成規格(五塊);header 顯示 token 用量
4. 確認規格 → AI 生成全棧代碼(契約檢查自動修正)
5. 「預覽」→ 本機自動 `npm install` + 啟動,跳出預覽視窗
6. 每階段確認後,`docs/` 自動生成對應 md 文檔(可交付客戶)

## 引擎切換（TaskFlow Agent / 結構化生成 / Pi 兼容）

- `Cmd+,` →「引擎」下拉：預設「TaskFlow Agent 自動路由」。AI Coding、AI Test、AI Review 和回修均由專屬 Agent Harness 執行；通用技術棧由工作區識別、模型 Session 和受控工具循環完成，不依賴 Pi。
- 「結構化生成」保留為確定性生成兼容模式；「Pi 兼容模式」只有在使用者明確選擇時才啟動 Pi，不會因 Pi 缺失阻斷預設流程。
- **Pi 兼容運行時**：打包前 `npm run vendor:pi` 會固定準備 `pi 0.84.2 + Node 22.19.0`；運行時按 `TASKFLOW_PI_BIN` → 內建 runtime → 系統 PATH 的順序發現。

## 技術棧策略

- Express + SQLite 具備完整確定性生成與測試適配器。
- Next.js、NestJS、Django、Spring Boot、Laravel 以及工作區已識別的 Node.js、Python、Java、Go、Rust 等工程由通用 Agent 模式接管；已有工程優先延續實際技術棧，新工程可使用預設或自定義技術棧描述。
- 通用 Agent 會規劃可恢復的多任務執行，所有文件與命令操作經過 Harness schema、策略與安全審計；失敗、取消或 Worker 異常均回滾未提交任務。
- Coding 完成前會執行框架無關契約與語法掃描，以及實際的 Node typecheck/build/test、Maven/Gradle、Python、Go、Rust 或 Composer 質量命令；任何失敗都會阻止進入 AI Test。

## 現狀

- Phase 1 Workflow Engine 已完成:命令式合法轉移、原子快照、事件日誌、舊狀態遷移、崩潰恢復與 React/Electron 串接。
- Phase 2 Job Runner 已完成:統一 Job 生命周期、停止操作、LLM Abort、pi/測試/安裝子進程終止、敏感環境變量隔離。
- Phase 3 真 HTTP 契約測試已完成:啟動生成應用、逐端點探測狀態碼/JSON 欄位、生成樣例請求並接入自動修復循環。
- Phase 4 認證與依賴編排已完成:註冊/登入、Token 提取、授權與未授權雙場景、資源 ID 捕獲及路徑參數串接。
- Phase 5 角色權限矩陣已完成:member/owner/manager/admin 身份、允許/401/403 三場景與本機測試帳號配置。
- Phase 6 跨租戶隔離已完成:租戶 A/B 獨立身份與資源上下文，驗證跨租戶讀取返回 403/404。
- Phase 7 租戶隔離深化已完成:列表資料洩漏偵測，以及跨租戶 PUT/PATCH/DELETE 寫入隔離。
- Phase 8 分頁與聚合隔離已完成:多頁列表掃描，以及 search/stats/summary/dashboard/report/export 的 JSON/文本洩漏檢查。
- Phase 9 游標分頁與標準報告已完成:自動追蹤 `nextCursor/next_cursor/nextToken`，並輸出 JSON、JUnit XML 與 SARIF 2.1.0。
- Phase 10 Flaky 重試與歷史趨勢已完成:契約失敗默認重試一次、標記重試通過項，原子保留最近 50 次結果並在 UI 顯示趨勢。
- Phase 11 測試執行沙箱已完成:Docker/Podman 無網絡容器、只讀根文件系統、能力移除、禁止提權及 CPU/內存/進程限制，支持安全降級與嚴格阻斷。
- Phase 12 HTTP 契約容器代理已完成:可選容器啟動生成應用、僅映射本機回環端口，沿用只讀根目錄、能力移除、禁止提權與資源配額，UI 顯示實際沙箱狀態。
- Phase 13 交互預覽容器代理已完成:可選容器啟動預覽、HTTP 就緒探測、本機回環端口映射、UI 沙箱狀態提示及具名容器定向清理。
- Phase 14 pi 內置運行時已完成:固定 pi/Node 版本、獨立鎖文件、打包資源複製、環境變量/內建/PATH 三級發現及真 CLI 啟動驗證。
- Phase 15 發布前收口已完成:修復預覽誤判、並發原子寫衝突、Job 歷史增長、Windows 沙箱 shell 邊界與容器退出清理，桌面冒煙加入真 pi runtime 啟動。
- Phase 16 Mock/真實數據隔離已完成:桌面模式默認空規格、生成中 Skeleton、無規格提示、切換項目防競態；Mock 僅在瀏覽器演示流程注入。
- Phase 17 LLM 可觀測性與規格恢復已完成:Agent 對話顯示 Prompt、模型、耗時、輸出、finish reason、token 與錯誤；Prompt 和非法原始響應分別保存至 `.taskflow/prompts/`、`.taskflow/llm-failures/`，規格 JSON 失敗自動修復一次。DeepSeek V4 結構化生成關閉 thinking，避免推理 token 截斷輸出。
- Phase 18 OpenPencil CLI 集成已完成:內置鎖定 `@open-pencil/cli 0.14.0`，復用獨立 Node 22 運行時，UI 確認可將 HTML/CSS 預覽轉為 `.taskflow/design/source.fig` 與 manifest；CLI 子進程隔離 LLM 金鑰並限制設計根目錄。MCP 設計 Agent 尚未接入。
- Phase 19 OpenPencil 設計質量門禁已完成:生成 `.fig` 後自動分析頁面/節點、顏色、字體、間距與 Lint，輸出 `.taskflow/design/quality-report.json` 和 `preview.png`，UI 顯示錯誤/警告與設計預覽。當前為可見的人工確認門禁，尚未自動修復設計問題。
- Phase 20 OpenPencil Design Agent 已完成:UI 確認階段的右側對話會將自然語言要求規劃為白名單節點操作，校驗節點/類型/值域後由固定 Figma Plugin API 腳本寫回 `.fig`；每次修改前保留 revision，之後自動復檢並保存最近 50 次變更。未執行模型生成的任意 JavaScript。
- Phase 21 OpenPencil Design-to-Code 已完成:AI Coding 讀取已確認 `.fig` 的節點樹、視覺 Token、質量報告與最近變更，以設計稿作為前端生成的最高優先級基準；每次生成保存 SHA-256 設計版本鎖，避免修改設計後仍沿用舊 HTML。
- Phase 22 階段邊界重構已完成:UI 確認直接由規格生成 OpenPencil 原生 `.pen`/`.fig` 設計，不再提前生成 HTML/CSS/業務 JavaScript；預覽由 OpenPencil 從 `.fig` 導出 SVG，重新載入可恢復。確認後才由 AI Coding 讀取設計節點與 Token 生成真正前後端。
- Phase 23 生產頁面模板已完成:OpenPencil 編譯器按認證、儀表盤、列表、表單、詳情生成真實控件與業務結構，包含導航、搜索/篩選、數據表格、分頁、狀態、操作區和必填字段；具備缺省補全、文字幾何約束與 WCAG AA 色彩兜底。
- Phase 24 大型設計修改可靠性已完成:節點樹使用完整文件捕獲並壓縮後交給設計 Agent，避免超過輸出上限時解析為空；白名單增加文字水平對齊操作，可安全修改 LEFT/CENTER/RIGHT。
- Phase 25 階段操作布局已完成:重跑、停止、退回、確認統一放置於階段卡片標題欄右上角，窄窗口下自動換行並保持右對齊。
- Phase 26 原型幾何修復已完成:修正 OpenPencil 四邊 padding、側欄導航、指標卡溢出、動態表格列寬和分頁內距，並在重新生成設計前自動保存 revision；實際工單設計對比度錯誤為 0。
- Phase 27 導航佔位清理已完成:移除側欄導航中的圓點假圖標，僅用背景與字重呈現激活狀態；正式圖標資源接入前不再生成無語義佔位圖形。
- Phase 28 專屬 Agent Harness 已完成：`@taskflow/agent-sdk` 統一狀態機、事件、工具、策略、預算、取消、持久化與 Session Adapter；Coding/Test/Review/回修控制循環在可信 Worker 中執行，主進程提供受控工具，Pi 降級為顯式兼容會話。
- Phase 29 通用 Coding 質量門禁已完成：移除“寫過文件即通過”的占位邏輯，新增多技術棧契約、語法、類型、構建與既有測試驗證；命令輸出完整收集並脫敏，宿主密鑰不傳入生成工程。
- Phase 30 Coding 自修復閉環已完成：最終契約、語法、構建或回歸門禁失敗時，專屬 Agent 最多執行兩輪受控修復與完整復驗；每輪都有宿主快照、審計、失敗回滾和事件記錄，中斷恢復會重建已完成任務的文件清單。
- Pi 兼容引擎已集成（RPC 子進程）；內建獨立 Node 22.19 避免 Electron 33 的 Node 20 運行時衝突（見 SPIKE-pi-p0.md）。
- 角色測試可在專案 `.taskflow/test-data.json` 配置預置帳號：`{"auth":{"actors":[{"role":"admin","email":"...","password":"...","register":false}]}}`；Token 不會寫入報告。
- 契約重試次數可在 `.taskflow/test-data.json` 配置：`{"contract":{"retries":2}}`，範圍 0–3，默認 1 次。
- 測試沙箱可在 `.taskflow/test-data.json` 配置：`{"execution":{"mode":"strict","image":"node:22-alpine","memory":"512m","cpus":1,"pids":128}}`；`mode` 支持 `off/prefer/strict`，默認 `prefer`。
- HTTP 契約容器代理需額外設置 `execution.http: true`；其 bridge 網絡允許應用啟動及回環端口探測，不等同 Phase 11 測試容器的完全斷網模式。
- 交互預覽容器代理需額外設置 `execution.preview: true`；依賴仍在宿主安裝，容器只負責隔離應用運行。
- 未完成:正式發布渠道驗證；依你的決定，應用圖標、macOS 簽名與公證暫時跳過。
