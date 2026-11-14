"""Factor DSL: tokenizer, recursive-descent parser, frozen AST, canonical form and tree distance.

ASCII only: `+ - * / > <`, unary `-`, numbers, `$field`, `name(args)` and parentheses. Window
arguments must be integer literals, so a factor can never be asked to look at the future
(`ref($close, -1)` is rejected at parse time). Evaluation lives in factor_ops.py.
"""

from __future__ import annotations

import math
import re
from collections.abc import Iterable
from dataclasses import dataclass
from itertools import combinations

from .panel import FIELDS

MAX_WINDOW = 250
MAX_LENGTH = 4000  # characters; room for the canonical form of any accepted tree (<= 128 nodes x 28)
MAX_DEPTH = 32  # tree depth, a leaf being 1; parentheses are not nodes
MAX_NODES = 128
_MAX_PARSE_DEPTH = 100  # syntactic nesting (parentheses, calls, unary minus): only a RecursionError guard
ACCEPTED_SYNTAX = "numbers, $field, name(args), + - * / > < ( ) , and unary -"


@dataclass(frozen=True)
class Num:
    value: float


@dataclass(frozen=True)
class Field:
    name: str


@dataclass(frozen=True)
class Call:
    op: str
    args: tuple


Node = Num | Field | Call


@dataclass(frozen=True)
class Spec:
    arity: int
    window_pos: int | None = None
    min_window: int = 1
    quantile_pos: int | None = None


OPERATORS: dict[str, Spec] = {
    **{op: Spec(2) for op in ("add", "sub", "mul", "div", "gt", "lt", "greater", "less")},
    **{op: Spec(1) for op in ("neg", "log", "abs", "sign", "rank", "zscore")},
    **{op: Spec(2, 1) for op in ("ref", "delta", "ts_mean", "ts_sum", "ts_max", "ts_min")},
    **{op: Spec(2, 1) for op in ("ts_argmax", "ts_argmin")},
    **{op: Spec(2, 1, 2) for op in ("ts_std", "ts_rank", "ts_slope", "ts_rsquare", "ts_resi")},
    "ts_quantile": Spec(3, 1, 2, 2),
    "ts_corr": Spec(3, 2, 2),
}
_INFIX = {"+": "add", "-": "sub", "*": "mul", "/": "div", ">": "gt", "<": "lt"}

_SPACE = re.compile(r"\s*", re.ASCII)
_TOKEN = re.compile(
    r"\s*(?:(?P<num>[0-9]+(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?)|(?P<field>\$[A-Za-z_]\w*)"
    r"|(?P<name>[A-Za-z_]\w*)|(?P<punct>[-+*/<>(),]))",
    re.ASCII,
)


def _tokenize(text: str) -> list[tuple[str, str]]:
    if len(text) > MAX_LENGTH:
        raise ValueError(f"factor expression is {len(text)} characters; the limit is {MAX_LENGTH}")
    tokens, pos = [], 0
    while True:
        pos = _SPACE.match(text, pos).end()
        if pos == len(text):
            return tokens
        m = _TOKEN.match(text, pos)
        if not m:
            raise ValueError(f"unexpected {text[pos]!r} in factor expression; accepted: {ACCEPTED_SYNTAX}")
        tokens.append((m.lastgroup, m.group(m.lastgroup)))
        pos = m.end()


class _Parser:
    def __init__(self, tokens: list[tuple[str, str]]):
        self.tokens, self.i = tokens, 0
        self.depth = 0

    def peek(self) -> str | None:
        return self.tokens[self.i][1] if self.i < len(self.tokens) else None

    def take(self) -> tuple[str, str]:
        if self.i >= len(self.tokens):
            raise ValueError(f"unexpected end of expression; accepted: {ACCEPTED_SYNTAX}")
        self.i += 1
        return self.tokens[self.i - 1]

    def expect(self, punct: str) -> None:
        kind, text = self.take()
        if kind != "punct" or text != punct:
            raise ValueError(f"expected {punct!r} but found {text!r}")

    def enter(self) -> None:
        self.depth += 1
        if self.depth > _MAX_PARSE_DEPTH:
            raise ValueError(f"factor expression is nested too deeply; the limit is {_MAX_PARSE_DEPTH}")

    def cmp(self) -> Node:
        self.enter()
        left = self.add()
        if self.peek() in (">", "<"):
            op = _INFIX[self.take()[1]]
            left = Call(op, (left, self.add()))
        self.depth -= 1
        return left

    def add(self) -> Node:
        node = self.mul()
        while self.peek() in ("+", "-"):
            op = _INFIX[self.take()[1]]
            node = Call(op, (node, self.mul()))
        return node

    def mul(self) -> Node:
        node = self.unary()
        while self.peek() in ("*", "/"):
            op = _INFIX[self.take()[1]]
            node = Call(op, (node, self.unary()))
        return node

    def unary(self) -> Node:
        if self.peek() == "-":
            self.take()
            self.enter()
            node = self.unary()
            self.depth -= 1
            if isinstance(node, Num):
                return Num(-node.value)
            return Call("neg", (node,))
        return self.atom()

    def atom(self) -> Node:
        kind, text = self.take()
        if kind == "num":
            value = float(text)
            if not math.isfinite(value):
                raise ValueError(f"number {text[:20]!r} is not finite")
            return Num(value)
        if kind == "field":
            if text[1:] not in FIELDS:
                raise ValueError(f"unknown field {text!r}; fields: {', '.join(FIELDS)}")
            return Field(text[1:])
        if kind == "name":
            return self.call(text)
        if text == "(":
            node = self.cmp()
            self.expect(")")
            return node
        raise ValueError(f"unexpected {text!r}; accepted: {ACCEPTED_SYNTAX}")

    def call(self, op: str) -> Node:
        if op not in OPERATORS:
            raise ValueError(f"unknown operator {op!r}; operators: {', '.join(OPERATORS)}")
        self.expect("(")
        args: list[Node] = []
        if self.peek() != ")":
            args.append(self.cmp())
            while self.peek() == ",":
                self.take()
                args.append(self.cmp())
        self.expect(")")
        return _checked(op, tuple(args))


def _checked(op: str, args: tuple) -> Node:
    spec = OPERATORS[op]
    if len(args) != spec.arity:
        raise ValueError(f"{op} takes {spec.arity} argument(s), got {len(args)}")
    if op == "neg" and isinstance(args[0], Num):
        return Num(-args[0].value)  # like unary minus: the canonical form prints both as -5
    if spec.window_pos is not None:
        w = args[spec.window_pos]
        if not (isinstance(w, Num) and w.value.is_integer()):
            raise ValueError(f"{op}: window must be an integer literal")
        if w.value < spec.min_window:
            raise ValueError(f"{op}: window must be ≥ {spec.min_window}")
        if w.value > MAX_WINDOW:
            raise ValueError(f"{op}: window must be ≤ {MAX_WINDOW}")
    if spec.quantile_pos is not None:
        q = args[spec.quantile_pos]
        if not (isinstance(q, Num) and 0 < q.value < 1):
            raise ValueError(f"{op}: quantile q must be a literal in (0, 1)")
    return Call(op, args)


def parse(text: str) -> Node:
    tokens = _tokenize(text)
    if not tokens:
        raise ValueError(f"empty factor expression; accepted: {ACCEPTED_SYNTAX}")
    parser = _Parser(tokens)
    node = parser.cmp()
    if parser.peek() is not None:
        raise ValueError(f"unexpected {parser.peek()!r} after the expression; accepted: {ACCEPTED_SYNTAX}")
    if size(node) > MAX_NODES:
        raise ValueError(f"factor expression has too many nodes; the limit is {MAX_NODES}")
    if depth(node) > MAX_DEPTH:
        raise ValueError(f"factor expression is nested too deeply; the limit is {MAX_DEPTH} levels")
    return node


def _number(v: float) -> str:
    return str(int(v)) if v.is_integer() and abs(v) < 1e15 else repr(v)


_SYMBOL = {v: k for k, v in _INFIX.items()}


def canonical(node: Node) -> str:
    if isinstance(node, Num):
        return _number(node.value)
    if isinstance(node, Field):
        return f"${node.name}"
    if node.op == "neg":
        return f"-{canonical(node.args[0])}"
    if node.op in _SYMBOL:
        a, b = node.args
        return f"({canonical(a)} {_SYMBOL[node.op]} {canonical(b)})"
    return f"{node.op}({', '.join(canonical(a) for a in node.args)})"


def size(node: Node) -> int:
    """Node count; iterative, because parse() calls it on trees that may still be thousands deep."""
    count, todo = 0, [node]
    while todo:
        n = todo.pop()
        count += 1
        if isinstance(n, Call):
            todo.extend(n.args)
    return count


def depth(node: Node) -> int:
    """Tree depth, a leaf being 1; recursive, so parse() only calls it after the node cap passed."""
    return 1 + max(map(depth, node.args)) if isinstance(node, Call) else 1


# --- normalised tree edit distance (Zhang-Shasha, unit costs) ------------------------------------
def _label(node: Node) -> str:
    if isinstance(node, Num):
        return _number(node.value)
    return f"${node.name}" if isinstance(node, Field) else node.op


def _flatten(root: Node) -> tuple[list[str], list[int], list[int]]:
    """Post-order labels, leftmost-leaf index of every node, and the keyroots."""
    labels: list[str] = []
    leftmost: list[int] = []

    def walk(n: Node) -> int:
        kids = [walk(c) for c in n.args] if isinstance(n, Call) else []
        leftmost.append(leftmost[kids[0]] if kids else len(labels))
        labels.append(_label(n))
        return len(labels) - 1

    walk(root)
    last = {lm: i for i, lm in enumerate(leftmost)}
    return labels, leftmost, sorted(last.values())


def _distance(a: Node, b: Node) -> int:
    la, ma, ka = _flatten(a)
    lb, mb, kb = _flatten(b)
    td = [[0] * len(lb) for _ in la]
    for i in ka:
        for j in kb:
            li, lj = ma[i], mb[j]
            fd = [[0] * (j - lj + 2) for _ in range(i - li + 2)]
            for x in range(1, len(fd)):
                fd[x][0] = x
            for y in range(1, len(fd[0])):
                fd[0][y] = y
            for x in range(1, len(fd)):
                for y in range(1, len(fd[0])):
                    xi, yj = li + x - 1, lj + y - 1
                    if ma[xi] == li and mb[yj] == lj:
                        fd[x][y] = min(
                            fd[x - 1][y] + 1, fd[x][y - 1] + 1, fd[x - 1][y - 1] + (la[xi] != lb[yj])
                        )
                        td[xi][yj] = fd[x][y]
                    else:
                        p, q = ma[xi] - li, mb[yj] - lj
                        fd[x][y] = min(fd[x - 1][y] + 1, fd[x][y - 1] + 1, fd[p][q] + td[xi][yj])
    return td[-1][-1]


def nted(a: Node, b: Node) -> float:
    """Edit distance over `size(a) + size(b)`, so it lies in [0, 1]."""
    return _distance(a, b) / (size(a) + size(b))


def mean_pairwise_nted(nodes: Iterable[Node]) -> float:
    items = list(nodes)
    if len(items) < 2:
        return math.nan
    return sum(nted(a, b) for a, b in combinations(items, 2)) / (len(items) * (len(items) - 1) / 2)
