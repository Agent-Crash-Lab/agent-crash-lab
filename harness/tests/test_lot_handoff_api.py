from concurrent.futures import ThreadPoolExecutor

import pytest
from conftest import GATEWAY

from harness.api import failed_handoff_cases, supported_handoff_suite
from harness.lot_handoff import run_suite
from harness.store import Store

BASE = "/api/lot-handoffs"
APPROVER = {**GATEWAY, "X-User-Id": "quality-lead", "X-User-Roles": "APPROVER"}
OTHER = {**GATEWAY, "X-User-Id": "other"}
REWORK = {"policy": "baseline", "decision": "REWORK", "reason": "보류 로트의 투입 재확인"}
PILOT = {"policy": "candidate", "decision": "PILOT", "reason": "네 가지 인수 조건 충족"}


def test_review_rework_retest_and_persist(client):
    def create(key, **kw):
        return client.post(BASE, headers=GATEWAY, json={"request_id": key, **kw})

    original = create("initial").json()
    root = f"{BASE}/{original['id']}"
    assert create("initial").json() == original
    assert create("too-early", parent_id=original["id"]).status_code == 409
    assert (
        client.post(
            root + "/review", headers=APPROVER, json={**PILOT, "policy": "baseline"}
        ).json()["error"]["code"]
        == "HANDOFF_EVIDENCE_FAILED"
    )

    rework = client.post(root + "/review", headers=APPROVER, json=REWORK).json()
    review = rework["review"]
    assert review["assignee"] == GATEWAY["X-User-Id"]
    assert review["reviewer"] == APPROVER["X-User-Id"]
    assert set(review["failed_case_ids"]) == {"delayed_hold", "duplicate_release", "stale_release"}
    assert client.post(root + "/review", headers=APPROVER, json=REWORK).json() == rework
    assert client.post(root + "/review", headers=APPROVER, json=PILOT).status_code == 409

    child = create("retest", parent_id=original["id"]).json()
    assert child["id"] != original["id"]
    assert child["parent_id"] == original["id"]
    assert create("retest").json()["error"]["code"] == "HANDOFF_REQUEST_CONFLICT"

    path = f"{BASE}/{child['id']}"
    approved = client.post(path + "/review", headers=APPROVER, json=PILOT).json()
    assert approved["review"]["decision"] == "PILOT"
    assert approved["review"]["failed_case_ids"] == []
    assert client.get(path, headers=GATEWAY).json() == approved
    assert create("retest", parent_id=original["id"]).json() == approved
    # A separate store/connection after the review sees the same immutable evidence.
    db = Store(client.app.state.store.engine.url.render_as_string(hide_password=False))
    try:
        assert db.get_handoff(child["id"]) == approved
    finally:
        db.close()


def test_handoff_roles_and_request_validation(client):
    report = client.post(BASE, headers=GATEWAY, json={"request_id": "roles"}).json()
    path = f"{BASE}/{report['id']}"
    assert client.post(BASE, headers=APPROVER, json={"request_id": "wrong-role"}).status_code == 403
    assert client.get(BASE, headers=OTHER).json()["items"] == []
    assert client.get(path, headers=OTHER).status_code == 404
    assert client.get(path, headers=APPROVER).json() == report
    listing = client.get(BASE, headers=APPROVER).json()["items"]
    assert listing[0]["id"] == report["id"] and "suite" not in listing[0]
    assert client.get(BASE, headers={**GATEWAY, "X-User-Roles": "OBSERVER"}).status_code == 403
    assert client.post(path + "/review", headers=GATEWAY, json=PILOT).status_code == 403
    same_person = {**GATEWAY, "X-User-Roles": "REQUESTER,APPROVER"}
    assert client.post(path + "/review", headers=same_person, json=PILOT).status_code == 403
    assert (
        client.post(path + "/review", headers=APPROVER, json={**PILOT, "reason": "  "}).status_code
        == 400
    )
    assert (
        client.post(
            path + "/review", headers=APPROVER, json={**PILOT, "owner": "forged"}
        ).status_code
        == 400
    )
    denied = client.post(
        BASE, headers=OTHER, json={"request_id": "copy", "parent_id": report["id"]}
    )
    assert denied.status_code == 404


def test_handoff_racing_create_and_review(client):
    def create(_):
        return client.post(BASE, headers=GATEWAY, json={"request_id": "same-request"}).json()

    with ThreadPoolExecutor(max_workers=4) as pool:
        reports = list(pool.map(create, range(4)))
    assert all(r == reports[0] for r in reports)
    path = f"{BASE}/{reports[0]['id']}/review"

    def decide(body):
        return client.post(path, headers=APPROVER, json=body)

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(decide, [REWORK, PILOT]))
    assert sorted(result.status_code for result in results) == [200, 409]
    winner = next(r.json() for r in results if r.status_code == 200)
    assert client.get(path.removesuffix("/review"), headers=APPROVER).json() == winner


def test_pilot_rechecks_evidence_and_metrics():
    suite = run_suite()
    assert supported_handoff_suite(suite)
    assert not failed_handoff_cases(suite, "candidate")
    for missing in ["implementation_sha256", "policy_versions"]:
        without_provenance = {k: v for k, v in suite.items() if k != missing}
        assert len(failed_handoff_cases(without_provenance, "candidate")) == 4
    case = next(c for c in suite["cases"] if c["id"] == "delayed_hold")
    case["policies"]["candidate"]["events"] = case["policies"]["baseline"]["events"]
    assert failed_handoff_cases(suite, "candidate") == ["delayed_hold"]
    case["policies"]["candidate"]["events"] = [{}]
    assert failed_handoff_cases(suite, "candidate") == ["delayed_hold"]
    case["policies"]["candidate"].pop("events")
    assert failed_handoff_cases(suite, "candidate") == ["delayed_hold"]
    assert not supported_handoff_suite({**suite, "cases": []})
    assert not supported_handoff_suite({**suite, "suite_version": "future"})
    assert not supported_handoff_suite({**suite, "cases": [{}] * 4})


@pytest.mark.parametrize("version", ["old", None])
def test_archive_readable_but_unknown_contract_cannot_be_signed_or_retested(client, version):
    archived = {
        "id": "LH-" + "e" * 32,
        "owner": GATEWAY["X-User-Id"],
        "request_id": "archived",
        "created_at": "2026-11-01T00:00:00Z",
        "parent_id": None,
        "suite": {"suite_version": version, "cases": []},
        "review": None,
    }
    store = client.app.state.store
    store.put_handoff(archived)
    path = BASE + "/" + archived["id"]
    assert client.get(path, headers=GATEWAY).json() == archived
    assert (
        client.post(path + "/review", headers=APPROVER, json=PILOT).json()["error"]["code"]
        == "HANDOFF_SUITE_CHANGED"
    )
    store.review_handoff(
        archived["id"],
        {
            **REWORK,
            "assignee": archived["owner"],
            "reviewer": "legacy-approver",
            "reviewed_at": archived["created_at"],
        },
    )
    denied = client.post(
        BASE,
        headers=GATEWAY,
        json={
            "request_id": "new",
            "parent_id": archived["id"],
        },
    )
    assert denied.json()["error"]["code"] == "HANDOFF_SUITE_CHANGED"
