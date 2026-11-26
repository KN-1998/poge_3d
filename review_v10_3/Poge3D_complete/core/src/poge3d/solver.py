"""确定性闭式求值器；相对算式是真值，缓存仅为可重建输出。"""
from __future__ import annotations

import math
from contextlib import contextmanager
from dataclasses import dataclass

import numpy as np

from .errors import PogeError, require
from .geometry import (
    EPS, cone_direction, frame_l, gamma_from_distance, inverse,
    parallel_direction, project_perpendicular, unit, vec,
)
from .model import Constraint, Model, Slot


@dataclass
class Cache:
    p: np.ndarray
    F: np.ndarray


class Evaluator:
    """按参数、标架、位置的实际依赖闭式求值，检测真循环，不做迭代。"""
    def __init__(self, model: Model) -> None:
        self.model = model
        self.cache: dict[int, Cache] = {}
        self._frames: dict[int, np.ndarray] = {}
        self._positions: dict[int, np.ndarray] = {}
        self._values: dict[int, dict[str, float]] = {}
        self._active: list[tuple] = []

    def invalidate(self) -> None:
        self.cache.clear()
        self._frames.clear()
        self._positions.clear()
        self._values.clear()
        self._active.clear()

    @contextmanager
    def _computing(self, key: tuple):
        if key in self._active:
            start = self._active.index(key)
            raise PogeError("E-CYCLE", path=[list(item) for item in [*self._active[start:], key]])
        self._active.append(key)
        try:
            yield
        finally:
            self._active.pop()

    def evaluate_all(self) -> dict[int, Cache]:
        for node_id in sorted(self.model.nodes):
            self.evaluate_node(node_id)
        return self.cache

    def evaluate_node(self, node_id: int) -> Cache:
        if node_id not in self.cache:
            if node_id == 0:
                root = self.model.require_node(0)
                require(all(root.param(slot).kind == "free" and root.param(slot).value == 0.0
                            for slot in ("r", "a", "b")), "E-ROOT", reason="immutable-origin")
            self.cache[node_id] = Cache(p=self.position(node_id), F=self.frame(node_id))
        return self.cache[node_id]

    def frame(self, node_id: int) -> np.ndarray:
        if node_id not in self._frames:
            node = self.model.require_node(node_id)
            with self._computing(("frame", node_id)):
                self._frames[node_id] = (np.eye(3) if node_id == 0 else
                    self.frame(node.parent) @ frame_l(self.value(node_id, "a"), self.value(node_id, "b")))
        return self._frames[node_id]

    def position(self, node_id: int) -> np.ndarray:
        if node_id not in self._positions:
            node = self.model.require_node(node_id)
            with self._computing(("position", node_id)):
                self._positions[node_id] = (np.zeros(3) if node_id == 0 else
                    self.position(node.parent) + self.value(node_id, "r") * self.frame(node_id)[:, 2])
        return self._positions[node_id]

    def value(self, node_id: int, slot: Slot) -> float:
        values = self._values.setdefault(node_id, {})
        if slot in values:
            return values[slot]
        node = self.model.require_node(node_id)
        with self._computing(("value", node_id, slot)):
            if node_id == 0:
                values[slot] = 0.0
            elif node.param(slot).kind != "derived":
                values[slot] = self._checked(node_id, slot, float(node.param(slot).value))
            else:
                relation = self.model.constraints.get(node.param(slot).by)
                if relation is None:
                    raise PogeError("E-NOTFOUND", ref=node.param(slot).by)
                with self._computing(("relation", relation.id)):
                    solved = self._solve_relation(relation, node_id)
                # 联合解只能缓存本关系真正拥有的槽，不覆盖其他驱动者。
                for solved_slot, result in solved.items():
                    param = node.param(solved_slot)
                    if param.kind == "derived" and param.by == relation.id:
                        values[solved_slot] = self._checked(node_id, solved_slot, result)
                require(slot in values, "E-PRECOND", node=node_id, slot=slot, by=relation.id)
        return values[slot]

    @staticmethod
    def _checked(node_id: int, slot: Slot, value: float) -> float:
        require(math.isfinite(value), "E-RANGE", node=node_id, slot=slot, got=value)
        if slot == "r":
            require(value >= EPS, "E-RANGE", node=node_id, slot=slot, min=EPS, got=value)
        elif slot == "a":
            require(0.0 <= value <= math.pi, "E-RANGE", node=node_id, slot=slot, got=value)
        return value

    def triple(self, node_id: int) -> tuple[float, float, float]:
        return tuple(self.value(node_id, slot) for slot in ("r", "a", "b"))

    def _solve_relation(self, relation: Constraint, node_id: int) -> dict[str, float]:
        if relation.kind == "equal":
            return {"r": self.value(relation.refs[1], "r")}
        if relation.kind == "gamma":
            return self._solve_gamma(relation)
        if relation.kind in ("parallel", "perp"):
            return self._solve_direction(relation)
        if relation.kind == "coincide":
            return self._solve_coincide(relation)
        if relation.kind == "fix":
            return self._solve_fix(relation)
        raise PogeError("E-UNSUPPORTED", node=node_id, kind=relation.kind)

    def _solve_gamma(self, relation: Constraint) -> dict[str, float]:
        target, base = relation.refs
        base_axis = frame_l(self.value(base, "a"), self.value(base, "b"))[:, 2]
        ref_a, ref_b = relation.expression["reference"]
        gamma_expression = relation.expression.get("gamma")
        gamma = (gamma_from_distance(self.value(base, "r"), self.value(target, "r"), gamma_expression["distance"])
                 if gamma_expression is not None else float(relation.value))
        direction = cone_direction(base_axis, frame_l(ref_a, ref_b)[:, 2], gamma,
                                   fallback_x=np.array([1., 0., 0.]), fallback_y=np.array([0., 1., 0.]))
        _, a, b = inverse(np.eye(3), np.zeros(3), direction, previous_b=ref_b)
        return {"a": a, "b": b}

    def _solve_direction(self, relation: Constraint) -> dict[str, float]:
        target, base = relation.refs
        parent_frame = self.frame(self.model.require_node(target).parent)
        base_direction = self.frame(base)[:, 2]
        ref_a, ref_b = relation.expression["reference"]
        reference_world = parent_frame @ frame_l(ref_a, ref_b)[:, 2]
        direction_world = (parallel_direction(reference_world, base_direction) if relation.kind == "parallel"
                           else project_perpendicular(reference_world, base_direction))
        # inverse 接受世界坐标，不能把方向预先转成局部后再重复转换。
        _, a, b = inverse(parent_frame, np.zeros(3), direction_world, previous_b=ref_b)
        return {"a": a, "b": b}

    def _solve_coincide(self, relation: Constraint) -> dict[str, float]:
        target, anchor = relation.refs
        parent = self.model.require_node(target).parent
        r, a, b = inverse(self.frame(parent), self.position(parent), self.position(anchor),
                          previous_b=relation.expression.get("reference_b", 0.0))
        return {"r": r, "a": a, "b": b}

    def _solve_fix(self, relation: Constraint) -> dict[str, float]:
        target = relation.refs[0]
        parent = self.model.require_node(target).parent
        ar, aa, ab = relation.anchor
        anchor_position = ar * (self.frame(0) @ frame_l(aa, ab)[:, 2])
        r, a, b = inverse(self.frame(parent), self.position(parent), anchor_position,
                          previous_b=relation.expression.get("reference_b", 0.0))
        return {"r": r, "a": a, "b": b}


def _axis(vector: np.ndarray) -> np.ndarray:
    # 根基轴只与方向有关；合法的最小半径 EPS 也必须能归一化。
    vector = vec(vector)
    length = float(np.linalg.norm(vector))
    require(math.isfinite(length) and length > 0.0, "E-DEGENERATE", reason="zero-root-axis")
    return vector / length


def _triad(first: np.ndarray, second: np.ndarray) -> np.ndarray:
    """由同一平面内的两个非共线向量构造右手标架。"""
    x = _axis(first)
    second = _axis(second)
    y = unit(second - x * float(x @ second))
    z = np.cross(x, y)
    return np.column_stack((x, y, z))


def reconstruct_root_frame(model: Model, evaluator: Evaluator,
                           world_positions: dict[int, np.ndarray] | None = None) -> np.ndarray:
    """D-27.1：x 沿 OA1，z 沿 A1OA2 法向；返回指定空间内的根基轴。

    内部计算空间以 I 为参考，不持久化 rootPose。这里重建几何基轴，
    不是求两套坐标空间之间的配准旋转；退化则顺延自然零位面。
    """
    evaluator.evaluate_all()
    world = ({node_id: cache.p for node_id, cache in evaluator.cache.items()}
             if world_positions is None else world_positions)
    origin = vec(world[0])
    root_children = model.children(0)
    for index, first in enumerate(root_children):
        for second in root_children[index + 1:]:
            one, two = vec(world[first]) - origin, vec(world[second]) - origin
            if np.linalg.norm(np.cross(_axis(one), _axis(two))) > EPS:
                return _triad(one, two)
    for node_id in sorted(model.nodes, key=lambda item: (model.depth(item), item)):
        if node_id == 0:
            continue
        node = model.require_node(node_id)
        if node.parent == 0:
            continue
        grandparent = model.require_node(node.parent).parent
        one = vec(world[node.parent]) - vec(world[grandparent])
        two = vec(world[node_id]) - vec(world[node.parent])
        if np.linalg.norm(np.cross(_axis(one), _axis(two))) > EPS:
            return _triad(one, two)
    raise PogeError("E-DEGENERATE", kind="root-pose", reason="no-nondegenerate-zero-plane")
