# OpenCut Classic 与原生剪辑工程的受限交换

[上游主仓说明](https://github.com/OpenCut-app/OpenCut/blob/e668010778568641babef2cc40be4703ae6916d6/README.md)区分重写中的 Rust 版与 Classic。本实验只针对 [Classic `cf5e79e919144200294fb9fed22a222592a0aeea`](https://github.com/OpenCut-app/opencut-classic/tree/cf5e79e919144200294fb9fed22a222592a0aeea)（MIT），不是主仓新版。对应源码路径：

- `apps/web/src/{project/types,timeline/types,services/storage/types,services/storage/migrations/index}.ts`：单场景投影、存储版本 31。`rust/crates/time/src/media_time.rs` 和 `apps/web/src/wasm/media-time.ts`：120000 tick/s。素材时长是秒，不是 tick。
- `apps/web/src/commands/timeline/{track/toggle-track-mute,element/split-elements}.ts`：直接运行命令。`probe/core.js` 只提供 `EditorCore.getInstance()` 入口，宿主只读活动场景、接收轨道更新并调用上游计算总长；不启动 Next、完整 UI、自动保存和命令管理器。
- `apps/web/src/services/storage/service.ts`、`media/audio.ts`、`services/renderer/{scene-builder,scene-exporter}.ts`（后两项同在 `apps/web/src/`）：使用实际 IndexedDB、OPFS、混音、WASM 合成和 WebCodecs 导出。esbuild 只适配 wasm-bindgen 的同步模块导入；WASM 来自上游 `bun.lock` 的 `opencut-wasm@0.2.10`，未自行重编 Rust。

## 在工作区使用

进入视频剪辑编辑器，在「导出 MP4 → OpenCut Classic 交换」中选择「导出副本」。Main 从当前修订读取已使用的受管原件，计算 SHA-256，写入一个新文件。已有文件和应用数据目录不能作为目标。导出需要有画面，时间线使用无声 MP4、独立 WAV、普通字幕。字幕文案和时间保留，排版可能变化。

回传时打开同一修订，选择「检查回传文件」。原件、场景、媒体清单、项目身份和版本均要一致。界面展示目标轨道的静音变化，或原件名称、裁切前后的出点。点击「确认采用」才走编辑器已有的版本检查、持久回执和撤销流程。关闭或放弃检查不修改工程。已保存新的修订后需要重新导出副本。

## 文件与执行边界

- `.hoodclassic` 是 HoodMagic 的 ZIP 交换包。内含 `manifest.json`、Classic 31 的单场景 `scene.json`、`media/<sha256>.mp4` 或 `media/<sha256>.wav`。包内没有程序、原机路径、未使用的原件或剪辑撤销记录。打开文件只解析数据和核对哈希，不执行文件中的脚本。
- Classic 本身使用浏览器 IndexedDB 和 OPFS。其网页无直接读写上述包的入口。当前受控验证由 `scripts/verify-project-opencut.cjs` 展开合成交换包，交给固定版本上游命令和存储，冷开后重装交换包。HoodMagic 已提供文件交换、检查和确认，尚未内嵌完整 Classic 应用，也没有接入重写中的 Rust 引擎。
- `prepareClassicExchange` 将原生 v2 投影为临时场景。回传只接受无变化、主视频轨或单条音频轨静音切换、主视频或独立 WAV 一次保留左侧的裁切。只匹配上游裁切命令追加的 ` (left)` 标签，不重命名原件。转场、变速、额外效果、多操作、画面变换、自定义字幕样式、内嵌音频、增益或淡化、非整毫秒回写和导出可能截掉的尾帧都会拒绝。
- 实测为 25 fps、320 × 180、H.264 无声 MP4 和 PCM WAV 的合成样本。压缩后的 WebM 仅用于核验输出，原始工程继续使用原生媒体。验证脚本不向外部服务发送工程。

## 复跑（Windows，仓库根 PowerShell）

普通单测不需要上游、网络或 Electron 窗口。集成测需要现有工作区依赖、Python 3.10+、Git、支持 OPFS/WebCodecs 和 WASM 合成的 Electron；只在显式设置开关时执行。以下公开输入已在本机 `tmp/f-opencut/` 准备好，离线复跑直接跳到第二段。新机器只在空的专属目录执行第一段，不在仓库安装任何包。

```powershell
New-Item -ItemType Directory -Force tmp/f-opencut | Out-Null
Push-Location tmp/f-opencut
git -c core.autocrlf=false clone --no-checkout https://github.com/OpenCut-app/opencut-classic.git source
git -C source -c core.autocrlf=false checkout --detach cf5e79e919144200294fb9fed22a222592a0aeea
$packages = @{ 'opencut-wasm'='0.2.10'; 'mediabunny'='1.41.0'; 'soundtouchjs'='0.3.0'; 'culori'='4.0.2'; 'eventemitter3'='5.0.4'; '@hugeicons/core-free-icons'='3.3.0' }
foreach ($name in $packages.Keys) {
  $leaf = $name.Split('/')[-1]
  curl.exe -fsSL "https://registry.npmjs.org/$name/-/$leaf-$($packages[$name]).tgz" -o "dist-$leaf.tgz"
}
Pop-Location
```

```powershell
Push-Location apps/video-tool
$env:HOODMAGIC_OPENCUT_PROBE='1'
pnpm exec vitest run --no-cache src/main/editProjects/opencut
Remove-Item Env:HOODMAGIC_OPENCUT_PROBE
pnpm exec tsc --noEmit --incremental --tsBuildInfoFile ../../tmp/f-opencut/typecheck.tsbuildinfo -p tsconfig.json --pretty false
Pop-Location
pnpm --filter video-tool exec electron-vite build
node scripts/verify-project-opencut.cjs
```

构建校验固定提交、源码状态和六个 tarball 的 SHA-512，不运行依赖安装脚本。两个独立 Electron 进程复用同一新建 `tmp/f-opencut/run-*/profile`，禁 Node、导航、外部请求及权限。第二次只传项目 ID。FFmpeg 仅生成输入、独立解码输出，不代替上游导出。`output/f-opencut/evidence.json` 保存两轮快照、哈希、拒网负控、解码统计和原生回板/撤销/重做状态；`classic.webm` 是 Classic 导出的实际视频。测试不读取程序的用户数据目录。

## 2026-12-15 验证记录

- `output/f-opencut/desktop-1.log` 的四个文件 35 项通过，包含上游视频、WAV、静音三种真实往返，以及原生回板、撤销与重做。
- `output/f-opencut/desktop-2.log` 的八个文件 51 项通过。覆盖交换包取消、权限撤回、过期修订、已有文件、未使用资产隔离、篡改清单、场景、二进制和多余文件等，复用的测试不重复计数。
- `output/project-canvas/classic-app-OpG55X/result.json` 和同目录的 `review.png`、`classic.webm` 对应独立 Electron 两个配置。脚本通过正式接口准备合成多轨时间线，替代系统文件选择框，真实点击工具箱、编辑器和交换按钮。上游命令截去视频尾部 400 ms，重新打开后输出 30 帧 WebM，FFmpeg 独立解码。检查时工程仍为修订 7，确认后为修订 8。新配置只接收保存出的工程文件，核对原件可用、字幕和时间线、画板引用及撤销状态。
