"""本质算子与 D-27/D-28 的验收：R1～R4、固定、合并和派生只读。"""

import math
import unittest

import numpy as np

from poge3d import Core, PogeError, reconstruct_root_frame
from poge3d.geometry import frame_l, gamma_from_distance, rotation


class SolverTests(unittest.TestCase):
    def make_siblings(self):
        core = Core()
        a = core.draw_start([1.2, 0.0, 0.0])
        b = core.add_point(0, 0.9, 1.1, 0.4)
        return core, a, b

    def test_r1_root_frame_from_a1_oa2_and_serialization(self):
        core, first, second = self.make_siblings()
        core.evaluator.evaluate_all()
        external_rotation = rotation([0.2, 0.5, 0.8], 0.7)
        external = {
            node_id: external_rotation @ cache.p
            for node_id, cache in core.evaluator.cache.items()
        }
        rebuilt = reconstruct_root_frame(core.model, core.evaluator, external)
        expected_x = external_rotation @ np.array([1., 0., 0.])
        expected_z = np.cross(external[first], external[second])
        expected_z /= np.linalg.norm(expected_z)
        self.assertTrue(np.allclose(rebuilt[:, 0], expected_x, atol=1e-10))
        self.assertTrue(np.allclose(rebuilt[:, 2], expected_z, atol=1e-10))
        restored = Core(__import__("poge3d").Model.loads(core.model.dumps()))
        canonical = reconstruct_root_frame(core.model, core.evaluator)
        self.assertTrue(np.allclose(reconstruct_root_frame(restored.model, restored.evaluator), canonical, atol=1e-12))

    def test_r1_degenerate_first_layer_uses_first_natural_zero_plane(self):
        core = Core()
        a = core.draw_start([1.0, 0.0, 0.0])
        b = core.add_point(a, 1.0, math.pi / 2, math.pi / 2)
        core.evaluator.evaluate_all()
        external_rotation = rotation([0.1, 0.3, 0.9], -0.4)
        external = {node_id: external_rotation @ cache.p for node_id, cache in core.evaluator.cache.items()}
        rebuilt = reconstruct_root_frame(core.model, core.evaluator, external)
        self.assertTrue(np.allclose(rebuilt, external_rotation, atol=1e-10))

    def test_r2_sibling_angle_is_closed_form_and_persistent(self):
        core, base, letting = self.make_siblings()
        before = core.evaluator.triple(letting)
        result = core.set_sib_angle(letting, base, 0.8)
        relation = core.model.constraints[result["constraint"]]
        self.assertEqual(relation.expression["reference"], [before[1], before[2]])
        self.assertNotIn("phi", relation.expression)
        base_direction = core.evaluator.evaluate_node(base).F[:, 2]
        letting_direction = core.evaluator.evaluate_node(letting).F[:, 2]
        self.assertAlmostEqual(math.acos(float(np.clip(base_direction @ letting_direction, -1, 1))), 0.8, places=11)
        # 基准方向改变后仍由同一 gamma 算式求值，不靠保存 XYZ。
        core.set_inner_angle(base, 1.0)
        base_direction = core.evaluator.evaluate_node(base).F[:, 2]
        letting_direction = core.evaluator.evaluate_node(letting).F[:, 2]
        self.assertAlmostEqual(math.acos(float(np.clip(base_direction @ letting_direction, -1, 1))), 0.8, places=10)

    def test_r4_distance_and_angle_generate_identical_formula(self):
        first, base1, letting1 = self.make_siblings()
        second, base2, letting2 = self.make_siblings()
        gamma = 0.9
        distance = math.sqrt(1.2 ** 2 + 0.9 ** 2 - 2 * 1.2 * 0.9 * math.cos(gamma))
        one = first.set_sib_distance(letting1, base1, distance)
        two = second.set_sib_angle(letting2, base2, gamma)
        relation1 = first.model.constraints[one["constraint"]].to_dict()
        relation2 = second.model.constraints[two["constraint"]].to_dict()
        # 共用一个圆锥算子，但距离是随臂长求 gamma 的表达式，不是常量角。
        self.assertEqual(relation1["kind"], relation2["kind"])
        self.assertEqual(relation1["expression"]["op"], relation2["expression"]["op"])
        self.assertEqual(relation1["expression"]["reference"], relation2["expression"]["reference"])
        self.assertEqual(relation1["writes"], relation2["writes"])
        self.assertEqual(relation1["expression"]["gamma"], {"op": "cosine_law", "distance": distance})
        self.assertNotIn("value", relation1)
        self.assertAlmostEqual(relation2["value"], gamma, places=15)
        self.assertTrue(np.allclose(first.evaluator.position(letting1), second.evaluator.position(letting2), atol=1e-12))
        first.set_length(base1, 1.3)
        second.set_length(base2, 1.3)
        gap1 = np.linalg.norm(first.evaluator.position(letting1) - first.evaluator.position(base1))
        gap2 = np.linalg.norm(second.evaluator.position(letting2) - second.evaluator.position(base2))
        self.assertAlmostEqual(gap1, distance, places=12)
        self.assertGreater(abs(gap2 - distance), 0.01)

    def test_r4_repeated_annotation_is_idempotent_without_dedup_pass(self):
        core, base, letting = self.make_siblings()
        first = core.set_sib_angle(letting, base, 0.8)
        before = core.model.dumps()
        second = core.set_sib_angle(letting, base, 0.8)
        self.assertEqual(first["constraint"], second["constraint"])
        self.assertEqual(second["info"], "I-REFERENCE")
        self.assertEqual(core.model.dumps(), before)

    def test_e1_e2_e3_write_only_their_own_slot(self):
        core, a, _ = self.make_siblings()
        core.set_length(a, 2.0)
        core.set_inner_angle(a, math.pi / 3)
        core.set_dihedral(a, 0.3)
        node = core.model.nodes[a]
        self.assertEqual(node.r.kind, "dim")
        self.assertEqual(node.a.kind, "dim")
        self.assertEqual(node.b.kind, "dim")
        self.assertAlmostEqual(node.a.value, math.pi - math.pi / 3)

    def test_gamma_drives_angles_but_leaves_radius_free(self):
        core, base, letting = self.make_siblings()
        core.set_sib_angle(letting, base, 0.8)
        # gamma 只写 a,b；r 仍是独立自由槽，不能被算子额外吞掉。
        core.set_length(letting, 1.0)
        self.assertEqual(core.model.nodes[letting].r.kind, "dim")
        self.assertEqual(core.model.nodes[letting].a.kind, "derived")
        self.assertEqual(core.model.nodes[letting].b.kind, "derived")

    def test_derived_angle_rejects_direct_edit(self):
        core, base, letting = self.make_siblings()
        core.set_sib_angle(letting, base, 0.8)
        before = core.model.dumps()
        with self.assertRaises(PogeError) as caught:
            core.set_inner_angle(letting, 1.0)
        self.assertEqual(caught.exception.code, "E-DERIVED")
        self.assertEqual(core.model.dumps(), before)

    def test_parallel_perpendicular_and_degenerate(self):
        core, base, letting = self.make_siblings()
        core.set_parallel(letting, base)
        self.assertTrue(np.allclose(core.evaluator.evaluate_node(letting).F[:, 2], core.evaluator.evaluate_node(base).F[:, 2], atol=1e-10))

        other = Core()
        base2 = other.draw_start([0.0, 0.0, 1.0])
        letting2 = other.add_point(0, 1.0, 0.8, 0.2)
        other.set_perpendicular(letting2, base2)
        self.assertAlmostEqual(float(other.evaluator.evaluate_node(letting2).F[:, 2] @ other.evaluator.evaluate_node(base2).F[:, 2]), 0.0, places=11)

        degenerate = Core()
        base3 = degenerate.draw_start([0.0, 0.0, 1.0])
        letting3 = degenerate.add_point(0, 1.0, 0.0, 0.4)
        before = degenerate.model.dumps()
        with self.assertRaises(PogeError) as caught:
            degenerate.set_perpendicular(letting3, base3)
        self.assertEqual(caught.exception.code, "E-VERT-DEGENERATE")
        self.assertEqual(degenerate.model.dumps(), before)

    def test_equal_length_tracks_base(self):
        core, base, letting = self.make_siblings()
        core.set_equal_length(letting, base)
        core.set_length(base, 2.3)
        self.assertAlmostEqual(core.evaluator.value(letting, "r"), 2.3, places=12)

    def test_r3_merge_role_swap_preserves_ids_names_paths(self):
        core, fixed_side, free_side = self.make_siblings()
        # 先选方三槽锁死；后选方全 free，必须换侧而不是直接报错。
        core.set_length(fixed_side, 1.2)
        core.set_inner_angle(fixed_side, 1.0)
        core.set_dihedral(fixed_side, 0.3)
        ids = (core.model.nodes[fixed_side].id, core.model.nodes[free_side].id)
        refs = (core.model.point_ref(fixed_side), core.model.point_ref(free_side))
        result = core.merge(fixed_side, free_side)
        self.assertEqual(result["info"], "I-ROLE-SWAPPED")
        self.assertLess(float(np.linalg.norm(core.evaluator.evaluate_node(fixed_side).p - core.evaluator.evaluate_node(free_side).p)), 1e-10)
        self.assertEqual(ids, (fixed_side, free_side))
        self.assertEqual(refs, (core.model.point_ref(fixed_side), core.model.point_ref(free_side)))

    def test_r3_both_locked_roll_back_everything(self):
        core, first, second = self.make_siblings()
        for node in (first, second):
            core.set_length(node, core.evaluator.value(node, "r"))
            core.set_inner_angle(node, math.pi - core.evaluator.value(node, "a"))
            core.set_dihedral(node, core.evaluator.value(node, "b"))
        before = core.model.dumps()
        with self.assertRaises(PogeError) as caught:
            core.merge(first, second)
        self.assertEqual(caught.exception.code, "E-BLOCKED")
        self.assertEqual(core.model.dumps(), before)

    def test_a2_unmerge_materializes_free_values(self):
        core, first, second = self.make_siblings()
        result = core.merge(first, second)
        position = core.evaluator.evaluate_node(first).p.copy()
        core.remove_constraint(result["constraint"])
        self.assertTrue(all(core.model.nodes[first].param(slot).kind == "free" for slot in ("r", "a", "b")))
        self.assertTrue(np.allclose(core.evaluator.evaluate_node(first).p, position, atol=1e-10))

    def test_a8_fix_anchor_survives_ancestor_edit(self):
        core = Core()
        a = core.draw_start([1.0, 0.0, 0.0])
        b = core.add_point(a, 1.0, 0.8, 0.2)
        fixed_position = core.evaluator.evaluate_node(b).p.copy()
        result = core.fix(b)
        relation = core.model.constraints[result["constraint"]]
        self.assertEqual(len(relation.anchor), 3)
        self.assertNotIn("position", relation.expression)
        core.set_length(a, 1.5)
        self.assertTrue(np.allclose(core.evaluator.evaluate_node(b).p, fixed_position, atol=1e-10))
        core.unfix(b)
        self.assertTrue(all(core.model.nodes[b].param(slot).kind == "free" for slot in ("r", "a", "b")))


if __name__ == "__main__":
    unittest.main()
