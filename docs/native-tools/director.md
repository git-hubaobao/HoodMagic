# 导演台原生工具指南

契约版本 `2026-11-17.1`。`director` 模块操作正式 scene、受管纹理、对象、相机与镜头。Main 分配和解析真实身份，工具不接受任意路径、URL、虚构 textureId 或调用方 editorId。

| 操作 | 同源工具 | 原生约束 |
| --- | --- | --- |
| 创建与读取 | `director_create`、`director_list`、`director_read` | 读取当前 scene revision 和真实对象/镜头 ID |
| 几何、相机、关键帧 | `director_edit`、`director_save` | constrained edits/spec/trajectory；expectedRevision 与原生 CAS |
| 真实产品图平面 | `director_add_image_plane` | 本地 Library entry/placement 双版本；Main 验证原件、生成纹理/平面身份并保持原图比例 |
| 版本与恢复 | `director_versions`、`director_restore` | sourceRevision 恢复为新当前版本，不覆盖后续人工修改 |
| 图片或视频导出 | `director_render`、`director_export_read`、`director_exports`、`director_render_cancel` | 冻结 scene 和 export spec；沿原 exportId 观察及取消 |
| 采用与原生续改 | `director_attach`、`director_export_source`、`director_copy_export_source` | 采用到确切目标；当前场景与历史导出快照分开 |

从空白创建 scene 后，先读取支持的几何对象及相机/镜头字段。提交语义 edits 只修改已授权对象；新对象身份以返回结果为准。导入真实产品图片时，先读取可用的 local Library entry 与 placement，再将两份版本传给 `director_add_image_plane`。空平面或默认场景不替代有内容的布景。

只让已选镜头慢慢推进时，用 `director_read` 读取原场景的最新 `activeShotId`（已保存的选择，不是编辑器未保存的选择）和 revision。通过 `director_edit` 单独提交 `{type:"slow_push_in",shotId}`，不提交完整场景。这个操作只移动该镜头独占、未绑定的静态相机终点，保留最新布景与其他镜头；目标相机、镜头或时间参数有冲突时先重读并确认，不以整景保存绕过。随后按同一 sceneId 和 shotId 读回原镜头轨道；在原编辑器的镜头列表与时间轴接手。只修改镜头不要求渲染或导出。

配置合法相机与镜头后，按当前 revision 分别发起 PNG 图片和 MP4 视频导出。受理回执只说明任务进入原生导出流程；还要读取终态、检查受管原件和确切帧/时长，必要时实际观察。选择导出后，通过 `director_attach` 采用到确切 Canvas 或 Chat 目标；分镜单元格通过 `storyboard_attach_director` 采用，并校验目标当前版本。已采用的冻结原件不会随当前 scene 的人工编辑改变。

`director_export_source` 定位当前原场景；它不把当前场景还原成导出时的内容。要编辑历史导出源码，使用 `director_copy_export_source` 创建 Main 重映射身份的独立场景，随后按新 revision 修改。未知导出沿原 exportId 核对，取消请求不证明导出从未发生。场景导入后链接、通知或回执失败不能归为无副作用参数拒绝。

本轮真实受管平面和双格式渲染/采用的本地证据见实施结果 B12；几何/相机/关键帧完整制作链、真实自主视觉判断和最终包对应交互以 B11、D05/D06 及 G/H 的实际状态为准。

观察真实渲染原件时，`native_observe` 的 `source` 使用 `{kind: "director_export", id: "真实渲染ID", parentId: "sceneId", revision: 冻结sceneRevision}`，同时提供从确切原件回读的 `expectedContentHash`。图片用 `method: "original"`；视频用 `method: "video_frames"` 和最多四个明确时点。Main 重新核对原生归属、冻结版本、终态与实际字节；不需要为观察调用 `library_prepare_asset` 或额外授予素材写权限。相同字节的不同渲染保留各自身份，观察一份不证明观察了另一份。

完整目标的创建序号和绑定使用 Main 回读的 canonical export 引用：parentId 为真实 sceneId，revision 为冻结 sceneRevision；export 生命周期 revision 不表示来源版本。历史 journal 保持原样。旧 slot 已绑定缺 parent 的历史引用时，新 invocation 再绑定会安全拒绝不可变身份差异；读取原绑定和原 operation 同 ID 核对仍保留，不换 ID 绕过。
