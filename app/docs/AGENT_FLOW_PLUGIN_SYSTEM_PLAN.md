# Agent Flow 插件系统实施计划

> 状态：已完成架构讨论，尚未开始 Agent Flow Core 编码  
> 用途：供新的 Codex / Agent Session 快速恢复上下文并继续实施  
> 更新时间：2026-08-26

## 1. 新 Session 先读这里

TaskFlow 当前是一个带有内置多 Agent Harness 的流程型 IDE，但研发流程仍固定为六个阶段：Requirement、Spec、Design、Coding、Test、Review。

本计划要把固定流程改造成一个独立于 IDE、但完整集成到 IDE 的 Agent Flow 插件系统。

最重要的产品决策：

1. Agent Flow Core 不依赖 Electron、React、Monaco 或固定阶段编号。
2. 流程图只提供 `Start`、`Agent`、`End` 三类节点。
3. 条件、分支、并行和循环由流程箭头（Edge）表达。
4. 每个 Agent 节点是独立插件，只依赖固定输入输出协议。
5. Agent 内部如何运行由插件开发者实现，但文件、命令、模型、网络和权限必须通过宿主 SDK。
6. Coding、Test、Review 等现有能力全部改造成官方 Agent 插件，不再是引擎特殊阶段。
7. 设计完成的流程必须进入版本化流程库。
8. 工作区锁定精确的 Flow 版本、Agent 插件版本和 Definition Hash。
9. 第一里程碑不是流程画布，而是让现有六阶段在 UI 不变的前提下完全由 Agent Flow Runtime 驱动。

### 新 Session 的首个任务

不要先做可视化设计器。先完成 Phase 0：协议和边界定义，并为 Phase 1 建立独立 Package 骨架。

建议从以下文件理解当前实现：

- `packages/domain/workflow.js`：固定 `STAGE_IDS = [1..6]` 的状态机。
- `packages/application/workflow-store.js`：当前工作流持久化入口。
- `src/store.ts`：`runStage` 中硬编码六阶段执行逻辑。
- `modules/agents/stage-agents.js`：现有 Stage Agent 包装。
- `packages/agent-sdk/`：可复用的 Agent 生命周期、工具和 Worker 基础。
- `modules/codegen/generic-agent.js`：受控工具与 Agent 运行示例。
- `modules/codegen/agent-security.js`：工具与文件安全门禁。
- `main.js`：IPC、Job、Agent Event 与 IDE 宿主能力入口。

当前工作树包含大量用户已有修改。实施时必须保留这些修改，不要重置或覆盖无关文件。

---

## 2. 最终架构

```text
Agent Flow Core
├── Flow Runtime
├── Agent Node ABI
├── Plugin Registry
├── State / Checkpoint / Artifact
├── Validation / Budget / Events
└── Host Ports

宿主适配层
├── Node.js Runtime Adapter
├── CLI Adapter
└── TaskFlow IDE Adapter

TaskFlow IDE
├── Flow Designer
├── Flow Library
├── 运行监控
├── 权限确认
├── Diff 审阅
└── Agent 对话
```

推荐先保留在当前 Monorepo：

```text
packages/
├── agent-flow-core/
├── agent-flow-sdk/
├── agent-flow-runtime-node/
├── agent-flow-plugin-registry/
├── agent-flow-library/
├── agent-flow-cli/
└── taskflow-flow-adapter/

plugins/
├── requirement-agent/
├── spec-agent/
├── design-agent/
├── coding-agent/
├── test-agent/
└── review-agent/
```

API 稳定后再决定是否拆分仓库或发布 npm 包。

---

## 3. Agent Node ABI

### 3.1 Manifest

```json
{
  "id": "com.taskflow.coding",
  "name": "TaskFlow Coding Agent",
  "version": "1.0.0",
  "apiVersion": "agent-flow/v1alpha1",
  "runtime": "node-worker",
  "entry": "./dist/index.js",
  "inputSchema": "./schemas/input.json",
  "outputSchema": "./schemas/output.json",
  "routes": ["completed", "needs-repair", "needs-input", "failed"],
  "permissions": [
    "workspace.read",
    "workspace.write",
    "command.execute",
    "model.generate"
  ],
  "budgets": {
    "maxDurationMs": 1800000,
    "maxToolCalls": 300,
    "maxTokens": 500000
  }
}
```

### 3.2 固定输入 Envelope

```json
{
  "runId": "run-id",
  "flowId": "flow-id",
  "flowVersion": "1.0.0",
  "nodeId": "coding",
  "invocationId": "invocation-id",
  "attempt": 1,
  "payload": {},
  "artifacts": [],
  "context": {},
  "metadata": {}
}
```

### 3.3 固定输出 Envelope

```json
{
  "status": "success",
  "route": "completed",
  "routes": [],
  "payload": {},
  "artifacts": [],
  "message": "代码生成完成",
  "metrics": {
    "durationMs": 32000,
    "tokens": 12000,
    "toolCalls": 8
  }
}
```

规则：

- 外层 Key 固定。
- `payload` 使用节点自己的 JSON Schema。
- 大型文件和报告使用 Artifact 引用，不直接塞入 Payload。
- `status` 至少支持 `success`、`failure`、`waiting`、`cancelled`。
- 单路由使用 `route`，显式并行使用 `routes`。
- Agent 不能直接调用 Electron 或读取 API Key 明文。

---

## 4. Flow Definition

```json
{
  "id": "com.taskflow.standard-development",
  "name": "标准研发流程",
  "version": "1.0.0",
  "schemaVersion": 1,
  "nodes": [
    { "id": "start", "type": "start" },
    {
      "id": "coding",
      "type": "agent",
      "agent": "com.taskflow.coding@1.0.0",
      "config": {}
    },
    { "id": "end", "type": "end" }
  ],
  "edges": [
    { "id": "start-coding", "from": "start", "to": "coding" },
    {
      "id": "coding-repair",
      "from": "coding",
      "port": "needs-repair",
      "to": "coding",
      "maxTraversals": 4
    },
    {
      "id": "coding-end",
      "from": "coding",
      "port": "completed",
      "to": "end"
    }
  ],
  "budgets": {
    "maxSteps": 100,
    "maxDurationMs": 7200000,
    "maxTokens": 1000000,
    "maxToolCalls": 1000
  }
}
```

### 4.1 Edge 语义

- 默认是条件路由，只执行匹配出口的一条 Edge。
- 只有 Agent 明确返回 `routes` 时才 Fan-out。
- Edge 可以指向当前节点，形成自循环。
- 所有循环 Edge 必须声明 `maxTraversals`。
- Retry 与 Loop 必须分开计数：Retry 是调用异常恢复，Loop 是成功输出后的业务路由。

### 4.2 全局运行限制

运行时同时强制：

- Edge 最大经过次数。
- Node 最大执行次数。
- Flow 最大步骤数。
- Flow 最大时长。
- 最大 Token。
- 最大工具调用次数。
- 最大并行分支数。

---

## 5. Host 与 SDK 边界

Agent 插件通过 SDK 请求能力：

```ts
agent.model.generate()
agent.workspace.readFile()
agent.workspace.writeFile()
agent.workspace.applyPatch()
agent.command.execute()
agent.network.request()
agent.approval.request()
agent.artifacts.publish()
agent.checkpoint.save()
agent.log.emit()
```

宿主负责：

- 模型供应商与 Key。
- 文件系统范围。
- 命令白名单和沙箱。
- 网络权限。
- 用户确认。
- Diff 审阅。
- Token 和成本统计。
- 取消、超时和恢复。
- 日志、审计和 Artifact 存储。

权限模式继续支持：

- Ask：敏感操作逐次确认。
- Workspace：允许工作区内受控操作。
- Full Access：允许 Manifest 声明范围内的完整操作。

---

## 6. 官方标准流程

```text
Start
  ↓
Requirement Agent
  ↓
Spec Agent
  ↓
Design Agent
  ↓
Coding Agent
  ↓
Test Agent ── repair ──↺ Test Agent
  ↓ passed
Review Agent ── repair ──→ Coding Agent
  ↓ passed
End
```

这只是官方流程模板，不是 Runtime 的特殊逻辑。用户可以：

- 替换任意 Agent。
- 调整 Review 位置。
- 并行安全、性能和视觉评审。
- 设置不同循环上限。
- 保存为个人或工作区流程。

---

## 7. 流程库

### 7.1 存储层级

```text
用户目录/agent-flow/
├── library/
│   ├── builtin/
│   ├── personal/
│   └── installed/
└── runs/

项目目录/.taskflow/
├── flows/
├── flow.lock.json
└── flow-runs/
```

### 7.2 必须分开保存

1. Flow Definition：节点、Edge、条件、预算。
2. Flow Lock：精确流程版本、Agent 版本、Hash。
3. Flow Run：运行状态、调用记录、检查点、日志和产物。

### 7.3 版本规则

- 已发布版本不可原地修改。
- 修改已发布流程时创建 Draft。
- 发布生成新版本和 Definition Hash。
- 工作区运行时保存完整 Flow Snapshot。
- 升级必须展示 Diff 和依赖变化。
- 缺少 Agent 或完整性校验失败时禁止启动。

---

## 8. 实施阶段

### Phase 0：协议与 ADR

交付：

- Agent Manifest Schema。
- Input / Output Envelope Schema。
- Flow Definition Schema。
- Artifact、Event、Permission 协议。
- Retry、Loop、Fan-out、Waiting 的确定语义。
- 威胁模型和宿主边界。

验收：

- Schema 能验证示例 Coding Agent 和标准流程。
- 协议中没有 Electron、React 或固定阶段概念。
- API 版本冻结为 `v1alpha1`。

### Phase 1：Agent Flow Core

交付：

- 动态图加载。
- Start / Agent / End。
- 条件路由和 Fan-out。
- 有限自循环。
- Retry。
- Budget。
- 状态持久化。
- 取消和检查点恢复。
- 结构化 Event Stream。

验收：

- 在没有 IDE 的 Node 测试中运行完整模拟流程。
- 进程中断后能从最后安全检查点恢复。
- 无限循环、无限并行和预算超限都能确定性停止。

### Phase 2：Agent SDK 与 Plugin Registry

交付：

- Plugin Manifest 加载。
- JSON Schema 校验。
- Worker 隔离。
- Tool Host / Permission Host。
- Artifact API。
- 版本、依赖和 Integrity 校验。

验收：

- 示例第三方 Agent 可安装和运行。
- Agent 无法绕过 SDK 访问工作区和密钥。
- 取消能终止 Worker 和正在运行的工具。

### Phase 3：官方 Agent 迁移

推荐顺序：

1. Coding Agent。
2. Test Agent。
3. Review Agent。
4. Design Agent。
5. Spec Agent。
6. Requirement Agent。

验收：

- 六个官方 Agent 都使用相同 ABI。
- 标准流程完整运行。
- 现有用户产物和质量门禁不退化。

### Phase 4：IDE 动态流程适配

交付：

- `taskflow-flow-adapter`。
- 动态节点状态 UI。
- 动态运行、确认、失败和回退操作。
- Agent 面板消费 Flow Event。
- 权限确认和 Diff 接入 Host Ports。
- Legacy 六阶段状态迁移器。

必须移除的硬编码：

- `STAGE_IDS = [1..6]`。
- `src/store.ts` 中基于阶段编号的 `runStage` 大型分支。
- 针对阶段 4、5、6 的特殊状态规则。
- 固定 PipelineBar 和确认逻辑。
- 测试后固定进入 Review 的代码。

验收：

- UI 体验暂时保持六阶段外观，但底层完全由 Flow Runtime 驱动。
- IDE 主程序不再识别 Coding、Test、Review 的固定阶段编号。

### Phase 5：本地流程库

交付：

- 内置、个人、工作区、已安装分类。
- 版本历史。
- 导入、导出、复制和另存为。
- Flow Lock。
- 升级预览和回滚。
- Agent 依赖检查。

验收：

- 流程可跨工作区复用。
- 旧版本运行可稳定恢复。
- 切换流程不会污染已有运行记录。

### Phase 6：流程测试工具

交付：

- 静态验证。
- Fixture 模拟运行。
- 临时工作区沙箱试运行。
- 测试报告和发布门禁。

静态检查至少覆盖：

- 缺少 Start / End。
- 不可达节点。
- 无出口 Agent。
- 无上限循环。
- 无效 Route。
- 插件缺失。
- 输入输出 Schema 不兼容。
- 预算缺失。
- 并行路径失控。

### Phase 7：Flow Designer

交付：

- Start / Agent / End 画布。
- Agent 搜索和拖入。
- Edge 与 Route 配置。
- 自循环和最大次数。
- 输入输出映射。
- 节点参数与预算。
- Schema 错误提示。
- 撤销、重做、自动布局。
- 测试、保存和发布。

验收：

- 用户无需手写 JSON 即可设计、验证、试运行和发布流程。

### Phase 8：产品化与 CLI

交付：

- 设置默认流程和工作区覆盖流程。
- 新建项目选择流程。
- 新手引导。
- 上下文压缩和预算设置。
- `agent-flow validate/test/run` CLI。
- CI 无界面执行。

---

## 9. MVP 范围

MVP 包含：

- Start / Agent / End。
- 条件路由。
- 有限自循环。
- 显式 Fan-out。
- 状态、预算、取消和恢复。
- Agent SDK 与 Plugin Registry。
- Coding / Test / Review 三个首批官方节点。
- 标准流程 JSON。
- 本地流程库基础。

MVP 暂不包含：

- 云端流程市场。
- 多人实时协作。
- 远程分布式 Worker。
- 任意脚本节点。
- 完整可视化画布。
- 复杂条件表达式语言。

---

## 10. 测试要求

至少覆盖：

- ABI Schema。
- Flow Schema。
- 单路由与 Fan-out。
- 自循环上限。
- Retry 与 Loop 独立计数。
- Budget 超限。
- 取消与恢复。
- Waiting 和人工输入。
- Worker 隔离。
- 权限绕过。
- Artifact 完整性。
- Flow Lock。
- 插件依赖和 Integrity。
- 旧六阶段状态迁移。
- IDE 与 CLI 执行一致性。

---

## 11. 关键风险

### 现有状态迁移

旧工作区保存的是固定阶段编号。必须通过 Legacy Adapter 映射到官方标准流程节点，不能直接废弃用户状态。

### 插件安全

第三方 Agent 不能默认拥有完整 Node.js 权限。必须使用 Worker 隔离、Capability 权限和宿主 Tool Proxy。

### Payload 过度统一

只固定外层 Envelope。业务 Payload 允许 Agent 使用自己的 JSON Schema。

### 运行版本漂移

运行实例必须保存完整 Flow Snapshot，而不只是 Flow ID。

### Designer 过早

Core 和 ABI 稳定前，不投入复杂流程画布。

---

## 12. 推荐的第一个开发切片

目标：验证独立 Agent Flow Core 能驱动一个真实官方 Agent，但暂不改现有 UI。

步骤：

1. 创建 `packages/agent-flow-core`。
2. 创建 `packages/agent-flow-sdk`。
3. 定义并测试 v1alpha1 Schema。
4. 实现内存版 Flow Store 和确定性 Runtime。
5. 实现 `Start → Mock Agent → End`。
6. 实现自循环上限和预算停止。
7. 把 Coding Agent 包装为第一个官方插件。
8. 增加 `Start → Coding → End` 集成测试。
9. 与当前 `engine.generateCode` 对比产物和门禁。
10. 验证完成后再接 IDE Adapter。

这个切片的完成标准：

> 在不依赖 Electron 和 React 的 Node 测试中，Flow Runtime 可以加载版本化流程，运行 Coding Agent，通过宿主工具修改临时工作区，产生结构化事件和 Artifact，并在中断后恢复。

---

## 13. 整体完成定义

Agent Flow 插件系统 v1 完成时必须满足：

1. 现有六阶段全部由官方 Agent 插件提供。
2. IDE 不再硬编码阶段数量和执行顺序。
3. 用户可以选择版本化流程并锁定到工作区。
4. 开发者可以通过 SDK 创建独立 Agent 插件。
5. 流程支持多出口、并行和有限自循环。
6. 所有敏感操作继续经过 IDE 权限、Diff 和审计系统。
7. 流程可以在 IDE、CLI 和 CI 中使用同一个 Runtime 执行。
8. 流程可测试、保存、导入、导出、升级和回滚。

