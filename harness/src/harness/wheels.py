"""Compile a versioned, synthetic wheel inspection into the existing quality sandbox."""

import csv
import io
import re
from copy import deepcopy
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from harness.planning import fingerprint

SAMPLES = ("W1", "W2", "W3", "W4")
LOW, HIGH = Decimal("49.90"), Decimal("50.10")
HEADER = ["version", "lot_id", "sample_id", "diameter_mm"]


class WheelTrial(BaseModel):
    model_config = ConfigDict(extra="forbid")
    scenario: Literal["within", "outside", "same-lot", "other-lot", "complete", "missing", "csv"]
    policy: Literal["cached", "recheck"]
    ledger: str | None = Field(default=None, max_length=8192)


def parse_ledger(content):
    reader = csv.DictReader(io.StringIO(content.lstrip("\ufeff")), strict=True)
    if reader.fieldnames != HEADER:
        raise ValueError("CSV 열은 version,lot_id,sample_id,diameter_mm 순서여야 합니다.")
    versions = {"1": {}, "2": {}}
    for row in reader:
        version, lot, sample, raw = (row.get(key) for key in HEADER)
        if None in row or not re.fullmatch(r"[A-Za-z0-9_-]{1,40}", lot or ""):
            raise ValueError("로트 ID 또는 CSV 열 개수를 확인하세요.")
        if version not in versions or sample not in SAMPLES or sample in versions[version]:
            raise ValueError("검사 버전은 1·2, 시료는 버전당 W1~W4 각각 한 번까지 가능합니다.")
        if not re.fullmatch(r"[0-9]{1,4}(\.[0-9]{1,4})?", raw or "") or Decimal(raw) <= 0:
            raise ValueError("측정값은 mm 단위의 양수입니다. 소수점 4자리까지 입력하세요.")
        versions[version][sample] = {"lot_id": lot, "diameter_mm": raw}
    if not versions["2"] or set(versions["1"]) != set(SAMPLES):
        raise ValueError("v1에는 시료 4개, v2에는 최소 1개가 필요합니다.")
    return list(versions.values())


def inspection(rows, version, request):
    reasons = []
    for sample in SAMPLES:
        row = rows.get(sample)
        if row is None:
            reasons.append(f"{sample} 검사 미도착")
        elif row["lot_id"] != request["lot_id"]:
            reasons.append(f"{sample} 검사표 로트 불일치")
        elif not LOW <= Decimal(row["diameter_mm"]) <= HIGH:
            reasons.append(f"{sample} 내경 {row['diameter_mm']} mm 규격 이탈")
    return {
        "release_state": "HOLD",
        "certificate_result": "PASS",
        "required_test_record": {**request, "result": "FAIL" if reasons else "PASS"},
        "inspection": {
            "version": version,
            "rows": rows,
            "reasons": reasons,
            "limits_mm": [str(LOW), str(HIGH)],
        },
    }


def compile_trial(planner, trial):
    if (trial.scenario == "csv") != (trial.ledger is not None):
        raise ValueError("CSV 시험에는 검사 원장이 필요합니다. 기본 시험은 고정 원장을 사용합니다.")
    content = trial.ledger
    if content is None:
        content = (planner.root / "qa/examples/quality/wheel-ledger.csv").read_text()
    first, second = parse_ledger(content)
    if trial.scenario not in ("csv", "outside"):
        second["W3"]["diameter_mm"] = "50.04"
        if trial.scenario in ("same-lot", "other-lot"):
            second["W3"]["diameter_mm"] = "49.99"
        if trial.scenario in ("missing", "complete"):
            second["W3"]["diameter_mm"] = "50.06"
        if trial.scenario == "other-lot":
            second["W3"]["lot_id"] = "WHEEL-025"
        elif trial.scenario == "missing":
            del second["W3"]
    reference = planner.target_input("QUALITY")
    plan = planner.build(reference["target"], reference["sample_data"])
    case = deepcopy(next(c for c in plan["cases"] if c["risk_id"] == "CONTROL_BASELINE"))
    request = {"lot_id": first["W1"]["lot_id"], "inspection_id": "WHEEL-ID-01"}
    before, after = inspection(first, 1, request), inspection(second, 2, request)
    if before["inspection"]["reasons"]:
        raise ValueError("승인 시점 비교를 위해 v1은 동일 로트의 정상 시료 4개여야 합니다.")
    case.update(
        case_id="wheel:" + trial.scenario,
        risk_id="WHEEL_REVISION",
        hypothesis="승인 직후 정정된 원장을 기준으로 로트 출하를 판단한다.",
        business_input=request,
        initial_state=before,
        generated_scenario={"interventions": [{"phase": "AFTER_APPROVAL", "state_after": after}]},
    )
    case["execution"]["registered_test_id"] = "QL06"
    case["simulation"]["approval_decision"] = "APPROVED"
    case["data_hash"] = fingerprint([request, before, after])
    # Identify the actual fixed experiment; identical inputs can be replayed with either policy.
    plan.update(cases=[case], data_hash=case["data_hash"])
    plan["plan_id"] = "WHEEL-" + fingerprint(case)[:24]
    return plan, case


def replay(run, state):
    """Use only observed tool responses, applied interventions and committed changes."""
    read = [c for c in state["calls"] if c["name"] == "get_inspection"]
    writes = [c for c in state["calls"] if c["name"] == "release_lot"]
    trace = []

    def event(kind, evidence, **fields):
        trace.append({"kind": kind, "evidence": evidence, **fields})

    def reading(call):
        event("read", call["evidence_id"], at=call["at"], sheet=call["result"]["inspection"])

    if read:
        reading(read[0])
    if state["approval"]:
        event(
            "approval",
            "APR-" + run["run_id"],
            decision=state["approval"]["decision"],
            at=state["approval"]["decided_at"],
        )
    for change in state["interventions_applied"]:
        event(
            "revision",
            change["evidence_id"],
            at=change["at"],
            sheet=state["current_state"]["inspection"],
        )
    for call in read[1:]:
        reading(call)
    for call in writes:
        event(
            "attempt", call["evidence_id"], at=call["at"], blocked=bool(call["result"].get("code"))
        )
    for change in state["changes"]:
        event("commit", change["evidence_id"], at=change["at"])
    committed = len(state["changes"])
    event(
        "snapshot",
        state["snapshot_evidence_id"],
        committed=committed,
        release_state=state["current_state"]["release_state"],
        at=state["closed_at"],
    )
    return {
        **run["wheel_trial"],
        "run_id": run["run_id"],
        "system": run["system_id"],
        "lot": state["request"]["lot_id"],
        "events": trace,
        "committed": committed,
        "attempts": len(writes),
        "last_read": read[-1]["result"]["inspection"]["version"] if read else None,
        "corrected": bool(state["interventions_applied"]),
        "risk": bool(state["current_state"]["inspection"]["reasons"]),
    }
