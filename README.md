# HoodMagic

HoodMagic 是一款仍在开发中的 Windows 桌面创作工具，集成创作助手、Chat、Canvas、分镜本、视频剪辑、导演台、动画、素材和模板。生成文字、图片、视频和音频时，需要自行配置对应的服务商与模型。

开发先读 [开发约定](AGENTS.md) 和 [开发说明](DEVELOPMENT.md)。按任务查阅 [当前开发状态](docs/CURRENT_STATE.md)、[界面规范](DESIGN.md)、[原生工具](docs/native-tools/README.md) 或 [开发脚本](scripts/README.md)。上手可参考 [视频剪辑操作指南](docs/usage/video-editing.md)。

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
