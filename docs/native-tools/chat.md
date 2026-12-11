# Chat 原生工具指南

契约版本以 `src/shared/nativeTools/contracts.ts` 的 `NATIVE_TOOL_CONTRACT_VERSION` 为准，当前为 `2026-11-17.1`。模型通过 `native_load_modules` 加载 `chat` 后使用该模块；外部 MCP 客户端从当前连接的 `tools/list` 读取完整 schema。本文中的标识必须替换为 Main 读取或返回的真实 ID，不能根据标题猜测。

Chat 是正式子任务，正文、图像、视频和音频保持各自原生消息、草稿、运行及选择状态。助手会话只管理对话和协作；它不成为 Chat 的消息存储，也不创建隐藏 Canvas 充当 Chat owner。

## 动作与原生入口

| 用户动作 | 原生工具 | Main / 人工入口 | 可执行验证 |
| --- | --- | --- | --- |
| 创建和找到 Chat | `project_create_task`、`project_list_tasks` | `CreativeProjectService` / 项目树 | 生产 Harness 集成测试 |
| 读取、写入和恢复正文 | `chat_text_draft`、`chat_text_list`、`chat_text_read`、`chat_text_write`、`chat_text_versions`、`chat_text_restore` | `ChatTextService` / Chat 正文编辑器 | 原生 ChatText 服务及集成测试 |
| 保存和提交文字草稿 | `chat_text_save_draft`、`chat_text_generate`、`chat_text_generation_read`、`chat_text_generations`、`chat_text_cancel`、`chat_text_recover` | Main 文字运行 / Chat 文字 Composer | ChatText generation 集成测试 |
| 保存图片、视频 Composer | `chat_media_draft`、`chat_media_save_draft` | `CreativeChatMediaDraftService` / 共享 MediaComposer | `NativeChatToolContract.test.ts` |
| 图片生成和读取 | `chat_image_generate`、`chat_image_read`、`chat_image_cancel` | 现有图片 coordinator / Chat 图片入口 | `NativeChatMediaPreparation.test.ts` |
| 视频生成、读取与原件恢复 | `chat_video_generate`、`chat_video_read`、`chat_video_cancel`、`chat_video_recover` | 现有视频 coordinator / Chat 视频入口 | `NativeChatMediaPreparation.test.ts`、`NativeTextVideoAudioChains.integration.test.ts` 及视频原生服务测试 |
| 音频草稿、生成、选择与本地恢复 | `chat_audio_draft`、`chat_audio_save_draft`、`chat_audio_generate`、`chat_audio_list`、`chat_audio_read`、`chat_audio_pin`、`chat_audio_cancel`、`chat_audio_recover` | 现有 Chat audio 服务 / speech、music、video_to_sound、text_to_sound Composer | 完整草稿 schema 与原生服务测试 |
| 采用到素材或 Canvas | `chat_text_to_library`、`chat_text_to_canvas`、`chat_audio_to_library`、`chat_result_to_canvas` | 原生采用服务 / 结果菜单 | 原生 transfer、adoption 集成测试 |
| 回读真实媒体内容 | `native_observe` | Main 原件解析器 / 原生预览 | `NativeMediaObservation.test.ts`、production reader 与 native wire 测试 |

以上映射是代码入口清单；每项实际验收状态见实施结果文档，注册工具不构成生成、采用或人工续改已通过的证据。

## 完整输入、输出和默认值

`NativeChatToolContract.ts` 为共享 Composer、四种音频模式、图片普通引用与蒙版编辑、视频 identity-only operation、结果源与目标发布具体 schema。未知字段被拒绝；不能传入自定 `provider`、`model`、`providerProfileId`、`conversationId`、回调地址或原始 content URL 来替代 Main 绑定。

图片和视频提交可仅提供 `prompt`。`NativeChatMediaPreparation` 从已审核的运行目录选择 Chat 可用的当前默认模型，检查真实能力，固定 provider profile、上游模型和 Chat owner。图片输出尺寸、质量、格式和数量由共享原生默认值补齐；视频采用共享的 720p、adaptive、5 秒、关闭音频和联网偏好，再按实际模型支持范围调整。明确填写的模型必须是该媒体类型及 Chat surface 的 ready 模型。已同步的模型名不能证明对应生成能力可用。

图片引用必须是已经由原生接口暂存的 `{source:"staged_file",referenceId}`。普通参考图与 `editMode:"masked_edit"` 是不同联合分支；蒙版分支必须同时提供一张源图和真实蒙版句柄。视频引用采用 `{assetId,role,expectedContentHash}`，Main 回读当前唯一 active 原件，校验角色及哈希；纯文字模式不会静默忽略引用。厂商特有编辑/延长/注册资源参数由完整原生 operation schema 和最终原生服务共同校验。

工具输出包括统一 native receipt 与实际原生 result。检查 `execution`、`delivery`、真实 target refs、版本、diagnostics 和运行回执；任务受理不等于生成完成，原件可读取也不等于模型已经接收它。需要源内容时使用精确的 artifact/run/task ID 回读；不要默认采用第一个候选。

## 从讨论到正式正文及人工续改

1. 先在所属助手会话讨论；只有用户需要保存时才创建 Chat 子任务。
2. 用 `chat_text_write` 新建正式正文，`expectedRevision:0`。保存返回的 `messageId` 和版本。
3. 人工在原生 Chat 正文编辑器修改后，助手调用 `chat_text_read` 回读最新正文和 revision，再以该版本续写。
4. 恢复旧内容使用 `chat_text_restore`，同时传当前 `expectedRevision` 与明确的 `sourceRevision`；恢复产生新版本，不抹掉人工历史。
5. 采用到 Canvas 时，必须选择正式目标及当前图版本。原 Chat 的身份和历史保持独立。

[examples.json](./examples.json) 的 `chatImageReference`、`chatImageMasked`、`chatVideoReference`、`chatAdoptToCanvas` 是通过 schema 校验的最小样例。`NativeModuleExamples.test.ts` 校验这些实际文件，`NativeChatMediaPreparation.test.ts` 验证 Main 固定的模型、原件角色和哈希。

## 拒绝、等待和未知回执

参数错误在写入或媒体提交前返回精确字段路径和 `effect:none`；按诊断纠正。正文、草稿、选择或图版本变化时先回读并合并人工修改。自动审核策略允许助手处理权限范围内的可逆创作细节；需要真实用户取舍时，通过所属会话的决定控件等待，助手不能自行回答。

已知终态失败、部分交付、提交未知分别保留。未知请求通过原 operation、run、task 和原输入身份核对；不得自动重发、改 ID 绕过 gate 或把“取消请求已接收”写成远端没有副作用。停止和重启后的状态以 Main 持久回执为准。

视频提交确认丢失后，原本机任务保持 `status:"unknown"` 和 `video_task_submission_unknown`。没有已确认 `providerTaskId` 时，原生刷新不猜测供应商 ID、不发 GET、不补发 POST；`chat_video_read` 仍读取原本机任务。取消确认丢失后，任务保持 `video_task_cancellation_unknown`，原生刷新只能使用先前已确认的同一供应商任务 ID。刷新得到已知状态会更新原生任务及其对应未知错误，但不会改写原助手 operation 回执或自动解除其未知副作用 gate。先在所属会话核对原请求；不能将新的提交或取消 token 用作恢复路径。

`chat_video_recover` 只补回已确认成功的同一 Chat 视频本地原件。先用 `chat_video_read` 回读真实 `taskId`、`providerTaskId` 与 `updatedAt`，再传 `workspaceItemId`、`taskId`、`expectedProviderTaskId` 和 `expectedUpdatedAt`。Main 重新验证当前归属、权限、人工接管及未知 gate，沿原供应商结果执行现有单任务下载，并核验真实 MP4 字节和轨道；不重新生成、不枚举其他任务，也不解除原提交或取消的未知状态。明确下载失败保留已发生的本地恢复与原任务身份；回应未知按原 operation 核对，不能换 token 重发。

`chat_audio_recover` 只恢复确切 Chat 消息、run 已保存的供应商结果，不重新提交生成。普通重试产生自己的供应商回执；只有本地恢复 run 才沿原 `retrySourceRunId` 读取该回执。Main 从原生消息验证实际 Chat owner、媒体类型和 execution partition，再验证当前项目、会话与 worker 权限；人工创建的合法音频历史不需要伪造助手 link。

## 有界读取与观察限制

正文消息使用 `chat_text_list` 的 cursor/limit 分页；历史版本由对应版本入口读取。父项目上下文使用 `project_context_page`、`project_context_read` 和 `project_session_messages` 的显式分页，不能把截断正文当全文。安全模板读取只返回摘要；需要图内容时先正式实例化再读取原生图。

`native_observe` 要求确切 source、content hash、版本及输出选择。图片传输真实原件字节；视频只读取明确时间点的最多四帧，记录请求时间和实际帧时间，不能据此宣称听过音频或理解完整运动。音频原件仅向支持 audio content 的 MCP 客户端投影；当前 OpenCode text/image adapter 不接收音频内容。关闭视觉能力时无图片输入，应明确说明没有视觉观察。

确定性 fixture 证明字节和原生执行通道；真实模型自主规划、真实媒体供应商、生产 Electron Main 和打包界面的证据分别记录，不互相替代。

## 已执行的包内 Chat 子范围

固定 ASAR `71b5ee1557a39034f0ed39defc82935019ba847a22ad50e7225c79ab2b4bb983` 的 `final-package-1794571640865/report.json` 通过实际成果卡准确打开原生文字消息，人工修改、正常离开保存与同 profile 重启均 **Passed**。实际 MCP 审核、文本／选择决定和按原 token 读取也由该包执行；客户端必要决定不会启动内置模型。

同包 `final-package-1794571943007/report.json` 的实际 Chat 音频清单由人确认，Main 持久评估终态、可读原件和准确采用三个条件均 **Passed**。源 Chat 为 `chat-cdc4cf86-9a29-4857-8f53-1397208629aa`，采用目标为 `canvas-a89482be-04c8-4a32-9b9a-e267fa5cc8e0` 的 `audio-1`；实际原件与目标采用保持各自原生 run / artifact 身份。初始 helper 寻找画板节点类型的成果卡失败，原始 **Failed** 保留；经已经存在的生成运行类型成果卡打开同一目标后，人工音频 Composer 续改、离开保存及重启均 **Passed**。这不证明模型听过 MP3：供应商响应及模型决策为本地确定性夹具，真实供应商和真实模型自主规划为 **Unrun**。各包的身份及后续重包影响以实施结果矩阵为准。

后续包 ASAR `95c8ff48c1c1e4edbe3601a591485d6aec2f99195ea25daac003eb3c1ef3c52c` 的 `final-package-1794575143451/report.json` 另外完成四项文本后续执行子检查，均为 **Passed**：正常能力探测和实际准入、登记后实际停止、同 profile 完整 App 重启并通过原生成果定位人工续改／普通保存、再继续同一后续执行一次。此处模型为本机确定性协议夹具，不能据此宣称真实模型自主规划。报告另含独立导演场景的生产预算拒绝，整体仍为 **Failed**；渲染结果结合持久等待后的完整 owner 关闭和重开为 **Unrun**。真实媒体供应商与真实模型自主规划均为 **Unrun**。
