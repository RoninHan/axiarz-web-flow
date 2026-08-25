# TaskFlow 工程架构

TaskFlow 桌面端采用“领域模块 + 应用层 + 基础设施层”的结构。目录边界同时适用于开发、测试和 Electron 打包。

## 顶层结构

```text
app/
├── main.js                  Electron 主进程与 IPC 组合根
├── preload.js               受控 Renderer 桥接
├── src/                     React Renderer
├── packages/
│   ├── domain/              纯业务状态机和规则
│   ├── application/         Job、Workflow 等应用用例
│   └── agent-sdk/           可复用的 TaskFlow Agent Harness SDK
├── modules/                 按产品能力组织的垂直模块
├── infrastructure/          平台、进程、文件系统和安全实现
├── resources/               随应用分发的第三方运行时
└── test/                    与模块结构对应的自动化测试
```

## 领域模块

| 模块 | 职责 |
| --- | --- |
| `modules/ai` | LLM 调用、模型能力、Pi RPC 与 Pi Runtime |
| `modules/planning` | 需求复杂度、规格质量和技术栈能力 |
| `modules/design` | OpenPencil 设计生成、分析和修改 |
| `modules/codegen` | 代码生成编排、增量操作、契约静态检查入口 |
| `modules/testing` | 单元测试、HTTP 契约、E2E、浏览器 Agent 和报告格式 |
| `modules/review` | Review 扫描、门禁与批量回修 |
| `modules/workspace` | 工作区、历史、Git、洞察、模板、备份和保留策略 |
| `modules/delivery` | 交付策略、CI 和审计证据包 |
| `modules/extensions` | 受限扩展注册与能力授权 |

## 基础设施层

`infrastructure/` 只能提供通用技术能力，不实现阶段业务规则：

- 文件安全与原子写入
- 子进程、容器沙箱和运行时隔离
- 设置、诊断、健康检查和 IPC 校验
- JSON、路径、预览与初始状态工具

## 依赖方向

```text
Renderer -> preload bridge -> main.js
main.js -> application / modules / infrastructure
modules -> domain / infrastructure / other explicit modules
application -> domain / infrastructure
infrastructure -> Node.js / Electron / external runtimes
```

约束：

1. `infrastructure` 不得依赖 `modules`。
2. `domain` 不得依赖 Electron、文件系统、网络或具体模型。
3. Renderer 不得直接访问 Node.js，所有能力必须通过 `preload.js`。
4. 跨模块调用必须指向明确模块，不再建立新的通用 `services/` 目录。
5. 新功能优先放入现有垂直模块；只有可复用的平台实现才能进入 `infrastructure/`。

## Agent Harness

`packages/agent-sdk` 是无 Electron、无模型厂商依赖的专属 Agent SDK，统一提供：

- 运行状态机与可订阅事件流
- Tool Registry、JSON Schema 输入校验和授权策略
- 轮次、工具、Token、时间预算与统一取消
- run、事件、检查点的文件持久化和中断恢复
- 可替换的 Session Adapter
- 独立进程 Worker Executor 与受控 IPC 工具回调
- `MemoryRunStore` 与 `FileRunStore` 两种运行状态存储
- 稳定的 CommonJS exports、语义化版本和 TypeScript 类型声明

`modules/codegen/native-coding-session.js` 实现 TaskFlow 原生结构化编码会话，所有文件与命令操作都通过 `modules/codegen/harness-tools.js` 进入 SDK 工具门禁。`modules/ai/pi-rpc.js` 仅作为显式选择的兼容 Session Adapter，不再是自定义技术栈启动的硬依赖。

`modules/agents/stage-agents.js` 提供内置技术栈 AI Coding、AI Test、AI Review、测试回修和 Review 回修 Agent。这些阶段的控制循环运行在经过路径与 SHA-256 校验的独立 Worker 中；模型调用、文件读写和修复提交仍作为主进程 Tool Registry 能力执行并接受策略授权。Worker 启动与执行都有硬超时，取消后会终止子进程。

通用技术栈的 `taskflow-coding-agent` 同样在独立 Worker 中执行规划、逐任务重试、验证和检查点循环。主进程只暴露模型 Session、工作区快照与受控文件/命令工具；原生 Session 只产生结构化操作，不直接写文件。任务失败、Worker 崩溃或用户取消都会由主进程恢复未提交快照。自动模式与 TaskFlow 模式不依赖 Pi，只有用户明确选择 Pi 兼容模式才启动 Pi。测试 Agent 只能写入测试产物，Review 回修只能修改 finding 指向的文件；所有运行均写入 `.taskflow/agent-runs/`。

通用 Coding Agent 的完成状态由 `modules/testing/generic-quality-gate.js` 决定，不再以文件变更数量代替质量结果。宿主先生成不可由模型修改的契约、语法和工程命令计划，Worker 再通过 `workspace.run_command` 执行实际的 Node、Python、Java/Kotlin、PHP、Go 或 Rust 检查，最后由宿主核对命令 ID 和结果。契约缺失、语法错误、配置不可验证、构建或回归失败都会令 AI Coding 门禁失败。命令使用无 shell、允许列表、超时、取消、输出脱敏和密钥隔离。

首次质量评估失败后，Worker 会进入有界的修复—复验循环（最多两轮），模型只接收压缩后的明确失败项。每次修复开始前由宿主保存工作区检查点，提交后重新生成不可伪造的检查计划并执行全部质量命令；生成失败、安全拒绝或无有效变更时自动恢复检查点。恢复运行时会从持久化任务重建已提交文件集合，避免 Worker 或应用重启后把已有成果误判为“没有文件变更”。

Worker 只加载应用随包分发的可信模块，不加载工作区代码。调用方必须声明可信根，生产环境可同时校验模块 SHA-256；真实路径校验会阻止符号链接逃逸。子进程不会继承 API Key，文件、命令等有副作用的操作必须通过主进程 Tool Registry 与策略授权。

## 验证

```bash
npm run typecheck
npm test
npm run build:web
```

Electron Builder 的文件清单必须同时包含 `modules/**/*`、`infrastructure/**/*` 和 `packages/**/*`。
