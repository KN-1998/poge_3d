"""无头命令核心：所有改模型的操作都在同一事务语义下执行。

用户手势与 Agent API 最终都调用这里的方法。核心不知道菜单、鼠标或相机，
因此不会出现「网页一套语义、Agent 另一套语义」。
"""

from __future__ import annotations

import math
from collections.abc import Callable
from contextlib import contextmanager
from dataclasses import dataclass
from typing import Any

import numpy as np

from .errors import PogeError, require
from .geometry import ANGLE_TOL, EPS, LENGTH_TOL, TAU, frame_l, gamma_from_distance, inverse
from .model import Constraint, Model, Node, Param, Slot
from .solver import Evaluator


@dataclass
class HistoryEntry:
    action: str
    before: str
    after: str


class Core:
    """模型、求值器和事务历史的组合；不包含任何网页技术选型。"""

    def __init__(self, model: Model | None = None) -> None:
        self.model = model or Model()
        self.evaluator = Evaluator(self.model)
        self._undo: list[HistoryEntry] = []
        self._redo: list[HistoryEntry] = []

    @contextmanager
    def atomic(self):
        """失败时连发号器一起回滚；缓存不是真值，直接全部作废。"""
        snapshot = self.model.dumps()
        try:
            yield
            # 提交前验证所有依赖者，防止成功提交无法求值的模型。
            self.evaluator.invalidate()
            self.evaluator.evaluate_all()
        except Exception:
            self.model.replace_with(Model.loads(snapshot))
            self.evaluator.invalidate()
            raise

    def perform(self, action: str, operation: Callable[[], Any]) -> dict[str, Any]:
        """一个动作=一个事务=一个撤销步；无变化的动作不制造历史。"""
        before = self.model.dumps()
        with self.atomic():
            data = operation()
        after = self.model.dumps()
        if before != after:
            self._undo.append(HistoryEntry(action, before, after))
            self._redo.clear()
        return {"ok": True, "data": data, "effects": ["model", "cache"] if before != after else []}

    def undo(self) -> dict[str, Any]:
        require(bool(self._undo), "E-PRECOND", need="undo-history", got="empty")
        entry = self._undo.pop()
        self._redo.append(entry)
        self.model.replace_with(Model.loads(entry.before))
        self.evaluator.invalidate()
        return {"ok": True, "data": {"action": entry.action}, "effects": ["model", "cache"]}

    def redo(self) -> dict[str, Any]:
        require(bool(self._redo), "E-PRECOND", need="redo-history", got="empty")
        entry = self._redo.pop()
        self._undo.append(entry)
        self.model.replace_with(Model.loads(entry.after))
        self.evaluator.invalidate()
        return {"ok": True, "data": {"action": entry.action}, "effects": ["model", "cache"]}

    # ------------------------------------------------------------------ 绘制与基本结构

    def init_root(self) -> int:
        with self.atomic():
            result = self.model.init_root()
            self.evaluator.invalidate()
            return result

    def add_point(self, parent: int, r: float, a: float, b: float) -> int:
        with self.atomic():
            result = self.model.add_point(parent, r, a, b)
            self.evaluator.invalidate()
            return result

    def draw_start(self, end_world: Any) -> int:
        """P1：建根并画首线；屏幕→世界的求交属于调用层，核心只收三维落点。"""
        with self.atomic():
            if self.model.empty:
                self.model.init_root()
            require(len(self.model.nodes) == 1, "E-PRECOND", need="empty-model", got="nonempty")
            r, a, b = inverse(np.eye(3), np.zeros(3), end_world)
            node = self.model.add_point(0, r, a, b)
            self.evaluator.invalidate()
            return node

    def draw_extend(self, parent: int, end_world: Any) -> int:
        """P2：非根母点的基面作图必须实际满足 a=π/2，核心不篡改落点。"""
        with self.atomic():
            self.model.require_node(parent)
            parent_cache = self.evaluator.evaluate_node(parent)
            r, a, b = inverse(parent_cache.F, parent_cache.p, end_world)
            if parent != 0 and abs(a - math.pi / 2.0) > ANGLE_TOL:
                raise PogeError("E-PRECOND", need="point-on-parent-base-plane", got=a)
            node = self.model.add_point(parent, r, a, b)
            self.evaluator.invalidate()
            if parent != 0:
                # D-16：基面内作图产生可删除的直角约束。
                self._set_dimension(node, "a", math.pi / 2.0, "angle")
            self.evaluator.invalidate()
            return node

    def connect(self, first: int, second: int) -> tuple[int, int]:
        with self.atomic():
            edge = self.model.add_edge(first, second)
            self.evaluator.invalidate()
            return edge

    # ------------------------------------------------------------------ E1/E2/E3：尺寸

    @staticmethod
    def _same(slot: Slot, first: float, second: float) -> bool:
        tolerance = LENGTH_TOL if slot == "r" else ANGLE_TOL
        return abs(first - second) <= tolerance

    def _set_dimension(self, node_id: int, slot: Slot, value: float, kind: str) -> dict[str, Any]:
        """E1～E3 共用的单槽写入；第二驱动者只可能参考或被拒绝。"""
        node = self.model.require_node(node_id)
        require(node_id != 0, "E-ROOT")
        if slot == "r":
            require(math.isfinite(value) and value >= EPS, "E-RANGE", slot=slot, min=EPS, got=value)
        elif slot == "a":
            require(math.isfinite(value) and 0.0 <= value <= math.pi, "E-RANGE", slot=slot, min=0.0, max=math.pi, got=value)
        else:
            require(math.isfinite(value), "E-RANGE", slot=slot, got=value)
            value %= TAU

        param = node.param(slot)
        if param.kind == "derived":
            raise PogeError("E-DERIVED", node=node_id, slot=slot, by=param.by)
        driver_id = self.model.driver_of(node_id, slot)
        if driver_id is not None:
            driver = self.model.constraints[driver_id]
            if driver.kind == kind:
                driver.value = value
                node.set_param(slot, Param.dim(value))
                self.evaluator.invalidate()
                return {"constraint": driver_id, "info": None}
            if not self._same(slot, float(driver.value), value):
                raise PogeError("E-DRIVEN-CONFLICT", node=node_id, slot=slot, cur=driver.value, req=value)
            return {"constraint": driver_id, "info": "I-REFERENCE"}

        relation_id = self.model.new_constraint_id()
        relation = Constraint(
            id=relation_id,
            kind=kind,
            refs=[node.parent, node_id],
            value=value,
            writes=[{"node": node_id, "slot": slot}],
            expression={"op": f"set_{slot}"},
        )
        self.model.add_constraint(relation)
        node.set_param(slot, Param.dim(value))
        self.evaluator.invalidate()
        return {"constraint": relation_id, "info": None}

    def set_length(self, node_id: int, value: float) -> dict[str, Any]:
        with self.atomic():
            return self._set_dimension(node_id, "r", value, "length")

    def set_inner_angle(self, node_id: int, inner_angle: float) -> dict[str, Any]:
        """E2：用户给内角 v，内部永远只存 a=π-v。"""
        with self.atomic():
            return self._set_dimension(node_id, "a", math.pi - inner_angle, "angle")

    def set_dihedral(self, node_id: int, value: float) -> dict[str, Any]:
        with self.atomic():
            return self._set_dimension(node_id, "b", value, "dihedral")

    # ------------------------------------------------------------------ E4/E5/E6：派生约束

    def _assert_no_dependency_cycle(self, candidate: Constraint) -> None:
        """按候选模型的实际参数依赖验算，整点互相引用不等于参数成环。"""
        trial = Model.loads(self.model.dumps())
        trial.add_constraint(candidate)
        for write in candidate.writes:
            require(write["node"] != 0, "E-ROOT")
            trial.require_node(write["node"]).set_param(write["slot"], Param.derived(candidate.id))
        Evaluator(trial).evaluate_all()

    def _new_derived_constraint(self, relation: Constraint) -> Constraint:
        """派生写槽的统一前置检查；不存在先写入再清理的旁路。"""
        for write in relation.writes:
            node = self.model.require_node(write["node"])
            param = node.param(write["slot"])
            driver = self.model.driver_of(write["node"], write["slot"])
            if driver is not None or param.kind != "free":
                raise PogeError(
                    "E-DRIVEN-CONFLICT", node=write["node"], slot=write["slot"],
                    cur=param.value, by=driver,
                )
        self._assert_no_dependency_cycle(relation)
        self.model.add_constraint(relation)
        for write in relation.writes:
            self.model.require_node(write["node"]).set_param(write["slot"], Param.derived(relation.id))
        self.evaluator.invalidate()
        return relation

    def _with_roles(self, first: int, second: int, operation: Callable[[int, int], dict[str, Any]], *, origin_base: bool = False) -> dict[str, Any]:
        """固定方优先基准；否则先选方先让位，失败零写入后再换侧。"""
        self.model.require_node(first)
        self.model.require_node(second)
        require(first != second, "E-PRECOND", reason="same-segment")
        if not origin_base:
            require(first != 0 and second != 0, "E-ROOT")
        first_fixed = first == 0 or self.model.is_fixed(first)
        second_fixed = second == 0 or self.model.is_fixed(second)
        if first_fixed and not second_fixed:
            candidates = [(second, first, True)]
        elif second_fixed:
            candidates = [(first, second, False)]
        else:
            candidates = [(first, second, False), (second, first, True)]
        failures: list[PogeError] = []
        for target, base, swapped in candidates:
            try:
                with self.atomic():
                    result = operation(target, base)
                if swapped and result.get("info") != "I-REFERENCE":
                    result = {**result, "info": "I-ROLE-SWAPPED"}
                return result
            except PogeError as exc:
                failures.append(exc)
        error = failures[0]
        if len(failures) > 1:
            error.params["attempts"] = [{"code": failure.code, "params": dict(failure.params)} for failure in failures]
        raise error

    def _existing_pair_driver(self, target: int, base: int, kind: str, value: float | None = None, gamma_expression: dict | None = None) -> dict[str, Any] | None:
        """幂等必须核对完整参与者和算式来源，不只是当前数值。"""
        driver_id = self.model.driver_of(target, "a")
        if driver_id is None:
            return None
        relation = self.model.constraints[driver_id]
        same_value = (relation.value is None and value is None) or (relation.value is not None and value is not None and self._same("a", relation.value, value))
        if (relation.kind == kind and relation.refs == [target, base]
                and self.model.driver_of(target, "b") == driver_id
                and (kind != "gamma" or (same_value and relation.expression.get("gamma") == gamma_expression))):
            return {"constraint": driver_id, "info": "I-REFERENCE"}
        raise PogeError("E-DRIVEN-CONFLICT", node=target, slot="a", cur=relation.value, req=value)

    def set_sib_angle(self, letting: int, base: int, gamma: float) -> dict[str, Any]:
        require(math.isfinite(gamma) and 0.0 <= gamma <= math.pi, "E-RANGE", slot="gamma", min=0.0, max=math.pi, got=gamma)
        return self._with_roles(letting, base, lambda target, anchor: self._set_gamma(target, anchor, gamma))

    def _set_gamma(self, letting: int, base: int, gamma: float | None, gamma_expression: dict | None = None) -> dict[str, Any]:
        first, second = self.model.require_node(letting), self.model.require_node(base)
        require(first.parent == second.parent, "E-PRECOND", need="same-parent", got=[first.parent, second.parent])
        existing = self._existing_pair_driver(letting, base, "gamma", gamma, gamma_expression)
        if existing is not None:
            return existing
        reference = self.evaluator.triple(letting)
        expression = {"op": "gamma_cone", "reference": [reference[1], reference[2]]}
        if gamma_expression is not None:
            expression["gamma"] = gamma_expression
        relation_id = self.model.new_constraint_id()
        relation = Constraint(id=relation_id, kind="gamma", refs=[letting, base], value=gamma,
            writes=[{"node": letting, "slot": "a"}, {"node": letting, "slot": "b"}], expression=expression)
        self._new_derived_constraint(relation)
        self.evaluator.evaluate_node(letting)
        current_gamma = (gamma_from_distance(self.evaluator.value(base, "r"),
                         self.evaluator.value(letting, "r"), gamma_expression["distance"])
                         if gamma_expression is not None else gamma)
        return {"constraint": relation_id, "gamma": current_gamma, "info": None}

    def set_sib_distance(self, letting: int, base: int, distance: float) -> dict[str, Any]:
        """保留距离常量，gamma 随当前臂长按余弦定理闭式重算。"""
        require(math.isfinite(distance) and distance >= 0.0, "E-RANGE", slot="distance", min=0.0, got=distance)
        return self._with_roles(letting, base, lambda target, anchor:
            self._set_gamma(target, anchor, None, {"op": "cosine_law", "distance": distance}))

    def set_parallel(self, letting: int, base: int) -> dict[str, Any]:
        return self._with_roles(letting, base, lambda target, anchor: self._set_direction(target, anchor, "parallel"))

    def set_perpendicular(self, letting: int, base: int) -> dict[str, Any]:
        return self._with_roles(letting, base, lambda target, anchor: self._set_direction(target, anchor, "perp"))

    def _set_direction(self, letting: int, base: int, kind: str) -> dict[str, Any]:
        existing = self._existing_pair_driver(letting, base, kind)
        if existing is not None:
            return existing
        reference = self.evaluator.triple(letting)
        relation_id = self.model.new_constraint_id()
        relation = Constraint(id=relation_id, kind=kind, refs=[letting, base],
            writes=[{"node": letting, "slot": "a"}, {"node": letting, "slot": "b"}],
            expression={"op": "direction", "reference": [reference[1], reference[2]]})
        self._new_derived_constraint(relation)
        self.evaluator.evaluate_node(letting)
        return {"constraint": relation_id, "info": None}

    def set_equal_length(self, letting: int, base: int) -> dict[str, Any]:
        return self._with_roles(letting, base, self._set_equal_length)

    def _set_equal_length(self, letting: int, base: int) -> dict[str, Any]:
        param = self.model.require_node(letting).r
        if param.kind == "derived":
            driver = self.model.constraints[param.by]
            if driver.kind == "equal" and driver.refs == [letting, base]:
                return {"constraint": driver.id, "info": "I-REFERENCE"}
            raise PogeError("E-DERIVED", node=letting, slot="r", by=param.by)
        driver_id = self.model.driver_of(letting, "r")
        if driver_id is not None:
            current, required = self.evaluator.value(letting, "r"), self.evaluator.value(base, "r")
            if self._same("r", current, required):
                return {"constraint": driver_id, "info": "I-REFERENCE"}
            raise PogeError("E-DRIVEN-CONFLICT", node=letting, slot="r", cur=current, req=required)
        relation_id = self.model.new_constraint_id()
        relation = Constraint(id=relation_id, kind="equal", refs=[letting, base],
            writes=[{"node": letting, "slot": "r"}], expression={"op": "equal_r"})
        self._new_derived_constraint(relation)
        self.evaluator.evaluate_node(letting)
        return {"constraint": relation_id, "info": None}

    # ------------------------------------------------------------------ E7/E8：固定与合并

    def fix(self, node_id: int) -> dict[str, Any]:
        """固定只写该点三槽；M1 不支持为了固定而改写母点。"""
        with self.atomic():
            node = self.model.require_node(node_id)
            require(node_id != 0, "E-ROOT")
            if self.model.is_fixed(node_id):
                relation = next(item for item in self.model.constraints.values() if item.kind == "fix" and item.refs[0] == node_id)
                return {"constraint": relation.id, "info": "I-REFERENCE"}
            if any(node.param(slot).kind != "free" for slot in ("r", "a", "b")):
                raise PogeError("E-FIX-CONFLICT", id=node_id, by="non-free-slot")
            root = self.evaluator.evaluate_node(0)
            point = self.evaluator.evaluate_node(node_id).p
            reference_b = self.evaluator.value(node_id, "b")
            anchor = inverse(root.F, root.p, point)
            relation_id = self.model.new_constraint_id()
            relation = Constraint(
                id=relation_id,
                kind="fix",
                refs=[node_id],
                anchor=anchor,
                writes=[{"node": node_id, "slot": slot} for slot in ("r", "a", "b")],
                expression={"op": "fixed_anchor", "reference_b": reference_b},
            )
            self._new_derived_constraint(relation)
            self.evaluator.evaluate_node(node_id)
            return {"constraint": relation_id, "info": None}

    def unfix(self, node_id: int) -> dict[str, Any]:
        matches = [item for item in self.model.constraints.values() if item.kind == "fix" and item.refs[0] == node_id]
        if not matches:
            raise PogeError("E-PRECOND", need="fixed-point", got=node_id)
        return self.remove_constraint(matches[0].id)

    def merge(self, first: int, second: int) -> dict[str, Any]:
        """直接三自由槽合并；原点只作基准，闭式失败可换侧，不暗做上溯。"""
        return self._with_roles(first, second, self._merge_direct, origin_base=True)

    def _merge_direct(self, target: int, anchor: int) -> dict[str, Any]:
        node = self.model.require_node(target)
        require(target != 0, "E-ROOT")
        blocked = [{"node": target, "slot": slot, "by": self.model.driver_of(target, slot)}
                   for slot in ("r", "a", "b") if node.param(slot).kind != "free"]
        if blocked:
            raise PogeError("E-BLOCKED", P=target, Q=anchor, blocked=blocked,
                gap=float(np.linalg.norm(self.evaluator.position(target) - self.evaluator.position(anchor))))
        reference_b = self.evaluator.value(target, "b")
        relation_id = self.model.new_constraint_id()
        relation = Constraint(id=relation_id, kind="coincide", refs=[target, anchor],
            writes=[{"node": target, "slot": slot} for slot in ("r", "a", "b")],
            expression={"op": "direct_coincide", "reference_b": reference_b})
        self._new_derived_constraint(relation)
        self.evaluator.evaluate_node(target)
        return {"constraint": relation_id, "info": None}

    def remove_constraint(self, relation_id: int) -> dict[str, Any]:
        """解绑只释放本关系写槽，并把当前有效值物化为 free。"""
        with self.atomic():
            if relation_id not in self.model.constraints:
                raise PogeError("E-NOTFOUND", ref=relation_id)
            relation = self.model.constraints[relation_id]
            effective = {
                (write["node"], write["slot"]): self.evaluator.value(write["node"], write["slot"])
                for write in relation.writes
            }
            del self.model.constraints[relation_id]
            for write in relation.writes:
                node = self.model.require_node(write["node"])
                node.set_param(write["slot"], Param.free(effective[(write["node"], write["slot"])]))
            self.evaluator.invalidate()
            self.evaluator.evaluate_all()
            return {"removed": relation_id, "info": None}

    # ------------------------------------------------------------------ 删除、移动、结构编辑

    def pose_complete(self, node_id: int) -> bool:
        """G-04 的保守结构判据；fixed 不推出标架完全。"""
        node = self.model.require_node(node_id)
        if node_id == 0:
            return True
        return self.pose_complete(node.parent) and all(node.param(slot).kind != "free" for slot in ("r", "a", "b"))

    def position_complete(self, node_id: int) -> bool:
        return self.pose_complete(node_id) or self.model.is_fixed(node_id)

    def delete_subtree(self, node_id: int) -> dict[str, Any]:
        """D-29.5：受影响幸存点释放的槽保持删除前数值，不随重渲染跑位。"""
        with self.atomic():
            require(node_id != 0, "E-ROOT")
            deleted = set(self.model.descendants(node_id))
            affected_relations = [
                relation for relation in self.model.constraints.values()
                if set(relation.refs) & deleted
                or any(write["node"] in deleted for write in relation.writes)
            ]
            affected_survivors = {
                ref for relation in affected_relations for ref in relation.refs if ref not in deleted
            }
            effective = {
                (write["node"], write["slot"]): self.evaluator.value(write["node"], write["slot"])
                for relation in affected_relations
                for write in relation.writes
                if write["node"] not in deleted
            }
            for relation in affected_relations:
                del self.model.constraints[relation.id]
                for write in relation.writes:
                    survivor = write["node"]
                    if survivor not in deleted:
                        self.model.require_node(survivor).set_param(
                            write["slot"], Param.free(effective[(survivor, write["slot"] )])
                        )
            self.model.edges = {
                edge for edge in self.model.edges if edge[0] not in deleted and edge[1] not in deleted
            }
            self.model.edge_style = {
                edge: style for edge, style in self.model.edge_style.items()
                if edge[0] not in deleted and edge[1] not in deleted
            }
            for deleted_id in sorted(deleted, reverse=True):
                del self.model.nodes[deleted_id]
            self.evaluator.invalidate()
            self.evaluator.evaluate_all()
            return {
                "deleted": sorted(deleted),
                "affectedSurvivors": sorted(affected_survivors),
                "info": None,
            }

    def move_point(self, node_id: int, target_world: Any) -> dict[str, Any]:
        """E2 的抬起提交：一次反解；拖动预览不属于核心真值或历史。"""
        with self.atomic():
            node = self.model.require_node(node_id)
            require(node_id != 0, "E-LOCKED", node=node_id, slots=["r", "a", "b"])
            require(not self.model.is_fixed(node_id), "E-LOCKED", node=node_id, slots=["r", "a", "b"], by="fix")
            parent = self.evaluator.evaluate_node(node.parent)
            r, a, b = inverse(parent.F, parent.p, target_world, previous_b=self.evaluator.value(node_id, "b"))
            require(math.isfinite(r) and r >= EPS, "E-RANGE", node=node_id, slot="r", min=EPS, got=r)
            requested = {"r": r, "a": a, "b": b}
            for slot in ("r", "a", "b"):
                param = node.param(slot)
                if param.kind == "free":
                    continue
                current = self.evaluator.value(node_id, slot)
                if not self._same(slot, current, requested[slot]):
                    raise PogeError("E-LOCKED", node=node_id, slots=[slot], by=param.by)
            for slot in ("r", "a", "b"):
                if node.param(slot).kind == "free":
                    node.set_param(slot, Param.free(requested[slot]))
            self.evaluator.invalidate()
            self.evaluator.evaluate_all()
            return {"node": node_id, "info": None}

    def reparent(self, node_id: int, new_parent: int) -> dict[str, Any]:
        """E3/T6：同深度重挂，并重算两层补偿以保持整棵子树世界位置。"""
        with self.atomic():
            node = self.model.require_node(node_id)
            self.model.require_node(new_parent)
            require(self.model.depth(node_id) == self.model.depth(new_parent) + 1, "E-DEPTH", id=node_id, newParent=new_parent)
            require(new_parent not in self.model.descendants(node_id), "E-DEPTH", id=node_id, newParent=new_parent)
            affected = [node_id, *self.model.children(node_id)]
            for child in self.model.children(node_id):
                affected.extend(self.model.children(child))
            # 约束下的重挂组合未由规范给出完整矩阵；不能静默覆盖尺寸。
            if any(self.model.require_node(item).param(slot).kind != "free" for item in affected for slot in ("r", "a", "b")):
                raise PogeError("E-UNSUPPORTED", node=node_id, slots=["constrained-reparent"])
            old = {item: self.evaluator.evaluate_node(item) for item in self.model.descendants(node_id)}
            old_frames = {item: cache.F.copy() for item, cache in old.items()}
            old_positions = {item: cache.p.copy() for item, cache in old.items()}
            new_parent_cache = self.evaluator.evaluate_node(new_parent)
            r, a, b = inverse(new_parent_cache.F, new_parent_cache.p, old_positions[node_id], previous_b=self.evaluator.value(node_id, "b"))
            node.parent = new_parent
            node.r, node.a, node.b = Param.free(r), Param.free(a), Param.free(b)
            old_auto = node.auto_label
            node.auto_label = self.model._issue_label(new_parent)
            if node.label == old_auto:
                node.label = node.auto_label
            new_frame = new_parent_cache.F @ frame_l(a, b)
            for child in self.model.children(node_id):
                cr, ca, cb = inverse(new_frame, old_positions[node_id], old_positions[child], previous_b=self.evaluator.value(child, "b"))
                child_node = self.model.require_node(child)
                child_node.r, child_node.a, child_node.b = Param.free(cr), Param.free(ca), Param.free(cb)
                child_new_frame = new_frame @ frame_l(ca, cb)
                relative = old_frames[child].T @ child_new_frame
                phi = math.atan2(float(relative[1, 0]), float(relative[0, 0]))
                for grandchild in self.model.children(child):
                    grandchild_node = self.model.require_node(grandchild)
                    grandchild_node.b = Param.free((grandchild_node.b.value - phi) % TAU)
            self.evaluator.invalidate()
            new_positions = self.evaluator.evaluate_all()
            error = max(float(np.linalg.norm(new_positions[item].p - old_positions[item])) for item in old_positions)
            if error > LENGTH_TOL:
                raise PogeError("E-UNSUPPORTED", node=node_id, slots=["reparent-compensation"], gap=error)
            return {"node": node_id, "newParent": new_parent, "error": error, "info": None}

    def mirror_subtree(self, node_id: int, beta: float) -> list[int]:
        """E4/T3：复制参数；首层 b=2β-b，更深 b=-b。"""
        return self._copy_subtree(node_id, mode="mirror", angle=beta)

    def rotate_copy_subtree(self, node_id: int, omega: float) -> list[int]:
        """E5/T4：首层 b+=omega，更深参数不变。"""
        return self._copy_subtree(node_id, mode="rotate", angle=omega)

    def _copy_subtree(self, node_id: int, *, mode: str, angle: float) -> list[int]:
        with self.atomic():
            source_ids = self.model.descendants(node_id)
            # 派生算式的复制范围未被动作清单进一步定义，不能擅自复制约束图。
            if any(self.model.require_node(item).param(slot).kind == "derived" for item in source_ids for slot in ("r", "a", "b")):
                raise PogeError("E-UNSUPPORTED", node=node_id, slots=["derived-copy"])
            mapping: dict[int, int] = {}

            def clone(source_id: int, is_root: bool) -> int:
                source = self.model.require_node(source_id)
                parent = source.parent if is_root else mapping[source.parent]
                r = self.evaluator.value(source_id, "r")
                a = self.evaluator.value(source_id, "a")
                b = self.evaluator.value(source_id, "b")
                if mode == "mirror":
                    b = (2.0 * angle - b) if is_root else -b
                elif is_root:
                    b += angle
                target = self.model.add_point(parent, r, a, b)
                mapping[source_id] = target
                for child in self.model.children(source_id):
                    clone(child, False)
                return target

            clone(node_id, True)
            self.evaluator.invalidate()
            return [mapping[item] for item in source_ids]

    def disconnect_edge(self, first: int, second: int) -> dict[str, Any]:
        """E7 只用于普通跨树边；coincide 必须经 remove_constraint/unmerge。"""
        with self.atomic():
            self.model.remove_edge(first, second)
            self.evaluator.invalidate()
            return {"removed": [first, second], "info": None}
