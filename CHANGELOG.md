# Changelog

## Phase 27 — 移除導航佔位圓點

- 移除側欄導航項中用 8×8 圓形 Frame 模擬圖標的 `Nav Icon` 佔位節點，避免被誤認為列表項目符號。
- 導航僅保留文字，激活態由深色背景和字重表達；未來接入正式圖標庫後再使用語義化圖標。
- 實際工單設計已重新生成為 295 個節點，`Nav Icon` 數量為 0、OpenPencil 錯誤為 0；92 項單元測試與 28 項桌面冒煙測試通過。

## Phase 26 — OpenPencil 原型幾何修復

- 修復 OpenPencil `.pen` 對二值 padding 陣列按四邊解析造成的左側欄、導航、輸入框、表格與分頁內邊距缺失。
- 指標卡高度由 116 調整為 140，並壓縮內部間距，消除趨勢文字穿出卡片和數據表上移重疊。
- 表格列寬改為根據實際列數分配，業務主列保留寬列，其餘列共享可用寬度，避免首列過窄及多列裁切。
- 側欄與認證品牌區文字改用高對比配色；實際 317 節點工單設計的 OpenPencil 對比度錯誤由 28 降為 0。
- 設計重跑前自動保存 `before-regenerate.fig` revision；92 項單元測試與 28 項桌面冒煙測試通過。

## Phase 25 — 階段操作區統一

- 將重跑、停止、退回、確認等流程操作從內容底部統一移至階段卡片標題欄右上角。
- 標題欄改為彈性布局；窄窗口下操作區換行並保持右對齊，不遮擋階段標題。
- 桌面冒煙新增操作區 DOM 位置與按鈕狀態驗證，92 項單元測試和 28 項桌面冒煙測試通過。

## Phase 24 — 大型設計樹修改可靠性

- 修復 OpenPencil 完整節點樹超過 100KB 時命令輸出被尾部截斷、JSON 解析為 `null`，導致設計 Agent 誤報「節點樹為空」的問題。
- 節點樹改用文件級完整捕獲，送入模型前壓縮為 ID/名稱/類型列表；真正空樹會在模型調用前返回明確讀取錯誤。
- 設計白名單新增安全的 `set_text_align` 操作，支持 LEFT/CENTER/RIGHT；本次實際設計的 317 個節點已成功定位並居中 14 個按鈕文字。
- 92 項單元測試與 27 項桌面冒煙測試全部通過。

## Phase 23 — 生產級 OpenPencil 頁面模板

- 修復設計編譯器把輸入框、按鈕和表格退化成圓點文字清單的核心問題。
- 設計藍圖新增字段、操作、列表列與指標語義，並按 auth/dashboard/list/form/detail 分別編譯真實控件、導航、指標卡、數據表格、分頁、詳情與操作區。
- 增加控件缺省補全、固定文字尺寸與高度、WCAG AA 主色/強調色兜底，避免模型遺漏關鍵控件、文字重疊及低對比度。
- 使用三頁工單系統進行真實 `.pen → .fig → SVG` 驗收，生成 199 個原生節點且 OpenPencil 對比度錯誤為 0；91 項單元測試和 27 項桌面冒煙測試通過。

## Phase 22 — OpenPencil 原生設計階段

- UI 確認改為 Spec → 受控設計藍圖 → 原生 OpenPencil `.pen`/`.fig`，移除第三階段 HTML/CSS/JavaScript 生成與本機靜態服務依賴。
- OpenPencil 原生設計包含固定畫板、頁面、Auto Layout 與顏色變量；LLM 只輸出經服務端校驗的設計藍圖 JSON，不能執行任意代碼。
- 設計預覽改由 OpenPencil 直接從 `.fig` 導出 SVG，修復無界面 PNG 導出缺少中文字形的問題；重新載入可恢復設計、質量報告與預覽。
- AI Coding 明確作為 Design-to-Code 邊界：只在第四階段從已確認 `.fig` 節點、Token、Lint 和設計版本生成前後端。
- 驗證更新為 90 項單元測試與 27 項桌面冒煙測試全部通過。

本文件記錄 TaskFlow 應用版本變更(版本源:`app/package.json` 的 `version` 欄位)。

## [Unreleased]

### 新增
- 新增 Workflow 領域狀態機，以命令驗證 begin / ready / confirm / fail / rerun / revert / interrupt 合法轉移。
- 新增 `.taskflow/workflow.json` 原子快照與 `.taskflow/events.jsonl` 追加式事件日誌，並自動遷移舊版狀態。
- Electron IPC 與 React Store 接入 Workflow Engine；啟動時將未完成工作恢復為 interrupted。
- 新增 Job Manager 與受控 Runner；生成中可從 UI 停止，取消信號可終止 LLM 請求、pi、測試與依賴安裝子進程。
- Runner 限定工作目錄、超時與輸出收集，預設移除常見 LLM API Key 環境變量。
- 新增真 HTTP 契約測試：啟動生成應用後逐端點驗證狀態碼、JSON 關鍵欄位與響應耗時，報告落盤至 `.taskflow/http-contract-report.json`。
- HTTP 契約失败接入最多三轮 AI 自动修复；测试未通过时禁止确认阶段。
- HTTP 契約新增場景編排：優先註冊/登入、遞迴提取 Token、向受保護端點注入 Bearer Token，並額外驗證聲明的 401/403。
- 自動捕獲建立資源返回的 `id/*Id`，解析後續 `:projectId/:taskId` 路徑依賴；每輪使用獨立測試帳號避免資料衝突。
- 新增角色權限矩陣：解析 contract auth 中的 member/owner/manager/admin，驗證目標角色成功、guest 401、低權限角色 403。
- 支援 `.taskflow/test-data.json` 提供不可自助註冊的預置角色帳號；報告僅保留角色與認證結果，不保存 Token。
- 新增跨租戶隔離矩陣：為租戶 A/B 維護獨立 Token 與資源 ID，以 B 訪問 A 的資源並驗證 403/404；報告標示實際 tenantId。
- 跨租戶矩陣擴展到列表與寫入：列表響應不得包含其他租戶的資源 ID/唯一標記，PUT/PATCH/DELETE 不得修改其他租戶資源。
- 列表隔離支援 page/limit 與 offset/limit 多頁掃描；聚合、搜索和導出接口會檢查 JSON、文本中的其他租戶標記及可疑正數統計。
- 列表隔離新增 cursor 分頁追蹤，遞迴識別 `nextCursor`、`next_cursor` 與 `nextToken` 並掃描後續頁。
- HTTP 契約結果除 JSON 外，同步輸出 `.taskflow/http-contract.junit.xml` 與 `.taskflow/http-contract.sarif`，便於 CI 測試報告和代碼掃描平台接入。
- HTTP 契約失敗默認重試一次，可通過 `test-data.json` 配置 0–3 次；重試後通過的端點會標記為 Flaky。
- 原子保存最近 50 次契約摘要到 `.taskflow/http-contract-history.json`，測試頁展示最近五次通過率與 Flaky 趨勢。
- 生成專案的測試執行支持 Docker/Podman 沙箱：禁網、只讀根目錄、丟棄 capabilities、禁止提權並限制 CPU、內存和進程數。
- 沙箱提供 `off/prefer/strict` 策略；容器運行時或本地鏡像不可用時，prefer 明確降級，strict 阻止不安全執行。
- HTTP 契約測試支持顯式啟用容器代理，將生成應用端口只發布到宿主 `127.0.0.1`，並在報告及 UI 中標示實際運行時、鏡像或降級原因。
- 交互預覽支持顯式啟用容器代理；改用 HTTP 就緒探測代替框架特定日誌匹配，停止或超時時按唯一名稱清理容器。
- 內置固定版本 `@earendil-works/pi-coding-agent 0.84.2` 與獨立 Node.js 22.19.0；打包前自動 vendor，避免 Electron Node 20 不符合 pi engine 要求。
- pi 運行時按 `TASKFLOW_PI_BIN`、應用 `resources/pi-runtime`、系統 PATH 的順序發現，並使用獨立 lockfile 保證可重現。
- Agent 對話新增 LLM 請求、Prompt、原始輸出、耗時、finish reason、token、解析錯誤與 API 錯誤日誌；Prompt 與非法響應在專案 `.taskflow/` 留檔。
- 規格 JSON 解析失敗時自動發起一次修復；提供 `smoke:spec` 使用桌面已保存配置驗證真實規格生成且不輸出 API key。
- UI 確認新增 OpenPencil 設計層：檢測內置 CLI，將已生成 HTML/CSS 轉為可編輯 `.fig` 節點樹，並保存版本與來源 manifest。
- OpenPencil 0.14.0 作為獨立打包資源鎖定，復用 Node 22.19 子進程；以最小文件 API 兼容層處理上游 CLI 的 Bun 調用，不載入主進程。
- OpenPencil 設計轉換後自動執行 info、lint、顏色、字體與間距分析，保存結構化質量報告並導出 PNG；UI 確認頁展示節點、錯誤、警告、字體數與設計預覽。
- UI 確認階段的 Agent 對話支持 OpenPencil 增量修改：LLM 只規劃 set_text/fill/font_size/corner_radius/opacity/visible 白名單操作，服務端校驗節點 ID、類型和值域後編譯為固定 Plugin API 腳本。
- AI Coding 接入 OpenPencil Design-to-Code 上下文：生成前抽取節點樹、顏色/字體/間距、Lint 與最近變更；存在設計稿時不再直接複製舊 UI 預覽，並以 SHA-256 `codegen-lock.json` 記錄實際使用的設計版本。
- OpenPencil 預覽新增布局完整性門禁：按有效根 Frame 定向導出；對 HTML 導入後折疊成 100×100 的失真設計停止展示 PNG，明確回退至已確認 HTML/CSS，且 AI Coding 不再採用無效 `.fig` 幾何布局。
- 設計修改前自動備份 `.taskflow/design/revisions/`，最近 50 次操作保存到 `changes.json`；寫回後重新執行質量分析並刷新預覽。

### 修復
- 桌面新項目不再展示功能、模型、API 與代碼 Mock；規格生成期間改為 Skeleton，無真實規格時顯示明確空狀態，瀏覽器演示模式仍保留示例數據。
- 項目恢復結果增加當前目錄校驗，避免快速切換項目時舊規格覆蓋新項目。
- 預覽啟動不再因普通 `error` 文本誤判失敗，HTTP 就緒探測增加單次結算保護；應用退出時顯式停止預覽。
- Workflow 與契約歷史原子寫入改用唯一臨時文件，避免同進程並發覆蓋；HTTP/預覽具名容器增加退出兜底清理。
- Job Manager 限制已結束歷史數量且保留運行中工作；Windows 容器命令不再經過 shell。
- 規格確認保留 API request/response 與未知擴展欄位，並等待規格落盤成功後才推進。
- 重跑執行真實階段任務；新增 failed/interrupted 狀態，契約缺失時禁止進入測試。
- 開啟既有專案不再覆蓋 `.taskflow/state.json`，續跑時恢復規格、修改要求與契約狀態。
- 規格數據模型欄位名稱與約束編輯不再誤改表名或把約束陣列寫成字串。
- DeepSeek V4 結構化生成顯式關閉默認 thinking，避免推理 token 耗盡輸出額度導致 JSON 在中途截斷；同時啟用 JSON response format 並提高結構化輸出上限。

### 調整
- UI 確認改為 sandbox iframe 載入真實生成頁面，暫時下線未閉環的元素級微調。
- MVP UI 暫時只開放 Node.js + Express + SQLite 和本機運行；複雜度自動模式暫時隱藏。
- 對話修改要求在桌面模式落盤，演示模式明確提示不修改真實文件。

### 工程
- `start`、`dist` 自動建置/驗證 React 渲染器；CI 加入 typecheck、Vite build 與 Electron smoke。
- 冒煙測試缺少 `build/index.html` 時改為失敗，不再靜默跳過。
- 新增專案狀態初始化、Workflow、Job Manager、Runner、HTTP 契約、認證、角色、租戶隔離、分頁、聚合、游標、標準報告、Flaky 重試、歷史、容器沙箱、pi runtime、收口、Mock 隔離、LLM 可觀測性與 OpenPencil 適配/質量分析/安全修改/Design-to-Code 回歸測試，單元測試增至 84 項、桌面冒煙維持 26 項。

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
- pi 引擎的舊限制已解除：現在由獨立 Node 22 runtime 啟動內建 CLI。
- 渲染器為單文件 vanilla JS(1941+ 行),未遷 React
- 審查回修驗證為 file+line 比對(整包重生成後行號漂移可能誤判)
