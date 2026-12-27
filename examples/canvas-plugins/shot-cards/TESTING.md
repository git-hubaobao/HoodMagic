# 构建与验证

在 HoodMagic 仓库根目录用 Node.js 24 运行。打包前确保目标目录存在，并为每次打包指定未占用的文件名。

```powershell
$src = "examples/canvas-plugins/shot-cards"
$cli = "packages/canvas-plugin-sdk/cli.mjs"
$out = "output/director-menu/shot-cards.hmcanvas"
node "$src/build.mjs"
node $cli check --dir $src
node $cli pack --dir $src --file $out
node $cli doctor --file $out
node "$src/verify.mjs" $out
```

手动验证时，在测试画板依次添加三张卡，填写 README 的 07B 示例。逐卡存入素材库，检查三份文本独立完整。清空运镜正文并撤销，检查另两张卡内容不变。重开画板核对正文，切换英文检查节点、检查器及工具栏名称。
