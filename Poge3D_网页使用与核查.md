# Poge3D 骨架工作台

双击 `Poge3D.html` 即可在浏览器断网使用。首次打开进入画线工具，画布为空。

| 操作 | 用法 |
| --- | --- |
| 起笔 | 左键在空白处沿当前屏幕拖出首段，松手生成 O 和 A1，不重置视角方向。首次标注首段长度时，其屏幕两端保持原位。此后重标只改首段长度，后代随动。 |
| 延伸 | 从原点或任意母点按住左键拖出子点。线段始终在过母点、平行于当前屏幕的面上，落点跟随鼠标，不强制切视角。 |
| 选取 | 单击点只选中并高亮该点及子链，不切视角。右键点可只选该点。Ctrl＋左键追加或移除。选择工具下从空白处拖框，选框内点。 |
| 标注 | 单击选中线段后再右键标注长度。Ctrl＋左键选两条线段后右键：母子线段标注折角，同母点的两线标注空间夹角；选子线段和母点的零位线，标注零位线角。也可在非首层线段的单选右键菜单标注其折角、零位线角。侧栏只读。 |
| 视图 | 双击非原点正视其基面并居中。双击非首层线段只正视该线段与母线段形成的零位面，不打开编辑框；首层无母线段，双击不切视角。中键旋转，Ctrl＋中键平移，滚轮以指针为中心缩放，F 适合窗口。 |
| 编辑 | 用选择工具拖点，虚线预览可达落点，松手提交一次。已有约束不被拖动覆盖。长度和角度标注默认可见，整条线完全约束时显示纯黑。选中直角标记后按 Delete 可解除约束并保留角度值。选中点后右键其高亮标签可改名。选中一个非根点或一条线段按 Delete，删除对应分支。 |
| 历史和文件 | Ctrl＋Z 撤销，Ctrl＋Y 重做。保存 JSON 后可再次打开。Esc 可取消当前拖动、关闭弹窗或退出画线。 |

如果某条线沿视线投影成一个点，先用中键略微转动视图，再点击线身。

## 约束核查

- **兄弟夹角**：旧版没有对应算式。按定律 2、3、D-25.1 和 D-27.2，现用同一母点标架里的方向方程 `u₁ · u₂ = cos γ`。γ 是两线关系的系数来源，不是任一线的独立 `a/b` 尺寸。算式按依赖顺序闭式求值；只给一个普通夹角时，让位端仍可绕基准方向转动，也可改变未标注的长度。默认先选方让位；已有方向约束更硬或闭合失败时检查另一侧（D-21.2／.4）。母子折角仍直接写 `a = π − 折角`；零位线角直接写 `b`，不覆盖兄弟算式。
- **拖动**：旧版把鼠标落点当硬等式，只要某个槽不合就整体拒绝。现在按当前约束下的可达轨迹落点，拖动不改母点，后代沿算式随动；抬手才提交。删除夹角或基准线会释放对应关系并保留幸存点原位。后续依赖若与这次移动不相容，整笔不落盘，不放松既有约束。
- **画线和双击**：延续当前屏幕平行画线，不强制进基面。只有已经主动正视该母点的基面并从该点起笔时才沿用可解除的直角约束。双击按实际对象识别；首层零位面几何参考仍从起笔屏幕初始化，不当作永久固定。

## 网页动作接口

页面与调用方都通过 `window.Poge3D.run(name, ...args)` 执行动作。`snapshot()` 提供视图、选取、设置、点坐标和相对参数的副本。`actions()` 列出接口及其可用状态。成功结果含 `ok: true`、`data` 和 `effects`，部分操作另有 `info`。失败含 `ok: false`、`code` 和 `params`。失败保留模型、发号器及撤销重做记录。

```js
const p = window.Poge3D;
const O = { path: [] };
const result = p.run('draw.start', [10, 0, 0]); // 模型为空且工具为 draw
if (result.ok) {
  const A1 = result.data;
  p.run('dim.setLength', [O, A1], 25);
  p.run('draw.extend', A1, [27, 1, -10]); // 指定三维终点，不改视角
}
```

点引用为 `{path:['A1','B1']}`，用自动生成名组成路径。改标签不改引用。同一母点的显示名唯一，不同母点可以同名。线段引用为有序 `[母点, 子点]`。选择或删除用 `{t:'point',ref}` 或 `{t:'segment',ref}`，标记引用可从 `snapshot().points` 读取，零度线引用为 `{t:'guide',ref:点引用}`。接口角度用弧度，界面用度。

| 动作组 | 签名和结果 |
| --- | --- |
| 绘制 | `tool.set('draw'或'select')`、`draw.start([x,y,z] 或 {from:[x,y],at:[x,y]})`、`draw.extend(parent,[x,y,z] 或 {at:[x,y]},mode?)`。画布坐标以左上角为原点，单位为 CSS 像素；`{at}` 始终按当前屏幕投影到过母点的平行面，三维坐标则直接落点。非原点延伸可选用 `mode` 为 `base` 或 `zero` 以显式校验终点在母点对应平面，不切视角。旧的 `draw.setPlane` 和 `view.toDrawPlane` 已移除；需要主动正视时用 `view.toBase` 或 `view.toZero`。 |
| 标注 | `dim.angleInfo(first,second)` 查询类别、现值和是否已约束；`dim.setAngle(first,second,angle)` 写入约束，兄弟角返回基准方和让位方。`first/second` 可为两个线段，或线段与当前可拾取的母点零位线。另有 `dim.setLength(seg,length)`、`dim.setDihedral(seg,angle)`（不依赖当前视角）、`dim.remove(seg,slot)`、`dim.removeAngle(first,second)` 和 `rel.remove(marker)`。 |
| 选取与显示 | `select.set(ref)`、`select.toggle(ref)`、`select.clear()`、`select.subtree(point)`、`select.box({x0,y0,x1,y1})`、`display.zeroLine(on)`、`display.rightAngle(on)`。隐藏标记不可拾取，可通过右键菜单恢复。 |
| 编辑 | `edit.move([point,...],目标坐标或{at:[x,y]})`、`edit.delete(ref)`、`label.rename(point,label)` / `edit.relabel(point,label)` 返回目标点引用。`edit.movePreview` 参数同 `edit.move`，只返回局部可达位置，不写模型。移动保留已有算式，当前只支持一个选取根。 |
| 视图 | `view.toBase(point)`、`view.toZero(seg)`、`view.orbit({dyaw,dpitch})`、`view.pan({dx,dy})`、`view.zoom(factor,at?)`、`view.fit()`。首层线段调用 `view.toZero` 返回 `I-NOOP-ROOT-SEGMENT`。`model.rootFrame()` 只读派生根标架，缺少非共线方向时返回 `E-DEGENERATE`。 |
| 历史、文件及设置 | `history.undo()`、`history.redo()`、`file.new()`、`file.open(json文本或对象)`、`file.save()`。保存返回 JSON 文本。`settings.set({keys:{draw:'d'},hit:{point:9}})` 可改本次会话的按键和拾取容差，完整键和容差属性见 `snapshot().settings`。 |

新文件使用 `Poge3D.skeleton/2`，仍可读 `/1`。兄弟角保存基准线引用、关系系数对应的角度和自由相位，不保存求解坐标。旧文件添加兄弟约束时升级为 `/2`，旧网页不会误把该文件当作无约束模型读取。`snapshot()` 区分实际角度、`derived` 槽、局部剩余自由度 `freedom` 和整线是否完全约束 `fixed`。保留首段几何参考 `seedFrame`；视图和会话设置仍不入文件。

## 核查与待裁决项

- **已经画出的折线压成共线**时编辑目前保留该点的二面角槽。新建的共线段继承母段零位面。D-16 的继承要求与既有标注、后代方向的连续性同时出现时，需先明确是否重表达后代参数，再处理压直这一过渡。
- **选择移动**当前只接入一个选取根，拖动该根会带着实际后代。D-25 中右键只移动单点、框选或多选移动一组并补偿遗漏后代的行为仍待接入。当前从任一方向拖框均取框内点，未启用穿越框的线段选择或选择过滤键。
- **未接入**普通跨母点夹角、跨母点母链已完全约束的特例，以及首层方向的专用固定入口。本版不把首层参考线自动当作固定线。完全约束判定会追溯母链和方向依赖，父级还可动时不会把子段误涂黑。
- **暂缓动作**包括兄弟距离、平行／垂直／相等／水平／竖直、合并及固定、重挂、镜像和旋转复制、建议、跨树连边及断边、圆弧、面、边上取点及导出。调用对应接口明确返回 `E-UNSUPPORTED`。网页与参考 Python 测试分别验收，Python 有通过的能力不代表网页已接入。

## 构建与检查点

提交前先从 `web` 源码重建单文件，核对构建结果可重复、浏览器断网可用及动作回归。本轮删去双击编辑和侧栏写入入口，保留统一的右键和动作接口。HTML 从 55,015 增至 68,675 字节，新增主要是方向算式、受约束落点与尺寸显示；运行依赖仍为零。

```powershell
node web/build.mjs
node --test web/test.mjs
node web/browser-test.mjs
```

浏览器测试使用 Playwright 和 Chromium。可通过 `POGE_PLAYWRIGHT` 指定已安装 Playwright 的 `package.json`，用 `POGE_CHROMIUM` 指定 Chromium 可执行文件。它们仅用于验收。几何调研另见《Poge3D 调研笔记》。
