# 工作包 E：Remotion Windows 技术门禁

**结论：固定可信夹具通过本机 Player/渲染验证；Windows OS 级隔离及断网重跑未验收。保持旧动画入口和默认引擎，不接入 Agent 源码。** 本原型不修改 HoodMagic 应用、不接 Main/Preload、不访问业务存储或凭据，也不采用输出到素材库或剪辑工程。

## 复现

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

- 锁定 `remotion`、`@remotion/player`、`@remotion/bundler`、`@remotion/renderer` 与 Windows x64 MSVC compositor `4.0.534`；原生包自带 `remotion.exe`、FFmpeg 与 FFprobe。`prepare:browser` 是唯一显式下载入口，用 Remotion `ensureBrowser()` 准备其固定的 Chrome for Testing Headless Shell `157.0.8080.0`，位于测试包 `node_modules/.remotion/`。本次单流下载过慢，改用官方 CDN 同一个归档做 Range 下载，校对 CDN MD5 后解压到同一路径，再执行 `prepare:browser` 和运行时预检。归档 SHA-256 为 `ad0fe78fbe0783035fd71f81cd876a2e81962a40ac7de6b4f7afcbeb00901c11`，运行时额外校验浏览器版本标记及 `chrome-headless-shell.exe` SHA-256。
- `verify` 只接受仓库内哈希匹配的固定 TSX、HTML 和 SVG，无作品路径、用户输入、动态依赖或插件入口。子进程只继承必要 Windows 环境项，使用仓库 `tmp/remotion-fixture/离线 验证-*` 下的临时用户目录。Player 的上下文是新建的，只有 loopback fixture 服务，无 Electron/业务 preload；Playwright 限制页面请求到该服务，禁用 service worker。Renderer 使用独立的 loopback 服务，文件由固定资源及本轮 bundle 提供，应用 CSP；Node 有 loopback guard。浏览器缺失在运行前报错，渲染器不会静默下载替代浏览器。**这些是可信夹具的运行约束，不是对任意 JS 或原生进程的安全边界。**
- 同一 TSX composition、props、尺寸和时间轴供真实 Player 与 Remotion Renderer 使用。验证程序聚焦 Player 的 `Play video` 控件、按 Enter 并观察播放帧推进；去掉控件遮挡后截取第 `0 / 24 / 47` 帧。分别用 `renderStill()` 渲染并比较三个 PNG 的完整解码像素；用 `makeCancelSignal()` 在另一轮导出启动后取消，确认明确拒绝且不发布取消产物；最后导出 MP4 并用 FFprobe 核对容器/流、FFmpeg 实际解码相同帧检查构图及本地素材颜色。导出先写入临时文件，验证后才进入 `output/remotion-fixture/离线 验证-*`；失败保留临时证据。`taskkill /T` 的超时/中断清理是原型后备措施，不是 Job Object，也未验收异常终止时的进程树约束。

## 实测（2026-12-05）

| 项目 | 结果 |
| --- | --- |
| 夹具单元测试 | 5/5；涵盖变更夹具拒绝、缺浏览器、缺 compositor、路径范围、loopback 路由和禁止写入 |
| TSX 类型检查 | `npm --prefix scripts/remotion-fixture run typecheck` 通过 |
| Windows 浏览器实机 | Windows 11 家庭中文版 `10.0.26200`、Node `24.15.0`；真实 Headless Shell 的 Player 键盘焦点、播放、三个定帧均通过。未运行 HoodMagic 桌面窗口，也无会话层变更 |
| 本地媒体 | 实际 320×180，24 fps，共 48 帧、2 秒；H.264 / yuv420p / BT.709，无音轨，5164 字节；MP4 SHA-256 `6ef36df014a5f2d43c78fb84b613c442963dd98d3a529765dd47fe18561f00b3`。详见 `output/remotion-fixture/离线 验证-8JtOiK/evidence.json` 和同目录的 MP4、6 张 PNG |
| 离线 | 锁文件在 `tmp/` 中用 `npm ci --offline --no-audit --no-fund` 从已填充的 npm 缓存重装成功（186 包）；预备浏览器后验证流程不下载运行时，Player/Renderer 的资源请求记录为本地服务访问。本机网络仍连接。没有断开全机网络或在 OS 网络禁用的来宾重跑；**严格离线门禁未通过验收** |
| 旧动画回归 | `pnpm --filter video-tool exec vitest run src/main/animation/AnimationCompiler.test.ts src/main/animation/AnimationLifecycle.integration.test.ts src/main/animation/AnimationPublicationReopen.integration.test.ts src/main/animation/registerAnimationIpc.test.ts src/main/creative/tools/NativeAnimationToolRegistry.test.ts`，5 文件、33 测试通过。未修改旧实现 |
| 模型与剪辑 | 模拟模型、真实供应商和付费 API 均未运行；未执行 Agent 源码、未加新默认、未进行素材入库或剪辑采用测试 |

## OS 隔离判断与未验收项

`inspect-isolation.ps1` 是只读探针。主机 `EditionID=CoreCountrySpecific`、非提升权限，未报告 `Containers-DisposableClientVM` 且不存在 `WindowsSandbox.exe`；检测到 hypervisor 不等于有可用的 Windows Sandbox。没有在业务会话尝试执行非可信程序。安装的 `@remotion/renderer@4.0.534` 的 `dist/open-browser.js` 在 Renderer 使用的浏览器进程命令里显式加 `--no-sandbox`，因此不能把 Player 的 Chromium 沙箱或 Electron 设置当作构建、渲染、编码的共同 OS 隔离。

| OS 路线 | 可执行约束 | 尚缺 |
| --- | --- | --- |
| 无网络的独立 VM / 支持的系统上的 Windows Sandbox | 从外部关闭网络；仅暴露只读输入及独立输出，禁剪贴板；在来宾内限定作业和资源。可在同一来宾中运行编译、Player、Renderer、FFmpeg 并使用来宾内 loopback | 此主机的 Windows Sandbox 路线不可用。未运行无网络 VM，未验证目录映射、挂载配置或输出回传 |
| 本机 AppContainer + Job Object | 无网络能力/无 loopback 例外的专用 AppContainer 约束凭据、文件与网络；Job Object 限定子进程、内存、时限及退出清理。二者各管一部分，不互相替代 | 未实现 launcher，也未证实 Node、Chromium、浏览器 CDP、compositor 和编码在同一限制下工作。当前 Remotion 依赖回环 HTTP/CDP，不能用全局 loopback 例外迁就它；需要隔离范围内通道或受限 broker |

解除门禁前，须在目标 Windows 环境用**无害**测试确认：正常链可在已准备、OS 禁网的全新来宾/进程边界运行；不能读写业务数据或越界目录（含 junction/重解析点），不能访问主机 loopback 业务 IPC、局域网或外网；后代进程也受限，超时、内存和子进程预算可执行，取消和异常结束无残留，也不能发布未完成产物。随后再接独立工程修订、Agent 编译诊断、素材采用及剪辑重开；不能用本次成功的 MP4 代替这些证据。

## 依赖与许可参考

- Remotion 官方：[`Player`](https://www.remotion.dev/docs/player/player)、[`bundle()`](https://www.remotion.dev/docs/bundle)、[`ensureBrowser()`](https://www.remotion.dev/docs/renderer/ensure-browser)、[`renderMedia()`](https://www.remotion.dev/docs/renderer/render-media)、[`makeCancelSignal()`](https://www.remotion.dev/docs/renderer/make-cancel-signal)。
- 以已安装的 `remotion@4.0.534/LICENSE.md` 为准：允许符合条件的个人本地使用，不是 MIT 或 Apache-2.0，不据此宣告可再分发 Remotion 衍生品。后续开源或分发，另核对各 Remotion 包、第三方 Chromium 与原生 compositor/FFmpeg 二进制随附许可；本次不分发二进制。
- Microsoft： [Windows Sandbox 支持范围](https://learn.microsoft.com/en-us/windows/security/application-security/application-isolation/windows-sandbox/)、[Windows Sandbox 配置](https://learn.microsoft.com/en-us/windows/security/application-security/application-isolation/windows-sandbox/windows-sandbox-configure-using-wsb-file)、[AppContainer isolation](https://learn.microsoft.com/en-us/windows/win32/secauthz/appcontainer-isolation)、[Job Objects](https://learn.microsoft.com/en-us/windows/win32/procthread/job-objects)。
