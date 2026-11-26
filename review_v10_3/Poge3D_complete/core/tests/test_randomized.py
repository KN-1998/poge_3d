"""独立随机回归：不是重复调用被测公式来自证，而是直接比较世界几何。"""

import math
import unittest

import numpy as np

from poge3d import Core, Model, PogeError
from poge3d.geometry import frame_l, inverse, rotation


class RandomizedRegressionTests(unittest.TestCase):
    """以小随机样本补足单例测试；所有用例固定种子，失败可复现。"""

    def test_random_tree_matches_independent_frame_chain(self):
        rng = np.random.default_rng(20261122)
        for _ in range(40):
            core = Core()
            core.init_root()
            expected_p = {0: np.zeros(3)}
            expected_f = {0: np.eye(3)}
            for node_id in range(1, 25):
                parent = int(rng.integers(0, node_id))
                r = float(rng.uniform(0.4, 2.0))
                a = float(rng.uniform(0.05, math.pi - 0.05))
                b = float(rng.uniform(0.0, 2.0 * math.pi))
                actual = core.add_point(parent, r, a, b)
                self.assertEqual(actual, node_id)
                expected_f[node_id] = expected_f[parent] @ frame_l(a, b)
                expected_p[node_id] = expected_p[parent] + r * expected_f[node_id][:, 2]
            for node_id in expected_p:
                cache = core.evaluator.evaluate_node(node_id)
                self.assertTrue(np.allclose(cache.p, expected_p[node_id], atol=1e-11))
                self.assertTrue(np.allclose(cache.F, expected_f[node_id], atol=1e-11))

    def test_random_inverse_roundtrip_and_pole_preservation(self):
        rng = np.random.default_rng(81)
        for _ in range(300):
            parent = np.array([[math.cos(0.3), -math.sin(0.3), 0.0], [math.sin(0.3), math.cos(0.3), 0.0], [0.0, 0.0, 1.0]])
            r = float(rng.uniform(0.1, 3.0))
            a = float(rng.uniform(0.001, math.pi - 0.001))
            b = float(rng.uniform(0.0, 2.0 * math.pi))
            position = parent @ (r * frame_l(a, b)[:, 2])
            actual = inverse(parent, np.zeros(3), position, previous_b=0.4)
            self.assertAlmostEqual(actual[0], r, places=10)
            self.assertAlmostEqual(actual[1], a, places=10)
            self.assertAlmostEqual(math.cos(actual[2] - b), 1.0, places=10)

    def test_random_mirror_and_rotate_copy(self):
        rng = np.random.default_rng(99)
        for _ in range(25):
            core = Core()
            a1 = core.draw_start([1.0, 0.2, 0.3])
            core.add_point(0, 1.4, 1.1, 2.0)
            b = core.add_point(a1, 1.1, 0.8, 1.7)
            c = core.add_point(b, 0.9, 0.6, 0.4)
            d = core.add_point(c, 0.8, 0.5, 0.7)
            ids = (a1, b, c, d)
            old = {item: core.evaluator.evaluate_node(item).p.copy() for item in ids}
            beta = float(rng.uniform(-2.0, 2.0))
            omega = float(rng.uniform(-2.0, 2.0))
            mirrored = core.mirror_subtree(b, beta)
            rotated = core.rotate_copy_subtree(b, omega)
            parent_cache = core.evaluator.evaluate_node(a1)
            normal = parent_cache.F @ np.array([-math.sin(beta), math.cos(beta), 0.0])
            matrix = rotation(parent_cache.F[:, 2], omega)
            for source, mirror_id, rotate_id in zip((b, c, d), mirrored, rotated, strict=True):
                reflection = old[source] - 2.0 * float((old[source] - old[a1]) @ normal) * normal
                revolution = old[a1] + matrix @ (old[source] - old[a1])
                self.assertTrue(np.allclose(core.evaluator.evaluate_node(mirror_id).p, reflection, atol=1e-9))
                self.assertTrue(np.allclose(core.evaluator.evaluate_node(rotate_id).p, revolution, atol=1e-9))

    def test_random_reparent_keeps_whole_subtree(self):
        rng = np.random.default_rng(103)
        for _ in range(30):
            core = Core()
            a1 = core.draw_start([1.2, 0.1, 0.2])
            a2 = core.add_point(0, 1.4, 1.3, 2.1)
            b = core.add_point(a1, 1.1, 0.8, 1.7)
            c = core.add_point(b, 0.9, 0.6, 0.4)
            d = core.add_point(c, 0.8, 0.5, 0.7)
            e = core.add_point(b, 0.7, 1.1, 2.4)
            subtree = core.model.descendants(b)
            before = {item: core.evaluator.evaluate_node(item).p.copy() for item in subtree}
            result = core.reparent(b, a2)
            self.assertLess(result["error"], 1e-9)
            for item in subtree:
                self.assertTrue(np.allclose(core.evaluator.evaluate_node(item).p, before[item], atol=1e-8))

    def test_delete_releases_all_surviving_writes_at_current_values(self):
        core = Core()
        a = core.draw_start([1.0, 0.0, 0.0])
        b = core.add_point(0, 1.2, 0.9, 0.4)
        c = core.add_point(0, 1.5, 1.2, 1.1)
        core.set_equal_length(c, b)
        before = core.evaluator.evaluate_node(c).p.copy()
        core.delete_subtree(b)
        self.assertNotIn(b, core.model.nodes)
        self.assertTrue(all(core.model.nodes[c].param(slot).kind == "free" for slot in ("r", "a", "b")))
        self.assertTrue(np.allclose(core.evaluator.evaluate_node(c).p, before, atol=1e-10))

    def test_self_sibling_constraint_is_rejected_without_mutation(self):
        core = Core()
        a = core.draw_start([1.0, 0.0, 0.0])
        before = core.model.dumps()
        with self.assertRaises(PogeError) as caught:
            core.set_sib_angle(a, a, 0.5)
        self.assertEqual(caught.exception.code, "E-PRECOND")
        self.assertEqual(core.model.dumps(), before)

    def test_drag_is_one_undo_step_and_session_is_not_serialized(self):
        core = Core()
        a = core.draw_start([1.0, 0.0, 0.0])
        core.perform("E2", lambda: core.move_point(a, [1.2, 0.3, 0.4]))
        after = core.model.dumps()
        self.assertEqual(len(core._undo), 1)
        core.undo()
        self.assertNotEqual(core.model.dumps(), after)
        core.redo()
        self.assertEqual(core.model.dumps(), after)
        self.assertNotIn("display", core.model.dumps())
        self.assertNotIn("selection", core.model.dumps())

    def test_normal_json_roundtrip_remains_stable(self):
        core = Core()
        a = core.draw_start([1.0, 0.0, 0.0])
        core.set_length(a, 1.0)
        restored = Model.loads(core.model.dumps())
        self.assertEqual(restored.dumps(), core.model.dumps())


if __name__ == "__main__":
    unittest.main()
