# HoodMagic 画板插件开发

## 在 Windows 版中安装

1. 打开「设置 → 扩展 → 画板与工具箱插件 → 插件安装 → 从本地导入」。也可以从「工具箱 → 安装与管理插件」进入。内置的 3D 导演台、分镜本、视频剪辑和动画制作随程序更新，单独列在内置工具区。
2. 选择 `.hmcanvas` 文件，或开发目录里的 `plugin.json`。检查名称、ID、版本、节点和权限后点击「安装并启用」。预览只在当前窗口有效，十分钟后需重新选文件。HoodMagic v1 无法直接加载 Infinite Canvas 的 npm 或 .tgz 插件。
3. 在画板空白处右键、空画板「添加节点」或工具栏「画板插件」选择节点。也可在工具箱选目标画板，再点击插件节点。编辑正文后可从右侧输出文本，有素材权限和对应操作的插件还能将正文存入素材库。
4. 在「我的插件」停用、更新、回退或卸载。更新时选择同 ID 的较新兼容版本。停用或卸载后，已有节点显示保留的正文，重新启用或安装兼容版本即可继续编辑。

## 从示例开始

[分镜创作卡](../examples/canvas-plugins/shot-cards/README.md) 包含角色连续性、运镜设计、场景光影三个节点。修改 [build.mjs](../examples/canvas-plugins/shot-cards/build.mjs) 中的卡片标题、提示和独立插件 ID，重新生成声明后即可在本机导入。构建脚本仅在开发时运行。

```powershell
node examples/canvas-plugins/shot-cards/build.mjs
pnpm canvas-plugin:check --dir examples/canvas-plugins/shot-cards
pnpm canvas-plugin:pack --dir examples/canvas-plugins/shot-cards
```

打包 Windows 版后可运行 `node scripts/verify-canvas-plugin-import.cjs`。脚本用隔离配置打开打包程序，代选文件，验证安装、编辑、发布文本、启停、从工具箱添加、重启和卸载后的数据保留。

## 命令行开发

SDK 1.0.0 使用 `hoodmagic.canvas.plugin/v1`。开发只依赖 [公开 SDK](../packages/canvas-plugin-sdk/index.d.mts)、[清单 schema](../packages/canvas-plugin-sdk/plugin.schema.json) 和 [便签模板](../packages/canvas-plugin-sdk/template/plugin.json)。使用与仓库相同的 Node 24 和 pnpm，在仓库根目录运行以下命令。

```powershell
pnpm canvas-plugin:create studio.note --dir output/studio.note
pnpm canvas-plugin:check --dir output/studio.note
pnpm canvas-plugin:pack --dir output/studio.note
pnpm canvas-plugin:doctor --file output/studio.note-1.0.0.hmcanvas
$env:HOODMAGIC_CANVAS_PLUGIN_HOME = Join-Path $PWD 'output/studio-profile'
pnpm canvas-plugin:install --file output/studio.note-1.0.0.hmcanvas
pnpm canvas-plugin:doctor
```

从同一环境启动开发版。在画板工具栏「画板插件」选便签，编辑正文，连接右侧文本端口至提示词输入，点击素材库图标。关闭再打开画板核对正文、边和关联数量。环境变量仅隔离插件目录，测试画板请使用独立应用资料。正式 Windows 配置默认使用 `%APPDATA%/HoodMagic/canvas-plugins`，自定义 Electron userData 时传 `--home <userData下的canvas-plugins目录>`。外部项目本地安装 SDK 后可用 `canvas-plugin check --dir .` 等价调用 CLI。

## 文件与生命周期

- 创建命令生成 plugin.json、dist/client.js、可选 dist/main.js、说明、许可证、变更记录、测试说明和旧版 fixture.json。两个入口仅允许 `export default` 加 JSON 对象。宿主只解析数据，禁止脚本执行、函数、模块导入、DOM、数据库、路径、凭据及任意 IPC。节点 schema 内嵌在 client 声明里。夹具仅供开发测试。
- 包是最多 512 KiB 的 UTF-8 JSON 文件容器。按清单白名单读取，无解压和第三方依赖。id 使用小写分段标识。version 是三段稳定语义版本，compatibility.min 含下限，before 不含上限。v1 是首个公开主版本。后续破坏性版本需并行保留上一主版本的读取器。
- check 和 doctor --dir 校验清单、权限、端口、迁移和贡献点。声明顺序与 contributes 的 ID 数组一致。install 校验通过即启用。用 `pnpm canvas-plugin:disable studio.note`、`enable`、`uninstall` 管理，重新聚焦窗口可刷新。用 `pnpm canvas-plugin:update --file <新版包>` 更新，`pnpm canvas-plugin:rollback studio.note` 回退一次。更新须保留旧节点和迁移链。安装状态和成功操作的 operationId、时间、摘要一起持久化。list 展示状态和最近 100 条审计。损坏的包自动隔离，doctor 返回非零。摘要用于发现损坏，无法证明作者身份。
- 运行 `node --test packages/canvas-plugin-sdk/test/sdk.test.mjs` 检查模板、安装和负例。应用验证用 `pnpm --filter video-tool exec vitest run src/main/canvasPlugins src/preload/index.canvasPlugin.test.ts src/renderer/src/features/canvas/plugins`。

## 公开契约

可在开发工具中从 `@hoodmagic/canvas-plugin-sdk` 导入下列函数。用 `definePlugin(manifest, contributions)` 复核组合，宿主安装时执行同样检查。

| 注册函数 | v1 宿主行为 |
| --- | --- |
| registerNodeType | 自定义类型按插件 ID 和节点 ID 定位。原生 prompt 节点承载 text 输出、默认尺寸和 JSON 数据，沿用画板连线、撤销和保存队列。 |
| registerPanel | inspector 绑定 text 字段。提供 zh、en 标签，由宿主提供键盘、焦点、明暗主题与组件样式。独立侧栏和设置页暂未开放。 |
| registerToolbarAction | reset 清空正文，publish 输出文本。撤销仅回退画板修改，保留已创建的素材原件。 |
| registerAssetAdapter | 仅支持受管纯文本，预览为正文。输出前先保存，Main 重读目标、版本和权限，校验原件后返回 contentId、version、sha256。暂不支持外部文件导入或其他媒体类型。 |
| registerAgentTool | read 返回选中节点正文与受管引用。propose 生成待审批文本提案。Main 调用方须从可信会话提供 clientId、sessionId、workflowId、nodeId 和 revision，与请求逐项匹配。工具未自动发布到对话或 MCP。 |
| registerGenerationCapability | 仅声明 text-to-image、text-to-video、image-to-video。Main 预检要求真实能力匹配并返回待确认信息。未开放模型调用。 |

权限按实际贡献精确声明，可用 node.edit、asset.text.create、agent.read、agent.propose 和 generation.request。宿主拒绝缺失和冗余权限。插件没有可编程的网络、文件、进程、凭据入口。

## 数据与迁移

`serializeNode(plugin, nodeId, {version, fields, assets})` 返回可导出的纯数据。正文最多 20000 字符，受管引用最多 32 条。模板 v1 的 body 通过 rename 迁移到 v2 的 text。每次升级增加连续迁移步骤，保留既有步骤。读取时用 `resolveNode([plugin], fixture)` 验证结果，预期 data.fields.text 为 Hello。迁移只在内存中计算，编辑后保存新结构。禁用、卸载、未知版本或迁移失败时保留原始结构、连线和素材引用，恢复匹配的插件后再解析。应用工程跨机器迁移原件需要另行核验。

## 外部参考

核对了 [Infinite Canvas 的 MIT 许可证](https://github.com/basketikun/infinite-canvas/blob/main/LICENSE) 和[公开插件说明](https://github.com/basketikun/infinite-canvas/tree/main/plugins)。仅借鉴贡献点和交互边界。HoodMagic 实现沿用 Apache-2.0，未复制上游代码、引入上游包、市场、MCP 或启动下载。两者插件格式不可互装。
