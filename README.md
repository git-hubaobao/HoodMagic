<p align="center">
  <img src="apps/video-tool/build/icon.png" width="86" height="86" alt="HoodMagic 图标">
</p>
<h1 align="center">HoodMagic</h1>
<p align="center"><strong>从创意草稿到短片时间线</strong></p>
<p align="center">面向个人创作者的开源 Windows 桌面工作台：写创意、做分镜、在 3D 场景中预演机位，再把素材剪到一起。</p>
<p align="center">
  <a href="https://github.com/git-hubaobao/HoodMagic/releases"><strong>下载 Windows 预览版</strong></a> ·
  <a href="docs/FEATURES.md">查看完整界面图鉴</a> ·
  <a href="DEVELOPMENT.md">开发指南</a> ·
  <a href="LICENSE">Apache-2.0</a>
</p>

[![「蓝港日出」短片的 Canvas 画布：镜头大纲、两张参考图和关联分镜本](docs/screenshots/canvas-workflow.png)](docs/FEATURES.md#工作台)

*实际 Windows 预览版截图。示例「蓝港日出」展示了一个由三段本地素材组成的 18 秒短片，配图不是模型输出。*

## 可以用它做什么

1. **整理创意。** 用[创作助手](docs/FEATURES.md#创作助手)管理项目和会话，或在工作台用独立 Chat 写提示词、用 Canvas 摆放大纲和参考图。
2. **设计每个镜头。** 在[分镜本](docs/FEATURES.md#分镜本)记录画面和运镜；在 [3D 导演台](docs/FEATURES.md#3d-导演台)摆放对象、调整相机并预演运镜。
3. **剪出短片。** 用[视频剪辑](docs/FEATURES.md#视频剪辑)排列、修剪素材、添加字幕并导出 MP4；用[动画制作](docs/FEATURES.md#动画制作)做片头或动效。素材和工作流也可留在库中复用。

<table>
  <tr>
    <td width="50%"><a href="docs/FEATURES.md#3d-导演台"><img src="docs/screenshots/director-studio.png" alt="3D 导演台的场景、摄影机预览与关键帧时间轴"></a><br><strong>3D 导演台</strong> · 摆场景，试机位</td>
    <td width="50%"><a href="docs/FEATURES.md#视频剪辑"><img src="docs/screenshots/video-editing.png" alt="视频剪辑的素材栏、工程预览和三段素材时间线"></a><br><strong>视频剪辑</strong> · 从素材排到时间线</td>
  </tr>
</table>

**本地整理和剪辑无需 API Key。** 使用云端文字、图片、视频或音频生成时，再配置支持相应能力的服务商与模型。[查看模型配置界面](docs/FEATURES.md#设置)。

## Windows 预览版

在 [GitHub Releases](https://github.com/git-hubaobao/HoodMagic/releases) 下载 `Windows-x64-Online-Setup.exe` 结尾的安装包，并用同页 `SHA256SUMS.txt` 校验。适用于 Windows 10/11 x64，安装时需要访问 GitHub 和 npm（约 260 MB 运行库下载），不需要预装 Node.js、pnpm 或 FFmpeg。该预览版未签名，Windows 可能提示发布者未知。安装程序不会自动启动应用；安装后从开始菜单打开 **HoodMagic Preview**。

这是开发预览，不建议处理不受信任的媒体或唯一一份重要项目。更新前在 Windows 的「已安装的应用」卸载旧预览版；卸载不删除 `%APPDATA%/HoodMagic/` 中的设置和项目。下载失败可参考[上游缓存说明](DEVELOPMENT.md#构建公开-windows-联网预览安装包)。安装完不需要重复下载运行库；云端生成仍需要自行配置模型和联网。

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

## 数据与许可证

首次使用生成能力：在设置中选择厂商，填写服务地址和 Key，同步并启用模型，再为需要的类型选择默认模型。启动和源码构建不需要配置模型或付费调用。不要把 API Key、用户数据或诊断文件提交到仓库。

项目原创源码采用 [Apache-2.0](LICENSE)。[第三方许可说明](THIRD_PARTY_NOTICES.md)列出随源码包含的第三方材料及本地构建产物的分发边界。Windows 解压版仅供本地验证，不作为源码发布的一部分。安全问题见 [SECURITY.md](SECURITY.md)。
