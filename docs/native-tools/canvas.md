# Canvas 原生工具指南

契约版本以 `src/shared/nativeTools/contracts.ts` 的 `NATIVE_TOOL_CONTRACT_VERSION` 为准，当前为 `2026-11-17.1`。模型通过 `native_load_modules` 加载 `canvas`；外部 MCP 客户端通过当前 scope 下的 `tools/list` 获取完整契约。所有 workflow、workspace、node、edge、run 与 artifact 身份由 Main 读取或返回，不能混用父项目 ID、可见子任务 ID 和 workflow owner。

## 支持动作与原生等价

| 用户动作 | 工具 | 共享原生路径 | 验证入口 |
| --- | --- | --- | --- |
| 新建与读取正式 Canvas | `project_create_task`、`project_list_tasks`、`canvas_read` | `CreativeProjectService`、WorkflowRepository | 生产 Harness 与 Canvas 集成测试 |
| 创建文本、图片、视频、语音、prompt、上传槽 | `canvas_create_nodes` | `NativeCanvasCreation` → shared `canvasDefaults` → 原生 semantic history | `NativeCanvasCreation.test.ts` |
| 修改、接线、移动及编辑正文 | `canvas_apply` | 相同 Canvas command / CAS / history | `CreativeCanvasWorkflow.integration.test.ts` |
| 撤销和重做 | `canvas_undo`、`canvas_redo` | 原生历史、永久身份及图版本检查 | 同上 |
| 普通参考图生图 | `canvas_create_nodes` + `canvas_apply` 的 `referenceImages` 边 | `functionMode:generate` | 默认等价及普通图生图夹具 |
| 显式蒙版编辑 | `canvas_prepare_mask_edit` | 人工编辑器相同 source resolver、validateDraft、persistInput | `NativeCanvasMaskEdit.test.ts` |
| 校验、生成和读取结果 | `canvas_preflight`、`canvas_generate`、`generation_read` | 相同 Main generation factory / scheduler / original store | 原生生成服务集成测试 |
| 采用/解除素材 | `canvas_bind_asset`、`canvas_detach_asset` | 正式资产绑定和采用服务 | 原生 adoption 测试 |
| 内容观察 | `native_observe` | 验证后的本地原件或显式视频帧 | observation、production reader、native wire 测试 |

人工创建 hook 和助手语义创建共用 `shared/nativeTools/canvasDefaults.ts`；布局、焦点与视口仍归 Renderer。注册、空槽或工具受理不构成完整创作交付。各链路实际验收状态见实施结果文档。

## 从空白创建普通参考图工作流

1. 创建 Canvas 子任务，取得 Main 返回的正式 workflow。用 `canvas_read` 读取当前 graph revision。
2. 用 `canvas_create_nodes` 创建图片槽、prompt 和普通图片生成器。节点 key 仅是本次请求的临时标识；后续必须使用返回的 `nodeIdentityAssignments` 中永久 ID。
3. 用 `canvas_apply` 连接 `image → referenceImages` 和 `text → prompt`，边包含真实 source/target node ID、handle 和 order。
4. 当前无原图时保留可编辑槽，明确仍缺原件。人工可在原生 Canvas 上传、拖入或从素材库绑定图片；不能把占位符当生成参考图。
5. 回读图和版本，用 `canvas_preflight` 校验完整模型、prompt、输入。只有已有授权才调用 `canvas_generate`。
6. 依据原运行身份读取状态、候选及原件，明确选择、观察和采用，然后通过原生定位回到同一节点人工续改。

[examples.json](./examples.json) 的 `canvasReferenceDraft` 是实际校验的语义创建请求，`NativeModuleExamples.test.ts` 使用真实构造器验证生成器仍为 `functionMode:generate`、上传槽仍是未绑定草稿。完整端口接线和撤销/重做在 `CreativeCanvasWorkflow.integration.test.ts` 执行；不得把新建空图等同于该链路。

## 默认模型与参数

创建时 Main 读取实际 runtime catalog，按媒体类型和 Canvas surface 检查 ready 状态。省略模型采用已配置默认模型；未配置时保留 `modelConfigId:""` 的可编辑草稿，不能自动执行。显式模型错误或能力不支持在写入前拒绝。

图片从实际支持的默认尺寸、quality 和 format 选择，数量默认一张。视频偏好为 720p、adaptive、5 秒、关闭音频和联网，并按真实模型支持范围调整。语音创建使用 speech 模型及其参数 schema 默认值；音乐、音效等使用各自原生配置，不从名字推断能力。文本沿用原生 4096 输出上限。UI、内置助手与 MCP 共用这些业务默认值。

完整 schema 来源为 `canvasContract.ts`、`CreativeCanvasToolContract.ts`、`NativeCanvasMaskEdit.ts` 及当前 native registry。`canvas_apply.operations` 的每个操作、节点 `data`、连线绑定、原生选择和归档字段由 `NativeCanvasInputTypes.ts` 的 `CanvasOperation[]` 通过 `scripts/generate-native-output-schemas.mjs` 生成；`--check` 校验数据与原生类型没有漂移。所有 `$ref` 的定义随工具契约发布，写入前按同一结构返回具体字段诊断，再运行原生节点解析和图校验。语义创建优先于自行拼装任意节点 data；读取现有节点后修改必须保留原生字段、候选历史和实际 binding。统一回执分别表达执行、交付、原生 targets/readVersions 和字段 diagnostics。

Chat、Canvas、素材、模板、导入导出和公开模型目录的输出通过 `NativeChatCanvasOutputTypes.ts` 的明确 DTO 生成逐工具 schema，并在 Main 中投影及校验。公开模型 DTO 只有能力、ready/surface 状态和默认模型 ID；供应商 URL、凭据和 endpoint 配置保留在 Main。素材读取保留正式身份和版本，生成资产保留 hash、类型、状态及原件尺寸；传输路径和云对象键不进入模型结果。预览和元数据不替代 `native_observe` 的实际媒体内容观察。

## 蒙版编辑与普通图生图区分

`canvas_prepare_mask_edit` 必须提供当前 `workspaceItemId`、`workflowId`、`expectedGraphRevision`、源/蒙版 node ID、两份受管 source 身份与 SHA256、实际支持 maskedEdit 的 `modelConfigId` 和 prompt。源和蒙版必须属于该 Canvas，蒙版必须是与源同尺寸的真实 PNG。工具不接受调用方路径或任意远端 URL。

Main 先用只读的人工 source resolver 校验原件和版本，再使用人工编辑器相同 validateDraft。通过后才保留源图与 mask、创建自持源的原生 image_editor 节点，记录 `image` order 0 和 `mask` order 1。此时仅是编辑器准备完成；还需要 preflight、generation、原件回读、观察与采用。缺 mask、哈希变化、图版本变化或模型不支持，返回确切字段路径及 `effect:none`；input persistence 或图提交回执丢失仍是未知，不能伪装为前置拒绝。

普通参考图继续使用 `functionMode:generate` 和 `referenceImages` 边。不要为普通换风格或参考构图创建一个缺 mask 的 image_editor。

## 已有作品、冲突、人工续改与恢复

每次修改先读当前图；提交带准确 graph revision。人工或其他 worker 修改导致冲突时，回读并合并；不能仅把旧请求的 revision 改为最新值覆盖。撤销/重做只针对自己的已完成 history operation，带原 sourceOperationId 和返回的 graph revision；冲突保护人工后续编辑，重做恢复原永久 node ID。

连接已有图片／视频节点后，可用 `canvas_create_nodes` 一次创建十个空白 `image` 草稿。后一步使用 Main 连线回执的 `graphRevision`；Main 对新建或替换的连接校验最终图的真实端口，不因历史存档允许保留旧边就接受不兼容的新边。连线被拒时不造边，仍可在允许的情况下建独立草稿，并分项说明。建节点不等于生成图片，不提交媒体任务。

上下文压缩后，如果完整 `canvas_apply` 或 `canvas_create_nodes` 回执放不下，Main 恢复上下文可保留 `canvasChanges`：原操作对应的工作流、已提交修订、变更计数和放得下的完整 ID 列表。这些是历史事实，不是当前图、完整回执或生成交付证明。未知或不一致的回执不会产生已提交摘要；缺少事实时按原身份核对，不能重新创建节点来验证。

自动／人工审核策略保持在所属会话。需要用户决定或对未知回执核对时使用该会话的实际控件，继续执行使用保存的真实答案或 gate 状态。未知提交始终沿原 command/run 身份核对，重启不自动重复供应商请求，停止也不证明远端任务已消失。

## 素材、模板及观察边界

通过 `library_search` 等有 cursor/limit 的受管入口读取素材，持有 exact entry/placement 版本和来源。`template_read` 返回安全摘要，不能据摘要虚构私有 bundle 或 node data；采用模板后读正式图，再以相同命令和历史服务修改。

`native_observe` 对生成输出要求确切 run/task 与 artifact ID；素材要求 exact local placement、entry revision、placement revision 和 content hash。原件变化必须重新读取引用。视频观察只支持显式最多四个采样时间，返回实际帧时间及有限观察范围。图片/视频帧只有真正进入模型传输时才算模型收到内容；音频当前不进入 OpenCode text/image adapter。确定性 fixture、真实自主模型、媒体供应商和包 UI 的验证分别报告。

### 关联到独立视频剪辑工程

当 `canvas_read` 的 `edit_sequence` 节点含 `data.editProjectId` 时，节点里的 `data.sequence` 只是迁移前恢复快照。不要使用该快照的序列修订执行修改或导出。使用 `canvas_edit_project_read`，提供当前项目授权的 `workflowId`、`nodeId` 和 `expectedGraphRevision`，读取实际工程和序列修订；再用 `canvas_edit_project_patch` 提交精确图修订和 `expectedSequenceRevision`。支持片段裁切、移动、静音、分割与字幕，仍经过原助手写入授权。已确认修改的回执 `artifacts` 返回工程 ID，可从原会话任务面板打开；只读与失败不产生行。

如果写入结果未知，用 `canvas_edit_project_operation` 带 `originalOperationId` 在原会话核对。它只读 Main 已落盘的原操作，不重放命令。没有回执不能据此重试。旧 `canvas_sequence_patch`、`canvas_undo` 和画布导出命令不会写入或渲染已关联节点的冻结快照。命名音画输入、旧成片配方或挂有分离产物的时间轴目前保留原有工作流，不自动迁移。
