import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildHbmFrames, hbmDecision } from "../dist/hbm-flow.js";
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
