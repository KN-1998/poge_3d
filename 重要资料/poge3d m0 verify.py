"""poge_3d · M0 数值验证（帧链与审查报告里的公式）
运行：python3 poge3d_m0_verify.py
节点 0 = 根（F=I, p=0）；其余节点 (parent, r, a, b)，parent 序号必须小于自身。
"""
import numpy as np
rng = np.random.default_rng(7)
TAU = 2 * np.pi

def Rz(t): c, s = np.cos(t), np.sin(t); return np.array([[c, -s, 0], [s, c, 0], [0, 0, 1]])
def Ry(t): c, s = np.cos(t), np.sin(t); return np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]])
def L(a, b): return Rz(b) @ Ry(a)
def rot(axis, t):
    k = axis / np.linalg.norm(axis)
    K = np.array([[0, -k[2], k[1]], [k[2], 0, -k[0]], [-k[1], k[0], 0]])
    return np.eye(3) + np.sin(t) * K + (1 - np.cos(t)) * K @ K

def evaluate(T):
    n = len(T); F = [np.eye(3)] * n; P = [np.zeros(3)] * n
    for i in range(1, n):
        m, r, a, b = T[i]
        F[i] = F[m] @ L(a, b); P[i] = P[m] + r * F[i][:, 2]
    return F, P

def inverse(Fm, pm, p, b_prev=0.0, eps=1e-12):
    u = Fm.T @ (p - pm); r = np.linalg.norm(u); h = np.hypot(u[0], u[1])
    a = np.arctan2(h, u[2]); b = np.arctan2(u[1], u[0]) % TAU if h > eps else b_prev
    return r, a, b

def children(T, i): return [j for j in range(1, len(T)) if T[j][0] == i]
def subtree(T, i):
    out = [i]
    for j in range(1, len(T)):
        if T[j][0] in out: out.append(j)
    return out

def rand_node(m): return (m, rng.uniform(.5, 2), rng.uniform(.2, np.pi - .2), rng.uniform(0, TAU))
def rand_tree(n):
    T = [None]
    for i in range(1, n): T.append(rand_node(rng.integers(0, i)))
    return T
def add_spec(T, parent, spec):
    """spec: [(相对序号(0=parent), r, a, b), ...]，返回新增节点序号列表"""
    ids = [parent]
    for rel, r, a, b in spec:
        T.append((ids[rel], r, a, b)); ids.append(len(T) - 1)
    return ids[1:]
def rand_spec(k=6): return [(int(rng.integers(0, i + 1)), rng.uniform(.5, 2), rng.uniform(.2, np.pi - .2), rng.uniform(0, TAU)) for i in range(k)]

results = []
def check(name, err, tol=1e-10):
    ok = err < tol; results.append(ok); print(f"{'PASS' if ok else 'FAIL'}  {name:<58} max err = {err:.2e}")

# T1 前向 → 反解还原
T = rand_tree(40); F, P = evaluate(T); e = 0
for i in range(1, len(T)):
    m, r, a, b = T[i]; r2, a2, b2 = inverse(F[m], P[m], P[i])
    e = max(e, abs(r - r2), abs(a - a2), abs(((b - b2 + np.pi) % TAU) - np.pi))
check("T1 前向→反解还原三元组", e)

# T2 单参数编辑 = 子树刚体变换
e = 0
for _ in range(200):
    T = rand_tree(30); F, P = evaluate(T); N = int(rng.integers(1, len(T))); m, r, a, b = T[N]; S = subtree(T, N)
    kind = rng.integers(0, 3); d = rng.uniform(-1, 1); T2 = list(T)
    if kind == 0: T2[N] = (m, r + d, a, b); sh = d * F[N][:, 2]; f = lambda p: p + sh
    elif kind == 1:
        T2[N] = (m, r, a + d, b); R = rot(F[m] @ Rz(b) @ np.array([0, 1, 0.]), d); f = lambda p: P[m] + R @ (p - P[m])
    else:
        T2[N] = (m, r, a, b + d); R = rot(F[m][:, 2], d); f = lambda p: P[m] + R @ (p - P[m])
    _, Q = evaluate(T2)
    for i in range(len(T)):
        exp = f(P[i]) if i in S else P[i]; e = max(e, np.abs(Q[i] - exp).max())
check("T2 改 r/a/b = 子树平移/绕轴旋转（其余节点不动）", e)

# T3 镜像：首层 b→2β−b，更深 b→−b；T4 旋转：首层 b→b+ω
e3 = e4 = 0
for _ in range(200):
    T = [None, (0, 1.3, 1.1, 0.4)]; A = 1; spec = rand_spec(); beta, om = rng.uniform(0, TAU), rng.uniform(0, TAU)
    B = add_spec(T, A, spec)
    mir = [(rel, r, a, (2 * beta - b) % TAU if rel == 0 else -b) for rel, r, a, b in spec]
    rotd = [(rel, r, a, (b + om) % TAU if rel == 0 else b) for rel, r, a, b in spec]
    C = add_spec(T, A, mir); D = add_spec(T, A, rotd); F, P = evaluate(T)
    n = F[A] @ np.array([-np.sin(beta), np.cos(beta), 0.]); R = rot(F[A][:, 2], om)
    for x, y, z in zip(B, C, D):
        refl = P[x] - 2 * ((P[x] - P[A]) @ n) * n
        e3 = max(e3, np.abs(P[y] - refl).max())
        e4 = max(e4, np.abs(P[z] - (P[A] + R @ (P[x] - P[A]))).max())
check("T3 镜像复制（首层 2β−b，更深 −b）= 反射", e3)
check("T4 旋转复制（首层 b+ω，更深不变）= 绕轴旋转", e4)

# T5 极点补偿：a_M=0 → 子点 b += b_M；a_M=π → b −= b_M
e = 0
for pole, sg in ((0.0, +1), (np.pi, -1)):
    for _ in range(100):
        T = [None, (0, 1.0, 0.9, 0.3)]; bm = rng.uniform(0, TAU); T.append((1, 1.2, pole, bm)); M = 2
        spec = rand_spec(); K = add_spec(T, M, spec); F, P = evaluate(T)
        T2 = [None, T[1], (1, 1.2, pole, 0.0)]
        add_spec(T2, M, [(rel, r, a, (b + sg * bm) % TAU if rel == 0 else b) for rel, r, a, b in spec])
        F2, P2 = evaluate(T2)
        for i in K: e = max(e, np.abs(P[i] - P2[i]).max())
check("T5 极点处 b_M:=0 并补偿子点 b，所有后代位置不变", e)

# T6 重挂：新三元组 + 直接子点重算 + 孙点 b −= φ（φ 为直接子点标架的扭转差）
e_ok = e_naive = 0
for _ in range(100):
    T = [None, (0, 1.5, 1.0, 0.5), (0, 1.5, 2.0, 2.0)]; M, M2 = 1, 2
    T.append((M, 1.1, 0.8, 1.7)); N = 3; ch = add_spec(T, N, rand_spec(8)); F, P = evaluate(T); S = subtree(T, N)
    r, a, b = inverse(F[M2], P[M2], P[N]); T2 = list(T); T2[N] = (M2, r, a, b); F2 = F[M2] @ L(a, b)  # F_N'
    for c in children(T, N):                       # 直接子点：由世界位置反解
        r_, a_, b_ = inverse(F2, P[N], P[c]); T2[c] = (N, r_, a_, b_)
        phi = np.arctan2((F[c].T @ (F2 @ L(a_, b_)))[1, 0], (F[c].T @ (F2 @ L(a_, b_)))[0, 0])
        for g in children(T, c): T2[g] = (c, T[g][1], T[g][2], (T[g][3] - phi) % TAU)
    _, Q = evaluate(T2)
    for i in S: e_ok = max(e_ok, np.abs(Q[i] - P[i]).max())
    T3 = list(T); T3[N] = (M2, r, a, b); _, Q3 = evaluate(T3)   # 不补偿
    for i in S: e_naive = max(e_naive, np.abs(Q3[i] - P[i]).max())
check("T6 重挂：直接子点重算 + 孙点 b−=φ，整棵子树位置不变", e_ok)
print(f"      （对照：不做补偿时子树最大位移 {e_naive:.2e}，说明补偿是必须的）")

# T7 兄弟距离 (γ, φ)
e = 0
for _ in range(300):
    rA, rB = rng.uniform(.5, 2), rng.uniform(.5, 2); x = rng.uniform(abs(rA - rB) + 1e-3, rA + rB - 1e-3)
    aA, bA = rng.uniform(.2, 2.9), rng.uniform(0, TAU); phi = rng.uniform(0, TAU)
    g = np.arccos((rA**2 + rB**2 - x**2) / (2 * rA * rB)); FA = L(aA, bA)
    d = np.cos(g) * FA[:, 2] + np.sin(g) * (np.cos(phi) * FA[:, 0] + np.sin(phi) * FA[:, 1])
    aB, bB = np.arctan2(np.hypot(d[0], d[1]), d[2]), np.arctan2(d[1], d[0])
    T = [None, (0, rA, aA, bA), (0, rB, aB, bB)]; _, P = evaluate(T); e = max(e, abs(np.linalg.norm(P[1] - P[2]) - x))
check("T7 兄弟距离：(γ,φ) 参数化后 |AB| = x，φ 任意", e)

# Z 零位面：x_P 落在 (G,M,P) 平面内且指向 G 侧；b = 二面角（同侧为 0）
e_pl = e_dih = 0; side = True
for _ in range(300):
    T = [None, (0, 1.1, 0.9, 0.2), (1, 1.3, rng.uniform(.3, 2.8), rng.uniform(0, TAU)),
         (2, 1.2, rng.uniform(.3, 2.8), rng.uniform(0, TAU)), (3, 1.0, rng.uniform(.3, 2.8), rng.uniform(0, TAU))]
    F, P = evaluate(T); G, M, Pp, Q = P[1], P[2], P[3], P[4]
    n = np.cross(M - G, Pp - M); n /= np.linalg.norm(n); e_pl = max(e_pl, abs(F[3][:, 0] @ n))
    side &= bool(F[3][:, 0] @ (G - M) > 0)
    b1, b2, b3 = M - G, Pp - M, Q - Pp; n1, n2 = np.cross(b1, b2), np.cross(b2, b3)
    m1 = np.cross(n1, b2 / np.linalg.norm(b2)); dih = np.arctan2(m1 @ n2, n1 @ n2)
    bq = T[4][3] % TAU; e_dih = max(e_dih, min(abs(abs(dih) - min(bq, TAU - bq)), 1))
check("Z1 零位面：x_P 在 (G,M,P) 平面内", e_pl)
check("Z2 x_P 指向 G 一侧（同侧）", 0.0 if side else 1.0)
check("Z3 b 等于链 G–M–P–Q 的二面角（取绝对值，同侧为 0）", e_dih)

print("\n全部通过" if all(results) else "\n有失败项")
