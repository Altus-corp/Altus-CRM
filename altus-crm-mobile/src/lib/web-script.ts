import type { Dial, WebStep } from './web-window';

// The scripts the CRM window runs inside the web page. They are strings, so keep them to plain old JavaScript.

/**
 * Runs on every page: reports the path and whose account is signed in (only the user id leaves the page, never
 * the session), lays the web's tool rows and windows out for a phone, hands "Camera" on a visiting card to the
 * phone's own camera, and keeps windows clear of the keyboard.
 */
export const PAGE_SCRIPT = `(function () {
  if (window.__altus) return; window.__altus = true;
  var FULL = '.crm2 .win.sm[data-altus-full]', FORM = '.crm2 .win.sm[data-altus-form]', BAR = '.crm2 .bar.boxed', LEAD = '.crm2 .win.rdrawer .win-h:has(.lead-avatar-upload)', KB = 'html[data-altus-kb] ';
  var css = '@media (max-width:767px){.crm2 .tbar .gsearch{display:flex!important;flex:1 1 180px;width:auto;min-width:0;height:40px;border-radius:10px}'
    + '.crm2 .tbar .gsearch kbd{display:none}.crm2 .tbar .gsearch input{font-size:16px}'
    // One row: search, refresh, upload. The spacer pushed the search box in, and full screen means nothing in here.
    + '.crm2 .tbar{gap:8px;padding:8px 0}.crm2 .tbar .sp,.crm2 .tbar .ib.mob-hide[title^="Maximise"]{display:none!important}'
    + '.crm2 .tbar .ib.mob-hide{display:inline-flex!important;width:40px;height:40px;border-radius:10px}'
    + '.crm2 .pop{max-width:calc(100vw - 16px)}.crm2 .pop .pi{min-height:40px;font-size:14px}.crm2 .pop .btn{justify-content:center;min-height:36px}.crm2 .main{overflow-x:hidden}.crm2 .pop input[type=text],.crm2 .pop input[type=date]{height:38px;font-size:16px}'
    // Filters: one row that scrolls sideways, with the search button at its end. Only an open search gets a row of its own.
    + BAR + '{padding:6px;row-gap:6px}' + BAR + ' .carr,' + BAR + '>span[style*="flex"],.crm2 .bar.can-hide .secbtns{display:none!important}'
    + BAR + ' .carousel{flex:1 1 0;min-width:80px}' + BAR + ' .fchip{height:34px;font-size:13px}.crm2 .kchip{height:32px}'
    + BAR + '>.sb{width:34px;height:34px;border:1px solid var(--line);border-radius:8px;color:var(--ink-2);margin-left:auto}'
    // Buttons a page adds to its filters go on a row below.
    + BAR + '>.trail-pill{order:2;flex:1 1 100%;overflow-x:auto}' + BAR + '>.trail-pill button{display:inline-flex!important;align-items:center;white-space:nowrap;flex:none}.crm2 .bar:has(>.lbl+.sample){flex-wrap:wrap}.crm2 .bar>.lbl+.sample{white-space:normal;margin-left:0!important}'
    // A lead: who it is, with Close beside it, then every button in one row that scrolls sideways.
    + '.crm2 .win.rdrawer{position:relative}.crm2 .win.rdrawer .win-h>[title=Maximise]{display:none}'
    + LEAD + '{flex-wrap:nowrap;overflow-x:auto;gap:8px;padding:80px 12px 10px;scrollbar-width:none}' + LEAD + '>*{flex:none!important}' + LEAD + '>span[style*="flex"]{display:none}'
    + LEAD + ' h2{position:absolute;top:10px;left:12px;right:60px}' + LEAD + ' h2>span{display:flex!important}' + LEAD + ' h2>span>span{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}'
    + LEAD + ' h2 .lead-product-pills{flex-wrap:nowrap;overflow-x:auto;scrollbar-width:none}' + LEAD + ' h2 .lead-product-pills>*{flex:none}'
    + LEAD + '>[title=Close]{position:absolute;top:12px;right:12px;width:38px;height:38px;background:#fff}'
    + BAR + ' .lsearch{flex:1 1 100%;height:38px}' + BAR + ' .lsearch input{font-size:16px}'
    // The window already stays above the phone's own buttons; the web's bottom bar must not leave that space again.
    + '.crm2 .mnav{padding-bottom:0!important}'
    // min-height, because the web's own height can't be overridden (it is !important inside a cascade layer).
    + FULL + '{min-height:100%!important;max-height:100%!important;border-radius:0!important}'
    + FULL + ' .win-h [title=Maximise]{display:none}'
    + FULL + ' .win-b{padding:16px!important;gap:14px!important}'
    + FULL + ' .win-b>p{font-size:14px!important;line-height:1.45}'
    // Front and back one above the other, sharing the height.
    + FULL + ' .win-b>div:has(>div>.panel){flex:1;min-height:0;flex-direction:column;gap:12px!important}'
    + FULL + ' .win-b>div>div:has(>.panel){display:flex;min-height:170px}'
    + FULL + ' .panel{flex:1;min-width:0;padding:12px!important}' + FULL + ' .panel>div:first-child{min-height:0!important;overflow:hidden}'
    + FULL + ' .panel img{max-height:100%!important}' + FULL + ' .panel span{font-size:14px!important}'
    // The camera preview shows the whole picture that will be taken.
    + FULL + ' .win-b>div:has(>video){flex:1;min-height:0;aspect-ratio:auto!important}' + FULL + ' video{object-fit:contain!important}'
    + FULL + ' .fgrid{grid-template-columns:1fr}' + FULL + ' .fld input{font-size:16px}'
    + FULL + ' .btn{min-height:44px;font-size:14px}' + FULL + ' .btn.ghost{border-color:var(--line)}' + FULL + ' .win-b>div:last-child{margin-top:auto}'
    + FULL + ' .win-b>div:last-child>.btn{flex:1;justify-content:center}'
    // Maximise on the other small windows, which the web's phone layout leaves without effect.
    + '.crm2 .win.sm.full{min-height:100%!important;max-height:100%!important;border-radius:0!important}'
    // The Add lead form: the whole screen, the two names side by side and the rest full width, Save always in sight.
    + FORM + '{min-height:100%!important;max-height:100%!important;border-radius:0!important}' + FORM + ' .win-h [title=Maximise]{display:none}'
    + FORM + ' .fgrid{gap:12px;padding:16px}' + FORM + ' .fgrid>.fld:nth-child(n+3){grid-column:1/-1}' + FORM + ' .fld{padding:9px 12px;scroll-margin:12px 0 84px}'
    + FORM + ' .fld:focus-within{border-color:var(--red)}' + FORM + ' .fld label{font-size:11px}' + FORM + ' .fld input,' + FORM + ' .fld select{font-size:16px;min-height:24px}'
    + FORM + ' .win-b{display:flex;flex-direction:column}' + FORM + ' .win-b>div{flex:none}' + FORM + ' .win-b>div:not(.fgrid):not(:last-child){padding:0 16px 16px!important}'
    + FORM + ' .ptab{height:38px;font-size:13.5px}' + FORM + ' .btn{height:44px;font-size:14px;justify-content:center}'
    + FORM + ' .win-b>div:last-child{position:sticky;bottom:0;margin-top:auto;flex-wrap:wrap;padding:10px 16px!important;background:#fff;border-top:1px solid var(--line)}'
    + FORM + ' .win-b>div:last-child>span{flex:1 1 100%!important}' + FORM + ' .win-b>div:last-child>.btn{flex:1}'
    // While typing: windows end above the keyboard, and what isn't needed makes room.
    + KB + '.crm2 .ov{top:var(--altus-top,0px)!important;bottom:var(--altus-kb,0px)!important}'
    + KB + FORM + ' .fgrid{gap:8px;padding:10px 16px}' + KB + FORM + ' .fld{padding:7px 12px}'
    + KB + '.crm2 .mnav,' + KB + '.crm2 .fab,' + KB + FORM + ' .win-b>div:last-child>span{display:none!important}}';
  function mark(w, name, on) { if (on !== w.hasAttribute(name)) { if (on) w.setAttribute(name, ''); else w.removeAttribute(name); } }
  function markWindows() {
    Array.prototype.forEach.call(document.querySelectorAll('.crm2 .win.sm'), function (w) {
      var h = w.querySelector('.win-h h2'), title = h ? h.textContent.trim() : '';
      mark(w, 'data-altus-full', /^(scan visiting card|take a photo)/i.test(title));
      mark(w, 'data-altus-form', /^add lead$/i.test(title) && !!w.querySelector('.fgrid'));
    });
  }
  // The keyboard. Newer phones shrink the visible part of the page by themselves, older ones leave it to the app,
  // which is told how much is visible so that it makes room only then.
  var view = window.visualViewport, typing = false;
  function fit() {
    // This script starts before the page has any element.
    var root = document.documentElement;
    if (!view || !root) return;
    root.style.setProperty('--altus-top', Math.round(view.offsetTop) + 'px');
    root.style.setProperty('--altus-kb', Math.max(0, Math.round(window.innerHeight - view.offsetTop - view.height)) + 'px');
  }
  if (view) { view.addEventListener('resize', fit); view.addEventListener('scroll', fit); }
  function reveal() {
    var el = document.activeElement, box = el && el.closest && el.closest('.crm2 .win') && (el.closest('.fld') || el);
    if (box) box.scrollIntoView({ block: 'nearest' });
  }
  window.addEventListener('focusin', function () { if (typing) setTimeout(reveal, 60); });
  window.__altusKeyboard = function (open) {
    typing = open;
    var root = document.documentElement;
    if (!root) return;
    if (open) root.setAttribute('data-altus-kb', ''); else root.removeAttribute('data-altus-kb');
    setTimeout(function () {
      if (typing !== open) return;
      fit();
      if (!open) return;
      reveal();
      send({ type: 'view', height: view ? view.height : window.innerHeight });
    }, 350);
  };
  // "Camera" on a side of a visiting card: the phone's camera focuses and takes sharper pictures than the page's
  // live video, which stays black in some phones' in-app pages. The photo goes in as if it had been uploaded.
  var slot = null;
  window.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('.crm2 .panel button');
    var input = b && /^camera$/i.test(b.textContent.trim()) && b.closest('.panel').querySelector('input[type=file]');
    if (!input) return;
    e.preventDefault(); e.stopImmediatePropagation();
    slot = input; send({ type: 'camera' });
  }, true);
  function put(input, file) {
    var list = new DataTransfer(); list.items.add(file); input.files = list.files;
    var ev = new Event('change', { bubbles: true }); ev.altus = true; input.dispatchEvent(ev);
  }
  /** Full-size photos are too big to send; 1800 pixels keep the small print of a card readable. */
  function shrink(file, done) {
    var url = URL.createObjectURL(file), img = new Image();
    function end(blob) { URL.revokeObjectURL(url); done(blob ? new File([blob], 'card.jpg', { type: 'image/jpeg' }) : file); }
    img.onerror = function () { end(null); };
    img.onload = function () {
      var k = Math.min(1, 1800 / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); c.toBlob(end, 'image/jpeg', 0.85);
    };
    img.src = url;
  }
  window.addEventListener('change', function (e) {
    var input = e.target, file = !e.altus && input.type === 'file' && input.closest('.crm2 [data-altus-full] .panel') && input.files[0];
    if (!file || file.type.indexOf('image/') !== 0 || file.size < 600000) return;
    e.stopImmediatePropagation();
    shrink(file, function (small) { put(input, small); });
  }, true);
  window.__altusPhoto = function (base64) {
    if (!slot || !slot.isConnected) return;
    var raw = atob(base64), bytes = new Uint8Array(raw.length), input = slot;
    for (var i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    shrink(new File([bytes], 'card.jpg', { type: 'image/jpeg' }), function (small) { put(input, small); });
  };
  function send(m) { window.ReactNativeWebView.postMessage(JSON.stringify(m)); }
  function b64(s) { s = s.replace(/-/g, '+').replace(/_/g, '/'); return atob(s + '==='.slice((s.length + 3) % 4)); }
  function userId() {
    try {
      var parts = {};
      document.cookie.split('; ').forEach(function (c) {
        var at = c.indexOf('='), m = /^sb-.+-auth-token(?:\\.(\\d+))?$/.exec(c.slice(0, at));
        if (m) parts[m[1] || 0] = decodeURIComponent(c.slice(at + 1));
      });
      var raw = Object.keys(parts).sort(function (a, b) { return a - b; }).map(function (k) { return parts[k]; }).join('');
      if (!raw) return null;
      if (raw.indexOf('base64-') === 0) raw = b64(raw.slice(7));
      var token = /"access_token":"([^"]+)"/.exec(raw)[1];
      return /"sub":"([^"]+)"/.exec(b64(token.split('.')[1]))[1];
    } catch (e) { return null; }
  }
  var last = '', unknown = 0;
  function tick() {
    if (!document.body || !document.head) return;
    if (!document.getElementById('altus-app')) {
      var style = document.createElement('style'); style.id = 'altus-app'; style.textContent = css; document.head.appendChild(style);
      new MutationObserver(markWindows).observe(document.body, { childList: true, subtree: true }); markWindows();
    }
    var page = { type: 'page', path: location.pathname, user: userId() }, now = JSON.stringify(page);
    // No account readable: look again for 2 seconds, as reporting it signs the window out.
    if (!page.user && !/^\\/(login|forgot-password|reset-password|change-password)/.test(page.path) && (unknown += 1) < 5) return;
    unknown = 0;
    if (now !== last) { last = now; send(page); }
  }
  setInterval(tick, 400); tick();
  window.__altusRun = function (steps) {
    var i = 0, waited = 0;
    // Server-rendered buttons do nothing until React has taken them over.
    function ready(el) { return waited > 12 || Object.keys(el).some(function (k) { return k.indexOf('__reactProps') === 0; }); }
    function has(el, text) { return !text || (el.textContent || '').toLowerCase().indexOf(text.toLowerCase()) >= 0; }
    function end(ok) { clearInterval(timer); send({ type: 'steps', ok: ok }); }
    // true: done, false: not there yet, null: give up.
    function act(s) {
      if (s.store) { try { localStorage.setItem(s.store, s.value); } catch (e) {} return true; }
      if (s.result) {
        var name = s.result.trim().toLowerCase(), product = '· ' + s.product.toLowerCase();
        var lines = Array.prototype.filter.call(document.querySelectorAll('.pop div.pi > button:first-child'), function (b) {
          var n = b.querySelector('b'); return n && n.textContent.trim().toLowerCase() === name;
        });
        // Never guess between leads: exactly one line with this name and product, or the person picks.
        var same = lines.filter(function (b) { return (b.textContent || '').trim().toLowerCase().slice(-product.length) === product; });
        if (same.length === 1) { same[0].click(); return true; }
        return document.querySelector('.pop div.pi') ? null : false;
      }
      var el = Array.prototype.filter.call(document.querySelectorAll(s.fill || s.click), function (e) { return has(e, s.text); })[0];
      if (!el || !ready(el)) return false;
      if (s.fill) {
        var set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        set.call(el, s.value); el.dispatchEvent(new Event('input', { bubbles: true })); return true;
      }
      el.click(); return true;
    }
    var timer = setInterval(function () {
      if (i >= steps.length) return end(true);
      var done = act(steps[i]);
      if (done) { i += 1; waited = 0; } else if (done === null || (waited += 1) > 50) end(false);
    }, 400);
  };
})(); true;`;

/** A value written as JavaScript. */
const js = (value: unknown) => JSON.stringify(value);

export const goTo = (url: string) => `location.replace(${js(url)}); true;`;
export const runSteps = (steps: WebStep[]) => `window.__altusRun && window.__altusRun(${js(steps)}); true;`;
export const keyboardChanged = (open: boolean) => `window.__altusKeyboard && window.__altusKeyboard(${open}); true;`;
/** Puts a photo, as base64, on the side of the card whose Camera button was tapped. */
export const givePhoto = (base64: string) => `window.__altusPhoto && window.__altusPhoto(${js(base64)}); true;`;
/** The same request as the web's call button (dialLead in components/crm2/leads.tsx). */
export const dialLead = (dial: Dial) => `(function () {
  function end(ok, text) { window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'dial', ok: ok, text: text })); }
  fetch('/api/altus-contacts/dial', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: ${js(js(dial))} })
    .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { var ok = r.ok && j.ok !== false; end(ok, ok ? '' : (typeof j.error === 'string' && j.error) || 'Unable to start the call.'); }); })
    .catch(function () { end(false, 'Unable to reach the server. Check your connection.'); });
})(); true;`;
export const prefillEmail = (email: string) =>
  `(function () { var e = document.querySelector('input[name=email]'); if (e && !e.value) e.value = ${js(email)}; })(); true;`;

/** Signs the window out of whatever account it holds, then opens `url` again (which leads to the sign-in page). */
export const signOutAndOpen = (url: string) => `(function () {
  document.cookie.split('; ').forEach(function (c) { var n = c.split('=')[0]; if (/^sb-/.test(n)) document.cookie = n + '=; path=/; max-age=0'; });
  try { localStorage.clear(); sessionStorage.clear(); } catch (e) {}
  location.replace(${js(url)});
})(); true;`;
