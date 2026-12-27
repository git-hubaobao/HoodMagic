# 开发脚本

从仓库根目录执行。根据改动范围挑选检查。命令定义和验证约定见 [package.json](../package.json) 与 [开发说明](../DEVELOPMENT.md)。

## 日常开发与验证

| 命令 | 用途 |
| --- | --- |
| `pnpm run dev` | 启动 Electron 开发应用 |
| `pnpm run build` | 构建 Electron 应用 |
| `pnpm run typecheck` | 执行工作区类型检查 |
| `pnpm run test:unit` | 运行 core 包和 Renderer 单元测试 |
| `pnpm run test:contract` | 运行厂商适配器契约测试 |
| `pnpm run test:integration` | 运行存储、Main 和 Preload 集成测试 |
| `pnpm run test:workspace` | 测试项目边界、生成物清理、凭据扫描、验收输入和运行时打包工具 |
| `pnpm run check:project-boundary` | 检查项目文件与生成物路径边界 |
| `pnpm run secret:scan` | 扫描仓库中的潜在凭据 |
| `pnpm run check` | 按需运行根级类型检查、测试、凭据扫描与构建 |

可按目标文件缩小测试范围，例如 `pnpm --filter video-tool exec vitest run <应用内相对路径>`。需要记录一次验证的命令、日志和源码身份时，可用 `node scripts/verify-implementation.cjs <唯一标签> <模式> [参数...]`，模式以 [脚本定义](verify-implementation.cjs) 为准。

## Windows 打包与按需冒烟

| 命令 | 前提与覆盖 |
| --- | --- |
| `pnpm run package-windows` | 构建 `apps/video-tool/release/win-unpacked` 解压版 |
| `node scripts/verify-chat-canvas-package.cjs` | 已有待测 Windows 包。检查实际 EXE 的 Chat／Canvas 启动与重启，使用隔离 profile |
| `node scripts/verify-creative-tool-panel.cjs` | 先执行 `pnpm run build`。用隔离 profile 验证 Windows 开发构建的任务面板、原生按键归焦、草稿恢复，以及独立剪辑的创建和冷重开。 |
| `node scripts/verify-media-in-app-editing.cjs` | 检查实际 Electron 媒体编辑。开发模式先运行 `pnpm run build`，也可用 `--packaged` 检查已有程序包。参数见 `--help` |

创作助手、图片编辑和导演台建模随应用编译。验证时直接使用当前构建和隔离的工程目录。

- 实际 App 验证使用隔离 profile 和当次生成的夹具。涉及窗口焦点的检查逐个运行，结束后关闭本次启动的进程。
- 按实际执行范围记录源码、构建或 EXE／`app.asar` 的身份。`--packaged` 使用已有包，源码变化后要验证新行为时先重新打包。
- 分别记录静态检查、夹具或模拟供应商、实际 App 和真实供应商结果。Windows IME 验证注明使用合成 `composition` 事件、实际系统输入还是实物键盘。未执行的验证记为 `Unrun`。

部分手工验收工具需要 Playwright，但源码安装、构建和例行检查不要求额外安装它。若工具没有自己的 `--playwright-module` 参数，可按脚本支持的方式将 `HOODMAGIC_PLAYWRIGHT_MODULE` 指向独立安装中的 Playwright 模块目录。

## 数据与清理

复用工具放在 `scripts/` 或源码测试支持目录。临时文件放 `tmp/`，测试输出放 `output/`。测试使用同次运行生成的夹具，独立参考文件或已有证据按需显式传入。

测试结束并关闭隔离程序后，先执行 `pnpm run clean:workspace -- --tests-only --dry-run`。核对列表后，执行 `pnpm run clean:workspace -- --tests-only` 释放测试空间，保留当前开发构建。工具按测试套件路径、随机目录名和夹具标记筛选，包括委派状态、目标契约、自主执行、助手运行时和旧工程迁移测试。遇到独立 Git 仓库、目录联接、符号链接、依赖目录或已识别的报告时跳过该项。

清理工具按文件名保护常见凭据与备份，允许删除明确命名的模拟凭据。它不会检查文件内容。运行前仍需核对预览，尤其要检查临时目录里是否保存了真实调用资料。

如需同时清理开发构建、覆盖率及编译缓存，先用 `pnpm run clean:workspace -- --dry-run` 预览，再执行 `pnpm run clean:workspace`。之后依赖开发构建的工具需要重新 build。两种模式都保留 `output/` 验收资料、未识别的临时目录、运行时下载缓存及 Windows 解压版。历史验收资料按任务单独核对，避免整目录删除。
