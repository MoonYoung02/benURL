import {dayKey, emptyDay, MODES, POLICY, MINUTE, decision, siteReason, isTightening, validateConfig, matches} from './core.js';
const page = document.body.dataset.page, app = document.querySelector('#app'), editor = document.querySelector('#editor');
let state, now = Date.now(), currentURL = '', rangeDays = 7, focusMinutes = 25, busy = false;
const originalURL = page === 'blocked' ? location.hash.slice(1) : '';
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const clock = time => new Date(time).toLocaleTimeString('ko-KR', {hour:'2-digit', minute:'2-digit'});
const when = time => new Date(time).toLocaleString('ko-KR', {month:'short', day:'numeric', hour:'2-digit', minute:'2-digit'});
const duration = ms => { const minutes = Math.floor(Math.max(0, ms) / MINUTE); return minutes >= 60 ? `${Math.floor(minutes/60)}시간 ${minutes%60}분` : minutes ? `${minutes}분` : ms > 0 ? '1분 미만' : '0분'; };
const remaining = time => {const seconds = Math.max(0, Math.ceil((time-now)/1000)); return `${Math.floor(seconds/60)}분 ${String(seconds%60).padStart(2,'0')}초`;};
const brand = `<a class="brand" href="dashboard.html" target="_blank"><span class="logo" aria-hidden="true">Ⅱ</span>benURL</a>`;
const button = (action, label, cls = '', extra = '') => `<button type="button" data-action="${action}" class="${cls}" ${extra}>${label}</button>`;
function configLabel(s) {
  if (s.mode === 'quota') return `하루 ${s.limitMin}분`;
  if (s.mode === 'schedule') return `${s.days.map(d=>'일월화수목금토'[d]).join('·')} ${s.start}–${s.end}${s.start === s.end ? ' (하루 종일)' : s.start > s.end ? ' (다음 날까지)' : ''}`;
  return MODES[s.mode];
}
function showToast(message) { const el=document.querySelector('#toast');el.textContent=message;el.classList.add('visible');clearTimeout(showToast.timer);showToast.timer=setTimeout(()=>el.classList.remove('visible'),4500); }
async function api(payload) { const result=await chrome.runtime.sendMessage(payload);if(!result?.ok)throw new Error(result?.error||'확장 프로그램에 연결할 수 없습니다.');return result; }
async function refresh() {
  if (busy) return;
  try { const result=await api({type:'GET_STATE'});state=result.state;now=result.now;currentURL=result.currentURL;render(); }
  catch(error){ if(!state)app.innerHTML=`<div class="card"><h2>확인할 사항이 있어요</h2><p class="error">${esc(error.message)}</p></div>`; }
}
async function send(payload, message) {
  if(busy)return;
  busy=true;
  try{const result=await api(payload);state=result.state;now=result.now;editor.close();render();if(message)showToast(message);}
  catch(error){const target=editor.open&&editor.querySelector('.error');if(target)target.textContent=error.message;else showToast(error.message);}
  finally{busy=false;}
}
function focusCard() {
  const active=state.focusUntil>now;
  return `<div class="card focus-card" id="focus"><div class="section-head"><h2>지금, 집중할 시간</h2><span aria-hidden="true">◷</span></div>${active?`<div class="number">${remaining(state.focusUntil)}</div><p class="hint">${clock(state.focusUntil)}까지 등록한 사이트를 차단합니다.<br>필요한 사이트는 업무용으로 잠시 허용할 수 있어요.</p>`:`<p class="hint">등록한 사이트를 잠시 닫고,<br>하려던 일에 자리를 내어 주세요.</p><div class="row" style="margin-top:17px"><select id="focus-minutes" aria-label="집중 시간">${[15,25,50,90,120].map(v=>`<option value="${v}" ${focusMinutes===v?'selected':''}>${v}분 집중</option>`).join('')}</select>${button('focus','시작하기','',state.sites.length?'':'disabled')}</div><p class="hint" style="margin-top:12px">집중 시간은 유지하면서, 필요한 사이트만 잠시 허용할 수 있습니다.</p>`}</div>`;
}
function taskCard(compact=false) {
  const task=state.task, day=state.days[dayKey(now)]??emptyDay(), focus=state.focusUntil>now;
  const focusWork=task ? !!task.focusException : focus;
  let body='';
  if(task){
    const active=!!task.startedAt;
    body=`<div class="task-box"><span class="tag">${active?(task.focusException?'집중 중 업무용 허용':'작업 진행 중'):'바로 시작할 수 있어요'}</span><p><strong>${active?remaining(task.endsAt):'15분 동안 필요한 작업만'}</strong></p><p>${esc(task.purpose)}</p><div class="task-url">${esc(task.url)}</div>${task.scope==='site'?`<p class="hint">${esc(task.site.label)} 안에서 자유롭게 이동할 수 있어요.</p>`:''}<div class="task-actions">${!active?button('start-work','작업 시작'):''}${button('end-work',active?'작업 끝내기':'요청 취소','secondary')}</div>${!active?`<p class="hint">${when(task.readyAt+POLICY.workClaimWindow)}까지 시작해 주세요.${task.focusException?'':`<br>취소하거나 만료되어도 오늘 요청 횟수는 복구되지 않습니다.`}</p>`:''}</div>`;
  }else{
    body=`<p class="hint">${focus?'업무에 필요한 사이트를 잠시 허용하세요.<br>집중은 계속되고, 허용한 목적과 사용 시간을 기록해요.':'필요한 페이지 하나를 정하고, 목적을 적어 주세요.<br>대기 없이 시작하고, 15분 동안만 열 수 있어요.'}</p>${compact?'':`<div class="work-explainer"><div class="step"><strong>01</strong>목적 정하기</div><div class="step"><strong>바로</strong>작업 시작하기</div><div class="step"><strong>15분</strong>작업에 사용하기</div></div>`}<div style="margin-top:14px">${button('request-work',focus?'업무용으로 잠시 허용':'작업용 접속 요청','secondary',!state.sites.length||!focus&&day.requests>=2?'disabled':'')}</div>`;
  }
  return `<section class="card" id="work"><div class="section-head"><h2>필요할 때, 필요한 만큼</h2><span class="tag">${focusWork?'횟수 제한 없이 기록':`오늘 ${day.requests}/2회 요청`}</span></div>${body}<p class="hint" style="margin-top:12px">${focusWork?'15분 허용 · 필요하면 다시 요청 · 다른 사이트는 집중 차단 유지':'요청일 기준 하루 2회 · 회당 15분 · 연장 없음'}</p></section>`;
}
function workLogCard() {
  const cutoff=dateList(rangeDays)[0].key;
  const entries=(state.workLog??[]).filter(entry=>dayKey(entry.startedAt)>=cutoff).slice().reverse();
  const labels={active:'진행 중',expired:'시간 종료',ended:'직접 종료',focus_started:'집중 시작으로 종료',cancelled:'종료'};
  return `<section class="card wide" id="work-history"><div class="section-head"><h2>업무용 허용 기록</h2><span class="tag">최근 ${rangeDays}일 · ${entries.length}회</span></div><p class="hint">어떤 목적으로 잠시 허용했는지 돌아보세요. 실제 사용 시간은 활성 탭에서 머문 시간입니다.</p><div class="work-log-list">${entries.length?entries.map(entry=>`<article class="pending-row"><div class="row between wrap"><strong>${esc(entry.label)}</strong><span class="tag">${entry.focusException?'집중 중 업무용 허용':'작업용 접속'}</span></div><p>${esc(entry.purpose)}</p><div class="row between wrap hint"><span>${when(entry.startedAt)} → ${entry.endedAt?clock(entry.endedAt):clock(entry.plannedEndAt)+' 예정'}</span><span>실제 사용 ${duration(entry.activeMs)} · ${labels[entry.status]??'종료'}</span></div></article>`).join(''):'<div class="empty">아직 업무용 허용 기록이 없어요.</div>'}</div></section>`;
}
function pendingCard() {
  if(!state.pending.length)return '';
  return `<section class="card"><div class="section-head"><h2>내일의 나에게 맡긴 변경</h2><span class="tag amber">24시간 대기</span></div>${state.pending.map(p=>`<div class="pending-row"><div class="row between"><strong>${esc(p.label)}</strong>${button('cancel-change','취소','ghost small',`data-id="${esc(p.id)}"`)}</div><p class="hint">${p.kind==='remove'?'차단 목록에서 삭제':esc(configLabel(p.config))}</p><p class="hint">${when(p.applyAt)} 이후 적용${state.focusUntil>p.applyAt?' · 집중 종료 후 적용':''}</p></div>`).join('')}</section>`;
}
function siteRows(compact=false) {
  if(!state.sites.length)return `<div class="empty">아직 등록한 사이트가 없어요.<br>시간을 되찾고 싶은 사이트부터 추가해 보세요.</div>`;
  const day=state.days[dayKey(now)]??emptyDay();
  return state.sites.map(site=>{
    const used=day.bySite[site.id]?.ms??0, reason=siteReason(state,site,now), quota=site.mode==='quota';
    const working=state.task?.startedAt && state.task.endsAt>now && matches(site,state.task.url);
    return `<div class="site-row"><div class="row"><div class="site-icon" aria-hidden="true">${esc(site.host[0].toUpperCase())}</div><div class="grow"><div class="site-name">${esc(site.label)}</div><div class="site-meta">${esc(configLabel(site))}</div></div><div style="text-align:right"><strong>${duration(used)}</strong><div class="site-meta">${working?'업무용 허용 중':reason?'차단 중':quota?duration(Math.max(0,site.limitMin*MINUTE-used))+' 남음':'접속 가능'}</div></div></div>${quota?`<div class="progress"><i style="width:${Math.min(100,used/(site.limitMin*MINUTE)*100)}%"></i></div>`:''}${!compact?`<div class="row wrap" style="margin:11px 0 0 51px"><span class="tag ${reason?'':'amber'}">${working?'업무용 허용':reason?'보호 중':site.mode==='track'?'시간만 기록':'허용 시간'}</span>${button('edit-site','설정 수정','ghost small',`data-id="${esc(site.id)}"`)}${button('remove-site','삭제 예약','ghost small',`data-id="${esc(site.id)}"`)}</div>`:''}</div>`;
  }).join('');
}
function popup() {
  const day=state.days[dayKey(now)]??emptyDay();
  return `<main class="popup"><header class="row between">${brand}<span class="tag"><span class="dot"></span>나의 시간 지키기</span></header><div class="stack"><section class="card"><div class="row between"><span class="eyebrow">TODAY’S SCREEN TIME</span><span class="hint">등록한 사이트</span></div><div class="number" style="margin:10px 0 5px">${duration(day.totalMs)}</div><p class="hint">작업용 접속 ${duration(day.workMs)} 포함</p><div class="divider"></div><div class="section-head"><h2>나의 사이트</h2>${button('add-site','＋ 추가','secondary small')}</div>${siteRows(true)}</section>${focusCard()}${taskCard(true)}${pendingCard()}</div><footer class="popup-footer"><span>기기에만 저장됩니다</span><a href="dashboard.html" target="_blank">대시보드 열기 ↗</a></footer></main>`;
}
function dateList(count, offset=0) {return Array.from({length:count},(_,i)=>{const d=new Date(now);d.setHours(12,0,0,0);d.setDate(d.getDate()-count+1+i-offset);return {key:dayKey(d.getTime()),date:d};});}
function chart() {
  const dates=dateList(7),max=Math.max(MINUTE,...dates.map(d=>state.days[d.key]?.totalMs??0));
  return `<div class="chart" aria-label="최근 7일 사용 시간">${dates.map(({key,date},i)=>{const day=state.days[key]??emptyDay();return `<div class="chart-col ${i===6?'today':''}"><span class="chart-value">${duration(day.totalMs)}</span><div class="chart-bar" style="height:${Math.max(2,day.totalMs/max*125)}px" title="${key}: ${duration(day.totalMs)}, 작업 ${duration(day.workMs)}"><i style="height:${day.totalMs?day.workMs/day.totalMs*100:0}%"></i></div><span class="chart-label">${i===6?'오늘':`${date.getMonth()+1}.${date.getDate()}`}</span></div>`;}).join('')}</div><div class="legend"><span><i></i>일반 사용</span><span><i class="work"></i>작업용 접속</span></div>`;
}
function dashboard() {
  const day=state.days[dayKey(now)]??emptyDay(),week=dateList(7).reduce((n,d)=>n+(state.days[d.key]?.totalMs??0),0),prev=dateList(7,7).reduce((n,d)=>n+(state.days[d.key]?.totalMs??0),0);
  const range=dateList(rangeDays),ranking={},hours=Array(24).fill(0);
  for(const {key} of range){const d=state.days[key];if(!d)continue;for(const [id,item] of Object.entries(d.bySite)){ranking[id]??={label:item.label,ms:0,workMs:0};ranking[id].ms+=item.ms;ranking[id].workMs+=item.workMs;}d.hours.forEach((v,i)=>hours[i]+=v);}
  const rank=Object.values(ranking).sort((a,b)=>b.ms-a.ms),max=Math.max(MINUTE,...rank.map(r=>r.ms)),hourMax=Math.max(MINUTE,...hours);
  return `<div class="layout"><aside class="sidebar">${brand}<nav aria-label="대시보드 메뉴"><a href="#overview">◷ &nbsp; 나의 시간</a><a href="#sites">⊞ &nbsp; 사이트 관리</a><a href="#work">↗ &nbsp; 작업용 접속</a></nav><footer><span class="local-icon">◉ &nbsp; 이 기기에만 저장</span>방문 기록을 서버로 보내지 않아요.<br>내 시간의 주인은 나니까요.<div style="margin-top:18px">benURL · v1.1.0</div></footer></aside><main class="main" id="overview"><header class="page-header"><div><div class="eyebrow">MAKE ROOM FOR YOUR DAY</div><h1>나의 시간으로 돌아오기</h1><p>얼마나 썼는지 알아차리는 것부터, 조금씩.</p></div>${button('add-site','＋ 사이트 추가')}</header><section class="stats"><div class="card stat"><span class="hint">오늘의 미디어 시간</span><div class="number">${duration(day.totalMs)}</div><span class="hint">현재 보고 있는 등록 사이트 기준</span></div><div class="card stat"><span class="hint">최근 7일</span><div class="number">${duration(week)}</div><span class="hint">${prev?`이전 7일보다 ${duration(Math.abs(week-prev))} ${week>prev?'더 사용했어요':week<prev?'덜 사용했어요':'· 같은 수준이에요'}`:'기록이 쌓이면 지난주와 비교할 수 있어요'}</span></div><div class="card stat"><span class="hint">오늘 목적을 정하고 쓴 시간</span><div class="number">${duration(day.workMs)}</div><span class="hint">일반 요청 ${day.requests}/2회 · 집중 중 요청 ${day.focusRequests??0}회</span></div></section><div class="dashboard-grid"><div class="stack"><section class="card"><div class="section-head"><h2>한 주의 흐름</h2><span class="tag">최근 7일</span></div>${chart()}</section><section class="card" id="sites"><div class="section-head"><h2>나의 사이트 <span class="muted">${state.sites.length}</span></h2>${button('add-site','＋ 추가','secondary small')}</div><p class="hint">제한 강화는 즉시, 완화와 삭제는 24시간 뒤 적용됩니다.</p>${siteRows()}</section>${pendingCard()}</div><div class="stack">${focusCard()}${taskCard()}</div><section class="card wide"><div class="section-head"><h2>어디에서, 언제 머물렀을까</h2><select id="range-days" class="select-small" aria-label="통계 기간"><option value="7" ${rangeDays===7?'selected':''}>최근 7일</option><option value="30" ${rangeDays===30?'selected':''}>최근 30일</option></select></div><div class="dashboard-grid"><div>${rank.length?rank.map(r=>`<div class="ranking-row"><div class="site-name">${esc(r.label)}</div><strong>${duration(r.ms)}</strong><div class="progress"><i style="width:${r.ms/max*100}%"></i></div><span class="hint">작업용 접속 ${duration(r.workMs)}</span></div>`).join(''):'<div class="empty">사용 기록이 쌓이면 사이트별 시간을 보여드릴게요.</div>'}</div><div><p class="hint" style="margin-bottom:18px">시간대별 사용 · 기기의 현지 시각</p><div class="hours" aria-label="시간대별 사용량">${hours.map((v,i)=>`<div class="hour" style="height:${Math.max(3,v/hourMax*90)}px" title="${i}시: ${duration(v)}" aria-label="${i}시 ${duration(v)}"></div>`).join('')}</div><div class="hour-axis"><span>00시</span><span>06시</span><span>12시</span><span>18시</span><span>23시</span></div><p class="hint" style="margin-top:22px">활성 창의 선택된 탭만 기록합니다. 자리 비움·화면 잠금은 제외하며, 활성 탭에서 영상이 재생되면 입력이 없어도 기록합니다.</p></div></div></section>${workLogCard()}</div><footer class="privacy"><p>기록은 최근 90일 동안 기기에 보관됩니다.<br>백그라운드 재생·다른 브라우저는 집계하지 않아요.</p>${button('export','기록 내보내기 ↓','secondary small')}</footer></main></div>`;
}
function blocked() {
  const result=decision(state,originalURL,now),site=result.site;
  return `<main class="blocked-page"><header>${brand}</header><div class="blocked-hero"><div class="pause-art" aria-hidden="true">Ⅱ</div><div class="eyebrow" style="margin-bottom:13px">A LITTLE PAUSE, A LITTLE SPACE</div><h1>${result.blocked?'잠깐, 하려던 일이 있었죠.':'다시 선택할 수 있는 시간이에요.'}</h1><p>${result.blocked?'지금의 멈춤은, 내가 미리 정해둔 약속이에요.<br>이 시간을 어디에 쓰고 싶었는지 떠올려 보세요.':'현재 이 주소에 적용되는 차단이 없습니다.'}</p><div class="blocked-domain">${esc(site?.label||safeHost(originalURL)||'benURL')} · ${esc(result.reason||'접속 가능')}</div></div>${!result.blocked&&/^https?:\/\//.test(originalURL)?`<div style="text-align:center">${button('retry','페이지로 돌아가기')}</div>`:''}${state.focusUntil>now?focusCard():''}${taskCard()}<div class="foot"><a href="dashboard.html">나의 시간 대시보드 ↗</a></div></main>`;
}
function safeHost(url){try{const u=new URL(url);return ['http:','https:'].includes(u.protocol)?u.hostname:'';}catch{return '';}}
function render(){if(!state)return;app.innerHTML=page==='popup'?popup():page==='blocked'?blocked():dashboard();}

function siteDialog(id) {
  const site=state.sites.find(s=>s.id===id),defaults=site??{mode:'always',limitMin:20,start:'09:00',end:'18:00',days:[1,2,3,4,5]};
  const prefill=safeHost(currentURL);
  editor.innerHTML=`${button('close','×','ghost close','aria-label="닫기"')}<h2>${site?'사이트 설정':'나의 시간에 경계 만들기'}</h2><p class="hint">${site?'제한을 느슨하게 바꾸면 24시간 뒤 적용됩니다.':'시간만 기록하거나, 평소에도 차단할 방식을 선택하세요.'}</p><form id="site-form" data-id="${esc(id||'')}"><div class="field"><label for="site-url">사이트 주소</label><input id="site-url" name="url" placeholder="youtube.com 또는 example.com/feed" value="${esc(site?.label??prefill)}" required ${site?'readonly':''}><p class="hint">하위 도메인 포함 · 경로 아래 전체 포함 · 검색 매개변수 제외</p></div><div class="field"><label for="site-mode">차단 방식</label><select id="site-mode" name="mode">${Object.entries(MODES).map(([value,label])=>`<option value="${value}" ${defaults.mode===value?'selected':''}>${label}</option>`).join('')}</select></div><div class="field" data-mode="quota"><label for="site-limit">하루 사용 한도 (분)</label><input id="site-limit" type="number" name="limitMin" min="1" max="1440" value="${defaults.limitMin}"></div><div data-mode="schedule"><div class="fields"><div class="field"><label for="site-start">차단 시작</label><input id="site-start" type="time" name="start" value="${defaults.start}"></div><div class="field"><label for="site-end">차단 종료</label><input id="site-end" type="time" name="end" value="${defaults.end}"></div></div><div class="field"><label>차단 시작 요일</label><div class="days">${[1,2,3,4,5,6,0].map(d=>`<label class="day"><input type="checkbox" name="days" value="${d}" ${defaults.days.includes(d)?'checked':''}><span>${'일월화수목금토'[d]}</span></label>`).join('')}</div><p class="hint">종료가 시작보다 이르면 다음 날까지, 같으면 하루 종일 차단합니다.</p></div></div><div class="notice">차단 안 함은 평소에 시간만 기록하고 집중 중에는 차단합니다.<br>${site?'기존 제한 완화는 24시간 뒤 적용됩니다. 변경 예약은 새 요청으로 대체됩니다.':'등록하면 바로 적용됩니다. 삭제와 제한 완화는 24시간을 기다려야 해요.'}</div><p class="error" role="alert"></p><div class="form-actions">${button('close','취소','secondary')}<button type="submit">${site?'변경 저장':'사이트 등록'}</button></div></form>`;
  editor.showModal();updateMode();
}
function updateMode(){const mode=editor.querySelector('[name=mode]')?.value;editor.querySelectorAll('[data-mode]').forEach(el=>{el.hidden=el.dataset.mode!==mode;el.querySelectorAll('input').forEach(input=>input.disabled=el.hidden);});}
function workDialog(){
  const focus=state.focusUntil>now;
  let prefill=page==='blocked'?originalURL:/^https?:/.test(currentURL)?currentURL:'';
  if(!prefill&&state.sites.length===1)prefill='https://'+state.sites[0].label;
  editor.innerHTML=`${button('close','×','ghost close','aria-label="닫기"')}<h2>${focus?'업무에 필요한 사이트인가요?':'무엇을 하러 들어가나요?'}</h2><p class="hint">${focus?'집중 모드를 유지하면서 필요한 사이트만 잠시 허용해요.':'페이지 하나와 목적 하나. 끝나면 다시 내 시간으로.'}</p><form id="work-form"><div class="field"><label for="work-url">${focus?'잠시 허용할 사이트 주소':'작업할 정확한 페이지 주소'}</label><input id="work-url" name="url" required placeholder="${focus?'https://www.youtube.com':'https://www.youtube.com/watch?v=…'}" value="${esc(prefill)}"><p class="hint">${focus?'등록한 사이트 범위 안에서 검색과 페이지 이동을 허용합니다. 다른 사이트는 계속 차단됩니다.':'등록한 사이트의 특정 주소만 열립니다. 다른 페이지 이동은 기존 차단 규칙을 따릅니다.'}</p></div><div class="field"><label for="work-purpose">접속 목적</label><textarea id="work-purpose" name="purpose" minlength="5" maxlength="200" required placeholder="예: 발표 자료에 필요한 영상 확인"></textarea></div><div class="notice">${focus?'바로 허용 → 15분 사용 → 집중 차단으로 복귀<br>횟수 제한 없이 요청할 수 있어요. 사이트·목적·허용 시각·실제 사용 시간을 기록합니다.':'대기 없이 시작 → 15분 접속 → 자동 종료<br>하루 2회 요청할 수 있고, 취소해도 횟수는 복구되지 않습니다.'}<br>요청 후 30분 안에 시작해 주세요.</div><p class="error" role="alert"></p><div class="form-actions">${button('close','돌아가기','secondary')}<button type="submit">작업 접속 요청</button></div></form>`;editor.showModal();
}
document.addEventListener('click',event=>{
  const el=event.target.closest('[data-action]');if(!el||el.disabled)return;
  const action=el.dataset.action,id=el.dataset.id;
  if(action==='close')editor.close();
  if(action==='add-site')siteDialog();
  if(action==='edit-site')siteDialog(id);
  if(action==='request-work')workDialog();
  if(action==='focus')send({type:'START_FOCUS',minutes:focusMinutes},'집중 시간을 시작했어요.');
  if(action==='cancel-change')send({type:'CANCEL_CHANGE',id},'변경 예약을 취소했어요.');
  if(action==='start-work')send({type:'START_WORK'},'15분의 작업 시간이 시작되었어요.');
  if(action==='end-work')send({type:'END_WORK'},'작업용 접속을 종료했어요.');
  if(action==='retry'&&/^https?:\/\//.test(originalURL))location.href=originalURL;
  if(action==='remove-site')send({type:'REMOVE_SITE',siteId:id},'삭제를 예약했어요. 24시간 뒤 적용됩니다.');
  if(action==='export'){const blob=new Blob([JSON.stringify({exportedAt:new Date().toISOString(),days:state.days,workLog:state.workLog??[]},null,2)],{type:'application/json'});const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=`benurl-time-${dayKey(now)}.json`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
});
document.addEventListener('change',event=>{
  if(event.target.id==='site-mode')updateMode();
  if(event.target.id==='focus-minutes')focusMinutes=Number(event.target.value);
  if(event.target.id==='range-days'){rangeDays=Number(event.target.value);render();}
});
document.addEventListener('submit',event=>{
  if(!['site-form','work-form'].includes(event.target.id))return;event.preventDefault();
  const form=event.target,data=new FormData(form);
  if(form.id==='work-form'){send({type:'REQUEST_WORK',url:data.get('url'),purpose:data.get('purpose')},'바로 작업을 시작할 수 있어요.');return;}
  const id=form.dataset.id,old=state.sites.find(s=>s.id===id);
  const config={mode:data.get('mode'),limitMin:Number(data.get('limitMin')??old?.limitMin??20),start:data.get('start')??old?.start??'09:00',end:data.get('end')??old?.end??'18:00',days:data.has('days')?data.getAll('days').map(Number):data.get('mode')==='schedule'?[]:old?.days??[1,2,3,4,5]};
  try{validateConfig(config);}catch(error){form.querySelector('.error').textContent=error.message;return;}
  send({type:id?'UPDATE_SITE':'ADD_SITE',siteId:id,url:data.get('url'),config},id&&!isTightening(old,config)?'변경을 예약했어요. 24시간 뒤 적용됩니다.':'설정을 바로 적용했어요.');
});
refresh();
setInterval(()=>{if(!editor.open&&!['INPUT','SELECT','TEXTAREA'].includes(document.activeElement?.tagName))refresh();},5000);
setInterval(()=>{if(!editor.open&&!busy&&state&&(state.task||state.focusUntil>now)){now=Date.now();if(!['INPUT','SELECT','TEXTAREA'].includes(document.activeElement?.tagName))render();}},1000);
