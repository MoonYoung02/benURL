import test from 'node:test';
import assert from 'node:assert/strict';
import {initialState, normalizeSite, normalizeTaskURL, matches, overlaps, validateConfig, scheduled, isTightening, mutate, settle, decision, recordInterval, buildRules, siteRegex, dayKey, MINUTE, DAY, POLICY} from '../core.js';
const base=new Date(2026,9,15,12).getTime();
const config=(mode='always',extra={})=>validateConfig({mode,...extra});
const setup=(mode='always',extra={})=>{const s=initialState();mutate(s,{type:'ADD_SITE',url:'youtube.com',config:config(mode,extra)},base);return s;};
test('normalizes domain, IDN, path, and rejects non-web credentials',()=>{
  assert.deepEqual(normalizeSite('https://www.YouTube.com/shorts/?x=1'),{id:'youtube.com/shorts',host:'youtube.com',path:'/shorts',label:'youtube.com/shorts'});
  assert.match(normalizeSite('https://한글.com').host,/^xn--/);
  for(const value of ['file:///tmp/a','ftp://example.com','https://user:pass@example.com','', 'https://example.com:9999']) assert.throws(()=>normalizeSite(value));
});
test('matching respects domain and path boundaries; includes subdomains',()=>{
  const s=normalizeSite('youtube.com/shorts');
  for(const url of ['https://youtube.com/shorts','https://m.youtube.com/shorts/abc','http://www.youtube.com:3000/shorts?x=1'])assert.equal(matches(s,url),true);
  for(const url of ['https://youtube.com.evil.com/shorts','https://notyoutube.com/shorts','https://youtube.com/shortstop','https://youtube.com/Shorts','https://evil.com/?youtube.com/shorts'])assert.equal(matches(s,url),false);
});
test('DNR regex and JS matching agree on representative domains and paths',()=>{
  for(const raw of ['youtube.com','youtube.com/shorts','example.com/a.b']){
    const s=normalizeSite(raw),regex=new RegExp(siteRegex(s));
    for(const url of ['https://youtube.com/','https://www.youtube.com/watch?v=1','https://m.youtube.com/shorts/x','https://youtube.com/shortstop','https://example.com/a.b/c','https://example.com/aXb','https://evil.com/?youtube.com'])assert.equal(regex.test(url),matches(s,url),`${raw} :: ${url}`);
  }
});
test('overlapping registrations cannot override existing protections',()=>{
  const s=setup();assert.throws(()=>mutate(s,{type:'ADD_SITE',url:'m.youtube.com/shorts',config:config('quota')},base),/겹칩니다/);
  assert.equal(overlaps(normalizeSite('example.com/a'),normalizeSite('example.com/b')),false);
});
test('deletion waits a full 24h and survives serialization',()=>{
  let s=setup();mutate(s,{type:'REMOVE_SITE',siteId:s.sites[0].id},base);
  s=JSON.parse(JSON.stringify(s));settle(s,base+DAY-1);assert.equal(s.sites.length,1);
  settle(s,base+DAY);assert.equal(s.sites.length,0);assert.equal(s.pending.length,0);
});
test('quota increases delayed; decreases immediate; mode switch delayed',()=>{
  const s=setup('quota',{limitMin:20}),id=s.sites[0].id;
  mutate(s,{type:'UPDATE_SITE',siteId:id,config:config('quota',{limitMin:30})},base);assert.equal(s.sites[0].limitMin,20);assert.equal(s.pending.length,1);
  mutate(s,{type:'UPDATE_SITE',siteId:id,config:config('quota',{limitMin:10})},base);assert.equal(s.sites[0].limitMin,10);assert.equal(s.pending.length,0);
  mutate(s,{type:'UPDATE_SITE',siteId:id,config:config('schedule')},base);assert.equal(s.sites[0].mode,'quota');assert.equal(s.pending.length,1);
});
test('replacement relaxation starts a fresh full delay',()=>{
  const s=setup(),siteId=s.sites[0].id;
  mutate(s,{type:'REMOVE_SITE',siteId},base);
  mutate(s,{type:'UPDATE_SITE',siteId,config:config('quota')},base+10*MINUTE);
  assert.equal(s.pending.length,1);assert.equal(s.pending[0].applyAt,base+DAY+10*MINUTE);
});
test('cancelling changes preserves protection',()=>{
  const s=setup();mutate(s,{type:'REMOVE_SITE',siteId:s.sites[0].id},base);mutate(s,{type:'CANCEL_CHANGE',id:s.pending[0].id},base);settle(s,base+2*DAY);assert.equal(s.sites.length,1);
});
test('overnight schedule uses the start day including Sunday rollover',()=>{
  const s=config('schedule',{start:'22:00',end:'06:00',days:[0]});
  assert.equal(scheduled(s,new Date(2026,9,18,23).getTime()),true);
  assert.equal(scheduled(s,new Date(2026,9,19,5,59).getTime()),true);
  assert.equal(scheduled(s,new Date(2026,9,19,6).getTime()),false);
  assert.equal(scheduled(s,new Date(2026,9,18,5).getTime()),false);
});
test('equal start/end is full selected day; schedule widening is immediate',()=>{
  const s=config('schedule',{start:'09:00',end:'18:00',days:[1,2,3,4,5]});
  assert.equal(isTightening(s,config('schedule',{start:'08:00',end:'19:00',days:[1,2,3,4,5,6]})),true);
  assert.equal(isTightening(s,config('schedule',{start:'10:00',end:'19:00'})),false);
  assert.equal(scheduled(config('schedule',{start:'09:00',end:'09:00',days:[4]}),base),true);
});
test('focus pauses due relaxations but permits explicit work requests',()=>{
  const s=setup();mutate(s,{type:'REMOVE_SITE',siteId:s.sites[0].id},base);
  mutate(s,{type:'START_FOCUS',minutes:25},base+DAY-10*MINUTE);
  settle(s,base+DAY);assert.equal(s.sites.length,1);assert.equal(s.pending.length,1);
  mutate(s,{type:'REQUEST_WORK',url:'youtube.com/watch?v=abc',purpose:'자료 영상 확인'},base+DAY);
  assert.equal(s.task.focusException,true);
  settle(s,base+DAY+15*MINUTE);assert.equal(s.sites.length,0);
});
test('focus cannot be shortened or cancelled',()=>{
  const s=setup();mutate(s,{type:'START_FOCUS',minutes:90},base);mutate(s,{type:'START_FOCUS',minutes:5},base+MINUTE);assert.equal(s.focusUntil,base+90*MINUTE);
  assert.throws(()=>mutate(s,{type:'STOP_FOCUS'},base));
});
test('task URLs strip YouTube distractions; reject endless feeds',()=>{
  assert.equal(normalizeTaskURL('https://youtu.be/abc?si=tracking'),'https://www.youtube.com/watch?v=abc');
  assert.equal(normalizeTaskURL('https://m.youtube.com/watch?v=abc&list=foo'),'https://www.youtube.com/watch?v=abc');
  for(const url of ['youtube.com','youtube.com/shorts/abc','instagram.com','instagram.com/reels/abc','instagram.com/explore/'])assert.throws(()=>normalizeTaskURL(url));
});
test('work starts immediately, allows exact page only, expires at 15 minutes',()=>{
  const s=setup();mutate(s,{type:'REQUEST_WORK',url:'youtube.com/watch?v=abc',purpose:'발표 자료 영상 확인'},base);
  assert.equal(s.task.readyAt,base);
  mutate(s,{type:'START_WORK'},base);
  assert.equal(s.task.endsAt,base+15*MINUTE);
  assert.throws(()=>mutate(s,{type:'START_WORK'},base+MINUTE));
  assert.equal(decision(s,'https://www.youtube.com/watch?v=abc',base+6*MINUTE).blocked,false);
  assert.equal(decision(s,'https://www.youtube.com/watch?v=other',base+6*MINUTE).blocked,true);
  assert.equal(decision(s,'https://www.youtube.com/watch?v=abc&list=x',base+6*MINUTE).blocked,true);
  assert.equal(decision(s,'https://www.youtube.com/watch?v=abc',base+15*MINUTE-1).blocked,false);
  assert.equal(decision(s,'https://www.youtube.com/watch?v=abc',base+15*MINUTE).blocked,true);
  settle(s,base+15*MINUTE);assert.equal(s.task,null);
});
test('legacy waiting requests become immediately ready without consuming another request',()=>{
  const s=setup();mutate(s,{type:'REQUEST_WORK',url:'youtube.com/watch?v=abc',purpose:'발표 자료 영상 확인'},base);
  s.task.readyAt=base+5*MINUTE;
  const restored=JSON.parse(JSON.stringify(s));
  mutate(restored,{type:'START_WORK'},base+MINUTE);
  assert.equal(restored.task.startedAt,base+MINUTE);
  assert.equal(restored.task.endsAt,base+16*MINUTE);
  assert.equal(restored.days[dayKey(base)].requests,1);
});
test('work cancellations consume requests; limit is shared across sites',()=>{
  const s=setup();mutate(s,{type:'ADD_SITE',url:'instagram.com',config:config()},base);
  for(const url of ['youtube.com/watch?v=a','instagram.com/p/a/']){mutate(s,{type:'REQUEST_WORK',url,purpose:'업무 자료 확인'},base);mutate(s,{type:'END_WORK'},base);}
  assert.equal(s.days[dayKey(base)].requests,2);
  assert.throws(()=>mutate(s,{type:'REQUEST_WORK',url:'youtube.com/watch?v=b',purpose:'업무 자료 확인'},base),/2회/);
  mutate(s,{type:'REQUEST_WORK',url:'youtube.com/watch?v=b',purpose:'업무 자료 확인'},base+DAY);assert.equal(s.days[dayKey(base+DAY)].requests,1);
});
test('pending tasks expire after a 30-minute claim window',()=>{
  const s=setup();mutate(s,{type:'REQUEST_WORK',url:'youtube.com/watch?v=a',purpose:'업무 자료 확인'},base);settle(s,base+30*MINUTE-1);assert.ok(s.task);settle(s,base+30*MINUTE);assert.equal(s.task,null);assert.equal(s.days[dayKey(base)].requests,1);
});
test('quota blocks at the boundary, resets at local midnight',()=>{
  const s=setup('quota',{limitMin:1}),url='https://youtube.com/watch?v=a';recordInterval(s,url,base,base+MINUTE-1);assert.equal(decision(s,url,base+MINUTE).blocked,false);
  recordInterval(s,url,base+MINUTE-1,base+MINUTE);assert.equal(decision(s,url,base+MINUTE).blocked,true);assert.equal(decision(s,url,base+DAY).blocked,false);
});
test('usage splits midnight and hours; work is a subset of total',()=>{
  const s=setup(),from=new Date(2026,9,15,23,59,30).getTime();recordInterval(s,'https://youtube.com/watch?v=a',from,from+MINUTE,true);
  assert.equal(s.days['2026-10-15'].totalMs,30000);assert.equal(s.days['2026-10-16'].totalMs,30000);assert.equal(s.days['2026-10-15'].hours[23],30000);assert.equal(s.days['2026-10-16'].hours[0],30000);assert.equal(s.days['2026-10-16'].workMs,30000);
});
test('re-adding a removed site cannot reset today’s usage',()=>{
  const s=setup('quota',{limitMin:1}),id=s.sites[0].id;
  mutate(s,{type:'REMOVE_SITE',siteId:id},base);
  recordInterval(s,'https://youtube.com/watch?v=a',base+DAY-MINUTE,base+DAY);
  settle(s,base+DAY);mutate(s,{type:'ADD_SITE',url:'www.youtube.com',config:config('quota',{limitMin:1})},base+DAY);
  assert.equal(decision(s,'https://youtube.com/',base+DAY).blocked,true);
});
test('DNR rules block main and embedded frames; focus removes task allowance',()=>{
  const s=setup();assert.equal(buildRules(s,base,'chrome-extension://test/').length,2);
  mutate(s,{type:'REQUEST_WORK',url:'youtube.com/watch?v=a',purpose:'업무 자료 확인'},base);mutate(s,{type:'START_WORK'},base+5*MINUTE);
  const rules=buildRules(s,base+6*MINUTE,'chrome-extension://test/');assert.equal(rules.find(r=>r.action.type==='allow').priority,20);
  mutate(s,{type:'START_FOCUS',minutes:25},base+6*MINUTE);assert.equal(buildRules(s,base+6*MINUTE,'chrome-extension://test/').some(r=>r.action.type==='allow'),false);
});
test('retention removes days older than 90 days without resetting recent counters',()=>{
  const s=setup();s.days['2020-01-01']={};recordInterval(s,'https://youtube.com',base,base+MINUTE);settle(s,base);assert.equal(s.days['2020-01-01'],undefined);assert.equal(s.days[dayKey(base)].totalMs,MINUTE);
});
test('configuration rejects invalid and non-finite values',()=>{
  for(const c of [{mode:'off'},{mode:'quota',limitMin:0},{mode:'quota',limitMin:NaN},{mode:'schedule',days:[]},{mode:'schedule',start:'25:00'}])assert.throws(()=>validateConfig(c));
});

test('tracking-only sites are counted normally and blocked only during focus',()=>{
  const s=setup('track'),url='https://www.youtube.com/watch?v=a';
  assert.equal(decision(s,url,base).blocked,false);
  assert.equal(buildRules(s,base,'chrome-extension://test/').length,0);
  recordInterval(s,url,base,base+MINUTE);assert.equal(s.days[dayKey(base)].totalMs,MINUTE);
  mutate(s,{type:'START_FOCUS',minutes:25},base+MINUTE);
  assert.equal(decision(s,url,base+2*MINUTE).blocked,true);
  assert.equal(buildRules(s,base+2*MINUTE,'chrome-extension://test/').length,2);
  assert.equal(decision(s,url,base+26*MINUTE).blocked,false);
});
test('switching to tracking-only observes relaxation delay; adding protection is immediate',()=>{
  const s=setup(),siteId=s.sites[0].id;
  mutate(s,{type:'UPDATE_SITE',siteId,config:config('track')},base);
  assert.equal(s.sites[0].mode,'always');settle(s,base+DAY);assert.equal(s.sites[0].mode,'track');
  mutate(s,{type:'UPDATE_SITE',siteId,config:config('quota')},base+DAY);
  assert.equal(s.sites[0].mode,'quota');assert.equal(s.pending.length,0);
  assert.equal(isTightening(config('track'),config('track')),true);
});
test('focus work grants the selected site including search but no unrelated sites',()=>{
  const s=setup('track');mutate(s,{type:'ADD_SITE',url:'instagram.com',config:config('track')},base);
  mutate(s,{type:'START_FOCUS',minutes:25},base);
  const end=s.focusUntil;
  mutate(s,{type:'REQUEST_WORK',url:'youtube.com',purpose:'업무 참고 영상 검색'},base);
  mutate(s,{type:'START_WORK'},base);
  assert.equal(s.task.scope,'site');assert.equal(s.focusUntil,end);
  for(const url of ['https://youtube.com/','https://www.youtube.com/results?search_query=work','https://m.youtube.com/watch?v=other'])assert.equal(decision(s,url,base+MINUTE).blocked,false);
  assert.equal(decision(s,'https://instagram.com/',base+MINUTE).blocked,true);
  const allow=buildRules(s,base+MINUTE,'chrome-extension://test/').find(r=>r.action.type==='allow');
  assert.ok(new RegExp(allow.condition.regexFilter).test('https://www.youtube.com/results?search_query=work'));
  assert.equal(new RegExp(allow.condition.regexFilter).test('https://instagram.com/'),false);
  assert.equal(decision(s,'https://youtube.com/',base+15*MINUTE).blocked,true);
});
test('focus exceptions have no daily cap and do not consume regular work requests',()=>{
  const s=setup();
  for(let i=0;i<2;i++){mutate(s,{type:'REQUEST_WORK',url:'youtube.com/watch?v=a',purpose:'일반 작업 목적'},base);mutate(s,{type:'END_WORK'},base);}
  mutate(s,{type:'START_FOCUS',minutes:90},base);
  for(let i=0;i<4;i++){
    mutate(s,{type:'REQUEST_WORK',url:'youtube.com',purpose:'집중 중 자료 검색'},base+i*MINUTE);
    mutate(s,{type:'START_WORK'},base+i*MINUTE);mutate(s,{type:'END_WORK'},base+i*MINUTE+1000);
  }
  assert.equal(s.days[dayKey(base)].requests,2);assert.equal(s.days[dayKey(base)].focusRequests,4);
  assert.equal(s.workLog.length,4);
});
test('work history records purpose, actual active usage and manual end across serialization',()=>{
  const s=setup('track');mutate(s,{type:'START_FOCUS',minutes:25},base);
  mutate(s,{type:'REQUEST_WORK',url:'youtube.com',purpose:'발표용 영상 찾기'},base);mutate(s,{type:'START_WORK'},base);
  recordInterval(s,'https://youtube.com/results?search_query=private',base,base+MINUTE,true,s.task.logId);
  mutate(s,{type:'END_WORK'},base+2*MINUTE);
  const restored=JSON.parse(JSON.stringify(s)),entry=restored.workLog[0];
  assert.equal(entry.label,'youtube.com');assert.equal(entry.purpose,'발표용 영상 찾기');assert.equal(entry.focusException,true);
  assert.equal(entry.activeMs,MINUTE);assert.equal(entry.endedAt,base+2*MINUTE);assert.equal(entry.status,'ended');
  assert.equal(JSON.stringify(entry).includes('private'),false);
  assert.equal(decision(restored,'https://youtube.com/',base+2*MINUTE).blocked,true);
});
test('expiry closes history once and tracking-only access resumes when focus ends',()=>{
  const s=setup('track');mutate(s,{type:'START_FOCUS',minutes:5},base);
  mutate(s,{type:'REQUEST_WORK',url:'youtube.com',purpose:'자료 영상 확인'},base);mutate(s,{type:'START_WORK'},base);
  settle(s,base+16*MINUTE);settle(s,base+17*MINUTE);
  assert.equal(s.workLog.length,1);assert.equal(s.workLog[0].endedAt,base+15*MINUTE);assert.equal(s.workLog[0].status,'expired');
  assert.equal(decision(s,'https://youtube.com/',base+17*MINUTE).blocked,false);
});
test('site-scoped focus exception respects a registered path boundary',()=>{
  const s=initialState();mutate(s,{type:'ADD_SITE',url:'example.com/docs',config:config('track')},base);
  mutate(s,{type:'ADD_SITE',url:'example.com/feed',config:config()},base);mutate(s,{type:'START_FOCUS',minutes:25},base);
  mutate(s,{type:'REQUEST_WORK',url:'example.com/docs',purpose:'업무 문서 확인'},base);mutate(s,{type:'START_WORK'},base);
  assert.equal(decision(s,'https://example.com/docs/next',base+MINUTE).blocked,false);
  assert.equal(decision(s,'https://example.com/feed',base+MINUTE).blocked,true);
});
test('legacy state receives an empty log and old history is pruned',()=>{
  const s=setup();delete s.workLog;settle(s,base);assert.deepEqual(s.workLog,[]);
  s.workLog.push({id:'old',startedAt:new Date(2020,0,1).getTime()});settle(s,base);assert.deepEqual(s.workLog,[]);
});
