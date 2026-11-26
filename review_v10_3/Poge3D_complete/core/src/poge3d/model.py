"""稳定层数据模型：只保存相对算式，不保存 XYZ 或标架。

这里刻意没有 rootPose、相机、选取、显示开关和缓存字段。它们要么由
A1OA2/首个非退化零位面重建，要么只是会话状态，不能污染模型真值。
"""

from __future__ import annotations

import json
import math
from dataclasses import dataclass, field
from typing import Any, Literal

from .errors import PogeError, require
from .geometry import EPS, normalize_b

Slot = Literal["r", "a", "b"]
ParamKind = Literal["free", "dim", "derived"]


@dataclass
class Param:
    """三态参数：free/dim 有数值；derived 只有驱动关系，绝不另存数值。"""

    kind: ParamKind
    value: float | None = None
    by: int | None = None

    def __post_init__(self) -> None:
        if self.kind == "derived":
            require(self.by is not None and self.value is None, "E-PRECOND", reason="derived-needs-by")
        else:
            require(self.value is not None and math.isfinite(self.value), "E-RANGE", got=self.value)
            require(self.by is None, "E-PRECOND", reason="numeric-param-cannot-have-driver")
            if self.value == 0.0:
                self.value = 0.0

    @classmethod
    def free(cls, value: float) -> "Param":
        return cls("free", float(value))

    @classmethod
    def dim(cls, value: float) -> "Param":
        return cls("dim", float(value))

    @classmethod
    def derived(cls, by: int) -> "Param":
        return cls("derived", by=by)

    def to_dict(self) -> dict[str, Any]:
        if self.kind == "derived":
            return {"k": "derived", "by": self.by}
        return {"k": self.kind, "v": self.value}

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "Param":
        return cls(data["k"], data.get("v"), data.get("by"))


@dataclass
class Node:
    """一个点只拥有母点指针和本级三元组。

    auto_label 是树路径使用的自动生成名；label 只是可手改的显示名。
    分开保存是 D-27.9「改名不影响树路径与指认」的必要实现，不是新几何量。
    """

    id: int
    parent: int
    r: Param
    a: Param
    b: Param
    basis: Literal["chain", "root"] = "chain"
    issued: int = 0
    label: str = ""
    auto_label: str = ""

    def param(self, slot: Slot) -> Param:
        return getattr(self, slot)

    def set_param(self, slot: Slot, value: Param) -> None:
        setattr(self, slot, value)

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "parent": self.parent,
            "r": self.r.to_dict(),
            "a": self.a.to_dict(),
            "b": self.b.to_dict(),
            "basis": self.basis,
            "issued": self.issued,
            "label": self.label,
            "autoLabel": self.auto_label,
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "Node":
        return cls(
            id=data["id"],
            parent=data["parent"],
            r=Param.from_dict(data["r"]),
            a=Param.from_dict(data["a"]),
            b=Param.from_dict(data["b"]),
            basis=data.get("basis", "chain"),
            issued=data["issued"],
            label=data["label"],
            auto_label=data.get("autoLabel", data["label"]),
        )


@dataclass
class Constraint:
    """约束的规范内部形。

    kind 是本质算子名，而不是另一套 UI 标注分类。sibDist 与 sibAngle 都
    编译为 kind='gamma'：角标注用 value，距离标注在 expression 中保留余弦定理输入。
    expression 保存闭式算式引用和最近分支所需的参考参数；它不是缓存坐标。
    """

    id: int
    kind: str
    refs: list[int]
    value: float | None = None
    writes: list[dict[str, Any]] = field(default_factory=list)
    anchor: tuple[float, float, float] | None = None
    branch: int | None = None
    expression: dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        out: dict[str, Any] = {
            "id": self.id,
            "kind": self.kind,
            "refs": list(self.refs),
            "writes": sorted(self.writes, key=lambda item: (item["node"], item["slot"])),
            "expression": self.expression,
        }
        if self.value is not None:
            out["value"] = self.value
        if self.anchor is not None:
            out["anchor"] = list(self.anchor)
        if self.branch is not None:
            out["branch"] = self.branch
        return out

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "Constraint":
        return cls(
            id=data["id"],
            kind=data["kind"],
            refs=list(data["refs"]),
            value=data.get("value"),
            writes=list(data.get("writes", [])),
            anchor=tuple(data["anchor"]) if data.get("anchor") is not None else None,
            branch=data.get("branch"),
            expression=dict(data.get("expression", {})),
        )


def depth_letter(depth: int) -> str:
    """A…Z、AA…；I 与 O 保留，不跳过。根不使用此函数。"""
    require(depth >= 1, "E-PRECOND", depth=depth)
    result = ""
    value = depth
    while value:
        value, remainder = divmod(value - 1, 26)
        result = chr(ord("A") + remainder) + result
    return result


class Model:
    """可序列化的模型；运行时缓存由 Engine 另行持有。"""

    def __init__(self) -> None:
        self.nodes: dict[int, Node] = {}
        self.constraints: dict[int, Constraint] = {}
        self.edges: set[tuple[int, int]] = set()
        self.edge_style: dict[tuple[int, int], Literal["bright", "dark"]] = {}
        self.arcs: list[dict[str, Any]] = []  # G-06 占位；本库不创建弧。
        self.unit: float = 1.0
        self.next_node_id: int = 0
        self.next_constraint_id: int = 1

    @classmethod
    def with_root(cls) -> "Model":
        model = cls()
        model.init_root()
        return model

    @property
    def empty(self) -> bool:
        return not self.nodes

    def init_root(self) -> int:
        """P1 的根命令；只建 O，不创建或持久化根姿态字段。"""
        require(self.empty, "E-PRECOND", need="empty-model", got="root-exists")
        self.nodes[0] = Node(
            id=0,
            parent=0,
            r=Param.free(0.0),
            a=Param.free(0.0),
            b=Param.free(0.0),
            basis="root",
            label="O",
            auto_label="O",
        )
        self.next_node_id = 1
        return 0

    def require_node(self, node_id: int) -> Node:
        if node_id not in self.nodes:
            raise PogeError("E-NOTFOUND", ref=node_id)
        return self.nodes[node_id]

    def children(self, node_id: int) -> list[int]:
        return sorted(node.id for node in self.nodes.values() if node.parent == node_id and node.id != 0)

    def depth(self, node_id: int) -> int:
        depth = 0
        current = self.require_node(node_id)
        while current.id != 0:
            depth += 1
            current = self.require_node(current.parent)
        return depth

    def descendants(self, node_id: int, *, include_self: bool = True) -> list[int]:
        """前序返回子树；同一层按不可变 ID 排序，保证确定性。"""
        self.require_node(node_id)
        output: list[int] = [node_id] if include_self else []
        for child in self.children(node_id):
            output.extend(self.descendants(child, include_self=True))
        return output

    def ancestors(self, node_id: int, *, include_self: bool = False) -> list[int]:
        current = node_id if include_self else self.require_node(node_id).parent
        output: list[int] = []
        while current != 0:
            output.append(current)
            current = self.require_node(current).parent
        return output

    def _issue_label(self, parent: int) -> str:
        parent_node = self.require_node(parent)
        number = parent_node.issued + 1
        letter = depth_letter(self.depth(parent) + 1)
        existing = {child.auto_label for child in self.nodes.values() if child.parent == parent}
        while f"{letter}{number}" in existing:
            number += 1
        parent_node.issued = number
        return f"{letter}{number}"

    def add_point(
        self,
        parent: int,
        r: float,
        a: float,
        b: float,
        *,
        states: tuple[ParamKind, ParamKind, ParamKind] = ("free", "free", "free"),
    ) -> int:
        """唯一的新点入口：树只向外生长，不能在任意两代之间插点。"""
        self.require_node(parent)
        require(math.isfinite(r) and r >= EPS, "E-RANGE", slot="r", min=EPS, got=r)
        require(math.isfinite(a) and -EPS <= a <= math.pi + EPS, "E-RANGE", slot="a", min=0, max=math.pi, got=a)
        a = min(math.pi, max(0.0, a))
        node_id = self.next_node_id
        auto_label = self._issue_label(parent)
        params = [Param(kind, value) for kind, value in zip(states, (r, a, normalize_b(b)), strict=True)]
        self.nodes[node_id] = Node(
            id=node_id,
            parent=parent,
            r=params[0],
            a=params[1],
            b=params[2],
            basis="chain",
            label=auto_label,
            auto_label=auto_label,
        )
        self.next_node_id += 1
        return node_id

    def point_path(self, node_id: int) -> list[str]:
        """PointRef 只使用自动路径名，手改显示标签不会破坏指认。"""
        self.require_node(node_id)
        if node_id == 0:
            return []
        return [*self.point_path(self.require_node(node_id).parent), self.require_node(node_id).auto_label]

    def point_ref(self, node_id: int) -> dict[str, list[str]]:
        return {"path": self.point_path(node_id)}

    def resolve_point(self, ref: dict[str, list[str]]) -> int:
        """结构化完整路径解析；不解析手改标签，也不接受省略路径。"""
        require(isinstance(ref, dict) and isinstance(ref.get("path"), list), "E-NOTFOUND", ref=ref)
        current = 0
        for component in ref["path"]:
            matches = [
                child
                for child in self.children(current)
                if self.nodes[child].auto_label == component
            ]
            if len(matches) != 1:
                raise PogeError("E-NOTFOUND", ref=ref)
            current = matches[0]
        if current == 0 and ref["path"]:
            raise PogeError("E-NOTFOUND", ref=ref)
        return current

    def rename(self, node_id: int, label: str) -> None:
        """只改显示名；auto_label、ID、树路径均不变。"""
        node = self.require_node(node_id)
        require(node_id != 0, "E-PRECOND", reason="root-name-is-fixed")
        require(bool(label), "E-PRECOND", reason="empty-label")
        if any(
            sibling.parent == node.parent and sibling.id != node_id and sibling.label == label
            for sibling in self.nodes.values()
        ):
            raise PogeError("E-LABEL-DUP", label=label)
        node.label = label

    def add_edge(self, first: int, second: int) -> tuple[int, int]:
        """跨树边只是显示/引用关系；长度始终是求值输出。"""
        self.require_node(first)
        self.require_node(second)
        require(first != second, "E-PRECOND", reason="same-point")
        require(second not in self.ancestors(first, include_self=True) and first not in self.ancestors(second, include_self=True), "E-PRECOND", reason="parent-edge-already-implicit")
        edge = tuple(sorted((first, second)))
        if edge in self.edges:
            raise PogeError("E-EXISTS", p=first, q=second)
        self.edges.add(edge)
        return edge

    def remove_edge(self, first: int, second: int) -> None:
        edge = tuple(sorted((first, second)))
        if edge not in self.edges:
            raise PogeError("E-NOTFOUND", ref=edge)
        self.edges.remove(edge)
        self.edge_style.pop(edge, None)

    def add_constraint(self, constraint: Constraint) -> Constraint:
        """写槽在加入前统一检查；相同驱动的幂等由具体本质算子处理。"""
        for write in constraint.writes:
            owner = self.driver_of(write["node"], write["slot"])
            if owner is not None and owner != constraint.id:
                raise PogeError("E-DRIVEN-CONFLICT", node=write["node"], slot=write["slot"], by=owner)
        self.constraints[constraint.id] = constraint
        self.next_constraint_id = max(self.next_constraint_id, constraint.id + 1)
        return constraint

    def new_constraint_id(self) -> int:
        value = self.next_constraint_id
        self.next_constraint_id += 1
        return value

    def driver_of(self, node_id: int, slot: Slot) -> int | None:
        """每槽至多一个主动驱动者；从动关系不写 writes。"""
        for relation_id in sorted(self.constraints):
            relation = self.constraints[relation_id]
            if any(write["node"] == node_id and write["slot"] == slot for write in relation.writes):
                return relation_id
        return None

    def is_fixed(self, node_id: int) -> bool:
        return any(relation.kind == "fix" and relation.refs[0] == node_id for relation in self.constraints.values())

    def to_dict(self) -> dict[str, Any]:
        """键序由 json(sort_keys=True) 固定；集合全部转有序列表。"""
        return {
            "nodes": [self.nodes[key].to_dict() for key in sorted(self.nodes)],
            "constraints": [self.constraints[key].to_dict() for key in sorted(self.constraints)],
            "edges": [list(edge) for edge in sorted(self.edges)],
            "edgeStyle": [
                {"parent": edge[0], "child": edge[1], "style": self.edge_style[edge]}
                for edge in sorted(self.edge_style)
            ],
            "arcs": list(self.arcs),
            "unit": self.unit,
            "nextNodeId": self.next_node_id,
            "nextConstraintId": self.next_constraint_id,
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "Model":
        model = cls()
        model.nodes = {item["id"]: Node.from_dict(item) for item in data["nodes"]}
        model.constraints = {item["id"]: Constraint.from_dict(item) for item in data["constraints"]}
        model.edges = {tuple(edge) for edge in data.get("edges", [])}
        model.edge_style = {
            (item["parent"], item["child"]): item["style"] for item in data.get("edgeStyle", [])
        }
        model.arcs = list(data.get("arcs", []))
        model.unit = data.get("unit", 1.0)
        model.next_node_id = data.get("nextNodeId", max(model.nodes, default=-1) + 1)
        model.next_constraint_id = data.get("nextConstraintId", max(model.constraints, default=0) + 1)
        return model

    def replace_with(self, other: "Model") -> None:
        """事务回滚/撤销使用完整稳定层快照，缓存随后全部失效。"""
        restored = self.from_dict(other.to_dict())
        self.__dict__.update(restored.__dict__)

    def dumps(self) -> str:
        """规范 JSON：有限数字、最短往返、无 -0、逐字节稳定。"""
        return json.dumps(
            _clean_json(self.to_dict()),
            ensure_ascii=False,
            allow_nan=False,
            sort_keys=True,
            separators=(",", ":"),
        )

    @classmethod
    def loads(cls, text: str) -> "Model":
        return cls.from_dict(json.loads(text))


def _clean_json(value: Any) -> Any:
    """递归规范数字；禁止 NaN/Infinity，-0 统一成 0。"""
    if isinstance(value, float):
        if not math.isfinite(value):
            raise PogeError("E-RANGE", got=value)
        return 0.0 if value == 0.0 else value
    if isinstance(value, dict):
        return {key: _clean_json(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [_clean_json(item) for item in value]
    return value
