# Poge3D

轻量的三维骨架建模实验：从母点衍生骨线，用肌线连接已有点，让用户交互与 AI Agent 共用同一个约束内核。

**当前为开发预览，不是通用完备的 CAD 求解器。** 已实现能力、未覆盖范围和验证证据分开说明；不将有限测试通过当作任意场景的数学证明。

## 直接运行

1. 下载或克隆本仓库。
2. 用现代桌面浏览器打开根目录的 `Poge3D.html`。
3. 使用“保存 JSON”保存模型，下次通过“打开”恢复。不要只靠保留标签页保存工作。

页面无外部运行依赖，不需要安装、登录、启动服务或联网。开发工具 Node.js 只用于构建与测试，不是页面运行条件。GitHub Releases 中的 HTML 附件同样可以下载后直接打开。

## 建模与交互

| 操作 | 行为 |
| --- | --- |
| 画骨线（`L`） | 从母点衍生子点；空白画布左键拖出第一条线 |
| 画肌线（`M`） | 连接两个已有点；肌线本身不自动增加驱动约束 |
| 选择（`V`） | 选择点或线；`Ctrl` 多选 |
| 右键高亮线段 | 编辑长度；所选对象的约束可在面板中查看和操作 |
| 双击点 / 骨线 | 分别查看该点基面 / 该骨线零位面；单击不切视角 |
| 中键拖动 / `Ctrl` + 中键拖动 | 旋转 / 平移视图 |
| 滚轮 / `F` | 缩放 / 适合窗口 |
| `Ctrl+Z` / `Ctrl+Y` | 撤销 / 重做 |

画线在经过母点、平行当前屏幕的平面上进行，不强制切到基平面。普通骨线为深青色、肌线更浅；已判定相对完全约束的骨线为纯黑。相对结构稳定与世界姿态固定是两回事。

## 当前内核

- 骨线母树、肌线弦及有符号树路径；长度、角度、平行、垂直、等长关系。
- 同母两子点距离与多角等角组的原生 API。Ctrl 选两条骨线设为基准，再逐对加入目标夹角，最后在左栏一次应用。基准只用于本次空间对齐，不写成固定角尺寸。
- 支持域内的图归约、相对完全度与世界姿态分离、冗余和冲突反馈；失败原子回滚。
- 直角距离及等长固定角距离的整块平方长度归约，不按环长枚举组合。
- 相同标签、同一有限系数仿射行空间的 Gram 有理数规范式；非线性和定向条件保留为显式义务。
- 显式选择平方位移和目标后，受支持刚体共同旋转中的解析最小移动及校验证据；不替换普通拖动。
- 无外部姿态/标架限制的树宽至多2方向网络：双边界角区间消元与反向解析重建，支持可行新目标；不将可重建误报为完全约束。证明与范围见 [数学内核记录第15节](Poge3D_数学内核_普适问题提炼_2026-12-10.md)。
- 用户与 Agent 共用动作注册表、预演、提交、历史和生产约束检查，没有另一套 AI 求解器。

### 尚未完成

- 任意非可消闭合块的新目标重建。
- 一般部分混合 / 移动坐标架，以及非直角且不等长的一般径向耦合。
- 任意非线性等价约束集的完整唯一规范式。
- 柔性多环、世界受限运动及不同装配分支上的全局最小移动。
- 零位线等角与肌线驱动约束。

`solver.complete` 和 `normalForm.complete` 均为 `false`。`E-SOLVE` 表示当前求解覆盖不足，不等于数学无解；`dof:null` 不是零自由度；`over` 也不等于全约束。完整说明见 [生产内核重构记录](生产内核重构记录.md)。

## Agent 原生入口

页面内入口为 `window.Poge3D.agent`，协议 `Poge3D.agent/2`。固定流程：

```text
describe → inspect → preview → apply(steps, {ifRevision}) → inspect
```

以下示例只在独立空模型页执行；不要清空现有模型来运行示例：

```js
(() => {
  const A = window.Poge3D.agent;
  const contract = A.describe(); // 从共享注册表发现参数、单位和 batchable
  const before = A.inspect();
  if (before.state.points.length) throw new Error("请使用独立空模型页");
  if (!contract.actions["draw.start"]?.batchable) throw new Error("能力不可用");
  const steps = [
    {action: "draw.start", args: [[3, 0, 0]]},
    {action: "dim.setLength", args: [[{path: []}, {$from: 0}], 3]}
  ];
  const preview = A.preview(steps);
  if (!preview.ok) return preview;
  const result = A.apply(steps, {ifRevision: before.revision});
  return {result, after: A.inspect()}; // 仍须核对实际端点和本次建模意图
})();
```

默认读取/预演/提交采用精简反馈；`inspect({refs,since})` 支持按需、增量读取，完整诊断显式用 `{detail:"full"}`。协议 /1 调用方若依赖 snapshot/document，需迁移到显式 full；`run/snapshot` 入口不变。

位置为模型单位，角度传弧度；引用来自现场或前一步真实结果，不猜自动命名。版本过期须重新读取；失败先读反馈，不盲目重试。完整流程、错误恢复及浏览器接入见 [Agent 操作流](Poge3D_Agent操作流.md)。这不是已部署的 HTTP/MCP 服务，也不依赖特定 AI 供应商。

## 源码与开发

当前生产路径：

```text
Poge3D.html                 生成的独立 HTML 交付
web/engine.js               几何、约束、事务与共享 API
web/ui.js                   Canvas 交互与显示
web/shell.html              页面结构、AI 调用规范与许可证
web/style.css               页面样式
web/build.mjs               单文件构建与脚本语法检查
web/test.mjs                自动验收总入口
web/*checks*                内核、交互、反例及 Agent 验证
web/fixtures/               回归模型
```

开发使用 **Node.js 24**，无需 `npm install`：

```sh
node web/build.mjs
node web/test.mjs
git diff --check
```

请修改源码后重新生成 HTML，不要仅修改交付文件。提交前还应使用 `git diff --exit-code -- Poge3D.html` 核对产物同步。本次发布不附带 GitHub Actions 配置；上述命令为本地验证入口。

2026-12-11 本地重新核验：**304 项通过、0 失败、0 跳过**。全域完备性独立门禁仍有2项失败，不混入通过数。自动测试不代替浏览器鼠标验收或通用完备性证明。独立浏览器脚本为 `web/browser-agent-checks.js`、`web/browser-kernel-checks.js`、`web/browser-algebra-checks.js`、`web/browser-sphere-checks.js`；它们依赖浏览器 Agent 的 `page` 上下文，不是直接用 Node 执行的脚本，且只能用于独立测试页。

### 历史材料与贡献

`review_v10_3/`、早期手稿和旧核查文档属于历史参考，不是并行生产内核，也不代表当前能力。当前事实以生产源码、共享注册表、自动验收及上述两份现行说明为准；保留历史用于追溯，不为整理而改写 Git 历史。

贡献前请阅读 [AGENTS.md](AGENTS.md)。问题反馈请提供浏览器版本、最小重现步骤、期望与实际结果、可分享的模型 JSON 和错误反馈，并移除私密信息。改动应补充独立几何反例及修复后的不同场景复核；不得用位姿枚举、非线性迭代或当前位形 Jacobian 数值秩冒充缺失的数学证明，不引入另一套 AI 求解器。

## 开源协议

Copyright (C) 2026 KN-1998。项目采用 **GNU General Public License v3.0 or later**，SPDX 标识为 **`GPL-3.0-or-later`**。许可证全文见 [LICENSE](LICENSE)。这是强 copyleft 协议，不采用宽松许可，也不另加与 GPL 冲突的限制。

- 可以使用、学习、修改和商用，也可以收费分发。
- 向他人分发本程序或其受 GPL 覆盖的修改 / 衍生版本时，须按 GPL 保留相应自由，保留版权和许可声明，标明修改，并按许可证要求提供对应源码和构建材料；不能将这些受覆盖的版本改成闭源专有软件分发。
- 私下修改、不对外分发，并不因此要求公开发布源码。GPL 不等于“任何使用都必须开源”，也不要求把源码公开给全世界而不是提供给有权获取的接收者。
- 仅使用软件生成的模型、JSON 或图像，不会仅因使用本工具就自动适用 GPL；若输出含受许可保护的程序代码，则另当别论。
- 此处选择 GPL，而非带远程网络交互条款的 AGPL。后续若开发托管服务，需要单独审视许可与分发方式，不能声称现有 GPL 已覆盖所有服务端公开源码义务。

单文件 HTML 内嵌许可声明和完整 GPL 文本，独立分发时仍保留许可。对应的首选修改源码及构建脚本位于本仓库；发行附件应与同一标签的源码一起提供。外部依赖仍遵循各自许可证。上述为使用提示，以英文 GPL 全文为准。

参考 GNU 项目 GPLv3 文本与 [Blender 官方源码许可说明](https://github.com/blender/blender#license)：Blender 整体采用 GPLv3；本项目明确选择 v3 或后续版本。项目之间没有隶属或代码来源关系。

## 本轮架构决定（2026-12-08）

缓存递推精化与闲时提高数学精度按用户最新要求暂缓。CGAL 借鉴范围、根坐标架尚未贯通的边界及 RAG 分层设计见 [调研与接口精简记录](Poge3D_调研笔记.md)。不引入页面运行依赖或自动上传模型。
