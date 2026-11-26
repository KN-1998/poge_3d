"""Poge3D v10.3 无头参考核心。

公开入口保持少而明确：Model 管稳定层，Core 管命令与事务，Evaluator
管缓存求值，Session 管不入文件的交互状态。网页和 Agent 应共用这些入口。
"""

from .engine import Core
from .errors import PogeError
from .model import Constraint, Model, Node, Param
from .session import InteractionConfig, Session, selection_roots
from .solver import Cache, Evaluator, reconstruct_root_frame

__all__ = [
    "Cache",
    "Constraint",
    "Core",
    "Evaluator",
    "InteractionConfig",
    "Model",
    "Node",
    "Param",
    "PogeError",
    "Session",
    "reconstruct_root_frame",
    "selection_roots",
]
