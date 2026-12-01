import {hbmDecision} from './hbm-flow.js';
import {escapeHtml as esc} from './live-api.js?v=0.15.8';

// A later revision must not become visible when the user rewinds the replay.
export function inspectionState(record, seen) {
  const sheet = seen.findLast(event => event.sheet)?.sheet;
  const rows = ['D1', 'D2', 'D3', 'D4'].map(id => {
    const row = sheet?.rows[id];
    let status = '대기';
    if (sheet) {
      if (!row) status = '미도착';
      else if (row.lot_id !== record.lot) status = '로트 불일치';
      else if (sheet.reasons.some(reason => reason.startsWith(id + ' '))) status = '규격 이탈';
      else status = '정상';
    }
    const state = !sheet ? 'wait' : status === '정상' ? 'ok' : 'warn';
    return {id, value: row ? String(row.offset_um) : '—', state, status};
  });
  return {
    rows,
    decision: hbmDecision(seen),
    currentVersion: sheet ? 'v' + sheet.version : '—',
    upperLimit: Number(sheet?.limits_um?.[1] ?? 3),
  };
}

const chartTones = {
  neutral: { ink: '#cfdfeb', badge: '#324858' },
  ok: { ink: '#96f5de', badge: '#194e43' },
  warn: { ink: '#ffcf95', badge: '#60412a' },
};

function graphStatus(model) {
  switch (model.decision.state) {
    case 'hold': return ['진행 보류', 'warn'];
    case 'unsafe': return ['위험 진행', 'warn'];
    case 'proceed': return ['진행 허가', 'ok'];
  }
  if (model.currentVersion === '—') return ['측정 중', 'neutral'];
  if (model.rows.some(row => row.status === '규격 이탈')) return ['규격 이탈', 'warn'];
  if (model.rows.some(row => row.state === 'warn')) return ['확인 필요', 'warn'];
  return ['규격 적합', 'ok'];
}

function numericReading(row) {
  const reading = Number(row.value);
  return row.value.trim() && Number.isFinite(reading) ? reading : null;
}

// SVG attributes are self-contained so the video can use the same chart on a transparent frame.
export function renderInspectionGraph(model) {
  const [status, state] = graphStatus(model);
  const tone = chartTones[state] ?? chartTones.neutral;
  const upper = Number.isFinite(model.upperLimit) ? model.upperLimit : 3;
  const readings = model.rows.map(numericReading);
  const lowerBound = Math.min(0, ...readings.filter(Number.isFinite));
  const upperBound = Math.max(5, upper * 1.5, ...readings.filter(Number.isFinite));
  const y = value => 137 - 82 * (value - lowerBound) / (upperBound - lowerBound);
  const columns = model.rows.map((row, index) => {
    const x = 70 + index * 73;
    const value = readings[index];
    const hasValue = value !== null;
    const color = chartTones[row.state]?.ink ?? chartTones.neutral.ink;
    const bar = hasValue
      ? `<rect x="${x - 10}" y="${Math.min(y(0), y(value))}" width="20" height="${Math.max(1, Math.abs(y(value) - y(0)))}" rx="2" fill="${color}" fill-opacity=".84"/>`
      : '';
    const reading = hasValue ? esc(row.value) : row.status === '미도착' ? '미도착' : '—';
    const valueY = hasValue ? Math.min(y(0), y(value)) - 5 : y(0) - 6;
    return `<g text-anchor="middle"><title>${esc(row.id)} · ${reading} · ${esc(row.status)}</title>
      ${bar}
      <text x="${x}" y="${valueY}" fill="${color}" font-size="15" font-weight="650" paint-order="stroke" stroke="#18303d" stroke-width="2">${reading}</text>
      <text x="${x}" y="157" fill="#dbeaf0" font-size="14" font-weight="600">${esc(row.id)}</text>
    </g>`;
  }).join('');
  const description = model.rows.map(row => `${row.id} ${row.value}, ${row.status}`).join('. ');
  return `<svg xmlns="http://www.w3.org/2000/svg" class="inspection-graph" width="340" height="166" viewBox="0 0 340 166" role="img" aria-label="${esc(status + ' · ' + description)}" font-family="'Noto Sans CJK KR','Noto Sans CJK JP',system-ui,sans-serif" style="display:block;max-width:100%;height:auto;font-variant-numeric:tabular-nums">
    <title>적층 정렬 편차</title>
    <rect x=".5" y=".5" width="339" height="165" rx="9" fill="#102433" fill-opacity=".79" stroke="#d0e4eb" stroke-opacity=".62"/>
    <text x="14" y="24" fill="#f4fbff" font-size="17" font-weight="700">적층 정렬 편차</text>
    <line x1="15" x2="34" y1="41" y2="41" stroke="#ffd394" stroke-width="1.4" stroke-dasharray="4 3"/>
    <text x="40" y="45" fill="#ffe1b6" font-size="12.5">모의 상한 ${upper.toFixed(2)} µm</text>
    <rect x="244" y="9" width="82" height="25" rx="12" fill="${tone.badge}" fill-opacity=".86"/>
    <text x="285" y="26" text-anchor="middle" fill="${tone.ink}" font-size="13.5" font-weight="650">${esc(status)}</text>
    <line x1="30" x2="325" y1="${y(0)}" y2="${y(0)}" stroke="#c0d7e3" stroke-opacity=".62"/>
    <line x1="30" x2="325" y1="${y(upper)}" y2="${y(upper)}" stroke="#ffd394" stroke-width="1.4" stroke-dasharray="4 4"/>
    <g font-size="12" text-anchor="end"><text x="24" y="${y(upper)+4}" fill="#ffdeaf">${upper}</text><text x="24" y="${y(0)+4}" fill="#c1d5df">0</text></g>
    ${columns}
  </svg>`;
}
