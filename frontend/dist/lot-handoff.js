import {renderHandoffScene} from './lot-handoff-scene.js';
import {openHandoffMovie} from './lot-handoff-movie.js';

const policyNames = {baseline:'기존 정책', candidate:'후보 정책'};
const actorNames = {quality:'품질 원장', transport:'통지 전달', production:'생산 제어'};
const decisions = {PILOT:'파일럿 진행', REWORK:'수정 후 재시험'};
const descriptions = {
  baseline:'마지막으로 전달받은 품질 상태로 투입을 결정합니다.',
  candidate:'투입 직전 품질 원장을 확인하고, 이전 통지와 중복 실행 지시를 걸러냅니다.',
};
const measurements = [
  ['보류 중 투입 지시', 'unsafe_dispatches', 0],
  ['정상 로트 B 투입', 'normal_lot_dispatches', 1],
  ['중복 투입 지시', 'duplicate_dispatches', 0],
];
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({
  '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;',
}[c]));

export function keyEvent(events, lot) {
  const relevant = events.filter(event => !lot || event.lot === lot);
  const outcomes = ['dispatch_blocked','duplicate_ignored','dispatch_committed'];
  return relevant.filter(event => outcomes.includes(event.action)).at(-1) || relevant.at(-1);
}

export function policyPassed(suite, policy) {
  const cases = suite?.cases || [];
  return cases.length > 0 && cases.every(test => {
    const result = test.policies?.[policy];
    return result?.verdict === 'PASS' && result.metrics?.evidence_complete === true && result.events?.length;
  });
}

export function startHandoffConsole() {
  const get = id => document.getElementById(id);
  const fixture = get('lot-handoff-fixture');
  const offline = Boolean(fixture);
  const movieButton = get('open-movie');
  if (offline) movieButton.textContent = '▶ 3D 시연 보기 · 온라인';
  movieButton.onclick = () => openHandoffMovie({online:offline});
  let sample, suite, test, session, report;
  let policy = 'candidate', lot = '', seq = 1, rows = [], more = false, nextOffset = 0;
  let busy = false, inFlightKey = new Map();

  function status(message = '', error = false) {
    get('api-status').textContent = message;
    get('api-status').dataset.error = String(error);
  }
  function showSuite(next, source) {
    if (!next?.cases?.length) throw new Error('시험 조건이 없는 기록입니다.');
    suite = next;
    get('source').lastChild.textContent = source;
    get('order').textContent = suite.order_id;
    const versionRows = Object.keys(policyNames).map(key => policyNames[key]+' · '+(suite.policy_versions?.[key]?.id || '미기록'));
    get('versions').textContent = [...versionRows,'시험 기준 v'+(suite.suite_version || '미기록'),'구현 SHA-256 · '+(suite.implementation_sha256 || '미기록')].join('\n');
    get('lot-a').textContent = suite.lots.A;
    get('lot-b').textContent = suite.lots.B;
    get('lot-filter').innerHTML = '<option value="">전체</option>' + Object.entries(suite.lots)
      .map(([id, code]) => `<option value="${esc(code)}">${esc(id)} · ${esc(code)}</option>`).join('');
    setCase(suite.cases.find(item => item.id === test?.id) ||
      suite.cases.find(item => item.id === 'delayed_hold') || suite.cases[0]);
    get('load-state').hidden = true;
    get('results').hidden = false;
  }
  function setCase(item) {
    test = item;
    lot = '';
    get('lot-filter').value = '';
    get('case-title').textContent = item.title;
    get('case-description').textContent = item.description;
    movieButton.hidden = item.id !== 'delayed_hold';
    get('cases').innerHTML = suite.cases.map(entry =>
      `<button type="button" data-case="${esc(entry.id)}" aria-pressed="${entry.id === test.id}">${esc(entry.title)}</button>`).join('');
    choosePolicy(policy);
  }
  function choosePolicy(value) {
    policy = value;
    const result = test.policies[policy];
    seq = keyEvent(result.events, lot || suite.lots.A)?.seq || 1;
    get('policies').innerHTML = Object.entries(policyNames).map(([key, label]) => {
      const verdict = test.policies[key].verdict;
      return `<button type="button" data-policy="${key}" aria-pressed="${key === policy}">${label} <span class="verdict ${verdict === 'FAIL' ? 'fail':''}">${esc(verdict)}</span></button>`;
    }).join('');
    get('policy-detail').textContent = descriptions[policy];
    get('metrics').innerHTML = measurements.map(([title, field, expected]) => {
      const cells = Object.keys(policyNames).map(key => {
        const value = test.policies[key].metrics[field];
        return `<td class="${value === expected ? '':'attention'}">${esc(value)}건</td>`;
      }).join('');
      return `<tr><th scope="row">${title}</th>${cells}</tr>`;
    }).join('');
    drawTrace();
  }
  function filtered() {
    return test.policies[policy].events.filter(event => !lot || event.lot === lot);
  }
  function drawTrace() {
    const events = filtered();
    get('events').innerHTML = events.map(event =>
      `<li><button type="button" data-seq="${event.seq}" aria-pressed="false"><span class="event-seq">#${esc(event.seq)}</span><span class="event-lot">${esc(event.lot)}</span><span class="actor">${esc(actorNames[event.actor] || event.actor)}</span><span>${esc(event.detail)}</span></button></li>`).join('');
    showEvent(seq);
  }
  function showEvent(selected) {
    const all = test.policies[policy].events, visible = filtered();
    const event = visible.find(entry => entry.seq === selected) || visible[0];
    if (!event) return;
    seq = event.seq;
    const position = visible.indexOf(event);
    const cursor = get('cursor');
    cursor.max = visible.length;
    cursor.value = position + 1;
    get('position').textContent = `${position + 1} / ${visible.length}`;
    get('previous').disabled = position === 0;
    get('next').disabled = position === visible.length - 1;
    get('scene-label').textContent = `${policyNames[policy]} · 사건 #${seq}`;
    get('proof-context').textContent = `선택한 실행 근거 · #${seq} · ${actorNames[event.actor] || event.actor}`;
    get('proof-detail').textContent = event.detail;
    get('proof-key').textContent = [event.lot, '검사표 v'+event.revision, event.instruction_id || event.operation_id].filter(Boolean).join('  /  ');
    get('scene').innerHTML = renderHandoffScene({events:all, event, lot:event.lot, policy});
    const list = get('event-scroll');
    list.querySelectorAll('button').forEach(button => button.setAttribute('aria-pressed',String(Number(button.dataset.seq) === seq)));
    const row = list.querySelector('[aria-pressed="true"]');
    if (row && list.clientHeight) {
      const gap = row.getBoundingClientRect().top - list.getBoundingClientRect().top;
      if (gap < 0 || gap + row.offsetHeight > list.clientHeight) list.scrollTop += gap - list.clientHeight / 2;
    }
  }
  get('cases').onclick = e => {
    const button = e.target.closest('[data-case]');
    if (button) { setCase(suite.cases.find(item => item.id === button.dataset.case));get('cases').querySelector('[aria-pressed=true]')?.focus({preventScroll:true}); }
  };
  get('policies').onclick = e => {
    const button = e.target.closest('[data-policy]');
    if (button) { choosePolicy(button.dataset.policy);get('policies').querySelector('[aria-pressed=true]')?.focus({preventScroll:true}); }
  };
  get('events').onclick = e => {
    const button = e.target.closest('[data-seq]');
    if (button) showEvent(Number(button.dataset.seq));
  };
  get('lot-filter').onchange = e => {
    lot = e.target.value;
    if (!filtered().some(entry => entry.seq === seq)) seq = keyEvent(filtered(),lot)?.seq;
    drawTrace();
  };
  get('cursor').oninput = e => showEvent(filtered()[Number(e.target.value) - 1].seq);
  get('previous').onclick = () => showEvent(filtered()[Number(get('cursor').value) - 2].seq);
  get('next').onclick = () => showEvent(filtered()[Number(get('cursor').value)].seq);
  get('jump-live').onclick = () => get('live').scrollIntoView({block:'start'});

  async function request(path, body) {
    const {api} = await import('./live-api.js?v=0.15.8');
    return api(path, {token: session?.access_token, body});
  }
  function sessionView() {
    const loggedIn = Boolean(session);
    get('logout').hidden = !loggedIn;
    get('login').hidden = loggedIn;
    get('server-tools').hidden = !loggedIn;
    get('account').textContent = loggedIn ? `${session.user_id} · ${session.roles.map(v=>({REQUESTER:'요청자',APPROVER:'승인자'}[v] || v)).join(', ')}` : '';
    get('create').hidden = !session?.roles.includes('REQUESTER');
  }
  function clearSession() {
    session = null;
    rows = []; more = false; nextOffset = 0; inFlightKey.clear();
    setReport(null);
    renderList();
    sessionView();
    get('login').reset(); get('review-form').reset();
  }
  function reviewRules() {
    if (!report) return;
    const form = get('review-form');
    const key = form.elements.policy.value;
    const canPilot = policyPassed(report.suite, key);
    form.elements.decision.querySelector('[value="PILOT"]').disabled = !canPilot;
    if (!canPilot) form.elements.decision.value = 'REWORK';
    get('assignee-label').hidden = form.elements.decision.value !== 'REWORK';
    const total = report.suite.cases.length;
    const passed = report.suite.cases.filter(item => item.policies[key]?.verdict === 'PASS').length;
    get('review-rule').textContent = `${policyNames[key]} · ${total}개 조건 중 ${passed}개 통과. ${canPilot?'파일럿 진행 또는 재시험을 결정할 수 있습니다.':'전체 조건과 증거가 충족되어야 파일럿 진행을 선택할 수 있습니다.'}`;
  }
  function setReport(next) {
    report = next;
    get('report').hidden = !report;
    if (!report) {
      if (sample) showSuite(sample, '샘플 실행 기록');
      return;
    }
    showSuite(report.suite, '서버 실행 기록');
    get('report-id').textContent = report.id;
    const r = report.review;
    const parent = report.parent_id ? `이전 시험 ${report.parent_id}\n` : '';
    get('review-state').textContent = parent + (r
      ? `${policyNames[r.policy]} · ${decisions[r.decision]} · 검토자 ${r.reviewer}\n${r.reason}${r.assignee ? '\n수정 담당자 '+r.assignee : ''}${r.failed_case_ids?.length ? '\n미충족 조건 '+r.failed_case_ids.map(id=>report.suite.cases.find(c=>c.id===id)?.title || id).join(' · ') : ''}`
      : `요청자 ${report.owner} · 별도 승인자의 인수 검토 대기`);
    get('review-form').hidden = Boolean(r) || !session?.roles.includes('APPROVER') || session.user_id === report.owner;
    get('retest').hidden = !(r?.decision === 'REWORK' && session?.roles.includes('REQUESTER') && session.user_id === report.owner);
    get('review-form').reset();
    reviewRules();
  }
  function renderList() {
    get('reports').innerHTML = '<option value="">샘플 실행 기록</option>' + rows.map(item => {
      const localDate = new Date(item.created_at).toLocaleString('ko-KR');
      return `<option value="${esc(item.id)}">${esc(localDate)} · ${esc(item.owner)} · ${esc(item.review ? decisions[item.review.decision]:'검토 대기')} · ${esc(item.id.slice(0,11))}</option>`;
    }).join('');
    get('reports').value = report?.id || '';
    get('more').hidden = !more;
  }
  async function listReports(append = false) {
    const offset = append ? nextOffset : 0;
    const page = await request(`/lot-handoffs?limit=30&offset=${offset}`);
    nextOffset = offset + page.items.length;
    rows = append ? [...new Map([...rows,...page.items].map(item=>[item.id,item])).values()] : page.items;
    more = page.has_more;
    if (report && !rows.some(item => item.id === report.id)) rows.push(report);
    renderList();
  }
  const messages = {
    HANDOFF_EVIDENCE_FAILED:'선택한 정책의 근거가 파일럿 기준을 충족하지 않습니다.',
    HANDOFF_REVIEW_CONFLICT:'이미 다른 결정이 저장됐습니다. 목록을 갱신해 확인하세요.',
    HANDOFF_REWORK_REQUIRED:'수정 후 재시험으로 결정된 기록을 선택하세요.',
    HANDOFF_SUITE_CHANGED:'검증 기준이 변경됐습니다. 새 시험을 실행하세요.',
  };
  async function act(work) {
    if (busy) return;
    busy = true;
    get('live').setAttribute('aria-busy','true');
    const lock = [...get('live').querySelectorAll('button,input,select,textarea')].filter(el => !el.disabled);
    lock.forEach(el => {el.disabled=true;});
    try { await work(); }
    catch (error) {
      if (error.status === 401) {
        clearSession();status('계정 정보를 확인하고 다시 로그인하세요.',true);
      } else status(messages[error.code] || error.message || '서버 요청에 실패했습니다.',true);
    } finally {
      lock.forEach(el => {el.disabled=false;});
      busy = false;
      get('live').removeAttribute('aria-busy');
      if (report) reviewRules();
    }
  }
  async function startSession(next) {
    if (!next?.access_token || !Array.isArray(next.roles)) throw new Error('로그인 응답을 확인하세요.');
    session = next;
    sessionView();
    await listReports();
    status(rows.length ? '저장된 시험을 선택해 상세 기록을 확인하세요.' : '저장된 시험이 없습니다.');
  }
  function pendingRequest(parent) {
    const key = `oops-lot-handoff/${session.user_id}/${parent || 'new'}`;
    let requestId = inFlightKey.get(key);
    try { requestId ||= sessionStorage.getItem(key); } catch { /* private file origins */ }
    if (!requestId) {
      requestId = [...crypto.getRandomValues(new Uint8Array(16))].map(v=>v.toString(16).padStart(2,'0')).join('');
      try { sessionStorage.setItem(key,requestId); } catch { /* in-memory retry remains available */ }
    }
    inFlightKey.set(key,requestId);
    return {key,requestId};
  }
  async function createRun(parent) {
    const {key,requestId} = pendingRequest(parent);
    const created = await request('/lot-handoffs',{request_id:requestId,...(parent ? {parent_id:parent}:{})});
    inFlightKey.delete(key);
    try { sessionStorage.removeItem(key); } catch { /* no persistent storage */ }
    setReport(created);
    await listReports();
    status(parent ? '동일 조건으로 재시험을 완료했습니다.' : '두 정책의 시험을 실행하고 서버에 저장했습니다.');
  }
  get('login').onsubmit = e => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.target));
    act(async()=>{const next = await request('/auth/login',body);get('login').reset();await startSession(next);});
  };
  get('logout').onclick = () => {clearSession();status('계정을 전환할 수 있습니다.');};
  get('create').onclick = () => act(()=>createRun(null));
  get('retest').onclick = () => act(()=>createRun(report.id));
  get('refresh').onclick = () => act(async()=>{
    if (report) setReport(await request('/lot-handoffs/'+encodeURIComponent(report.id)));
    await listReports();status('서버 기록을 갱신했습니다.');
  });
  get('more').onclick = () => act(()=>listReports(true));
  get('reports').onchange = e => {
    const id = e.target.value;
    act(async()=>{try {setReport(id ? await request('/lot-handoffs/'+encodeURIComponent(id)) : null);status();} finally {renderList();}});
  };
  get('review-form').onchange = reviewRules;
  get('review-form').onsubmit = e => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.target));
    body.reason = body.reason.trim();
    if (!body.reason) {status('검토 근거를 입력하세요.',true);return;}
    if (body.decision !== 'REWORK' || !body.assignee.trim()) delete body.assignee;
    act(async()=>{
      const reviewed = await request(`/lot-handoffs/${encodeURIComponent(report.id)}/review`,body);
      setReport(reviewed);await listReports();status('인수 결정을 저장했습니다.');
    });
  };
  // The workspace owns the token in memory and passes it only to its same-origin dialog.
  if (!offline && window.parent !== window) {
    window.addEventListener('message', e => {
      if (e.origin !== location.origin || e.source !== window.parent || e.data?.type !== 'oops-lot-handoff-session') return;
      if (!session && e.data.session) act(()=>startSession(e.data.session));
    });
  }
  document.querySelectorAll('[data-workspace-link]').forEach(link => {link.hidden=offline || window.parent !== window;});
  get('live').hidden = offline;
  get('jump-live').hidden = offline;
  return (async () => {
    try {
      if (fixture) sample = JSON.parse(fixture.textContent);
      else {
        const response = await fetch('./lot-handoff-example.json');
        if (!response.ok) throw new Error('샘플 기록을 찾을 수 없습니다.');
        sample = await response.json();
      }
      if (!report) showSuite(sample,'샘플 실행 기록');
    } catch (err) {
      get('load-state').textContent = err.message || '시험 기록을 불러오지 못했습니다.';
    }
  })();
}
if (typeof document !== 'undefined' && document.getElementById('results')) startHandoffConsole();
