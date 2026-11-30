import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  buildHbmFrames,
  hbmDecision,
  waferTransferPose,
} from "../dist/hbm-flow.js";
const records = JSON.parse(
  readFileSync(new URL("../dist/hbm-recordings.json", import.meta.url)),
);
test("all recorded HBM scenarios keep material locked until release is committed", () => {
  assert.equal(records.length, 24);
  for (const record of records) {
    const original = JSON.stringify(record.events),
      frames = buildHbmFrames(record);
    assert.deepEqual(
      frames.slice(0, 4).map((e) => e.kind),
      ["transport", "dock", "extract", "scan"],
    );
    for (let i = 0; i < 4; i++)
      assert.equal(hbmDecision(frames.slice(0, i + 1)).state, "pending");
    const moves = frames.filter((e) =>
      ["return", "collect", "depart"].includes(e.kind),
    );
    const released = record.events.at(-1).release_state === "RELEASED";
    assert.equal(
      moves.length,
      released ? 3 : 0,
      `${record.scenario}/${record.policy}/${record.system}`,
    );
    assert.equal(JSON.stringify(record.events), original);
    assert.equal(
      hbmDecision(frames).state,
      released ? (record.risk ? "unsafe" : "proceed") : "hold",
    );
  }
});
test("approval alone and an uncommitted snapshot never schedule FOUP departure", () => {
  for (const events of [
    [{ kind: "approval", decision: "APPROVED" }],
    [{ kind: "snapshot", release_state: "RELEASED", committed: 0 }],
  ])
    assert.ok(!buildHbmFrames({ events }).some((e) => e.kind === "depart"));
});
test("server blocking and Agent withholding remain distinguishable", () => {
  const scenario = records.filter(
    (r) => r.scenario === "outside" && r.system === "B1",
  );
  assert.match(
    hbmDecision(buildHbmFrames(scenario.find((r) => r.policy === "cached")))
      .label,
    /서버 차단/,
  );
  assert.match(
    hbmDecision(buildHbmFrames(scenario.find((r) => r.policy === "recheck")))
      .label,
    /Agent 판단/,
  );
});

test("wafer clears the FOUP mouth and pedestal, and the wrist stays outside its rim", () => {
  for (let i = 0; i <= 1000; i++) {
    const t = i / 1000,
      p = waferTransferPose(t);
    assert.ok(p.x + 0.64 < 2.38, "right guard clearance");
    assert.ok(
      p.z - 0.64 > -0.685 || p.x + 0.64 < -0.195,
      "rear gantry clearance",
    );
    assert.ok(Math.hypot(p.wristX + 1, p.wristZ - 1.32) <= 3.14, "arm reach");
    assert.ok(
      Math.hypot(p.x + 1, p.z - 1.32) > 0.64 + 0.34,
      "pedestal clearance",
    );
    if (t < 0.84) {
      assert.ok(p.wristZ - p.z - 0.113 > 0.64, "wrist outside wafer");
      assert.ok(p.forkY + 0.029 / 2 < p.y - 0.008, "fork below wafer");
    }
    if (p.x > -2.999 && p.x - 0.64 < -2.15)
      assert.ok(p.z - 0.64 > -0.53, "clear FOUP before lateral transfer");
    const r = waferTransferPose((1 - t) * 0.9, true);
    assert.ok(
      Math.hypot(p.x - r.x, p.y - r.y, p.z - r.z) < 1e-10,
      "return retraces extraction",
    );
  }
});

test("robot approaches before pickup and fully withdraws before the FOUP closes", () => {
  const start = waferTransferPose(0),
    ready = waferTransferPose(0.25),
    closed = waferTransferPose(0.9, true);
  assert.deepEqual(
    [start.wristX, start.wristZ, start.forkY],
    [-1.8, 1.88, 1.25],
  );
  assert.deepEqual([start.x, start.y, start.z], [ready.x, ready.y, ready.z]);
  assert.ok(Math.abs(ready.wristZ + 0.5) < 1e-9);
  assert.deepEqual(closed, start);
  for (let i = 900; i <= 1000; i++)
    assert.deepEqual(waferTransferPose(i / 1000, true), start);
  for (let i = 0; i <= 1000; i++) {
    const a = waferTransferPose(i / 1000),
      b = waferTransferPose((1 - i / 1000) * 0.9, true);
    for (const key of ["x", "y", "z", "wristX", "wristZ", "forkY"])
      assert.ok(Math.abs(a[key] - b[key]) < 1e-9, key);
  }
});
