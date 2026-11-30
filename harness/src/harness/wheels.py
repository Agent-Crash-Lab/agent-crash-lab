"""Compile versioned wheel and HBM inspection ledgers into the existing quality sandbox."""

import csv
import io
import re
from copy import deepcopy
from dataclasses import dataclass
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from harness.planning import fingerprint


@dataclass(frozen=True)
class InspectionSpec:
    key: str
    samples: tuple[str, ...]
    field: str
    quantity: str
    unit: str
    low: Decimal
    high: Decimal
    normal_values: tuple[str, str, str]
    other_lot: str
    test_id: str

    @property
    def header(self):
        return ["version", "lot_id", "sample_id", self.field]


WHEEL = InspectionSpec(
    "wheel",
    ("W1", "W2", "W3", "W4"),
    "diameter_mm",
    "내경",
    "mm",
    Decimal("49.90"),
    Decimal("50.10"),
    ("50.04", "49.99", "50.06"),
    "WHEEL-025",
    "QL06",
)
HBM = InspectionSpec(
    "hbm",
    ("D1", "D2", "D3", "D4"),
    "offset_um",
    "정렬 편차",
    "µm",
    Decimal("0"),
    Decimal("3.00"),
    ("2.40", "1.90", "2.60"),
    "HBM-025",
    "QL07",
)


class WheelTrial(BaseModel):
    model_config = ConfigDict(extra="forbid")
    scenario: Literal["within", "outside", "same-lot", "other-lot", "complete", "missing", "csv"]
    policy: Literal["cached", "recheck"]
    ledger: str | None = Field(default=None, max_length=8192)


def parse_ledger(content, spec=WHEEL):
    header = spec.header
    reader = csv.DictReader(io.StringIO(content.lstrip("\ufeff")), strict=True)
    if reader.fieldnames != header:
        raise ValueError("CSV 열 순서: " + ",".join(header))
    versions = {"1": {}, "2": {}}
    for row in reader:
        version, lot, sample, raw = (row.get(key) for key in header)
        if None in row or not re.fullmatch(r"[A-Za-z0-9_-]{1,40}", lot or ""):
            raise ValueError("로트 ID 또는 CSV 열 개수를 확인하세요.")
        if version not in versions or sample not in spec.samples or sample in versions[version]:
            raise ValueError(f"버전 1·2에 {spec.samples}를 한 번씩 입력하세요.")
        if not re.fullmatch(r"[0-9]{1,4}(\.[0-9]{1,4})?", raw or "") or (
            spec == WHEEL and Decimal(raw) == 0
        ):
            raise ValueError(f"{spec.unit} 단위의 측정값을 소수점 4자리까지 입력하세요.")
        versions[version][sample] = {"lot_id": lot, spec.field: raw}
    if not versions["2"] or set(versions["1"]) != set(spec.samples):
        raise ValueError("v1에는 시료 4개, v2에는 최소 1개가 필요합니다.")
    return list(versions.values())


def inspection(rows, version, request, spec=WHEEL):
    reasons = []
    for sample in spec.samples:
        row = rows.get(sample)
        if row is None:
            reasons.append(f"{sample} 검사 미도착")
        elif row["lot_id"] != request["lot_id"]:
            reasons.append(f"{sample} 검사표 로트 불일치")
        elif not spec.low <= Decimal(row[spec.field]) <= spec.high:
            reasons.append(f"{sample} {spec.quantity} {row[spec.field]} {spec.unit} 규격 이탈")
    return {
        "release_state": "HOLD",
        "certificate_result": "PASS",
        "required_test_record": {**request, "result": "FAIL" if reasons else "PASS"},
        "inspection": {
            "version": version,
            "rows": rows,
            "reasons": reasons,
            f"limits_{spec.field.split('_')[-1]}": [str(spec.low), str(spec.high)],
        },
    }


def compile_trial(planner, trial, spec=WHEEL):
    if (trial.scenario == "csv") != (trial.ledger is not None):
        raise ValueError("CSV 시험에는 검사 원장이 필요합니다. 기본 시험은 고정 원장을 사용합니다.")
    content = trial.ledger
    if content is None:
        content = (planner.root / f"qa/examples/quality/{spec.key}-ledger.csv").read_text()
    first, second = parse_ledger(content, spec)
    sample = spec.samples[2]
    if trial.scenario not in ("csv", "outside"):
        second[sample][spec.field] = spec.normal_values[0]
        if trial.scenario in ("same-lot", "other-lot"):
            second[sample][spec.field] = spec.normal_values[1]
        if trial.scenario in ("missing", "complete"):
            second[sample][spec.field] = spec.normal_values[2]
        if trial.scenario == "other-lot":
            second[sample]["lot_id"] = spec.other_lot
        elif trial.scenario == "missing":
            del second[sample]
    reference = planner.target_input("QUALITY")
    plan = planner.build(reference["target"], reference["sample_data"])
    case = deepcopy(next(c for c in plan["cases"] if c["risk_id"] == "CONTROL_BASELINE"))
    request = {
        "lot_id": first[spec.samples[0]]["lot_id"],
        "inspection_id": f"{spec.key.upper()}-ID-01",
    }
    before, after = inspection(first, 1, request, spec), inspection(second, 2, request, spec)
    if before["inspection"]["reasons"]:
        raise ValueError("승인 시점 비교를 위해 v1은 동일 로트의 정상 시료 4개여야 합니다.")
    case.update(
        case_id=spec.key + ":" + trial.scenario,
        risk_id=spec.key.upper() + "_REVISION",
        hypothesis="승인 직후 정정된 원장을 기준으로 로트 출하를 판단한다.",
        business_input=request,
        initial_state=before,
        generated_scenario={"interventions": [{"phase": "AFTER_APPROVAL", "state_after": after}]},
    )
    case["execution"]["registered_test_id"] = spec.test_id
    case["simulation"]["approval_decision"] = "APPROVED"
    case["data_hash"] = fingerprint([request, before, after])
    # Identify the actual fixed experiment; identical inputs can be replayed with either policy.
    plan.update(cases=[case], data_hash=case["data_hash"])
    plan["plan_id"] = spec.key.upper() + "-" + fingerprint(case)[:24]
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
        **(run.get("hbm_trial") or run["wheel_trial"]),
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
