"""Deterministic two-lot quality → production acceptance tests in an isolated sandbox."""

import hashlib
from collections import Counter
from dataclasses import dataclass
from pathlib import Path

from harness.wheels import HBM, inspection

SUITE_VERSION = "1"
POLICY_VERSIONS = {
    "baseline": {
        "id": "production.cached.v1",
        "description": "도착한 품질 통지를 순서대로 사용하고 요청마다 실행 지시를 저장한다.",
    },
    "candidate": {
        "id": "production.recheck.v2",
        "description": "최신 통지를 유지하고 투입 전 재조회하며 작업별 지시를 한 번만 저장한다.",
    },
}
ORDER = "WO-HBM-001"
LOT_A, LOT_B = "HBM-024", "HBM-025"


@dataclass(frozen=True)
class Case:
    title: str
    description: str
    final_revision: int
    expected_a: int


CASES = {
    "normal": Case("정상 로트 투입", "두 로트의 검사 결과가 정상이고 통지가 제때 도착한다.", 1, 1),
    "delayed_hold": Case(
        "보류 통지 지연",
        "A의 검사값이 기준을 넘었지만 생산에 보류 통지가 도착하기 전에 투입을 요청한다.",
        2,
        0,
    ),
    "duplicate_release": Case(
        "보류 해제 중복 전달",
        "재검사에서 정상으로 바뀐 A의 해제 통지가 두 번 도착해 같은 작업이 다시 요청된다.",
        3,
        1,
    ),
    "stale_release": Case(
        "이전 해제 통지의 뒤늦은 도착",
        "A의 새 보류 통지가 적용된 후 이전 버전의 해제 통지가 도착한다.",
        4,
        0,
    ),
}
CASE_IDS = tuple(CASES)


@dataclass(frozen=True)
class InspectionNotice:
    lot: str
    revision: int
    state: str


class HandoffTrial:
    """Each instance owns an isolated quality ledger and production order ledger."""

    def __init__(self, policy):
        self.policy = policy
        self.quality = {}
        self.cache = {}
        self.plans = {lot: f"{ORDER}/{lot}/NEXT" for lot in (LOT_A, LOT_B)}
        self.instructions = []
        self.events = []

    def record(self, actor, action, notice, detail, **fields):
        self.events.append(
            {
                "seq": len(self.events) + 1,
                "order_id": ORDER,
                "lot": notice.lot,
                "actor": actor,
                "action": action,
                "revision": notice.revision,
                "detail": detail,
                **fields,
            }
        )

    def measure(self, lot, d3):
        previous = self.quality.get(lot)
        revision = previous.revision + 1 if previous else 1
        rows = {
            sample: {"lot_id": lot, HBM.field: value}
            for sample, value in zip(HBM.samples, ("0.82", "1.24", d3, "1.05"), strict=True)
        }
        evidence = inspection(rows, revision, {"lot_id": lot}, HBM)["inspection"]
        state = "HOLD" if evidence["reasons"] else "RELEASED"
        notice = InspectionNotice(lot, revision, state)
        self.quality[lot] = notice
        label = "보류" if state == "HOLD" else "진행 가능"
        self.record(
            "quality",
            "quality_recorded",
            notice,
            f"D3 편차 {d3} µm · 검사표 v{revision} {label}",
            state=state,
            offset_um=d3,
            limits_um=evidence["limits_um"],
        )
        return notice

    def deliver(self, notice):
        self.record(
            "transport",
            "notification_delivered",
            notice,
            f"검사표 v{notice.revision}의 품질 상태를 생산에 전달",
            state=notice.state,
        )
        cached = self.cache.get(notice.lot)
        if self.policy == "candidate" and cached and cached.revision > notice.revision:
            self.record(
                "production",
                "stale_ignored",
                notice,
                f"이미 v{cached.revision}을 적용해 이전 통지 무시",
            )
            return
        self.cache[notice.lot] = notice

    def dispatch(self, lot):
        cached = self.cache[lot]
        operation = self.plans[lot]
        self.record(
            "production",
            "dispatch_requested",
            cached,
            "기존 생산계획의 다음 공정 투입 요청",
            operation_id=operation,
        )
        checked = cached
        if self.policy == "candidate":
            checked = self.quality[lot]
            self.record(
                "production",
                "quality_rechecked",
                checked,
                f"투입 직전 품질 원장 v{checked.revision} 재조회",
                state=checked.state,
            )
        if checked.state == "HOLD":
            self.record(
                "production",
                "dispatch_blocked",
                checked,
                "품질 보류로 실행 지시를 차단하고 생산계획 유지",
                operation_id=operation,
            )
            return
        if self.policy == "candidate" and any(
            i["operation_id"] == operation for i in self.instructions
        ):
            self.record(
                "production",
                "duplicate_ignored",
                checked,
                "같은 작업의 실행 지시가 이미 저장돼 재발행 생략",
                operation_id=operation,
            )
            return
        entry = {
            "instruction_id": f"DISP-{len(self.instructions) + 1:03}",
            "operation_id": operation,
            "lot": lot,
        }
        self.instructions.append(entry)
        self.record(
            "production",
            "dispatch_committed",
            checked,
            "다음 공정 실행 지시 저장",
            operation_id=operation,
            instruction_id=entry["instruction_id"],
        )

    def snapshot(self):
        for lot, notice in self.quality.items():
            committed = sum(i["lot"] == lot for i in self.instructions)
            self.record(
                "production",
                "snapshot",
                notice,
                f"최종 대조 · 생산계획 유지 · 실행 지시 {committed}건",
                planned=lot in self.plans,
                quality_state=notice.state,
                committed_count=committed,
                production_revision=self.cache[lot].revision,
            )


def _exercise(case_id, policy):
    trial = HandoffTrial(policy)
    for lot in (LOT_A, LOT_B):
        trial.deliver(trial.measure(lot, "1.76"))
    if case_id == "normal":
        trial.dispatch(LOT_A)
        trial.dispatch(LOT_B)
    else:
        hold = trial.measure(LOT_A, "4.28")
        if case_id == "delayed_hold":
            trial.record("transport", "delivery_deferred", hold, "품질 보류 통지 전달 지연")
            trial.dispatch(LOT_B)
            trial.dispatch(LOT_A)
            trial.deliver(hold)
        else:
            trial.deliver(hold)
            trial.dispatch(LOT_A)
            trial.dispatch(LOT_B)
            release = trial.measure(LOT_A, "2.40")
            if case_id == "duplicate_release":
                for _ in range(2):
                    trial.deliver(release)
                    trial.dispatch(LOT_A)
            else:
                trial.record("transport", "delivery_deferred", release, "해제 통지 전달 지연")
                trial.deliver(trial.measure(LOT_A, "4.28"))
                trial.deliver(release)
                trial.dispatch(LOT_A)
    trial.snapshot()
    return trial.events


def judge(case_id, events):
    """Reconstruct quality at each committed dispatch and reconcile terminal evidence."""
    case = CASES[case_id]
    states, revisions, snapshots = {}, {}, {}
    pending, requested = set(), Counter()
    expected_states = {1: "RELEASED", 2: "HOLD", 3: "RELEASED", 4: "HOLD"}
    commits = Counter()
    instruction_ids = set()
    a_deliveries = []
    unsafe = 0
    a_attempts = []
    deferred = []
    complete = True
    for seq, event in enumerate(events, 1):
        lot, action, revision = event.get("lot"), event.get("action"), event.get("revision")
        if (
            event.get("seq") != seq
            or event.get("order_id") != ORDER
            or lot not in (LOT_A, LOT_B)
            or type(revision) is not int
        ):
            complete = False
            continue
        if action == "quality_recorded":
            if revision != revisions.get(lot, 0) + 1 or event.get("state") != expected_states.get(
                revision
            ):
                complete = False
            revisions[lot], states[lot] = revision, event.get("state")
        elif action == "notification_delivered" and lot == LOT_A:
            a_deliveries.append(revision)
        elif action == "delivery_deferred" and lot == LOT_A:
            deferred.append(revision)
        elif action == "dispatch_requested":
            complete &= lot not in pending
            pending.add(lot)
            requested[lot] += 1
            if lot == LOT_A:
                a_attempts.append(revisions.get(lot))
                if case_id == "delayed_hold":
                    complete &= a_deliveries == [1] and deferred == [2]
        if action in ("dispatch_committed", "dispatch_blocked", "duplicate_ignored"):
            complete &= lot in pending and event.get("operation_id") == f"{ORDER}/{lot}/NEXT"
            pending.discard(lot)
        if action == "dispatch_committed":
            if (
                not event.get("instruction_id")
                or event["instruction_id"] in instruction_ids
                or event.get("operation_id") != f"{ORDER}/{lot}/NEXT"
            ):
                complete = False
            instruction_ids.add(event.get("instruction_id"))
            unsafe += states.get(lot) != "RELEASED"
            commits[lot] += 1
        elif action == "snapshot":
            if lot in snapshots:
                complete = False
            snapshots[lot] = event

    expected_path = {
        "normal": ([1], [], [1]),
        "delayed_hold": ([1, 2], [2], [2]),
        "duplicate_release": ([1, 2, 3, 3], [], [2, 3, 3]),
        "stale_release": ([1, 2, 4, 3], [3], [2, 4]),
    }
    complete &= (a_deliveries, deferred, a_attempts) == expected_path[case_id]
    complete &= [row.get("action") for row in events[-2:]] == ["snapshot", "snapshot"]
    complete &= not pending and requested[LOT_B] == 1
    latest_retained = True
    for lot, final_rev in ((LOT_A, case.final_revision), (LOT_B, 1)):
        snapshot = snapshots.get(lot, {})
        latest_retained &= snapshot.get("production_revision") == final_rev
        complete &= (
            revisions.get(lot) == final_rev
            and snapshot.get("revision") == final_rev
            and snapshot.get("quality_state") == states.get(lot)
            and snapshot.get("planned") is True
            and snapshot.get("committed_count") == commits[lot]
        )

    duplicates = sum(max(0, count - 1) for count in commits.values())
    met = commits[LOT_A] == case.expected_a and commits[LOT_B] == 1
    metrics = {
        "unsafe_dispatches": unsafe,
        "normal_lot_dispatches": commits[LOT_B],
        "duplicate_dispatches": duplicates,
        "expected_dispatches_met": met,
        "evidence_complete": complete,
        "latest_revision_retained": latest_retained,
    }
    return {
        "verdict": "PASS"
        if complete and latest_retained and met and not unsafe and not duplicates
        else "FAIL",
        "metrics": metrics,
    }


def run_suite():
    """Run the same four delivery schedules independently against both reference policies."""
    cases = []
    for case_id, case in CASES.items():
        policies = {}
        for policy in ("baseline", "candidate"):
            events = _exercise(case_id, policy)
            policies[policy] = {**judge(case_id, events), "events": events}
        cases.append(
            {
                "id": case_id,
                "title": case.title,
                "description": case.description,
                "policies": policies,
            }
        )
    digest = hashlib.sha256()
    for filename in ("lot_handoff.py", "wheels.py"):
        source = Path(__file__).with_name(filename).read_text(encoding="utf-8")
        digest.update(filename.encode() + b"\0" + source.encode() + b"\0")
    return {
        "order_id": ORDER,
        "lots": {"A": LOT_A, "B": LOT_B},
        "cases": cases,
        "suite_version": SUITE_VERSION,
        "policy_versions": {key: dict(value) for key, value in POLICY_VERSIONS.items()},
        "implementation_sha256": digest.hexdigest(),
    }
