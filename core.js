export const MINUTE = 60_000;
export const DAY = 24 * 60 * MINUTE;
export const POLICY = Object.freeze({changeDelay: DAY, workWait: 0, workDuration: 15 * MINUTE, workRequests: 2, workClaimWindow: 30 * MINUTE});
export const MODES = {track: '차단 안 함 · 시간만 기록', always: '항상 차단', quota: '하루 한도', schedule: '시간대 차단', work: '작업용 접속만'};

export function initialState() {
  return {version: 2, sites: [], pending: [], focusUntil: 0, task: null, workLog: [], days: {}, lastSeen: 0};
}
export function dayKey(time = Date.now()) {
  const d = new Date(time);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export function emptyDay() { return {totalMs: 0, workMs: 0, requests: 0, focusRequests: 0, bySite: {}, hours: Array(24).fill(0)}; }
export function httpURL(input) {
  const raw = String(input || '').trim();
  if (!raw || raw.length > 1500) throw new Error('올바른 웹 주소를 입력해 주세요. (최대 1,500자)');
  let u;
  try { u = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`); }
  catch { throw new Error('올바른 웹 주소를 입력해 주세요.'); }
  if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password || !u.hostname.includes('.') && u.hostname !== 'localhost') throw new Error('http 또는 https 웹 주소만 등록할 수 있습니다.');
  return u;
}
export function normalizeSite(input) {
  const u = httpURL(input);
  if (u.port) throw new Error('포트 번호를 제외한 주소를 입력해 주세요. 모든 포트에 적용됩니다.');
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  const path = u.pathname.replace(/\/+$/, '') || '/';
  if (host.length + path.length > 350) throw new Error('사이트 주소는 350자 이내로 입력해 주세요.');
  return {id: host + path, host, path, label: host + (path === '/' ? '' : path)};
}
export function normalizeTaskURL(input) {
  const u = httpURL(input);
  if (u.hostname === 'youtu.be') return normalizeTaskURL(`https://www.youtube.com/watch?v=${encodeURIComponent(u.pathname.slice(1))}`);
  if (/(^|\.)youtube\.com$/.test(u.hostname)) {
    if (u.pathname !== '/watch' || !u.searchParams.get('v')) throw new Error('YouTube 작업 접속에는 특정 영상의 watch?v= 주소를 입력해 주세요.');
    return `https://www.youtube.com/watch?v=${encodeURIComponent(u.searchParams.get('v'))}`;
  }
  if (/(^|\.)instagram\.com$/.test(u.hostname) && (/^\/(reels?|explore)(\/|$)/.test(u.pathname) || u.pathname === '/')) throw new Error('Instagram 홈·Reels·탐색 대신 필요한 게시물이나 메시지 주소를 입력해 주세요.');
  u.hash = '';
  return u.href;
}
export function matches(site, raw) {
  try {
    const u = new URL(raw);
    return ['http:', 'https:'].includes(u.protocol) && (u.hostname === site.host || u.hostname.endsWith(`.${site.host}`)) && (site.path === '/' || u.pathname === site.path || u.pathname.startsWith(site.path + '/'));
  } catch { return false; }
}
export function overlaps(a, b) {
  const hosts = a.host === b.host || a.host.endsWith('.' + b.host) || b.host.endsWith('.' + a.host);
  const paths = a.path === '/' || b.path === '/' || a.path === b.path || a.path.startsWith(b.path + '/') || b.path.startsWith(a.path + '/');
  return hosts && paths;
}
export function validateConfig(raw) {
  if (!Object.hasOwn(MODES, raw.mode)) throw new Error('차단 방식을 선택해 주세요.');
  const limitMin = Number(raw.limitMin ?? 20);
  const start = String(raw.start ?? '09:00'), end = String(raw.end ?? '18:00');
  const days = [...new Set(raw.days ?? [1, 2, 3, 4, 5])].sort();
  if (!Number.isInteger(limitMin) || limitMin < 1 || limitMin > 1440) throw new Error('하루 한도는 1~1,440분이어야 합니다.');
  if (![start, end].every(v => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(v))) throw new Error('시간을 확인해 주세요.');
  if (!days.length || days.some(d => !Number.isInteger(d) || d < 0 || d > 6)) throw new Error('요일을 하나 이상 선택해 주세요.');
  return {mode: raw.mode, limitMin, start, end, days};
}
function minuteOfDay(s) { const [h, m] = s.split(':').map(Number); return h * 60 + m; }
export function scheduled(config, time) {
  const d = new Date(time), minute = d.getHours() * 60 + d.getMinutes(), weekday = d.getDay();
  const start = minuteOfDay(config.start), end = minuteOfDay(config.end);
  if (start === end) return config.days.includes(weekday);
  if (start < end) return config.days.includes(weekday) && minute >= start && minute < end;
  return config.days.includes(weekday) && minute >= start || config.days.includes((weekday + 6) % 7) && minute < end;
}
export function isTightening(before, after) {
  if (before.mode === 'track') return true;
  if (after.mode === 'track') return false;
  if (after.mode === 'always' || after.mode === 'work') return true;
  if (before.mode !== after.mode) return false;
  if (after.mode === 'quota') return after.limitMin <= before.limitMin;
  // Compare every minute of a local, non-DST reference week; catches overnight schedules.
  const monday = new Date(2026, 0, 5).getTime();
  for (let n = 0; n < 7 * 1440; n++) if (scheduled(before, monday + n * MINUTE) && !scheduled(after, monday + n * MINUTE)) return false;
  return true;
}
export function workActive(state, now) { return !!(state.task?.startedAt && state.task.endsAt > now); }
export function siteReason(state, site, now) {
  if (state.focusUntil > now) return '집중 시간이 진행 중입니다';
  if (site.mode === 'always' || site.mode === 'work') return site.mode === 'work' ? '작업용 접속만 허용한 사이트입니다' : '항상 차단한 사이트입니다';
  if (site.mode === 'schedule' && scheduled(site, now)) return '예약한 차단 시간입니다';
  const used = state.days[dayKey(now)]?.bySite[site.id]?.ms ?? 0;
  if (site.mode === 'quota' && used >= site.limitMin * MINUTE) return '오늘의 사용 시간을 모두 사용했습니다';
  return null;
}
export function decision(state, raw, now) {
  const sites = state.sites.filter(s => matches(s, raw));
  if (!sites.length) return {blocked: false, registered: false};
  const site = sites[0];
  let exact = false;
  try { const u = new URL(raw); u.hash = ''; exact = u.href === state.task?.url; } catch {}
  const allowed = state.task?.scope === 'site' ? matches(state.task.site, raw) : exact;
  if (workActive(state, now) && allowed) return {blocked: false, registered: true, working: true, site};
  const reason = sites.map(s => siteReason(state, s, now)).find(Boolean);
  return {blocked: !!reason, reason, registered: true, working: false, site};
}
export function settle(state, now) {
  state.workLog ??= [];
  state.version = 2;
  // Make pending requests from versions with a waiting period ready immediately.
  if (state.task && !state.task.startedAt && state.task.readyAt > now) state.task.readyAt = now;
  // A pending relaxation never takes effect during an active focus session.
  if (state.focusUntil <= now) {
    for (const p of state.pending.filter(p => p.applyAt <= now)) {
      const i = state.sites.findIndex(s => s.id === p.siteId);
      if (i >= 0) p.kind === 'remove' ? state.sites.splice(i, 1) : Object.assign(state.sites[i], p.config);
    }
    state.pending = state.pending.filter(p => p.applyAt > now);
  }
  if (state.task?.endsAt && state.task.endsAt <= now) finishTask(state, state.task.endsAt, 'expired');
  if (state.task?.focusException && !state.task.startedAt && state.focusUntil <= now) finishTask(state, now, 'cancelled');
  if (state.task && (!state.task.startedAt && state.task.readyAt + POLICY.workClaimWindow <= now || !state.sites.some(s => matches(s, state.task.url)))) finishTask(state, now, 'cancelled');
  const cutoff = dayKey(now - 90 * DAY);
  for (const key of Object.keys(state.days)) if (key < cutoff) delete state.days[key];
  state.workLog = state.workLog.filter(entry => dayKey(entry.startedAt) >= cutoff);
  state.lastSeen = Math.max(now, state.lastSeen || 0);
}
function finishTask(state, now, status) {
  const entry = state.workLog?.find(entry => entry.id === state.task?.logId);
  if (entry && !entry.endedAt) { entry.endedAt = now; entry.status = status; }
  state.task = null;
}
export function mutate(state, action, now) {
  settle(state, now);
  switch (action.type) {
    case 'ADD_SITE': {
      if (state.sites.length >= 100) throw new Error('사이트는 최대 100개까지 등록할 수 있습니다.');
      const site = {...normalizeSite(action.url), ...validateConfig(action.config)};
      if (state.sites.some(s => overlaps(s, site))) throw new Error('이미 등록한 사이트와 주소 범위가 겹칩니다. 기존 설정을 수정해 주세요.');
      state.sites.push(site);
      break;
    }
    case 'UPDATE_SITE':
    case 'REMOVE_SITE': {
      const site = state.sites.find(s => s.id === action.siteId);
      if (!site) throw new Error('등록된 사이트를 찾을 수 없습니다.');
      const config = action.type === 'UPDATE_SITE' ? validateConfig(action.config) : null;
      state.pending = state.pending.filter(p => p.siteId !== site.id);
      if (config && isTightening(site, config)) Object.assign(site, config);
      else state.pending.push({id: `${site.id}:${now}`, siteId: site.id, label: site.label, kind: config ? 'update' : 'remove', config, applyAt: now + POLICY.changeDelay});
      break;
    }
    case 'CANCEL_CHANGE': state.pending = state.pending.filter(p => p.id !== action.id); break;
    case 'START_FOCUS': {
      const minutes = Number(action.minutes);
      if (!Number.isInteger(minutes) || minutes < 5 || minutes > 480) throw new Error('집중 시간은 5~480분으로 설정해 주세요.');
      state.focusUntil = Math.max(state.focusUntil, now + minutes * MINUTE);
      finishTask(state, now, 'focus_started');
      break;
    }
    case 'REQUEST_WORK': {
      if (state.task) throw new Error('이미 대기 중이거나 진행 중인 작업 접속이 있습니다.');
      const focusException = state.focusUntil > now;
      const input = httpURL(action.url); input.hash = '';
      const url = focusException ? input.href : normalizeTaskURL(action.url);
      const site = state.sites.find(s => matches(s, url));
      if (!site) throw new Error('목록에 등록한 사이트의 주소를 입력해 주세요.');
      const purpose = String(action.purpose || '').trim();
      if (purpose.length < 5 || purpose.length > 200) throw new Error('접속 목적을 5~200자로 적어 주세요.');
      const day = state.days[dayKey(now)] ??= emptyDay();
      if (!focusException && day.requests >= POLICY.workRequests) throw new Error('오늘의 작업 접속 요청 2회를 모두 사용했습니다.');
      if (focusException) day.focusRequests = (day.focusRequests ?? 0) + 1;
      else day.requests++;
      state.task = {url, purpose, requestedAt: now, readyAt: now + POLICY.workWait, startedAt: null, endsAt: null,
        focusException, scope: focusException ? 'site' : 'page', site: {id: site.id, host: site.host, path: site.path, label: site.label}};
      break;
    }
    case 'START_WORK': {
      if (!state.task || state.task.startedAt) throw new Error('시작할 수 있는 작업 접속 요청이 없습니다.');
      if (state.task.focusException && state.focusUntil <= now) throw new Error('집중 시간이 종료되었습니다. 필요한 경우 작업 접속을 새로 요청해 주세요.');
      state.task.startedAt = now;
      state.task.endsAt = now + POLICY.workDuration;
      state.task.logId = `${now}-${state.workLog.length}`;
      state.workLog.push({id: state.task.logId, label: state.task.site?.label ?? state.sites.find(s => matches(s, state.task.url))?.label,
        purpose: state.task.purpose, startedAt: now, plannedEndAt: state.task.endsAt, endedAt: null,
        focusException: !!state.task.focusException, status: 'active', activeMs: 0});
      break;
    }
    case 'END_WORK': finishTask(state, now, 'ended'); break;
    default: throw new Error('지원하지 않는 요청입니다.');
  }
  return state;
}
export function recordInterval(state, raw, start, end, working = false, logId = null) {
  const sites = state.sites.filter(s => matches(s, raw));
  if (!sites.length || end <= start) return;
  if (working && logId) {
    const entry = state.workLog?.find(entry => entry.id === logId);
    if (entry) entry.activeMs += Math.max(0, Math.min(end, entry.endedAt ?? entry.plannedEndAt) - Math.max(start, entry.startedAt));
  }
  // Split at local hour and midnight boundaries, including DST transitions.
  let cursor = start;
  while (cursor < end) {
    const d = new Date(cursor), next = new Date(cursor);
    next.setMinutes(60, 0, 0);
    const boundary = Math.min(end, Math.max(cursor + 1, next.getTime()));
    const ms = boundary - cursor, day = state.days[dayKey(cursor)] ??= emptyDay();
    day.totalMs += ms; if (working) day.workMs += ms;
    day.hours[d.getHours()] += ms;
    for (const site of sites) {
      const entry = day.bySite[site.id] ??= {label: site.label, ms: 0, workMs: 0};
      entry.ms += ms; if (working) entry.workMs += ms;
    }
    cursor = boundary;
  }
}
export function escapeRegex(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
export function siteRegex(site) {
  return `^https?://([a-zA-Z0-9_-]+\\.)*${escapeRegex(site.host)}(:[0-9]+)?${site.path === '/' ? '/' : escapeRegex(site.path) + '(/|[?#]|$)'}`;
}
export function buildRules(state, now, extensionURL) {
  const rules = [];
  let id = 1;
  for (const site of state.sites) if (siteReason(state, site, now)) {
    rules.push({id: id++, priority: 10, action: {type: 'redirect', redirect: {regexSubstitution: `${extensionURL}blocked.html#\\0`}}, condition: {regexFilter: siteRegex(site), isUrlFilterCaseSensitive: true, resourceTypes: ['main_frame']}});
    // Embedded players must not provide an alternate route around a full-site block.
    rules.push({id: id++, priority: 10, action: {type: 'block'}, condition: {regexFilter: siteRegex(site), isUrlFilterCaseSensitive: true, resourceTypes: ['sub_frame']}});
  }
  if (workActive(state, now)) rules.push({id: id++, priority: 20, action: {type: 'allow'}, condition: {
    regexFilter: state.task.scope === 'site' ? siteRegex(state.task.site) : `^${escapeRegex(state.task.url)}$`,
    isUrlFilterCaseSensitive: true, resourceTypes: state.task.scope === 'site' ? ['main_frame', 'sub_frame'] : ['main_frame']}});
  return rules;
}
