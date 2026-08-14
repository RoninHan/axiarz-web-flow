# SPIKE — pi 集成 Phase 0(結果)

日期:2025-08-13
目的:驗證 pi SDK 能否 headless 跑在 TaskFlow(Electron 主進程,CommonJS)。

## 結論

**採用 RPC 子進程方案(`pi --mode rpc --no-session`),不採用 SDK 內嵌。**

原因:pi 0.84.1 依賴 `undici@8.9.0`,`engines.node >= 22.19.0`;Electron 33 內建 Node 20.18,載入即崩。

## 數據

| 方案 | 環境 | 結果 |
|---|---|---|
| SDK 內嵌 | 純 Node v22.23.2 | ✅ 通:import 974ms / session 1194ms / turn 1762ms / 首 token 2890ms |
| SDK 內嵌 | Electron 33 主進程 | ❌ 崩:`TypeError: webidl.util.markAsUncloneable is not a function`(undici CacheStorage) |
| RPC 子進程 | 純 Node v22.23.2 | ✅ 通:total 1890ms / 首 token 1886ms |
| RPC 子進程 | Electron 33 主進程 | ✅ 通:total 1807ms / 首 token 1801ms |

## 根因

```
undici@8.9.0  package.json.engines = { "node": ">=22.19.0" }
Electron 33.4.11 內建 Node 20.18.0
→ undici 呼叫 webidl.util.markAsUncloneable(Node 22 才有) → undefined → 崩
```

## RPC 事件(子進程,已驗證)

`agent_start → turn_start → message_start → message_update(text_delta ×N) → message_end → turn_end → agent_end → agent_settled`(以 `agent_settled` 為完成訊號)。

## 決策 / 下一步

1. Phase 1 做 `services/engine.js` 抽象層,`piEngine` 走 `spawn('pi', ['--mode','rpc','--no-session', ...])` + JSONL stdio,`promptEngine` 保留現有自建 prompt。
2. 打包注意(Phase 4):`pi` CLI 需系統 Node ≥22.19;分發需內建 pi + 相容 Node runtime,或要求用戶自裝。
3. 觀察到 `extension_ui_request` 事件(用戶個人 pi packages 溢出)→ 集成時用乾淨 agentDir 隔離,不載入用戶個人擴充。

## 殘留檔案

- `app/spike-rpc.cjs` — RPC 子進程 spike(Phase 1 RPC client 的雛形)
- `app/spike-engine.cjs` / `spike-codegen.cjs` / `spike-fix.cjs` — pi 引擎分階段自檢(dev 用)
- `app/services/pi-rpc.js` / `engine.js` — Phase 1 正式實現(RPC client + 引擎抽象)
- 註:SDK 內嵌 spike(`spike-pi.cjs`)與 `@earendil-works/pi-coding-agent` 依賴已移除(走 RPC 不需內嵌 SDK)
