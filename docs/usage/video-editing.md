# 视频剪辑操作指南

## 找回剪辑工程

左侧打开 **视频剪辑**。工程卡按最近修改排序，可以按名称搜索或手动刷新。卡片显示整个序列的时长、媒体片段数（不含字幕）和最近修改时间；「画板关联」表示从对应画板节点也能打开同一个工程。封面只是第一段可见画面的素材缩略图，不是成片某帧。点卡面或「打开工程」均可进入；从编辑器返回会保留查询和列表位置。

点 **新建工程** 打开命名框。默认名称「未命名剪辑」会选中，可直接输入新名称，Enter 创建，Esc 取消。若创建结果没有收到确认，请保持同名重试，不必另建一份。

## 剪出一条短片

1. **导入与选素材。** 在「工程素材」点「导入素材」，也可从资源管理器拖进素材面板。导入使用应用管理的原件副本。「本地素材」用于引用可用的素材库原件；关联工程还可在「画布素材」选择实际连到该节点的素材并「追加到轨尾」。追加不会使用鼠标落点。
2. **先看源，再放置。** 单击素材切换到「素材预览」，不修改工程序列或时间线位置。点时间尺、片段或「返回工程预览」回到成片。用素材旁的加号在播放头处放置，或拖到轨道的目标位置。放音频前，若没有可用音轨，先在时间尺左侧点 **＋ → 添加音轨**。
3. **下刀和删除。** 在时间尺点选位置，工程预览用左右键逐帧、空格播放／暂停。选中片段，把播放头移到它的内部，点剪刀或按 `S` 分割；拖片身移动、拖两端修剪。用工具菜单切到「区间选择」（也可按住 Shift 拖）。`Delete` 删除留空；在删除菜单选「波纹删除」或按 `Shift+Delete`，后段则向前收拢。`Ctrl+Z` 撤销、`Ctrl+Y` 重做，拖动中 `Esc` 放弃手势。无选区时 `Esc` 不会离开工程。
4. **检查放置与轨道。** 「放入空隙」不会挤开现有片段；「插入」会把后段推开；「覆盖」会替换目标时间里的已有内容。锁轨或联动冲突会拒绝整次修改。上方画面轨叠在下方画面轨之上。选中画面片段可以调整变换；如果它正在成片监看中且已暂停，也可拖监看器里的十字手柄，松手保存一次。音乐放独立音轨，选中后可调整音量和淡入淡出。监听音量不改变导出音量。
5. **字幕和导出。** 在时间尺左侧添加字幕轨，再点字幕轨头的「添加字幕」，填写起止毫秒和正文。选中字幕可以调整文本、时长和样式。顶栏「工程设置」只管画幅／帧率。「导出 MP4」显示待导出的修订，启动后继续剪不会改变该次输出。烧录字幕会画进视频；软字幕需在外部播放器中选择开启，不保证复现烧录样式。

窄窗可用「素材」「属性」按钮召回对应面板；宽窗可拖动或用键盘调节分隔条。原件缺失时，用「重连」选回字节完全相同的文件，不能用同名文件替换。移除素材引用不删除原件；正在使用的引用不能移除。

## 从画板接着剪

已关联的时间轴节点打开原工程。从节点进入时用「返回画板」会回到来源节点；也可显式打开「工程列表」。从工程卡进入同一个工程时，返回目标仍是工程目录。含命名音画路由、输出或其他无法无损接管的旧节点继续使用旧时间轴抽屉。模板和便携包只在当前工程能无损表示为旧格式时捕获，不会拿过期节点快照替代。

## 开发复验

分别检查剪辑规则、Renderer 交互和真实 Electron 输出，不以导出任务状态代替对文件的检查。

```powershell
pnpm --filter @hoodmagic/video-core exec vitest run src/editTimeline.test.ts
pnpm --filter video-tool exec vitest run src/renderer/src/features/videoEditing src/renderer/src/features/canvas/components/SequenceEditor.interaction.test.tsx src/renderer/src/features/canvas/components/CanvasEditProjectReturn.interaction.test.tsx
pnpm --filter video-tool exec vitest run src/main/editProjects/EditProjectService.test.ts src/main/workbench/templates/CanvasSequenceWorkflowInstance.integration.test.ts
pnpm run build
node scripts/verify-video-editing-workspace.cjs
# 将 <证据目录> 替换为脚本打印的绝对路径：
powershell.exe -NoProfile -STA -File scripts/verify-video-editing-playback.ps1 -Evidence "<证据目录>"
```

实机脚本使用隔离用户数据和生成样片，只为系统文件对话框提供测试路径；Main、Preload、存储、监看和导出走实际应用。报告、截图和 MP4 写入 `output/`。合成键盘／IME 组合事件只能验证程序防抢键，不能替代系统中文输入法候选窗口的人工验收。
