# 当前开发状态

此页记录功能入口与待验点。开发规则见 [开发说明](../DEVELOPMENT.md)，按改动范围选择 [开发脚本](../scripts/README.md)。

## 功能与代码入口

| 模块 | 源码状态与入口 |
| --- | --- |
| 创作助手 | 项目与会话、上下文附件、流式消息、持久队列、运行控制、工具活动、审核和原生作品定位。运行中补充保存为下一轮草稿。Main 已分派 `reanswer`，正式 UI 默认关闭。[工作台](../apps/video-tool/src/renderer/src/features/creative/CreativeAssistantWorkspace.tsx) · [Main 服务](../apps/video-tool/src/main/creative/CreativeHarnessService.ts) |
| Canvas 共编 | 助手停靠、精确选区附加、保存屏障、Main 修订校验、命令应用及历史对账。成果回到正式工作流及节点。[停靠面板](../apps/video-tool/src/renderer/src/features/creative/CreativeAssistantDock.tsx) · [原生上下文](../apps/video-tool/src/main/creative/CreativeNativeContextService.ts) · [历史服务](../apps/video-tool/src/main/creative/tools/CreativeCanvasHistoryService.ts) |
| 工具箱内的分镜本、导演台、剪辑与动画 | 各自维护原生对象与编辑入口。跨域采用保留来源与版本。模块操作及验收条件按需查阅。[原生工具指南](native-tools/README.md) |
| 模型与本机运行 | Main 管理供应商凭据、绑定和执行，按已配置能力解析模型。助手使用内置推理循环与本地会话库。本机 MCP 默认关闭，独立授权至指定项目及会话。[运行时](../apps/video-tool/src/main/creative/runtime/NativeAgentRuntime.ts) · [原生契约](../apps/video-tool/src/shared/nativeTools/contracts.ts) · [本机 MCP](native-tools/local-mcp.md) |

画板时间轴和可复用工作流的历史 Windows 验收含本地证据，不随源码发布。请以当前代码和当次验证作为依据。

## 仍需跟进的验收

### 多 Agent 制作

2026-12-25 至 26 日的隔离 Windows 实测记录覆盖了分镜、图片编辑、剪辑、导演台与动画工具的修改及重启读回。各项使用的构建不同。图片编辑的文字已写入，自动验收仍要求创建证明。后续请按[集成验收场景](MULTI_AGENT_CREATION.md#集成验收场景)复核以下两条链路。

- Vibe Motion 双委派的两个工作项均未通过交付检查。应同时核对主会话状态、动画回执、剪辑轨道和交付目标。
- 画布双图任务只确认了一份正方形原件。另一次请求状态不明时按原任务核对。后续自动建节点出现参数校验失败，预建节点对照也未发出生产计划。

历史验证材料仅保存在本机。当前源码的端到端结果仍需复测。

### 较早的隔离验证

| 场景 | 已有证据 |
| --- | --- |
| 真实文本模型自主搭出并交接样例画板草稿 | **Blocked**。历史隔离 App 未取得可用的已授权真实文本模型（`model_missing`）。确定性回环及 Canvas 原生接手另有历史通过记录。 |
| 导演台导出物首次采用进画板或分镜本后的撤销 | **Failed**（2026-11-21 原生创作检查点）。 |
| 动画导出物首次采用后的撤销 | **Failed**（2026-11-21 原生创作检查点）。 |
| 500 富节点下的帧时间和滚轮响应 | **Failed**（2026-11-21 暂定交互预算）。画板可打开并执行交互，帧 p95 ≤32 ms 达标 0/3，滚轮到双 rAF p95 ≤100 ms 达标 1/3。 |
| 真实媒体供应商及未知回执 | 此轮 **Unrun**。历史本地故障注入和供应商真实调用分别验收。 |

## 2026 年 11 月 Windows 解压版冒烟回执

- `2026-11-22T07:17:47.307Z` 的隔离包 `launch` 和 `restart` 均为 **Passed**，两轮均确认画板存在、上下文保留及工具栏可用。
- `apps/video-tool/release/win-unpacked/HoodMagic.exe` 的 SHA-256 为 `d10a1c05efbb77a9bed2d8272e29677ebd8695f1e4707632397854d1933b44b5`。回执仅覆盖上述冒烟场景。本次工作区整理中的产品复测、打包及真实模型调用均为 **Unrun**。
