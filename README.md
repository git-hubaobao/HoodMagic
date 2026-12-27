<p align="center">
  <img src="apps/video-tool/build/icon.png" width="80" height="80" alt="HoodMagic">
</p>
<h1 align="center">HoodMagic</h1>
<p align="center"><strong>开源的 Windows AI 短片创作工作台</strong></p>
<p align="center">在画板上编排镜头，和 AI 助手一起改分镜、试机位、做动效，再把素材剪成短片。</p>
<p align="center">
  <a href="https://github.com/git-hubaobao/HoodMagic/releases"><strong>下载 Windows x64 预览版</strong></a> ·
  <a href="docs/PRODUCT.md">产品介绍</a> ·
  <a href="docs/FEATURES.md">界面图鉴</a> ·
  <a href="DEVELOPMENT.md">开发指南</a> ·
  <a href="#数据与许可证">许可证</a>
</p>

[![HoodMagic 画板上并排放着坠落、悬停、着陆三张参考帧，每张图下方都有运镜和声音说明](docs/screenshots/canvas-workflow.png)](docs/screenshots/canvas-workflow.png)

**用三个镜头讲完这 8 秒。** 前两秒，主角连人带椅坠入隧道。接下来三秒，他在云层里慢下来，椅子越飘越远。最后三秒，他抓住金色竖杆，落在旋转木马上。

上图是《我有很多创意》的三镜画板。把参考帧和镜头说明并排放好，就能看出第二镜的手势能否接上第三镜的落点。**有了素材，就能直接在本地编辑，无需配置 API Key。**

## 只改第二镜的声音说明

选中第二镜的文字节点，打开 **画布 Agent**，点「附加选中节点」。检查右侧显示的附加数量，再写下修改要求。

> 只调整第二镜的声音。保留风声，八音盒在落地前半秒进入。

[![画布 Agent 已附加一个节点，右侧输入框中是尚未发送的声音修改指令](docs/screenshots/canvas-agent.png)](docs/screenshots/canvas-agent.png)

图中是发送前的草稿。这里修改的是文字节点里的声音设计说明。配置支持工具调用的文本模型后，发送要求，按提示确认更改。你可以在原节点继续编辑，也可以在执行中选择「停止并接管」。

### 生成模式与 Vibe Motion 怎么选

在创作助手的项目会话中，点击输入框下方的制作模式菜单。

[![创作助手输入框中的制作模式菜单，包含生成模式与 Vibe Motion](docs/screenshots/production-modes.png)](docs/PRODUCT.md#创作助手)

| 想做的事 | 在创作助手里选择 |
| --- | --- |
| 先拆分镜，再把提示词、参考帧和生成任务组织到画板上 | **生成模式** · 使用画布工作流，按节点检查输入和生成结果 |
| 用手头的图片、文字和音频做带节奏的片头或短片 | **Vibe Motion** · 让助手协调本地动画、声音与剪辑工具 |

两种模式都需要可用的助手模型。使用云端模型可能产生费用。多任务交付和画布多图生成仍在验证中，详见[当前开发状态](docs/CURRENT_STATE.md)。

## 从分镜到时间线

在 **工具箱** 里点工具旁的「＋」新建作品，或从作品列表打开原作。把作品关联到画板后，可以从节点回到同一份作品继续编辑。

[![分镜本中填写了三镜素材的画面提示词、参考图、光影、运镜和主体](docs/screenshots/storyboard.png)](docs/FEATURES.md#分镜本)

在**分镜本**里，每个镜头占一行。先给三段素材各留 4 秒，在**视频剪辑**里排成下图这条 12 秒的静帧预演。看清动作怎么接，再逐段修剪到计划的 8 秒。

[![视频剪辑时间线上的三段素材和第三镜的工程预览](docs/screenshots/video-editing.png)](docs/FEATURES.md#视频剪辑)

### 同一批素材还能做什么

[![图片编辑器中用第二镜的参考帧制作横版海报，标题、底色和背景分别保存在三个图层](docs/screenshots/photo-editor.png)](docs/photo-editor.md)

**图片编辑**可以把第二镜做成封面。标题、底色和参考帧各占一层，改片名时只需改文字层。可以导出 PNG、JPEG、PSD 或 `.pcraft`。

<table>
  <tr>
    <td width="50%" valign="top"><a href="docs/FEATURES.md#3d-导演台"><img src="docs/screenshots/director-studio.png" alt="3D 导演台中的角色姿势预设和关节调节"></a><br><strong>3D 导演台</strong> · 调整角色姿势，在导演视角和机位视角间切换，试构图和运镜。</td>
    <td width="50%" valign="top"><a href="docs/FEATURES.md#动画制作"><img src="docs/screenshots/animation-editor.png" alt="片头动画的文字、装饰和代码图层与时间轴"></a><br><strong>动画制作</strong> · 给片头排字，调整图层和关键帧，预览后导出单帧或视频。</td>
  </tr>
</table>

以上截图来自 **1.0.2 Preview**。演示用已有短片素材在本地编辑，助手指令保留在草稿中。[浏览全部新版界面](docs/FEATURES.md)

## Windows 预览版

1. 从 [GitHub Releases](https://github.com/git-hubaobao/HoodMagic/releases) 下载文件名以 `Windows-x64-Online-Setup.exe` 结尾的安装包和 `SHA256SUMS.txt`。支持 Windows 10/11 x64。安装包未签名，Windows 可能提示发布者未知。
2. 更新前备份项目和应用数据，退出程序，在 Windows「已安装的应用」中卸载旧预览版。卸载会保留用户配置和项目。
3. 运行安装包。安装时需访问 GitHub、npm 和 python.org，安装器会下载并校验运行库。网络受限可[提前准备缓存](DEVELOPMENT.md#构建公开-windows-联网预览安装包)。完成后从开始菜单打开 **HoodMagic Preview**。

GitHub 只保留最新安装包和校验清单，历史源码和发布说明仍可按版本查阅。预览期间建议使用项目副本，避免打开来源不明的媒体。

## 第一次打开

- **已有素材文件夹** · 选「打开项目文件夹」。想从空白开始，选「新建项目」。从左侧项目栏切换项目，也可以选「独立创作」直接使用工具。
- **想用 AI** · 在「设置 → 供应商」填写服务地址和 Key，同步并启用模型，再到「模型管理」选默认模型。助手的文本模型和执行审核位于「创作偏好」。应用不附带密钥或额度。
- **找回上次的工作** · 从「素材库」找原件，从「模板库」复用提示词和画板结构。查看生成请求时，打开「生成任务历史」，按项目、时间或状态筛选。
- **管理扩展** · 在「设置 → [扩展](docs/FEATURES.md#扩展)」按需启用 Skill、管理插件和 MCP 服务，或检查 Python 和 Blender 环境。
- **从旧版升级** · 在「创作助手 → 首页 → 旧版作品」打开旧版工程或预检迁移。[查看迁移与备份说明](docs/PRODUCT.md#迁移旧版作品)

## 本地开发

使用 Node.js 24.x（最低 24.11.1）和 pnpm 10.27.0。当前仓库的 Node.js 版本见 [`.node-version`](.node-version)。

```powershell
corepack enable
corepack install --global pnpm@10.27.0
pnpm install --frozen-lockfile
pnpm run dev
```

| 命令 | 用途 |
| --- | --- |
| `pnpm run typecheck` / `pnpm run build` | 类型检查和开发构建 |
| `pnpm run test:unit` / `pnpm run test:contract` / `pnpm run test:integration` | 单元、厂商契约和集成测试 |
| `pnpm run test:workspace` | 验证工作区工具 |
| `pnpm run package-windows` | 构建本机验证用的 Windows 解压版 |
| `pnpm run package-windows-preview` | 按[构建说明](DEVELOPMENT.md#构建公开-windows-联网预览安装包)生成联网安装包 |

[开发约定](AGENTS.md) · [工程结构与开发流程](DEVELOPMENT.md) · [界面规范](DESIGN.md) · [开发脚本](scripts/README.md) · [厂商资料](docs/PROVIDER_REFERENCES.md)

## 数据与许可证

项目文件夹中的 `.hoodmagic` 与本机应用数据共同保存编辑状态。备份时请保留项目目录、素材原件和 `%APPDATA%\HoodMagic` 中的应用数据。单独复制项目目录无法保证在另一台设备上完整恢复。请勿公开凭据、用户数据或诊断文件。

项目原创源码采用 [Apache-2.0](LICENSE)。基于 Sculta 的[建模组件](native/solid/README.md)单独采用 GPL-3.0-or-later。感谢 OpenCode、PhotoCraft、Agentic 3D Director 等开源项目。各组件来源及许可见[第三方声明](THIRD_PARTY_NOTICES.md)。[安全问题反馈](SECURITY.md)
