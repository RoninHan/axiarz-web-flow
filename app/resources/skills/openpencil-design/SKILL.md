---
name: openpencil-design
description: 将已确认的产品规格转换为可编辑、可实现、可测试的 OpenPencil 原生界面，并为 AI Coding 生成结构化设计交付物。
version: 1.0.0
---

# OpenPencil Design Skill

## 目标

把规格转换为生产级 UI 设计，而不是展示控件清单或单页演示稿。输出必须能被 OpenPencil CLI 编译、被用户检查，并能让 AI Coding 无歧义地实现。

## 工作流

1. 先识别产品表面：访客端 `client`、业务工作台或内容后台 `admin`。需求同时包含官网和后台时，两类页面都必须存在，不能合并。
2. 按关键用户旅程规划页面。每个 P0 旅程至少有一个入口页、一个完成状态，以及必要的认证、列表、表单或详情页面。
3. 使用真实业务文案、字段、表格列、状态和示例数据。禁止把“输入框”“按钮”“卡片”等控件名当成最终内容。
4. 统一使用设计 Token；布局优先 Auto Layout，避免重叠、裁切、空画布、无意义圆点和过深嵌套。
5. 为每个页面声明主要动作、响应式策略、空态、加载态、错误态和权限差异。
6. 生成后必须执行 OpenPencil info、tree、lint、颜色、字体和间距检查；错误为零才可确认，警告必须保留在质量报告中。
7. 修改设计时只操作真实存在的节点，先定位再修改；无法定位时停止并返回明确原因，不猜测节点 ID。

## 页面规则

- `marketing`：公开导航、Hero、产品或服务内容、信任信息、转化 CTA、页脚；不得出现后台侧栏。
- `auth`：账号、密码、提交、忘记密码或注册等辅助入口，并包含错误提示。
- `dashboard`：3–4 个有效指标、业务数据区、时间或范围筛选。
- `list`：搜索/筛选、创建动作、4–7 个真实列、分页、空态。
- `form`：标签、必填态、校验提示、取消和提交动作。
- `detail`：状态、元数据、主要动作、关联信息或活动记录。

## 交付门禁

- 设计文件：`.taskflow/design/source.fig`
- 结构蓝图：`.taskflow/design/blueprint.json`
- 工程交接：`.taskflow/design/handoff.json`
- 质量报告：`.taskflow/design/quality-report.json`
- Skill 名称、版本与哈希必须写入 manifest 和交接文件。
- AI Coding 必须读取交接文件、节点树与视觉 Token；业务行为仍以 spec 和 API 契约为准。
