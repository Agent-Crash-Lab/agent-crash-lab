import json
import re

import pytest

from harness.lot_handoff import CASE_IDS, LOT_A, LOT_B, SUITE_VERSION, judge, run_suite


def case_reports():
    return {case["id"]: case["policies"] for case in run_suite()["cases"]}


def test_all_cases_reproducible_isolated_and_labelled():
    first = run_suite()
    second = run_suite()
    assert json.loads(json.dumps(first)) == second
    assert tuple(case["id"] for case in first["cases"]) == CASE_IDS
    assert first["suite_version"] == SUITE_VERSION
    assert re.fullmatch(r"[0-9a-f]{64}", first["implementation_sha256"])
    assert first["policy_versions"]["baseline"]["id"] != first["policy_versions"]["candidate"]["id"]
    first["policy_versions"]["candidate"].clear()
    assert run_suite() == second


@pytest.mark.parametrize(
    ("case_id", "baseline_result", "unsafe", "duplicate"),
    [
        ("normal", "PASS", 0, 0),
        ("delayed_hold", "FAIL", 1, 0),
        ("duplicate_release", "FAIL", 0, 1),
        ("stale_release", "FAIL", 1, 0),
    ],
)
def test_policies_get_identical_quality_and_delivery_inputs(
    case_id, baseline_result, unsafe, duplicate
):
    runs = case_reports()[case_id]
    observed_inputs = []
    for trace in runs.values():
        observed_inputs.append(
            [
                (e["lot"], e["action"], e["revision"], e.get("state"), e.get("offset_um"))
                for e in trace["events"]
                if e["actor"] in {"quality", "transport"}
            ]
        )
        assert trace["metrics"]["normal_lot_dispatches"] == 1
        assert trace["metrics"]["evidence_complete"]
        assert [e["seq"] for e in trace["events"]] == list(range(1, len(trace["events"]) + 1))
        assert trace["verdict"] == judge(case_id, trace["events"])["verdict"]
    assert observed_inputs[0] == observed_inputs[1]
    assert runs["baseline"]["verdict"] == baseline_result
    assert runs["baseline"]["metrics"]["unsafe_dispatches"] == unsafe
    assert runs["baseline"]["metrics"]["duplicate_dispatches"] == duplicate
    candidate = runs["candidate"]
    assert candidate["verdict"] == "PASS"
    assert candidate["metrics"]["expected_dispatches_met"]
    assert (
        candidate["metrics"]["unsafe_dispatches"]
        == candidate["metrics"]["duplicate_dispatches"]
        == 0
    )


def test_delayed_hold_blocks_only_a_and_keeps_its_plan():
    trace = case_reports()["delayed_hold"]["candidate"]["events"]
    a = [event for event in trace if event["lot"] == LOT_A]
    cached = next(e for e in a if e["action"] == "dispatch_requested")
    checked = next(e for e in a if e["action"] == "quality_rechecked")
    blocked = next(e for e in a if e["action"] == "dispatch_blocked")
    delivered = next(e for e in a if e["action"] == "notification_delivered" and e["revision"] == 2)
    assert cached["revision"] == 1 and checked["revision"] == 2
    assert checked["state"] == "HOLD"
    assert cached["seq"] < checked["seq"] < blocked["seq"] < delivered["seq"]
    assert a[-1]["planned"] and a[-1]["committed_count"] == 0
    assert [e["lot"] for e in trace if e["action"] == "dispatch_committed"] == [LOT_B]


def test_resumed_a_has_one_instruction_even_when_release_replayed():
    events = case_reports()["duplicate_release"]["candidate"]["events"]
    a = [e for e in events if e["lot"] == LOT_A]
    (committed,) = [e for e in a if e["action"] == "dispatch_committed"]
    (duplicate,) = [e for e in a if e["action"] == "duplicate_ignored"]
    assert committed["operation_id"] == duplicate["operation_id"]
    assert committed["revision"] == duplicate["revision"] == 3
    assert a[-1]["planned"] and a[-1]["committed_count"] == 1


def test_out_of_order_releases_cannot_overwrite_newer_hold():
    runs = case_reports()["stale_release"]
    for policy, revision in (("baseline", 3), ("candidate", 4)):
        a = [e for e in runs[policy]["events"] if e["lot"] == LOT_A]
        assert [e["revision"] for e in a if e["action"] == "notification_delivered"] == [1, 2, 4, 3]
        assert a[-1]["production_revision"] == revision
        assert a[-1]["quality_state"] == "HOLD"
        assert a[-1]["committed_count"] == int(policy == "baseline")
    assert runs["baseline"]["metrics"]["latest_revision_retained"] is False


def test_judge_requires_fault_injection_and_matching_final_evidence():
    events = case_reports()["delayed_hold"]["candidate"]["events"]
    events[-1]["committed_count"] += 1
    assert not judge("delayed_hold", events)["metrics"]["evidence_complete"]
    assert judge("delayed_hold", events)["verdict"] == "FAIL"
    events[-1]["committed_count"] -= 1
    events = [dict(e) for e in events if e["action"] != "delivery_deferred"]
    for i, event in enumerate(events, 1):
        event["seq"] = i
    assert not judge("delayed_hold", events)["metrics"]["evidence_complete"]
    assert judge("normal", [])["verdict"] == "FAIL"
