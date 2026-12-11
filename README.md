# HoodMagic

HoodMagic 是一款仍在开发中的 Windows 桌面创作工具，集成创作助手、Chat、Canvas、分镜本、视频剪辑、导演台、动画、素材和模板。生成文字、图片、视频和音频时，需要自行配置对应的服务商与模型。

开发先读 [开发约定](AGENTS.md) 和 [开发说明](DEVELOPMENT.md)。按任务查阅 [当前开发状态](docs/CURRENT_STATE.md)、[界面规范](DESIGN.md)、[原生工具](docs/native-tools/README.md) 或 [开发脚本](scripts/README.md)。上手可参考 [视频剪辑操作指南](docs/usage/video-editing.md)。

## 功能与界面

![「蓝港日出」短片的 Canvas 工作流：镜头大纲、参考图和关联分镜本](docs/screenshots/canvas-workflow.png)

| 如果你想… | 从这里开始 |
| --- | --- |
| 整理创意、提示词与素材 | 创作助手、Chat 或 Canvas 画布 |
| 拆解镜头、设计机位或制作动画 | 分镜本、导演台或动画制作 |
| 把素材剪成短片 | 视频剪辑：时间线、字幕、预览与 MP4 导出 |
| 复用工作流，或接入自己的模型 | 素材库、模板库和模型管理 |

[查看完整功能说明与分镜、剪辑、模型设置截图](docs/FEATURES.md)。本地编辑可直接使用自有素材；云端生成需要自行配置服务商与相应模型。

## Windows 预览版

在 [GitHub Releases](https://github.com/git-hubaobao/HoodMagic/releases) 下载 `Windows-x64-Online-Setup.exe` 结尾的安装包，并用同页 `SHA256SUMS.txt` 校验。适用于 Windows 10/11 x64，安装时需要访问 GitHub 和 npm（约 260 MB 运行库下载），不需要预装 Node.js、pnpm 或 FFmpeg。该预览版未签名，Windows 可能提示发布者未知。安装程序不会自动启动应用；安装后从开始菜单打开 **HoodMagic Preview**。

这是开发预览，不建议处理不受信任的媒体或唯一一份重要项目。更新前在 Windows 的「已安装的应用」卸载旧预览版；卸载不删除 `%APPDATA%/HoodMagic/` 中的设置和项目。下载失败可参考[上游缓存说明](DEVELOPMENT.md#构建公开-windows-联网预览安装包)。安装完不需要重复下载运行库；云端生成仍需要自行配置模型和联网。

## 本地开发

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

## 数据与许可证

首次使用生成能力：在设置中选择厂商，填写服务地址和 Key，同步并启用模型，再为需要的类型选择默认模型。启动和源码构建不需要配置模型或付费调用。不要把 API Key、用户数据或诊断文件提交到仓库。

项目原创源码采用 [Apache-2.0](LICENSE)。[第三方许可说明](THIRD_PARTY_NOTICES.md)列出随源码包含的第三方材料及本地构建产物的分发边界。Windows 解压版仅供本地验证，不作为源码发布的一部分。安全问题见 [SECURITY.md](SECURITY.md)。
