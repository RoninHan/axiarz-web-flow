---
name: openpencil-design
description: 使用分阶段 Design Agent 将任意类型与终端的已确认产品规格转换为可编辑、可截图验收、可实现的 OpenPencil 原生设计，并生成工程交付与质量报告。
version: 2.0.0
---

# OpenPencil Design Agent

## 目标

交付接近专业产品设计师与成熟设计生成工具的生产级界面，而不是控件清单、线框图、固定三卡片模板或换色后的 SaaS 后台。最终设计必须可编辑、可渲染、可评审、可实现、可追溯。

## 核心原则

- 不得默认产品是 SaaS、管理后台或桌面 Web。先识别 `productType`、`platform`、受众、核心任务、内容密度和使用环境。
- 设计决策必须来自规格与产品语境。公开内容 `public`、用户产品 `app`、真实管理后台 `admin`、移动体验 `mobile` 必须分开建模。
- OpenPencil JSX 是生成主协议；固定 `.pen` 模板编译器只允许用于显式的兼容模式，不能作为正常设计链路。
- 设计 Agent 先建立确定性画布与页面插槽，再逐页生成、渲染、截图、批评和修订。不要在一次超长输出中生成整个设计文件。
- 可解析、无重叠只是机械合格，不代表视觉合格。支持视觉输入时，截图评审与修订是确认前的强制步骤。

## 四阶段执行

### 1. 产品画像与视觉方向

1. 从规格提取用户、P0 旅程、产品类型、平台、surface、页面与状态。
2. 声明 `tone`、`density`、`navigation`、`composition` 与具体的 `visualHook`。
3. 建立颜色、字体层级、圆角、间距与内容宽度规则。视觉记忆点必须可见，例如数据轨道、编辑式编号、切角容器、结构化插画或鲜明排版；“简洁现代”不算记忆点。
4. 按旅程规划必要页面。页面数由任务决定，通常 2–12 个，不为凑数量增加页面。

### 2. 确定性骨架

1. 创建唯一 Design Gallery 根节点。
2. 为每个页面创建命名为 `Slot · <screen-id>` 的固定尺寸插槽。
3. 桌面画板宽 1440，移动画板宽 390；应用页面使用固定高度，长页面允许内容驱动高度。
4. 骨架只负责页面坐标和隔离，不预设页面内部使用侧栏、指标卡、表格或卡片。

### 3. 逐页设计与原生渲染

1. 每次只设计一个页面，输出单一 `Frame` 根节点，命名为 `Screen · <screen-id> · <screen-name>`。
2. 使用 OpenPencil 支持的 `Frame`、`Text`、`Rectangle`、`Ellipse`、`Line`、`Vector`、`Group`、`Section` 和 `Icon`。图标统一使用 `lucide:*`。
3. 优先 Auto Layout 或 Grid；文本必须有可计算宽高和换行空间。禁止用裁切掩盖溢出。
4. 使用 `replace_id` 将页面写入对应插槽。渲染器警告、错误属性或机械门禁失败时，把具体发现反馈给模型并最多修复一次。
5. 使用真实业务文案、字段、数据、状态和动作。禁止 Lorem Ipsum、company.com、无来源指标，以及把“按钮、输入框、卡片”当最终文案。

### 4. 截图评审与修订

1. 每页导出 PNG，检查层级、构图、排版、色彩、间距、内容可信度、品牌记忆点和一致性。
2. 支持视觉输入时，由视觉评审模型给出 0–100 分、可观察问题与修订 brief；82 分以下必须修订并重新截图复验。
3. 复验仍低于 82 分时停止确认，返回质量门禁失败，不得把“文件已生成”冒充“设计已通过”。
4. 当前阶段模型不支持图片时，报告必须明确记录 `LLM_VISION_UNSUPPORTED`。可继续产出供人工检查的设计，但不得声称视觉评审已通过。

## 产品策略

- `marketing`：公开导航、品牌叙事、产品或服务价值、信任信息、转化入口和页脚；不得出现后台侧栏。
- `saas` / `analytics`：只有真实信息架构需要时才使用 sidebar、dashboard、table，指标必须来自规格。
- `ecommerce`：覆盖发现、搜索、商品、购物车、结算与订单反馈，突出商品信息和交易信任。
- `content` / `community`：突出浏览、阅读、创作、互动与身份，不虚构企业后台指标。
- `tool`：核心画布或工作区优先，工具栏、资源面板和属性面板服从主任务，避免仪表盘化。
- `mobile`：使用安全区、底部导航或单手可达操作，禁止把桌面布局等比例缩小。
- `custom`：直接从用户旅程推导信息架构，并在交接中记录选择依据。

## 视觉质量准则

- 页面必须有明确视觉焦点；连续区块要有节奏、主次与构图变化。
- 卡片不是默认答案。叙事内容用 editorial/timeline，主次内容用 split/bento，只有同类并列对象才用 cards。
- 不允许连续三个区块使用相同版式，不允许整页只有等宽卡片。
- 颜色对比、文字长度、留白和密度必须匹配场景。长标题允许换行，按钮和字段标签完整可见。
- 同一产品跨页面共享 Token 和品牌语言，但页面结构必须服从各自任务。

## 机械门禁

- 页面根节点、名称、宽高与预期一致。
- 有效文字节点与真实内容达到最低覆盖率，文字节点不得折叠为零尺寸。
- OpenPencil JSX 无不支持属性、事件处理器、脚本或嵌入式可执行内容。
- `analyze_overlaps` 不得存在 critical/major 重叠或父级溢出。
- OpenPencil `lint` 的 `errorCount = 0`；警告必须进入质量报告。
- 中文、日文或韩文内容必须加载可用 CJK 字体后再截图，不能用缺字截图做视觉评审。

## 交付物

- `.taskflow/design/source.fig`：可编辑原生设计。
- `.taskflow/design/source.jsx`：完整设计 JSX。
- `.taskflow/design/jsx/<screen-id>.jsx`：逐页 JSX。
- `.taskflow/design/preview.png` 与 `previews/*.png`：总览及逐页截图。
- `.taskflow/design/blueprint.json`：产品画像、方向与页面蓝图。
- `.taskflow/design/handoff.json`：AI Coding 工程交接。
- `.taskflow/design/agent-report.json`：生成尝试、机械门禁、视觉评审与复验记录。
- `.taskflow/design/quality-report.json`：OpenPencil 分析与最终质量状态。

Skill 名称、版本与哈希必须写入 manifest 和交接文件。AI Coding 必须读取 FIG、交接、节点树和 Token；业务行为仍以 spec 与 API 契约为准。
