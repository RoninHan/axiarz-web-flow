# TaskFlow 渲染器遷移 React 計畫

狀態:**已完成五階段**(2026-08-14)| 目標:把 2100+ 行單文件 `index.html` 遷為 React 應用,功能不變、可維護性提升。

---

## 0. 目標與非目標

**目標**
- 把渲染層拆分為可維護的 React 元件 + 集中狀態管理。
- 保留全部現有功能(6 階段、輕量模式、UI 微調、串流、雙模式)。
- 保留 29 項單元測試 + 冒煙驗證全綠。

**非目標**
- ❌ 不改 Electron 主進程的業務邏輯(`main.js` 的 IPC/服務層不動)。
- ❌ 不改 `services/`(純邏輯、已測)。
- ❌ 不加 TypeScript(先 JS 1:1 遷移,TS 後續)。
- ❌ 不重做 UI 視覺(遷移期間不重設計)。

---

## 1. 現狀盤點(index.html)

| 區塊 | 行數(約) | 內容 |
|---|---|---|
| `<style>` | ~300 | 全部 CSS |
| 靜態 mock 資料 | ~260 | STAGES/SUBS/CHATS/SPEC/MODELS/STACKS/DEPLOYS/FILES/FINDINGS |
| 狀態機 | ~250 | statuses/confirmStage/rerunStage/runStage/revertTo/級聯失效 |
| 輕量模式 | ~150 | gatePlan/complexityInfo/rawSpec/autoAdvance/collectSpec |
| 規格編輯器 | ~300 | specHTML/specTable/bindSpec(五塊表格) |
| UI 確認 | ~200 | uiHTML/bindUI/applyTweak/webview/微調 |
| 代碼/測試/審查面板 | ~250 | codeHTML/testHTML/reviewHTML |
| 對話面板 + 串流 | ~150 | chatAI/streamChat/renderChatLog/onAgentEvent |
| 設定/啟動/導出 | ~250 | renderStart/openSettings/saveSettings/openExport |
| 持久化 | ~100 | saveState/restoreState/resetPipeline |

---

## 2. 技術選型

| 項 | 選擇 | 理由 |
|---|---|---|
| 建置 | **Vite** | React 標準、快、HMR 對接 Electron 方便 |
| UI | **React 18** | 生態成熟 |
| 狀態 | **Zustand** | 輕量、適合大量跨元件命令式變更(applyTweak/級聯失效) |
| 語言 | **JavaScript** | 與現有 services 一致,1:1 遷移 |

> 備選:若不想引入 Zustand,可用 React Context + useReducer(零依賴),但跨元件命令式改狀態會更囉嗦。

---

## 3. 目標架構

```
app/
  main.js / preload.js / webview-preload.js   ← 不動
  services/                                   ← 不動
  vite.config.js                              ← 新增
  src/                                        ← 新增(React)
    main.jsx
    store.js               (Zustand:stages/spec/chat/gatePlan/tweaks/settings…)
    bridge.js              (window.taskflow 封裝 + tfCall)
    mock-data.js           (原 index.html 的 mock 資料)
    App.jsx
    components/
      Header.jsx
      StartScreen.jsx
      PipelineBar.jsx
      ArtifactPanel.jsx
      ChatPanel.jsx
      Toast.jsx
      modals/SettingsModal.jsx  FolderModal.jsx  ExportModal.jsx
      stages/RequirementStage.jsx  SpecStage.jsx  UIConfirmStage.jsx
              CodeStage.jsx  TestStage.jsx  ReviewStage.jsx
      SpecStage/ (features/models/apis/stack/deploy 子元件)
      ComplexityBanner.jsx
```

**雙模式保留**:`bridge.js` 讀 `window.taskflow || null`(同現在 `TF`),mock 模式(browser/vite dev)與 Electron 真實鏈路共用同一套元件。

---

## 4. 分階段計畫(每階段可獨立驗收)

### Phase 1:骨架與構建鏈
- Vite + React + Zustand 初始化;空 App 骨架 + Header 殼。
- `main.js` 改:dev 載 `http://localhost:5173`、prod 載 `dist/index.html`;`electron-builder` 打包 `dist/`。
- **驗收**:`npm run dev:web` 瀏覽器看到空殼;`npm start` Electron 看到空殼。

### Phase 2:狀態機 + Pipeline + 啟動
- 遷 `store.js`(stages/statuses/activeStage/confirmStage/rerunStage/級聯失效/持久化)。
- `PipelineBar`(6 卡片 + 自動/報告徽標)、`Header`、`StartScreen`(專案選擇/最近/演示)。
- **驗收**:開專案 → 6 階段渲染;退回觸發級聯失效;瀏覽器 mock 與 Electron 行為一致。

### Phase 3:六個階段產物面板
- 逐個遷:Requirement → Spec(最大,~500 行) → UI 確認(webview + 四欄微調)→ Code → Test → Review。
- `ComplexityBanner` 遷入 SpecStage。
- **驗收**:每階段渲染/編輯/確認/重跑在瀏覽器 mock 跑通。

### Phase 4:對話 + 串流 + 設定
- `ChatPanel`(chatLog、streamChat、agentLive 串流持久化)、`SettingsModal`(引擎/供應商/key)、`Toast`。
- **驗收**:對話紀錄、pi 串流、設定存儲在桌面模式跑通。

### Phase 5:桌面鏈路回歸 + 清理
- 全 IPC 橋接回歸(預覽/導出/複雜度/用量/演示)。
- 更新冒煙腳本載入 React 版;刪除舊 `index.html`。
- **驗收**:單元 29 + 冒煙 25 + `smoke:llm` 全綠;真機完整走查一遍。

## 5.5 現況(已全部落地)

| 階段 | 狀態 |
|---|---|
| Phase 1 構建鏈 | ✅ `a818c4d` |
| Phase 2 狀態機 | ✅ `0bb9a6d` |
| Phase 3 六面板 | ✅ `2dda8ff` |
| Phase 4 對話+串流+設定 | ✅ `250cdc2` |
| Phase 5 桌面 IPC 回歸 | ✅ `acf3aad`(React 已設為默認) |
| 舊版清理 | ✅ `0ae081d`(刪除舊 index.html + 簡化 main.js/冒煙/打包) |

**驗證**:typecheck ✅ / build ✅ / 冒煙 25/25 ✅ / 單元 29/29 ✅。

**待收尾(需真機 + API key)**:真機走查 React 版完整 LLM 鏈路(需求→生成→測試→審查)確認無誤即可定案;舊版 vanilla 已移除(git 歷史可回滾)。

---

## 5. 風險與對策

| 風險 | 對策 |
|---|---|
| `<webview>` 在 React 中難處理(自訂元素) | 專屬 `WebviewPreview` 元件,用 ref + useEffect 掛載,不交給 React diff |
| 狀態機非同步競態(flowVersion 世代保護) | store 遷移時 1:1 保留 flowVersion/async 邏輯,不改語意 |
| 規格編輯器最複雜 | Phase 3 單獨排最大工作量,先 models 再 features/apis |
| 冒煙腳本載入路徑變 | Phase 5 統一更新 `smoke.cjs` 的 `loadFile` 目標 |
| 回歸 | 每階段用瀏覽器 mock 手測 + 既有 29 單測(services 不受影響)守住 |

---

## 6. 需你拍板的決策點

1. **狀態管理**:Zustand(我推薦)還是 Context+useReducer(零依賴)?
2. **語言**:先 JavaScript 1:1 遷移(我推薦),還是直接上 TypeScript?
3. **遷移期間雙軌**:是否接受「過渡期同時存在 index.html 與 React 版,分階段切換」?(我推薦:每階段切換到 React 版,舊版保留作參照,最後 Phase 5 刪除)

---

## 7. 建議執行方式

按 Phase 1→5 順序,每個 Phase 完成即提交、驗證後再進下一個。**先做 Phase 1+2**(骨架+狀態機),這是地基,風險最低、收益最大;Phase 3(六面板)工作量最大,可分多個子步。
