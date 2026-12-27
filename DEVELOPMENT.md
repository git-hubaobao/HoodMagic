# HoodMagic 开发说明

从本次用户要求和当前代码出发。相关入口、未解问题与证据见 [当前开发状态](docs/CURRENT_STATE.md)。涉及 Renderer 或交互时，按 [界面规范的索引](DESIGN.md#13-按任务查阅) 查阅相关章节。

## 责任边界

- Electron Main 管理凭据、网络请求、文件、数据库和业务写入。Renderer 使用受限 Preload/IPC 和共享 DTO。正式对象 ID、版本、权限、写入结果及副作用状态由 Main 校验。
- 项目文件夹由主窗口统一管理。Main 根据本机绑定和目录标识核对项目，将所属记录写入 `.hoodmagic`。旧版独立工程文件保留兼容入口。助手会话与画板、专业工具各有独立状态及归属。模型和引用按输入冻结。队列、停止、继续、审核和未知核对始终针对所属会话、轮次或操作。
- 人和 Agent 操作同一原生对象并复用 Main 业务服务。只读操作按对象授权执行，普通可逆草稿修改按已授予权限及审核策略处理。付费、不可逆或超出授权的动作走 Main 对应的预检和确认。有人接手时按具体对象、任务和版本保护人工修改。
- 画板共编从显式附加精确选区开始。发送先通过保存屏障，再由 Main 校验对象、权限和源图修订。应用变更后，用持久回执定位同一原生对象，支持人工续改、局部撤销和冷重开。助手操作与工作流命令按原身份核对。
- 已受理、运行中、已完成和结果未知分别展示。丢失回执时按原 operation、命令或任务身份只读核对。Main 保留已确认的成功部分和明确失败原因。原生契约、版本和恢复规则见 [原生工具](docs/native-tools/README.md) 与 [本机 MCP](docs/native-tools/local-mcp.md)。

- 已接管的时间轴以 `EditProject` 持有当前序列。Canvas 只保存工程关联、图连接和可用于恢复的旧快照；捕获画布模板或便携包时读取当前工程。无法无损接管的旧时间轴保持旧编辑路径，不用快照回写新工程。
- 创作助手的任务面板从 Main 工具回执重建，按会话和原生根身份读取。项目简报与关联可在项目菜单管理；两者的导航互不兼任。

## 工程与离线资料

- 主窗口的独立工作使用 userData/creative-home。旧版 userData/video-tool 只经用户选择离线读入，启动不得对其恢复、升级或自动续跑。新主窗口不沿用旧库内的模型凭据和设置。文件工程继续使用 project-domains 下的独立 profile/video-tool，按路径和工程身份校验。
- DesktopVideoToolApi 是 Preload 暴露面。保留通用文本协议、媒体播放、画板生成、审核与历史核对。兼容读取由 main/projects/legacy 负责。新视频节点只接受 reference 和 edit，模型准入与当前输入预检分别校验。
- 正式入口复验可在构建后执行 node scripts/verify-project-migration.cjs、node scripts/verify-project-cutover.cjs 和 node scripts/verify-project-video-cutover.cjs。脚本使用隔离合成目录，系统文件选择由测试代答。已准备的操作按原账本和摘要核对，回退不覆盖任一文件。

## 厂商与运行时

- 先按官方资料核对 URL、认证、请求/响应、任务状态和实际支持的操作，再实现适配器及契约测试。模型目录、账号权限和可执行绑定分别验证。用户流程为选择厂商 → 填写 URL/Key → 同步并启用模型 → 选择默认模型。
- 创作助手的推理循环、工具调用、模型网关和 SQLite 会话记录在 Main 内运行。历史 OpenCode 会话只读导入，新会话写入 agent.sqlite。模型能力测试使用实际选定的文本模型。图片图层与三维几何由内置模块处理。
- 本机 MCP 是显式授权的 loopback 接口。App 出站连接外部 MCP 的配置和权限独立管理。

## 验证与文件管理

- 按改动选择定向测试。共享契约变更检查相关 Main、Preload、Renderer 和测试夹具。交互改动按影响复查键盘、焦点、主题与布局。全工作区命令和隔离 App 冒烟见 [开发脚本](scripts/README.md)。
- 证据记录实际命令、范围、源码或包身份，以及 `Passed`、`Failed`、`Blocked`、`Unrun`。静态检查、模拟模型或供应商、实际 App、真实模型和真实媒体调用各有自己的验收范围。
- 项目文件留在仓库。临时文件用 `tmp/`，测试输出用 `output/`。可复用脚本和夹具留在 `scripts/` 或测试支持目录。先预览再清理，先保留仍需要的诊断和证据摘要。
- 需要开源时按当次范围检查许可证、凭据和可构建性。日常开发使用现有 Windows 解压版流程。

## 公开源码范围

- 公开内容以源码、锁文件、自编文档和合成夹具为准。厂商文档优先链接到[官方入口](docs/PROVIDER_REFERENCES.md)，未经核对授权的文档副本、演示录屏、截图和历史诊断不随源码发布。
- `pnpm run secret:scan` 只扫描当前工作树中的非忽略文本，不检查 Git 历史或图像中的内容。不要把本机开发仓库的历史、工作区备份或内部引用直接推到公开仓库。
- 二进制分发是单独的工作。尤其不要把本地生成的 `win-unpacked` 上传到公开 Release；见[第三方许可说明](THIRD_PARTY_NOTICES.md)。

## 构建公开 Windows 联网预览安装包

1. 按 README 安装锁定依赖，另备 [NSIS 3.x](https://nsis.sourceforge.io/Download)。将 `makensis.exe` 放入 `PATH`，或把 `HOODMAGIC_MAKENSIS` 指向其绝对路径。
2. 在 Windows x64 运行 `pnpm run package-windows-preview`。脚本独立构建和验包，在 `tmp/windows-preview-*` 暂存完整开发包，仅将联网安装器和 SHA-256 清单写入 `output/windows-preview/`；不会覆盖日常 `win-unpacked`。
3. `scripts/windows-preview/runtime-lock.json` 固定 Python、Electron 和 npm Windows 原生包的下载地址与校验值。升级时核对上游及 pnpm-lock.yaml。动画编译器从 `@esbuild/win32-x64` 提取到 `resources/esbuild.exe`，版本必须与应用依赖一致。
4. 发布前核对安装器内没有缓存的原生运行库，在隔离配置试装、重启和卸载；检查每个下载库完整性、安装后基本运行和许可文件。Release 只放联网安装器和校验清单。

若网络下载不稳定，可从清单中的上游地址手动下载同名文件，放入安装器旁的 `runtimes/` 文件夹。Setup 仍会逐个校验，不接受不同版本或修改过的文件。不要把该缓存一起上传。

## GitHub 安装包保留规则

每次将安装器和同一次构建生成的 `SHA256SUMS.txt` 上传到草稿，核对版本、提交和 SHA-256 后再公开。GitHub Releases 只保留一个最新版 Windows 安装包和对应清单。旧标签、发布说明、源码和其他附件保留。

发布后由 [GitHub Actions](.github/workflows/retain-installer.yml) 重新下载校验两个附件，再移除旧版同名规则的安装器和独立校验清单。若自动任务失败，用已登录的 GitHub CLI 运行 `node scripts/windows-preview/retain-latest.cjs v1.0.2-preview`，将标签换成最新发布版本。检查待删列表后加 `--apply` 重试。版本倒退、下载失败或校验不符时会中止清理。
