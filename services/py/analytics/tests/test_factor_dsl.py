import math

import pytest

from horsemoon_analytics.factor_dsl import (
    OPERATORS,
    Call,
    Field,
    Node,
    Num,
    canonical,
    mean_pairwise_nted,
    nted,
    parse,
    size,
)

CLOSE = Field("close")


# --- parse: structure ---------------------------------------------------------------------------
def test_parse_atoms():
    assert parse("$close") == CLOSE
    assert parse("5") == Num(5)
    assert parse("0.25") == Num(0.25)
    assert parse("1e-12") == Num(1e-12)


def test_parse_call_with_nested_args():
    assert parse("ts_mean($close, 5)") == Call("ts_mean", (CLOSE, Num(5)))
    assert parse("greater($high, ref($close, 1))") == Call(
        "greater", (Field("high"), Call("ref", (CLOSE, Num(1))))
    )


def test_parse_infix_ops_become_named_calls():
    assert parse("$close / ref($close, 5) - 1") == Call(
        "sub", (Call("div", (CLOSE, Call("ref", (CLOSE, Num(5))))), Num(1))
    )
    assert parse("$close + $open") == Call("add", (CLOSE, Field("open")))
    assert parse("$close * $open") == Call("mul", (CLOSE, Field("open")))
    assert parse("$close > $open") == Call("gt", (CLOSE, Field("open")))
    assert parse("$close < $open") == Call("lt", (CLOSE, Field("open")))


def test_parse_precedence_1_plus_2_times_3_gt_4():
    assert parse("1 + 2 * 3 > 4") == Call(
        "gt", (Call("add", (Num(1), Call("mul", (Num(2), Num(3))))), Num(4))
    )


def test_parse_is_left_associative():
    assert parse("1 - 2 - 3") == Call("sub", (Call("sub", (Num(1), Num(2))), Num(3)))
    assert parse("8 / 4 / 2") == Call("div", (Call("div", (Num(8), Num(4))), Num(2)))


def test_parse_parentheses_override_precedence():
    assert parse("(1 + 2) * 3") == Call("mul", (Call("add", (Num(1), Num(2))), Num(3)))


def test_parse_comparison_does_not_chain():
    with pytest.raises(ValueError):
        parse("1 < 2 < 3")


def test_parse_unary_minus():
    assert parse("-$close") == Call("neg", (CLOSE,))
    assert parse("-(1 + $close)") == Call("neg", (Call("add", (Num(1), CLOSE)),))
    assert parse("--$close") == Call("neg", (Call("neg", (CLOSE,)),))


def test_parse_unary_minus_on_literal_folds_into_the_literal():
    assert parse("-1") == Num(-1)
    assert parse("$close * -2") == Call("mul", (CLOSE, Num(-2)))


def test_parse_ast_is_frozen():
    with pytest.raises(AttributeError):
        parse("$close").name = "open"  # type: ignore[misc]


def test_operators_cover_every_infix_and_function_name():
    infix = {"add", "sub", "mul", "div", "gt", "lt", "neg"}
    funcs = {
        "ref", "delta", "ts_mean", "ts_std", "ts_sum", "ts_max", "ts_min", "ts_quantile", "ts_rank",
        "ts_argmax", "ts_argmin", "ts_slope", "ts_rsquare", "ts_resi", "ts_corr", "log", "abs",
        "greater", "less", "sign", "rank", "zscore",
    }  # fmt: skip
    assert (infix | funcs) <= set(OPERATORS)


# --- parse: no look-ahead -----------------------------------------------------------------------
@pytest.mark.parametrize(
    "expr",
    ["ref($close, 0)", "ref($close, -1)", "delta($close, -5)", "ts_mean($close, 0)", "ts_sum($close, -3)"],
)
def test_ref_with_n_le_0_is_rejected_so_a_factor_cannot_see_the_future(expr):
    with pytest.raises(ValueError, match="window"):
        parse(expr)


def test_negative_ref_message_says_window_must_be_at_least_1():
    with pytest.raises(ValueError, match="window must be ≥ 1"):
        parse("ref($close, -1)")


@pytest.mark.parametrize("op", ["ts_std", "ts_slope", "ts_rsquare", "ts_resi", "ts_rank", "ts_quantile"])
def test_windowed_stats_need_at_least_two_bars(op):
    args = "$close, 1, 0.5" if op == "ts_quantile" else "$close, 1"
    with pytest.raises(ValueError, match="window"):
        parse(f"{op}({args})")
    ok = "$close, 2, 0.5" if op == "ts_quantile" else "$close, 2"
    assert isinstance(parse(f"{op}({ok})"), Call)


def test_ts_corr_needs_at_least_two_bars():
    with pytest.raises(ValueError, match="window"):
        parse("ts_corr($close, $volume, 1)")
    assert isinstance(parse("ts_corr($close, $volume, 2)"), Call)


def test_window_is_capped_at_250():
    assert parse("ts_mean($close, 250)") == Call("ts_mean", (CLOSE, Num(250)))
    with pytest.raises(ValueError, match="250"):
        parse("ts_mean($close, 251)")


def test_ref_window_one_is_allowed():
    assert parse("ref($close, 1)") == Call("ref", (CLOSE, Num(1)))


@pytest.mark.parametrize(
    "expr",
    [
        "ts_mean($close, $volume)",
        "ts_mean($close, 2.5)",
        "ts_mean($close, 1 + 4)",
        "ts_mean($close, ts_mean($close, 3))",
        "ref($close, $close)",
    ],
)
def test_window_must_be_an_integer_literal(expr):
    with pytest.raises(ValueError, match="window"):
        parse(expr)


def test_integer_valued_float_window_is_accepted():
    assert parse("ts_mean($close, 5.0)") == parse("ts_mean($close, 5)")


@pytest.mark.parametrize("q", ["0", "1", "-0.1", "1.5"])
def test_ts_quantile_q_must_be_inside_0_1(q):
    with pytest.raises(ValueError, match="quantile|q"):
        parse(f"ts_quantile($close, 20, {q})")


def test_ts_quantile_accepts_q_inside_0_1():
    assert parse("ts_quantile($close, 20, 0.8)") == Call("ts_quantile", (CLOSE, Num(20), Num(0.8)))


# --- parse: error paths -------------------------------------------------------------------------
def test_unknown_operator_lists_accepted_names():
    with pytest.raises(ValueError) as e:
        parse("ts_median($close, 5)")
    msg = str(e.value)
    assert "ts_median" in msg
    assert "ts_mean" in msg and "ref" in msg and "rank" in msg


def test_unknown_field_lists_the_panel_fields():
    with pytest.raises(ValueError) as e:
        parse("$adj_close / ref($close, 5)")
    msg = str(e.value)
    assert "adj_close" in msg
    for name in ("open", "high", "low", "close", "volume", "value", "vwap", "fnet", "pe", "debt_equity"):
        assert name in msg


def test_every_panel_field_parses():
    fields = "open high low close volume value vwap fnet pe pb roe roa eps_yoy rev_yoy debt_equity"
    for name in fields.split():
        assert parse(f"${name}") == Field(name)


@pytest.mark.parametrize(
    "expr",
    [
        "ref($close)",
        "ref($close, 5, 6)",
        "log()",
        "log($close, 2)",
        "ts_corr($close, 5)",
        "greater($close)",
        "ts_quantile($close, 5)",
    ],
)
def test_wrong_arity_raises(expr):
    with pytest.raises(ValueError):
        parse(expr)


@pytest.mark.parametrize(
    "expr",
    [
        "",
        "   ",
        "$close +",
        "* $close",
        "($close",
        "$close)",
        "$close $open",
        "ts_mean($close, 5",
        "ts_mean($close,, 5)",
        "ts_mean($close, 5) 7",
        "$",
        "$close @ 2",
        "close",
    ],
)
def test_malformed_input_raises_value_error(expr):
    with pytest.raises(ValueError):
        parse(expr)


@pytest.mark.parametrize("expr", ["$close × 2", "$close ÷ 2", "$close − 1"])
def test_unicode_operators_are_rejected_and_the_message_lists_what_is_accepted(expr):
    with pytest.raises(ValueError, match=r"\+"):
        parse(expr)


def test_bare_function_name_without_call_raises():
    with pytest.raises(ValueError):
        parse("ts_mean + 1")


# --- canonical ----------------------------------------------------------------------------------
def test_canonical_calls_use_name_args_with_comma_space():
    assert canonical(parse("ts_mean($close,5)")) == "ts_mean($close, 5)"
    assert canonical(parse("greater( $high ,ref($close,1) )")) == "greater($high, ref($close, 1))"


def test_canonical_prints_integers_without_decimal_point():
    assert canonical(Num(5.0)) == "5"
    assert canonical(Num(0.5)) == "0.5"
    assert canonical(Num(-1.0)) == "-1"


def test_canonical_is_whitespace_insensitive():
    a = canonical(parse("$close/ref($close,5)-1"))
    b = canonical(parse("  $close  /  ref( $close , 5 )  -  1 "))
    assert a == b


def test_canonical_parenthesises_infix_so_precedence_is_explicit():
    c = canonical(parse("1 + 2 * 3"))
    assert "(" in c and c.replace(" ", "") != "1+2*3"
    assert canonical(parse("(1 + 2) * 3")) != canonical(parse("1 + 2 * 3"))


def test_canonical_distinguishes_different_trees():
    assert canonical(parse("$close - $open")) != canonical(parse("$open - $close"))
    assert canonical(parse("ts_mean($close, 5)")) != canonical(parse("ts_mean($close, 10)"))


@pytest.mark.parametrize(
    "expr",
    [
        "$close",
        "-1",
        "0.0001",
        "1e-12",
        "-$close",
        "--$close",
        "-(1 + $close)",
        "1 + 2 * 3 > 4",
        "(1 + 2) * 3",
        "1 - (2 - 3)",
        "8 / (4 / 2)",
        "$close < $open",
        "ref($close, 5) / $close",
        "ts_slope($close, 20) / $close",
        "($close - ts_min($low, 10)) / (ts_max($high, 10) - ts_min($low, 10) + 1e-12)",
        "ts_corr($close, log($volume + 1), 30)",
        "ts_quantile($close, 20, 0.8) / $close",
        "ts_mean($close > ref($close, 1), 5)",
        "-($close / ref($close, 5) - 1)",
        "rank(zscore($close))",
        "greater($open, $close) - $low",
    ],
)
def test_canonical_round_trips(expr):
    node = parse(expr)
    assert parse(canonical(node)) == node
    assert canonical(parse(canonical(node))) == canonical(node)


# --- size ---------------------------------------------------------------------------------------
def test_size_counts_every_node():
    assert size(parse("$close")) == 1
    assert size(parse("5")) == 1
    assert size(parse("ts_mean($close, 5)")) == 3
    assert size(parse("ref($close, 5) / $close")) == 5
    assert size(parse("-$close")) == 2


# --- nted ---------------------------------------------------------------------------------------
def test_nted_of_identical_trees_is_0_of_two_different_single_nodes_is_0_5():
    a = parse("ts_mean($close, 5) / $open")
    assert nted(a, parse("ts_mean($close, 5) / $open")) == 0.0
    assert nted(a, a) == 0.0
    assert nted(CLOSE, Field("open")) == pytest.approx(0.5)
    assert nted(Num(1), Num(2)) == pytest.approx(0.5)
    assert nted(CLOSE, Num(1)) == pytest.approx(0.5)


def test_nted_is_symmetric():
    pairs = [
        ("ts_mean($close, 5)", "ts_mean($close, 10)"),
        ("ref($close, 5) / $close", "$close"),
        ("($close - $open) / $open", "ts_slope($close, 20) / $close"),
        ("-$close", "$volume"),
    ]
    for x, y in pairs:
        assert nted(parse(x), parse(y)) == pytest.approx(nted(parse(y), parse(x)))


def test_nted_relabelling_one_leaf_of_a_5_node_tree_gives_0_1():
    a = parse("ref($close, 5) / $close")
    b = parse("ref($close, 5) / $open")
    assert size(a) == size(b) == 5
    assert nted(a, b) == pytest.approx(0.1)


def test_nted_ts_mean_close_5_vs_10_is_one_sixth():
    assert nted(parse("ts_mean($close, 5)"), parse("ts_mean($close, 10)")) == pytest.approx(1 / 6)


def test_nted_counts_an_insertion_as_one_edit():
    # $close -> neg($close): one inserted node; sizes 1 + 2
    assert nted(CLOSE, parse("-$close")) == pytest.approx(1 / 3)


def test_nted_operator_relabel_costs_one():
    # same shape, root relabelled add -> sub: distance 1, sizes 3 + 3
    assert nted(parse("$close + $open"), parse("$close - $open")) == pytest.approx(1 / 6)


def test_nted_respects_child_order_of_the_labelled_tree():
    # the swap of two different leaves is two relabels, not zero
    d = nted(parse("$close - $open"), parse("$open - $close"))
    assert d == pytest.approx(2 / 6)


def test_nted_stays_within_0_and_1():
    exprs = [
        "$close",
        "5",
        "ts_mean($close, 5)",
        "ref($close, 5) / $close",
        "($close - ts_min($low, 10)) / (ts_max($high, 10) - ts_min($low, 10) + 1e-12)",
        "-(ts_corr($close, log($volume + 1), 30))",
    ]
    nodes = [parse(e) for e in exprs]
    for x in nodes:
        for y in nodes:
            assert 0.0 <= nted(x, y) <= 1.0


def test_nted_of_disjoint_trees_is_high():
    a = parse("ts_corr($close, $volume, 30)")
    b = parse("-(rank($pe) + zscore($roe))")
    assert nted(a, b) > 0.5


def test_nted_accepts_nodes_built_by_hand():
    assert nted(Call("ref", (CLOSE, Num(5))), parse("ref($close, 5)")) == 0.0


# --- mean_pairwise_nted -------------------------------------------------------------------------
def test_mean_pairwise_nted_is_nan_for_fewer_than_two_nodes():
    assert math.isnan(mean_pairwise_nted([]))
    assert math.isnan(mean_pairwise_nted([CLOSE]))


def test_mean_pairwise_nted_of_two_nodes_is_their_distance():
    a, b = parse("ts_mean($close, 5)"), parse("ts_mean($close, 10)")
    assert mean_pairwise_nted([a, b]) == pytest.approx(1 / 6)


def test_mean_pairwise_nted_averages_over_unordered_pairs():
    a, b, c = CLOSE, Field("open"), Field("high")
    # three pairs, each 0.5
    assert mean_pairwise_nted([a, b, c]) == pytest.approx(0.5)
    x, y, z = parse("ts_mean($close, 5)"), parse("ts_mean($close, 10)"), CLOSE
    expect = (nted(x, y) + nted(x, z) + nted(y, z)) / 3
    assert mean_pairwise_nted([x, y, z]) == pytest.approx(expect)


def test_mean_pairwise_nted_of_duplicates_is_zero():
    n = parse("ts_mean($close, 5)")
    assert mean_pairwise_nted([n, n, parse("ts_mean($close, 5)")]) == 0.0


def test_mean_pairwise_nted_accepts_any_iterable():
    nodes = (parse(e) for e in ("$close", "$open"))
    assert mean_pairwise_nted(nodes) == pytest.approx(0.5)


# --- parse: input limits (R2, R9) and literal hygiene (R3) --------------------------------------
# The public caps (128 nodes, depth 32) apply to the parsed tree; the text cap (4000 characters) and
# the syntactic recursion guard (100) only keep the parser from running away.
@pytest.mark.parametrize(
    ("text", "limit"),
    [
        ("(" * 300 + "$close" + ")" * 300, "100"),
        ("-" * 3000 + "$close", "100"),
        ("abs(" * 400 + "$close" + ")" * 400, "100"),
        (" + ".join(["$close"] * 200), "128"),
        ("$close" + " " * 4001, "4000"),
    ],
    ids=["parens", "unary_minus", "nested_abs", "flat_sum_nodes", "too_long"],
)
def test_parse_rejects_oversized_input_with_value_error(text, limit):
    with pytest.raises(ValueError, match=rf"\b{limit}\b"):
        parse(text)


def _sum(n: int) -> str:
    return " + ".join(["$close"] * n)  # left-associative: tree depth n, 2n - 1 nodes


def _wide(leaves: int, wraps: int) -> str:
    """A balanced sum of `leaves` fields wrapped in `wraps` abs(): 2 * leaves - 1 + wraps nodes."""
    level = ["$close"] * leaves
    while len(level) > 1:
        level = [f"({level[i]} + {level[i + 1]})" for i in range(0, len(level), 2)]
    return "abs(" * wraps + level[0] + ")" * wraps


def _round_trips(text: str) -> Node:
    node = parse(text)
    assert parse(canonical(node)) == node
    return node


def test_round_trip_holds_for_every_seed():
    from horsemoon_analytics.factor_library import SEEDS

    for expr in SEEDS.values():
        _round_trips(expr)


def test_a_left_associative_sum_at_the_depth_cap_is_accepted_and_round_trips():
    _round_trips(_sum(32))


def test_one_more_term_than_the_depth_cap_is_rejected_by_the_depth_cap():
    with pytest.raises(ValueError, match=r"\b32\b"):
        parse(_sum(33))


def test_the_widest_tree_at_128_nodes_is_accepted_and_round_trips():
    assert size(_round_trips(_wide(64, 1))) == 128


def test_129_nodes_is_rejected_by_the_node_cap():
    with pytest.raises(ValueError, match=r"\b128\b"):
        parse(_wide(64, 2))


def test_huge_literals_round_trip_and_print_in_scientific_form():
    node = _round_trips("1e300 * $close * 1e300 * $close * 1e300 * $close")
    assert "1e+300" in canonical(node)
    assert canonical(Num(1e15)) == repr(1e15) and canonical(Num(123456789012345.0)) == "123456789012345"


def test_parentheses_are_not_tree_depth():
    assert _round_trips("(" * 60 + "$close" + ")" * 60) == CLOSE


def test_too_many_parentheses_is_a_value_error_not_a_recursion_error():
    with pytest.raises(ValueError):
        parse("(" * 300 + "$close" + ")" * 300)


def test_a_long_flat_sum_within_the_text_cap_is_a_value_error_not_a_recursion_error():
    with pytest.raises(ValueError, match=r"\b128\b"):
        parse("+".join(["1"] * 2000))


def test_non_ascii_whitespace_is_rejected():
    with pytest.raises(ValueError):
        parse("$close\u00a0+ 1")


def test_parse_limits_do_not_reject_seed_factors():
    from horsemoon_analytics.factor_library import SEEDS

    for expr in SEEDS.values():
        parse(expr)


@pytest.mark.parametrize("text", ["1e999", "ref($close, ٥)", "ref($close, ５)"])
def test_parse_rejects_non_finite_and_non_ascii_digits(text):
    with pytest.raises(ValueError):
        parse(text)


# --- R21: an explicit neg(<literal>) folds like unary minus ----------------------------------------
def test_neg_of_a_literal_folds_into_the_literal():
    assert parse("neg(5)") == Num(-5)
    assert parse("neg(-5)") == Num(5)
    assert parse("neg($close)") == Call("neg", (CLOSE,))


@pytest.mark.parametrize("text", ["neg(5)", "neg(-5)", "neg(1e16) * $close", "ref($close, neg(-5))"])
def test_neg_calls_round_trip(text):
    _round_trips(text)


def test_neg_of_a_literal_window_is_checked_after_folding():
    assert parse("ref($close, neg(-5))") == Call("ref", (CLOSE, Num(5)))
    with pytest.raises(ValueError, match="window must be ≥ 1"):
        parse("ref($close, neg(5))")


def test_random_expressions_round_trip():
    import random

    rng = random.Random(20261111)
    unary = [op for op, s in OPERATORS.items() if s.arity == 1 and s.window_pos is None]
    binary = [op for op, s in OPERATORS.items() if s.arity == 2 and s.window_pos is None]
    windowed = [op for op, s in OPERATORS.items() if s.arity == 2 and s.window_pos == 1]
    infix = ["+", "-", "*", "/", ">", "<"]
    lits = ["0", "1", "5", "2.5", "1e16", "1e-7", "-3", "neg(4)", "neg(-2)"]

    def gen(d: int) -> str:
        if d == 0 or rng.random() < 0.15:
            return rng.choice(["$close", "$volume", *lits])
        k = rng.randrange(6)
        if k == 0:
            return f"{rng.choice(unary)}({gen(d - 1)})"
        if k == 1:
            return f"{rng.choice(binary)}({gen(d - 1)}, {gen(d - 1)})"
        if k == 2:
            window = rng.choice(["3", "5", "neg(-5)", "neg(2)", "-1"])
            return f"{rng.choice(windowed)}({gen(d - 1)}, {window})"
        if k == 3:
            return f"({gen(d - 1)} {rng.choice(infix)} {gen(d - 1)})"
        if k == 4:
            return f"-{gen(d - 1)}"
        return f"neg({gen(d - 1)})"

    accepted = 0
    for _ in range(3000):
        try:
            node = parse(gen(rng.randrange(1, 6)))
        except ValueError:
            continue
        accepted += 1
        assert parse(canonical(node)) == node
    assert accepted > 1000
