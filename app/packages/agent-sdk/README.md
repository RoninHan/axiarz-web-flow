# @taskflow/agent-sdk

TaskFlow 专属 Agent Harness 的无界面核心。SDK 不依赖 Electron、Pi 或具体模型，负责统一运行状态、事件流、工具注册、授权策略、预算、取消、检查点和恢复。

模型/CLI 通过 session adapter 接入，工作区能力通过 ToolRegistry 接入。业务 Agent 只实现 executor，因此替换 Pi、增加远程模型或在主进程/Worker 之间迁移时无需重写工具与运行状态层。

## 快速开始

```js
const {
  createAgent,
  MemoryRunStore,
  ToolRegistry,
} = require('@taskflow/agent-sdk');

const tools = new ToolRegistry([{
  name: 'workspace.read',
  inputSchema: { type: 'object', required: ['path'] },
  execute: async ({ path }) => ({ path, content: '...' }),
}]);

const agent = createAgent({
  agentId: 'coding',
  store: new MemoryRunStore(),
  tools,
  executor: async (input, context) => {
    await context.nextTurn('inspect');
    return context.executeTool('workspace.read', { path: input.path });
  },
});

const handle = agent.run({ path: 'package.json' });
for await (const event of handle.events) console.log(event.type, event.payload);
const result = await handle.result;
```

## 公共 API

- `createAgent` / `AgentKernel`：创建可运行、可取消、可恢复的 Agent。
- `ToolRegistry` 与 `AgentPolicy` 类型：注册工具，执行输入校验和权限判定。
- `MemoryRunStore`：供测试、服务端或临时任务使用的内存状态存储。
- `FileRunStore`：持久化运行快照、事件和检查点。TaskFlow 写入工作区 `.taskflow/agent-runs/`。
- `createSessionAdapter`：把模型或 CLI 会话封装为统一 adapter，供业务 executor 使用。
- `createWorkerExecutor`：在独立 Node 子进程运行可信 Agent 模块。
- `VERSION`：当前 SDK 语义化版本。

TypeScript 项目会自动读取包内 `index.d.ts`，无需安装额外的 `@types` 包。

## Worker 信任边界

`WorkerExecutor` 可通过受控 IPC 在独立 Node 进程中执行应用内置的可信 Agent 模块，所有工具调用仍回到主进程接受 schema 与策略授权。Worker 环境只继承 PATH、临时目录和区域设置，不会自动传入模型密钥。

```js
const crypto = require('node:crypto');
const fs = require('node:fs');
const { createWorkerExecutor } = require('@taskflow/agent-sdk');

const modulePath = require.resolve('./workers/coding-agent');
const moduleSha256 = crypto.createHash('sha256')
  .update(fs.readFileSync(modulePath))
  .digest('hex');

const executor = createWorkerExecutor({
  modulePath,
  trustedRoots: [require('node:path').dirname(modulePath)],
  moduleSha256,
  startupTimeoutMs: 5_000,
  executionTimeoutMs: 30 * 60_000,
});
```

`trustedRoots` 是必填项；SDK 会解析真实路径并拒绝目录穿越、符号链接逃逸及信任根之外的模块。生产构建建议同时传入打包阶段生成的 SHA-256。启动和执行均有独立硬超时，取消后会先通知 Worker，再在宽限期后强制终止。

TaskFlow 的 Coding/Test/Review 控制循环均使用此执行器。Worker 不持有模型密钥或文件系统句柄；它只能通过 `context.executeTool()` 请求主进程工具。Coding Agent 的未提交任务还会在宿主侧保留内存快照，Worker 异常退出或取消时由宿主统一回滚。

通用 Coding Worker 在最终质量门禁失败时会从 `verifying` 返回 `running`，执行最多两轮受控修复，再回到 `verifying` 运行宿主定义的完整检查。修复同样经过 Tool Registry、工作区策略、检查点和审计，不允许模型通过删除测试或伪造检查结果宣告成功。

## 发布状态

当前包是仓库内的私有 SDK，具备稳定 exports、类型声明和版本号，但不会发布到公共 npm。后续若跨仓库发布，需要先确定许可证、变更日志、兼容策略和制品签名。
