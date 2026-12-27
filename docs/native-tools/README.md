# 原生工具模块说明

当前契约为 `2026-11-17.1`。内置助手通过 `native_modules`、`native_load_modules` 自主发现已授权能力并按步骤读取实际工具定义；本机 MCP 客户端通过 `tools/list`、模块资源和四个模块的 prompts 获取同源说明。工具的权限、版本、模型及真实对象身份始终由 Main 校验，示例中的名称或标题不授予访问权限。

内置助手应按步骤选择完整工具定义，例如 `native_load_modules({modules:["canvas"],toolNames:["canvas_read","canvas_apply"]})`。该选集替换上一选集；`native_modules`、`native_load_modules`、`native_schema_read`、`project_context` 始终可达，其他宿主工具（如创建任务、绑定目标、登记后续步骤）按需加入 `toolNames`。`native_modules` 统一返回当前已冻结的 native／Skill／MCP 能力条目，可按 `query`、`kind`、`limit` 读取；后续页将原 `catalogHash` 作为 `expectedCatalogHash`、原 `nextAfter` 作为 `after`，目录变化时重新从首页读取。模块摘要提供工具数量和 schema hash，不注入全部定义；完整条目以有界的 `items` 分页为准。加载回执的 `selectedToolNames` 表示实际选集。整模块旧参数继续接受；schema 底座超预算时明确拒绝并保留原选集，应减少本步骤工具。必要完整 schema 通过 `native_schema_read` 按原 `schemaHash` 读完所有字符页，不能把指南摘要当契约；后续阶段重新选择所需集合，权限和原生业务语义保持。

用户可以只给目标。自动审核模式下，Main 从原始已准入输入、固定模型和权限保存自动目标来源，校验 `native_goal_propose` 的完整清单；普通可逆原生创作不再额外要求人确认清单。Main 以真实创建回执自动绑定新作品，原生读回评估全部条件，已成功部分保留，缺失部分以持久后续输入继续；媒体受理则等待原任务及原回执，不能重复提交。人工审核、真实必要决定、永久清除和未知副作用核对仍由所属轮次的实际控件处理；历史人工确认清单保持其原含义，不能伪装为自动来源。Skill 的发布版本、内容 hash 和原生工具契约版本分别核对，旧冻结快照继续按原身份只读和当前权限恢复。

这里共有六份本地模块指南和六份当前内置 Skill。MCP 目前仅提供 Canvas、分镜本、导演台、动画四份指南资源及 prompts；素材／模板以及独立工程中的图片编辑器工具在可执行目录中提供。通过 `tools/list` 分页读取完整输入输出 schema，不能从指南中的动作摘要拼出省略字段的调用。

| 模块 | 说明 | 原生对象 |
| --- | --- | --- |
| Canvas | [节点、引用与蒙版](canvas.md) | 正式 workflow、永久节点/边、图版本及历史 |
| 分镜本 | [正式单元格与草稿](storyboard.md) | book、row、column、cell、draft/value revision |
| 导演台 | [场景、受管平面与导出](director.md) | scene、对象、镜头、冻结导出及原件 |
| 动画 | [内容、编译、渲染与生命周期](animation.md) | animation、源码版本、图层、音轨、render |
| 图片编辑器 | [分层图像和版本](photo-editor.md) | 可编辑图像、图层、修订和素材导入 |
| 素材与模板 | [原件、准备与提交](assets-and-templates.md) | entry/placement、template、正式工程 |

`examples.json` 含六模块 28 个独立请求样例，ID、hash 和 revision 需替换为 Main 返回的当前真实值。`NativeModuleExamples.test.ts` 按生产目录 schema 校验样例及原生解析器，覆盖普通参考图与蒙版编辑的区分。

每次写入先回读当前版本。参数拒绝只有在 Main 提供可信 `effect:none` 时允许纠正；已知失败保留成功子集和失败原因；未知提交沿原 operation/run/task/input 核对。MCP 的 JSON-RPC ID 只标识传输，业务幂等使用明确的 operationToken。必要决定、人工审核及未知核对均通过所属 App 会话的实际控件处理。`animation_purge` 始终要求所属会话人工批准，自动策略不能跳过；`library_search` 的回收站分页及 `library_folder_impact` 只提供当前事实，均不扩大写入或上传权限。

内置 runtime 上下文溢出后，Main 可提供当前输入中已实际返回的有界恢复资料。它明确区分“现在收到 Main 恢复投影”和“先前收到原工具回执”；未包含的内容、媒体字节与当前版本不能从该资料推断。完整回执可按其真实 operation/call 身份继续使用，大结果明确省略并指向原生只读入口；缺少必要证明时停止核对，不重复创建、生成或采用。该内存资料不跨重启，持久恢复继续使用既有 journal、outbox、claim 与未知 gate。

创作助手的任务面板从 Main 已确证的原生工具回执重建，不采用模型回答、项目附件或资源目录作为凭据。根对象按会话和原生类型去重，标题与可用性即时读取；工具定位在点击时再次校验当前归属。执行细节、部分成功及未知结果仍在所属轮次查看。

本机客户端的授权、协议协商、目录刷新、断线核对和人工审核见 [本机 MCP 使用说明](local-mcp.md)。

旧版独立对话的历史正文和成品请从创作助手的项目菜单选择「迁移旧版作品」。原生工具目录只创建画板。旧帧约束保留在只读节点中，视频新建只接受全能参考和视频编辑。
