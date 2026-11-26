"""区块 4 的会话纯函数；这些状态不进入模型文件或撤销栈。"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Literal

from .errors import require
from .model import Model


@dataclass
class InteractionConfig:
    """G-17 检索初值；全部可配置，不能在交互代码里硬编码。"""

    pick_tolerance_px: float = 2.0  # 实测前未核对
    keymap: dict[str, str] = field(default_factory=lambda: {
        "filterEdge": "E",
        "filterFace": "X",
        "filterVertex": "V",
        "filterBar": "F5",
        "filterToggle": "F6",
        "cycleSelection": "Tab",
        "undo": "Ctrl+Z",
        "redo": "Ctrl+Y",
    })
    verified_against_solidworks: bool = False


@dataclass
class Session:
    """只含动作清单 §2 已定义的会话状态。"""

    tool: Literal["draw", "select"] = "draw"
    selection: list[dict[str, Any]] = field(default_factory=list)
    view: dict[str, Any] = field(default_factory=lambda: {"mode": "3d", "camera": None})
    display: dict[str, bool] = field(default_factory=lambda: {"zeroLine": True, "rightAngle": True})
    prompt: dict[str, Any] | None = None
    config: InteractionConfig = field(default_factory=InteractionConfig)

    def clear(self) -> None:
        self.selection.clear()

    def set(self, ref: dict[str, Any]) -> None:
        """S1：只选所指对象，不展开子树。"""
        self.selection = [ref]

    def toggle(self, ref: dict[str, Any]) -> None:
        """S2：有序多选；再次点同一对象即移出，保持其余顺序。"""
        if ref in self.selection:
            self.selection.remove(ref)
        else:
            self.selection.append(ref)

    def select_subtree(self, model: Model, point_id: int) -> None:
        """S4：仅用户手势调用此展开；Agent 要动整体必须显式给全选集。"""
        self.selection = [
            {"t": "point", "ref": model.point_ref(item)}
            for item in model.descendants(point_id)
        ]

    def set_display(self, name: Literal["zeroLine", "rightAngle"], visible: bool) -> None:
        self.display[name] = visible

    def marker_pickable(self, name: Literal["zeroLine", "rightAngle"]) -> bool:
        """D-29.2：隐藏即不可拾取；恢复显示由相关对象右键触发开关。"""
        return self.display[name]


def selection_roots(model: Model, ordered_point_ids: list[int]) -> list[int]:
    """G-30：祖先已选时，后代只随动，不重复生成写计划。"""
    selected = set(ordered_point_ids)
    output: list[int] = []
    seen: set[int] = set()
    for point_id in ordered_point_ids:
        model.require_node(point_id)
        if point_id in seen:
            continue
        seen.add(point_id)
        if not any(ancestor in selected for ancestor in model.ancestors(point_id)):
            output.append(point_id)
    return output
