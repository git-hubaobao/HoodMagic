# 动画原生工具指南

契约版本 `2026-11-17.1`。使用 `animation_get` 读取当前内容，工具名称中没有 `animation_read`。`animation` 模块以正式源码、参数、有限图层、关键帧、受管素材和音轨为事实来源；Main 管理身份、原件、编译器、渲染进程与持久化。

| 操作 | 同源工具 | 版本与限制 |
| --- | --- | --- |
| 创建、目录和读取 | `animation_create`、`animation_list_catalog`、`animation_get` | Main 分配身份；按 limit/cursor 明确读取目录 |
| 保存和源码恢复 | `animation_save`、`animation_versions`、`animation_restore` | 提交完整合法 content 或一个受限 edit，二选一；传 expectedRevision，恢复新增版本 |
| 编译和预览 | `animation_compile`、`animation_preview` | 使用当前 exact revision；行/列/code 诊断与有限帧预览 |
| 真实渲染和取消 | `animation_render`、`animation_renders`、`animation_cancel` | PNG 单帧与 MP4 全动画分开；取消限定 animation/render 所属关系 |
| 受管素材与采用 | `animation_import_asset`、`animation_adopt` | 验证 entry/placement 双版本；明确目标及当前版本 |
| 生命周期 | `animation_rename`、`animation_duplicate`、`animation_trash`、`animation_restore_trashed`、`animation_deletion_impact`、`animation_set_projects`、`animation_purge` | 原生 CAS、lease、活动渲染、未知 gate、共享原件保护；永久清除必须经所属会话人工批准 |

从真实模板创建后，读取 Main 返回的完整 content 和 revision，再修改源码/参数/图层/关键帧或受管音轨。编译后按准确行列修正诊断，重新读取人工修改再合并。预览某帧不等于完整运动或声音已经观察；没有音频观察适配时不能宣称听过声音。

分别渲染 PNG 和 MP4，沿原 renderId 检查终态、完整原件与冻结源码版本。选择确切 render 后采用到 Canvas、Chat 或 Storyboard，检查目标 CAS 和原件保留。人工在原宿主续改后，助手读取新 revision；不能把旧 render 的源码版本写成当前动画版本。

`animation_restore` 恢复源码历史，`animation_restore_trashed` 恢复回收站对象，二者不会互相替代。内置助手和本机 MCP 可调用 `animation_purge`，输入仅为 Main 回读的 `animationId`、`expectedRevision` 和 `impactFingerprint`。即使采用自动审核策略，也必须等待所属会话的实际批准控件；模型不能提供确认 ID 或代替人工批准。Main 在执行前重新校验原对象版本、准确删除影响、权限、lease、活动渲染及未知 gate；等待期间恢复或修改会使旧请求拒绝。删除可编辑源与版本历史时保留已采用导出及共享原件。已脱离项目的历史动画只保留受限生命周期授权，不恢复一般读取或保存权限。

未知保存、渲染或采用按原 operation/render/input 核对，不改 ID 自动重发。已知失败、部分成功及缺原件分别保留证据。完整内容/诊断、真实双格式渲染、生命周期、音轨及模型观察的实际验收见实施结果 B13–B15、C/D/E 与 G/H；局部渲染 Passed 不提升未执行的音轨或真实模型任务。

把标题淡入延长到一秒且保留音轨时，先用 `animation_get` 从原项目识别确切文本 layerId、当前 revision 和开头的透明度关键帧。目标不明确则询问，不依赖编辑器临时选层。用 `animation_save` 提交 `edit:{type:"set_title_fade_in",layerId,durationSeconds:1}`，不要附带 content。只移动现有淡入终止关键帧，保留最新音轨、其他层、源码和已冻结的渲染。人正在编辑时，等其保存并退出编辑后再读回；同一透明度轨或帧率等相关字段已改时，显示冲突并确认。用 `animation_get` 按原 animationId 和 layerId 核对关键帧和音轨；只改淡入不要求渲染或导出。

观察真实渲染原件时，`native_observe` 的 `source` 使用 `{kind: "animation_render", id: "真实渲染ID", parentId: "animationId", revision: 冻结sourceRevision}`，同时提供从确切原件回读的 `expectedContentHash`。图片用 `method: "original"`；视频用 `method: "video_frames"` 和最多四个明确时点。Main 重新核对原生归属、冻结版本、终态与实际字节；不需要为观察调用 `library_prepare_asset` 或额外授予素材写权限。相同字节的不同渲染保留各自身份，观察一份不证明观察了另一份。

`delivery_collect` 使用原 `animation_render` 的 operationId。当前交付证明中的 `proof.ref` 是所属 `{kind: "animation", id: animationId, revision: 冻结sourceRevision}`，原件由该原操作返回的确切 renderId 解析；它与观察使用的 `animation_render` 引用不同。将 `result.sourceOperationId/sourceTool`、`animation_renders` 中确切 renderId、animationId、sourceRevision、contentId 和证明中的 original.id/hash/size 一起核对，再构造上述观察引用。不能只按所属动画或相同文件 hash 推测渲染来源，也不能把交付引用直接改名作为观察身份。

采用到 Canvas 的初始 expectedGraphRevision 冲突在任何新 selection、内容 retain 或图写入前返回可信字段级拒绝；缺失图与非零预期版本也不先创建空图。已经保存 selection、初始化后的竞争或图提交后丢 receipt 按原 operation 核对，不因为错误码相似就宣称无副作用。已有原 command 的永久节点恢复优先，保留后续人工修改。

视频采样请求时点与真实帧时间分别保留。例如 30fps 视频请求 125ms 时，原生解码器可能返回 133.333ms 的实际帧。完整目标按原 Main `native_observe` 回执逐帧核对请求时点、实际时点、原件身份与 frame hash，并核对Main准备观察时固定的确定性记录ID、原工具操作、精确输入、运行时、根轮次、冻结模型与实际wire/review；只读观察和评价不属于成果成员列表；不能将请求时点改写为实际时间，也不能凭时间容差或模型声明通过。缺少可信请求映射的旧记录仍只使用原有实际时间精确匹配，不补造历史。Canvas 采用的目标身份同时包含真实工作区、工作流和局部节点 ID；另一画布的同名 `video-1`、`image-1` 或 `node-1` 不属于本目标。
