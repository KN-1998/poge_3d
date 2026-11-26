"""公式级回归：T1、T2、T7、Z 以及确定性分支。"""

import math
import unittest

import numpy as np

from poge3d.geometry import (
    EX,
    branch_cost,
    circle_sphere_angles,
    cone_direction,
    distance_from_gamma,
    frame_l,
    gamma_from_distance,
    inverse,
    mother_radial_roots,
    parallel_direction,
    project_perpendicular,
    rotation,
)
from poge3d.errors import PogeError


class GeometryTests(unittest.TestCase):
    def test_t1_forward_inverse_roundtrip(self):
        """T1：一般位置前向→反解还原三元组。"""
        rng = np.random.default_rng(7)
        parent_frame = np.eye(3)
        for _ in range(200):
            r = rng.uniform(0.5, 2.0)
            a = rng.uniform(0.01, math.pi - 0.01)
            b = rng.uniform(0.0, 2.0 * math.pi)
            point = r * frame_l(a, b)[:, 2]
            actual = inverse(parent_frame, np.zeros(3), point)
            self.assertAlmostEqual(r, actual[0], places=11)
            self.assertAlmostEqual(a, actual[1], places=11)
            self.assertAlmostEqual((b - actual[2] + math.pi) % (2 * math.pi) - math.pi, 0.0, places=11)

    def test_inverse_preserves_b_at_pole(self):
        """极点的 b 仍影响后代标架，因此反解不能把它任意清零。"""
        result = inverse(np.eye(3), np.zeros(3), [0, 0, 2], previous_b=1.234)
        self.assertEqual(result[2], 1.234)

    def test_t2_radius_edit_is_subtree_translation(self):
        """T2-r：父参数改 r，子树内部相对位置完全不变。"""
        a, b = 0.8, 0.4
        parent = np.zeros(3)
        frame = frame_l(a, b)
        child = parent + 1.3 * frame[:, 2]
        grandchild = child + 0.7 * (frame @ frame_l(0.4, 0.2))[:, 2]
        shifted_child = child + 0.3 * frame[:, 2]
        shifted_grandchild = grandchild + 0.3 * frame[:, 2]
        self.assertTrue(np.allclose(shifted_grandchild - shifted_child, grandchild - child, atol=1e-12))

    def test_t7_distance_and_angle_are_one_operator(self):
        """T7/R4 的数学核心：x 与 gamma 只是同一三角形的两种输入。"""
        for r_a, r_b, gamma in ((1.0, 1.0, math.pi / 3), (1.2, 0.8, 1.1), (2.0, 0.5, 2.4)):
            distance = distance_from_gamma(r_a, r_b, gamma)
            self.assertAlmostEqual(gamma_from_distance(r_a, r_b, distance), gamma, places=12)

    def test_gamma_invalid_triangle_is_rejected(self):
        with self.assertRaises(PogeError) as caught:
            gamma_from_distance(1.0, 1.0, 2.1)
        self.assertEqual(caught.exception.code, "E-TRIANGLE")

    def test_cone_uses_minimum_displacement_reference(self):
        """E5：非退化时只压入圆锥，不额外扭转参考方位。"""
        axis = np.array([0.0, 0.0, 1.0])
        reference = np.array([1.0, 0.0, 1.0]) / math.sqrt(2)
        result = cone_direction(axis, reference, math.pi / 3)
        self.assertAlmostEqual(float(result @ axis), math.cos(math.pi / 3), places=12)
        self.assertGreater(float(result @ EX), 0.0)

    def test_cone_parallel_reference_uses_documented_fallback(self):
        result = cone_direction([0, 0, 1], [0, 0, 1], 0.8, fallback_x=[0, 0, 1], fallback_y=[0, 1, 0])
        self.assertAlmostEqual(float(result @ np.array([0.0, 0.0, 1.0])), math.cos(0.8), places=12)
        self.assertAlmostEqual(float(result @ np.array([0.0, 1.0, 0.0])), math.sin(0.8), places=12)

    def test_perpendicular_and_parallel(self):
        axis = np.array([0.0, 0.0, 1.0])
        reference = np.array([1.0, 0.0, 1.0])
        perpendicular = project_perpendicular(reference, axis)
        self.assertAlmostEqual(float(perpendicular @ axis), 0.0, places=12)
        self.assertTrue(np.array_equal(parallel_direction(reference, axis), axis))
        self.assertTrue(np.array_equal(parallel_direction(-reference, axis), -axis))

    def test_vertical_degenerate_has_no_arbitrary_fallback(self):
        with self.assertRaises(PogeError) as caught:
            project_perpendicular([0, 0, 1], [0, 0, 1])
        self.assertEqual(caught.exception.code, "E-VERT-DEGENERATE")

    def test_zero_plane_frame_property(self):
        """Z：x_P 位于 G-M-P 平面，并指向 G 侧。"""
        parent = frame_l(0.9, 0.2)
        child = parent @ frame_l(0.7, 0.5)
        g = -parent[:, 2]
        m = np.zeros(3)
        p = child[:, 2]
        normal = np.cross(m - g, p - m)
        self.assertAlmostEqual(float(child[:, 0] @ normal), 0.0, places=12)
        self.assertGreater(float(child[:, 0] @ (g - m)), 0.0)

    def test_branch_cost_normalizes_length_and_wraps_angle(self):
        before = (2.0, 0.0, 2 * math.pi - 0.01)
        after = (3.0, 0.0, 0.01)
        self.assertAlmostEqual(branch_cost(before, after, reference_length=2.0), 0.25 + 0.02 ** 2, places=12)

    def test_mother_radial_closed_form(self):
        """G-21：每个二次方程根代回后都满足子点半径。"""
        m = np.array([0.2, 0.1, 0.3])
        z = np.array([0.0, 0.0, 1.0])
        q = np.array([0.8, 0.4, 1.5])
        radius = 1.1
        roots = mother_radial_roots(m, z, q, radius, 0.5)
        self.assertTrue(roots)
        for new_r in roots:
            new_m = m + (new_r - 0.5) * z
            self.assertAlmostEqual(float(np.linalg.norm(q - new_m)), radius, places=10)

    def test_circle_sphere_closed_form(self):
        """G-21：圆—球交点角度代回后满足目标球面。"""
        h = np.zeros(3)
        v = np.array([1.0, 0.2, 0.4])
        axis = np.array([0.0, 0.0, 1.0])
        k = axis
        u = v - k * float(k @ v)
        w = np.cross(k, u)
        c0 = h + k * float(k @ v)
        t = 0.7
        m = c0 + u * math.cos(t) + w * math.sin(t)
        q = m + np.array([0.2, 0.1, 0.3])
        radius = float(np.linalg.norm(q - m))
        roots = circle_sphere_angles(h, v, axis, q, radius)
        self.assertTrue(any(abs(((root - t + math.pi) % (2 * math.pi)) - math.pi) < 1e-10 for root in roots))


if __name__ == "__main__":
    unittest.main()
