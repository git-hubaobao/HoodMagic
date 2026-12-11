# 第三方许可说明

根目录的 `LICENSE`（Apache-2.0）适用于 HoodMagic 项目的原创代码，不更改第三方材料各自的许可证。

| 材料 | 许可与说明 |
| --- | --- |
| 厂商品牌图标 | 本项目引用 LobeHub 图标，保留 [MIT 许可与版权声明](apps/video-tool/src/renderer/src/assets/providers/LICENSE.lobe-icons.txt)。品牌归各自权利人所有。 |
| OpenCut Classic | 剪辑时间轴工具栏与快捷键的实现参考了上游提交 `cf5e79e`；随源码保留 [上游 MIT 许可](licenses/OpenCut-Classic.txt)。 |
| OpenCode 运行时 | Windows 本地打包会准备固定版本的单独运行时；见 [MIT 声明](docs/creative-harness-runtime-LICENSE.txt)。运行时归档不随源码提交。 |
| Windows FFmpeg 可执行文件 | 本地打包会带入单独执行的 FFmpeg，构建启用了 GPL 组件。见 [FFmpeg 声明](apps/video-tool/build/FFMPEG-NOTICE.txt)。仅有该声明和上游链接并不能满足分发该二进制的对应源码义务。现有 `win-unpacked` 不应直接随 GitHub Release 发布。 |
| 其他依赖 | 以 `pnpm-lock.yaml` 所锁定版本及各上游包内的许可证为准。许可证、随包资源及对应源码义务需要在发布二进制前单独核对。 |

[厂商官方资料](docs/PROVIDER_REFERENCES.md)以链接形式提供。第三方文档快照、未核对素材和本地验收证据不属于公开源码范围。

## 公开 Windows 联网预览安装器

安装器包含 HoodMagic 应用文件、NSIS 安装程序及相应许可。Electron（含 Chromium）、OpenCode、Windows Sharp/libvips、Canvas、msgpackr 原生模块和独立 FFmpeg 可执行文件不嵌入公开安装器；Setup 直接从 GitHub 上游或 npm 下载指定构建，核对 [固定 URL 与哈希](scripts/windows-preview/runtime-lock.json) 后使用。这不等于授权重新打包分发安装后的目录。

- 安装后在程序目录查看 Electron/Chromium 声明；应用 `resources/` 包含 HoodMagic、OpenCut Classic、LobeHub、OpenCode、FFmpeg 和 [NSIS](scripts/windows-preview/NSIS-COPYING.txt) 的声明。npm 包自身所带的许可继续保留，PDF.js/字体/解码器声明见 `app.asar` 中 `node_modules/pdfjs-dist/`。
- 安装器使用 NSIS 的 zlib 压缩；没有以 HoodMagic 的名义修改 NSIS。
