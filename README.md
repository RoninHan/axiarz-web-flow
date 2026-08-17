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
    ├── webview-preload.js# UI 確認閘門:捕捉 webview 元素點擊
    ├── test/             # 單元測試(node --test,零依賴;npm test)
    ├── spike-*.cjs       # pi 集成自檢腳本(dev 用,見 SPIKE-pi-p0.md)
    └── services/
        ├── settings.js   # LLM 設定(系統用戶目錄)
        ├── project.js    # 專案/.taskflow/docs/狀態續跑/文件樹
        ├── llm.js        # 供應商調用(OpenAI/DeepSeek/GLM/Kimi/Anthropic,零 SDK)
        ├── generate.js   # spec→全棧代碼生成(Express+SQLite+純前端)+契約檢查+自動重生成
        ├── engine.js     # 引擎抽象層:自建 prompt / pi 子進程(settings.engine 切換)
        ├── pi-rpc.js     # pi --mode rpc 子進程 client(JSONL)+ 隔離 agentDir
        ├── complexity.js # 複雜度分級(輕量模式):spec→S/M/L + 閘門計畫
        └── tests.js      # 執行 node --test,解析 pass/fail
```

## 運行

```bash
cd app
npm install          # 首次
npm run build:web    # 建置 React 渲染器(輸出 build/)
npm start            # 啟動桌面應用(React 版默認;build/ 不存在時回退舊版 vanilla)
npm test             # 單元測試(29 例)
npm run smoke        # 真機冒煙驗證(25 例,無需 API key)
npm run smoke:llm    # 真 LLM 鏈路冒煙(需 DEEPSEEK_API_KEY,示例→規格→代碼→契約)
```

> 渲染器已遷移 React(`app/src/`),Vite 建置產物在 `app/build/`;舊版 vanilla `index.html` 保留作回退,待真機驗證後刪除(見 REACT-MIGRATION.md)。

瀏覽器演示模式(無 Electron,mock 流程):直接打開 `index.html`。

## 打包(三平台安裝包)

```bash
cd app
npm run dist         # 產出 dist/ 下 dmg / NSIS exe / AppImage+deb
```

## 使用

1. 啟動 → 選擇專案資料夾(原生對話框);未設定 API key 時可直接「進入演示模式」(子視窗 mock 流程,無需 key)
2. `Cmd+,` 設定 LLM(OpenAI / DeepSeek / GLM / Kimi / Anthropic,切換自動填默認)
3. 階段 1 輸入需求(可點「示例」載入範例)→ 「重新分析」→ AI 生成規格(五塊);header 顯示 token 用量
4. 確認規格 → AI 生成全棧代碼(契約檢查自動修正)
5. 「預覽」→ 本機自動 `npm install` + 啟動,跳出預覽視窗
6. 每階段確認後,`docs/` 自動生成對應 md 文檔(可交付客戶)

## 引擎切換(自動路由 / 自建 prompt / pi)

- `Cmd+,` →「引擎」下拉:預設「自動路由」——代碼生成用自建 prompt(便宜快);測試/審查/修復在偵測到本機 `pi` 時自動走 pi(真 agent 循環),否則退回 prompt。也可手動選「自建 prompt(全部)」或「pi 子進程(全部)」。
- **pi 引擎前置**:需本機安裝 `pi` CLI(`npm i -g @earendil-works/pi-coding-agent`);打包分發可設 `TASKFLOW_PI_BIN` 指向內建 pi。

## 輕量模式(複雜度分級)

規格確認時依 spec.json 自動判定專案複雜度(輕量 S / 標準 M / 完整 L),輕量需求只在「規格確認」保留人工閘門,UI/代碼/測試/審查自動跑通並出報告:

- 判定規則見 `app/services/complexity.js`(有認證/多表關聯/自訂棧/非本機部署永不判為 S)
- 判定結果顯示在階段 2 的「輕量模式」橫幅,可「改為標準流程」覆寫、可「恢復自動判定」
- 各 tier 的閘門計畫:輕量 {UI 自動、代碼 自動、測試 報告、審查 報告};標準 {UI/代碼/測試 gate,審查 報告};完整 {全 gate}

## 現狀

- Phase 1 核心鏈路已完成:選資料夾 → 需求 → 規格 → 代碼 → 契約 → 本機預覽 → docs → 續跑
- pi 引擎已集成(RPC 子進程):codegen / 測試 / 審查 / 修復閉環;SDK 內嵌因 undici 需 Node ≥22.19 與 Electron 33 衝突,故採子進程(見 SPIKE-pi-p0.md)
- 未完成:階段 3 真渲染 UI 閘門、安裝包驗證(pi CLI 需一併分發)、agent 事件更細粒度 UI