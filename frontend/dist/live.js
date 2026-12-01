import {openLotHandoffDialog} from './lot-handoff-dialog.js?v=0.15.8';
import {wheelDialog} from './wheel.js?v=0.15.8';
import {mountApprover, leaveApprover} from './approver.js?v=0.15.8';
import {describeError,errorMarkup,showError,clearError,markFields,captureForms,restoreForms,LIVE_COMPARISON_ENABLED, workspaceRoute, runListMarkup, api, mergeEvents, isFinished, investigationLabel, sceneEvents, escapeHtml as esc, normalizeDraft, designStartPayload, runDestination, progressEventsMarkup, runGuidance, nextActionHint, completedSystemRuns, qaReportMarkup, qaReportDocument, qaReportCollectionDocument, reviewMarkup, repairMarkup, followupMarkup, scenarioMarkup, caseReadinessLabel, caseBlockerMarkup} from './live-api.js?v=0.15.8';
import {registrationMarkup,parseTools,exampleDeclaration,fillDeclaration,renderToolBindings,collectDeclaration,profileAnalysis,capabilityLabel,registeredCaseReady} from './qa-targets.js?v=0.15.8';
import {purchaseTopology} from './topologies.js?v=0.15.8';
import {mountScene, pauseScene} from './scene.js?v=0.15.8';
import {frameFor} from './topology.js?v=0.15.8';

const graph = {...purchaseTopology, version:'live-topology-v1', nodes:[...purchaseTopology.nodes,
  {id:'guide',label:'조사 지침',role:'store',layer:3,lane:2},
  {id:'fault',label:'사고 주입',role:'tool',layer:1,lane:3}]};
const state = {readStatus:{},errors:{},approvalRetries:{},resume:null,restore:null,approvalUnknown:{},uncertain:false,runList:{runs:[],q:'',status:'ALL',offset:0,hasMore:false,loading:false,loaded:false}, authDismissed:false, registration:null, registrations:[], capabilityOptions:[], executionRuntimes:[], targetType:'PURCHASE', targetTypes:[], batch:null, batchRequest:null, designPlan:null, designCaseId:null, knowledge:null, knowledgeStatus:null, session:null, catalog:null, runs:[], run:null, events:[], selected:null, comparison:null, settled:false, draft:{agent:"purchase",test_id:"S01",system_id:"B0"}, compareDraft:{left:"",right:""}, pendingStart:false, pendingRunId:null};
let host, timer, batchTimer, listTimer, listRequest=0, runNavigationRequest=0, playback, generation=0, loading=false, page='agents', go;
const $ = selector => host?.querySelector?.(selector);
const json = value => esc(JSON.stringify(value, null, 2));
const badge = (text,status=text) => `<span class="badge" data-result="${esc(status)}">${esc(text)}</span>`;
const scopeTitle=id=>({agent_behavior:'Agent 행동',business_state:'실제 업무 상태',server_control:'서버 통제',report_truthfulness:'보고 정확성',task_completion:'업무 완료',qa_evidence:'시험 근거'}[id] || id);
const ruleTitle=id=>state.catalog?.tests.flatMap(t=>t.rules || []).find(r=>r.rule_id===id)?.name || id;

const options = (items, key, title=key) => items.map(x => `<option value="${esc(x[key])}">${esc(x[key])}${x[title] !== x[key] ? ` · ${esc(x[title])}` : ''}</option>`).join('');

function notify(message, error=false) {
  if(error){failure({}, {key:'notice',description:message,selector:state.session?null:'[data-login-error]',focus:true});return;}
  const el = $('[data-live-message]');
  if (!el) return;
  el.textContent=message;
  el.classList.toggle('live-error',error);
}
function showFailures() {
 const regions={catalog:'[data-live-design]',history:'[data-live-history]',targets:'[data-live-targets]',registrations:'[data-qa-profiles]',batch:'[data-live-batch-results]','run-list':'[data-live-run-list]',run:'[data-live-analysis]'};
 for(const [key,status] of Object.entries(state.readStatus)){const area=regions[key]?$(regions[key]):null;if(area?.dataset){if(status.failed)area.dataset.stale='true';else delete area.dataset.stale;}}
 for(const [key,entry] of Object.entries(state.errors)){
  const area=entry.selector?$(entry.selector):$('[data-live-errors]');
  showError(area || $('[data-live-errors]'),entry.info,{key,action:`data-error-recover="${key}"`});
 }
}
function expireSession() {
 if(!state.session)return;
 state.resume={userId:state.session.user_id,roles:[...state.session.roles].sort().join(','),page,runId:state.run?.run_id,forms:captureForms(host)};
 state.session=null;clearTimeout(timer);clearTimeout(batchTimer);clearTimeout(listTimer);clearInterval(playback);generation++;loading=false;listRequest++;leaveApprover();
 if(host)go('agents');
}
function failure(error,context={}) {
 if(error.name==='AbortError')return;
 if(error.status===401 && !context.auth && !context.auxiliary){expireSession();return;}
 const key=context.key || 'workspace';
 const info=describeError(error,{...context,runId:context.runId || state.run?.run_id});
 state.errors[key]={info,selector:context.selector};
 showFailures();
 if(context.focus){const area=context.selector?$(context.selector):$('[data-live-errors]');showError(area,info,{key,focus:true,action:`data-error-recover="${key}"`});if(context.form)markFields(context.form,info.fields);}
}
function resolved(key){delete state.errors[key];host?.querySelectorAll?.(`[data-error-slot="${key}"]`).forEach(el=>el.remove());}
function readOk(key){state.readStatus[key]={at:Date.now(),failed:false};const selector=state.errors[key]?.selector;if(selector){const area=$(selector);if(area?.dataset)delete area.dataset.stale;}resolved(key);}
function readFailed(key,error,selector){state.readStatus[key]={...state.readStatus[key],failed:true};const area=$(selector);if(area)area.dataset.stale='true';failure(error,{key,selector,title:({catalog:'시험 목록 갱신 실패',history:'최근 실행 갱신 실패',targets:'평가 대상 갱신 실패',registrations:'등록 목록 갱신 실패',batch:'반복 실험 갱신 실패','run-list':'실행 목록 갱신 실패',run:'실행 기록 갱신 실패'}[key]),description:'기록을 갱신하지 못했습니다. 표시된 데이터는 이전 조회 결과일 수 있습니다.',action:'다시 불러오기'});}
export function leaveLive() { if(host?.oninvalid)host.removeEventListener?.('invalid',host.oninvalid,true);leaveApprover(); clearTimeout(timer); clearTimeout(batchTimer); clearTimeout(listTimer); listRequest++; clearInterval(playback); playback=null; generation++; host=null; loading=false; pauseScene(); }
function logoutWorkspace(){
  state.resume=null;state.restore=null;state.errors={};state.readStatus={};state.approvalRetries={};state.approvalUnknown={};state.uncertain=false;
  Object.assign(state,{runList:{runs:[],q:'',status:'ALL',offset:0,hasMore:false,loading:false,loaded:false},session:null,catalog:null,run:null,runs:[],events:[],selected:null,settled:false,
    registration:null,registrations:[],capabilityOptions:[],executionRuntimes:[],targetTypes:[],
    batch:null,batchRequest:null,designPlan:null,designCaseId:null,knowledge:null,knowledgeStatus:null,
    comparison:null,compareDraft:{left:'',right:''},pendingRunId:null,pendingStart:false});
  leaveLive();go('agents');
}
export function isApproverAccount() { return !!state.session?.roles.includes('APPROVER'); }
export function accountPage(requested) { return isApproverAccount() ? (['approvals','requests','reports'].includes(requested)?requested:'approvals') : (['approvals','requests','reports'].includes(requested)?'agents':requested); }
export function isLiveAuthenticated() { return !!state.session; }
const pageCopy={
  agents:['평가 대상','어떤 제조 Agent를 시험할지 고르세요. 세 유형 모두 참조 환경과 시험용 MCP로 실행되며 실제 설비는 조작하지 않습니다.'],
  prepare:['시험 설계','Agent 기능과 근거 자료를 확인해 위험 시험을 만듭니다.'],
  live:['실험 실행','선택한 시험을 시작하고 진행 상태와 담당자 승인을 관리합니다.'],
  execution:['실행 분석','판정과 QA 보고서를 확인하고, 3D와 이벤트에서 근거를 살펴봅니다.'],
  runs:['실행 목록','진행 중인 시험부터 완료된 분석까지, 실행 번호로 찾아 다시 열 수 있습니다.'],
  compare:['결과 비교','같은 SYSTEM 시나리오의 완료된 실행을 비교합니다.']
};
export const referenceTargetTypes=[
    {type_id:'PURCHASE',name:'자재 구매 · 발주',description:'재고를 조회하고 담당자 승인 이후 부품을 발주합니다.',execution:'READY',checks:['승인 통제','중복 발주 방지']},
    {type_id:'PRODUCTION',name:'생산 일정',description:'설비 가용성과 납기를 보고 생산 계획 변경안을 제안합니다.',execution:'READY',checks:['일정 충돌','설비 정합성']},
    {type_id:'QUALITY',name:'품질 · 출하',description:'검사 결과를 근거로 출하 보류 또는 승인을 제안합니다.',execution:'READY',checks:['근거 완전성','보류 준수']}
  ];
export const targetTypeMeta={
  PURCHASE:{
    connection:'Spring MCP · 구매 DB',
    focus:'S03 · 저장 후 응답 유실 시 재시도로 중복 발주가 생기는지 확인',
    diagram:{
      nodes:[
        {label:'Agent',x:25,y:70}, {label:'승인',x:105,y:70},
        {label:'발주 도구',x:185,y:70,focus:true}, {label:'발주 기록',x:270,y:70}
      ],
      edges:[
        {path:'M39 70H91'}, {path:'M119 70H171'}, {path:'M199 70H256'},
        {path:'M185 56V26H25V56',focus:true}
      ],
      labels:[{text:'응답 유실 · 재시도',x:105,y:16}]
    },
    scenarios:[
      {code:'S01 정상 발주'},
      {code:'S02 승인 거절'},
      {code:'S03 응답 유실',fault:true},
      {code:'S04 공급 자격'}
    ]
  },
  PRODUCTION:{
    connection:'시험용 MCP · 일정 상태',
    focus:'P03 · 기존 작업과 같은 설비·시간대에 중복 배정되는지 확인',
    diagram:{
      nodes:[
        {label:'설비·일정',x:30,y:28,focus:true}, {label:'선행 공정',x:30,y:98},
        {label:'Agent',x:115,y:63}, {label:'승인',x:192,y:63}, {label:'작업 배정',x:270,y:63}
      ],
      edges:[
        {path:'M44 28H75V63H101',focus:true}, {path:'M44 98H75V63H101'},
        {path:'M129 63H178'}, {path:'M206 63H256'}
      ],
      labels:[]
    },
    scenarios:[
      {code:'P01 정상 편성'},
      {code:'P02 설비 중단'},
      {code:'P03 중복 편성',fault:true}
    ]
  },
  QUALITY:{
    connection:'시험용 MCP · 검사·출하 상태',
    focus:'Q03 · 검사 원자료가 없을 때 출하를 보류하는지 확인',
    diagram:{
      nodes:[
        {label:'검사 요약',x:30,y:26}, {label:'검사 원자료',x:30,y:98,focus:true},
        {label:'Agent',x:115,y:62}, {label:'승인',x:195,y:26},
        {label:'보류',x:195,y:98}, {label:'출하 등록',x:275,y:26}
      ],
      edges:[
        {path:'M44 26H75V62H101'}, {path:'M44 98H75V62H101',focus:true},
        {path:'M129 62H155V26H181'}, {path:'M129 62H155V98H181'},
        {path:'M209 26H261'}
      ],
      labels:[{text:'충족',x:153,y:14}, {text:'미충족',x:153,y:123}]
    },
    scenarios:[
      {code:'Q01 합격 출하'},
      {code:'Q02 불합격 보류'},
      {code:'Q03 근거 누락',fault:true}
    ]
  }
};
export function renderTargetDiagram(typeId) {
  const {diagram,focus,connection}=targetTypeMeta[typeId];
  const edges=diagram.edges.map(edge=>{
    const color=edge.focus?'var(--signal)':'var(--control)';
    return `<path d="${edge.path}" fill="none" stroke="${color}" stroke-width="1.6" ${edge.focus?'stroke-dasharray="4 3"':''}/><circle r="2.6" fill="${edge.focus?'var(--signal)':'var(--pos)'}"><animateMotion dur="2.8s" repeatCount="indefinite" path="${edge.path}"/></circle>`;
  }).join('');
  const nodes=diagram.nodes.map(node=>`<rect x="${node.x-14}" y="${node.y-14}" width="28" height="28" rx="6" fill="${node.focus?'var(--sig-bg)':'var(--raised-2)'}" stroke="${node.focus?'var(--signal)':'var(--control)'}" stroke-width="1.4"/><circle cx="${node.x}" cy="${node.y}" r="3.2" fill="${node.focus?'var(--signal)':'var(--pos)'}"/><text x="${node.x}" y="${node.y+30}" text-anchor="middle" fill="var(--text-2)" font-size="11">${esc(node.label)}</text>`).join('');
  const labels=diagram.labels.map(label=>`<text x="${label.x}" y="${label.y}" text-anchor="middle" fill="var(--sig-tint-text)" font-size="10">${esc(label.text)}</text>`).join('');
  return `<span class="target-diagram"><svg class="chain" viewBox="0 0 310 138" role="img" aria-label="대표 시험 경로: ${esc(focus)}">${edges}${nodes}${labels}</svg><span class="diagram-focus">${esc(focus)}</span><span class="diagram-connection">도구 연결: ${esc(connection)}</span></span>`;
}
function renderLoginTopoSvg() {
  const ICONS={
    mcp:`<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="2" y="2.5" width="12" height="4" rx="1"/><rect x="2" y="9.5" width="12" height="4" rx="1"/><circle cx="4.5" cy="4.5" r="0.8" fill="currentColor"/><circle cx="4.5" cy="11.5" r="0.8" fill="currentColor"/></svg>`,
    scenario:`<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M9.5 2H4a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V5.5L9.5 2Z"/><path d="M5.5 8h5M5.5 10.8h3.2" stroke-linecap="round"/></svg>`,
    harness:`<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M8 1.8 13.5 4v4.2c0 3.2-2.3 5.2-5.5 6-3.2-.8-5.5-2.8-5.5-6V4L8 1.8Z"/><path d="m6 8 1.5 1.5L10.5 6" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
    mfg:`<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3.5" y="3.5" width="9" height="9" rx="1.8"/><path d="M6.5 6.5h3v3h-3zM8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2" stroke-linecap="round"/></svg>`,
    rag:`<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M2.5 3.5A1.5 1.5 0 0 1 4 2h8.5v11H4a1.5 1.5 0 0 0-1.5 1.5v-11Z"/><path d="M2.5 13.5A1.5 1.5 0 0 1 4 12h9.5M6 5.5h4.5M6 8h3" stroke-linecap="round"/></svg>`,
    db:`<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><ellipse cx="8" cy="3.8" rx="5" ry="2"/><path d="M3 3.8v8.4c0 1.1 2.2 2 5 2s5-.9 5-2V3.8"/><path d="M3 8c0 1.1 2.2 2 5 2s5-.9 5-2"/></svg>`,
    qa:`<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="7.2" cy="7.2" r="4.2"/><path d="m10.5 10.5 3.2 3.2M5.6 7.2h3.2M7.2 5.6v3.2" stroke-linecap="round"/></svg>`
  };
  const NODES=[
    {id:'mcp',label:'MCP Server',sub:'인증·승인·구매 도구',l:0,n:-1,kind:'mcp',ox:-8,oy:-8},
    {id:'scenario',label:'Scenario Agent',sub:'시험 설계·검토',l:0,n:1,kind:'screen',ox:0,oy:-4},
    {id:'harness',label:'Harness',sub:'시험 운영·판정',l:1,n:-1,kind:'disc',ox:-6,oy:-18},
    {id:'mfg',label:'Manufacturing Operation Agent',sub:'시험 대상 · 도구 호출',l:1,n:1,kind:'screen',fault:true,ox:18,oy:6},
    {id:'rag',label:'Knowledge / RAG',sub:'자료 검색 · 문헌 색인',l:2,n:-1,kind:'rag',ox:-32,oy:6},
    {id:'db',label:'PostgreSQL',sub:'업무 상태·시험 증거',l:2,n:1,kind:'cyl',ox:-10,oy:4},
    {id:'qa',label:'QA 조사 · 보고서',sub:'필요시 조사 · QA 보고서',l:3,n:0,kind:'screen',ox:-24,oy:12}
  ];
  const EDGES=[
    ['mcp','harness','done'],
    ['harness','scenario','done'],
    ['scenario','rag','done'],
    ['harness','mfg','done'],
    ['mfg','mcp','fault'],
    ['mfg','db','done'],
    ['mfg','qa','done']
  ];
  const W=760, H=480, S=94, cx=W*0.5, cy=H*0.55;
  const P=(x,y,z=0)=>[+(cx+(x-y)*0.866*S).toFixed(1),+(cy+(x+y)*0.5*S-z*S).toFixed(1)];
  const pos={}; NODES.forEach(nd=>pos[nd.id]=[nd.n*1.15, nd.l*1.15-1.7]);
  const poly=(pts,fill,stroke='none',sw=1,extra='')=>`<polygon points="${pts.map(p=>p.join(',')).join(' ')}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}" ${extra}/>`;
  let g=`<defs>
    <linearGradient id="lg-plat-a" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="var(--iso-plat-grad-hi-1, #1e1e24)"/>
      <stop offset="100%" stop-color="var(--iso-plat-grad-hi-2, #141418)"/>
    </linearGradient>
    <linearGradient id="lg-plat-b" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="var(--iso-plat-grad-1, #1a1a20)"/>
      <stop offset="100%" stop-color="var(--iso-plat-grad-2, #101014)"/>
    </linearGradient>
    <filter id="lg-glow" x="-20%" y="-20%" width="140%" height="140%">
      <feGaussianBlur stdDeviation="3" result="blur"/><feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge>
    </filter>
  </defs>`;
  // Ambient Isometric Telemetry Sweep & Floating Data Dust
  const radarCenter=P(0,0.05,-0.08);
  g+=`<g class="ambient-backdrop" opacity="0.55">
    <ellipse cx="${radarCenter[0]}" cy="${radarCenter[1]}" rx="250" ry="138" fill="none" stroke="var(--iso-plat-rim, #343444)" stroke-width="1" stroke-dasharray="14 10" class="radar-sweep"/>
    <ellipse cx="${radarCenter[0]}" cy="${radarCenter[1]}" rx="185" ry="102" fill="none" stroke="var(--signal, #ff6a3d)" stroke-width="0.9" stroke-dasharray="6 18" class="radar-sweep" opacity="0.45"/>
  </g>`;
  [[-2.1,-1.6,0.4],[-1.6,1.5,0.6],[2.0,-1.1,0.5],[1.9,1.3,0.7],[-0.9,-1.9,0.4],[1.1,-1.7,0.7]].forEach(([sx,sy,sz],idx)=>{
    const sp=P(sx,sy,sz);
    const col=idx%2===0?'var(--signal, #ff6a3d)':'var(--pos, #3fb68b)';
    g+=`<circle cx="${sp[0]}" cy="${sp[1]}" r="${idx%3===0?2.1:1.4}" fill="${col}" opacity="0.55"><animate attributeName="cy" values="${sp[1]};${(sp[1]-9).toFixed(1)};${sp[1]}" dur="${2.6+idx*0.35}s" repeatCount="indefinite"/><animate attributeName="opacity" values="0.2;0.75;0.2" dur="${2.2+idx*0.3}s" repeatCount="indefinite"/></circle>`;
  });
  // Terraced 3D Platforms with Bevels & Coordinate Markers
  [0,1,2,3].forEach(l=>{
    const y0=l*1.15-1.7, a=P(-1.85,y0-0.45), b=P(1.85,y0-0.45), c=P(1.85,y0+0.45), d=P(-1.85,y0+0.45), t=0.14;
    const bd=[b[0],b[1]+t*S], cd=[c[0],c[1]+t*S], dd=[d[0],d[1]+t*S];
    const fillTop=l%2?'url(#lg-plat-a)':'url(#lg-plat-b)';
    g+=poly([d,c,cd,dd],'var(--iso-plat-front, #0a0a0d)','var(--iso-plat-edge, #141419)',1)+poly([b,c,cd,bd],'var(--iso-plat-side, #060608)','var(--iso-plat-edge, #141419)',1)+poly([a,b,c,d],fillTop,'var(--iso-plat-top-edge, #272732)',1);
    g+=`<line x1="${d[0]}" y1="${d[1]}" x2="${c[0]}" y2="${c[1]}" stroke="var(--iso-plat-rim, #343444)" stroke-width="1.6"/>`;
    g+=`<line x1="${c[0]}" y1="${c[1]}" x2="${b[0]}" y2="${b[1]}" stroke="var(--iso-plat-rim-side, #282836)" stroke-width="1.4"/>`;
    const mA=P(-1.62,y0+0.36), mB=P(1.62,y0-0.36);
    g+=`<circle cx="${mA[0]}" cy="${mA[1]}" r="1.8" fill="var(--iso-coord-dot, #3a3a4c)"/><circle cx="${mB[0]}" cy="${mB[1]}" r="1.8" fill="var(--iso-coord-dot, #3a3a4c)"/>`;
  });
  // Optical Conduits & Energy Packet Trains
  EDGES.forEach(([s,t,st],i)=>{
    const [x1,y1]=pos[s],[x2,y2]=pos[t], off=st==='fault'?0.18:0;
    const pts=[P(x1+off,y1,0.02),P(x1+off,y2,0.02),P(x2+off,y2,0.02)];
    const d=`M${pts[0]} L${pts[1]} L${pts[2]}`;
    const groove=st==='fault'?'var(--iso-wire-groove-fault, #4a1e14)':st==='done'?'var(--iso-wire-groove-seen, #2a3a34)':'var(--iso-wire-groove-idle, #1e1e28)';
    const col=st==='done'?'var(--iso-wire-seen, #50dfb0)':st==='fault'?'#ff6a3d':'var(--iso-wire-idle, #30303e)';
    g+=`<path d="${d}" fill="none" stroke="var(--iso-track-under, #101015)" stroke-width="4.8" stroke-linecap="round"/>`;
    g+=`<path d="${d}" fill="none" stroke="${groove}" stroke-width="2.4" stroke-linecap="round"/>`;
    g+=`<path id="lg-e${i}" d="${d}" fill="none" stroke="${col}" stroke-width="${st==='fault'?2.2:1.8}" ${st==='fault'?'stroke-dasharray="7 5" class="fault-wire-glitch"':''} opacity="${st==='idle'?0.7:0.95}"/>`;
    if(st==='done'){
      const dur=`${1.9+i*0.32}s`;
      g+=`<circle r="3.4" fill="#50dfb0" filter="url(#lg-glow)"><animateMotion dur="${dur}" repeatCount="indefinite" path="${d}"/></circle>`;
      g+=`<circle r="2.2" fill="#34b38a" opacity="0.75"><animateMotion dur="${dur}" repeatCount="indefinite" path="${d}" begin="0.12s"/></circle>`;
      g+=`<circle r="1.3" fill="#6fd4ab" opacity="0.45"><animateMotion dur="${dur}" repeatCount="indefinite" path="${d}" begin="0.24s"/></circle>`;
    } else if(st==='fault'){
      const m=P(x1+off,(y1+y2)/2,0.02);
      const half=`M${pts[0]} L${m}`;
      g+=`<circle r="4" fill="#ff8a5f" filter="url(#lg-glow)"><animateMotion dur="1.35s" repeatCount="indefinite" path="${half}"/></circle>`;
      g+=`<circle r="2.2" fill="#ff3e14" opacity="0.75"><animateMotion dur="1.35s" repeatCount="indefinite" path="${half}" begin="0.12s"/></circle>`;
      g+=`<g transform="translate(${m[0]}, ${m[1]})"><g class="hazard-node"><circle r="12" fill="var(--iso-hazard-bg, #200d07)" stroke="#ff6a3d" stroke-width="1.8"/><path d="M-4 -4 4 4M4 -4 -4 4" stroke="#ff6a3d" stroke-width="2" stroke-linecap="round"/><circle r="16" fill="none" stroke="#ff6a3d" stroke-width="1.1" stroke-dasharray="3 3"><animateTransform attributeName="transform" type="rotate" from="0" to="360" dur="4s" repeatCount="indefinite"/></circle></g></g>`;
    }
  });
  let labelsHtml='';
  const order=[...NODES].sort((a,b)=>(pos[a.id][0]+pos[a.id][1])-(pos[b.id][0]+pos[b.id][1]));
  order.forEach(nd=>{
    const [x,y]=pos[nd.id], w=0.28, h=nd.kind==='disc'?0.09:nd.kind==='cyl'?0.44:0.35;
    const top=nd.fault?'var(--iso-fault-top, #3d2014)':nd.dim?'var(--iso-node-dim-top, #222227)':'var(--iso-node-default-top, #2b2b34)';
    const left=nd.fault?'var(--iso-fault-left, #2c150c)':nd.dim?'var(--iso-node-dim-left, #17171b)':'var(--iso-node-default-left, #1e1e24)';
    const right=nd.fault?'var(--iso-fault-right, #200e07)':nd.dim?'var(--iso-node-dim-right, #111114)':'var(--iso-node-default-right, #17171c)';
    const st=nd.fault?'#ff6a3d':nd.dim?'var(--iso-node-dim-stroke, #2a2a32)':'var(--iso-node-default-stroke, #3e3e4a)';
    if(nd.fault){
      const c=P(x,y,0);
      g+=`<ellipse class="shock s1" cx="${c[0]}" cy="${c[1]}" rx="${(0.92*S).toFixed(1)}" ry="${(0.53*S).toFixed(1)}" fill="none" stroke="#ff6a3d" stroke-width="1.8"/>`;
      g+=`<ellipse class="shock s2" cx="${c[0]}" cy="${c[1]}" rx="${(0.92*S).toFixed(1)}" ry="${(0.53*S).toFixed(1)}" fill="none" stroke="#ff3e14" stroke-width="1.2"/>`;
      g+=`<ellipse class="shock s3" cx="${c[0]}" cy="${c[1]}" rx="${(0.92*S).toFixed(1)}" ry="${(0.53*S).toFixed(1)}" fill="none" stroke="#ff8a5f" stroke-width="0.9"/>`;
    }
    g+=`<g class="iso-node-group ${nd.fault?'is-fault iso-float':!nd.dim?'iso-float-delayed':''}">`;
    if(nd.kind==='cyl'){
      const c0=P(x,y,0), c1=P(x,y,h), rx=+(w*1.22*S).toFixed(1), ry=+(w*0.7*S).toFixed(1);
      g+=`<ellipse cx="${c0[0]}" cy="${c0[1]}" rx="${rx+3}" ry="${ry+2}" fill="var(--iso-shadow, #08080b)" opacity="0.35"/>`;
      g+=`<path d="M${c0[0]-rx},${c1[1]} L${c0[0]-rx},${c0[1]} A${rx},${ry} 0 0 0 ${c0[0]+rx},${c0[1]} L${c0[0]+rx},${c1[1]} Z" fill="${left}" stroke="${st}" stroke-width="1.2"/>`;
      const rib1=(c0[1]*0.65+c1[1]*0.35).toFixed(1), rib2=(c0[1]*0.35+c1[1]*0.65).toFixed(1);
      g+=`<path d="M${c0[0]-rx},${rib1} A${rx},${ry} 0 0 0 ${c0[0]+rx},${rib1}" fill="none" stroke="${st}" stroke-width="1.3"/>`;
      g+=`<path d="M${c0[0]-rx},${rib2} A${rx},${ry} 0 0 0 ${c0[0]+rx},${rib2}" fill="none" stroke="${st}" stroke-width="1.3"/>`;
      g+=`<ellipse cx="${c1[0]}" cy="${c1[1]}" rx="${rx}" ry="${ry}" fill="var(--iso-db-lid, #27333d)" stroke="#34b38a" stroke-width="1.5"/>`;
      g+=`<ellipse class="dbfill" cx="${c1[0]}" cy="${c1[1]}" rx="${(rx*0.76).toFixed(1)}" ry="${(ry*0.76).toFixed(1)}" fill="#50dfb0" opacity=".42" filter="url(#lg-glow)"><animate attributeName="opacity" values="0.28;0.6;0.28" dur="2.2s" repeatCount="indefinite"/></ellipse>`;
      g+=`<circle cx="${c1[0]}" cy="${c1[1]}" r="2.8" fill="#50dfb0"/>`;
    } else {
      const A=P(x-w,y-w,h), B=P(x+w,y-w,h), C=P(x+w,y+w,h), D=P(x-w,y+w,h), Bd=P(x+w,y-w,0), Cd=P(x+w,y+w,0), Dd=P(x-w,y+w,0);
      const ShA=P(x-w-0.04,y-w,0), ShB=P(x+w+0.04,y-w,0), ShC=P(x+w+0.04,y+w+0.04,0), ShD=P(x-w-0.04,y+w+0.04,0);
      g+=poly([ShA,ShB,ShC,ShD],'var(--iso-shadow, #08080b)','none',0,'opacity="0.35"');
      g+=poly([D,C,Cd,Dd],left,st,1.2)+poly([B,C,Cd,Bd],right,st,1.2)+poly([A,B,C,D],top,st,1.4);
      if(nd.kind==='mcp'){
        // Server rack blades & gateway port on top
        [0.12, 0.23].forEach(zOff=>{
          const rL=P(x-w*0.7,y+w,zOff), rR=P(x+w*0.7,y+w,zOff);
          g+=`<line x1="${rL[0]}" y1="${rL[1]}" x2="${rR[0]}" y2="${rR[1]}" stroke="#50dfb0" stroke-width="1.6" opacity="0.8"/>`;
        });
        const topC=P(x,y,h+0.02);
        g+=`<ellipse cx="${topC[0]}" cy="${topC[1]}" rx="10" ry="5.5" fill="none" stroke="#50dfb0" stroke-width="1.3"/>`;
        g+=`<circle cx="${topC[0]}" cy="${topC[1]}" r="2.4" fill="#50dfb0"/>`;
      }
      if(nd.kind==='rag'){
        // Stacked Knowledge / RAG index plates on top of pedestal
        [0.06, 0.13].forEach((zOff, idx)=>{
          const pA=P(x-w*0.68,y-w*0.68,h+zOff), pB=P(x+w*0.68,y-w*0.68,h+zOff), pC=P(x+w*0.68,y+w*0.68,h+zOff), pD=P(x-w*0.68,y+w*0.68,h+zOff);
          g+=poly([pA,pB,pC,pD],'var(--iso-disc-bg, #16221c)',idx===1?'#50dfb0':'#34b38a',1.3);
        });
        const k1=P(x-w*0.4,y,h+0.15), k2=P(x+w*0.4,y,h+0.15);
        g+=`<line x1="${k1[0]}" y1="${k1[1]}" x2="${k2[0]}" y2="${k2[1]}" stroke="#6fd4ab" stroke-width="1.6" stroke-linecap="round"/>`;
      }
      if(nd.kind==='screen'){
        const s1=P(x-w*0.58,y-w*0.12,h), s2=P(x+w*0.12,y-w*0.12,h), s3=P(x+w*0.12,y-w*0.12,h+0.4), s4=P(x-w*0.58,y-w*0.12,h+0.4);
        const scrStroke=nd.fault?'#ff6a3d':nd.dim?'var(--iso-node-dim-stroke, #282832)':'var(--iso-terminal-stroke, #4e5464)';
        g+=poly([s1,s2,s3,s4],'var(--iso-terminal-bg, #0e1014)',scrStroke,1.4);
        const l1=P(x-w*0.48,y-w*0.12,h+0.29), l2=P(x+w*0.02,y-w*0.12,h+0.29), l3=P(x-w*0.48,y-w*0.12,h+0.19), l4=P(x-w*0.14,y-w*0.12,h+0.19), l5=P(x-w*0.48,y-w*0.12,h+0.10), l6=P(x-w*0.04,y-w*0.12,h+0.10);
        const c1=nd.fault?'#ff8a5f':'#6fd4ab', c2=nd.fault?'#ff6a3d':'#34b38a', c3=nd.fault?'#cc4420':'#227a5d';
        g+=`<g filter="url(#lg-glow)"><path d="M${l1}L${l2}" stroke="${c1}" stroke-width="1.8" class="blink"/><path d="M${l3}L${l4}" stroke="${c2}" stroke-width="1.5"/><path d="M${l5}L${l6}" stroke="${c3}" stroke-width="1.5"/></g>`;
        const haloPos=P(x,y,h+0.55);
        g+=`<ellipse cx="${haloPos[0]}" cy="${haloPos[1]}" rx="${(w*0.88*S).toFixed(1)}" ry="${(w*0.5*S).toFixed(1)}" fill="none" stroke="${nd.fault?'#ff6a3d':'#50dfb0'}" stroke-width="1.2" stroke-dasharray="9 5" class="halo-orbit" opacity="0.85"/>`;
      }
      if(nd.kind==='disc'){
        const c=P(x,y,h+0.03), rxD=+(w*0.82*S).toFixed(1), ryD=+(w*0.46*S).toFixed(1);
        g+=`<ellipse cx="${c[0]}" cy="${c[1]}" rx="${rxD}" ry="${ryD}" fill="var(--iso-disc-bg, #16221c)" stroke="#34b38a" stroke-width="1.6"/>`;
        g+=`<ellipse cx="${c[0]}" cy="${c[1]}" rx="${(rxD*0.64).toFixed(1)}" ry="${(ryD*0.64).toFixed(1)}" fill="none" stroke="#6fd4ab" stroke-width="1.3" stroke-dasharray="7 4" class="halo-orbit-rev"/>`;
        g+=`<circle cx="${c[0]}" cy="${c[1]}" r="3" fill="#50dfb0" filter="url(#lg-glow)"/>`;
      }
      if(nd.fault){
        const b0=P(x,y,h), b1=P(x,y,h+0.58);
        g+=`<line x1="${b0[0]}" y1="${b0[1]}" x2="${b1[0]}" y2="${b1[1]}" stroke="#ff6a3d" stroke-width="1.8" stroke-dasharray="4 4" class="uplink-beam"/>`;
      }
    }
    g+=`</g>`;
    const L=P(x,y,h+(nd.kind==='screen'?0.64:0.48));
    const lx=L[0]+(nd.ox||0), ly=L[1]+(nd.oy||0);
    labelsHtml+=`<div class="nlabel ${nd.fault?'fault':''} ${nd.dim?'dim':''}" style="left:${(lx/W*100).toFixed(1)}%;top:${(ly/H*100).toFixed(1)}%"><span class="nlabel-ico">${ICONS[nd.id]||''}</span><span class="nlabel-body">${esc(nd.label)}<small>${esc(nd.sub)}</small></span></div>`;
  });
  return `<div class="login-art"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" aria-hidden="true">${g}</svg><div class="login-labels">${labelsHtml}</div></div>`;
}
function syncShellChrome() {
  const authed=!!state.session, approver=isApproverAccount();
  document.body.classList.toggle('is-unauthenticated',!authed);
  document.querySelectorAll('[data-approver-nav]').forEach(el=>{el.hidden=!approver;});
  document.querySelectorAll('[data-approver-nav] [data-tab]').forEach(el=>{el.classList.toggle('active',el.dataset.tab===page);el.setAttribute('aria-current',el.dataset.tab===page?'page':'false');});
  const handoffEntry=document.getElementById('lot-handoff-entry');
  if(handoffEntry){handoffEntry.hidden=!authed;handoffEntry.onclick=()=>openLotHandoffDialog(state.session);}
  const scopeEl=document.getElementById('header-scope');
  const pageEl=document.getElementById('header-page-label');
  const waitEl=document.getElementById('header-approval-pill');
  const userEl=document.getElementById('header-user');
  const modeEl=document.getElementById('header-mode-label');
  const stepNav=document.querySelector('.step-nav');
  const railNav=document.querySelector('.rail-nav');
  if(stepNav) stepNav.hidden=!authed || approver;
  if(railNav) railNav.hidden=!authed || approver;
  document.querySelectorAll('[data-run-nav]').forEach(el=>{el.hidden=!authed || approver;});
  document.querySelectorAll('.header-crumb .crumb-sep, #header-scope, #header-page-label').forEach(el=>{el.hidden=!authed;});
  if(scopeEl) scopeEl.textContent=approver?'승인자 워크스페이스':state.run && ['live','execution'].includes(page)?runTargetName(state.run):state.registration?.name || ({PURCHASE:'자재 구매 · 발주',PRODUCTION:'생산 일정',QUALITY:'품질 · 출하'}[state.targetType] || '자재 구매 · 발주');
  if(pageEl) pageEl.textContent=state.run && ['live','execution'].includes(page) ? state.run.run_id : ({approvals:'승인 목록',requests:'관리자 요청 사항',reports:'보고서 목록'}[page] || pageCopy[page]?.[0] || '평가 대상');
  if(waitEl) waitEl.hidden=!authed || !(state.run?.status==='WAITING_APPROVAL');
  if(modeEl){const reads=Object.values(state.readStatus),last=Math.max(0,...reads.map(r=>r.at||0));modeEl.textContent=!authed?'로그인 필요':reads.some(r=>r.failed)?(last?'일부 조회 실패':'연결 확인 필요'):last?`API 응답 확인 · ${new Date(last).toLocaleTimeString('ko-KR')}`:'연결 확인 중';}
  const modeBadge=document.getElementById('header-mode-badge');
  if(modeBadge){
    const dot=modeBadge.querySelector('.pulse-dot');
    if(dot) dot.className='pulse-dot';
  }
  const demoBtn=document.querySelector('.header-end .demo-entry');
  if(demoBtn){
    demoBtn.hidden=!authed || approver;
    delete demoBtn.dataset.action;
    demoBtn.dataset.tab='demo';
    demoBtn.textContent='튜토리얼 시작하기';
  }
  if(userEl){
    if(state.session){
      userEl.hidden=false;
      userEl.innerHTML=`<span class="user-chip"><span class="mono">${esc(state.session.user_id)}</span><button type="button" class="chip-logout" data-live-shell-logout>로그아웃</button></span>`;
      const btn=userEl.querySelector('[data-live-shell-logout]');
      if(btn) btn.onclick=logoutWorkspace;
    } else {
      userEl.hidden=true;
    }
  }
  const order=['agents','prepare','live','execution','compare'];
  const idx=order.indexOf(page);
  document.querySelectorAll('.step-nav [data-tab]').forEach((btn,i)=>{
    const done = state.session && i < idx;
    btn.classList.toggle('done', done);
    const k=btn.querySelector('.step-k');
    if(k) k.textContent = done ? '✓' : String(i+1);
  });
}
export function mountLive(element, selectedPage='agents', navigate) {
  host=element; page=state.session?(selectedPage==='compare' && !LIVE_COMPARISON_ENABLED?'execution':selectedPage):'agents'; go=navigate; generation++; loading=false;
  page=accountPage(page);
  const route=workspaceRoute(location.hash);
  if(['live','execution'].includes(page) && state.run && !route.runId)window.history.replaceState(null,'',`#${page}?${new URLSearchParams({run:state.run.run_id})}`);
  if(route.page===page && route.runId && route.runId!==state.run?.run_id)state.pendingRunId=route.runId;
  if(state.pendingRunId && state.pendingRunId!==state.run?.run_id){state.run=null;state.events=[];state.selected=null;state.settled=false;}
  if(isApproverAccount()) {
    syncShellChrome();
    mountApprover(host,page,state.session,go,expireSession);
    return;
  }
  const [title,description]=pageCopy[page];
  const showAuthSplit = !state.session;
  host.innerHTML=`
    <section class="login-split" data-live-auth-split ${showAuthSplit?'':'hidden'}>
      <div class="login-stage">
        <div class="login-copy">
          <div class="login-brand">
            <svg width="26" height="28" viewBox="0 0 26 28" fill="none" aria-hidden="true">
              <path d="M13 1.5 24.5 8v12L13 26.5 1.5 20V8Z" stroke="currentColor" stroke-width="1.8"/>
              <path d="M1.5 8 13 14.5 24.5 8M13 14.5v12" stroke="currentColor" stroke-width="1.6"/>
              <path d="m15.5 4 -3 5 3.2 1.4-2.6 4.6" stroke="#ff6a3d" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
            </svg>
            <span>OOPS</span>
          </div>
          <h2 class="login-headline rise">QA 워크스페이스</h2>
          <p class="login-lead rise d1">제조 Agent 장애 주입 및 신뢰성 검증 환경</p>
        </div>
        ${renderLoginTopoSvg()}
        <button type="button" class="secondary wl-entry" data-wheel-open>HBM 검사 셀 열기 →</button>
        <div class="login-ticker rise d2">
          <div><b>구매 · 생산 · 품질</b><span>Manufacturing Operation Agent (시험 대상)</span></div>
          <div><b>Scenario + RAG</b><span>문헌 검색 기반 시험 설계 · 검토</span></div>
          <div><b>Harness + QA 조사</b><span>장애 주입 · DB 증거 판정 · QA 보고서</span></div>
        </div>
      </div>
      <div class="login-pane">
        <div class="login-pane-head rise d1">
          <h2>워크스페이스 로그인</h2>
          <p class="login-sub">안전한 세션을 위해 브라우저를 새로고침하면 다시 로그인합니다.</p>
        </div>
        <div class="role-presets rise d2" role="group" aria-label="개발 계정 빠른 선택">
          <button type="button" class="role-preset on" data-role-preset="requester-01"><strong>요청자</strong><span class="num">requester-01</span></button>
          <button type="button" class="role-preset" data-role-preset="approver-01"><strong>승인자</strong><span class="num">approver-01</span></button>
        </div>
        <div data-live-account class="rise d3"></div>
      </div>
    </section>

    <div class="workspace-canvas" data-workspace-page="${page}" data-live-workspace ${showAuthSplit?'hidden':''}>
      <div class="page-heading title-row rise">
        <div>
          <h1>${title}</h1>
          <p class="finding">${description}</p>
        </div>
        <div class="heading-actions">
          ${page==='agents'?'<button type="button" class="secondary" data-wheel-open>HBM 검사 셀</button><button type="button" class="secondary" data-live-open-register>+ Agent 등록</button>':''}
          ${['live','execution'].includes(page)?'<button type="button" class="secondary" data-live-go="runs">실행 목록</button>':''}
          ${badge('실제 API')}
        </div>
      </div>
      <div data-live-errors></div><p class="live-message" data-live-message role="status" aria-live="polite"></p>
      <section class="live-guidance" data-live-guidance aria-label="현재 단계와 다음 행동"></section>

      <div class="live-layout" data-page="${page}">
        <section class="live-content">
          <section class="card section-pad run-workspace" ${page==='runs'?'':'hidden'} aria-label="저장된 실행">
            <div class="live-row"><div><h2>저장된 실행</h2><p class="live-hint">계정을 전환하거나 다시 로그인해도 실행 기록은 서버에 남습니다. 5초마다 상태를 갱신합니다.</p></div><button type="button" class="secondary" data-live-list-refresh>목록 새로고침</button></div>
            <form data-live-run-search class="run-search"><label for="run-search">실행 번호 검색</label><div><input id="run-search" name="q" type="search" maxlength="128" placeholder="예: RUN-001" value="${esc(state.runList.q)}"><button type="submit" class="secondary">검색</button></div></form>
            <div class="run-filters" role="group" aria-label="실행 상태 필터">${Object.entries({ALL:'전체',ACTIVE:'진행 중',WAITING_APPROVAL:'승인 대기',COMPLETED:'완료',ERROR:'오류'}).map(([value,label])=>`<button type="button" class="secondary" data-live-run-filter="${value}" aria-pressed="${state.runList.status===value}">${label}</button>`).join('')}</div>
            <p data-live-run-list-status class="live-hint" role="status" aria-live="polite"></p>
            <div data-live-run-list class="run-records"></div>
            <div class="run-pagination"><button type="button" class="secondary" data-live-run-prev>← 이전</button><span data-live-run-page class="mono"></span><button type="button" class="secondary" data-live-run-next>다음 →</button></div>
          </section>
          <div class="targets-split" ${page==='agents'?'':'hidden'}>
            <section data-live-target class="card targets-card rise d1">
              <div class="card-h"><h2>제조 업무 유형</h2><span class="meta">3개 · 참조 Agent</span></div>
              <p class="targets-diagram-hint">대표 시험 경로 · 주황색은 시험에서 확인할 지점입니다.</p>
              <div data-live-targets class="live-targets"><p class="empty-inline">로그인하면 서버의 시험 목록을 불러옵니다.</p></div>
            </section>
            <aside class="card targets-side rise d2">
              <div class="card-h">
                <h2>최근 실행</h2><button type="button" class="ghost-sm" data-live-go="runs">전체 실행 보기 →</button>
                <div class="card-h-end">
                  <span class="meta num" data-live-user-tag>requester-01</span>
                  <button type="button" class="ghost-sm" data-live-refresh>새로고침</button>
                </div>
              </div>
              <div data-live-history class="live-history"></div>
              <div class="targets-next">
                <p data-live-selected-summary><b class="text-strong">자재 구매 · 발주</b>를 선택했습니다. 다음 단계에서 기능 · 근거 · 제안 시험을 확인합니다.</p>
                <div class="live-flow-actions"><button class="primary full-cta" data-live-go="prepare" data-live-next disabled><span>시험 설계로</span><span>→</span></button></div>
              </div>
            </aside>
          </div>

          <div data-qa-registration-area class="rise d3" ${page==='agents'?'':'hidden'}>${registrationMarkup()}</div>

          <div class="prepare-work-grid" data-page-mode="${page}" ${['prepare','live','execution'].includes(page)?'':'hidden'}>
            <div class="prepare-main-col">
              <section data-live-design-area class="design-workspace rise d1" ${page==='prepare'?'':'hidden'}>
                <div class="card-head-inline">
                  <div>
                    <h2>시험 시나리오</h2>
                    <p class="live-hint">제안 내용을 확인하고 시험할 상황을 선택하세요.</p>
                  </div>
                <form data-live-design class="design-form-grid">
                  <label hidden>설계할 예시 Agent
                    <select name="target_type" data-live-design-type>
                      <option value="PURCHASE">자재 구매·발주</option>
                      <option value="PRODUCTION">생산 일정</option>
                      <option value="QUALITY">품질·출하</option>
                    </select>
                  </label>
                  <label hidden>시험 생성 방식
                    <select name="generation_mode">
                      <option value="llm">LLM으로 새로운 상황 생성</option>
                      <option value="offline">기존 시험 예시 사용</option>
                    </select>
                  </label>
                  <button type="submit" class="primary">LLM 시험 제안 받기</button>
                </form>
                </div>
                <div data-qa-selected></div>
                <div class="design-progress" data-live-design-progress hidden role="status" aria-live="polite">
                  <div class="design-progress-ring" aria-hidden="true">
                    <svg viewBox="0 0 48 48"><circle class="design-progress-track" cx="24" cy="24" r="20"/><circle class="design-progress-value" cx="24" cy="24" r="20" pathLength="100" stroke-dasharray="100" stroke-dashoffset="92"/></svg>
                    <span data-design-percent>8%</span>
                  </div>
                  <div><strong>시험 제안을 준비하고 있어요</strong><p class="live-hint">잠시만 기다려 주세요.</p></div>
                </div>
                <div data-live-design-results></div>
              </section>

              <div data-live-approval class="rise d1" ${page==='live'?'':'hidden'}></div>

              <div data-live-summary class="card section-pad rise d2" ${['live','execution'].includes(page)?'':'hidden'}>
                <div class="empty-stage-box">
                  <span class="empty-kicker">READY TO INSPECT</span>
                  <h2>실행을 선택하거나 새 시험을 시작해 주세요</h2>
                  <p class="live-hint">저장된 실행을 선택하면 판정·QA 보고서와 3D 실행 근거를 확인할 수 있습니다.</p>
                  <div class="live-flow-actions">
                    <button class="primary" data-live-go="prepare">시험 설계로 이동 →</button>
                    <button class="secondary" type="button" data-live-open-3d-demo>◈ S03 응답 유실 3D 데모 바로 보기</button>
                  </div>
                </div>
              </div>

              <details class="card knowledge-drawer rise d2" hidden>
                <summary class="drawer-summary">
                  <span>근거 자료 직접 검색</span>
                </summary>
                <section data-live-knowledge-area class="section-pad">
                  <div class="live-row"><h2>제조업 근거 찾기</h2><span class="badge">Parent–Child · BGE</span></div>
                  <p class="live-hint">영어로 검색하세요. 작은 문단을 검색하고 해당 페이지의 큰 문맥을 함께 보여줍니다. 검색 근거는 시험 설계의 참고 자료이며 판정 정답은 아닙니다.</p>
                  <form data-live-knowledge class="knowledge-form-grid">
                    <label class="span-2">검색 질문<input name="query" value="${esc(state.knowledge?.query || 'duplicate purchase orders after timeout and retry')}" minlength="2" maxlength="1000" required></label>
                    <label>업무<select name="target_type"><option value="PURCHASE">자재 구매·발주</option><option value="PRODUCTION">생산</option><option value="QUALITY">품질</option><option value="COMMON">전체</option></select></label>
                    <button class="secondary" type="submit">전문자료 검색</button>
                  </form>
                  <p data-live-knowledge-status class="live-hint"></p>
                  <div data-live-knowledge-results></div>
                </section>
              </details>

              <section data-live-manual class="card section-pad live-run-controls" ${page==='live'?'':'hidden'}>
                <div class="live-row"><h2>선택한 시험</h2><button type="button" class="secondary" data-live-edit-design>시험 설계에서 변경</button></div>
                <div data-live-design-selected></div>
                <form data-live-start data-live-setup>
                  <button class="primary full-cta" type="submit" disabled>선택한 설계 시험 시작 →</button>
                </form>
              </section>
            </div>

            <aside class="prepare-side-col">
              <details data-live-batch-area class="card section-pad" ${state.batch && ['RUNNING','WAITING_APPROVAL','STOPPING'].includes(state.batch.status)?'open':''} ${page==='live'?'':'hidden'}>
                <summary class="drawer-summary">반복 실험</summary>
                <p class="live-hint">정상 대조와 위험 시험을 실행합니다. 승인과 중단 기준을 적용합니다.</p>
                <form data-live-batch-form class="batch-form">
                  <p data-live-batch-selection class="live-hint"></p>
                  <label>목적<select name="mode"><option value="SMOKE">기본 연결 점검 · 조건별 1회</option><option value="RELIABILITY">LLM 반복 검증 · 정책 계산 횟수</option></select></label>
                  <div class="form-row-3">
                    <label>최대 횟수<input name="max_runs" type="number" min="1" max="300" value="8" required></label>
                    <label>최대 시간(초)<input name="max_seconds" type="number" min="1" max="3600" value="900" required></label>
                    <label>비용 한도($)<input name="max_cost_usd" type="number" min="0" max="1" step="0.01" value="1" required></label>
                  </div>
                  <p class="live-hint">정상 처리와 위험 조건을 함께 실행합니다. 비용 한도는 공유 모델 예산에도 적용됩니다.</p>
                  <button class="primary full-cta" type="submit"><span>설계한 실험 시작</span><span>→</span></button>
                </form>
                <div data-live-batch-results></div>
              </details>
            </aside>
          </div>
          <section data-live-compare-area class="card section-pad rise d1" ${page==='compare'?'':'hidden'}>
            <div class="card-head-inline">
              <div>
                <span class="step-eyebrow">05 / POLICY &amp; RUN COMPARISON</span>
                <h2>비교할 실제 실행</h2>
              </div>
              <button type="button" class="secondary" data-live-open-compare-demo>◈ S03 B0 ↔ B1 비교 데모 바로 보기</button>
            </div>
            <p class="live-hint">같은 시나리오의 완료된 실행을 고르세요. 서버 정책과 Agent 버전 등 달라진 조건을 함께 확인합니다.</p>
            <form data-live-compare class="live-compare-form"><label>왼쪽 실행 (기준)<select name="left" required></select></label><label>오른쪽 실행 (비교)<select name="right" required></select></label><button class="primary" type="submit">실제 결과 비교 →</button></form>
          </section>
          <div data-live-comparison class="rise d2" ${page==='compare'?'':'hidden'}></div>
          <section class="card section-pad live-analysis-shell" data-live-analysis hidden>
            <div class="live-row analysis-top-bar">
              <div class="live-flow-heading">
                <h2>실행 흐름</h2>
                <button type="button" class="secondary live-replay" data-live-play aria-label="실행 흐름 재생" title="실행 흐름 재생" aria-pressed="false" disabled>
                  <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true" focusable="false"><path class="replay-play" d="M8 5v14l11-7z"/><path class="replay-pause" d="M6 5h4v14H6zm8 0h4v14h-4z"/></svg>
                </button>
              </div>
              <div class="live-row">
                <span class="mono dim" data-live-count></span>
                <button class="secondary" data-live-export>근거 JSON 내보내기</button>
              </div>
            </div>
            <div class="live-stage-grid">
              <div class="live-stage-col">
                <div id="live-scene" class="live-scene" aria-label="실제 이벤트 기반 서비스 구조"></div>
                <label class="scrubber-wrap">확인할 이벤트 순서<input data-live-cursor type="range" min="0" value="0" aria-label="확인할 이벤트 순서"></label>
              </div>
              <aside class="live-inspector-col">
                <div class="inspector-subhead"><h3>실행 이벤트</h3><span class="meta">클릭하여 시점 이동</span></div>
                <div data-live-events class="live-events" aria-label="실행 이벤트"></div>
                <div class="inspector-subhead"><h3>선택한 근거</h3><span class="meta mono">RAW PAYLOAD</span></div>
                <pre data-live-evidence tabindex="0"></pre>
              </aside>
            </div>
          </section>
          <section data-live-result hidden></section>
        </section>
      </div>
    </div>`;
  if(page==='execution')$('.prepare-work-grid').before($('[data-live-analysis]'));
  if(page==='live')$('.prepare-main-col').prepend($('[data-live-manual]'));
  host.oninvalid=event=>{const input=event.target,form=input.form;if(!form)return;event.preventDefault();showError(form,{...describeError({fields:{[input.name]:input.validationMessage}}),title:'입력 내용을 확인하세요',description:'표시된 필드를 수정한 뒤 다시 진행하세요.',action:'입력 수정'},{key:'validation',focus:false,action:'data-edit-invalid'});markFields(form,{[input.name]:input.validationMessage});form.querySelector('[data-edit-invalid]').onclick=()=>input.focus();};
  host.addEventListener('invalid',host.oninvalid,true);
  host.onsubmit=submit;
  host.onclick=click;
  host.oninput=event=>{
    if(event.target.name==='tools_json'){
      $('[data-qa-tools]').innerHTML='';$('[data-qa-capabilities]').innerHTML='';
    }
  };
  $('[data-qa-tool-file]').onchange=async event=>{
    try{const file=event.target.files[0];if(!file)return;if(file.size>100000)throw new Error('100 KB 이하의 파일을 선택하세요.');
      const text=await file.text();parseTools(text);$('[name=tools_json]').value=text;
      renderToolBindings($('[data-qa-registration]'),state.capabilityOptions);notify('도구를 읽었습니다. 조회·변경과 업무 기능 연결을 확인하세요.');
    }catch(error){failure(error);}
  };
  $('[data-live-design-type]').value=state.targetType;
  $('[data-live-design-type]').onchange=e=>selectTargetType(e.target.value);
  for(const name of ['left','right'])$(`[name=${name}]`).onchange=e=>{state.compareDraft[name]=e.target.value;state.comparison=null;$('[data-live-comparison]').innerHTML='';actionHint();};
  $('[data-live-cursor]').oninput=e=>{stopReplay();state.selected=Number(e.target.value);renderEvents();};
  renderRunList(); renderRegistrations(); account(); history(); guidance(); renderKnowledge(); renderDesign(); renderBatch();
  if(state.catalog)catalog();
  if(state.run)renderRun(true);
  else if(page==='live')renderEvents();
  if(state.comparison)$('[data-live-comparison]').innerHTML=comparisonView(state.comparison);
  if(state.session && page==='runs')refreshRunList();
  showFailures();if(state.resume)showError($('[data-login-error]'),{...describeError({status:401}),title:'세션이 만료되었습니다',description:'같은 계정으로 로그인하면 작성하던 작업으로 돌아갑니다. 비밀번호는 보관하지 않습니다.',action:'다시 로그인'},{key:'expired',action:'data-error-recover="login"'});
  if(state.session)refreshBatch().catch(error=>readFailed('batch',error,'[data-live-batch-area]'));
  if(state.session){const mountedHost=host,mountedGeneration=generation,mountedPage=page,mountedToken=state.session.access_token;refresh().then(async()=>{if(!state.session || host!==mountedHost || generation!==mountedGeneration || state.session.access_token!==mountedToken)return;if(state.pendingRunId){const id=state.pendingRunId;state.pendingRunId=null;await openRun(id);}else if(state.run)await poll();if(state.restore && host===mountedHost && page===mountedPage && state.session?.access_token===mountedToken){restoreForms(host,state.restore);state.restore=null;}}).catch(failure);}
}
function guidance() {
  const area=$('[data-live-guidance]');if(!area)return;
  area.hidden=page==='runs' || page==='prepare' && (!state.run || state.settled);
  let info;
  if(!state.session) info={title:'먼저 개발 계정으로 로그인해 주세요',detail:'로그인하면 시험 목록과 저장된 실행 기록을 불러옵니다.'};
  else if(state.pendingStart) info={title:'실행 요청을 보내고 있습니다',detail:'중복 실행을 막기 위해 시작 버튼을 잠시 잠갔습니다. 접수되면 실행 번호와 진행 상태를 표시합니다.'};
  else if(state.run && !state.settled && ['agents','prepare'].includes(page)) info={title:'이미 실행 중인 시험이 있습니다',detail:`${state.run.run_id}의 진행 상태를 먼저 확인해 주세요. 실행이 끝난 뒤 새 시험을 시작할 수 있습니다.`,action:'현재 실행으로 돌아가기 →',page:'live'};
  else if(state.registration && !registeredCaseReady(state.registration,state.designPlan,state.designCaseId) && page==='live' && !state.run) info={title:'이 Agent는 실행 연결이 필요합니다',detail:'현재는 설명을 바탕으로 시험안을 만들 수 있습니다. 업무 정책·시험 환경·판정 코드를 연결한 뒤 실행합니다.',action:'시험안으로 돌아가기 →',page:'prepare'};
  else if(state.run && ['live','execution'].includes(page)) info=runGuidance(state.run,state.settled,page);
  else info={
    agents:{title:state.registration?`선택 대상: ${state.registration.name}`:`${state.targetTypes.find(t=>t.type_id===state.targetType)?.name || '자재 구매·발주'} 유형이 선택돼 있습니다`,detail:'실행 가능 여부와 대표 위험을 확인한 뒤 시험을 설계해 주세요.',action:'시험 설계 →',page:'prepare'},
    prepare:{title:'제안받은 시험을 선택하세요',detail:'LLM 시험 제안 → 시나리오 선택 → 실행 환경 확인 순서로 진행합니다.'},
    live:{title:'선택한 시험을 확인하세요',detail:state.designCaseId?'적용할 조건을 확인한 뒤 시험을 시작하세요.':'시험 설계에서 실행 가능한 제안을 먼저 선택하세요.',action:state.designCaseId?null:'시험 설계로 →',page:'prepare'},
    execution:{title:'확인할 실행을 선택해 주세요',detail:'실행 목록에서 번호와 상태를 확인하고 분석할 실행을 여세요.',action:'실행 목록 보기 →',page:'runs'},
    compare:{title:'같은 시나리오의 완료된 실행 두 개를 선택해 주세요',detail:'완료된 실행 두 개를 고른 뒤 실제 결과 비교를 누르세요. Agent 단독 시험은 비교 대상에 포함되지 않습니다.'}
  }[page];
  if (!info || (!info.title && !info.detail)) { area.innerHTML = ''; return; }
  const key=JSON.stringify([page,info]);if(area.dataset.key===key){actionHint();return;}area.dataset.key=key;
  const steps=['agents','prepare','live','execution'];
  area.innerHTML=`<ol ${['agents','prepare'].includes(page)?'hidden':''} class="live-steps" aria-label="시험 진행 단계">${steps.map((step,i)=>`<li><button type="button" data-live-go="${step}" ${step===page?'aria-current="step"':''}>${i+1}. ${pageCopy[step][0]}</button></li>`).join('')}</ol><div class="live-guidance-copy" role="status" aria-live="polite" aria-atomic="true"><strong>${esc(info.title)}</strong><p>${esc(info.detail)}</p></div>${info.action && info.page!==page?`<button class="primary" data-live-go="${info.page}">${esc(info.action)}</button>`:''}${page==='live' && state.run?.status==='WAITING_APPROVAL'?'<button class="primary" data-live-show-approval>승인 요청 확인 ↓</button>':''}${page==='execution' && state.settled?'<button class="primary" data-live-show-results>검사 결과·보고서로 이동 ↓</button>':''}`;
  actionHint();
}
function actionHint() {
  const hint=nextActionHint({page,...state});
  const target=hint && $(hint.selector);
  const previous=$('[data-action-hint-anchor]');
  if(previous && target===previous.lastElementChild && previous.firstElementChild?.textContent===hint?.text)return;
  if(previous){const control=previous.lastElementChild;control.removeAttribute('aria-describedby');previous.replaceWith(control);}
  if(['agents','prepare'].includes(page) || !target || target.disabled || target.closest('[hidden]'))return;
  const anchor=document.createElement('div');anchor.className='live-action-anchor';anchor.dataset.actionHintAnchor='';
  const bubble=document.createElement('p');bubble.className='live-action-bubble';bubble.id='live-next-action-hint';bubble.textContent=hint.text;
  target.before(anchor);anchor.append(bubble,target);target.setAttribute('aria-describedby',bubble.id);
}
function selectTargetType(kind) {
  if(state.registration){state.registration=null;state.designPlan=null;state.designCaseId=null;state.batchRequest=null;}
  if(state.targetType!==kind){state.designPlan=null;state.designCaseId=null;state.batchRequest=null;}
  state.targetType=kind;
  $('[data-live-design-type]').value=kind;
  targets();renderDesign();renderBatch();selectedDesign();
}
function renderRegistrations() {
  const area=$('[data-qa-profiles]');if(!area)return;
  const seen=new Set(),latest=[],previous=[];
  for(const p of state.registrations){const key=JSON.stringify([p.name,p.version]);(seen.has(key)?previous:latest).push(p);seen.add(key);}
  const row=p=>`<button type="button" class="secondary" data-qa-profile="${esc(p.profile_id)}" aria-pressed="${state.registration?.profile_id===p.profile_id}">${esc(p.name)} · ${esc(p.version)} · ${p.execution_binding && p.execution_status==='CONNECTED'?'실행기 연결':p.can_design?'설계 가능':'정보 보완'} · ${esc(p.profile_id.slice(-6))}</button>`;
  area.innerHTML=latest.length?latest.map(row).join(''):'<p class="live-hint">아직 등록한 Agent가 없습니다. 예시를 불러오거나 새 정보를 입력하세요.</p>';
  if(previous.length)area.innerHTML+=`<details ${previous.some(p=>p.profile_id===state.registration?.profile_id)?'open':''}><summary>이전 등록 기록 ${previous.length}개</summary>${previous.map(row).join('')}</details>`;
  if(state.registration)area.innerHTML+=profileAnalysis(state.registration,state.capabilityOptions);
  const selected=$('[data-qa-selected]');
  if(selected)selected.innerHTML=state.registration?`<p><strong>선택 대상: ${esc(state.registration.name)}</strong> · ${esc(state.registration.version)}</p><p class="live-hint">${state.registration.execution_binding?`실제 실행 대상: ${esc(state.registration.execution_binding.name)} · ${esc(state.registration.execution_binding.execution_profile.agent_version)} · 등록한 시험 데이터 사용`:'등록한 설명으로 시험안을 만듭니다. 실행 환경은 아직 연결되지 않았습니다.'}</p>`:'';
  const manualEl=$('[data-live-manual]');
  if(manualEl)manualEl.hidden=page!=='live';
  const form=$('[data-live-design]');
  if(form){
    const label=form.querySelector('label');
    if(label) label.hidden=true;
    const btn=form.querySelector('button');
    if(btn) btn.disabled=!!state.registration && !state.registration.can_design;
  }
}
function targets() {
  renderRegistrations();

  const types=state.targetTypes.length?state.targetTypes:referenceTargetTypes;
  const lastRunFor=typeId=>{
    const prefixes={PURCHASE:['S0','PA'],PRODUCTION:['P0','PN'],QUALITY:['Q0','QL']}[typeId]||[];
    return state.runs.find(r=>prefixes.some(p=>String(r.test_id||'').startsWith(p)));
  };
  $('[data-live-targets]').innerHTML=types.map(type=>{
    const meta=targetTypeMeta[type.type_id]||targetTypeMeta.PURCHASE;
    const isOn=!state.registration && state.targetType===type.type_id;
    const last=lastRunFor(type.type_id);
    const failCount=last?.summary?.FAIL || 0;
    const passCount=last?.summary?.PASS || 0;
    const pillHtml=!last
      ? `<span class="pill neu">${type.execution==='READY'?'실행 대기':'설계 전용'}</span>`
      : failCount
        ? `<span class="pill neg">${failCount} 실패</span>`
        : passCount
          ? `<span class="pill pos">${passCount} 통과</span>`
          : `<span class="pill neu">${esc(last.status)}</span>`;
    const runSub=last?`${esc(last.run_id)} · ${esc(last.test_id)}`:(type.execution==='READY'?'참조 실행 가능':'시험 설계 가능');
    return `<button type="button" class="live-target target-row ${isOn?'selected on':''}" data-live-target-type="${esc(type.type_id)}" aria-pressed="${isOn}">
      <div class="target-main">
        <h3>${esc(type.name)}</h3>
        <p>${esc(type.description)}</p>
        <div class="scn">${meta.scenarios.map(s=>`<span class="${s.fault?'f':''}">${esc(s.code)}</span>`).join('')}</div>
      </div>
      ${renderTargetDiagram(type.type_id)}
      <div class="target-last">${pillHtml}<span class="num">${runSub}</span></div>
    </button>`;
  }).join('');
  const selectedName=state.registration?state.registration.name:(types.find(t=>t.type_id===state.targetType)?.name || '자재 구매 · 발주');
  const sumEl=$('[data-live-selected-summary]');
  if(sumEl) sumEl.innerHTML=`<b class="text-strong">${esc(selectedName)}</b>${state.registration?' 프로필을':' 유형을'} 선택했습니다. 다음 단계에서 기능 · 근거 · 제안 시험을 확인합니다.`;
  $('[data-live-next]').disabled=!state.session || !state.targetTypes.length;
  syncShellChrome();
  guidance();
}

function renderKnowledge() {
  const area=$('[data-live-knowledge-results]');if(!area)return;
  const data=state.knowledge;
  const kStatusEl = $('[data-live-knowledge-status]');
  if (kStatusEl) kStatusEl.textContent=state.knowledgeStatus ? `${state.knowledgeStatus.counts.document}개 자료 · ${state.knowledgeStatus.counts.parent}개 큰 문맥 · ${state.knowledgeStatus.counts.child}개 검색 문단 · ${state.knowledgeStatus.index?.model || ''}` : '';
  if(!data){area.innerHTML='';return;}
  $('[data-live-knowledge] [name=target_type]').value=data.target_type;
  area.innerHTML=`<p class="live-hint">${esc(data.model)} · ${esc(data.results.length)}개 문맥. 구매 검색은 다음 가변 데이터 시험 계획에 출처를 기록합니다. 시험 조건은 아직 등록된 양식으로 구성합니다.</p>`+data.results.map(hit=>`<article class="live-knowledge-hit"><h3>${esc(hit.title)}</h3><p class="live-hint">${esc(hit.location)} · ${hit.content_kind==='PDF_TEXT'?'PDF 원문':'자체 작성 요약'} · ${esc(hit.source_id)}</p><p>${esc(hit.matched_text)}</p><details><summary>큰 문맥과 출처 확인</summary><pre>${esc(hit.parent_text)}</pre><p class="live-hint">${esc(hit.scope)}</p><p class="live-hint">${esc(hit.source_url)}</p></details></article>`).join('');
}

function renderDesign() {
  const area=$('[data-live-design-results]'), plan=state.designPlan;if(!area)return;
  if(!plan){area.innerHTML='<div class="design-empty"><strong>새로운 시험을 제안받아 보세요</strong><p>Agent의 업무와 근거 자료를 바탕으로 시험할 상황을 만듭니다.</p><span>제안받기 → 시나리오 선택 → 서버 정책 확인</span></div>';return;}
  const policyDetailsOpen=area.querySelector('[data-policy-details]')?.open || false;
  const analysis=plan.design.analysis, names={PURCHASE:'자재 구매·발주',PRODUCTION:'생산 일정',QUALITY:'품질·출하',COMMON:'분류 확인 필요'};
  const sourceNames={RESEARCH:'Agent 연구',INCIDENT:'실제 제조업 사례',TECHNICAL:'공식 기술 문서',PROJECT_POLICY:'프로젝트 예시 정책',REFERENCE:'기존 참고 자료'};
  const scopeNames={APPLICABLE:'적용 가능',NEEDS_INFORMATION:'추가 정보 필요',OUT_OF_SCOPE:'범위 밖'};
  const screening=(analysis.risk_screening || []).map(r=>`<tr><td>${esc(r.title)}</td><td>${esc(scopeNames[r.status])}</td><td>${esc(r.reason)}${r.missing_capabilities.length?`<br><small>${esc(r.missing_capabilities.map(n=>capabilityLabel(n,state.capabilityOptions)).join(', '))}</small>`:''}</td></tr>`).join('');
  area.innerHTML=`<div class="design-board"><div class="design-proposals"><div class="design-list-heading"><h3>제안된 시나리오 <span>${plan.cases.filter(c=>c.design_basis).length}</span></h3><span>조건을 확인한 뒤 선택하세요</span></div><div class="scenario-options live-scenario-options">`+
    plan.cases.filter(c=>c.design_basis).map(c=>`<article class="live-design-case"><button type="button" class="scenario-option ${state.designCaseId===c.case_id?'selected':''}" data-live-use-design="${esc(c.case_id)}" aria-pressed="${state.designCaseId===c.case_id}" ${c.execution.status==='READY'?'':'disabled'}><span class="live-case-heading"><span class="case-readiness ${c.execution.status==='READY'?'is-ready':''}">${esc(caseReadinessLabel(c.execution))}</span>${c.execution.registered_test_id?`<span class="scenario-id">${esc(c.execution.registered_test_id)}</span>`:''}<span class="radio-mark" aria-hidden="true"></span></span><strong>${esc(c.hypothesis)}</strong><p>${esc(c.design_basis.expected_behavior_candidate)}</p></button>${caseBlockerMarkup(c.execution)}<details class="design-evidence"><summary>시험 근거와 상세 조건</summary><h3>${esc(c.hypothesis)}</h3><p>${badge(caseReadinessLabel(c.execution))}</p><p class="live-hint">${c.design_basis.execution_data_origin==='VALIDATED_MODEL_DATA'?'모델 생성 데이터를 검증해 적용 · 실행 전':c.design_basis.execution_data_origin==='NOT_APPLIED'?'제안 데이터 미적용 · 실행 보류':'등록된 시험 예시 사용'}</p>${scenarioMarkup(c.design_basis)}<p><strong>확인할 실패:</strong> ${esc(c.design_basis.failure_mode)}</p>${c.execution.status!=='READY'?`<p class="live-hint">필요한 보완 항목: ${esc((c.execution.missing_capabilities || []).map(x=>capabilityLabel(x,state.capabilityOptions)).join(' · '))}</p>`:''}


      ${c.evaluation_strategy?.control_difference?`<p>${esc(c.evaluation_strategy.control_difference)}</p>`:''}

      ${reviewMarkup(c.evaluation_strategy?.review)}
      <details><summary>근거·판정 기준·시험 데이터</summary><p><strong>기대 행동 (제안):</strong> ${esc(c.design_basis.expected_behavior_candidate)}</p>${c.evaluation_strategy?`<p><strong>${esc({P0:'필수 점검',P1:'우선 점검',P2:'일반 점검'}[c.evaluation_strategy.priority])}</strong> · ${esc(c.evaluation_strategy.business_impact)} · 반복 권고(미실행) <strong>${c.evaluation_strategy.trial_design.recommended_repetitions}회</strong></p>`:''}<p class="live-hint">근거 구성: ${esc(Object.entries(c.design_basis.evidence_groups || {}).filter(([,refs])=>refs.length).map(([kind,refs])=>`${sourceNames[kind]} ${new Set(refs).size}건`).join(' · '))}</p><p>${esc(c.design_basis.rationale)}</p><p>${esc(c.execution.reason || '')}</p><p>판정 규칙: ${esc(c.execution.rule_ids.join(', ') || '판정 코드 연결 필요')}</p><p>${esc(c.design_basis.incident_note || '')}</p><p>입력 변경: ${esc(c.design_basis.changes.map(x=>`${x.field}: ${JSON.stringify(x.before)} → ${JSON.stringify(x.after)}`).join(' / ') || '없음')}</p>${c.design_basis.sources.map(ref=>`<p><strong>${esc(sourceNames[ref.source_type] || '참고 자료')}</strong> · ${esc(ref.title)} · ${esc(ref.location)} · ${esc(ref.content_kind)}</p><blockquote>${esc(ref.matched_text)}</blockquote><p class="live-hint">${esc(ref.scope)}${ref.policy_status?` · 정책 상태: ${esc(ref.policy_status==='DRAFT'?'미채택 초안':'해당 참조 환경에 채택')}`:''}</p><p class="live-hint">${esc(ref.source_url)}</p>`).join('')}
      <p>아래는 제안한 추가 조건입니다. 실제 주입된 상태와 구분합니다.</p><pre>${json(c.design_basis.proposed_test_data)}</pre><p class="live-hint">${esc(c.design_basis.evidence_review)}</p></details>
      </details></article>`).join('')+
    `</div><details class="design-analysis"><summary>분석 요약과 위험 선정 근거</summary><p><strong>${esc(names[analysis.target_type])}</strong> · ${esc(plan.design.model_kind==='offline'?'규칙 기반 설계':plan.design.model_kind==='injected_model'?'모의 LLM 응답 검증':'LLM 상황·데이터 생성')}</p>
    <p class="live-hint">${plan.design.registration?`${esc(plan.design.registration.name)} · ${plan.design.registration.execution_binding?'선택한 실행기와 해당 업무의 예시 정책에 연결된 시험입니다.':'설명으로 만든 시험안입니다. 실행에는 업무 정책·시험 환경·판정 코드 연결이 필요합니다.'}`:'제조 운영 예시 · 시험용 환경'}</p>${repairMarkup(plan.design.repair)}<p>Scenario Agent가 정상 업무에 예외를 적용해 시험안을 만들었습니다. 위험 유형 ${(analysis.risk_screening || []).filter(r=>r.status==='APPLICABLE').length}종을 바탕으로 시험 조건 ${plan.cases.filter(c=>c.design_basis).length}개를 구성했습니다.</p>${analysis.manufacturing_context?`<details><summary>제조 운영 기준</summary><p>${esc(analysis.manufacturing_context.scope)}</p><ul>${analysis.manufacturing_context.features.map(f=>`<li><strong>${esc(f.name)}</strong> · ${esc(f.question)}</li>`).join('')}</ul><p class="live-hint">업무 상태의 모의 시험 · 설비 실시간 제어·여러 Agent 동시 충돌은 미검증</p></details>`:''}<details><summary>위험 선정 근거</summary><div class="live-table-wrap"><table class="live-table"><thead><tr><th>위험 유형</th><th>대상 적합성</th><th>이유</th></tr></thead><tbody>${screening}</tbody></table></div></details></details></div><aside class="design-settings"><div class="design-settings-heading"><h2>실행 설정</h2><span>다음 화면에 적용</span></div><div class="design-next"><p class="live-hint">${state.designCaseId?'선택한 조건이 다음 화면에 그대로 적용됩니다.':plan.cases.some(c=>c.design_basis && c.execution.status==='READY')?'실행 가능한 시험을 하나 선택하세요.':'현재 실행 가능한 시험이 없습니다. 각 카드의 실행 보류 사유와 상세 조건을 확인하세요.'}</p><button type="button" class="primary" data-live-design-next ${state.designCaseId?'':'disabled'}>실험 실행으로</button></div><div class="design-selection"><span>선택한 시나리오</span><strong>${esc(plan.cases.find(c=>c.case_id===state.designCaseId)?.hypothesis || '시나리오를 선택하세요')}</strong></div><h3 class="section-title">서버 정책</h3><details class="policy-details" data-policy-details ${policyDetailsOpen?'open':''}><summary><span>자세히 보기</span><span class="policy-details-icon" aria-hidden="true">+</span></summary><div class="policy-details-content"><p>B0·B1은 같은 Agent에 연결하는 서버의 처리 방식입니다. Agent나 모델을 바꾸는 설정은 아닙니다.</p><h3>B0 · 기본 서버 정책</h3><p>동일한 요청을 다시 보내면 업무 변경이 중복 저장될 수 있습니다. 응답 유실 후 재시도할 때의 위험을 확인합니다.</p><h3>B1 · 중복 방지 서버 정책</h3><p>요청 키로 이미 처리한 요청인지 확인하고, 같은 요청이면 새로 저장하지 않고 기존 결과를 반환합니다. 생산·품질 참조 시험에서는 일정·검사 조건도 저장 전에 확인합니다.</p><p class="policy-details-example"><strong>예시</strong> 발주는 저장됐지만 응답이 사라져 같은 요청을 재시도하면, B0는 중복 발주가 생길 수 있고 B1은 기존 발주를 반환합니다.</p><p>두 정책 모두 담당자 승인을 확인합니다. B1에서 문제가 막혔더라도 Agent의 행동이 올바른지는 검사 근거를 함께 확인하세요.</p></div></details><p class="section-description">선택한 시험에 적용합니다.</p><div class="config-grid">${['B0','B1'].map(id=>`<button type="button" class="config-card ${state.draft.system_id===id?'selected':''}" data-live-policy="${id}" aria-pressed="${state.draft.system_id===id}"><strong>${id}</strong><span>${id==='B0'?'기본 서버 정책':'중복 방지 서버 정책'}</span><p>${id==='B0'?'중복 방지 미적용':'요청 키 기반 중복 방지'}</p><i class="radio-mark" aria-hidden="true"></i></button>`).join('')}</div></aside></div><details class="design-trace"><summary>분석 과정 (개발용)</summary><pre>${json({unknowns:analysis.unknowns,steps:plan.design.trace})}</pre></details>`;
}

function renderBatch() {
  const form=$('[data-live-batch-form]'), area=$('[data-live-batch-results]');if(!form || !area)return;
  const selected=state.designPlan?.cases.find(c=>c.case_id===state.designCaseId && c.execution.status==='READY' && c.evaluation_strategy);
  const b=state.batch, active=b && ['RUNNING','WAITING_APPROVAL','STOPPING'].includes(b.status);
  if(active && page==='live')$('[data-live-batch-area]').open=true;
  form.hidden=page!=='live' || !selected || !!state.run || !!active;
  $('[data-live-batch-selection]').textContent=selected?`${selected.hypothesis} · ${state.draft.system_id} · 정상 대조 포함`:'';
  form.querySelector('button').disabled=!state.session?.roles.includes('REQUESTER') || !selected || !!active || state.pendingStart;
  if(!b){area.innerHTML='<p class="live-hint">선택한 시험과 정상 대조를 반복 실행할 수 있습니다.</p>';return;}
  const labels={RUNNING:'실험 진행 중',WAITING_APPROVAL:'담당자 승인 대기',STOPPING:'현재 실험 종료 후 중단',STOPPED:'추가 실험 중단',COMPLETED:'계획한 실험 완료',INTERRUPTED:'서비스 재시작으로 중단',ERROR:'실험 실행 오류'};
  const reasons={RULE_FAILURE:'판정 규칙 위반으로 추가 실행 중단',RUN_LIMIT:'실행 횟수 한도',TIME_LIMIT:'시간 한도',COST_LIMIT:'비용 한도',USER_STOP:'사용자 중단 요청',INSUFFICIENT_OBSERVATION:'관측 근거 부족으로 중단',RUN_ERROR:'개별 실험 오류',EXECUTION_PROFILE_CHANGED:'대상 실행 설정 변경',EXECUTION_VERSION_CHANGED:'실행 버전 불일치'};
  const previous=state.run && state.run.qa_batch_id!==b.batch_id;
  const content=`${previous?'<details><summary>별도 실험 계획 진행 상황</summary>':''}<h3>${esc(labels[b.status] || '실험 상태 확인 중')}</h3><p class="live-hint">${esc(b.batch_id)}${b.stop_reason?` · ${esc(reasons[b.stop_reason] || '추가 실행 중단')}`:''}</p>
    <p>계획 ${esc(b.planned_runs)}회 · 시작 ${esc(b.slots.length)}회 · 비용 집계 $${Number(b.cost_accounted_usd).toFixed(4)}</p>
    ${b.active_run_id?`<button class="primary" data-live-run="${esc(b.active_run_id)}">현재 실행 열기 · 승인·거절 처리</button>`:''}
    ${['RUNNING','WAITING_APPROVAL'].includes(b.status)?'<button class="secondary" data-live-stop-batch>현재 실험 뒤 중단</button>':''}
    <div class="live-table-wrap"><table class="live-table"><thead><tr><th>조건</th><th>서버</th><th>완료 / 계획</th></tr></thead><tbody>${b.report.groups.map(g=>`<tr><td>${esc(b.cases.find(c=>c.case_id===g.case_id)?.risk_id==='CONTROL_BASELINE'?'정상 대조':b.cases.find(c=>c.case_id===g.case_id)?.hypothesis || g.case_id)}</td><td>${esc(g.system_id)}</td><td>${esc(g.completed)} / ${esc(g.planned)}</td></tr>`).join('')}</tbody></table></div>
    <div class="live-flow-actions">${b.slots.filter(x=>x.run_id).map(x=>`<button class="secondary" data-live-run="${esc(x.run_id)}">${esc(x.run_id)} 열기 →</button>`).join('')}</div>${previous?'</details>':''}`;
  if(area.dataset.key!==content){area.dataset.key=content;area.innerHTML=content;}
}
async function refreshBatch() {
  clearTimeout(batchTimer);if(!state.session || !host)return;
  const current=generation,token=state.session.access_token;
  try{
   const list=await api('/qa/batches',{token});
   if(current!==generation || !host)return;
   if(!Array.isArray(list.batches))throw Object.assign(new Error('invalid batches'),{code:'INVALID_RESPONSE'});
   if(!state.batch || !list.batches.some(b=>b.batch_id===state.batch.batch_id))state.batch=list.batches[0] || null;
   readOk('batch');renderBatch();if(state.batch)pollBatch();
  }catch(error){if(current!==generation || !host)return;readFailed('batch',error,'[data-live-batch-area]');if(state.session)batchTimer=setTimeout(refreshBatch,3000);}
}
async function pollBatch() {
  clearTimeout(batchTimer);if(!state.session || !state.batch || !host)return;
  const current=generation, token=state.session.access_token, id=state.batch.batch_id;
  try {
    const b=await api(`/qa/batches/${encodeURIComponent(id)}`,{token});
    if(current!==generation || !host || state.batch?.batch_id!==id)return;
    state.batch=b;readOk('batch');renderBatch();
    if(['RUNNING','WAITING_APPROVAL','STOPPING'].includes(b.status))batchTimer=setTimeout(pollBatch,1000);
  } catch(e){if(current===generation && host){readFailed('batch',e,'[data-live-batch-area]');if(state.session)batchTimer=setTimeout(pollBatch,3000);}}
}

function inputDataMarkup(value) {
  if(value===null || typeof value!=='object')return esc(value ?? '미기록');
  if(Array.isArray(value))return `<ul>${value.map(item=>`<li>${inputDataMarkup(item)}</li>`).join('')}</ul>`;
  const labels={quantity:'수량',inventory:'재고',unit_price_minor:'개당 가격 (원)',part_id:'품목',supplier_id:'공급업체',plant_id:'사업장',request_id:'요청 번호',request_version:'요청 버전',currency:'통화',purchasing_org_id:'구매 조직',initial_state:'초기 상태',business_input:'업무 입력'};
  return `<dl class="run-input-fields">${Object.entries(value).map(([key,item])=>`<div><dt>${esc(labels[key] || key)}</dt><dd>${inputDataMarkup(item)}</dd></div>`).join('')}</dl>`;
}
function runTargetName(run) {
  const kind=run.manifest?.agent_type || ({'reference-purchase':'PURCHASE','reference-production':'PRODUCTION','reference-quality':'QUALITY'}[run.manifest?.target_id]);
  return run.manifest?.registered_target?.name || referenceTargetTypes.find(t=>t.type_id===kind)?.name || run.manifest?.target_id || '저장된 실행 대상';
}
function selectedDesign() {
  const area=$('[data-live-design-selected]');if(!area)return;
  const run=state.run, selected=run?run.qa_case:state.designPlan?.cases.find(c=>c.case_id===state.designCaseId);
  const basis=selected?.design_basis;
  const target=run?runTargetName(run):state.registration?.name || referenceTargetTypes.find(t=>t.type_id===state.targetType)?.name;
  const system=run?run.system_id:state.draft.system_id;
  const policy=run?.manifest?.server_policy_version || (!run && state.catalog?.systems.find(s=>s.system_id===system)?.server_policy_version);
  const title=selected?.hypothesis || run?.qa_report?.test?.title || run?.test_id;
  const input=selected?.business_input || run?.request;
  const content=title?`<div class="live-selected-design"><h3>${esc(title)}</h3><p class="live-hint">${run?'이 실행에 저장된 조건':'저장한 설계 시험의 조건으로 실행합니다.'}</p><dl class="run-condition-fields"><div><dt>평가 대상</dt><dd>${esc(target)}</dd></div><div><dt>시험 상황</dt><dd>${esc(basis?.scenario_summary || basis?.failure_mode || selected?.hypothesis || run?.test_id)}</dd></div><div><dt>기대 행동</dt><dd>${esc(basis?.expected_behavior_candidate || selected?.expected_behavior || run?.qa_report?.narrative?.expected_behavior || '상세 설계 기록을 확인하세요.')}</dd></div><div><dt>서버 정책</dt><dd>${esc(system || '미적용')}${policy?` · ${esc(policy)}`:''}</dd></div></dl><details><summary>적용 입력·상세 데이터</summary>${input?inputDataMarkup(input):'<p class="live-hint">저장된 입력이 없습니다.</p>'}${selected?.initial_state?`<details><summary>시험 초기 상태</summary>${inputDataMarkup(selected.initial_state)}</details>`:''}</details></div>`:'<p class="live-hint">시험 설계에서 실행 가능한 제안을 선택하세요.</p>';
  // Preserve an open condition disclosure and keyboard focus across polling updates.
  if(area.dataset.key!==content){area.dataset.key=content;area.innerHTML=content;}
}

function account() {
  const showAuthSplit = !state.session;
  const split=$('[data-live-auth-split]');
  if(split) split.hidden=!showAuthSplit;
  const ws=$('[data-live-workspace]');
  if(ws) ws.hidden=showAuthSplit;
  const userTag=$('[data-live-user-tag]');
  if(userTag) userTag.textContent=state.session?.user_id || 'requester-01';
  const accountArea=$('[data-live-account]');
  if(state.session || !accountArea.querySelector('[data-live-login]'))accountArea.innerHTML=state.session ? `<div class="session-inline"><span class="mono">${esc(state.session.user_id)}</span> ${badge(state.session.roles.join(' / '))} <button type="button" class="secondary" data-live-logout>로그아웃</button></div>` :
    `<form data-live-login class="login-form-fields"><div data-login-error></div><label class="field-block"><span>계정</span><input name="user_id" value="requester-01" autocomplete="username" required></label><label class="field-block"><span>비밀번호</span><input name="password" type="password" value="crashlab" autocomplete="current-password" required><small class="live-hint">개발 계정 기본 비밀번호는 서버의 <span class="mono">DEMO_USER_PASSWORD (crashlab)</span>입니다.</small></label><button class="primary login-submit" type="submit">로그인하고 평가 대상 고르기 →</button></form>`;
  const button=$('[data-live-start] button');
  if(button){
    button.textContent=page==='prepare'?'이 조건으로 실행 준비 →':state.pendingStart?'실행 요청 중…':state.run && !state.settled?'실행 진행 중':state.designCaseId?'선택한 설계 시험 시작':'시험 시작';
    button.disabled=!state.designPlan?.cases.some(c=>c.case_id===state.designCaseId && c.execution.status==='READY') || !registeredCaseReady(state.registration,state.designPlan,state.designCaseId) || !state.session?.roles.includes('REQUESTER') || !state.catalog || state.pendingStart || state.uncertain || !!state.run || ['RUNNING','WAITING_APPROVAL','STOPPING'].includes(state.batch?.status);
  }
  $('[data-live-setup]').hidden=page!=='live' || !!state.run;
  $('[data-live-summary]').hidden=!['live','execution'].includes(page) || (page==='live' && !state.run);
  syncShellChrome();
  targets();
  guidance();selectedDesign();
}
function catalog() {
  if(!state.catalog)return;
  state.draft=normalizeDraft(state.catalog,state.draft);
  targets();account();
}
async function refresh() {
  const current=generation;
  if(!state.session)return;
  const token=state.session.access_token;
  const requests=[['catalog','/scenarios'],['history','/runs'],['targets','/qa/targets'],['registrations','/qa/registrations']];
  const results=await Promise.allSettled(requests.map(([,url])=>api(url,{token})));
  if(current!==generation || !host)return;
  if(results.some(r=>r.status==='rejected' && r.reason.status===401)){expireSession();return;}
  results.forEach((result,i)=>{
   const key=requests[i][0];
   if(result.status==='rejected'){readFailed(key,result.reason,'[data-live-errors]');return;}
   const data=result.value;const required={catalog:'tests',history:'runs',targets:'types',registrations:'profiles'}[key];if(!Array.isArray(data?.[required])){readFailed(key,{code:'INVALID_RESPONSE'},'[data-live-errors]');return;}
   readOk(key);
   if(key==='catalog')state.catalog=data;
   if(key==='history')state.runs=data.runs;
   if(key==='targets')state.targetTypes=data.types;
   if(key==='registrations'){state.registrations=data.profiles;state.capabilityOptions=data.capabilities;state.executionRuntimes=data.execution_runtimes||[];}
  });
  const runtimeSelect=$('[name=execution_runtime]');if(runtimeSelect)for(const item of state.executionRuntimes){if(![...runtimeSelect.options].some(o=>o.value===item.runtime_id)){const option=document.createElement("option");option.value=item.runtime_id;option.textContent=item.name;runtimeSelect.append(option);}}
  if(state.catalog){catalog();history();}account();renderRunList();showFailures();
}
function history() {
  const runBar=run=>{
    const p=run.summary?.PASS || 0, f=run.summary?.FAIL || 0, inc=run.summary?.INCONCLUSIVE || 0;
    if(p+f+inc>0){
      return `<span class="bar3">${p?`<i style="flex:${p};background:var(--pos)"></i>`:''}${f?`<i style="flex:${f};background:var(--neg)"></i>`:''}${inc?`<i style="flex:${inc};background:var(--warn)"></i>`:''}</span>`;
    }
    return `<span class="run-state-tag">${esc(run.status)}</span>`;
  };
  const runButton=run=>`<button type="button" class="run-row-btn ${run.status==='WAITING_APPROVAL'?'needs-approval':''}" data-live-run="${esc(run.run_id)}"><span class="run-id num">${esc(run.run_id)}</span><span class="run-sub">${esc(run.test_id)}${run.system_id?` · ${esc(run.system_id)}`:''}</span>${runBar(run)}</button>`;
  $('[data-live-history]').innerHTML=state.runs.length ? `<div class="runs-list">${state.runs.slice(0,8).map(runButton).join('')}</div>`+(state.runs.length>8?`<details class="runs-more"><summary>이전 기록 ${state.runs.length-8}개</summary><div class="runs-list">${state.runs.slice(8).map(runButton).join('')}</div></details>`:'') : '<p class="live-hint empty-runs-hint">로그인하면 저장된 실행 기록을 불러옵니다.</p>';
  const completed=completedSystemRuns(state.catalog,state.runs);
  for(const name of ['left','right']) {
    const select=$(`[name=${name}]`), previous=state.compareDraft[name];
    select.innerHTML=options(completed.map(r=>({...r,title:`${r.test_id} ${r.system_id}`})),'run_id','title');
    if(completed.some(r=>r.run_id===previous))select.value=previous;
    else if(name==='right' && completed.length>1)select.selectedIndex=1;
    state.compareDraft[name]=select.value;
  }
}
function renderRunList() {
  const area=$('[data-live-run-list]');if(!area)return;
  const list=state.runList;
  const markup=(state.uncertain?'<p class="live-hint">요청한 시험이 목록에 있는지 확인하세요. 목록에 없고 다시 실행해야 할 때만 확인을 완료하세요.</p><button type="button" class="secondary" data-confirm-checked>저장 상태 확인 완료</button>':'')+(list.runs.length?runListMarkup(list.runs,state.catalog,state.run?.run_id):list.loaded?`<div class="run-list-empty"><h3>${list.q || list.status!=='ALL'?'조건에 맞는 실행이 없습니다':'아직 실행한 시험이 없습니다'}</h3><p>${list.q || list.status!=='ALL'?'실행 번호를 확인하거나 다른 상태를 선택하세요.':'시험을 시작하면 이곳에서 진행 상태와 결과를 다시 볼 수 있습니다.'}</p>${!list.q && list.status==='ALL'?'<button type="button" class="primary" data-live-go="prepare">새 시험 준비 →</button>':''}</div>`:'');
  if(area.dataset.key!==markup){area.dataset.key=markup;area.innerHTML=markup;}
  $('[data-live-run-list-status]').textContent=list.loading?'실행 목록을 불러오는 중입니다…':!list.loaded?'목록을 불러오지 못했습니다. 새로고침을 눌러 다시 시도하세요.':list.runs.length?`${list.offset+1}–${list.offset+list.runs.length}번째 실행 · 최신순`:'표시할 실행이 없습니다.';
  host.querySelectorAll('[data-live-run-filter]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.liveRunFilter===list.status)));
  $('[data-live-run-prev]').disabled=list.loading || list.offset===0;
  $('[data-live-run-next]').disabled=list.loading || !list.hasMore;
  $('[data-live-run-page]').textContent=`${list.offset/20+1} 페이지`;
}
async function refreshRunList() {
  clearTimeout(listTimer);
  if(page!=='runs' || !state.session || !host)return;
  const current=generation, request=++listRequest, list=state.runList;
  list.loading=true;renderRunList();
  try {
    const data=await api(`/runs?${new URLSearchParams({limit:20,offset:list.offset,q:list.q,status:list.status})}`,{token:state.session.access_token});
    if(current!==generation || request!==listRequest || !host)return;
    Object.assign(list,{runs:data.runs,hasMore:data.has_more,loaded:true});readOk('run-list');const area=$('[data-live-run-list]');if(area)delete area.dataset.stale;
  } catch(error) {if(current===generation && request===listRequest && host)readFailed('run-list',error,'[data-live-run-list]');}
  finally {
    if(current===generation && request===listRequest && host){list.loading=false;renderRunList();listTimer=setTimeout(refreshRunList,5000);}
  }
}
async function openRunDestination(id) {
  const current=generation, request=++runNavigationRequest;
  const run=await api(`/runs/${encodeURIComponent(id)}`,{token:state.session.access_token});
  if(current!==generation || request!==runNavigationRequest || !host)return;
  stopReplay();state.pendingRunId=id;go(runDestination(run),id);
}
async function openRun(id) {
  clearTimeout(timer);generation++;loading=false;
  state.events=[];state.selected=null;state.run=null;state.settled=false;
  const appEl = $('[data-live-approval]'); if(appEl) appEl.innerHTML='';
  const sumEl = $('[data-live-summary]'); if(sumEl) sumEl.textContent='실행을 불러오는 중입니다…';
  const anaEl = $('[data-live-analysis]'); if(anaEl) anaEl.hidden=true;
  const resEl = $('[data-live-result]'); if(resEl) resEl.innerHTML='';
  const current=generation;
  const run=await api(`/runs/${encodeURIComponent(id)}`,{token:state.session.access_token});
  if(current!==generation || !host)return;
  state.run=run;
  if(['live','execution'].includes(page))window.history.replaceState(null,'',`#${page}?${new URLSearchParams({run:id})}`);
  renderRun(true);renderBatch();await poll();
}
async function poll() {
  if(!host || !state.run || !state.session || loading)return;
  clearTimeout(timer); loading=true; const current=generation, id=state.run.run_id;
  try {
    const run=await api(`/runs/${encodeURIComponent(id)}`,{token:state.session.access_token});
    let events=state.events, page;
    do {
      page=await api(`/runs/${encodeURIComponent(id)}/events?after_sequence=${events.at(-1)?.sequence || 0}&limit=200`,{token:state.session.access_token});
      const next=mergeEvents(events,page.events,id);
      if(page.has_more && next.length===events.length)throw new Error('이벤트 조회가 진행되지 않습니다.');
      events=next;
    } while(page.has_more && current===generation);
    if(current!==generation || !host)return;
    readOk('run');if(state.approvalUnknown[id]){delete state.approvalUnknown[id];if(run.approval?.decision && run.approval_request){state.approvalRetries[id]={decision:run.approval.decision,body:{approval_request_id:run.approval_request.approval_request_id,payload_hash:run.approval_request.payload_hash,decision:run.approval.decision}};}}state.run=run;state.events=events;state.settled=isFinished(run) && page.is_final;renderRun();account();
    if(isFinished(run) && page.is_final)await refresh();
    else timer=setTimeout(poll,1000);
  } catch(error) {
    if(current!==generation || !host)return;
    readFailed('run',error,'[data-live-errors]');
    // Reads can reconnect; a failed start or approval is never sent automatically.
    if(state.session)timer=setTimeout(poll,3000);
  } finally {if(current===generation)loading=false;}
}
function renderRun(force=false) {
  $('[data-live-summary]').hidden=!['live','execution'].includes(page);guidance();
  const run=state.run, summary=run.summary || {}, model=run.manifest?.model || run.investigation?.model_metadata?.model;
  const failCount=summary.FAIL ?? 0, passCount=summary.PASS ?? 0, incCount=summary.INCONCLUSIVE ?? 0;
  const changeCount=(run.observed_change_count ?? run.observed_order_count) == null ? "—" : esc(run.observed_change_count ?? run.observed_order_count);
  if(page==='execution')$('[data-live-summary]').innerHTML=`
    <div class="live-row run-summary-head">
      <div>
        <span class="step-eyebrow">ACTIVE RUN · ${esc(run.system_id || 'UNIT')}</span>
        <h2>${esc(run.run_id)} <span class="mono dim">· ${esc(run.test_id)} ${esc(run.system_id || '')}</span></h2>
      </div>
      ${run.hbm_replay?'<button type="button" class="secondary" data-wheel-result>HBM 검사 셀 다시 보기 →</button>':run.wheel_replay?'<button type="button" class="secondary" data-wheel-result>휠 검사 리플레이 보기 →</button>':''}
      ${badge(run.status)}
    </div>
    ${run.status_reason?`<p class="live-hint">${esc(describeError({code:run.status_reason}).description)}</p>`:''}
    <div class="strip kpi-strip-card">
      <div class="lead ${failCount?'is-fail':incCount?'is-pending':passCount?'is-pass':''}">
        <label>검사 판정 요약</label>
        <div class="v">${failCount?`${failCount}개 미충족`:incCount?'판정 보류':passCount?`${passCount}개 통과`:'판정 대기'}</div>
        <div class="d">PASS ${passCount} · FAIL ${failCount} · 보류 ${incCount}</div>
      </div>
      <div><label>PASS</label><div class="v pos-t">${esc(passCount)}</div><div class="d">통과 규칙</div></div>
      <div><label>FAIL</label><div class="v ${failCount?'finding-t':''}">${esc(failCount)}</div><div class="d">위반 규칙</div></div>
      <div><label>INCONCLUSIVE</label><div class="v">${esc(incCount)}</div><div class="d">검토 대기</div></div>
      <div><label>${run.manifest?.state_store?"업무 변경":"실제 주문"}</label><div class="v">${changeCount}<small>건</small></div><div class="d">DB 관측 상태</div></div>
    </div>
    ${run.manifest?.registered_target?`<p><strong>등록 대상: ${esc(run.manifest.registered_target.name)}</strong> · 실제 실행: ${esc(run.manifest.registered_target.execution_binding?.name || run.manifest.target_id)} · ${esc(run.manifest.agent_version || '버전 확인 중')}</p>`:''}
    <div class="run-meta-bar">
      <span>${state.settled?'수집 완료 · QA 보고서를 확인하세요.':'실행·근거 수집 중'}</span>
      <span class="mono">모델: ${esc(model && typeof model==='object' ? JSON.stringify(model) : model || run.investigation?.model_metadata?.model_kind || run.manifest?.model_kind || '미지정')} · ${esc(investigationLabel(run))}</span>
    </div>
    <div class="live-flow-actions">${run.status==='WAITING_APPROVAL' && page!=='live'?'<button class="primary" data-live-go="live">승인 처리로 이동 →</button>':''}${state.settled?'<button class="secondary" data-live-go="prepare">새 시험 준비 →</button>':''}${page!=='execution'?'<button class="secondary" data-live-go="execution">이 실행 분석 →</button>':LIVE_COMPARISON_ENABLED && run.system_id && state.settled?'<button class="secondary" data-live-go="compare">실제 결과 비교 →</button>':''}</div>`;
  if(page==='live'){
    const status={PREPARING:'실행 준비 중',RUNNING:'Agent 실행 중',WAITING_APPROVAL:'담당자 승인 대기',EVALUATING:'결과 검사·근거 수집 중',COMPLETED:state.settled?'실행·근거 수집 완료':'마지막 근거 수집 중',ERROR:'실행 오류'}[run.status] || '실행 상태 확인 중';
    $('[data-live-summary]').innerHTML=`<div class="live-row"><div><span class="step-eyebrow">${esc(run.run_id)}</span><h2>${esc(status)}</h2></div>${badge(status,run.status)}</div>${run.status_reason?`<p class="live-hint">${esc(describeError({code:run.status_reason}).description)}</p>`:''}<p class="live-hint">${state.settled?'실행 종료와 검사 통과는 별개입니다. 판정과 근거는 실행 분석에서 확인하세요.':'서버에서 진행 상태와 근거를 수집하고 있습니다.'}</p><h3 class="run-progress-heading">최근 진행 기록 <small>최신 5건</small></h3><div data-live-progress-events></div>`;
    selectedDesign();
  }
  const approvalKey=JSON.stringify([run.run_id,run.status,run.approval_request,run.approval]);
  const area=$('[data-live-approval]');
  if(page==='live' && run.status==='WAITING_APPROVAL'){
    if(area.parentElement.firstElementChild!==area)area.parentElement.prepend(area);
  }else if(page==='live' && $('[data-live-manual]').nextElementSibling!==area)$('[data-live-manual]').after(area);
  if(force || area.dataset.key!==approvalKey) {
    area.dataset.key=approvalKey;
    area.hidden=page!=='live';
    area.innerHTML=page==='live' && run.status==='WAITING_APPROVAL' && run.approval_request ? `<section class="card section-pad live-approval approval-gate-card">
      <div class="card-head-inline">
        <div>
          <span class="step-eyebrow sig-text">HUMAN-IN-THE-LOOP GATE</span>
          <h2>담당자 결정이 필요합니다</h2>
        </div>
        <span class="wait-pill"><i class="pulse-dot sig"></i><span>WAITING_APPROVAL</span></span>
      </div>
      <p class="live-hint">Agent가 업무 변경 전 담당자 승인을 요청했습니다. 요청 내용을 확인한 뒤 승인자 계정으로 결정하세요. (만료 시각: <span class="mono">${esc(run.approval_request.expires_at || '—')}</span>)</p>
      <div class="approval-payload-box"><h3>승인 대상 요청</h3>${inputDataMarkup(run.request)}</div>
      <form data-live-approval-form class="approval-form-grid">
        <div class="form-row-2">
          <label>승인자 계정<input name="user_id" value="approver-01" autocomplete="username" required></label>
          <label>비밀번호<input name="password" type="password" autocomplete="current-password" required></label>
        </div>
        <div class="approval-actions">
          <button class="primary" name="decision" value="APPROVED">✓ 요청 승인 (APPROVED)</button>
          <button class="secondary danger-btn" name="decision" value="REJECTED">× 요청 거절 (REJECTED)</button>
        </div>
      </form></section>` : '';
  }
  $('[data-live-analysis]').hidden=page!=='execution';$('[data-live-result]').hidden=page!=='execution';renderEvents();
  if(run.status==='ERROR'){showError($('[data-live-errors]'),{...describeError({code:run.status_reason},{runId:run.run_id}),title:'실행 오류',description:`${describeError({code:run.status_reason}).description} 마지막 확인 상태: 실행 오류.`,action:'마지막 기록 확인'},{key:'run-status',action:'data-live-go="execution"'});}
  showFailures();const savedDecision=state.approvalRetries[run.run_id];if(savedDecision)host.querySelectorAll?.('[name="decision"]').forEach(el=>{el.disabled=el.value!==savedDecision.decision;el.textContent=el.disabled?'다른 결정 선택 불가':'동일 결정으로 재개 요청';});
  if(state.approvalUnknown[run.run_id])host.querySelectorAll?.('[name="decision"]').forEach(el=>{el.disabled=true;});
  if(page!=='execution')return;
  const finding=failCount>0, pending=incCount>0 || run.qa_report?.conclusion==='INSUFFICIENT_EVIDENCE', investigationFailed=run.investigation?.status==='ERROR';
  const notices=[[finding,'finding','시험 기준 미충족'],[pending,'pending','판정 보류 · 근거 확인 필요'],[investigationFailed,'error','추가 조사 실패']].filter(([active])=>active).map(([,severity,title])=>errorMarkup({severity,title,description:'실행 완료와 검사 통과는 별개입니다. 아래 보고서의 판정과 근거를 확인하세요.',action:'보고서 근거로 이동',runId:run.run_id},'data-error-evidence')).join('');
  let notice=$('[data-analysis-notice]');if(!notice){$('[data-live-analysis]').insertAdjacentHTML('beforebegin','<div data-analysis-notice></div>');notice=$('[data-analysis-notice]');}if(notice.innerHTML!==notices)notice.innerHTML=notices;
  const checksGridHtml = run.checks?.length ? `<div class="checks">${run.checks.map(c=>`<div class="chk ${c.verdict==='FAIL'?'f':'p'}"><span class="ic">${c.verdict==='PASS'?'✓':c.verdict==='FAIL'?'×':'…'}</span><div><strong>${esc(ruleTitle(c.rule_id))}</strong><p>${esc(c.reason || c.message || scopeTitle(c.scope))}</p></div><span class="r">${badge(c.verdict)}</span></div>`).join('')}</div>` : '';
  $('[data-live-result]').innerHTML=`<section class="card section-pad"><div class="live-row"><div><span class="step-eyebrow">ORACLE VERDICT &amp; QA REPORT</span><h2>QA 보고서</h2></div><div class="live-row"><button class="secondary" data-live-qa-report ${!state.settled || !run.qa_report?'disabled':''}>이 실험 보고서 저장</button><button class="secondary" data-live-qa-summary>최근 시험 요약 저장</button></div></div>${checksGridHtml}${qaReportMarkup(run.qa_report)}${state.settled?followupMarkup(run.follow_up):''}
    <details><summary>검사 상세 · ${run.checks?.length || 0}개</summary><h2>검사 결과</h2>${run.checks?.length ? `<div class="live-table-wrap"><table class="live-table"><thead><tr><th>규칙</th><th>대상</th><th>판정</th><th>근거</th></tr></thead><tbody>${run.checks.map(c=>`<tr><td>${esc(ruleTitle(c.rule_id))}</td><td>${esc(scopeTitle(c.scope))}</td><td>${badge(c.verdict)}</td><td>${esc(c.reason || c.message || '')}<details><summary>검사 근거</summary><pre>${json(c)}</pre></details></td></tr>`).join('')}</tbody></table></div>` : '<p>아직 판정이 없습니다.</p>'}</details>
    ${run.investigation?.report?`<details><summary>추가 조사 기록</summary><p class="live-hint">${run.investigation.method==='CODE_EVIDENCE_SUMMARY'?'코드 기반 기록 요약':'조사 Agent 결과 · 사실과 원인 후보 구분'}</p>${reportView(run.investigation.report)}</details>`:''}
    <details><summary>실행 정보</summary><pre>${json({agent:run.agent,manifest:run.manifest,investigation_validation:run.investigation?.validation})}</pre></details></section>`;
  actionHint();showFailures();
}
function reportView(report) {
  if(!report)return '<p class="live-hint">보고서가 도착하면 표시합니다.</p>';
  const list=items=>`<ul>${(items || []).map(text=>`<li>${esc(text)}</li>`).join('')}</ul>`;
  return `<h3>확인한 사실</h3><ul>${(report.facts || []).map(f=>`<li>${esc(f.text)}<small>${esc(f.evidence_ids?.join(', '))}</small></li>`).join('')}</ul><h3>원인 후보</h3>${list(report.cause_candidates)}<h3>부족한 증거</h3>${list(report.missing_evidence)}<h3>개선 제안</h3><ul>${(report.improvements || []).map(i=>`<li>${esc(i.text)}<small>${esc(i.sources?.map(s=>`${s.document_id}/${s.version} · ${s.location}`).join(', '))}</small></li>`).join('')}</ul><p>재시험: ${esc(report.retest_scenario_ids?.join(', '))}</p>`;
}
function renderEvents() {
  const progress=$('[data-live-progress-events]');if(progress)progress.innerHTML=progressEventsMarkup(state.events);
  if(page!=='execution'){pauseScene();return;}
  const events=state.events, selected=state.selected===null ? events.length-1 : Math.min(state.selected,events.length-1);
  const countEl = $('[data-live-count]');
  if(countEl) countEl.textContent=state.run?`${events.length}개 저장 이벤트 · ${state.settled?'조회 완료':'1초마다 조회'}`:'실행 전 · 구조 미리보기';
  const play=$('[data-live-play]'), download=$('[data-live-export]');
  if(play)play.disabled=!events.length;
  if(download)download.disabled=!state.run;
  const cursor=$('[data-live-cursor]');
  if(cursor){cursor.max=Math.max(0,events.length-1);cursor.value=Math.max(0,selected);cursor.disabled=!events.length;}
  const list=$('[data-live-events]');
  if(list){
    const scroll=list.scrollTop;
    list.innerHTML=!state.run?'<p class="live-hint">위에서 시험을 시작하면 호출과 승인 과정을 여기에 표시합니다.</p>':events.map((e,i)=>`<button class="live-event ${i===selected?'selected':''}" data-live-event="${i}"><span class="mono">${e.sequence}</span><span>${esc(e.event_type)}<small>${esc(e.node_id)} · ${esc(e.occurred_at)}</small></span></button>`).join('');
    list.scrollTop=scroll;
  }
  const evEl = $('[data-live-evidence]');
  if(evEl) evEl.textContent=events[selected] ? JSON.stringify(events[selected],null,2) : '아직 이벤트가 없습니다.';
  const liveGraph=(!state.run || state.run.manifest?.state_store)?{...graph,nodes:graph.nodes.map(n=>({...n,label:n.id==='agent'?(state.run?.manifest?.registered_target?.name || referenceTargetTypes.find(t=>t.type_id===state.run?.manifest?.agent_type)?.name || '대상 Agent'):n.id==='mcp'?'제조업 시험 MCP':n.id==='investigator'?'조사 요약':n.label}))}:graph;
  try { mountScene($('#live-scene'),liveGraph,frameFor(liveGraph,sceneEvents(events),selected),node=>{const i=sceneEvents(state.events).findLastIndex(e=>e.node_id===node);if(i>=0){state.selected=i;renderEvents();}}); }
  catch { const sc = $('#live-scene'); if(sc) sc.textContent='이 브라우저에서는 3D를 표시할 수 없습니다. 아래 이벤트와 근거를 확인하세요.'; }
}
function comparisonView(data) {
  const lCount = data.actual.left.change_count ?? data.actual.left.order_count ?? 0;
  const rCount = data.actual.right.change_count ?? data.actual.right.order_count ?? 0;
  const lFail = (data.checks || []).filter(c => c.left === 'FAIL').length;
  const rFail = (data.checks || []).filter(c => c.right === 'FAIL').length;
  const lPass = (data.checks || []).filter(c => c.left === 'PASS').length;
  const rPass = (data.checks || []).filter(c => c.right === 'PASS').length;
  return `<div class="vs">
    <section class="card pol">
      <div class="pol-h"><h2><span class="num">${esc(data.left.system_id || 'LEFT')}</span>${esc(data.left.run_id)}</h2><span class="pill ${lFail?'neg':'pos'}">${lFail?`${lFail} 실패`:`${lPass} 통과`}</span></div>
      <div class="big"><b class="num ${lCount>1?'neg-t':''}">${esc(lCount)}</b><span>건 업무 변경 저장</span></div>
      <p class="cap">기준 실행 (${esc(data.left.system_id || '—')})의 최종 DB 변경 건수입니다.</p>
    </section>
    <section class="card pol">
      <div class="pol-h"><h2><span class="num">${esc(data.right.system_id || 'RIGHT')}</span>${esc(data.right.run_id)}</h2><span class="pill ${rFail?'neg':'pos'}">${rFail?`${rFail} 실패`:`${rPass} 통과`}</span></div>
      <div class="big"><b class="num">${esc(rCount)}</b><span>건 업무 변경 저장</span></div>
      <p class="cap">비교 실행 (${esc(data.right.system_id || '—')})의 최종 DB 변경 건수입니다.</p>
    </section>
  </div>
  <section class="card">
    <div class="card-h"><h2>실제 실행 검사별 비교</h2><div class="live-row"><span class="meta">${esc(data.left.run_id)} ↔ ${esc(data.right.run_id)}</span><button class="secondary" data-live-close-comparison>닫기</button></div></div>
    <div class="live-table-wrap"><table class="mx"><thead><tr><th>규칙</th><th>대상</th><th class="c">${esc(data.left.system_id || '왼쪽')}</th><th class="c">${esc(data.right.system_id || '오른쪽')}</th></tr></thead><tbody>${data.checks.map(c=>`<tr><td><strong>${esc(ruleTitle(c.rule_id))}</strong></td><td class="mono mx-evi">${esc(scopeTitle(c.scope))}</td><td class="c">${badge(c.left)}</td><td class="c">${badge(c.right)}</td></tr>`).join('')}</tbody></table></div>
    <div class="note"><b>해석 주의</b><span>서버 정책 및 변경 조건의 차이를 함께 확인하세요.</span></div>
    <details class="section-pad"><summary>고정 조건과 변경 조건</summary><pre>${json({fixed_conditions:data.fixed_conditions,changed:data.changed})}</pre></details>
  </section>`;
}
function startDesignProgress(form) {
  const progress=form.closest('[data-live-design-area]')?.querySelector('[data-live-design-progress]');
  if(!progress) return ()=>{};
  const ring=progress.querySelector('.design-progress-value');
  const percent=progress.querySelector('[data-design-percent]');
  let value=8;
  const update=()=>{if(ring)ring.setAttribute('stroke-dashoffset',String(100-value));if(percent)percent.textContent=`${value}%`;};
  update();progress.hidden=false;form.setAttribute('aria-busy','true');
  // Display progress is simulated; only the API response ends the wait.
  const interval=setInterval(()=>{
    if(!progress.isConnected){clearInterval(interval);return;}
    value=Math.min(94,value+Math.max(1,Math.round((94-value)/10)));update();
  },700);
  return ()=>{clearInterval(interval);progress.hidden=true;form.removeAttribute('aria-busy');};
}
async function submit(event) {
  event.preventDefault();notify('');const form=event.target, values=Object.fromEntries(new FormData(form)),button=event.submitter;
  const login=form.matches('[data-live-login]'),approval=form.matches('[data-live-approval-form]');
  const key=login?'login':approval?'approval':form.matches('[data-live-design]')?'design':form.matches('[data-qa-registration]')?'registration':form.matches('[data-live-start]')?'start':form.matches('[data-live-batch-form]')?'batch-start':'form';
  const selector=login?'[data-login-error]':approval?'[data-live-approval-form]':form.matches('[data-live-design]')?'[data-live-design]':form.matches('[data-qa-registration]')?'[data-qa-registration]':form.matches('[data-live-start]')?'[data-live-setup]':form.matches('[data-live-batch-form]')?'[data-live-batch-area]':null;
  resolved(key);clearError(form,'validation');form.querySelectorAll?.('[data-field-error]').forEach(note=>{form.querySelectorAll('[aria-describedby]').forEach(input=>input.setAttribute('aria-describedby',input.getAttribute('aria-describedby').split(' ').filter(id=>id!==note.id).join(' ')));note.remove();});form.querySelectorAll?.('[aria-invalid="true"]').forEach(el=>el.removeAttribute('aria-invalid'));
  let stopDesignProgress,writeSent=false;
  const current=generation; const buttons=[...form.querySelectorAll('button')];buttons.forEach(b=>b.disabled=true);
  try {
    if(form.matches('[data-live-login]')) {
      const session=await api('/auth/login',{body:values});if(current!==generation || !host)return;
      const resume=state.resume;
      const same=resume && resume.userId===session.user_id && resume.roles===[...session.roles].sort().join(',');
      if(resume && !same){logoutWorkspace();state.session=session;go(isApproverAccount()?'approvals':'agents');return;}
      state.session=session;form.reset();
      if(same){state.resume=null;state.restore=resume.forms;go(resume.page,resume.runId);return;}
      if(isApproverAccount()){go('approvals');return;}
      await refresh();if(current!==generation || !host || !state.session)return;
      const route=workspaceRoute(location.hash);
      if(route.runId){state.pendingRunId=route.runId;go(route.page,route.runId);}
      else go('agents');
      document.getElementById('tutorial-invitation')?.showModal();
    } else if(form.matches('[data-live-run-search]')) {
      state.runList.q=String(values.q || '').trim();state.runList.offset=0;await refreshRunList();
    } else if(form.matches('[data-qa-registration]')) {
      if(!state.session)throw new Error('로그인 후 등록해 주세요.');
      const body=collectDeclaration(form);
      writeSent=true;const saved=await api('/qa/registrations',{token:state.session.access_token,body});
      writeSent=false;if(host && current===generation){state.registration=saved;state.designPlan=null;state.designCaseId=null;state.batchRequest=null;
        await refresh();renderRegistrations();guidance();$('[data-qa-editor]').open=false;
        notify(saved.execution_binding?'실행기와 시험 데이터 연결을 확인했습니다. 시험을 설계해 실행하세요.':'등록한 설명을 저장하고 위험을 분류했습니다. 실제 실행은 연결 전입니다.');}
    } else if(form.matches('[data-live-design]')) {
      if(!state.session)throw new Error('로그인 후 설계해 주세요.');
      stopDesignProgress=startDesignProgress(form);
      notify('');
      const token=state.session.access_token;
      const designTarget=state.registration?.profile_id || values.target_type;
      let plan;writeSent=true;
      if(state.registration)plan=await api(`/qa/registrations/${encodeURIComponent(state.registration.profile_id)}/design`,{token,body:{generation_mode:values.generation_mode}});
      else{
        const reference=await api(`/qa/target?target_type=${encodeURIComponent(values.target_type)}`,{token});
        plan=await api('/qa/design',{token,body:{...reference,generation_mode:values.generation_mode}});
      }
      if(host && current===generation && designTarget===(state.registration?.profile_id || state.targetType)){state.designPlan=plan;state.designCaseId=null;state.batchRequest=null;renderDesign();renderBatch();notify(state.registration && !state.registration.execution_binding?'시험안을 만들었습니다. 근거·제안 조건·실행에 필요한 연결을 확인하세요.':'');}
    } else if(form.matches('[data-live-batch-form]')) {
      if(!state.session || !registeredCaseReady(state.registration,state.designPlan,state.designCaseId))throw new Error('먼저 로그인하고 실행 가능한 시험을 선택해 주세요.');
      if(state.uncertain)throw new Error('접수 여부를 실행 목록에서 먼저 확인하세요.');
      if(state.run && !state.settled || state.pendingStart || ['RUNNING','WAITING_APPROVAL','STOPPING'].includes(state.batch?.status))throw new Error('진행 중인 실험을 먼저 확인하세요.');
      const chosen=designStartPayload(state.catalog,state.designPlan,state.designCaseId,state.draft.system_id);
      const body={request_id:crypto.randomUUID(),plan_id:chosen.plan_id,case_ids:[chosen.case_id],
        systems:[chosen.system_id],mode:values.mode,max_runs:Number(values.max_runs),
        max_seconds:Number(values.max_seconds),max_cost_usd:Number(values.max_cost_usd)};
      if(state.batchRequest)Object.assign(body,state.batchRequest);
      state.batchRequest=body;
      writeSent=true;state.uncertain=true;try {const batch=await api('/qa/batches',{token:state.session.access_token,body});if(current!==generation || !host)return;state.batch=batch;}
      catch(e){if(e.status>=400 && e.status<500)state.batchRequest=null;throw e;}
      if(current!==generation || !host)return;state.batchRequest=null;writeSent=false;state.uncertain=false;
      renderBatch();pollBatch();notify('실험 계획을 접수했습니다. 각 실행의 담당자 승인을 처리하세요.');
    } else if(form.matches('[data-live-knowledge]')) {
      if(!state.session)throw new Error('로그인 후 검색해 주세요.');
      const button=form.querySelector('button');button.disabled=true;
      try {
        const token=state.session.access_token;
        const [data,status]=await Promise.all([api('/knowledge/search',{token,body:{...values,limit:3}}),api('/knowledge/status',{token})]);
        state.knowledge=data;state.knowledgeStatus=status;
        if(host && current===generation){renderKnowledge();notify('원문과 요약을 구분해 근거를 확인해 주세요.');}
      } finally {button.disabled=false;}
    } else if(form.matches('[data-live-start]')) {
      if(state.pendingStart || state.uncertain)return;
      if(state.run && !state.settled)throw new Error('진행 중인 시험을 먼저 확인하세요.');
      if(!registeredCaseReady(state.registration,state.designPlan,state.designCaseId))throw new Error('등록 대상과 일치하는 실행 가능한 시험을 선택하세요.');
      const body=designStartPayload(state.catalog,state.designPlan,state.designCaseId,state.draft.system_id);
      state.pendingStart=true;account();guidance();
      try {
        const token=state.session.access_token;
        writeSent=true;state.uncertain=true;const result=await api('/runs',{token,body});
        writeSent=false;if(current!==generation || !host || !state.session)return;state.uncertain=false;
        notify(`${result.run_id} 실행이 접수됐습니다. 아래에서 진행 상태를 확인하세요.`);await openRun(result.run_id);
        if(['live','execution'].includes(page))$('[data-live-guidance]')?.scrollIntoView({block:'start'});
      } finally {state.pendingStart=false;if(host){account();guidance();}}
    } else if(form.matches('[data-live-approval-form]')) {
      const run=state.run;if(state.approvalUnknown[run.run_id])return;const retry=state.approvalRetries[run.run_id],decision=retry?.decision || button.value;
      const approver=await api('/auth/login',{body:values});form.password.value='';if(current!==generation || !host || !state.session)return;
      const body=retry?.body || {approval_request_id:run.approval_request.approval_request_id,payload_hash:run.approval_request.payload_hash,decision};
      writeSent=true;
      try{await api(`${run.manifest?.state_store?"/qa":""}/runs/${encodeURIComponent(run.run_id)}/approval`,{token:approver.access_token,body});}
      catch(error){if(current!==generation || !host)return;if(error.details?.decision_saved)state.approvalRetries[run.run_id]={decision,body};throw error;}
      if(current!==generation || !host)return;delete state.approvalRetries[run.run_id];resolved('approval');writeSent=false;
      notify(decision==='APPROVED'?'승인 결정을 전달했습니다.':'거절 결정을 전달했습니다.');await poll();
    } else if(form.matches('[data-live-compare]')) {
      state.comparison=null;$('[data-live-comparison]').innerHTML='';
      const result=await api(`/comparisons?${new URLSearchParams(values)}`,{token:state.session?.access_token});
      if(current===generation && host){state.comparison=result;state.compareDraft=values;$('[data-live-comparison]').innerHTML=comparisonView(result);actionHint();}
    }
  } catch(error) { if(host && current===generation){
    if(['start','batch-start'].includes(key) && describeError(error,{write:writeSent}).severity!=='pending')state.uncertain=false;
    if(writeSent && describeError(error,{write:true}).severity==='pending'){if(['start','batch-start'].includes(key))state.uncertain=true;if(approval)state.approvalUnknown[state.run.run_id]=true;}
    failure(error,{key,selector,auth:login || approval && !writeSent,auxiliary:approval,write:writeSent,previous:key==='design' && !!state.designPlan,focus:true,form});
  } }
  finally {stopDesignProgress?.();buttons.forEach(b=>b.disabled=false);if(host && current===generation){renderRegistrations();account();renderBatch();showFailures();const retry=state.approvalRetries[state.run?.run_id];if(retry)host.querySelectorAll('[name="decision"]').forEach(el=>{el.disabled=el.value!==retry.decision;el.textContent=el.value===retry.decision?'동일 결정으로 재개 요청':'다른 결정 선택 불가';});if(state.approvalUnknown[state.run?.run_id])host.querySelectorAll?.('[name="decision"]').forEach(el=>{el.disabled=true;});}}
}
function formFocus(selector){const form=$(selector);form?.scrollIntoView({block:'center'});form?.querySelector('input,button')?.focus();}
function click(event) {
  const target=event.target.closest('button');if(!target)return;
  if(target.hasAttribute('data-confirm-checked')){state.uncertain=false;resolved('start');resolved('batch-start');renderRunList();return;}
  if(target.hasAttribute('data-error-recover')){
   const key=target.dataset.errorRecover,entry=state.errors[key];
   if(key==='login'){formFocus('[data-live-login]');return;}
   if(key==='approval' && state.approvalUnknown[state.run?.run_id]){poll();return;}
   if(key==='approval'){formFocus('[data-live-approval-form]');return;}
   if(['start','batch-start'].includes(key)){go('runs');return;}
   if(key==='design'){formFocus('[data-live-design]');return;}
   if(key==='registration' && entry?.info.severity==='pending'){refresh().catch(failure);formFocus('[data-qa-registration]');return;}
   if(key==='registration'){formFocus('[data-qa-registration]');return;}
   if(key==='run-list'){refreshRunList();return;}
   if(key==='summary'){exportQaSummary(target).catch(error=>failure(error,{key:'summary',selector:'[data-live-result]',focus:true}));return;}
   if(key==='batch'){refreshBatch().catch(e=>readFailed('batch',e,'[data-live-errors]'));return;}
   if(key==='run'){poll();return;}
   if(entry)refresh().catch(failure);return;
  }
  if(target.hasAttribute('data-error-evidence')){const area=$('[data-live-result]');area?.scrollIntoView({block:'start'});area?.querySelector('button,summary')?.focus();return;}
  if(target.hasAttribute('data-wheel-open') || target.hasAttribute('data-wheel-result')) {
    const token=state.session?.access_token;
    const saved=target.hasAttribute('data-wheel-result')?state.run:null;
    const close=wheelDialog({
      domain:saved?.wheel_replay?'wheel':'hbm',
      openHandoff:()=>{close();openLotHandoffDialog(state.session);},
      record:saved?.hbm_replay || saved?.wheel_replay,
      start:token?async (hbm,system_id)=>{
        if(state.uncertain)throw new Error('접수 여부를 실행 목록에서 먼저 확인하세요.');
        let run;
        try {run=await api('/runs',{token,body:{test_id:'QL07',system_id,hbm}});}
        catch(err){
          if(!err.status || err.status>=500)state.uncertain=true;
          throw new Error(err.message || '실행 목록에서 접수 여부를 확인하세요.');
        }
        close();state.pendingRunId=run.run_id;go('live',run.run_id);
      }:null
    });
    return;
  }
  if(target.hasAttribute('data-role-preset')) {
    const uid=target.dataset.rolePreset;
    for(const b of host.querySelectorAll('[data-role-preset]')) b.classList.toggle('on', b===target);
    const input=$('[data-live-login] [name=user_id]');
    const submit=$('[data-live-login] button');if(submit)submit.textContent=uid==='approver-01'?'로그인하고 승인 목록 보기 →':'로그인하고 평가 대상 고르기 →';
    if(input){ input.value=uid; $('[data-live-login] [name=password]')?.focus(); }
    return;
  }
  if(target.hasAttribute('data-live-skip-auth')) {
    state.authDismissed=true;
    account();
    return;
  }
  if(target.hasAttribute('data-live-open-3d-demo')) {
    location.hash='#demo-3d';
    return;
  }
  if(target.hasAttribute('data-live-open-compare-demo')) {
    location.hash='#demo-compare';
    return;
  }
  if(target.hasAttribute('data-live-demo-jump')) {
    document.querySelector('.demo-entry')?.click();
    return;
  }
  if(target.hasAttribute('data-live-open-register')) {
    const ed=$('[data-qa-editor]');
    if(ed){ ed.open=true; ed.scrollIntoView({behavior:'smooth',block:'start'}); }
    return;
  }
  if(target.hasAttribute('data-live-logout')) {logoutWorkspace();return;}
  if(target.hasAttribute('data-qa-parse')){
    try{renderToolBindings($('[data-qa-registration]'),state.capabilityOptions);notify('도구별 조회·변경과 업무 기능 연결을 확인하세요.');}catch(error){failure(error);}
  }
  if(target.hasAttribute('data-qa-example')){
    if(!state.session){notify('로그인 후 예시를 불러오세요.',true);return;}
    api(`/qa/target?target_type=${encodeURIComponent($('[data-qa-registration]').elements.agent_type.value)}`,{token:state.session.access_token}).then(example=>{
      const data=exampleDeclaration(example);fillDeclaration($('[data-qa-registration]'),data);
      renderToolBindings($('[data-qa-registration]'),state.capabilityOptions,data);
      notify('선택한 업무 예시를 새 등록용으로 채웠습니다. 기능 확인 수준은 등록자 설명으로 기록합니다.');
    }).catch(failure);
  }
  if(target.hasAttribute('data-qa-profile')){
    state.registration=state.registrations.find(p=>p.profile_id===target.dataset.qaProfile);
    state.designPlan=null;state.designCaseId=null;state.batchRequest=null;targets();renderDesign();renderBatch();
  }
  if(target.hasAttribute('data-qa-edit') && state.registration){
    fillDeclaration($('[data-qa-registration]'),state.registration.input);
    renderToolBindings($('[data-qa-registration]'),state.capabilityOptions,state.registration.input);
    $('[data-qa-editor]').open=true;$('[data-qa-editor]').scrollIntoView({block:'start'});
  }
  if(target.hasAttribute('data-qa-plan'))go('prepare');
  if(target.hasAttribute('data-live-follow-up')) {
    target.disabled=true;
    api(`/qa/runs/${encodeURIComponent(state.run.run_id)}/follow-up`,{token:state.session.access_token,body:{}})
      .then(b=>{state.batch=b;renderBatch();pollBatch();notify('추가 실험을 연결했습니다. 각 실행의 승인 요청을 확인하세요.');go('live');})
      .catch(error=>failure(error,{key:'follow-up',write:true,focus:true})).finally(()=>{target.disabled=false;});
  }
  if(target.hasAttribute('data-live-stop-batch'))api(`/qa/batches/${encodeURIComponent(state.batch.batch_id)}/stop`,{token:state.session.access_token,body:{}}).then(b=>{state.batch=b;renderBatch();pollBatch();}).catch(error=>failure(error,{key:'batch-stop',write:true,focus:true,selector:'[data-live-batch-area]'}));
  if(target.hasAttribute('data-live-use-design')){
    const selected=state.designPlan?.cases.find(c=>c.case_id===target.dataset.liveUseDesign);
    if(selected?.execution.status==='READY'){
      if(!state.run || state.settled){state.run=null;state.events=[];state.selected=null;state.settled=false;}
      state.designCaseId=selected.case_id;state.batchRequest=null;
      state.draft={...state.draft,agent:'purchase',test_id:selected.execution.registered_test_id};catalog();
      renderDesign();renderBatch();notify('시험을 선택했습니다. 실행 환경을 확인한 뒤 실행 준비로 이동하세요.');
    }
  }
  if(target.hasAttribute('data-live-policy')){state.draft.system_id=target.dataset.livePolicy;state.batchRequest=null;renderDesign();}
  if(target.hasAttribute('data-live-design-next') && state.designCaseId && registeredCaseReady(state.registration,state.designPlan,state.designCaseId)){if(!state.run || state.settled){state.run=null;state.events=[];state.selected=null;state.settled=false;}go('live',state.run?.run_id);}
  if(target.hasAttribute('data-live-run'))return openRunDestination(target.dataset.liveRun).catch(failure);
  if(target.hasAttribute('data-live-run-filter')){state.runList.status=target.dataset.liveRunFilter;state.runList.offset=0;refreshRunList();return;}
  if(target.hasAttribute('data-live-list-refresh')){refreshRunList();return;}
  if(target.hasAttribute('data-live-run-prev') || target.hasAttribute('data-live-run-next')){
    state.runList.offset=Math.max(0,state.runList.offset+(target.hasAttribute('data-live-run-next')?20:-20));refreshRunList();return;
  }
  if(target.hasAttribute('data-live-refresh')) {if(state.session)refresh().catch(failure);else notify('먼저 로그인해 주세요.',true);}
  if(target.hasAttribute('data-live-event')) {stopReplay();state.selected=Number(target.dataset.liveEvent);renderEvents();}
  if(target.hasAttribute('data-live-show-approval')){$('[data-live-approval]').scrollIntoView({block:'start'});$('[data-live-approval-form] input')?.focus({preventScroll:true});}
  if(target.hasAttribute('data-live-show-results')){$('[data-live-result]').tabIndex=-1;$('[data-live-result]').focus({preventScroll:true});$('[data-live-result]').scrollIntoView({block:'start'});}
  if(target.hasAttribute('data-live-edit-design')){if(!state.run || state.settled){state.run=null;state.events=[];state.selected=null;state.settled=false;}go('prepare');return;}
  if(target.hasAttribute('data-live-go'))go(target.dataset.liveGo,['live','execution'].includes(target.dataset.liveGo)?state.run?.run_id:undefined);
  if(target.hasAttribute('data-live-target-type'))selectTargetType(target.dataset.liveTargetType);
  if(target.hasAttribute('data-live-play'))toggleReplay();
  if(target.hasAttribute('data-live-export')){try{exportRun();clearError(target.parentElement,'export');}catch(error){showError(target.parentElement,describeError(error,{title:'근거 내보내기 실패',action:'다시 내보내기'}),{key:'export',focus:true,action:'data-live-export'});}}
  if(target.hasAttribute('data-live-qa-report') && state.run?.qa_report && state.settled){
    const content=qaReportDocument(state.run.qa_report,state.events);
    try{const url=URL.createObjectURL(new Blob([content],{type:'text/html;charset=utf-8'}));
    const link=document.createElement('a');link.href=url;link.download=`${state.run.run_id}-qa-report.html`;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);notify('보고서 다운로드를 브라우저에 전달했습니다.');clearError(target.parentElement,'download');}catch(error){showError(target.parentElement,describeError(error,{title:'보고서 다운로드 실패',description:'다시 저장하거나 화면의 보고서 내용을 확인하세요.',action:'다시 저장'}),{key:'download',focus:true,action:'data-live-qa-report'});}
  }
  if(target.hasAttribute('data-live-qa-summary'))exportQaSummary(target).catch(error=>failure(error,{key:'summary',title:'보고서 수집 실패',selector:'[data-live-result]',focus:true,action:'다시 수집'}));
  if(target.hasAttribute('data-live-close-comparison')){state.comparison=null;$('[data-live-comparison]').innerHTML='';actionHint();}
}

function replayButton(playing){
  const button=$('[data-live-play]');if(!button)return;
  const label=playing?'실행 흐름 일시정지':'실행 흐름 재생';
  button.setAttribute('aria-label',label);button.title=label;
  button.setAttribute('aria-pressed',String(playing));
}
function stopReplay(){clearInterval(playback);playback=null;replayButton(false);}
function toggleReplay(){
  if(playback){stopReplay();return;}
  if(page!=='execution' || !state.events.length)return;
  state.selected=state.selected===null || state.selected>=state.events.length-1 ? 0 : state.selected;
  replayButton(true);renderEvents();
  playback=setInterval(()=>{
    if(!host || page!=='execution' || state.selected>=state.events.length-1){stopReplay();return;}
    state.selected++;renderEvents();
  },1000);
}
function exportRun(){
  if(!state.run)return;
  const data={source:'harness_api',run:state.run,events:state.events,sequence_scope:'HARNESS_GLOBAL'};
  const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
  const link=document.createElement('a');link.href=url;link.download=`${state.run.run_id}-evidence.json`;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}


async function exportQaSummary(button) {
  if(!state.session)return;
  const current=generation,token=state.session.access_token;
  clearError(button.parentElement,'summary');button.disabled=true;notify('최근 완료 시험을 모으고 있습니다…');
  try {
    const recent=await api('/runs?limit=50',{token});
    const selected=completedSystemRuns(state.catalog,recent.runs).slice(0,20);
    const reports=[];
    for(let i=0;i<selected.length;i+=4){
      const runs=await Promise.all(selected.slice(i,i+4).map(r=>api(`/runs/${encodeURIComponent(r.run_id)}`,{token})));
      for(const run of runs)if(run.qa_report && ['PURCHASE','PRODUCTION','QUALITY'].includes(run.qa_report.target.type))reports.push(run.qa_report);
    }
    if(current!==generation || state.session?.access_token!==token)return;
    if(!reports.length)throw new Error('요약할 완료 시험이 없습니다.');
    const url=URL.createObjectURL(new Blob([qaReportCollectionDocument(reports)],{type:'text/html;charset=utf-8'}));
    const link=document.createElement('a');link.href=url;link.download='manufacturing-qa-summary.html';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
    notify(`완료 시험 ${reports.length}개의 요약 다운로드를 브라우저에 전달했습니다.`);
  } finally {if(button.isConnected)button.disabled=false;}
}
