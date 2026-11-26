# Poge3D 调研笔记

## SolidWorks 操作参考

- [SOLIDWORKS 官方：Sketch Relations](https://help.solidworks.com/2025/english/SolidWorks/sldworks/c_Description_of_Sketch_Relations.htm) 将垂直、平行、等长按所选几何对象列为草图关系。此处只借鉴两线选中后提供相关动作；选序、母链与算式遵守本项目原话，不推断 SolidWorks 内核。

- 官方 Box Selection 帮助明确说明，左到右选完全框住的对象，右到左还选穿过边界的对象。Poge3D 当前双向只选框内点。启用穿越选择前需确定是否追加线段，以及线段选入后如何参与移动。[SOLIDWORKS 2024 Box Selection](https://help.solidworks.com/2024/english/SolidWorks/sldworks/c_Box_Selection.htm)
- 官方 Selection Filter 帮助确认可过滤对象类型，F6 切换已设过滤器。当前项目主要在点和母子段之间拾取，尚未引入过滤键。现有旋转、平移、缩放和正视逻辑通过网页测试。访问的部分视图帮助只返回站点框架，键位细节和操作手感尚未进行 SolidWorks 实机逐项对照。[SOLIDWORKS 2024 Selection Filter](https://help.solidworks.com/2024/english/SolidWorks/sldworks/r_Selection_Filter_selection.htm)
- 网页输入采用指针捕获，按下后拖出画布仍可接收同一指针。在取消或丢失捕获时清除预览，松手时提交模型动作。这与 D-29.3 的算力要求一致。[W3C Pointer Events](https://www.w3.org/TR/pointerevents/)

## 独立连点成线

- OCCT `MakeWire` 允许边共享同一顶点，也允许在顶点容差内衔接。断开的边有明确的失败状态。Poge3D 真值仍取点树的算式，独立边引用两个已有点，长度由端点求出。首版设计应分别判断同一端点、母子段已存在、独立边重复、两个身份不同但位置重合。反向选择同一对端点应命中同一条独立边，遍历方向则由边环记录。[OCCT 7.8 MakeWire](https://dev.opencascade.org/doc/occt-7.8.0/refman/html/class_b_rep_builder_a_p_i___make_wire.html)
- 按 D-21 和 D-29，空间相近与合并约束是两件事。选点像素容差、模型共点容差和边环判定容差应各自定义。第一批验证用例应包括反向重试、同点、不同父下同名、端点移动或删除，以及两点算得重合但身份仍独立。是否允许这种零长独立边需由产品规则决定。

## 连线成面

- OCCT `MakeFace` 可对边环要求平面，也可将额外边环作为洞加入。手册说明调用方须保证各环不互相穿越，且共同界定一个区域。CGAL 的 `Polygon_2` 将简单性检测和有向判断分开，有向判断要求环简单。Poge3D 的最小候选流程是从显式选边建立有序闭环，再检查连通、节点度数、共面、有效面积和自交。多环还须验证洞位于外环内部，且各环不接触或穿越。分叉或多个候选环时先提示用户选择。[OCCT MakeFace](https://dev.opencascade.org/doc/refman/html/class_b_rep_builder_a_p_i___make_face.html) · [CGAL Polygon_2 v6.0.1](https://raw.githubusercontent.com/CGAL/cgal/v6.0.1/Polygon/include/CGAL/Polygon_2.h)
- 将候选环投影到它自身平面，随后用稳健的二维方向谓词检查段交叉。近共线的浮点行列式可能给出错误符号。共面、贴边和最小尺寸仍需各自的模型容差。第一批验证可用三角形、凹多边形、蝴蝶结、近共面折线、T 形分叉和带洞区域。网格三角化属于后续显示或计算阶段。[Shewchuk 鲁棒几何谓词](https://www.cs.cmu.edu/~quake/robust.html)

## 圆弧

- OCCT `GC_MakeArcOfCircle` 提供三点、两端点加起始切线等构造，且报告部分退化失败。三点弧需要经过指定中间点，据此确定扫掠方向及长短弧。切线弧以明确给出的起始切向为条件。可先核验草绘平面和共点，再检查共线、近共线以及切线导致无有限圆心的情况。具体手势和默认弧类型仍待产品裁决。[OCCT GC_MakeArcOfCircle](https://dev.opencascade.org/doc/refman/html/class_g_c___make_arc_of_circle.html)
- 可考虑用同一套圆几何数据供预览、拾取和后续面边界调用。预览允许屏幕空间采样，持久化形式待圆弧与点树的依附规则确定。用例应包含同端点、短弧、过半圆、反向拖动、跨越 0° 或 360°、近直线以及端点维持切向。SolidWorks 画弧页目前未核实正文，手势暂以待验证项记录。

以上是本阶段对跨树连边、面和圆弧的资料整理。示例实现只保留相应动作名和未支持状态。
