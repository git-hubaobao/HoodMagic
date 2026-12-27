# 第三方许可说明

根目录的 `LICENSE`（Apache-2.0）适用于 HoodMagic 项目的原创代码，不更改第三方材料各自的许可证。

| 材料 | 许可与说明 |
| --- | --- |
| 厂商品牌图标 | 本项目引用 LobeHub 图标，保留 [MIT 许可与版权声明](apps/video-tool/src/renderer/src/assets/providers/LICENSE.lobe-icons.txt)。品牌归各自权利人所有。 |
| OpenCut Classic | 剪辑时间轴工具栏与快捷键的实现参考了上游提交 `cf5e79e`；随源码保留 [上游 MIT 许可](licenses/OpenCut-Classic.txt)。 |
| OpenCode | 保留历史会话和工具协议兼容性。参见 [MIT 声明](docs/creative-harness-runtime-LICENSE.txt)。 |
| Windows FFmpeg 可执行文件 | 本地打包会带入单独执行的 FFmpeg，构建启用了 GPL 组件。见 [FFmpeg 声明](apps/video-tool/build/FFMPEG-NOTICE.txt)。仅有该声明和上游链接并不能满足分发该二进制的对应源码义务。现有 `win-unpacked` 不应直接随 GitHub Release 发布。 |
| 其他依赖 | 以 `pnpm-lock.yaml` 所锁定版本及各上游包内的许可证为准。许可证、随包资源及对应源码义务需要在发布二进制前单独核对。 |

[厂商官方资料](docs/PROVIDER_REFERENCES.md)以链接形式提供。第三方文档快照、未核对素材和本地验收证据不属于公开源码范围。

## 公开 Windows 联网预览安装器

安装器包含 HoodMagic 应用文件、NSIS 安装程序及相应许可。Electron（含 Chromium）、Windows Sharp/libvips、Canvas 原生模块和独立 FFmpeg 可执行文件不嵌入公开安装器；Setup 直接从 GitHub 上游或 npm 下载指定构建，核对 [固定 URL 与哈希](scripts/windows-preview/runtime-lock.json) 后使用。这不等于授权重新打包分发安装后的目录。

- 安装后在程序目录查看 Electron/Chromium 声明；应用 `resources/` 包含 HoodMagic、OpenCut Classic、LobeHub、OpenCode、PhotoCraft、FFmpeg 和 [NSIS](scripts/windows-preview/NSIS-COPYING.txt) 的声明。npm 包自身所带的许可继续保留，PDF.js/字体/解码器声明见 `app.asar` 中 `node_modules/pdfjs-dist/`。
- 安装器使用 NSIS 的 zlib 压缩；没有以 HoodMagic 的名义修改 NSIS。
- 联网预览版从 npm 获取与应用版本匹配的 esbuild Windows 编译器，校验归档摘要与可执行文件版本。安装目录的 `resources/` 还保留 esbuild、Remotion 及 Agentic 3D Director 的许可。Remotion 使用独立许可，见所安装版本的 `remotion-LICENSE.md`。

## Sculta

[上游源码 f14c6cf](https://github.com/wrong-nebula/sculta/tree/f14c6cf1baee713ab3607d961cf0f3dcd3de07ca) 的 sculta-core 和 sculta-lang 以 GPL-3.0-or-later 许可链接到 [HoodMagic 建模组件](native/solid/README.md)。组件包含本项目编写的 Rust 桥接层，负责内存输入、网格、顶点色、诊断及导出。构建不使用上游 CLI 或预制 WASM。详见 [GPL 全文](licenses/solid-GPL-3.0.txt)。公开分发前须核查组合程序的许可及完整对应源码，项目根目录的 Apache 许可不覆盖该 GPL 组件。

## PhotoCraft

[storytold/photocraft v0.24.6](https://github.com/storytold/photocraft/releases/tag/v0.24.6) 采用 MIT 或 Apache-2.0 许可。HoodMagic 的画布、工具面板、工程与助手交接由本项目实现。应用内置图层引擎按上游文件结构读写 .pcraft，见 [许可与来源](licenses/PhotoCraft.txt)。PSD 使用 ag-psd。

## Agentic 3D Director

[Flier123/agentic-3d-director](https://github.com/Flier123/agentic-3d-director/tree/a939ec5fd84ae32fcbb3b6b6cb5865216f6d7195) · Copyright (c) 2026 YZ · [MIT 许可](apps/video-tool/src/shared/workbench/directorStage/LICENSE)。默认编辑器包含上游视口、面板、时间线、姿势及程序化人偶源码。未随附外部 GLB、贴图或道具库。见[来源与改动说明](apps/video-tool/src/shared/workbench/directorStage/SOURCE.md)。
