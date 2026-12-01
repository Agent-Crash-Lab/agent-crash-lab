// The cleanroom render gives a spatial reference. The displayed values come from one run.
const imagePaths = {
  inspection: './lot-handoff-inspection.webp',
  cell: './lot-handoff-cell.webp',
};

const statusLabels = {
  HOLD: '품질 보류',
  RELEASED: '진행 가능',
};

const actionLabels = {
  quality_recorded: '검사 원장 갱신',
  notification_delivered: '품질 통지 전달',
  delivery_deferred: '통지 지연',
  stale_ignored: '이전 통지 무시',
  dispatch_requested: '실행 지시 요청',
  quality_rechecked: '품질 원장 재조회',
  dispatch_blocked: '실행 지시 차단',
  duplicate_ignored: '중복 지시 생략',
  dispatch_committed: '실행 지시 저장',
  snapshot: '최종 상태 대조',
};

function escape(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;',
  })[char]);
}

export function handoffSceneState(events, event, lot = event?.lot) {
  let sheet = null;
  let dispatched = 0;
  let unsafe = false;
  for (const row of events || []) {
    if (!event || row.seq > event.seq) break;
    if (row.lot !== lot) continue;
    if (row.action === 'quality_recorded') sheet = row;
    if (row.action === 'dispatch_committed') {
      dispatched += 1;
      if (row.seq === event.seq) unsafe = sheet?.state === 'HOLD';
    }
  }
  return {sheet, dispatched, unsafe};
}

const sceneCss = `
.lh-cell-figure{margin:0;min-width:0;container-type:inline-size}
.lh-cell-window{position:relative;overflow:hidden;isolation:isolate;aspect-ratio:1.85;background:#334653;color:#fff;border-radius:10px}
.lh-cell-image{display:block;width:100%;height:100%;object-fit:cover}
.lh-cell-window::after{content:'';position:absolute;inset:42% 0 0;pointer-events:none;background:linear-gradient(transparent,rgba(14,29,37,.82));z-index:0}
.lh-cell-camera,.lh-cell-signal{position:absolute;z-index:1;display:inline-flex;align-items:center;gap:7px;line-height:1.2}
.lh-cell-camera{left:15px;top:14px;padding:6px 9px;background:#18313cdb;border:1px solid #f2fffd42;border-radius:5px;color:#fff;font:600 11px/1.25 system-ui,sans-serif}
.lh-cell-signal{right:15px;top:14px;padding:6px 9px;background:#e3f7f4f5;color:#105b4d;border-radius:5px;font:650 11px/1.25 system-ui,sans-serif}
.lh-cell-signal[data-tone="hold"]{background:#fff0c8f5;color:#744411}.lh-cell-signal[data-tone="unsafe"]{background:#ffe6ddf5;color:#8f2f19}
.lh-cell-signal::before{content:'';width:6px;height:6px;flex:none;border-radius:50%;background:currentColor}
.lh-cell-data{position:absolute;z-index:1;bottom:15px;left:17px;right:17px;display:flex;gap:12px;align-items:end;justify-content:space-between}
.lh-cell-data strong{display:block;color:#fff;line-height:1.08;font-size:clamp(18px,5.8cqw,32px);letter-spacing:-.04em;font-variant-numeric:tabular-nums}
.lh-cell-data small{display:block;color:#e2f0f4;font-size:11px;font-weight:600;line-height:1.5}
.lh-cell-data strong small{display:inline;font-size:.48em;color:#fff}.lh-cell-data .lh-cell-count{text-align:right}
.lh-cell-caption{display:flex;gap:.35em 1em;justify-content:space-between;flex-wrap:wrap;margin:7px 0 0;color:inherit;opacity:.85;font:500 11px/1.5 system-ui,sans-serif}
@container(max-width:300px){.lh-cell-window{aspect-ratio:1.55}.lh-cell-camera,.lh-cell-signal{top:9px;font-size:10px}.lh-cell-camera{left:9px}.lh-cell-signal{right:9px}.lh-cell-data{left:10px;right:10px;bottom:10px}}
`;

export function renderHandoffScene({events = [], event, lot = event?.lot, assets = globalThis.LOT_HANDOFF_SCENE_IMAGES} = {}) {
  if (!event || !lot) return '';
  const {sheet, dispatched, unsafe} = handoffSceneState(events, event, lot);
  const view = ['quality_recorded', 'quality_rechecked'].includes(event.action) ? 'inspection' : 'cell';
  const photo = assets?.[view] || imagePaths[view];
  const label = unsafe ? '보류 중 지시 저장' : (statusLabels[sheet?.state] ?? '검사 대기');
  const tone = unsafe ? 'unsafe' : sheet?.state === 'HOLD' ? 'hold' : 'normal';
  const limit = sheet?.limits_um?.[1];
  const labelD3 = sheet ? `D3 정렬 편차 · v${sheet.revision}` : 'D3 정렬 편차';
  return `<figure class="lh-cell-figure"><style>${sceneCss}</style>
    <div class="lh-cell-window">
      <img class="lh-cell-image" src="${escape(photo)}" alt="${view === 'inspection' ? '웨이퍼 정렬 검사부의 3D 모형' : '로봇팔과 검사대가 있는 클린룸의 3D 모형'}">
      <div class="lh-cell-camera">${escape(lot)} · 모의 검사 셀</div>
      <div class="lh-cell-signal" data-tone="${tone}">${escape(label)}</div>
      <div class="lh-cell-data"><div><small>${escape(labelD3)}</small>
        <strong>${escape(sheet?.offset_um ?? '—')}${sheet ? ' <small>µm</small>' : ''}</strong></div>
        <div class="lh-cell-count"><small>저장된 실행 지시</small><strong>${dispatched} <small>건</small></strong></div>
      </div>
    </div>
    <figcaption class="lh-cell-caption"><span>#${escape(event.seq)} · ${escape(actionLabels[event.action] ?? event.action)}${limit == null ? '' : ` · 시험 상한 ${escape(limit)} µm`}</span><span>이송 여부는 별도 계측 대상</span></figcaption>
  </figure>`;
}
