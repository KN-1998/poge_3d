"""结构操作、删除一致性与会话选取验收。"""

import math
import unittest

import numpy as np

from poge3d import Core, Session, selection_roots
from poge3d.geometry import rotation


class OperationTests(unittest.TestCase):
    def make_tree(self):
        core = Core()
        a1 = core.draw_start([1.2, 0.0, 0.0])
        a2 = core.add_point(0, 1.5, 1.0, 0.5)
        b = core.add_point(a1, 1.1, 0.8, 1.7)
        c = core.add_point(b, 0.9, 0.6, 0.4)
        d = core.add_point(c, 0.8, 0.5, 0.7)
        return core, a1, a2, b, c, d

    def test_t6_reparent_preserves_whole_subtree(self):
        core, a1, a2, b, c, d = self.make_tree()
        subtree = core.model.descendants(b)
        before = {item: core.evaluator.evaluate_node(item).p.copy() for item in subtree}
        result = core.reparent(b, a2)
        self.assertLess(result["error"], 1e-10)
        for item in subtree:
            self.assertTrue(np.allclose(core.evaluator.evaluate_node(item).p, before[item], atol=1e-9))

    def test_cross_depth_reparent_is_rejected(self):
        core, a1, a2, b, c, d = self.make_tree()
        with self.assertRaises(Exception) as caught:
            core.reparent(b, c)
        self.assertEqual(caught.exception.code, "E-DEPTH")

    def test_t3_mirror_copies_parameters_not_coordinates(self):
        core, a1, _, b, c, d = self.make_tree()
        beta = 0.7
        old = {item: core.evaluator.evaluate_node(item).p.copy() for item in (a1, b, c, d)}
        copies = core.mirror_subtree(b, beta)
        parent_cache = core.evaluator.evaluate_node(a1)
        normal = parent_cache.F @ np.array([-math.sin(beta), math.cos(beta), 0.0])
        for source, copy in zip((b, c, d), copies, strict=True):
            expected = old[source] - 2 * float((old[source] - old[a1]) @ normal) * normal
            self.assertTrue(np.allclose(core.evaluator.evaluate_node(copy).p, expected, atol=1e-9))
        self.assertNotEqual(core.model.nodes[copies[0]].b.value, core.model.nodes[b].b.value)

    def test_t4_rotate_copy(self):
        core, a1, _, b, c, d = self.make_tree()
        omega = 0.9
        old = {item: core.evaluator.evaluate_node(item).p.copy() for item in (a1, b, c, d)}
        copies = core.rotate_copy_subtree(b, omega)
        parent_cache = core.evaluator.evaluate_node(a1)
        matrix = rotation(parent_cache.F[:, 2], omega)
        for source, copy in zip((b, c, d), copies, strict=True):
            expected = old[a1] + matrix @ (old[source] - old[a1])
            self.assertTrue(np.allclose(core.evaluator.evaluate_node(copy).p, expected, atol=1e-9))

    def test_a13_delete_merge_survivor_stays_in_place(self):
        core = Core()
        a = core.draw_start([1.0, 0.0, 0.0])
        b = core.add_point(0, 1.0, 1.0, 0.3)
        merged = core.merge(a, b)
        survivor_position = core.evaluator.evaluate_node(a).p.copy()
        issuer = core.model.nodes[0].issued
        core.delete_subtree(b)
        self.assertIn(a, core.model.nodes)
        self.assertNotIn(merged["constraint"], core.model.constraints)
        self.assertTrue(all(core.model.nodes[a].param(slot).kind == "free" for slot in ("r", "a", "b")))
        self.assertTrue(np.allclose(core.evaluator.evaluate_node(a).p, survivor_position, atol=1e-10))
        self.assertEqual(core.model.nodes[0].issued, issuer)

    def test_move_writes_only_free_slots(self):
        core, a1, _, b, c, d = self.make_tree()
        before_b = core.evaluator.evaluate_node(b)
        before_c = core.evaluator.evaluate_node(c)
        old_local = before_b.F.T @ (before_c.p - before_b.p)
        target = core.evaluator.evaluate_node(a1).p + np.array([0.2, 0.4, 0.5])
        core.move_point(b, target)
        after_b = core.evaluator.evaluate_node(b)
        after_c = core.evaluator.evaluate_node(c)
        new_local = after_b.F.T @ (after_c.p - after_b.p)
        # 子树随被拖点作刚体运动：允许旋转，内部相对坐标不变。
        self.assertTrue(np.allclose(new_local, old_local, atol=1e-10))
        self.assertTrue(np.allclose(after_b.p, target, atol=1e-10))

    def test_a11_selection_roots_remove_descendants_without_reordering(self):
        core, a1, a2, b, c, d = self.make_tree()
        roots = selection_roots(core.model, [b, c, a2, d, a1])
        # 根由完整选集判定；输出顺序仍按根点首次被选取的先后。
        self.assertEqual(roots, [a2, a1])
        roots2 = selection_roots(core.model, [a1, b, c, a2])
        self.assertEqual(roots2, [a1, a2])

    def test_session_agent_and_user_selection_are_distinct_triggers(self):
        core, a1, a2, b, c, d = self.make_tree()
        session = Session()
        session.select_subtree(core.model, b)
        self.assertEqual(len(session.selection), 3)
        session.toggle({"t": "point", "ref": core.model.point_ref(a2)})
        self.assertEqual(len(session.selection), 4)
        session.set_display("rightAngle", False)
        self.assertFalse(session.marker_pickable("rightAngle"))
        session.set_display("rightAngle", True)
        self.assertTrue(session.marker_pickable("rightAngle"))


if __name__ == "__main__":
    unittest.main()
