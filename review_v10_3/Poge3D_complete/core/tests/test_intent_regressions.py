"""2026-11-26：由原话和问题核查中的反例形成的回归验收。"""
import json
import math
import unittest
from pathlib import Path

import numpy as np

from poge3d import Core, Model, PogeError, Param, reconstruct_root_frame
from poge3d.geometry import EPS, frame_l, rotation
from poge3d.model import Constraint


class IntentRegressionTests(unittest.TestCase):
    def siblings(self):
        core = Core()
        first = core.draw_start([0., 0., 1.])
        second = core.add_point(0, 1., math.pi / 2, .3)
        return core, first, second

    def assert_rejected_unchanged(self, core, action, code=None):
        snapshot = core.model.dumps()
        undo, redo = list(core._undo), list(core._redo)
        with self.assertRaises(PogeError) as caught:
            action()
        if code:
            self.assertEqual(caught.exception.code, code)
        self.assertEqual(core.model.dumps(), snapshot)
        self.assertEqual(core._undo, undo)
        self.assertEqual(core._redo, redo)
        core.evaluator.evaluate_all()
        # 失败详情必须可返回为 JSON，不允许 attempts 形成自引用。
        json.dumps(caught.exception.as_result())
        return caught.exception

    def direction_dot(self, core, first, second):
        return float(core.evaluator.frame(first)[:, 2] @ core.evaluator.frame(second)[:, 2])

    def test_existing_dimensions_are_editable_in_place(self):
        for method, first, second, slot in (("set_length", 2., 3., "r"),
                ("set_inner_angle", 1., 1.2, "a"), ("set_dihedral", .2, .3, "b")):
            with self.subTest(method=method):
                c, a, _ = self.siblings()
                original = getattr(c, method)(a, first)["constraint"]
                result = getattr(c, method)(a, second)
                self.assertEqual(result["constraint"], original)
                self.assertEqual(len(c.model.constraints), 1)
                self.assertAlmostEqual(c.evaluator.value(a, slot), math.pi-second if slot == "a" else second)

    def test_dimension_edit_supports_undo_and_redo(self):
        c, a, _ = self.siblings()
        c.perform("K1", lambda: c.set_length(a, 2.))
        snapshot = c.model.dumps()
        c.perform("K1", lambda: c.set_length(a, 3.))
        c.undo()
        self.assertEqual(c.model.dumps(), snapshot)
        c.redo()
        self.assertAlmostEqual(c.evaluator.value(a, "r"), 3.)

    def test_deep_parallel_and_perpendicular_random_frames(self):
        rng = np.random.default_rng(20261126)
        for kind in ("parallel", "perpendicular"):
            for _ in range(25):
                c = Core()
                parent = c.draw_start(rng.uniform(.3, 2., 3))
                for _ in range(2):
                    parent = c.add_point(parent, 1., rng.uniform(.3, 2.5), rng.uniform(0., 6.))
                target = c.add_point(parent, 1.2, .8, .2)
                base = c.add_point(0, 1., rng.uniform(.3, 2.5), rng.uniform(0., 6.))
                getattr(c, "set_"+kind)(target, base)
                dot = self.direction_dot(c, target, base)
                self.assertAlmostEqual(abs(dot) if kind == "parallel" else dot, 1. if kind == "parallel" else 0., places=11)

    def test_new_base_is_not_mistaken_for_old_relation(self):
        for kind, value in (("parallel", None), ("perpendicular", None), ("sib_angle", .7)):
            with self.subTest(kind=kind):
                c, base, target = self.siblings()
                other = c.add_point(0, 1., math.pi/2, math.acos(.8))
                args = () if value is None else (value,)
                getattr(c, "set_"+kind)(target, base, *args)
                result = getattr(c, "set_"+kind)(target, other, *args)
                self.assertNotEqual(result["info"], "I-REFERENCE")
                dot = self.direction_dot(c, target, other)
                if kind == "parallel":
                    self.assertAlmostEqual(abs(dot), 1., places=11)
                elif kind == "perpendicular":
                    self.assertAlmostEqual(dot, 0., places=11)
                else:
                    self.assertAlmostEqual(math.acos(np.clip(dot, -1, 1)), .7, places=11)

    def test_same_relation_is_idempotent(self):
        for method, extra in (("set_parallel", ()), ("set_perpendicular", ()),
                ("set_sib_angle", (.7,)), ("set_sib_distance", (1.,)), ("set_equal_length", ())):
            with self.subTest(method=method):
                c, base, target = self.siblings()
                first = getattr(c, method)(target, base, *extra)
                snapshot = c.model.dumps()
                again = getattr(c, method)(target, base, *extra)
                self.assertEqual(again["constraint"], first["constraint"])
                self.assertEqual(again["info"], "I-REFERENCE")
                self.assertEqual(c.model.dumps(), snapshot)

    def test_downstream_degeneracy_rolls_back_direct_edit(self):
        c, base, target = self.siblings()
        c.set_dihedral(base, .3)
        c.set_perpendicular(target, base)
        self.assert_rejected_unchanged(c, lambda: c.set_inner_angle(base, math.pi/2), "E-VERT-DEGENERATE")

    def test_downstream_degeneracy_rolls_back_perform_and_history(self):
        c, base, target = self.siblings()
        c.set_dihedral(base, .3)
        c.perform("K4", lambda: c.set_perpendicular(target, base))
        self.assert_rejected_unchanged(c, lambda: c.perform("K2", lambda: c.set_inner_angle(base, math.pi/2)), "E-VERT-DEGENERATE")

    def test_failed_edit_preserves_redo(self):
        c, base, target = self.siblings()
        c.set_dihedral(base, .3)
        c.perform("K4", lambda: c.set_perpendicular(target, base))
        c.perform("K1", lambda: c.set_length(base, 2.))
        c.undo()
        self.assert_rejected_unchanged(c, lambda: c.perform("K2", lambda: c.set_inner_angle(base, math.pi/2)))
        c.redo()
        self.assertAlmostEqual(c.evaluator.value(base, "r"), 2.)

    def test_direct_atomic_edits_cannot_commit_invalid_dependents(self):
        c, base, target = self.siblings()
        c.set_dihedral(base, .3)
        c.set_perpendicular(target, base)
        def edit():
            with c.atomic():
                c.model.nodes[base].a = Param.free(math.pi/2)
        self.assert_rejected_unchanged(c, edit, "E-VERT-DEGENERATE")

    def test_distance_survives_arm_length_edits(self):
        c, base, target = self.siblings()
        c.set_sib_distance(target, base, 1.)
        for radius in (1.2, 1.5, 2., 1.):
            c.set_length(base, radius)
            self.assertAlmostEqual(np.linalg.norm(c.evaluator.position(base)-c.evaluator.position(target)), 1., places=11)

    def test_distance_survives_target_radius_and_base_direction_edits(self):
        c, base, target = self.siblings()
        c.set_sib_distance(target, base, 1.)
        c.set_length(target, 1.4)
        c.set_inner_angle(base, 1.1)
        c.set_dihedral(base, .8)
        self.assertAlmostEqual(np.linalg.norm(c.evaluator.position(base)-c.evaluator.position(target)), 1., places=11)

    def test_impossible_distance_edit_rolls_back(self):
        c, base, target = self.siblings()
        c.set_sib_distance(target, base, 1.)
        c.set_length(base, 1.2)
        self.assert_rejected_unchanged(c, lambda: c.set_length(base, 3.), "E-TRIANGLE")

    def test_distance_expression_roundtrips_and_unbinds(self):
        c, base, target = self.siblings()
        relation = c.set_sib_distance(target, base, 1.)["constraint"]
        restored = Core(Model.loads(c.model.dumps()))
        restored.set_length(base, 1.4)
        self.assertAlmostEqual(np.linalg.norm(restored.evaluator.position(base)-restored.evaluator.position(target)), 1., places=12)
        before = restored.evaluator.position(target).copy()
        restored.remove_constraint(relation)
        self.assertTrue(np.allclose(restored.evaluator.position(target), before, atol=1e-12))
        self.assertEqual(restored.model.nodes[target].a.kind, "free")

    def test_old_constant_gamma_files_still_evaluate(self):
        c, base, target = self.siblings()
        c.set_sib_angle(target, base, .7)
        restored = Core(Model.loads(c.model.dumps()))
        self.assertAlmostEqual(self.direction_dot(restored, target, base), math.cos(.7), places=12)

    def test_fixed_pole_preserves_b_and_entire_subtree(self):
        for a in (0., math.pi):
            with self.subTest(a=a):
                c = Core(); c.init_root()
                target = c.add_point(0, 1., a, 1.2)
                child = c.add_point(target, 1., .8, .4)
                grandchild = c.add_point(child, .8, .6, .9)
                before = {i: c.evaluator.position(i).copy() for i in (target, child, grandchild)}
                c.fix(target)
                self.assertAlmostEqual(c.evaluator.value(target, "b"), 1.2)
                for i, position in before.items():
                    self.assertTrue(np.allclose(c.evaluator.position(i), position, atol=1e-12))
                restored = Core(Model.loads(c.model.dumps()))
                self.assertTrue(np.allclose(restored.evaluator.position(grandchild), before[grandchild], atol=1e-12))

    def test_fix_does_not_lock_ancestors(self):
        c = Core(); a = c.draw_start([1., 0., 0.]); b = c.add_point(a, 1., .8, .4)
        before = c.evaluator.position(b).copy()
        c.fix(b)
        c.set_length(a, 1.4)
        self.assertTrue(np.allclose(c.evaluator.position(b), before, atol=1e-12))
        self.assertFalse(c.model.is_fixed(a))

    def test_merge_at_pole_preserves_reference_b(self):
        c = Core(); anchor = c.draw_start([0., 0., 1.])
        target = c.add_point(0, 1., 0., 1.2)
        child = c.add_point(target, 1., .8, .4)
        before = c.evaluator.position(child).copy()
        c.merge(target, anchor)
        self.assertAlmostEqual(c.evaluator.value(target, "b"), 1.2)
        self.assertTrue(np.allclose(c.evaluator.position(child), before, atol=1e-12))

    def test_origin_cannot_receive_ignored_merge_relation(self):
        for reverse in (False, True):
            c = Core(); a = c.draw_start([1., 0., 0.])
            self.assert_rejected_unchanged(c, lambda: c.merge(a, 0) if reverse else c.merge(0, a), "E-RANGE")
            self.assertEqual(c.model.nodes[0].r.kind, "free")
            self.assertEqual(len(c.model.constraints), 0)

    def test_valid_deep_merge_to_origin_moves_only_nonroot(self):
        c = Core(); a = c.draw_start([1., 0., 0.]); b = c.add_point(a, 1., .8, .3)
        result = c.merge(0, b)
        self.assertEqual(result["info"], "I-ROLE-SWAPPED")
        self.assertTrue(np.allclose(c.evaluator.position(b), np.zeros(3), atol=1e-12))
        self.assertEqual(c.model.nodes[0].r.kind, "free")
        self.assertGreaterEqual(c.evaluator.value(b, "r"), EPS)

    def test_root_dimensions_are_rejected(self):
        c, _, _ = self.siblings()
        for method in ("set_length", "set_inner_angle", "set_dihedral"):
            self.assert_rejected_unchanged(c, lambda: getattr(c, method)(0, 1.), "E-ROOT")

    def test_fixed_first_or_last_remains_base_for_common_actions(self):
        for method, extra in (("set_parallel", ()), ("set_perpendicular", ()),
                ("set_equal_length", ()), ("set_sib_angle", (.7,)), ("set_sib_distance", (1.,)), ("merge", ())):
            for reverse in (False, True):
                with self.subTest(method=method, reverse=reverse):
                    c, fixed, free = self.siblings(); c.fix(fixed)
                    before = c.evaluator.position(fixed).copy()
                    args = (free, fixed) if reverse else (fixed, free)
                    result = getattr(c, method)(*args, *extra)
                    relation = c.model.constraints[result["constraint"]]
                    self.assertEqual(relation.refs, [free, fixed])
                    self.assertTrue(np.allclose(c.evaluator.position(fixed), before, atol=1e-12))
                    self.assertEqual(result["info"], None if reverse else "I-ROLE-SWAPPED")

    def test_blocked_first_direction_tries_second_side(self):
        c, first, second = self.siblings()
        c.set_inner_angle(first, math.pi-c.evaluator.value(first, "a"))
        c.set_dihedral(first, c.evaluator.value(first, "b"))
        snapshot = c.evaluator.position(first).copy()
        result = c.set_parallel(first, second)
        self.assertEqual(result["info"], "I-ROLE-SWAPPED")
        self.assertTrue(np.allclose(c.evaluator.position(first), snapshot))
        self.assertAlmostEqual(abs(self.direction_dot(c, first, second)), 1., places=12)

    def test_both_blocked_keep_snapshot_and_serializable_error(self):
        c, first, second = self.siblings()
        for target in (first, second):
            c.set_inner_angle(target, math.pi-c.evaluator.value(target, "a"))
            c.set_dihedral(target, c.evaluator.value(target, "b"))
        error = self.assert_rejected_unchanged(c, lambda: c.set_parallel(first, second), "E-DRIVEN-CONFLICT")
        self.assertEqual(len(error.params["attempts"]), 2)

    def test_move_to_parent_rejects_zero_and_subminimum_radii(self):
        for distance in (0., EPS/2):
            c = Core(); a = c.draw_start([1., 0., 0.])
            self.assert_rejected_unchanged(c, lambda: c.move_point(a, [distance, 0., 0.]), "E-RANGE")

    def test_move_allows_minimum_radius(self):
        c = Core(); a = c.draw_start([1., 0., 0.])
        c.move_point(a, [0., 0., EPS])
        self.assertEqual(c.evaluator.value(a, "r"), EPS)

    def test_dependent_merge_zero_radius_rejects_source_edit(self):
        c = Core(); parent = c.draw_start([1., 0., 0.])
        target = c.add_point(parent, 1., .8, .3)
        anchor = c.add_point(0, 2., math.pi/2, 0.)
        c.merge(target, anchor)
        self.assert_rejected_unchanged(c, lambda: c.set_length(anchor, 1.), "E-RANGE")

    def test_node_reference_cycle_without_slot_cycle_is_allowed(self):
        for order in (False, True):
            c, first, second = self.siblings()
            if order:
                c.set_sib_angle(second, first, .7)
                c.set_equal_length(first, second)
            else:
                c.set_equal_length(first, second)
                c.set_sib_angle(second, first, .7)
            c.set_length(second, 1.4)
            self.assertAlmostEqual(c.evaluator.value(first, "r"), 1.4)
            self.assertAlmostEqual(self.direction_dot(c, first, second), math.cos(.7), places=12)
            restored = Core(Model.loads(c.model.dumps()))
            restored.evaluator.evaluate_all()

    def test_independent_radius_and_world_direction_dependencies(self):
        c, first, second = self.siblings()
        c.set_equal_length(first, second)
        c.set_parallel(second, first)
        self.assertAlmostEqual(abs(self.direction_dot(c, first, second)), 1., places=12)

    def test_true_slot_cycle_is_rejected(self):
        c, first, second = self.siblings()
        c.set_equal_length(first, second)
        candidate = Constraint(id=99, kind="equal", refs=[second, first], writes=[{"node": second, "slot": "r"}])
        self.assert_rejected_unchanged(c, lambda: c._assert_no_dependency_cycle(candidate), "E-CYCLE")

    def test_true_direction_cycle_is_rejected(self):
        c, first, second = self.siblings()
        c.set_parallel(second, first)
        candidate = Constraint(id=99, kind="parallel", refs=[first, second],
            writes=[{"node": first, "slot": "a"}, {"node": first, "slot": "b"}],
            expression={"op": "direction", "reference": [0., 0.]})
        self.assert_rejected_unchanged(c, lambda: c._assert_no_dependency_cycle(candidate), "E-CYCLE")

    def test_root_frame_matches_original_axes(self):
        c = Core(); first = c.draw_start([1., 0., 0.])
        c.draw_extend(0, [0., 1., 1.])
        basis = reconstruct_root_frame(c.model, c.evaluator)
        self.assertTrue(np.allclose(basis[:, 0], [1., 0., 0.], atol=1e-12))
        self.assertTrue(np.allclose(basis[:, 2], np.array([0., -1., 1.])/math.sqrt(2), atol=1e-12))
        self.assertTrue(np.allclose(basis.T@basis, np.eye(3), atol=1e-12))
        self.assertAlmostEqual(np.linalg.det(basis), 1., places=12)

    def test_root_frame_external_rotation_and_translation(self):
        c, _, _ = self.siblings()
        canonical = reconstruct_root_frame(c.model, c.evaluator)
        rotate = rotation([.2, .5, .8], .7); offset = np.array([4., -2., 3.])
        external = {i: rotate@cache.p+offset for i, cache in c.evaluator.evaluate_all().items()}
        basis = reconstruct_root_frame(c.model, c.evaluator, external)
        self.assertTrue(np.allclose(basis, rotate@canonical, atol=1e-12))

    def test_root_frame_falls_back_to_first_natural_plane(self):
        c = Core(); a = c.draw_start([1., 0., 0.]); b = c.add_point(a, 1., math.pi/2, .6)
        basis = reconstruct_root_frame(c.model, c.evaluator)
        one = c.evaluator.position(a); two = c.evaluator.position(b)-one
        expected = np.cross(one, two); expected /= np.linalg.norm(expected)
        self.assertTrue(np.allclose(basis[:, 2], expected, atol=1e-12))

    def test_collinear_root_reports_degeneracy(self):
        c = Core(); c.draw_start([0., 0., 1.]); c.add_point(0, 2., 0., .3)
        self.assert_rejected_unchanged(c, lambda: reconstruct_root_frame(c.model, c.evaluator), "E-DEGENERATE")

    def test_invalid_distance_values_are_rejected(self):
        for value in (-1., math.nan, math.inf):
            c, first, second = self.siblings()
            self.assert_rejected_unchanged(c, lambda: c.set_sib_distance(first, second, value), "E-RANGE")

    def test_saved_model_has_no_coordinate_or_frame_truth(self):
        c, first, second = self.siblings(); c.set_sib_distance(second, first, 1.)
        data = json.loads(c.model.dumps())
        for key in ("cache", "rootPose", "world_positions"):
            self.assertNotIn(key, data)
        for node in data["nodes"]:
            for key in ("p", "F", "xyz", "position", "frame"):
                self.assertNotIn(key, node)

    def test_distance_result_retains_current_gamma_readout(self):
        c, base, target = self.siblings()
        result = c.set_sib_distance(target, base, 1.)
        self.assertAlmostEqual(result["gamma"], math.pi/3, places=12)

    def test_root_frame_is_independent_of_model_scale(self):
        for scale in (EPS, 1e-10, 1., 1e8):
            with self.subTest(scale=scale):
                c = Core(); c.init_root()
                c.add_point(0, scale, math.pi/2, 0.)
                c.add_point(0, scale, math.pi/2, math.pi/2)
                basis = reconstruct_root_frame(c.model, c.evaluator)
                self.assertTrue(np.allclose(basis, np.eye(3), atol=1e-12))

    def test_imported_ignored_root_driver_is_not_silently_evaluated(self):
        c, _, _ = self.siblings()
        relation = Constraint(id=99, kind="coincide", refs=[0, 1],
            writes=[{"node": 0, "slot": "r"}], expression={"op": "direct_coincide"})
        c.model.add_constraint(relation)
        c.model.nodes[0].r = Param.derived(99)
        c.evaluator.invalidate()
        with self.assertRaises(PogeError) as caught:
            c.evaluator.evaluate_all()
        self.assertEqual(caught.exception.code, "E-ROOT")

    def test_random_constraint_edits_preserve_relations_or_rollback(self):
        rng = np.random.default_rng(61226)
        for _ in range(25):
            c = Core(); ids = [c.draw_start([1., .5, .8])]
            for _ in range(4):
                ids.append(c.add_point(0, float(rng.uniform(.7, 1.6)),
                           float(rng.uniform(.3, 2.5)), float(rng.uniform(0., 6.))))
            for _ in range(60):
                first, second = rng.choice(ids, 2, replace=False).tolist()
                choice = int(rng.integers(9)); snapshot = c.model.dumps()
                amount = None
                try:
                    if choice == 0:
                        c.set_length(first, float(rng.uniform(.5, 2.)))
                    elif choice == 1:
                        c.set_inner_angle(first, float(rng.uniform(.2, 2.8)))
                    elif choice == 2:
                        c.set_dihedral(first, float(rng.uniform(0., 6.)))
                    elif choice == 3:
                        c.set_parallel(first, second)
                    elif choice == 4:
                        c.set_perpendicular(first, second)
                    elif choice == 5:
                        amount = float(rng.uniform(.3, 2.5))
                        c.set_sib_angle(first, second, amount)
                    elif choice == 6:
                        amount = float(rng.uniform(.4, 2.))
                        c.set_sib_distance(first, second, amount)
                    elif choice == 7:
                        c.set_equal_length(first, second)
                    elif c.model.constraints:
                        c.remove_constraint(int(rng.choice(list(c.model.constraints))))
                except PogeError as error:
                    self.assertEqual(c.model.dumps(), snapshot)
                    json.dumps(error.as_result())
                else:
                    dot = self.direction_dot(c, first, second)
                    if choice == 3:
                        self.assertAlmostEqual(abs(dot), 1., places=9)
                    elif choice == 4:
                        self.assertAlmostEqual(dot, 0., places=9)
                    elif choice == 5:
                        self.assertAlmostEqual(math.acos(np.clip(dot, -1, 1)), amount, places=9)
                    elif choice == 6:
                        gap = np.linalg.norm(c.evaluator.position(first)-c.evaluator.position(second))
                        self.assertAlmostEqual(gap, amount, places=8)
                    elif choice == 7:
                        self.assertAlmostEqual(c.evaluator.value(first, "r"), c.evaluator.value(second, "r"), places=9)
                c.evaluator.evaluate_all()
                for relation in c.model.constraints.values():
                    if relation.kind in ("gamma", "parallel", "perp"):
                        target, base = relation.refs
                        dot = self.direction_dot(c, target, base)
                        if relation.kind == "parallel":
                            self.assertAlmostEqual(abs(dot), 1., places=9)
                        elif relation.kind == "perp":
                            self.assertAlmostEqual(dot, 0., places=9)
                        elif "gamma" in relation.expression:
                            gap = np.linalg.norm(c.evaluator.position(target)-c.evaluator.position(base))
                            self.assertAlmostEqual(gap, relation.expression["gamma"]["distance"], places=8)
                        else:
                            self.assertAlmostEqual(math.acos(np.clip(dot, -1, 1)), relation.value, places=9)
                    elif relation.kind == "equal":
                        self.assertAlmostEqual(c.evaluator.value(relation.refs[0], "r"),
                                               c.evaluator.value(relation.refs[1], "r"), places=9)

    def test_circle_formula_in_normative_document_is_corrected(self):
        spec = next((Path(__file__).resolve().parents[2]/"规范文档").glob("03*.md")).read_text(encoding="utf-8")
        self.assertIn(r"C=\tfrac12(|d|^2+\rho^2-r_P^2)", spec)
        self.assertNotIn(r"C=\tfrac12(|d|^2+|u|^2+|w|^2-r_P^2)", spec)


if __name__ == "__main__":
    unittest.main()
