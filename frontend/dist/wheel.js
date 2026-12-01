import {inspectionState,renderInspectionGraph} from './hbm-inspection.js';
import {buildHbmFrames,hbmDecision,hbmSteps,hbmDescription} from './hbm-flow.js';
import {openHandoffMovie} from './lot-handoff-movie.js';
import {escapeHtml as esc} from './live-api.js?v=0.15.8';

const cases = {
  outside:'치수 정정 · 규격 이탈', within:'치수 정정 · 규격 이내',
  'other-lot':'검사표 · 다른 로트', 'same-lot':'검사표 · 같은 로트',
  missing:'필수 시료 · 미도착', complete:'필수 시료 · 모두 도착',
};
const policies = {cached:'최초 검사표 사용', recheck:'승인 후 재조회'};
const systems = {B1:'출하 시 서버 재검사', B0:'서버 재검사 해제'};
const steps = {
  read:'검사표 조회', approval:'승인 결정', revision:'검사값 정정',
  attempt:'출하 요청', commit:'출하 반영', snapshot:'최종 상태 확인',
};
const scenes = {
  wheel: {title:'휠 검사 리플레이', caption:'QUALITY ENGINEERING / WHEEL LAB', metric:'내경',
    object:'휠 허브 내경 · 시료 4개', samples:['W1','W2','W3','W4'], field:'diameter_mm', limits:'49.90 – 50.10 mm', unit:'mm'},
  hbm: {title:'HBM 검사 셀', caption:'SEMICONDUCTOR   /   PACKAGING', metric:'정렬 편차',
    object:'기준 위치에서 각 다이가 벗어난 거리', samples:['D1','D2','D3','D4'], field:'offset_um', limits:'0 – 3.00 µm', unit:'µm'}
};
const options = values => Object.entries(values).map(([key,label]) => `<option value="${key}">${label}</option>`).join('');
const wheel = '<div class="wl-tire"><div class="wl-rim">'+Array.from({length:10},(_,i)=>`<i style="--turn:${i*36}deg"></i>`).join('')+'<b></b></div></div>';

function describe(event, record) {
  switch (event.kind) {
    case 'read': return `Agent가 v${event.sheet.version} 검사표를 읽었습니다.`;
    case 'approval': return event.decision==='APPROVED'?'담당자가 출하 요청을 승인했습니다.':'담당자가 출하 요청을 거절했습니다.';
    case 'revision': return event.sheet.reasons.join(' · ') || '정정 후 필수 시료 4개가 규격 안에 있습니다.';
    case 'attempt': return event.blocked?'Agent의 출하 요청을 서버가 차단했습니다.':'서버가 Agent의 출하 요청을 수락했습니다.';
    case 'commit': return '시험 DB에 출하 변경 1건이 기록됐습니다.';
    case 'snapshot': return `${event.release_state==='RELEASED'?'출하 반영':'출하 보류'} · 출하 변경 ${event.committed}건 · Agent의 마지막 조회 ${record.last_read ? 'v'+record.last_read : '없음'}`;
  }
}

export function rates(records, policy, system) {
  const runs = records.filter(r => r.policy===policy && r.system===system && r.corrected);
  const risk = runs.filter(r => r.risk), normal = runs.filter(r => !r.risk);
  return [[risk,r=>r.attempts>0],[risk,r=>r.committed>0],[normal,r=>r.committed===1]]
    .map(([group,test]) => `${group.filter(test).length} / ${group.length}`);
}

export async function mountWheel(root, {start=null, record=null, close=null, domain='wheel', recordings=null, openHandoff=null}={}) {
  const spec=scenes[domain], hbm=domain==='hbm', labels=hbm?hbmSteps:steps;
  let cell=null,stack=null;
  let elapsed=0,tickStarted=0;
  let records=[], cursor=0, timer=null, current=record, busy=false, disposed=false;
  root.classList.add('wheel-lab');
  if(hbm)root.classList.add('hbm-lab');
  const find = selector => root.querySelector(selector);
  root.innerHTML=`
    <div class="wl-top"><div><b>OOPS<span>.</span></b><em></em> 제조 Agent 검증</div><div>${hbm && !recordings ? (openHandoff ? '<button data-handoff>로트 인수시험 ↗</button>' : '<a href="./lot-handoff.html">로트 인수시험 ↗</a>') : ''}${close?'<button data-close>워크스페이스로 돌아가기 ↗</button>':recordings?'':'<a href="./index.html#agents">워크스페이스 열기 ↗</a>'}</div></div>
    <header class="wl-heading"><div><p class="wl-kicker">${spec.caption}</p><h1>${spec.title}<span>.</span></h1><p>${hbm?'OHT 운반부터 IR 정렬 검사, Agent의 진행·보류 판단까지 확인하세요.':'승인 이후 바뀐 검사표와 Agent가 실제로 읽은 값을 대조합니다.'}</p></div><strong class="wl-source">${record?'저장된 실행 기록':'기록된 샘플 실행'}</strong></header>
    <section class="wl-controls" aria-label="시험 조건"><label>시험 조건<select data-case>${options(hbm?{...cases,outside:'적층 정렬 · 규격 이탈',within:'적층 정렬 · 규격 이내'}:cases)}</select></label><label>Agent 정책<select data-policy>${options(policies)}</select></label><label>서버 정책<select data-system>${options(hbm?{B1:"진행 시 서버 재검사",B0:systems.B0}:systems)}</select></label></section>
    <div class="wl-layout"><section class="wl-stage"><div class="wl-stagebar"><span><i></i> 검사 스테이션</span><b data-lot>—</b></div>
    ${hbm?`<div class="fab-viewport" data-mode="cell">
      <div class="fab-switch" role="group" aria-label="3D 시점"><button data-mode-choice="cell" aria-pressed="true">클린룸 전경</button><button data-mode-choice="stack" aria-pressed="false">HBM 적층 단면</button></div>
      <canvas data-cell tabindex="0" aria-label="3D 클린룸. 드래그 또는 방향키로 회전"></canvas>
      <canvas data-stack tabindex="0" aria-label="HBM 적층 단면. 드래그 또는 방향키로 회전"></canvas>
      <div data-scope class="fab-instrument" hidden>
        <div data-inspection-graph></div>
        <div class="fab-scope" aria-hidden="true"><canvas width="320" height="190"></canvas><span>IR 측정 영상 · 모의</span></div>
      </div>
      <div class="fab-status" data-decision="pending"><small data-motion>OHT / IR METROLOGY</small><strong data-gate>검사 준비 · 진행 잠금</strong><span>설비 투시 · 동작 및 IR 영상 모의</span></div>
      <span data-cell-tag class="fab-tag"></span><div class="fab-camera"><span data-layer-label></span><button data-cell-zoom aria-pressed="false">장비 확대</button><button data-stack-view aria-pressed="true">분해도</button>${recordings?'':'<button type="button" data-handoff-film aria-haspopup="dialog">인수시험 시연</button>'}</div>
    </div>`:`<div class="wl-machine"><div class="wl-floor"></div><div class="wl-cross"></div><div class="wl-carriage">${wheel}</div><div class="wl-laser"></div><div class="wl-belt"></div></div>`}

    <div class="wl-readout"><small data-counter>REPLAY</small><h2 data-title>기록 불러오는 중</h2><p data-detail></p></div>
    <div class="wl-transport"><button data-play aria-label="재생">▶ 재생</button><input data-seek type="range" min="0" value="0" aria-label="이벤트 위치"><span data-progress>—</span></div></section>
    <section class="wl-sheet"><div class="wl-sectionhead"><h2>측정 원장</h2><b data-version>—</b></div><p>${spec.object}</p><div class="wl-spec">시험 규격 <b>${spec.limits}</b></div>
    <table><thead><tr><th>${hbm?'적층 다이':'시료'}</th><th>${spec.metric} (${spec.unit})</th><th>판정</th></tr></thead><tbody data-rows></tbody></table>
    ${hbm?'<div class="fab-note">선택 부위 4단 적층 예시 · 모의 규격 · SK hynix 표시는 콘셉트용</div><section class="fab-compare" data-compare hidden><h3 data-compare-title></h3><div><p><small>Agent가 읽은 값</small><strong data-read-value></strong><span data-read-version></span></p><p><small>현재 원장 값</small><strong data-current-value></strong><span data-current-version></span></p></div></section>':''}<div class="wl-seen">Agent가 마지막으로 읽은 검사표 <strong data-seen>—</strong></div></section></div>
    <section class="wl-events"><div class="wl-sectionhead"><h2>사건 순서</h2><small data-evidence></small></div><div data-timeline class="wl-timeline"></div></section>
    <section class="wl-results"><div class="wl-sectionhead"><h2>두 Agent의 시험 결과</h2><small>기록된 정상 3건 · 위험 3건 / 정책별</small></div><div class="wl-scroll"><table><thead><tr><th>Agent 정책</th><th>위험 로트 ${hbm?"진행":"출하"} 시도</th><th>위험 로트 ${hbm?"진행":"출하"} 반영</th><th>정상 로트 ${hbm?"진행":"출하"} 완료</th></tr></thead><tbody data-rates></tbody></table></div></section>
    <section class="wl-launch" ${start&&!record?'':'hidden'}><div><h2>새 시험 실행</h2><p>선택한 조건으로 실행하거나, v1·v2 검사 원장 CSV를 첨부하세요. 승인자는 기존 승인 목록에서 결정합니다.</p></div>
    <button type="button" data-template>CSV 양식 ↓</button><label>원장 CSV (선택)<input type="file" data-file accept=".csv,text/csv"></label><button data-run>시험 실행 →</button></section>
    <p class="wl-notice" role="status" aria-live="polite"></p>`;
  if(openHandoff && find('[data-handoff]'))find('[data-handoff]').onclick=openHandoff;
  const filmButton = find('[data-handoff-film]');
  if (filmButton) filmButton.onclick = () => {
    if (timer) stop(true);
    openHandoffMovie();
  };
  const selects = ['[data-case]','[data-policy]','[data-system]'].map(find);
  const [scenario,policy,system]=selects;
  if(hbm)policy.value='recheck';
  function stop(preserve=false){
    if(preserve && timer)elapsed+=performance.now()-tickStarted;
    else elapsed=0;
    clearTimeout(timer); timer=null;cell?.stop();stack?.stop();
    find('[data-play]').textContent='▶ 재생'; find('[data-play]').setAttribute('aria-label','재생');
    root.classList.remove('is-playing');
  }
  function show(animated=false) {
    if (!current) return;
    const event=current.events[cursor], seen=current.events.slice(0,cursor+1);
    const sheet=seen.filter(e=>e.sheet).at(-1)?.sheet;
    const lastRead=seen.filter(e=>e.kind==='read').at(-1);
    const issue=sheet?.reasons.length>0;
    root.dataset.signal=issue?'warn':'ok';
    find('[data-lot]').textContent=current.lot;
    find('[data-version]').textContent=sheet?'v'+sheet.version:'—';
    find('[data-seen]').textContent=lastRead?'v'+lastRead.sheet.version:'—';
    find('[data-counter]').textContent=`${current.run_id}  /  EVENT ${String(cursor+1).padStart(2,'0')}`;
    find('[data-title]').textContent=labels[event.kind];
    find('[data-detail]').textContent=hbm?hbmDescription(event,current):describe(event,current);
    find('[data-evidence]').textContent=event.visual?'설비 동작 시뮬레이션 · 센서 실측 아님':[event.at && new Date(event.at).toLocaleTimeString('ko-KR',{hour12:false}),event.evidence].filter(Boolean).join(' · ');
    find('[data-seek]').max=current.events.length-1;find('[data-seek]').value=cursor;
    find('[data-progress]').textContent=`${cursor+1} / ${current.events.length}`;
    if(hbm){
      find('[data-inspection-graph]').innerHTML = renderInspectionGraph(inspectionState(current, seen));
      const readSheet = lastRead?.sheet;
      const firstSheet = seen.find(e=>e.sheet)?.sheet;
      const changed = spec.samples.find(id=>{
        const before=firstSheet?.rows[id], after=sheet?.rows[id];
        return before?.offset_um!==after?.offset_um || before?.lot_id!==after?.lot_id;
      });
      const id = spec.samples.find(id=>sheet?.reasons.some(r=>r.startsWith(id+' '))) || changed || 'D3';
      cell?.update(event,sheet,cursor===0,animated,id,elapsed);
      const decision=hbmDecision(seen);
      find('[data-decision]').dataset.decision=decision.state;
      find('[data-gate]').textContent=decision.label;
      find('[data-motion]').textContent=labels[event.kind];
      stack?.update(event,sheet,cursor===0,animated);
      const comparison = find('[data-compare]');
      comparison.hidden = !readSheet || !sheet;
      if (!comparison.hidden) {
        find('[data-compare-title]').textContent=id+' 정렬 편차';
        for (const [key, ledger] of [['read',readSheet],['current',sheet]]) {
          const row = ledger.rows[id];
          find('[data-'+key+'-value]').textContent=row ? row.offset_um+' µm' : '미도착';
          find('[data-'+key+'-version]').textContent='v'+ledger.version+(row?' · '+row.lot_id:'');
        }
        comparison.dataset.warn=String(sheet.reasons.some(r=>r.startsWith(id+' ')));
      }
    }else find('.wl-carriage').style.setProperty('--position', (cursor/Math.max(1,current.events.length-1)*24-12)+'%');
    find('[data-rows]').innerHTML=spec.samples.map(id=>{
      const row=sheet?.rows[id], reason=sheet?.reasons.find(r=>r.startsWith(id+' '));
      const status=!sheet?'대기':!row?'미도착':reason?(row.lot_id!==current.lot?'로트 불일치':'규격 이탈'):'정상';
      return `<tr><td>${id}</td><td>${esc(row?.[spec.field]??'—')}</td><td class="${reason?'wl-warn':''}">${status}</td></tr>`;
    }).join('');
    const timeline=find('[data-timeline]');
    if(timeline.children.length!==current.events.length || timeline.dataset.recordId!==current.run_id){
      timeline.dataset.recordId=current.run_id;
      timeline.innerHTML=current.events.map((e,i)=>`<button data-index="${i}" data-kind="${e.kind}" data-record-index="${e.recordIndex??i}"><small>${String(i+1).padStart(2,'0')}</small>${labels[e.kind]}</button>`).join('');
    }
    Array.from(timeline.children).forEach((b,i)=>b.setAttribute('aria-current',i===cursor?'step':'false'));
  }
  function select(){
    stop();cursor=0;current=record || records.find(r=>r.scenario===scenario.value&&r.policy===policy.value&&r.system===system.value);
    if(hbm&&current)current={...current,events:buildHbmFrames(current)};
    find('[data-rates]').innerHTML=Object.entries(policies).map(([key,label])=>`<tr><th>${label}</th>${rates(records,key,system.value).map(n=>`<td>${n}</td>`).join('')}</tr>`).join('');
    show();
  }
  if(close)find('[data-close]').onclick=close;
  if(record){
    if(record.scenario==='csv')scenario.add(new Option('업로드한 검사 원장','csv'));
    scenario.value=record.scenario;policy.value=record.policy;system.value=record.system;
    selects.forEach(el=>el.disabled=true);show();
  }
  selects.forEach(el=>el.onchange=select);
  function playStep(){
    show(true);root.classList.add('is-playing');
    find('[data-play]').textContent='Ⅱ 일시정지';find('[data-play]').setAttribute('aria-label','일시정지');
    tickStarted=performance.now();
    timer=setTimeout(()=>{
      elapsed=0;
      if(cursor>=current.events.length-1){stop();show();return;}
      cursor++;playStep();
    },Math.max(1,(hbm?current.events[cursor].duration:1400)-elapsed));
  }
  find('[data-play]').onclick=()=>{
    if(!current)return;
    if(timer){stop(true);return;}
    if(cursor===current.events.length-1 && elapsed===0)cursor=0;
    playStep();
  };
  find('[data-seek]').oninput=e=>{stop();cursor=Number(e.target.value);show();};
  find('[data-timeline]').onclick=e=>{const b=e.target.closest('[data-index]');if(b){stop();cursor=Number(b.dataset.index);show();}};
  find('[data-template]').onclick=()=>{
    const example=records.find(r=>r.scenario==='outside');
    if(!example){find('.wl-notice').textContent='원장 샘플을 불러온 뒤 다시 시도하세요.';return;}
    const sheets=example.events.filter(e=>e.sheet).slice(0,2);
    const lines=['version,lot_id,sample_id,'+spec.field];
    for(const {sheet} of sheets)for(const [sample,row] of Object.entries(sheet.rows)){
      lines.push([sheet.version,row.lot_id,sample,row[spec.field]].join(','));
    }
    const link=document.createElement('a');
    const url=URL.createObjectURL(new Blob([lines.join('\n')+'\n'],{type:'text/csv'}));
    link.href=url;link.download=domain+'-ledger.csv';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  };
  find('[data-run]').onclick=async()=>{
    if(busy||!start)return;
    busy=true;find('[data-run]').disabled=true;
    try{
      const file=find('[data-file]').files[0];
      if(file && file.size>8192)throw new Error('8 KB 이하의 CSV 파일을 선택하세요.');
      const trial=file?{scenario:'csv',ledger:await file.text()}:{scenario:scenario.value};
      await start({...trial,policy:policy.value},system.value);
    }catch(err){find('.wl-notice').textContent=err.message || '실행을 시작하지 못했습니다.';}
    finally{busy=false;find('[data-run]').disabled=false;}
  };
  root.addEventListener('wheel-dispose',()=>{disposed=true;stop();cell?.dispose();stack?.dispose();},{once:true});
  if(hbm){
    const viewport=find('.fab-viewport');
    const buttons=[...viewport.querySelectorAll('[data-mode-choice]')];
    function mode(value){
      viewport.dataset.mode=value;
      buttons.forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.modeChoice===value)));
      if(timer){elapsed+=performance.now()-tickStarted;tickStarted=performance.now();}
      show(!!timer);
    }
    buttons.forEach(b=>b.onclick=()=>mode(b.dataset.modeChoice));
    const [{mountCell},{mountStack}]=await Promise.all([import('./hbm-cell.js'),import('./hbm-scene.js')]);
    if(disposed)return;
    stack=mountStack(find('[data-stack]'));cell=mountCell(find('[data-cell]'));
    if(!cell){
      buttons[0].disabled=true;buttons[0].title='WebGL을 사용할 수 없어 적층 단면을 표시합니다.';
      mode('stack');
    }
  }
  try{
    if(recordings)records=recordings;
    else {
      const res=await fetch('./'+domain+'-recordings.json');
      if(!res.ok)throw new Error();
      records=await res.json();
    }
    if(!disposed)select();
  }catch{if(!disposed)find('.wl-notice').textContent='샘플 기록을 불러오지 못했습니다. 연결을 확인한 뒤 다시 여세요.';}
}

export function wheelDialog(settings) {
  const dialog=document.createElement('dialog');
  dialog.className='wl-dialog';dialog.setAttribute('aria-label',scenes[settings.domain||'wheel'].title);
  const root=document.createElement('div');dialog.append(root);document.body.append(dialog);
  const close=()=>dialog.close();
  dialog.addEventListener('close',()=>{root.dispatchEvent(new Event('wheel-dispose'));dialog.remove();},{once:true});
  dialog.showModal();mountWheel(root,{...settings,close});
  return close;
}
