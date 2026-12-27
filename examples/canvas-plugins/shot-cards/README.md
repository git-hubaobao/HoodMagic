# 分镜创作卡 · Shot Cards

导入 `shot-cards.hmcanvas` 并启用插件。在画板添加三种卡，选中后在检查器填写正文。每张卡从同一镜号写起，方便在素材库里按镜号查找。新卡为空，下面的例子可以直接粘贴。

## 末班车 · 07B

**角色连续性**

07B｜接 07A，阿宁面向画右，左肩背包，右手捏着对折的蓝票。听到刹车声才抬眼，切到 07C 时票还在右手。

**运镜设计**

07B｜50 mm 平视中近景，人物居左，右侧留出视线空间。前 1 秒停住，随后 2 秒沿轨道推到近景，抬眼后停 1 秒切反打。

**场景光影**

07B｜夜站台。画左上方 4300 K 顶灯照亮发梢，脸右侧留暗。第 3 秒车头灯从画右扫到双眼，切反打时保持亮度。

每张卡独立输出纯文本。点「存入素材库」保存本卡正文。拍下一镜时，先把上一镜结束时的动作和光线写到新卡开头。三卡各自编辑，镜号和接戏细节由创作者核对。

## Last train · 07B

Import and enable the package. Add each card to the canvas, enter text in its inspector and choose **Save to library** on each card. Use the same shot ID in all three notes.

- **Character continuity** · 07B | Match 07A. Ning faces screen right, bag on her left shoulder, folded blue ticket in her right hand. She looks up on the brake squeal. Keep the ticket in her right hand for 07C.
- **Camera move** · 07B | Eye-level 50 mm medium close-up. Frame left with room to look right. Hold for 1 s, push in for 2 s to a close-up, then hold for 1 s after she looks up and cut to the reverse.
- **Scene lighting** · 07B | Platform at night. A 4300 K overhead light from screen left grazes her hair. Keep the right of the frame dark until the headlight catches her eyes from screen right at 3 s. Match that brightness in the reverse.

## 自行开发

在仓库的示例目录编辑 `build.mjs` 顶部的 `cards`，用独立插件 ID 发布自己的变体。构建脚本生成 `plugin.json` 和 `dist/client.js`，宿主只读取声明。命令见 `TESTING.md`。插件只申请编辑节点和创建文本素材两项权限。
