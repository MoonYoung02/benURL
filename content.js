(() => {
  let registered = false, working = false, timer, deadline, style, banner, observer;
  const playing = () => [...document.querySelectorAll('video,audio')].some(v => !v.paused && !v.ended && v.readyState > 1);
  // Only the home feed is hidden: search results, channels and watch pages stay usable.
  const workCSS = `
    ytd-browse[page-subtype="home"],
    ytd-watch-next-secondary-results-renderer, #related, ytd-reel-shelf-renderer,
    ytd-rich-section-renderer, ytd-mini-guide-renderer, ytd-guide-renderer,
    .ytp-endscreen-content, .ytp-ce-element, .ytp-autonav-endscreen-upnext-container,
    a[href^="/shorts"], a[href^="/reels"], a[href^="/explore"],
    a[href="https://www.instagram.com/reels/"], a[href="https://www.instagram.com/explore/"]
    { display: none !important; }
  `;
  function decorate() {
    if (!working) return;
    if (!document.documentElement) return;
    if (!style?.isConnected) { style = document.createElement('style'); style.textContent = workCSS; document.documentElement.append(style); }
    if (!banner?.isConnected) {
      banner = document.createElement('div');
      const root = banner.attachShadow({mode: 'closed'});
      const label = document.createElement('div');
      label.style.cssText = 'position:fixed;right:18px;bottom:18px;z-index:2147483647;padding:13px 18px;background:#183e34;color:#fff;border-radius:14px;font:13px system-ui;box-shadow:0 4px 24px #0003;pointer-events:none;';
      label.textContent = `benURL · 작업 접속 중 · ${new Date(deadline).toLocaleTimeString('ko-KR', {hour: '2-digit', minute: '2-digit'})} 종료`;
      root.append(label); document.documentElement.append(banner);
    }
    // Keep YouTube from advancing to a different video without an explicit click.
    const autoplay = document.querySelector('.ytp-autonav-toggle-button[aria-checked="true"]');
    if (autoplay) autoplay.click();
  }
  function apply(policy) {
    registered = !!policy.registered;
    const changed = working !== !!policy.working || deadline !== policy.endsAt;
    working = !!policy.working; deadline = policy.endsAt;
    if (changed) {
      style?.remove(); banner?.remove(); observer?.disconnect(); clearTimeout(timer);
      if (working) {
        decorate();
        observer = new MutationObserver(decorate);
        if (document.documentElement) observer.observe(document.documentElement, {childList: true, subtree: true});
        else document.addEventListener('DOMContentLoaded', () => {
          if (working) { decorate(); observer.observe(document.documentElement, {childList: true, subtree: true}); }
        }, {once: true});
        timer = setTimeout(() => {
          // Re-evaluate current policy: tracking-only sites can stay open after focus ends.
          pulse();
        }, Math.max(0, deadline - Date.now()));
      }
    }
  }
  async function pulse() {
    try { const response = await chrome.runtime.sendMessage({type: 'PULSE'}); if (response?.ok) apply(response); } catch { clearInterval(interval); }
  }
  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    if (msg.type === 'MEDIA_STATUS') reply({playing: playing()});
    if (msg.type === 'POLICY') { apply(msg); reply({ok: true}); }
  });
  const interval = setInterval(() => { if (registered && document.visibilityState === 'visible') pulse(); }, 10_000);
  document.addEventListener('visibilitychange', () => { if (registered) pulse(); });
  document.addEventListener('play', () => { if (registered) pulse(); }, true);
  document.addEventListener('pause', () => { if (registered) pulse(); }, true);
  pulse();
})();
