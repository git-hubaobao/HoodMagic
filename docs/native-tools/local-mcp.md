# 本机原生工具 MCP

本机 MCP 让显式授权的本机客户端进入 HoodMagic Main 的原生工具。对象、版本、权限、审核及写入回执共用 [原生工具契约](README.md)。

## 启用与连接

1. 在「设置 → 扩展 → 本机 MCP 接口」明确启用。接口默认关闭，只监听 `127.0.0.1`。端口 `0` 由系统分配，连接时使用设置显示的实际 endpoint。
2. 在「客户端授权」创建客户端，选择实际项目。Main 为客户端创建独立逻辑会话。客户端使用 `Authorization: Bearer <token>`，凭据留在客户端安全配置中。
3. 使用 Streamable HTTP 初始化并接受协商版本。SDK 为 `1.32.2`，协议基线为 `2025-11-25`，服务端实现版本为 `1.0.1`，原生契约为 `2026-11-17.1`。各版本独立变化。
4. Main 按实际 Host、存在时的 Origin、客户端凭据、项目及会话逐请求检查。撤销会关闭相关连接并在重启后保持。端口占用在设置中显示，可选其他端口后重新启用。

服务公开 `tools`、`resources` 和 `prompts`。客户端应支持显式 Bearer 与 Streamable HTTP。当前可用性以新连接读取的目录为准。

## 工具目录与回执

- `tools/list` 分页读取完整 schema。重连、升级或 cursor 失效后从第一页重新列目录，调用前检查目标工具的 `schemaHash` 及输入输出校验器。读取模块指南和所属上下文时使用服务返回的资源标识。MCP 提供 Chat、Canvas、分镜本、导演台、动画五份资源指南和 prompts，素材工具通过工具目录获得。
- 写操作在 `_meta["hoodmagic/operationToken"]` 传入固定 token（16–128 个英文字母、数字、短横线或下划线）。Main 按客户端和 token 确定业务身份，JSON-RPC ID 只用于传输。同一个 token 与同一参数返回原回执，参数变更产生冲突。
- 超时、断线或 `effect: unknown` 时，使用同一仍有效的客户端授权重连，再以 `mcp_operation_read({operationToken})` 或 `hoodmagic://native/<clientId>/operations/<operationToken>` 核对原操作。新的协议连接沿用原授权范围和业务身份。结果待确认期间保留原 token，后续由所属 App 会话处理。
- 已知预检拒绝返回 `rejected`、`effect: none` 和诊断。成功、受理、运行阶段按各自完整领域 schema 校验结果。拒绝、失败、取消和结果未知的回执允许 `result:null`。媒体受理后继续读回原任务及实际成果。
- 必要决定、审核及未知核对由所属 App 会话中的实际控件处理。不可逆清除遵守 Main 强制审批，例如 `animation_purge`。退出 SDK 客户端时，如果 transport 仍持有有效协议会话，先 `terminateSession()`，再 `close()`。

各域使用自己的真实对象 ID 和当前版本。媒体观察按实际返回的内容块或抽帧说明解释。[模块索引和样例](README.md)

### 原生时间轴与本地加工

- 读取目标画板和当前修订后，`canvas_sequence_create` 从当前授权范围内的本地视频创建可编辑时间轴；`canvas_sequence_patch` 需要图与序列修订，可修剪、分割或编辑字幕。已完成的编辑用原操作 ID 调用 `canvas_undo`；不要以旧图覆盖新编辑。
- 将已完成的音画分离产物插入时间轴时，`edits` 只传一个 `{outputInsert: [...]}`。每项包含 `nodeId`、`port`（`silentVideo` 或 `separatedAudio`）、产物作业的 `operationId`、`clipId`、`trackId`、`startMs`、`inMs`、`outMs`。更新已有产物片段时，`edits` 只传一个 `{outputAdopt: [{clipId, operationId}, ...]}`。Main 校验上游节点及其连线，解析指定作业的产物，并保留采用操作中已有的剪点和轨道。`canvas_read` 在产物片段的 `source.output` 中返回端口及作业 ID。MCP 写入的 operation token 仍放在 `_meta`。
- `canvas_render_sequence` 明确渲染一个冻结的时间轴版本。`canvas_run_local_media_recipe` 明确执行已保存的本地配方节点，基本参数是 `workflowId`、`nodeId` 和 `expectedGraphRevision`，由 Main 读取输入连线及已保存参数，不接受文件路径或参数覆盖。加工、渲染均不调用模型或上传。
- 渲染或加工受理后，用各自的 `canvas_render_sequence_read` / `canvas_run_local_media_recipe_read`，传原 `workflowId` 及**回执里的作业** `operationId`。断线或未知先读取原 token，不能换 token 重新派发。客户端不能读取另外一个客户端或另一种作业的执行回执。
- 对于已连接的音画分离成片，`canvas_apply` 中静音视频连 `silentVideo → sequencePicture`，分离音频连 `separatedAudio → sequenceAudio`，两者须来自同一分离节点并进入同一空时间轴。渲染配方以 `sequence → localMedia` 接收时间轴。运行指定渲染配方，可用 `name` 命名。回执中的 `lineage` 记录本次采用的两个确切产物及上游操作 ID。`canvas_run_local_media_recipe_read` 仅观察；明确返回 `workflow_av_resume_required` 时，用 `canvas_run_local_media_recipe` 传 `resumeOperationId`、原节点和原图修订（不传新名字），继续确认从未派发的步骤。结果未知不是可继续信号。
- 模板发布、混合媒体槽位绑定和实例命名成片目前仍通过 App 完成；不要把可发现的其他原生模板工具推断为完整的时间轴实例工作流能力。
