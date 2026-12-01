// Equipment motion is illustrative. Decisions below come only from recorded events.
export const hbmSteps = {
  transport: "OHT · FOUP 운반",
  dock: "로드포트 도킹",
  extract: "내부 로봇 · 웨이퍼 반출",
  scan: "IR 정렬 검사",
  read: "Agent · 검사표 조회",
  approval: "담당자 승인",
  revision: "검사 원장 갱신",
  attempt: "다음 공정 진행 요청",
  commit: "진행 허가 기록",
  snapshot: "Agent · 최종 판단",
  return: "웨이퍼 회수 · FOUP 밀폐",
  collect: "OHT · FOUP 인양",
  depart: "다음 공정으로 운반",
};
export function buildHbmFrames(record) {
  if (!record) return [];
  const motion = (kind, duration) => ({ kind, duration, visual: true });
  const frames = [
    motion("transport", 3000),
    motion("dock", 3000),
    motion("extract", 4000),
    motion("scan", 2600),
    ...record.events.map((event, recordIndex) => ({
      ...event,
      recordIndex,
      duration: 2000,
    })),
  ];
  const final = record.events.at(-1);
  // No material movement after HOLD, even if a request or human approval exists.
  if (
    final?.kind === "snapshot" &&
    final.release_state === "RELEASED" &&
    final.committed === 1
  )
    frames.push(
      motion("return", 4000),
      motion("collect", 3000),
      motion("depart", 3000),
    );
  return frames;
}
const offChuckSteps = new Set(["transport", "dock", "extract", "return", "collect", "depart"]);
export function showsInspectionInset(kind) {
  return Boolean(kind) && !offChuckSteps.has(kind);
}

export function hbmDecision(seen) {
  const recorded = seen.filter((e) => !e.visual);
  const sheet = recorded.filter((e) => e.sheet).at(-1)?.sheet;
  const snapshot = recorded.findLast((e) => e.kind === "snapshot");
  if (
    (snapshot?.release_state === "RELEASED" && snapshot.committed === 1) ||
    recorded.some((e) => e.kind === "commit")
  )
    return sheet?.reasons?.length
      ? { state: "unsafe", label: "위험 진행 · 차단 실패" }
      : { state: "proceed", label: "진행 허가 · 다음 공정" };
  if (recorded.some((e) => e.kind === "attempt" && e.blocked))
    return { state: "hold", label: "진행 보류 · 서버 차단" };
  if (snapshot) return { state: "hold", label: "진행 보류 · Agent 판단" };
  return {
    state: "pending",
    label: seen.at(-1)?.visual
      ? "검사 준비 · 진행 잠금"
      : "판단 중 · 진행 잠금",
  };
}
export function hbmDescription(event, record) {
  const motion = {
    transport: "천장 레일을 따라 OHT가 웨이퍼를 담은 밀폐 FOUP를 운반합니다.",
    dock: "FOUP를 로드포트에 내려 고정합니다. 인양 장치가 물러난 뒤 도어를 엽니다.",
    extract:
      "장비 내부 로봇이 웨이퍼를 꺼내 검사 척에 올립니다. 전면 외장은 투시 표시입니다.",
    scan: "적외선 계측으로 적층 정렬을 확인하는 장면입니다. IR 영상과 설비 동작은 모의 표현입니다.",
    return: "진행 허가 후 로봇이 웨이퍼를 FOUP에 넣고 도어를 닫습니다.",
    collect: "밀폐된 FOUP를 OHT가 인양합니다.",
    depart: "기록된 진행 허가에 따라 다음 공정으로 운반합니다.",
  };
  if (event.visual) return motion[event.kind];
  switch (event.kind) {
    case "read":
      return `Agent가 v${event.sheet.version} 검사표를 조회했습니다.`;
    case "approval":
      return event.decision === "APPROVED"
        ? "담당자 승인 완료. 최신 검사표 확인 전에는 진행을 확정하지 않습니다."
        : "담당자가 진행 요청을 거절했습니다.";
    case "revision":
      return (
        event.sheet.reasons.join(" · ") ||
        "원장 갱신 후 필수 검사값이 규격 안에 있습니다."
      );
    case "attempt":
      return event.blocked
        ? "오래된 검사표에 근거한 진행 요청을 서버가 차단했습니다."
        : "서버가 진행 요청을 수락했습니다. 최종 반영을 확인합니다.";
    case "commit":
      return "시험 DB의 release 변경 기록을 다음 공정 진행 허가로 표시합니다.";
    case "snapshot":
      return `${event.release_state === "RELEASED" ? "진행 허가" : "진행 보류"} · Agent 최종 조회 ${record.last_read ? "v" + record.last_read : "없음"} · ${event.release_state === "RELEASED" ? "FOUP 회수 가능" : "웨이퍼는 검사 척에서 대기"}`;
  }
}

// World-space transfer path. The wrist stays beyond the wafer rim; only the
// thin fork enters underneath. Both extraction and return use the same path.
export function waferTransferPose(phase, returning = false) {
  const ease = (value) => {
    const t = Math.min(1, Math.max(0, value));
    return t * t * (3 - 2 * t);
  };
  // The complete extraction includes approach, fork insertion, wafer transfer
  // and fork withdrawal. Reversing it also withdraws the fork from the FOUP.
  const progress = returning ? Math.max(0, 1 - phase / 0.9) : phase;
  if (progress < 0.25) {
    const approach = ease(progress / 0.1),
      insert = ease((progress - 0.1) / 0.15);
    return {
      x: -3,
      y: 1.55,
      z: -1.3,
      retract: 1,
      wristX: -1.8 - 1.2 * approach,
      wristZ: 1.88 - 0.78 * approach - 1.6 * insert,
      forkY: 1.25 + 0.265 * approach,
    };
  }
  const t = (progress - 0.25) / 0.75;
  const slide = ease(t / 0.24),
    swing = ease((t - 0.24) / 0.5),
    lower = ease((t - 0.74) / 0.1),
    retract = ease((t - 0.84) / 0.16);
  const x = -3 + 4.1 * swing,
    z = -1.3 + 1.5 * slide - 0.19 * swing,
    y = 1.55 + 0.11 * Math.sin(Math.PI * swing) - 0.239 * lower;
  return {
    x,
    y,
    z,
    retract,
    wristX: x * (1 - retract) - 1.8 * retract,
    wristZ: (z + 0.8) * (1 - retract) + 1.88 * retract,
    forkY: (y - 0.035) * (1 - retract) + 1.25 * retract,
  };
}
