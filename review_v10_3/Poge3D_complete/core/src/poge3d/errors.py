"""Poge3D 的结构化错误。

错误码只使用《区块4 动作清单 v3》§6 已经列出的名字。
界面可以根据 code 与 params 生成小字；核心库不生成新的产品文案。
"""

from __future__ import annotations

from typing import Any


class PogeError(Exception):
    """一次命令的受控失败；调用方必须回滚整个事务。"""

    def __init__(self, code: str, **params: Any) -> None:
        super().__init__(code)
        self.code = code
        self.params = params

    def as_result(self) -> dict[str, Any]:
        """动作清单约定的失败返回形。"""
        return {"ok": False, "code": self.code, "params": self.params}


def require(condition: bool, code: str = "E-PRECOND", **params: Any) -> None:
    """前置条件不满足时立即失败，不留下半次写入。"""
    if not condition:
        raise PogeError(code, **params)
