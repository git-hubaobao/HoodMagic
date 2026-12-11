# 创作助手图片交付：隔离 Electron 冒烟

从 HoodMagic 仓库根目录运行（Windows；使用仓库安装好的依赖）：

```powershell
pnpm.cmd --dir apps/video-tool exec electron-vite build --config electron.vite.config.ts
node --check scripts/support/creative-result-delivery/smoke.cjs
node --check scripts/support/creative-result-delivery/scenario.mjs
node scripts/support/creative-result-delivery/smoke.cjs
```

这是实际 Electron 开发构建（`app.isPackaged === false`），不是浏览器组件测试，也不会启动或更新解压版。请先构建当前源码；脱敏回执记录被加载的开发构建指纹。OpenCode 必须是仓库钉住版本并匹配可执行文件哈希。脚本会从已有的经哈希核对的 OpenCode ZIP 离线提取到本轮临时目录；也可事先设置 `HOODMAGIC_OPENCODE_EXE` 指向已验证的本地可执行文件。没有匹配的本地输入时不下载、不启动应用。

- **隔离：** 每次使用全新的 `tmp/creative-result-delivery-*/profile` 和独立的 home / appdata / temp；不继承调用者的厂商令牌和代理环境。在实际 App 内通过公开 Preload API 配置合成模型，使用原生鼠标输入发送请求。脚本不读取、修改或清理真实 `%APPDATA%/HoodMagic`，不使用系统剪贴板。受控模型是仅监听 `127.0.0.1` 的脚本化协议响应；图片通过现有的拒绝默认媒体传输从本地 PNG 夹具返回。Chromium 的启动拒绝代理不转发请求，Main Node HTTP 仅允许字面回环地址。脱敏回执可记录被拦截的 Chromium 后台请求次数，不记录请求正文、标头或密钥。
- **成功：** 真实组件输入「用 Chat 生成一张黑色柴犬头像」。在已有使用额度内，一次媒体提交；只有受理时不显示原图，随后 Main 沿原操作收集、校验并保留一张可读原件。检查当前回复中的已解码缩略图和原件数量，并确认整个隔离会话只有一张图片交付卡，且属于原始用户轮次；用「在 Chat 中打开」验证同一个活跃 Chat、同一个生成任务，再通过原生预览打开同一 artifact。
- **提交前失败：** 另建项目，以同一模型和用户输入故意提交不支持的尺寸。必须获得 Main `chat_media_preflight_rejected`、`$.request.size`、`effect: none`；活动中必须显示 Main 的具体尺寸原因，而非由模拟模型替产品补写。无图片供应商调用、无生成任务 ID、无原件、无回复预览，也不自动排队补跑。
- **证据：** 脚本打印 `output/creative-result-delivery-*/safe-receipt.json` 路径。同目录存了真实应用截图、从隔离存储复制的原件 `original.png` 和最小化的 `fixture-transport.ndjson`。生成物按运行隔离并保留，不自动清理。失败仍保存已有证据并退出非零。

如需在 C 前训练夹具，可给脚本加 `--baseline`：允许旧版 Chat 按钮及由脚本化模型逐字转述 Main 拒绝原因，不算 C 验收。正式结果不要加此参数。此 sidecar 不替代验收矩阵的定向测试；真实自主文本模型、真实媒体供应商和 Windows 解压版均未运行。
