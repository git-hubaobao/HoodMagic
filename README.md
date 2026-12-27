<p align="center">
  <img src="apps/video-tool/build/icon.png" width="86" height="86" alt="HoodMagic 图标">
</p>
<h1 align="center">HoodMagic</h1>
<p align="center"><strong>AI 创作者的专属工作台</strong></p>
<p align="center">为 AI 短片与视觉创作而做的开源 Windows 桌面应用。从讨论创意、编排提示词和分镜，到 3D 预演与剪辑，都在一个工作台里完成。</p>
<p align="center">
  <a href="https://github.com/git-hubaobao/HoodMagic/releases"><strong>下载 Windows 预览版</strong></a> ·
  <a href="docs/PRODUCT.md"><strong>完整产品介绍</strong></a> ·
  <a href="docs/FEATURES.md">界面图鉴</a> ·
  <a href="DEVELOPMENT.md">开发指南</a> ·
  <a href="LICENSE">Apache-2.0</a>
</p>

## 创作助手｜把想法拆成可执行的镜头

[![创作助手正在展示《我有很多创意》项目的三镜头剪辑备忘与声音衔接建议](docs/screenshots/creative-assistant.png)](docs/FEATURES.md#创作助手)

*实际会话：围绕《我有很多创意》的三个既定镜头，助手给出画面、运镜、切点和声音衔接建议。参考帧来自该短片项目，不是这次会话生成的。*

## 画板｜提示词、分镜和参考帧放在一起

[![《我有很多创意》的 Canvas：完整制作提示词、三镜头分镜和参考帧](docs/screenshots/canvas-workflow.png)](docs/FEATURES.md#画板)

- **写完整制作提示词。** 在文本节点里保留镜头时序、角色连续性、运镜、声音和风格约束，不必压成一行。[看长正文编辑界面](docs/screenshots/canvas-text-editor.png)
- **管理镜头与参考素材。** 用[分镜本](docs/FEATURES.md#分镜本)逐镜记录画面和声音。从画板打开关联分镜本，直接在图片、视频或音频节点里编辑提示词。
- **从预演走到剪辑。** 用 3D 导演台试机位、用动画模块做片头，再把本地素材排到时间线上剪辑。可用模板留住工作流结构。

<table>
  <tr>
    <td width="50%"><a href="docs/FEATURES.md#3d-导演台"><img src="docs/screenshots/director-studio.png" alt="导入短片参考帧的 3D 场景、摄影机预览与时间轴"></a><br><strong>3D 导演台</strong> · 用参考帧试构图与机位</td>
    <td width="50%"><a href="docs/FEATURES.md#视频剪辑"><img src="docs/screenshots/video-editing.png" alt="工程预览与三段参考帧素材的装配时间线"></a><br><strong>视频剪辑</strong> · 把参考素材排成预演</td>
  </tr>
</table>

**本地分镜、画布和剪辑不需要 API Key。** 使用云端生成时，再配置支持相应能力的服务商与模型。[查看模型配置界面](docs/FEATURES.md#设置)。

## 项目文件夹和旧版作品

当前开发版从**创作助手**启动。左侧还可进入**画板、工具箱、素材库、模板库、设置**。视频节点提供「全能参考」和「视频编辑」。

在首页或项目栏菜单选择「新建项目」，输入名称并选择父目录。也可以用「打开项目文件夹」选择现有素材目录。项目共用当前窗口、模型设置和运行环境，可从左侧项目栏或最近项目切换。快速新建的本地会话可通过项目菜单「在资源管理器中显示」绑定文件夹。

每个项目在目录内使用 `.hoodmagic` 保存项目标识、会话、画板、文档和各工具记录。原有素材保持原位。完整编辑状态、媒体原件管理和权限仍依赖本机数据库，单独复制文件夹不能用作跨机备份。移动原目录后可以在同一磁盘重新选择它。旧版 `.hoodcreative` 文件从首页「旧版作品」打开，仍沿用独立窗口。

使用旧资料时，先正常退出旧版应用。在主窗口选择「创作助手 → 首页 → 旧版作品 → 迁移旧版作品」，选择含 data.json 和 generation-storage 的原 video-tool 目录。选中工程、独立画板或独立资料，预检通过后选择新文件名并确认复制。主窗口使用新的本地目录，不会沿用旧库的模型设置和凭据。预检通过的资料可导出含只读正文和原件清单的 ZIP。遇到不支持的依赖时保留来源，按提示查看正文节选或提取已核验原件。见[迁移说明](docs/PRODUCT.md#迁移旧版作品)。

## 功能速览

| 功能 | 适合在哪一步用 |
| --- | --- |
| [创作助手](docs/PRODUCT.md#创作助手) | 按项目讨论创意和镜头，附加已有上下文，跟进任务及审核，从支持的成果入口回到编辑器。 |
| [画板](docs/PRODUCT.md#画板) | 把长提示词、参考图、分镜和剪辑工程放在同一画布上，按需连接生成节点。 |
| [分镜本](docs/PRODUCT.md#分镜本) | 每镜一行，核对参考画面、动作、运镜、时长和音效。 |
| [3D 导演台](docs/PRODUCT.md#3d-导演台) | 摆场景、设相机和关键帧，试构图与机位，导出镜头图或预演视频。 |
| [视频剪辑](docs/PRODUCT.md#视频剪辑) | 在时间线上排素材、分割修剪、加音轨和字幕，再导出 MP4。 |
| [动画制作](docs/PRODUCT.md#动画制作) | 用图层与关键帧做片头或动效，导出单帧或视频。 |
| [图片编辑](docs/photo-editor.md) | 在 HoodMagic 画布上绘画、排字、置入素材与调整图层。从工具箱、画板节点或工程助手继续编辑同一份分层作品。 |
| [素材库](docs/PRODUCT.md#素材库) · [模板库](docs/PRODUCT.md#模板库) | 找回常用参考素材，复用提示词与画板结构。 |
| [设置与模型管理](docs/PRODUCT.md#设置与模型管理) | 配置供应商和默认模型，管理助手的审核方式；本地编辑可先不配模型。 |

[读完整产品介绍：各模块怎么用、怎么接到下一步](docs/PRODUCT.md) · [看完整界面图鉴](docs/FEATURES.md)

## Windows 预览版

GitHub 仅保留最新版 Windows 安装包及其校验清单。旧版本的发布说明和源码仍可通过对应标签查看。

在 [GitHub Releases](https://github.com/git-hubaobao/HoodMagic/releases) 下载 `Windows-x64-Online-Setup.exe` 结尾的安装包，并用同页 `SHA256SUMS.txt` 校验。适用于 Windows 10/11 x64，当前源码构建的安装器需要访问 GitHub、npm 和 python.org，自动准备应用私有的 Python 3.14.11，无需预装 Python、Node.js、pnpm 或 FFmpeg。该预览版未签名，Windows 可能提示发布者未知。安装程序不会自动启动应用；安装后从开始菜单打开 **HoodMagic Preview**。

这是开发预览，不建议处理不受信任的媒体或唯一一份重要项目。更新前在 Windows 的「已安装的应用」卸载旧预览版；卸载不删除 `%APPDATA%/HoodMagic/` 中的设置和项目。下载失败可参考[上游缓存说明](DEVELOPMENT.md#构建公开-windows-联网预览安装包)。安装完不需要重复下载运行库；云端生成仍需要自行配置模型和联网。

在「设置 → 扩展 → 扩展工具」查看 Python 与 Blender 版本。需要三维渲染时点击「安装 Blender」，按需下载 Windows x64 稳定版。已有可用版本时可点击「检查并更新」。应用将便携版保存在用户配置目录的 motion-tools 下，保留系统安装，不修改 PATH。

## 本地开发

改代码前先读 [开发约定](AGENTS.md) 和 [开发说明](DEVELOPMENT.md)。按需查阅 [当前开发状态](docs/CURRENT_STATE.md)、[界面规范](DESIGN.md)、[原生工具](docs/native-tools/README.md)与[开发脚本](scripts/README.md)。

使用 Windows、Node.js 24.11.1 或更新的 24.x，以及 pnpm 10.27.0。

```powershell
corepack enable
corepack install --global pnpm@10.27.0
pnpm install --frozen-lockfile
pnpm run dev
```

| 命令 | 用途 |
| --- | --- |
| `pnpm run test:unit` / `test:contract` / `test:integration` | 按改动选择单元、厂商契约或集成测试 |
| `pnpm run test:workspace` | 验证工作区工具 |
| `pnpm run typecheck` / `pnpm run build` | 类型检查或开发构建 |
| `pnpm run package-windows` | 生成供本机开发验证的 Windows 解压版 `apps/video-tool/release/win-unpacked` |
| `pnpm run clean:workspace -- --dry-run` | 预览本地生成物清理范围 |
| `pnpm run clean:workspace` | 清理白名单内生成物，包括测试配置与诊断输出 |

## 目录

| 路径 | 职责 |
| --- | --- |
| `apps/video-tool/src/main` / `preload` / `renderer` | Electron 主进程、受限桥接、React 界面 |
| `packages/` | 生成、存储、厂商适配及测试 |
| `scripts/` | 开发、构建、清理和验证工具 |
| `docs/` · `contracts/` | [厂商文档入口](docs/PROVIDER_REFERENCES.md)、用量规则和合成协议样本 |
| `tmp/` · `output/` | 本地临时文件与测试输出 |

用户设置、凭据、项目和素材等应用数据位于 `%APPDATA%/HoodMagic/`。日常工作区清理保留此目录和已有 Windows 解压版。

## 技术致谢

感谢 OpenCode 的助手设计、PhotoCraft 的分层文档格式，以及 Sculta 的参数化几何与语言库。HoodMagic 自行管理编辑、模型调用、任务和项目数据。导演台直接链接几何库，[建模源码与重建方式](native/solid/README.md)和[第三方声明](THIRD_PARTY_NOTICES.md)随仓库提供。

## 数据与许可证

首次使用生成能力：在设置中选择厂商，填写服务地址和 Key，同步并启用模型。应用会按类型自动选择可用模型，也可以在「模型管理」手动指定。启动和源码构建不需要配置模型或付费调用。不要把 API Key、用户数据或诊断文件提交到仓库。

除单独标明的 [GPL 建模组件](native/solid/README.md)外，项目原创源码采用 [Apache-2.0](LICENSE)。[第三方许可说明](THIRD_PARTY_NOTICES.md)列出随源码包含的第三方材料及本地构建产物的分发边界。Windows 解压版仅供本地验证，不作为源码发布的一部分。安全问题见 [SECURITY.md](SECURITY.md)。
