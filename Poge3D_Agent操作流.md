# Poge3D Agent 原生操作流

协议：`Poge3D.agent/1` · 入口：`window.Poge3D.agent`

目标：不猜画布、不模拟选取、不修改内部对象；用明确的目标和关系快速建模。人和 Agent 使用同一动作注册表、约束编译和求解路径，不维护另一套 AI 求解器。

## 一、固定流程

**describe → inspect → plan → preview → apply → inspect；失败则按反馈修正。**

### 0. 首次接入：发现接口

`Poge3D.agent.describe()` 返回协议、工作流、单位、引用语法、类型说明及全部动作。`actions` 与 `Poge3D.actions()` 来自同一注册表，不是手写的另一份能力列表：

```js
const contract = Poge3D.agent.describe();
contract.actions["draw.extend"];
// {type:"model", batchable:true,
//  inputs:[{name:"parent",type:"PointRef",optional:false},
//          {name:"end",type:"Position|ScreenPoint",optional:false},
//          {name:"mode",type:"DrawPlane",optional:true}], output:"PointRef"}
contract.types.PointRef; // 参数类型、取值与使用限制
```

角度为弧度，三维位置是模型单位，屏幕输入是画布左上角起算的 CSS 像素。优先用三维端点，减少对视图的依赖；需要屏幕意图时再使用 `{at:[x,y]}`。

### 1. 读取现场

```js
const observed = Poge3D.agent.inspect();
const revision = observed.revision;
```

- `state.points`：路径引用、父子关系、位置、局部参数及固定状态。
- `state.relations / siblingDistances / angleEqualities / muscles`：现有关系和可用的移除动作。
- `state.definition`：相对完全度、活动量、冗余与未证明边界；世界姿态另在 `placement`。
- `state.constraints`：编译后的原始类型化关系，不是临时数值方向行。
- `state.normalForm`：仿射 Gram 规范式和未消去义务；仅比较 `affine`，不要用其 rank 判断刚性。
- `state.graph / solver / events`：拓扑、能力边界及最近动作日志。
- `capabilities[action].batchable`：是否允许放进事务。不能只看 `type:model`，文件新建/打开明确排除。

返回值都是副本，修改它不会写入模型。`revision` 是不透明现场版本：模型、撤销/重做，以及相机、画布尺寸、选取、工具、显示、设置的实际变化都会使旧版本失效。**读取它，不要预测或手动递增。** 查询和无变化动作不递增。

### 2. 组成一个最小建模意图

步骤为 `{action,args}`，参数顺序从能力表读取。点用 `{path:["A1","B1"]}`；原点用 `{path:[]}`；骨线用 `[母点引用,子点引用]`。路径用自动名，不是可改的显示标签，删除后必须重新读现场。

步骤间用真实结果引用：

- `{$from:0}`：第 0 步的 `data`；
- `{$from:"last"}`：上一成功步骤的 `data`；
- `{$from:0,path:["points",1]}`：从结果继续读取自有字段，可混用键名和下标。

不允许向前引用、继承属性或未知字段。距离、等角和移除角关系的结果已返回路径引用，可直接继续组合，不需要把内部编号猜成点。

### 3. 隔离预演

```js
const plan = Poge3D.agent.preview(steps);
```

预演复制当前模型和屏幕上下文，逐步走生产动作。现场模型、视图、选取和撤销栈不变。先检查 `ok`，再检查：

- `data.steps`：每一步的 `ok/data/effects/info?/warning?`，失败包括 `code/params`；
- `data.snapshot / diagnostics`：最后有效状态及原式、完全度、冗余、未证明边界；
- 成功时 `data.changes.added/removed/moved`：实际增删点和移动点的原/新坐标；这只是事实报告，不是全局最小移动证明；
- `data.changed`：是否改变模型；`data.committed` 此时为 false。

**预演成功不等于目标已满足。** Agent 必须按本次意图检查返回的实际端点、尺寸和关系；不能只因为 `ok:true` 就忽略实际投影位置、冗余或未知活动量。

### 4. 带版本提交

```js
const committed = Poge3D.agent.apply(steps, {ifRevision: revision});
if (!committed.ok) return committed;
const after = Poge3D.agent.inspect();
```

提交重新在隔离副本执行整个计划；全部成功才安装已验证状态，不再存档、解析并重求解一遍。一批有变化的动作只有一个撤销点；净无变化不清除重做、不增加撤销点或版本。必须用 `ifRevision` 才有过期保护，不带它是显式无条件提交，不推荐 Agent 使用。

成功结果 `phase:commit`、`committed:true`，诊断来源为 `live-commit`。核对 `after.revision === committed.data.revision` 及最终模型；若又有其他动作，重新读取，不相信旧回执。界面通知失败单独列为 `notifications:[{code:"W-LISTENER",message}]`，不会把已提交成功伪装成失败；此时不要重试建模，应检查显示并重读现场。

### 5. 按原因恢复，不盲目重试

| 反馈 | 下一步 |
|---|---|
| `E-STALE` | 模型或操作上下文变化；`data.retry:"observe"`。重新读现场、组计划和预演。 |
| `E-CONFLICT` | 支持域内已证明不相容；读 `params.requested/constraints/reason`，修改本次意图。不得擅删用户旧约束。 |
| `E-SOLVE` | 能力不足，不等于无解；保留诊断并报告边界，不翻换选序碰运气。 |
| `E-RANGE / E-PRECOND / E-NOTFOUND / E-LABEL-DUP` | 修正数值、参数数量、路径、重名或动作前提。 |
| `E-UNSUPPORTED` | 能力未实现；换成明确支持的表达，不能声称已完成。 |
| `dof:null / state:undetermined` | 尚未证明，不能当成零自由度。 |
| `state:over` | 存在已证明冗余；不等于内部完全稳定，也不等于无解。 |

失败时 `params.failedAt` 是失败步骤下标。`data.snapshot/document/diagnostics` 描述**最后有效隔离状态**，不是现场，也不是被拒绝候选的可行性证明。失败计划不必撤销现场。来源为 `isolated-sandbox`；版本错误或整组格式错误的反馈来源为 `live`。

## 二、可以直接运行的完整例子

仅用于独立空模型。已有模型应从 `inspect().state.points` 取引用继续，不得为跑例子擅自清空。

```js
const P = window.Poge3D, A = P.agent;
const before = A.inspect();
if (before.state.points.length) throw new Error("此例需要独立空模型");
const O = {path: []};
const step = (action, ...args) => ({action, args});
const line = i => [O, {$from: i}];
const steps = [
  step("draw.start", [3, 0, 0]),
  step("draw.extend", O, [0, 0, 4]),
  step("dim.setLength", line(0), 3),
  step("dim.setLength", line(1), 4),
  step("rel.perpendicular", line(0), line(1)),
  step("muscle.add", {$from: 0}, {$from: 1}),
  step("label.rename", {$from: 1}, "端点")
];
const preview = A.preview(steps);
if (!preview.ok) return preview;
if (preview.data.snapshot.definition.dof !== 0) return preview; // 本例要求相对全约束
const committed = A.apply(steps, {ifRevision: before.revision});
if (!committed.ok) return committed;
return {committed, after: A.inspect()};
```

例子在浏览器中实际验证过：两骨线长 3、4 且垂直，肌线长度由端点得到 5；内部自由度为 0，整体仍有 3 个世界转动自由度。一次撤销移除整批，一次重做恢复。`label.rename` 不要求界面选中点，`draw.start/extend` 不要求先切画线工具；这些命令不改当前 UI 工具或选取。人的手势仍由 UI 工具分流。

## 三、浏览器 Agent 怎么接入

本接口是当前 HTML 页里的原生 JS 接口，不是已部署的 HTTP/MCP 服务。浏览器 Agent 在已确认的标签页内执行：

```js
await page.waitForFunction(() => !!window.Poge3D?.agent?.describe);
return await page.evaluate(() => window.Poge3D.agent.inspect());
// 建模：page.evaluate(({steps,revision}) =>
//   Poge3D.agent.apply(steps,{ifRevision:revision}), {steps,revision});
```

本机已用 Tabbit 安装的 CLI 真实接入。先运行 `diagnose` 确认实例和标签页，再在同一任务中接入；不要猜标签号，不要为接入而刷新有未保存状态的用户页。PowerShell 管道发送含中文的 JS 前设置 `$OutputEncoding=[Text.UTF8Encoding]::new($false)`，避免中文变问号；这次真实使用中已碰到该问题。需要修改时给每次浏览器请求明确的 request-id；若超时或回执丢失，先只读回查，不能换请求号直接重做。

界面、相机、选取、历史和文件管理用 `Poge3D.run(name,...args)`；模型动作优先走 Agent 事务。文件新建/打开不能混入事务。不要用浏览器工具绕过原生接口写对象或存档。

## 四、验证与边界

本轮检查包括返回副本防污染、屏幕上下文一致性、首段标定及撤销/重做、净无变化、视图/选取过期、嵌套引用、冲突原子性、通知异常、等长/等角/距离关系生命周期，以及独立浏览器七步建模和真实鼠标回归。测试入口为 `web/test.mjs`；浏览器脚本为 `web/browser-agent-checks.js`、`web/browser-kernel-checks.js` 和 `web/browser-algebra-checks.js`，只能在独立测试页运行。

已支持域与新接口的严格边界见第五节；**不能由有限测试推称任意场景完备**。一般闭合目标重建、部分混合/移动坐标架、非直角且不等长的径向耦合、完整非线性规范式、柔性多环全局最小移动仍未完成，零位线等角和肌线驱动约束也尚未支持。`solver.complete` 保持 false；无新增非线性迭代、位姿枚举、Jacobian 数值秩判定或页面运行依赖。

## 五、整块关系与有证最小移动

`Poge3D.run("model.normalForm").data`（也在 `inspect().state.normalForm`）返回：

- `affine`：以 `Gᵢⱼ = boneᵢ · boneⱼ` 为共同坐标，长度、等长、兄弟距离及可线性化夹角合并到精确有理行最简式。只在**相同线标签及有限系数的同一仿射行空间**内唯一；不承诺换标签、所有三角恒等式或一般非线性几何等价。
- `residuals`：未线性化的角度乘积、等角乘积、移动母架零位角。空数组也不等于已完成几何实现：Gram 半正定、秩≤3、正长度及定向/分支条件仍在 `realization` 中。
- `radial`：直角距离图、等长固定角距离形成的平方长度块。`blocks[].dimension` 只数该径向块；不能与 `affine.rank` 拼凑成结构 DOF。
- `complete:false`：有理消元不是任意闭环求解器。浮点容差下相容不等于所有有限有理系数精确相等；`affine.inconsistent` 本身不替代生产可行性判定。

径向块按整个连通图归约 `xᵢ=±t+cᵢ`，不枚举树、环长或姿态组合。拖动可由任一成员驱动；不满足正长度区间的指定径向目标明确拒绝。联动失败不再做 24 次二分试探提交。屏幕投影的既有采样/细化另属交互取点，仍保留。

已相对全约束、未被世界方向和零位角锁住的刚体，可显式选择平方位移和目标：

```js
const observed = Poge3D.agent.inspect();
const steps = [{action:"edit.moveRigid", args:[pointRef, targetXYZ,
  {objective:"sum-squared-displacement"}]}];
const preview = Poge3D.agent.preview(steps);
if (!preview.ok) return preview;
// 先核对 data.steps[0].data.certificate 的 scope、objective 和实际位置。
const committed = Poge3D.agent.apply(steps, {ifRevision:observed.revision});
return {committed, after:Poge3D.agent.inspect()};
```

`pointRef` 必须来自当前点列表，且不在原点；目标到原点的距离必须保持不变。接口在所有满足驱动点目标的共同正旋转中，解析求全体点平方位移和最小值，返回 `objectiveValue` 与 `lowerBound`；`rotationUniqueness` 不把平坦/数值不确定的旋转纤维谎报唯一。该目标不是“动点数最少”或“最大位移最小”，所以必须显式选择，**不会替换普通拖动**。柔性多环、世界锁定和其他镜像分支不在该证书内。
