# 分镜本原生工具指南

契约版本 `2026-11-17.1`。读取 `storyboard` 模块后使用正式 book/row/column/cell 身份，分镜本是业务事实来源；Canvas 中的关联只是该正式单元格的投影。不能根据行标题、数组位置或另一个画板的节点猜测目标。

| 操作 | 同源工具与入口 | 版本与后置条件 |
| --- | --- | --- |
| 查找、创建和读取 | `storyboard_list`、`storyboard_create`、`storyboard_read`、`storyboard_window` | 大表按 offset/limit/sequence 读取，结构变更后重读窗口 |
| 正式编辑 | `storyboard_apply`、`storyboard_undo`、`storyboard_redo` | 使用真实 guard 及 operation 判别联合；value 与 draft 版本分别校验 |
| 草稿参考 | `storyboard_draft_attach_library`、`storyboard_draft_previews`、`storyboard_draft_document` | 固定 entry/placement 双版本；附加草稿不覆盖已采用正文 |
| 预检与生成 | `storyboard_compile_shot`、`storyboard_preflight`、`storyboard_generate` | 同一目标、草稿/value revision 和 contextToken；预检本身不提交生成 |
| 观察与恢复 | `storyboard_generation_read`、`storyboard_cell_generations`、`storyboard_cell_versions`、`storyboard_recover` | 沿原 command/run 身份回读，区分受理、已知失败及未知 |
| 选择历史版本 | `storyboard_apply` 的 `adoptCellVersion` | 采用明确 versionId，保留稳定 cell 身份及人工后续修改 |
| 关联及解除 Canvas | `storyboard_add_canvas`、`storyboard_detach_canvas` | 冻结真实 workflow/node/graph revision；明确 restore_local 或 retain_effective |

从空白开始，先创建正式 book，再读完整 guard 与行列结构；用正式命令插入或编辑内容。为指定单元格保存生成草稿，附加已授权受管参考，并读取原文而非仅引用文件名。预检通过后才在已有权限和预算内生成。读取该单元格自己的运行、不可变候选及原件，明确采用所选版本，再回到同一单元格人工修改。之后助手必须重读最新 guard，合并人工内容。

生成历史存在不代表当前单元格已采用该结果。`storyboard_version_preflight` 和 `storyboard_version_retry` 是明确的新制作请求，不能用于恢复提交未知的旧任务；未知任务使用原生成身份核对，不换 commandId 绕过 gate。批量编辑、单格编辑、草稿保存和生成都保留各自版本，不能把最新 book revision 机械替换进旧请求。

正文提取、参考图预览、真实内容进入模型是三种证据。视频抽帧必须保留实际时间与范围，音频未适配时准确说明未听取。真实前置解析或 CAS 拒绝返回字段级诊断且不写入；提交后的通知或回执异常仍保持未知。具体生产验证与未执行范围见实施结果 B09/B10、C01–C08、D01–D08。
