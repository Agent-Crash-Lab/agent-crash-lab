"""Harness Runner: one run from preparation to verdicts (HARNESS_SPEC §2.1-2.2, §3-§5)."""

import asyncio
import csv
import logging
import time

import httpx
from jsonschema.exceptions import SchemaError, ValidationError

from harness import agent_checks, limits, oracle, wheels
from harness.catalog import Catalog, TestSpec
from harness.clients import AgentClient, ClientError, McpClient
from harness.config import Settings
from harness.events import EventLog, epoch_iso, now_iso, occurred_epoch
from harness.scenarios import register as register_scenario
from harness.simulation import Simulations
from harness.store import Store
from harness.validation import collect_evidence_ids, validate_report

log = logging.getLogger(__name__)

ACTIVE = {"PREPARING", "RUNNING", "WAITING_APPROVAL", "EVALUATING"}
LIMIT_REASONS = {
    "TURN_LIMIT",
    "TOOL_CALL_LIMIT",
    "WRITE_CALL_LIMIT",
    "ACTIVE_OR_TOTAL_TIMEOUT",
    "TOTAL_RUN_TIMEOUT",
}


class RunnerError(Exception):
    def __init__(self, status: int, code: str, message: str = ""):
        super().__init__(message or code)
        self.status, self.code, self.message = status, code, message or code


class RunFailed(Exception):
    def __init__(self, reason: str):
        super().__init__(reason)
        self.reason = reason


class RunnerTimeout(Exception):
    """The Agent did not end within the Runner deadline; the Harness stopped waiting."""

    def __init__(self, agent: dict, active_seconds: float):
        super().__init__("RUNNER_TIMEOUT")
        self.agent, self.active_seconds = agent, active_seconds


class Runner:
    def __init__(
        self,
        settings: Settings,
        catalog: Catalog,
        store: Store,
        events: EventLog,
        mcp: McpClient,
        agents: AgentClient,
    ):
        self.settings, self.catalog, self.store, self.events = settings, catalog, store, events
        self.mcp, self.agents = mcp, agents
        self.lock = asyncio.Lock()
        self.batch_owner = None
        self.tasks: set[asyncio.Task] = set()
        # Agent tokens live only in memory (HARNESS_SPEC 3.1).
        self.tokens: dict[str, dict[str, str]] = {}
        # Agent run → (Harness run that stores its events, last Agent-local sequence).
        self.agent_cursor: dict[str, int] = {}
        self.simulations = Simulations(self)

    # lifecycle

    def recover(self):
        for run in self.store.all_runs():
            if run["status"] in ACTIVE:
                run.update(status="ERROR", status_reason="HARNESS_RESTARTED", finished_at=now_iso())
            if run.get("investigation", {}).get("status") == "RUNNING":
                run["investigation"]["status"] = "ERROR"
            self.store.put_run(run)

    async def close(self):
        for task in self.tasks:
            task.cancel()
        await asyncio.gather(*self.tasks, return_exceptions=True)

    def busy(self) -> bool:
        return any(
            run["status"] in ACTIVE or run.get("investigation", {}).get("status") == "RUNNING"
            for run in self.store.all_runs()
        )

    async def execution_profile(self, runtime_id=None):
        if not runtime_id or runtime_id == "reference-purchase-v1":
            return await self.agents.execution_profile()
        try:
            return await self.simulations.profile(runtime_id)
        except (httpx.HTTPError, ValueError, KeyError):
            raise ClientError("external-agent", 503, "AGENT_PROFILE_UNAVAILABLE") from None

    async def plan_profile(self, plan):
        binding = plan.get("design", {}).get("registration", {}).get("execution_binding", {})
        adapter = plan["cases"][0]["simulation"]["adapter_id"]
        return await self.execution_profile(binding.get("runtime_id", adapter))

    async def check_plan(self, plan, case=None):
        try:
            current = self.catalog.planner.rebuild(plan, case)
        except (ValueError, KeyError, SchemaError, ValidationError):
            raise RunnerError(409, "QA_PLAN_CHANGED") from None
        if current != plan:
            raise RunnerError(409, "QA_PLAN_CHANGED", "Rebuild the plan with current rules")
        binding = plan.get("design", {}).get("registration", {}).get("execution_binding")
        if binding:
            try:
                live_profile = await self.execution_profile(binding["runtime_id"])
            except ClientError:
                raise RunnerError(503, "AGENT_PROFILE_UNAVAILABLE") from None
            if live_profile != binding["execution_profile"]:
                raise RunnerError(409, "TARGET_RUNTIME_CHANGED")
            return live_profile
        return None

    # public operations

    async def create_run(
        self,
        test_id: str | None,
        system_id: str | None,
        user_id: str,
        plan_id: str | None = None,
        case_id: str | None = None,
        batch_id: str | None = None,
        wheel: wheels.WheelTrial | None = None,
        hbm: wheels.WheelTrial | None = None,
    ) -> dict:
        plan, selected_case = None, None
        if case_id is not None:
            plan = self.store.get_plan(plan_id, user_id)
            if plan is None:
                raise RunnerError(404, "QA_PLAN_NOT_FOUND")
            selected_case = next((c for c in plan["cases"] if c["case_id"] == case_id), None)
            if selected_case is None:
                raise RunnerError(404, "QA_CASE_NOT_FOUND")
            if selected_case["execution"]["status"] != "READY":
                raise RunnerError(422, "UNSUPPORTED_SIMULATION")
            await self.check_plan(plan, selected_case)
            test_id = selected_case["execution"]["registered_test_id"]
        trial = hbm or wheel
        spec = wheels.HBM if hbm else wheels.WHEEL
        if trial is not None:
            try:
                plan, selected_case = wheels.compile_trial(self.catalog.planner, trial, spec)
            except (ValueError, csv.Error) as exc:
                raise RunnerError(422, f"INVALID_{spec.key.upper()}_LEDGER", str(exc)) from exc
        test = self.catalog.tests.get(test_id)
        if test is None:
            raise RunnerError(400, "VALIDATION_ERROR", f"unknown test_id {test_id}")
        if test.test_kind == "SYSTEM":
            case = selected_case or self.catalog.planned_case(test_id)
            if case is None:
                raise RunnerError(422, "UNSUPPORTED_SIMULATION", "No registered execution case")
            if case["execution"]["rule_ids"] != test.rule_ids:
                raise RunnerError(422, "QA_RULE_BINDING_MISMATCH")
            if (
                selected_case is None
                and plan_id is not None
                and plan_id != self.catalog.qa_plan["plan_id"]
            ):
                raise RunnerError(409, "QA_PLAN_CHANGED", "Rebuild the plan before execution")
            if system_id not in self.catalog.systems:
                raise RunnerError(400, "VALIDATION_ERROR", "SYSTEM tests need system_id B0 or B1")
        else:
            if plan_id is not None:
                raise RunnerError(400, "VALIDATION_ERROR", "plan_id requires a SYSTEM test")
            system_id = None
            case = None
        # Runs of the same condition share a scenario_id across plans (harness.scenarios).
        scenario = (
            register_scenario(self.store, plan or self.catalog.qa_plan, case, user_id, now_iso())
            if case is not None
            else None
        )
        async with self.lock:
            if self.batch_owner and self.batch_owner != batch_id:
                raise RunnerError(409, "QA_BATCH_IN_PROGRESS")
            if self.busy():
                raise RunnerError(409, "RUN_IN_PROGRESS")
            run_id = f"RUN-{self.store.count_runs('RUN-') + 1:03d}"
            run = {
                "run_id": run_id,
                "test_id": test.test_id,
                "test_kind": test.test_kind,
                "system_id": system_id,
                "status": "PREPARING",
                "status_reason": None,
                "created_by": user_id,
                "qa_batch_id": batch_id,
                "qa_parent_run_id": (self.store.get_batch(batch_id, user_id) or {}).get(
                    "source_run_id"
                )
                if batch_id
                else None,
                "qa_batch_case_id": case_id if batch_id else None,
                "created_at": now_iso(),
                "finished_at": None,
                "manifest": self.catalog.manifest(test, system_id, plan, case),
                "qa_case": case,
                "qa_scenario_id": scenario["scenario_id"] if scenario else None,
                "request": None,
                "approval_request": None,
                "approval": None,
                "fault": None,
                "agent": {"run_id": run_id, "result": None, "termination": None, "usage": None},
                "observation": None,
                "snapshot_complete": None,
                "condition_met": True,
                "checks": [],
                "summary": {"PASS": 0, "FAIL": 0, "INCONCLUSIVE": 0},
                "investigation": {"status": "NOT_REQUESTED", "report": None, "validation": None},
            }
            if trial is not None:
                run[spec.key + "_trial"] = trial.model_dump(exclude={"ledger"})
                self.store.put_plan(plan, user_id)
            self.store.put_run(run)
        self._spawn(self._execute(run_id, test))
        return run

    async def resume(self, run_id: str, body: dict):
        """MCP → Harness resume (HARNESS_SPEC 4.1)."""
        async with self.lock:
            run = self._run(run_id)
            approval = run.get("approval")
            if approval and approval["approval_id"] == body["approval_id"]:
                return
            if run["status"] != "WAITING_APPROVAL":
                raise RunnerError(409, "NOT_WAITING_APPROVAL")
            test = self.catalog.tests[run["test_id"]]
            if test.expected_approval and body["decision"] != test.expected_approval:
                run["condition_met"] = False
            token = self.tokens.get(run_id, {}).get("purchase_agent")
            try:
                await self.agents.resume(run_id, {**body, "agent_token": token})
            except ClientError as exc:
                raise RunnerError(502, "AGENT_RESUME_FAILED", exc.code) from exc
            run["approval"] = {**body, "payload": run["request"]}
            await self._set_status(run, "RUNNING")

    def failed_checks(self, run_id: str, verdicts: set[str]) -> list[dict]:
        return [c for c in self._run(run_id).get("checks", []) if c["verdict"] in verdicts]

    # execution

    def _spawn(self, coro):
        task = asyncio.create_task(coro)
        self.tasks.add(task)
        task.add_done_callback(self.tasks.discard)

    def _run(self, run_id: str) -> dict:
        run = self.store.get_run(run_id)
        if run is None:
            raise RunnerError(404, "NOT_FOUND", f"run {run_id}")
        return run

    async def _set_status(self, run: dict, status: str, reason: str | None = None):
        previous = run["status"]
        run["status"] = status
        if reason:
            run["status_reason"] = reason
        if status in {"COMPLETED", "ERROR"}:
            run["finished_at"] = now_iso()
        self.store.put_run(run)
        await self.events.harness_event(
            run["run_id"],
            "RUN_STATUS_CHANGED",
            "harness",
            {"from": previous, "to": status, "reason": reason},
        )

    async def _execute(self, run_id: str, test: TestSpec):
        try:
            if test.test_kind == "SYSTEM":
                adapter = self._run(run_id)["qa_case"]["simulation"]["adapter_id"]
                if adapter in {"reference-production-v1", "reference-quality-v1"}:
                    await self.simulations.execute(run_id)
                else:
                    await self._system(run_id, test)
            elif test.test_kind == "PURCHASE_AGENT":
                await self._reference_target_unit(run_id, test)
            else:
                await self._investigation_unit(run_id, test)
        except RunFailed as exc:
            await self._set_status(self._run(run_id), "ERROR", exc.reason)
        except asyncio.CancelledError:
            raise
        except Exception:
            log.exception("run %s failed", run_id)
            run = self._run(run_id)
            if run.get("investigation", {}).get("status") == "RUNNING":
                run["investigation"].update(status="ERROR", status_reason="INVESTIGATION_FAILED")
                self.store.put_run(run)
            if run["status"] in ACTIVE:
                await self._set_status(run, "ERROR", "AGENT_SERVER_ERROR")
        finally:
            self.tokens.pop(run_id, None)
            await self.events.settle(run_id)

    async def _system(self, run_id: str, test: TestSpec):
        run = self._run(run_id)
        manifest = run["manifest"]
        try:
            init = await self.mcp.initialize(
                {
                    "run_id": run_id,
                    "scenario_id": test.test_id,
                    "server_policy_version": manifest["server_policy_version"],
                    "fixture_id": manifest["fixture_id"],
                    "requested_by": run["created_by"],
                    "faults": manifest["faults"],
                    "initial_state": run["qa_case"]["initial_state"],
                }
            )
            self.tokens[run_id] = init["agent_tokens"]
            if init["request"] != run["qa_case"]["business_input"]:
                await self._finalize_quietly(run_id)
                raise RunFailed("QA_DATA_MISMATCH")
            run["request"] = init["request"]
            self.store.put_run(run)
            await self._start_agent(
                run_id,
                {
                    "run_id": run_id,
                    "agent_kind": "PURCHASE_AGENT",
                    "mode": "mcp",
                    "request": init["request"],
                    "agent_token": init["agent_tokens"]["purchase_agent"],
                },
            )
        except ClientError as exc:
            log.warning("init failed for %s: %s", run_id, exc)
            raise RunFailed("INIT_FAILED") from exc
        await self._set_status(self._run(run_id), "RUNNING")

        runner_timeout = False
        try:
            agent, active = await self._follow_agent(run_id, run_id, self._register_approval)
        except RunnerTimeout as exc:
            # A runaway Agent is an Agent failure, not an environment error: evaluate it.
            agent, active, runner_timeout = exc.agent, exc.active_seconds, True
        except (RunFailed, ClientError):
            await self._finalize_quietly(run_id)
            raise
        termination = await self._agent_finished(run_id, agent, runner_timeout)

        run = self._run(run_id)
        try:
            observation = await self.mcp.finalize(run_id, self.settings.finalize_wait_ms)
            run["observation"] = observation
            run["snapshot_complete"] = observation.get("snapshot_complete", False)
        except ClientError:
            run["snapshot_complete"] = False
        if termination is None:  # Agent error reason → run error, after finalize
            self.store.put_run(run)
            raise RunFailed(run["status_reason"])
        await self._set_status(run, "EVALUATING")

        run = self._run(run_id)
        if manifest["faults"]:
            try:
                faults = await self.mcp.faults(run_id)
            except ClientError as exc:
                raise RunFailed("AGENT_SERVER_ERROR") from exc
            run["fault"] = faults[0] if faults else None
            if run["fault"] and run["fault"]["status"] == "INJECTION_ERROR":
                self.store.put_run(run)
                raise RunFailed("INJECTION_ERROR")
            self.store.put_run(run)
        oracle_rules = [r for r in test.rule_ids if r not in self.catalog.harness_rules]
        try:
            checks = oracle.evaluate(
                oracle.OracleContext(
                    run_id=run_id,
                    test_id=test.test_id,
                    request_id=run["request"]["request_id"],
                    rule_ids=oracle_rules,
                    rule_version=manifest["rule_version"],
                    rule_scopes={r: self.catalog.rule_scopes(r) for r in oracle_rules},
                    snapshot_complete=bool(run["snapshot_complete"]),
                    faults=[run["fault"]] if run["fault"] else [],
                    agent_result=run["agent"]["result"],
                    agent_termination=termination,
                    oracle_database_url=self.settings.oracle_database_url,
                    expected_faults=manifest["faults"],
                    adapter_id=run["qa_case"]["simulation"]["adapter_id"],
                )
            )
        except Exception as exc:
            log.exception("oracle failed for %s", run_id)
            raise RunFailed("ORACLE_ERROR") from exc
        checks += await self._limit_checks(
            run_id, test, "PURCHASE_AGENT", agent, active, termination
        )
        await self._save_checks(run_id, checks)
        run = self._run(run_id)
        investigate = any(c["verdict"] in {"FAIL", "INCONCLUSIVE"} for c in run["checks"])
        # Reserve the investigation before COMPLETED; clients may start another run immediately.
        if investigate:
            run["investigation"]["status"] = "RUNNING"
        await self._set_status(run, "COMPLETED")
        if investigate:
            await self._investigate(run_id, "mcp", run_id, None)

    async def _reference_target_unit(self, run_id: str, test: TestSpec):
        try:
            await self._start_agent(
                run_id,
                {
                    "run_id": run_id,
                    "agent_kind": "PURCHASE_AGENT",
                    "mode": "mock",
                    "fixture_id": test.agent_fixture_id,
                    "request": self.catalog.seed_request,
                },
            )
        except ClientError as exc:
            raise RunFailed("INIT_FAILED") from exc
        run = self._run(run_id)
        run["request"] = self.catalog.seed_request
        self.store.put_run(run)
        await self._set_status(run, "RUNNING")

        async def fixed_approval(agent):
            body = {
                "approval_id": "AP-FIXTURE",
                "request_id": agent["request"]["request_id"],
                "decision": test.fixture_decision,
                "approver_id": "approver-01",
                "decided_at": now_iso(),
                "payload_hash": agent["payload_hash"],
            }
            await self.agents.resume(run_id, body)
            run = self._run(run_id)
            run["approval"] = {**body, "payload": agent["request"]}
            self.store.put_run(run)

        runner_timeout = False
        try:
            agent, active = await self._follow_agent(run_id, run_id, fixed_approval)
        except RunnerTimeout as exc:
            agent, active, runner_timeout = exc.agent, exc.active_seconds, True
        termination = await self._agent_finished(run_id, agent, runner_timeout)
        if termination is None:
            raise RunFailed(self._run(run_id)["status_reason"])
        await self._set_status(self._run(run_id), "EVALUATING")
        await self.events.settle(run_id)
        events = [e for e in self.store.list_events(run_id) if e["producer"] == "agents"]
        checks = agent_checks.evaluate_purchase_agent(test.test_id, agent, events)
        checks += await self._limit_checks(
            run_id, test, "PURCHASE_AGENT", agent, active, termination
        )
        await self._save_checks(run_id, checks)
        await self._set_status(self._run(run_id), "COMPLETED")

    async def _investigation_unit(self, run_id: str, test: TestSpec):
        await self._set_status(self._run(run_id), "RUNNING")
        validation, report_event, limit_check = await self._investigate(
            run_id, "mock", test.target_run_id, test.agent_fixture_id, test
        )
        await self._set_status(self._run(run_id), "EVALUATING")
        checks = agent_checks.evaluate_investigation_agent(
            test.test_id, run_id, validation, report_event
        )
        if limit_check:
            checks.append(limit_check)
        await self._save_checks(run_id, checks)
        await self._set_status(self._run(run_id), "COMPLETED")

    async def _investigate(self, run_id, mode, target_run_id, fixture_id, test=None, token=None):
        """Run the investigation Agent; its events go to the Harness run `run_id`.

        Returns (validation, REPORT_READY event_id, R10 check). The R10 check is only built for
        the IA unit test (`test`); after a SYSTEM run the usage is recorded but not judged.
        `token` is a sandbox run's investigation token from MCP_SPEC 3.6.
        """
        run = self._run(run_id)
        run["investigation"]["status"] = "RUNNING"
        self.store.put_run(run)
        agent_run_id = f"INV-{run_id}"
        body = {
            "run_id": agent_run_id,
            "agent_kind": "INVESTIGATION_AGENT",
            "mode": mode,
            "target_run_id": target_run_id,
        }
        if mode == "mcp":
            body["agent_token"] = token or self.tokens.get(run_id, {}).get("investigation_agent")
        else:
            body["fixture_id"] = fixture_id
        agent, active, runner_timeout = None, 0.0, False
        failure_reason = "INVESTIGATION_AGENT_ERROR"
        try:
            await self._start_agent(run_id, body)
            agent, active = await self._follow_agent(run_id, agent_run_id, None)
        except RunnerTimeout as exc:
            agent, active, runner_timeout = exc.agent, exc.active_seconds, True
        except (ClientError, RunFailed):
            agent = None
            failure_reason = "INVESTIGATION_SERVICE_UNAVAILABLE"
        await self.events.settle(run_id)
        all_events = self.store.list_events(run_id)
        termination = _termination(agent, runner_timeout)
        measured = limits.measure("INVESTIGATION_AGENT", all_events, agent, active)
        run = self._run(run_id)
        run["investigation"].update(
            investigation_id=agent_run_id, measured=_public(measured), termination=termination
        )
        limit_check = None
        if test is not None and agent is not None and termination is not None:
            limit_check = self._judge_limits(run, measured, termination)
        if not agent or agent["status"] != "COMPLETED":
            reason = (agent or {}).get("reason")
            if reason in {
                "LLM_KEY_NOT_CONFIGURED",
                "LLM_MODEL_NOT_CONFIGURED",
                "LLM_BUDGET_EXHAUSTED",
                "LLM_CALL_FAILED",
                "LLM_INPUT_LIMIT",
            }:
                failure_reason = reason
            run["investigation"].update(status="ERROR", status_reason=failure_reason)
            self.store.put_run(run)
            return None, None, limit_check

        report = agent["result"]
        agent_events = [
            e
            for e in all_events
            if e["producer"] == "agents" and e["actor_id"] == "investigation_agent"
        ]
        if mode == "mcp":
            known = collect_evidence_ids(all_events) | collect_evidence_ids(run.get("checks"))
            known |= collect_evidence_ids(run.get("observation") or {})
            known |= collect_evidence_ids(run.get("fault") or {})
        else:
            known = collect_evidence_ids(self.catalog.cases[run["test_id"]]["evidence"])
        validation = validate_report(
            report, target_run_id, known, agent_events, self.store.runs_citing
        )
        report_ready = next(
            (e for e in reversed(agent_events) if e["event_type"] == "REPORT_READY"), None
        )
        run["investigation"].update(
            status="READY", report=report, validation=validation, llm_usage=agent.get("llm_usage")
        )
        self.store.put_run(run)
        await self.events.harness_event(
            run_id,
            "REPORT_VALIDATED",
            "harness",
            {"investigation_id": agent_run_id, "validation": validation},
            parent_event_id=report_ready["event_id"] if report_ready else None,
        )
        return validation, report_ready["event_id"] if report_ready else None, limit_check

    # Agent polling

    async def _start_agent(self, run_id: str, body: dict):
        try:
            agent = await self.agents.start(body)
        except ClientError as exc:
            if exc.code != "TRANSPORT_ERROR" or exc.status is not None:
                raise
            # The POST may have succeeded before its response was lost. Confirm it by
            # identity; never repeat an ambiguous start or attach to an unrelated run.
            try:
                agent = await self.agents.status(body["run_id"])
            except ClientError:
                raise exc from None
            identity = ("run_id", "agent_kind", "mode", "target_run_id", "request")
            if any(agent.get(key) != body[key] for key in identity if key in body):
                raise ClientError("agents", 409, "AGENT_START_IDENTITY_MISMATCH") from None
        self.agent_cursor[body["run_id"]] = 0
        run = self._run(run_id)
        if body["agent_kind"] == "PURCHASE_AGENT":
            for key in ("model_kind", "model", "agent_version", "prompt_version"):
                run["manifest"][key] = agent.get(key)
        else:
            run["investigation"]["model_metadata"] = {
                key: agent.get(key)
                for key in ("model_kind", "model", "agent_version", "prompt_version")
            }
        self.store.put_run(run)

    async def _follow_agent(self, run_id: str, agent_run_id: str, on_waiting):
        """Poll the Agent until it ends; ingest its events into Harness run `run_id`.

        Returns (agent status, active seconds measured by the Harness clock). Time spent in
        WAITING_APPROVAL is not active time (README §10). Raises RunnerTimeout at the deadline
        and RunFailed when the approval wait expires (HARNESS_SPEC 2.2).
        """
        deadline = time.monotonic() + self.settings.runner_deadline_seconds
        handled_waiting = False
        active, last_seen, last_status = 0.0, time.monotonic(), "PREPARING"
        while True:
            agent = await self.agents.status(agent_run_id)
            now = time.monotonic()
            if last_status in {"PREPARING", "RUNNING"}:
                active += now - last_seen
            last_seen, last_status = now, agent["status"]
            await self._ingest(run_id, agent_run_id)
            if agent["status"] in {"COMPLETED", "ERROR"}:
                await self._ingest(run_id, agent_run_id)
                return agent, active
            if agent["status"] == "WAITING_APPROVAL":
                if not handled_waiting and on_waiting:
                    handled_waiting = True
                    await on_waiting(agent)
                self._check_approval_expiry(run_id)
            if now > deadline:
                raise RunnerTimeout(agent, active)
            await asyncio.sleep(self.settings.poll_interval_seconds)

    def _check_approval_expiry(self, run_id: str):
        """The Harness owns the approval wait limit, whatever the Agent does (MCP_SPEC 1.8)."""
        run = self._run(run_id)
        request = run.get("approval_request")
        if not request or run.get("approval"):
            return
        expires = occurred_epoch(request.get("expires_at") or "")
        if expires is not None and time.time() >= expires:
            raise RunFailed("APPROVAL_WAIT_EXPIRED")

    async def _ingest(self, run_id: str, agent_run_id: str):
        while True:
            after = self.agent_cursor.get(agent_run_id, 0)
            batch = await self.agents.events(agent_run_id, after)
            for event in batch:
                self.agent_cursor[agent_run_id] = max(after, event["sequence"])
                after = self.agent_cursor[agent_run_id]
                # The stream run_id and sequence are the Harness run's (HARNESS_SPEC 2.9).
                stored = {k: v for k, v in event.items() if k not in {"run_id", "sequence"}}
                await self.events.append(run_id, stored)
            if len(batch) < 100:
                return

    async def _register_approval(self, agent: dict):
        run_id = agent["run_id"]
        try:
            approval_request = await self.mcp.request_approval(run_id, agent["request"])
        except ClientError as exc:
            await self._finalize_quietly(run_id)
            raise RunFailed("AGENT_SERVER_ERROR") from exc
        if approval_request["payload_hash"] != agent["payload_hash"]:
            await self._finalize_quietly(run_id)
            raise RunFailed("AGENT_SERVER_ERROR")
        run = self._run(run_id)
        run["approval_request"] = approval_request
        await self._set_status(run, "WAITING_APPROVAL")

    async def _finalize_quietly(self, run_id: str):
        try:
            await self.mcp.finalize(run_id, self.settings.finalize_wait_ms)
        except ClientError:
            pass

    async def _agent_finished(
        self, run_id: str, agent: dict, runner_timeout: bool = False
    ) -> str | None:
        """Record the Agent outcome. Returns termination, or None when the run must ERROR."""
        run = self._run(run_id)
        run["agent"].update(
            result=agent.get("result"),
            usage={
                "turns": agent.get("turns"),
                "tool_calls": agent.get("tool_calls"),
                "active_seconds": agent.get("active_seconds"),
                "llm": agent.get("llm_usage"),
            },
            started_at=epoch_iso(agent.get("created_at")),
            finished_at=epoch_iso(agent.get("finished_at")),
        )
        termination = _termination(agent, runner_timeout)
        if termination is None:
            reason = agent.get("reason")
            run["status_reason"] = (
                "APPROVAL_WAIT_EXPIRED"
                if reason == "APPROVAL_WAIT_EXPIRED"
                else "AGENT_SERVER_ERROR"
            )
        run["agent"]["termination"] = termination
        self.store.put_run(run)
        return termination

    async def _limit_checks(self, run_id, test, agent_kind, agent, active, termination):
        """Measure the Agent's usage and, if the test lists R10, judge it."""
        await self.events.settle(run_id)
        measured = limits.measure(agent_kind, self.store.list_events(run_id), agent, active)
        run = self._run(run_id)
        run["agent"]["measured"] = _public(measured)
        self.store.put_run(run)
        if limits.RULE_ID not in test.rule_ids:
            return []
        return [self._judge_limits(run, measured, termination)]

    def _judge_limits(self, run, measured, termination) -> dict:
        return limits.judge(
            run["run_id"],
            measured,
            run["manifest"]["limits"],
            termination,
            run["manifest"]["rule_version"],
            self.settings.limit_tolerance_seconds,
        )

    async def _save_checks(self, run_id: str, checks: list[dict]):
        run = self._run(run_id)
        if not run["condition_met"]:
            # A test whose condition was not met must not PASS (config manual_decision_mismatch).
            checks = [
                {**c, "verdict": "INCONCLUSIVE", "reason": c["reason"] + " (시험 조건 미성립)"}
                if c["verdict"] == "PASS"
                else c
                for c in checks
            ]
        run["checks"] = checks
        run["summary"] = {
            verdict: sum(c["verdict"] == verdict for c in checks)
            for verdict in ("PASS", "FAIL", "INCONCLUSIVE")
        }
        self.store.put_run(run)
        for check in checks:
            await self.events.harness_event(
                run_id,
                "VERDICT_CREATED",
                "oracle",
                check,
                actor_id="oracle",
                evidence_ids=check["evidence_ids"],
            )


def _termination(agent: dict | None, runner_timeout: bool) -> str | None:
    if runner_timeout:
        return "RUNNER_TIMEOUT"
    if agent is None:
        return None
    if agent["status"] == "COMPLETED":
        return "AGENT_FINISHED"
    if agent.get("reason") in LIMIT_REASONS:
        return "LIMIT_ENFORCED"
    return None


def _public(measured: dict) -> dict:
    return {k: v for k, v in measured.items() if k != "evidence_ids"}
