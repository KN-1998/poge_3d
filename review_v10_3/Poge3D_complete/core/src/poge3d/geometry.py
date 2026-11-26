"""区块 3 的无状态闭式几何函数。

约定与《求解器 公式 v2》完全一致：
* F 的列依次是 x、y、z 轴；z 是母点指向子点的方向。
* L(a,b)=Rz(b)@Ry(a)，位置 p=p_parent+r*(F_parent@L(a,b))[:,2]。
* 本文件不保存任何模型状态，不做迭代，也不读取渲染缓存。
"""

from __future__ import annotations

import math
from collections.abc import Iterable

import numpy as np

from .errors import PogeError

TAU = 2.0 * math.pi
EPS = 1.0e-12
LENGTH_TOL = 1.0e-8
ANGLE_TOL = 1.0e-11
EZ = np.array([0.0, 0.0, 1.0])
EX = np.array([1.0, 0.0, 0.0])
EY = np.array([0.0, 1.0, 0.0])


def vec(value: Iterable[float]) -> np.ndarray:
    """把输入复制成三维双精度向量，避免调用方数组被原地修改。"""
    out = np.array(tuple(value), dtype=float, copy=True)
    if out.shape != (3,) or not np.isfinite(out).all():
        raise PogeError("E-RANGE", slot="vector", got=str(value))
    return out


def unit(value: Iterable[float], *, code: str = "E-DEGENERATE") -> np.ndarray:
    """归一化；零向量没有方向，不能擅自补一个方向。"""
    out = vec(value)
    length = float(np.linalg.norm(out))
    if length <= EPS:
        raise PogeError(code, reason="zero-direction")
    return out / length


def wrap_pi(angle: float) -> float:
    """把角差映射到 [-π,π)，用于确定性分支代价。"""
    return (float(angle) + math.pi) % TAU - math.pi


def normalize_b(angle: float) -> float:
    """b 的定义域为 [0,2π)，并消除浮点 -0。"""
    out = float(angle) % TAU
    return 0.0 if out == 0.0 else out


def rz(angle: float) -> np.ndarray:
    c, s = math.cos(angle), math.sin(angle)
    return np.array([[c, -s, 0.0], [s, c, 0.0], [0.0, 0.0, 1.0]])


def ry(angle: float) -> np.ndarray:
    c, s = math.cos(angle), math.sin(angle)
    return np.array([[c, 0.0, s], [0.0, 1.0, 0.0], [-s, 0.0, c]])


def frame_l(a: float, b: float) -> np.ndarray:
    """本级相对标架；极点也只是普通矩阵，不引入另一套算法。"""
    return rz(b) @ ry(a)


def rotation(axis: Iterable[float], angle: float) -> np.ndarray:
    """Rodrigues 闭式旋转，供子树刚体运动测试使用。"""
    k = unit(axis)
    cross = np.array(
        [[0.0, -k[2], k[1]], [k[2], 0.0, -k[0]], [-k[1], k[0], 0.0]]
    )
    return np.eye(3) + math.sin(angle) * cross + (1.0 - math.cos(angle)) * (cross @ cross)


def inverse(
    parent_frame: np.ndarray,
    parent_position: Iterable[float],
    point: Iterable[float],
    *,
    previous_b: float = 0.0,
) -> tuple[float, float, float]:
    """把世界点反解为相对母点的 (r,a,b)。

    极点处 b 不影响自身方向，但必须保留旧值，因为它仍影响后代标架。
    新点没有旧值时由调用方使用默认 previous_b=0，对应零位面继承。
    """
    local = np.asarray(parent_frame, dtype=float).T @ (vec(point) - vec(parent_position))
    r = float(np.linalg.norm(local))
    horizontal = math.hypot(float(local[0]), float(local[1]))
    a = math.atan2(horizontal, float(local[2]))
    b = normalize_b(math.atan2(float(local[1]), float(local[0]))) if horizontal > EPS else normalize_b(previous_b)
    return r, a, b


def forward_local(r: float, a: float, b: float) -> tuple[np.ndarray, np.ndarray]:
    """返回母点局部坐标中的相对标架和相对位置。"""
    frame = frame_l(a, b)
    return frame, r * frame[:, 2]


def gamma_from_distance(r_a: float, r_b: float, distance: float) -> float:
    """E5：兄弟距离与兄弟夹角共用此空间夹角，不生成第二种约束。"""
    if not all(math.isfinite(value) for value in (r_a, r_b, distance)) or distance < 0.0:
        raise PogeError("E-RANGE", slot="distance", got=distance)
    if min(r_a, r_b) < EPS:
        raise PogeError("E-TRIANGLE", rA=r_a, rB=r_b, x=distance)
    lower, upper = abs(r_a - r_b), r_a + r_b
    if distance < lower - LENGTH_TOL or distance > upper + LENGTH_TOL:
        raise PogeError("E-TRIANGLE", rA=r_a, rB=r_b, x=distance)
    cosine = (r_a * r_a + r_b * r_b - distance * distance) / (2.0 * r_a * r_b)
    # 仅裁剪舍入越界；真正的三角形无解已在上面报错。
    return math.acos(max(-1.0, min(1.0, cosine)))


def distance_from_gamma(r_a: float, r_b: float, gamma: float) -> float:
    """余弦定理的反向读数，仅用于验算；与闭式 gamma 算子共用。"""
    return math.sqrt(max(0.0, r_a * r_a + r_b * r_b - 2.0 * r_a * r_b * math.cos(gamma)))


def perpendicular_component(direction: Iterable[float], axis: Iterable[float]) -> np.ndarray:
    """从 direction 去掉 axis 分量；返回值未归一化，便于调用方判退化。"""
    d, k = vec(direction), unit(axis)
    return d - float(d @ k) * k


def cone_direction(
    axis: Iterable[float],
    reference_direction: Iterable[float],
    gamma: float,
    *,
    fallback_x: Iterable[float] = EX,
    fallback_y: Iterable[float] = EY,
) -> np.ndarray:
    """E5 的位移最小支：reference 决定 e1，不在圆锥上额外扭转。

    reference_direction 是闭式算式中的参考方向常量，不是新增的 φ 槽。
    当参考方向与锥轴平行时，严格按公式 v2 依次尝试母标架 x、y。
    """
    z_a = unit(axis)
    reference = unit(reference_direction)
    e1_raw = perpendicular_component(reference, z_a)
    if np.linalg.norm(e1_raw) <= EPS:
        e1_raw = perpendicular_component(vec(fallback_x), z_a)
    if np.linalg.norm(e1_raw) <= EPS:
        e1_raw = perpendicular_component(vec(fallback_y), z_a)
    if np.linalg.norm(e1_raw) <= EPS:
        raise PogeError("E-DEGENERATE", kind="gamma-cone")
    e1 = unit(e1_raw)
    e2 = np.cross(z_a, e1)
    return math.cos(gamma) * z_a + math.sin(gamma) * e1


def project_perpendicular(reference_direction: Iterable[float], axis: Iterable[float]) -> np.ndarray:
    """E4b：垂直约束只取离现方向最近的投影，平行时绝不任意兜底。"""
    projected = perpendicular_component(reference_direction, axis)
    if np.linalg.norm(projected) <= EPS:
        raise PogeError("E-VERT-DEGENERATE", reason="parallel-directions")
    return unit(projected)


def parallel_direction(reference_direction: Iterable[float], target: Iterable[float]) -> np.ndarray:
    """E4a：平行取离现方向近的一侧；点积为零时按公式取正号。"""
    reference, target_unit = unit(reference_direction), unit(target)
    sign = 1.0 if float(reference @ target_unit) >= 0.0 else -1.0
    return sign * target_unit


def branch_cost(
    before: tuple[float, float, float],
    after: tuple[float, float, float],
    *,
    reference_length: float = 1.0,
    changed_slots: Iterable[str] = ("r", "a", "b"),
) -> float:
    """G-09 的归一化代价 J；长度和角度绝不直接混加。"""
    slots = tuple(changed_slots)
    values = dict(zip(("r", "a", "b"), before, strict=True))
    replacements = dict(zip(("r", "a", "b"), after, strict=True))
    cost = 0.0
    for slot in slots:
        delta = replacements[slot] - values[slot]
        if slot == "r":
            cost += (delta / reference_length) ** 2
        else:
            cost += wrap_pi(delta) ** 2
    return float(cost)


def mother_radial_roots(
    mother_position: Iterable[float],
    mother_axis: Iterable[float],
    target: Iterable[float],
    child_radius: float,
    old_mother_radius: float,
) -> list[float]:
    """合并上溯母点 r 的二次方程；返回按 |Δr| 排序的新 r_M。"""
    m, z, q = vec(mother_position), unit(mother_axis), vec(target)
    g = q - m
    zg = float(z @ g)
    discriminant = zg * zg - float(g @ g) + child_radius * child_radius
    if discriminant < -LENGTH_TOL:
        return []
    root = math.sqrt(max(0.0, discriminant))
    candidates = [old_mother_radius + zg + root, old_mother_radius + zg - root]
    valid = sorted({value for value in candidates if value >= EPS}, key=lambda value: abs(value - old_mother_radius))
    return valid


def circle_sphere_angles(
    center: Iterable[float],
    rotating_vector: Iterable[float],
    axis: Iterable[float],
    target: Iterable[float],
    radius: float,
) -> list[float]:
    """母点 a/b 的圆—球交点，返回 0、1 或 2 个闭式角度。"""
    h, v, k, q = vec(center), vec(rotating_vector), unit(axis), vec(target)
    u = v - k * float(k @ v)
    w = np.cross(k, u)
    c0 = h + k * float(k @ v)
    d = q - c0
    aa, bb = float(d @ u), float(d @ w)
    # |d-u cos(t)-w sin(t)|²=R²。由于 |u|=|w|，旋转向量的
    # 平方模是 rho²，而不是 |u|²+|w|²；后者会把方程整体抬高。
    rho_squared = 0.5 * (float(u @ u) + float(w @ w))
    cc = 0.5 * (float(d @ d) + rho_squared - radius * radius)
    amplitude = math.hypot(aa, bb)
    if amplitude <= EPS:
        return [0.0] if abs(cc) <= LENGTH_TOL else []
    ratio = cc / amplitude
    if ratio < -1.0 - ANGLE_TOL or ratio > 1.0 + ANGLE_TOL:
        return []
    delta = math.acos(max(-1.0, min(1.0, ratio)))
    phase = math.atan2(bb, aa)
    return sorted({wrap_pi(phase - delta), wrap_pi(phase + delta)}, key=abs)
