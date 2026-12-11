# 素材、模板与工程的原生身份

契约版本 `2026-11-17.1`。素材内容身份 entry 与所在位置 placement 分开；读取、绑定、采用及移动时使用 Main 返回的两份真实版本。生成 run、artifact、Library entry、受管 content hash 和当前选择各有职责，不能只按文件名或 URL 判定同一原件。

通过当前 `assets` 模块目录发现并读取素材及模板工具，按 cursor/limit/offset 明确获取后续页。`library_search` 以 `trash:true` 分页读取回收站位置，保留准确 entry/placement 及各自 revision；读取不授予恢复、修改或上传权限。删除文件夹前使用 `library_folder_impact` 获取当前 revision、子文件夹数、全部／活动位置数及 fingerprint，再以该准确影响提交原生 mutation。人工恢复位置后，即使文件夹 revision 未变，旧 impact fingerprint 仍须拒绝；可信执行前拒绝与已经执行后失去回应分别按原回执处理。模板读取返回安全摘要；需要模板内的真实图结构时，先经过原生准备/提交或正式实例化，再读取返回的正式 workflow。模板节点、生成历史和受管原件的身份由 Main 重映射，不从摘要臆造私有 bundle。

`template_apply` 只准备模板实例。省略 `destination` 或使用 `new_canvas` 时，后续发布创建新 Canvas；合并已有 Canvas 时，先读取目标的真实 `workspaceItemId`、`workflowId` 和 graph revision，以 `destination.current_canvas` 固定它们。再调用 `project_publish_canvas`，使用准备返回的原 operation，最后读取同一目标图；准备不会提前改图。Main 在准备与发布入口核对任务归属、worker 授权和当前人工接管，原生发布核对固定 revision。提交后丢失回应时沿原 operation 查询已有结果，不换 ID 再次合并。

工程导入导出与本地素材导入继续使用原生准备、影响检查、提交和恢复回执。准备成功不等于提交成功，提交后回应丢失沿原 operation 查询。导入素材不自动授权云上传；本地读取不自动下载云原件，现有授权也不扩大为访问任意目录或其他工具私有配置。

对可用原件进行 `native_observe` 时，固定 source、hash、entry/placement revision 及准确选择；文本、图片、视频帧和音频按各自实际适配返回。preview locator 与受管原件存在不证明模型收到内容。Library 批次部分失败时保留已成功的原件和每项终态，不把 partial 当作持续运行，也不把成功子集称作完整批次交付。

本轮素材/模板/工程的完整准备、提交、采用、人工续改及恢复范围以实施结果 B16、C08、D 和 G 的实际证据为准，目录可读不等同于全部链路通过。
