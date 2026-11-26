# Poge3D 骨架工作台

双击 `Poge3D.html` 即可在浏览器断网使用。首次打开进入画线工具，画布为空。

| 操作 | 用法 |
| --- | --- |
| 起笔 | 左键在空白处拖出首段，松手生成 O 和 A1。首次标注首段长度时，其屏幕两端保持原位。此后重标只改首段长度，后代随动。 |
| 延伸 | 从母点按住左键拖出子点。工具栏默认选「基面」，新段自动带可解除的直角约束。选「零位面」可折画，允许沿原方向延长或折返。旋转之后从 O 作画，落点仍在首层绘图平面上。 |
| 选取 | 单击点只选中并高亮该点及子链，不切视角。右键点可只选该点。Ctrl＋左键追加或移除。选择工具下从空白处拖框，选框内点。 |
| 标注 | 右键线段编辑长度。双击非首层线段正视其与母线段形成的零位面，同时打开长度编辑；首层线段只打开长度编辑。Ctrl＋左键选择两条母子相邻线段，再右键选「标注折角」。单独选线段可在侧栏编辑长度、折角或二面角。 |
| 视图 | 双击非原点正视该点基面，并将该点移到画布中心。中键旋转，Ctrl＋中键平移，滚轮以指针为中心缩放，F 适合窗口。 |
| 编辑 | 用选择工具拖点，松手提交一次。选中直角标记后按 Delete 可解除约束并保留角度值。选中点后右键其高亮标签可改名。选中一个非根点或一条线段按 Delete，删除对应分支。 |
| 历史和文件 | Ctrl＋Z 撤销，Ctrl＋Y 重做。保存 JSON 后可再次打开。Esc 可取消当前拖动、关闭弹窗或退出画线。 |

画线时，从母点真正拖过起笔阈值才切换到绘图平面，与单击选取分开。如果某条线沿视线投影成一个点，先用中键略微转动视图，再点击线身。

## 本轮交互核查

依照《原话档 v10.3》D-1、D-2、D-25.2／.3、D-27.10，双击须落在同一个对象上，折角由 Ctrl 多选后右键触发。旧版会把同一画布上点到不同对象的连续点击也当成双击；点选残留也会挡住两条已选母子线段的折角菜单。现已按对象识别双击、按实际选中的线段识别折角，并避免邻近标记和被动标签抢占线段。结构树也可双击点切基面。

这次只修复母子折角的入口。若两条线共用起点（如 O–A1 和 O–A2），则是 D-27.2 的兄弟线段空间夹角，现版网页还不能编辑，不能当作母子折角套用。

## 网页动作接口

页面与调用方都通过 `window.Poge3D.run(name, ...args)` 执行动作。`snapshot()` 提供视图、选取、设置、点坐标和相对参数的副本。`actions()` 列出接口及其可用状态。成功结果含 `ok: true`、`data` 和 `effects`，部分操作另有 `info`。失败含 `ok: false`、`code` 和 `params`。失败保留模型、发号器及撤销重做记录。

```js
const p = window.Poge3D;
const O = { path: [] };
const result = p.run('draw.start', [10, 0, 0]); // 模型为空且工具为 draw
if (result.ok) {
  const A1 = result.data;
  p.run('dim.setLength', [O, A1], 25);
  p.run('draw.extend', A1, [25, 0, -10], 'base');
}
```

点引用为 `{path:['A1','B1']}`，用自动生成名组成路径。改标签不改引用。同一母点的显示名唯一，不同母点可以同名。线段引用为有序 `[母点, 子点]`。选择或删除用 `{t:'point',ref}` 或 `{t:'segment',ref}`，标记引用可从 `snapshot().points` 读取，零度线引用为 `{t:'guide',ref:点引用}`。接口角度用弧度，界面用度。

| 动作组 | 签名和结果 |
| --- | --- |
| 绘制 | `tool.set('draw'或'select')`、`draw.setPlane('base'或'zero')`。`draw.start([x,y,z] 或 {from:[x,y],at:[x,y]})`、`draw.extend(parent,[x,y,z] 或 {at:[x,y]},mode?)` 返回新点引用。画布坐标以画布左上角为原点，单位为 CSS 像素。数值终点须满足所选平面。 |
| 标注 | `dim.setLength(seg,length)`、`dim.setAngle(seg1,seg2,angle)`、`dim.setDihedral(seg,angle)` 返回线段引用及写入槽。`rel.remove(marker)` 解除直角约束。 |
| 选取与显示 | `select.set(ref)`、`select.toggle(ref)`、`select.clear()`、`select.subtree(point)`、`select.box({x0,y0,x1,y1})`、`display.zeroLine(on)`、`display.rightAngle(on)`。隐藏标记不可拾取，可通过右键菜单恢复。 |
| 编辑 | `edit.move([point,...],目标坐标或{at:[x,y]})`、`edit.delete(ref)`、`label.rename(point,label)` / `edit.relabel(point,label)` 返回目标点引用。移动保留已标注的槽，当前只支持一个选取根。 |
| 视图 | `view.toBase(point)`、`view.toZero(seg)`、`view.toDrawPlane(point)`、`view.orbit({dyaw,dpitch})`、`view.pan({dx,dy})`、`view.zoom(factor,at?)`、`view.fit()`。首层线段调用 `view.toZero` 返回 `I-NOOP-ROOT-SEGMENT`。`model.rootFrame()` 只读派生根标架，缺少非共线方向时返回 `E-DEGENERATE`。 |
| 历史、文件及设置 | `history.undo()`、`history.redo()`、`file.new()`、`file.open(json文本或对象)`、`file.save()`。保存返回 JSON 文本。`settings.set({keys:{draw:'d'},hit:{point:9}})` 可改本次会话的按键和拾取容差，完整键和容差属性见 `snapshot().settings`。 |

`Poge3D.skeleton/1` JSON 保存点树、内部 ID、父节点、名称、标签、发号器和 `r/a/b` 槽的 `free/dim` 值。坐标和标架由树重新求出。视图和会话设置在内存中。它是这版网页的文件格式，Python 工程文件使用自己的格式。

## 核查与待裁决项

- **首层绘图**按 D-16 从首段派生绘图平面，旋转后从 O 延伸或移动首层点仍在该面内。平面侧对视线时，屏幕落点深度不唯一，页面提示转动视图。没有首层点时采用起笔方向的默认 XZ 面。
- **默认延伸方式**依据 D-1 先用基面。D-16 的零位面折画已放在显式选项里。工具会保留当前选择，打开或新建模型后回到基面。若希望始终优先平面折画，另一种默认会改变新线是否自动带直角标记。
- **已经画出的折线压成共线**时编辑目前保留该点的二面角槽。新建的共线段继承母段零位面。D-16 的继承要求与既有标注、后代方向的连续性同时出现时，需先明确是否重表达后代参数，再处理压直这一过渡。
- **选择移动**当前只接入一个选取根，拖动该根会带着实际后代。D-25 中右键只移动单点、框选或多选移动一组并补偿遗漏后代的行为仍待接入。当前从任一方向拖框均取框内点，未启用穿越框的线段选择或选择过滤键。
- **暂缓动作**包括兄弟夹角及距离、平行／垂直／相等／水平／竖直、合并及固定、重挂、镜像和旋转复制、建议、跨树连边及断边、圆弧、面、边上取点及导出。调用对应接口明确返回 `E-UNSUPPORTED`。网页与参考 Python 测试分别验收，Python 有通过的能力不代表网页已接入。

## 构建与检查点

提交前先从 `web` 源码重建单文件，核对构建结果可重复、浏览器断网可用及动作回归。每个功能检查点删除已替代的入口和无调用代码，核对 UI 与调用方是否继续共用动作，记录 HTML 字节增减。首版 `e170f58` 为 48,616 字节。本轮合并状态渲染的重复路径并移除无调用的内部导出，产物为 55,133 字节，增加 6,517 字节，主要用于第二种画法、可调设置和首层及标记行为，运行时依赖数为零。本次交互修复后为 56,099 字节（+966 字节），复用现有标注及视图动作，不改几何内核或文件格式。

```powershell
node web/build.mjs
node --test web/test.mjs
node web/browser-test.mjs
```

浏览器测试使用 Playwright 和 Chromium。可通过 `POGE_PLAYWRIGHT` 指定已安装 Playwright 的 `package.json`，用 `POGE_CHROMIUM` 指定 Chromium 可执行文件。它们仅用于验收。几何调研另见《Poge3D 调研笔记》。
