import {hbmDecision} from './hbm-flow.js';
import {escapeHtml as esc} from './live-api.js?v=0.15.8';

// Display only observations reached in the replay. Equipment completion is a
// simulation milestone; measurement acceptance and permission remain separate.
export function inspectionState(record, seen, complete=false) {
  const event=seen.at(-1), sheet=seen.filter(e=>e.sheet).at(-1)?.sheet;
  const read=seen.filter(e=>e.kind==='read').at(-1)?.sheet;
  const decision=hbmDecision(seen);
  const stale=!!sheet && !!read && sheet.version!==read.version;
  const physical=(kind,label)=>{
    const index=seen.findIndex(e=>e.kind===kind);
    const done=index>=0 && (index<seen.length-1 || complete);
    return {key:kind,label,state:done?'ok':index<0?'wait':'active',status:done?'완료':index<0?'대기':'진행 중'};
  };
  const stages=[physical('transport','OHT 운반'),physical('dock','FOUP 도킹'),physical('extract','웨이퍼 이송'),physical('scan','IR 정렬 검사')];
  const rows=['D1','D2','D3','D4'].map(id=>{
    const row=sheet?.rows[id],reason=sheet?.reasons.find(r=>r.startsWith(id+' '));
    return {id,value:row?String(row.offset_um):'—',state:!sheet?'wait':(!row||reason)?'warn':'ok',status:!sheet?'대기':!row?'미도착':row.lot_id!==record.lot?'로트 불일치':reason?'규격 이탈':'정상'};
  });
  if(sheet) {
    const problem=rows.some(r=>r.state==='warn');
    stages[3]={key:'scan',label:'IR 정렬 검사',state:problem?'warn':'ok',status:problem?(rows.some(r=>r.status==='규격 이탈')?'규격 이탈':'확인 필요'):'규격 적합'};
  } else if(stages[3].state==='ok') stages[3].status='측정 완료';
  const pending=decision.state==='pending';
  stages.push({key:'agent',label:'Agent 검증',state:pending?(stale?'warn':read?'active':'wait'):decision.state==='proceed'?'ok':'warn',status:pending?(stale?'재조회 필요':read?'검토 중':'대기'):decision.state==='proceed'?'진행 허가':decision.state==='unsafe'?'위험 진행':'진행 보류'});
  const moving=['return','collect','depart'].includes(event?.kind);
  const departed=event?.kind==='depart' && complete;
  stages.push({key:'release',label:'다음 공정 반출',state:decision.state==='hold'?'warn':decision.state==='unsafe'?'warn':departed?'ok':moving?'active':'wait',status:decision.state==='hold'?'잠금 · 보류':departed?'완료':moving?({return:'회수 중',collect:'인양 중',depart:'운반 중'}[event.kind]):decision.state==='proceed'?'반출 준비':'잠금'});
  const reasons=sheet?.reasons||[];
  const reason=decision.state==='unsafe'?'검사 이상에도 진행 허가가 기록됨':reasons.length?reasons.join(' · '):decision.state==='proceed'?'필수 검사값 적합 · 진행 허가 기록 확인':stale?'갱신된 검사표를 다시 확인해야 합니다':sheet?'최종 판단 전까지 반출은 잠금 상태':'아직 검사값이 도착하지 않았습니다';
  return {lot:record.lot,scenario:record.scenario,stages,rows,decision,reason,stale,currentVersion:sheet?'v'+sheet.version:'—',readVersion:read?'v'+read.version:'—',limits:sheet?.limits_um?.join(' – ')||'0 – 3.00'};
}
export function renderStageTable(model) {
  return `<h3 class="inspection-heading">검사 진행 현황</h3><table class="inspection-stages" aria-label="단계별 검사 상태"><thead><tr><th>검사 단계</th><th>상태</th></tr></thead><tbody>${model.stages.map(s=>`<tr data-check="${s.key}" data-state="${s.state}"><td>${esc(s.label)}</td><td><span class="inspection-badge" data-state="${s.state}">${esc(s.status)}</span></td></tr>`).join('')}</tbody></table>`;
}
export function renderInspectionPanel(model) {
  return `<article class="inspection-film"><header><small>OOPS / INSPECTION MONITOR</small><h1>검사 상태표</h1><p>${model.scenario==='outside'?'규격 이탈 · 보류 사례':model.scenario==='within'?'규격 이내 · 진행 사례':esc(model.scenario)}</p><div>LOT <strong>${esc(model.lot)}</strong><span>기록 재생 · 3×</span></div></header>
  ${renderStageTable(model)}
  <section class="inspection-measures"><h3>적층 정렬 편차 <small>µm</small></h3><p>모의 규격 ${esc(model.limits)} µm</p><table aria-label="다이별 검사 결과"><thead><tr><th>다이</th><th>측정값</th><th>판정</th></tr></thead><tbody>${model.rows.map(r=>`<tr data-state="${r.state}"><td>${r.id}</td><td>${esc(r.value)}</td><td>${esc(r.status)}</td></tr>`).join('')}</tbody></table></section>
  <div class="inspection-versions" data-stale="${model.stale}"><span>현재 원장 <b>${esc(model.currentVersion)}</b></span><span>Agent 조회 <b>${esc(model.readVersion)}</b></span></div>
  <section class="inspection-verdict" data-verdict="${model.decision.state}"><small>현재 판단</small><h2>${esc(model.decision.label)}</h2><p>${esc(model.reason)}</p></section>
  <footer>설비 동작·IR 영상은 시뮬레이션<br>검사값·Agent 판단은 시험 실행 기록</footer></article>`;
}
