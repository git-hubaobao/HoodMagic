# HoodMagic 参数化建模组件

此目录的 Rust 代码及生成的 solid.wasm 使用 GPL-3.0-or-later。版权与许可见仓库 THIRD_PARTY_NOTICES.md 及 licenses/solid-GPL-3.0.txt。Cargo.toml 固定 Sculta 几何、语言库源码提交，Cargo.lock 固定其余依赖。本组件自行实现单次请求的内存接口，不下载或运行上游独立程序。普通用户无需 Rust。

## 重建

在仓库根目录使用 Rust 1.93.0 与 wasm32-unknown-unknown 标准库，执行以下 PowerShell 命令。

~~~powershell
$env:CARGO_TARGET_DIR = "$PWD/tmp/solid-target"
$env:RUSTFLAGS = "-C link-arg=--max-memory=268435456"
cargo build --locked --manifest-path native/solid/Cargo.toml --release --target wasm32-unknown-unknown
if ($LASTEXITCODE -ne 0) { throw "Geometry compilation failed" }
Copy-Item tmp/solid-target/wasm32-unknown-unknown/release/hoodmagic_solid.wasm apps/video-tool/src/main/workbench/director/solid.wasm
pnpm --filter video-tool exec vitest run SolidFiles.test SolidModel.test SolidModelButton
~~~

## 使用

在导演台打开「3D 建模」并选「参数化」，从模板起步。建模语言以米为默认单位，Z 轴向上。第一行写 #compact 可切换紧凑语法。预览自动转为导演台 Y 轴向上并落地。导出保留源场景坐标，GLB 保留多部件和材质。导入素材只保存于当前配置的 solid-assets 目录，跨设备修改源表达式需要重新导入对应原件，已存网格可以直接显示。

每次请求使用无宿主导入的独立 Wasm 实例，线性内存上限 256 MiB，单次计算限时 20 秒。源码最多 65536 字符，预览上限 10 万三角面，模型须在 100 米范围内。单一导入文件最多 16 MiB，合计最多 32 MiB，导出最多 64 MiB。CAD 和打印扩展包未链接。
