# 图片编辑器图像编辑

契约版本 `2026-11-17.1`。仅在独立文件工程中提供。助手与工具箱操作同一份本地分层文件，画板节点保留作品引用。使用此模块不需要额外的图片生成服务。

1. 在 `native_modules` 找到 `photocraft`，使用 `native_load_modules` 加载本步工具。附加画板节点后，按保存的节点关联读取对应作品。也可以用 `photocraft_list` 分页查找当前工程已关联的作品。
2. 用 `photocraft_read` 读取目标的 `photoId` 对应的最新修订与图层，保留实际图层数字 ID。新作品用 `photocraft_create` 创建，默认 1920 × 1080，可指定像素宽高。收到创建回执后用其 `id` 作为后续 `photoId`。
3. 在已有作品里加图时，用 `photocraft_import` 并显式传入 `mode: "place"`。图片会置入新图层，保留已有图层与画幅。传 `mode: "replace"` 或省略 `mode` 会替换整份作品的图层并采用原图画幅，只在新建空白作品或用户要求替换时使用。两种方式均需已授权的本地素材库 PNG、JPEG 或 WebP，以及素材条目、位置的精确 ID 与修订。
4. 用 `photocraft_edit` 每次提交一项编辑。导入和编辑均传 `expectedRevision`。每次写入后用原 `photoId` 读回，确认修订与图层变化，再进行下一步。图层 ID 来自本次读回，不能用顺序下标代替。完整请求见 [examples.json](examples.json)。

## 可用编辑

| 操作 | 用法 |
| --- | --- |
| `newLayer`、`duplicateLayer`、`deleteLayer` | 新建像素层可带 `name` 和作为下方参照的 `layer`。复制或删除必须传入目标 `layer`，仅在用户要求时删除，至少保留一层。 |
| `layer`、`moveLayer`、`reorderLayer` | 修改名称、可见性或不透明度。平移用整数像素偏移 `dx`、`dy`，至少一个非零。调序时指定另一图层的 ID 为 `target`，用 `position` 选择 `above` 或 `below`。 |
| `stroke` | 选可见像素层。`points` 为 1 至 1024 个画布整数坐标 `[x,y]`，笔刷直径 `size` 为 1 至 512 像素，可设 `opacity` 和 `hardness`，范围均为 0 到 1。橡皮擦用 `erase: true`，仍须传 `color`。 |
| `shape` | 按画布像素传入 `x`、`y`、`width`、`height` 与填充颜色，`kind` 可选 `rect`、`ellipse`、`triangle`、`star`。 |
| `text`、`editText`、`textStyle` | 新建文字时提供正文、位置、字号和颜色。改字或调整样式时指定文字图层。样式至少改一项，可调字号、颜色、粗体与斜体。字号单位为点。所有颜色均用 `#RRGGBB`。 |
| `resize`、`crop`、`rotate`、`flip` | 对整幅图像缩放、按像素裁切、顺时针旋转 90° 或按 `horizontal` / `vertical` 翻转。 |
| `invert`、`blur`、`hue`、`brightnessContrast` | 反相和模糊请指定可见像素层。色相饱和度、亮度对比度会添加调整图层。 |

## 核对与交接

原生目标 `photocraft_structure` 核对宽高以及按图层顺序指定的属性子集。图层可返回 `bounds`（画布像素 `[x,y,width,height]`）与文字字号 `size`。仅核对用户要求且可从元数据确认的属性。可选 `lastEdit` 填末次编辑的类型，置入和替换分别填 `place` 和 `library`。结构核对无法证明画面观感，助手不能据此声称已看过图像。

遇到修订变化、作品被占用或跨工程请求时停止写入。未知结果按原操作身份核对。助手不能传本地路径、脚本或引擎命令。通过助手的成果入口打开原作后，可继续人工编辑、导出或送入素材库。
