# Poge3D 工程与建模 Agent 规范

- 先读用户原话和本项目 `Poge3D_Agent操作流.md`；不得用惯常 CAD 假设替代用户定义。
- 生产源码在 `web/engine.js`、`web/ui.js`、`web/shell.html`、`web/style.css`。`Poge3D.html` 是生成的单文件交付，不要只修改产物。
- 统一入口：`window.Poge3D.agent`。固定流程：`describe → inspect → preview → apply(steps,{ifRevision}) → inspect`。动作参数和 batchable 从共享注册表查询。
- 协议 /2 默认精简反馈；describe 首次缓存，inspect({refs,since}) 按需增量读取。mode=snapshot/delta/unchanged，reset 时替换缓存；详细排错显式 detail:"full"，不默认搬运日志。
- 明确引用和参数即可操作，不模拟选取，不直接写内部模型/存档。批量使用结果引用，不猜自动命名。现场版本含视图、画布尺寸、选取等上下文；版本过期重新读取。
- 不刷新、不清空用户未保存模型。浏览器回归只能用新建独立测试页；回执不明先只读核对再决定是否重试。
- 失败看 `code/params.failedAt/data.steps/data.diagnostics`。失败反馈可能是隔离副本最后有效状态，不是当前现场。`E-SOLVE` 不等于无解；`dof:null` 不等于零；`over` 不等于全约束。
- 相对结构完全度与世界姿态分离；全约束骨线纯黑。不得用 Jacobian 数值秩、非线性迭代或位姿组合枚举冒充缺失证明；未实现范围如实保留。
- 每轮先运行 `node web/build.mjs`、`node web/test.mjs`、`git diff --check`；修复后增加不同场景第二轮复核。浏览器脚本 `web/browser-agent-checks.js` 验原生操作，`web/browser-kernel-checks.js` 验鼠标交互。
- 不增加另一套 AI 求解器/能力表，不保留废弃分支或不可达补丁；保持无外部页面运行依赖的独立 HTML。
- Git 只暂存本轮明确文件。不得恢复、暂存或提交用户原有删除和无关归档；用户已指定 main 为主代码。

- 2026-12-08 最新决定：缓存渐进精化/静止后提高精度暂缓，仅记录研究方向；当前 Number 几何不冒称任意精度。根派生标架已统一观测与坐标轴显示，但求值器仍用 seedFrame/默认数值承载标架，不能冒称已全面贯通。

- 2026-12-09 用户决定：不采用“图分解后接通用精确实代数消元、实根隔离和符号分支”的重型后端。不能以现有漏判为由再次默认推荐或引入该路线；此决定不扩大为禁用现有轻量 BigInt 有理行约简、解析求交或普通开平方。保留失败要求，不堆图形特例冒充完备，也不在没有证明时宣称轻量完备算法已存在或不可能存在。
