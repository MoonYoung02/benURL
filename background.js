import {initialState, mutate, settle, decision, recordInterval, buildRules, siteRegex, escapeRegex, MINUTE} from './core.js';

let state, tracker = null, loaded = false, ruleSignature = '', queue = Promise.resolve();
const extensionURL = chrome.runtime.getURL('');
const serialized = fn => {
  const next = queue.then(fn);
  queue = next.catch(error => console.error('benURL:', error));
  return next;
};

async function load() {
  if (loaded) return;
  const stored = await chrome.storage.local.get('state');
  state = stored.state ?? initialState();
  tracker = (await chrome.storage.session.get('tracker')).tracker ?? null;
  await chrome.storage.local.setAccessLevel({accessLevel: 'TRUSTED_CONTEXTS'});
  chrome.idle.setDetectionInterval(60);
  await chrome.alarms.create('heartbeat', {periodInMinutes: 0.5});
  loaded = true;
}

function account(now) {
  if (tracker?.enabled && now > tracker.at) {
    // Never charge a long suspended/asleep interval to a site.
    let end = now - tracker.at <= 45_000 ? now : tracker.at;
    if (tracker.working && tracker.endsAt) end = Math.min(end, tracker.endsAt);
    recordInterval(state, tracker.url, tracker.at, end, tracker.working, tracker.logId);
  }
  if (tracker) tracker.at = now;
}

async function refreshTracker(now) {
  const win = await chrome.windows.getLastFocused({populate: true}).catch(() => null);
  const tab = win?.focused ? win.tabs?.find(t => t.active) : null;
  if (!tab?.url || !/^https?:/.test(tab.url)) { tracker = null; return; }
  const result = decision(state, tab.url, now);
  if (!result.registered || result.blocked) { tracker = null; return; }
  const idle = await chrome.idle.queryState(60);
  const media = idle === 'idle' ? await chrome.tabs.sendMessage(tab.id, {type: 'MEDIA_STATUS'}).catch(() => null) : null;
  tracker = {tabId: tab.id, url: tab.url, at: now, enabled: idle === 'active' || idle === 'idle' && media?.playing === true, working: !!result.working, endsAt: result.working ? state.task.endsAt : null, logId: result.working ? state.task.logId : null};
}

async function syncRules(now) {
  const rules = buildRules(state, now, extensionURL);
  const signature = JSON.stringify(rules);
  if (signature !== ruleSignature) {
    // Time-limited exceptions are session rules, so a browser restart cannot retain stale allowances.
    const dynamic = rules.filter(r => r.action.type !== 'allow');
    const session = rules.filter(r => r.action.type === 'allow');
    const [oldDynamic, oldSession] = await Promise.all([chrome.declarativeNetRequest.getDynamicRules(), chrome.declarativeNetRequest.getSessionRules()]);
    await chrome.declarativeNetRequest.updateSessionRules({removeRuleIds: oldSession.map(r => r.id), addRules: []});
    await chrome.declarativeNetRequest.updateDynamicRules({removeRuleIds: oldDynamic.map(r => r.id), addRules: dynamic});
    if (session.length) await chrome.declarativeNetRequest.updateSessionRules({removeRuleIds: [], addRules: session});
    ruleSignature = signature;
  }
  // One-shot deadlines supplement the recovery heartbeat. Chrome can delay alarms during sleep.
  const deadlines = [Math.floor(now / MINUTE) * MINUTE + MINUTE, state.focusUntil,
    state.task?.endsAt, state.task?.readyAt, ...state.pending.map(p => p.applyAt)].filter(t => t > now);
  const next = Math.min(...deadlines);
  await chrome.alarms.create('deadline', {when: next});
}

async function enforceTabs(now) {
  const tabs = await chrome.tabs.query({});
  await Promise.all(tabs.filter(tab => tab.url && /^https?:/.test(tab.url)).map(async tab => {
    const result = decision(state, tab.url, now);
    if (result.blocked) {
      await chrome.tabs.update(tab.id, {url: extensionURL + 'blocked.html#' + tab.url}).catch(() => {});
    } else {
      await chrome.tabs.sendMessage(tab.id, {type: 'POLICY', registered: !!result.registered, working: !!result.working,
        endsAt: result.working ? state.task.endsAt : null}).catch(() => {});
    }
  }));
}

async function persist(now) {
  await chrome.storage.local.set({state});
  await syncRules(now);
  await enforceTabs(now);
  await refreshTracker(now);
  await chrome.storage.session.set({tracker});
  const count = state.sites.length;
  await chrome.action.setBadgeText({text: state.focusUntil > now ? '집중' : count ? String(count) : ''});
  await chrome.action.setBadgeBackgroundColor({color: '#276653'});
}

async function tick() {
  await load();
  const now = Date.now();
  account(now);
  settle(state, now);
  await persist(now);
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  // Content scripts can only report activity. They cannot change settings or read browsing records.
  const trusted = sender.id === chrome.runtime.id && sender.url?.startsWith(extensionURL);
  if (!trusted && message?.type !== 'PULSE') { reply({ok: false, error: '허용되지 않은 요청입니다.'}); return false; }
  serialized(async () => {
    await load();
    const now = Date.now();
    account(now);
    settle(state, now);
    if (message.type === 'PULSE') {
      if (!sender.tab || sender.frameId !== 0) return {ok: false};
      await persist(now);
      const result = decision(state, sender.tab.url, now);
      return {ok: true, registered: !!result.registered, working: !!result.working, endsAt: result.working ? state.task.endsAt : null};
    }
    if (message.type === 'GET_STATE') {
      await persist(now);
      const [tab] = await chrome.tabs.query({active: true, lastFocusedWindow: true});
      return {ok: true, state, now, currentURL: tab?.url ?? ''};
    }
    if (message.type === 'CHECK_URL') {
      await persist(now);
      return {ok: true, result: decision(state, message.url, now), state, now};
    }
    // Mutate a copy: validation failures must not consume requests or remove pending changes.
    const next = structuredClone(state);
    mutate(next, message, now);
    if (message.type === 'ADD_SITE' || message.type === 'REQUEST_WORK') {
      const checks = message.type === 'ADD_SITE'
        ? [{regex: siteRegex(next.sites.at(-1)), requireCapturing: true}]
        : [{regex: next.task.scope === 'site' ? siteRegex(next.task.site) : `^${escapeRegex(next.task.url)}$`, requireCapturing: false}];
      for (const options of checks) {
        const result = await chrome.declarativeNetRequest.isRegexSupported(options);
        if (!result.isSupported) throw new Error('이 주소는 Chrome의 차단 규칙 크기 제한을 넘습니다. 더 짧은 주소를 입력해 주세요.');
      }
    }
    state = next;
    await persist(now);
    if (message.type === 'START_WORK') await chrome.tabs.create({url: state.task.url});
    return {ok: true, state, now};
  }).then(reply, error => reply({ok: false, error: error.message}));
  return true;
});

const eventTick = () => { serialized(tick).catch(() => {}); };
chrome.runtime.onInstalled.addListener(eventTick);
chrome.runtime.onStartup.addListener(() => {
  serialized(async () => { tracker = null; await chrome.storage.session.remove('tracker'); loaded = false; ruleSignature = ''; await tick(); }).catch(() => {});
});
chrome.alarms.onAlarm.addListener(eventTick);
chrome.tabs.onActivated.addListener(eventTick);
chrome.tabs.onRemoved.addListener(eventTick);
chrome.tabs.onUpdated.addListener((_id, change) => { if (change.url || change.status === 'complete') eventTick(); });
chrome.windows.onFocusChanged.addListener(eventTick);
chrome.idle.onStateChanged.addListener(eventTick);
chrome.webNavigation.onCommitted.addListener(details => { if (details.frameId === 0) eventTick(); });
chrome.webNavigation.onHistoryStateUpdated.addListener(details => { if (details.frameId === 0) eventTick(); });
chrome.webNavigation.onReferenceFragmentUpdated.addListener(details => { if (details.frameId === 0) eventTick(); });
