"""稳定层、命名、引用、事务和序列化验收。"""

import unittest

from poge3d import Core, Model, PogeError, Param
from poge3d.model import depth_letter


class ModelTests(unittest.TestCase):
    def setUp(self):
        self.core = Core()
        self.a1 = self.core.draw_start([1.0, 0.0, 0.0])
        self.a2 = self.core.add_point(0, 1.2, 1.0, 0.5)

    def test_naming_keeps_i_and_o_and_supports_aa(self):
        self.assertEqual(depth_letter(1), "A")
        self.assertEqual(depth_letter(9), "I")
        self.assertEqual(depth_letter(15), "O")
        self.assertEqual(depth_letter(26), "Z")
        self.assertEqual(depth_letter(27), "AA")

    def test_same_short_name_can_exist_under_different_parents(self):
        b1 = self.core.add_point(self.a1, 0.8, 0.7, 0.2)
        b2 = self.core.add_point(self.a2, 0.9, 0.8, 0.3)
        self.assertEqual(self.core.model.nodes[b1].label, "B1")
        self.assertEqual(self.core.model.nodes[b2].label, "B1")
        self.assertNotEqual(self.core.model.point_ref(b1), self.core.model.point_ref(b2))

    def test_a10_custom_label_with_dot_does_not_change_point_ref(self):
        original = self.core.model.point_ref(self.a1)
        self.core.model.rename(self.a1, "显示名.含点")
        self.assertEqual(self.core.model.point_ref(self.a1), original)
        self.assertEqual(self.core.model.resolve_point(original), self.a1)
        self.assertEqual(self.core.model.nodes[self.a1].label, "显示名.含点")

    def test_duplicate_display_label_under_same_parent_is_rejected(self):
        self.core.model.rename(self.a1, "同名")
        with self.assertRaises(PogeError) as caught:
            self.core.model.rename(self.a2, "同名")
        self.assertEqual(caught.exception.code, "E-LABEL-DUP")

    def test_t8_t10_canonical_json_is_stable_and_has_no_cache(self):
        self.core.evaluator.evaluate_all()
        first = self.core.model.dumps()
        second = self.core.model.dumps()
        self.assertEqual(first, second)
        self.assertNotIn('"p":', first)
        self.assertNotIn('"F":', first)
        self.assertNotIn("rootPose", first)
        restored = Model.loads(first)
        self.assertEqual(restored.dumps(), first)

    def test_json_normalizes_negative_zero(self):
        self.core.model.nodes[self.a1].b = Param.free(-0.0)
        self.assertNotIn("-0.0", self.core.model.dumps())

    def test_a1_issuer_does_not_recycle_and_undo_restores_it(self):
        b1 = self.core.add_point(self.a1, 1.0, 0.5, 0.0)
        self.core.delete_subtree(b1)
        b2 = self.core.add_point(self.a1, 1.0, 0.5, 0.0)
        self.assertEqual(self.core.model.nodes[b2].auto_label, "B2")

        before = self.core.model.dumps()
        result = self.core.perform("P2", lambda: self.core.add_point(self.a1, 1.0, 0.4, 0.1))
        self.assertTrue(result["ok"])
        issued_after = self.core.model.nodes[self.a1].issued
        self.core.undo()
        self.assertEqual(self.core.model.dumps(), before)
        self.core.redo()
        self.assertEqual(self.core.model.nodes[self.a1].issued, issued_after)

    def test_failed_transaction_restores_model_and_issuer(self):
        before = self.core.model.dumps()
        with self.assertRaises(PogeError):
            with self.core.atomic():
                self.core.model.add_point(self.a1, 1.0, 0.4, 0.1)
                raise PogeError("E-PRECOND", reason="forced-test")
        self.assertEqual(self.core.model.dumps(), before)

    def test_t11_single_writer_conflict_does_not_change_model(self):
        self.core.set_length(self.a1, 1.0)
        self.core.set_length(self.a2, 1.2)  # 双侧均有驱动，不能靠换侧绕过单写者。
        before = self.core.model.dumps()
        with self.assertRaises(PogeError) as caught:
            self.core.set_equal_length(self.a1, self.a2)
        self.assertEqual(caught.exception.code, "E-DRIVEN-CONFLICT")
        self.assertEqual(self.core.model.dumps(), before)

    def test_cycle_detection(self):
        self.core.set_equal_length(self.a1, self.a2)
        # 手工构造反向关系，专门验证 DAG 守卫；正常入口会先发现写槽冲突。
        from poge3d.model import Constraint
        reverse = Constraint(id=99, kind="equal", refs=[self.a2, self.a1], writes=[{"node": self.a2, "slot": "r"}])
        with self.assertRaises(PogeError) as caught:
            self.core._assert_no_dependency_cycle(reverse)
        self.assertEqual(caught.exception.code, "E-CYCLE")


if __name__ == "__main__":
    unittest.main()
