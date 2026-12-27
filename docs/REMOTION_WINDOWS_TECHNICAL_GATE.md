# Remotion 可信片头与 Windows 隔离验证

## 桌面应用中的可信片头

产品使用固定的 Remotion Player 4.0.544 片头组件。动画工程保留文字、形状、关键帧和受管音轨。预览和导出通过内置组件逐帧取图，Main 对照冻结版本核验音频原件并用 FFmpeg 混音、编码和核验。工程不能替换组件代码。音频原件、路径、媒体访问权限和应用桥接不传入组件。

独立的 Electron 离屏窗口启用 Chromium 沙盒、禁用 Node 与预加载桥接，使用无缓存的单独分区。权限请求、下载、外部导航和新窗口受到限制。任务取消和异常关闭会释放画面生成器与编码器。只清理本次作业产生的临时文件。若已进入发布阶段且回执不明，保留受核验的输出供核对。

### 桌面验证

先从仓库根目录执行 `pnpm --filter video-tool exec electron-vite build`。以下命令使用合成素材和隔离配置。

| 命令 | 覆盖范围 |
| --- | --- |
| `node scripts/verify-project-remotion.cjs` | 画面变化、回环服务与文件拒绝访问、弹窗与存储、取消、迁入、采用和撤销 |
| `node scripts/verify-project-remotion-audio.cjs` | WAV 音轨、预览、AAC 导出、重复请求、取消、异常关闭与重开 |
| `node scripts/verify-project-remotion-audio.cjs --windows-isolation` | 需 Python 3。额外检查离屏进程令牌、Job 成员身份及退出情况 |

2026 年 12 月 15 日的桌面实测分别通过 9、7、8 项。进程检查覆盖预览、渲染、取消、意外关闭与恢复预览。5 个进程均启用 Chromium 沙盒，具有受限令牌并加入 Job，退出已核验。它们的 `TokenIsAppContainer` 均为 false。

应用层拒网和 Job 成员身份无法证明所有子进程的文件、网络、资源和终止限制。Windows Sandbox、任意导入代码、完整 Remotion Studio 以及 FFmpeg 后代进程的系统级隔离仍未验收。

## 历史独立原型

下文保存早期 4.0.534 的单独原型记录，应用集成情况以上述桌面验证为准。

### 原型复现

从仓库根目录运行。Node.js 24.x、Windows x64。测试包有独立 `package-lock.json`，不改变应用的 pnpm 依赖。

```powershell
# 准备步骤（可联网）。npm ci 会重建测试包的 node_modules；之后重新准备浏览器。
npm --prefix scripts/remotion-fixture ci --no-audit --no-fund
npm --prefix scripts/remotion-fixture run prepare:browser

# 验证步骤不安装依赖或下载浏览器。用断网来宾运行可补全离线证据。
npm --prefix scripts/remotion-fixture run typecheck
npm --prefix scripts/remotion-fixture test
npm --prefix scripts/remotion-fixture run verify
pwsh -NoProfile -File scripts/remotion-fixture/inspect-isolation.ps1
```

原型固定使用 4.0.534 的 Player、Renderer 和 Windows compositor。浏览器由准备命令单独安装。验证程序只接受哈希匹配的内置 TSX、HTML 与 SVG，检查预览与输出帧、取消和媒体解码。2026 年 12 月 5 日的独立原型结果仅覆盖可信夹具。应用集成请使用上方桌面命令。

## 依赖与许可参考

- Remotion 官方：[`Player`](https://www.remotion.dev/docs/player/player)、[`bundle()`](https://www.remotion.dev/docs/bundle)、[`ensureBrowser()`](https://www.remotion.dev/docs/renderer/ensure-browser)、[`renderMedia()`](https://www.remotion.dev/docs/renderer/render-media)、[`makeCancelSignal()`](https://www.remotion.dev/docs/renderer/make-cancel-signal)。
- 以已安装的 `remotion@4.0.534/LICENSE.md` 为准：允许符合条件的个人本地使用，不是 MIT 或 Apache-2.0，不据此宣告可再分发 Remotion 衍生品。后续开源或分发，另核对各 Remotion 包、第三方 Chromium 与原生 compositor/FFmpeg 二进制随附许可；本次不分发二进制。
- Microsoft： [Windows Sandbox 支持范围](https://learn.microsoft.com/en-us/windows/security/application-security/application-isolation/windows-sandbox/)、[Windows Sandbox 配置](https://learn.microsoft.com/en-us/windows/security/application-security/application-isolation/windows-sandbox/windows-sandbox-configure-using-wsb-file)、[AppContainer isolation](https://learn.microsoft.com/en-us/windows/win32/secauthz/appcontainer-isolation)、[Job Objects](https://learn.microsoft.com/en-us/windows/win32/procthread/job-objects)。
