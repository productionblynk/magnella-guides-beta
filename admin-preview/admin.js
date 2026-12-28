/* Magnella Owner Dashboard: reference implementation.
   Plain JS, no build step. Same conventions as account/account.js.
   Open index.html?demo to click through every state without Supabase (see README › Demo mode). */
(function () {
  'use strict';

  // ── Config ────────────────────────────────────────────────────────────
  const CONFIG = {
    SUPABASE_URL: 'https://eueefsdmdxeluhnbnffq.supabase.co',
    SUPABASE_ANON_KEY: 'sb_publishable_N6LQ3dtHkMAdp9JD0GfdEg_vW_uUUjc', // publishable key (safe in the browser)
    FUNCTION: 'admin-dashboard',
    REFRESH_MS: 30000,                                // same cadence as the account page
    SLOW_AFTER_MIN: 45,                               // "Taking longer than usual" threshold
    SUPPORT_EMAIL: 'hello@magnella.com',
    WAITLIST_PAGE: 50,
  };
  const PRODUCTS = { 'lift-light': 'Lift Light', 'launch-light': 'Launch Light' };
  // Follow-up email kinds (email_sends.kind) -> plain names.
  const MAIL_LABELS = { sequence_e3: 'Day 5 check-in', sequence_e6: 'Day 14 reflection', sequence_r1: 'Refresh or refund request received', sequence_r1r: 'Refund request received (after rewrite)', sequence_r2: 'Rewritten guide is ready', sequence_e3r: 'Check-in after rewrite', sequence_r3: 'Testimonial thank-you', sequence_r4: 'Refund confirmation', sequence_ex1: 'Practice exercise' };
  const STEPS = ['Starting', 'Being written', 'Final read-through', 'Delivered'];
  const MILESTONES = [10, 25, 50, 100, 250, 500, 1000, 2500, 5000];

  // ── Icons (inline stroke SVG, decorative) ────────────────────────────
  const P = {
    circle: '<circle cx="12" cy="12" r="8"/>',
    arc: '<path d="M12 4a8 8 0 1 1-8 8"/>',
    check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
    alert: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.5v.01"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3.5 6.5 8.5 6 8.5-6"/>',
    chat: '<path d="M4 5h16v11H8l-4 4z"/>',
    retry: '<path d="M20 12a8 8 0 1 1-2.3-5.6M20 4v5h-5"/>',
    x: '<path d="M7 7l10 10M17 7 7 17"/>',
    chevR: '<path d="m9 6 6 6-6 6"/>',
    chevL: '<path d="m15 6-6 6 6 6"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4"/>',
    download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
    heart: '<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/>',
    dot: '<circle cx="12" cy="12" r="3"/>',
    expand: '<path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7"/>',
  };
  const ico = (name) => `<svg class="mg-ico" viewBox="0 0 24 24" aria-hidden="true">${P[name]}</svg>`;

  // ── Status language (README › Status language: use exactly these) ─────
  const S = {
    pending:     { key: 'pending',     label: 'Payment pending',                         tone: 'neutral',   icon: 'circle', group: 'pending' },
    starting:    { key: 'starting',    label: 'Starting',                                tone: 'neutral',   icon: 'circle', group: 'progress', step: 0 },
    writing:     { key: 'writing',     label: 'Being written',                           tone: 'progress',  icon: 'arc',    group: 'progress', step: 1 },
    retrying:    { key: 'retrying',    label: 'Being written · restarted automatically', tone: 'progress',  icon: 'arc',    group: 'progress', step: 1 },
    editing:     { key: 'editing',     label: 'Final read-through',                      tone: 'progress',  icon: 'arc',    group: 'progress', step: 2 },
    slow:        { key: 'slow',        label: 'Taking longer than usual',                tone: 'attention', icon: 'clock',  group: 'progress', step: 1, attention: true },
    delivered:   { key: 'delivered',   label: 'Delivered',                               tone: 'success',   icon: 'check',  group: 'delivered' },
    emailFailed: { key: 'emailFailed', label: 'Delivered · email didn’t send',           tone: 'attention', icon: 'alert',  group: 'delivered', attention: true },
    failed:      { key: 'failed',      label: 'Couldn’t finish: we’re on it',            tone: 'attention', icon: 'alert',  group: 'failed', attention: true },
    refunded:    { key: 'refunded',    label: 'Refunded',                                tone: 'neutral',   icon: 'retry',  group: 'refunded' },
  };
  // Refunds (2026-12-04): full refund = payment_status 'refunded'; partial keeps 'paid' with refunded_amount_cents.
  const isRefunded = (o) => o.payment_status === 'refunded';
  const refundedCents = (o) => typeof o.refunded_amount_cents === 'number' ? o.refunded_amount_cents : (isRefunded(o) && typeof o.amount_cents === 'number' ? o.amount_cents : 0);

  // ── State ─────────────────────────────────────────────────────────────
  const state = {
    screen: 'loading',          // loading | signin | sent | notAllowed | error | app
    me: null,                   // { email, first_name, technical }
    orders: [], waitlist: [],
    loadedAt: null, refreshFailedAt: null,
    period: 'today',
    // Cost card: customers only (default) or with testing added (2026-12-15).
    includeTesting: (() => { try { return localStorage.getItem('mg.includeTesting') === '1'; } catch (e) { return false; } })(),
    testing: null,              // { live: [{at, usd, estimated}], staging: [...] | null }
    anthropic: null,            // Anthropic's billed cost: { days: [{day, usd}], refreshed_at, fetched_at } | null
    filters: { q: '', status: 'all', product: 'all', range: 'all' }, // 'all' so earlier days aren't hidden
    slideAt: {},                // order_number -> slide index in the guide viewer
    customersQ: '', guidesQ: '',
    viewMode: 'preview',        // guide on the order page: 'preview' (real page) | 'text'
    previewFailed: {},          // order_number -> true when the real page wouldn't load
    waitlistQ: '', waitlistShown: CONFIG.WAITLIST_PAGE,
    signin: { email: '', error: '', expired: false, cooldown: 0, feedback: '' },
    demo: null,
    busyAction: null,           // order page button being saved (2026-12-17)
    actionError: '',
  };
  let sb = null;
  let refreshTimer = null;
  let lastRoute = null;

  const $main = document.getElementById('main');
  const $live = document.querySelector('[data-live]');

  // ── Utilities ─────────────────────────────────────────────────────────
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toDate = (v) => (v ? new Date(v) : null);
  const mins = (from, to) => Math.max(0, Math.round((toDate(to) - toDate(from)) / 60000));
  const first = (name) => String(name || 'Someone').trim().split(/\s+/)[0];
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const product = (p) => PRODUCTS[p] || 'Guide';
  const startOfDay = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
  const isToday = (v, now) => v && toDate(v) >= startOfDay(now);
  const fmtTime = (v) => toDate(v).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).replace(/\s/g, '').toLowerCase();
  const fmtDay = (v) => toDate(v).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  const fmtLongDay = (v) => toDate(v).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
  const fmtWhen = (v, now) => (isToday(v, now) ? fmtTime(v) : `${fmtDay(v)}, ${fmtTime(v)}`);
  const fmtDob = (v) => (v ? new Date(v + 'T12:00:00').toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }) : '—');
  const fmtUsd = (usd) => usd.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const fmtMoney = (cents) => (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: cents % 100 ? 2 : 0 });
  const emailOf = (o, type) => (o.emails || []).filter((e) => e.type === type).sort((a, b) => toDate(b.sent_at) - toDate(a.sent_at))[0] || null;
  // Guide slide bodies are generator HTML. Rebuild them from text only:
  // paragraphs stay paragraphs, <span class="key"> becomes <strong>, everything else is plain text.
  function bodyHtml(html) {
    if (!html) return '';
    const doc = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html');
    const walk = (node) => Array.from(node.childNodes).map((c) => {
      if (c.nodeType === 3) return esc(c.textContent);
      if (c.nodeType !== 1) return '';
      const inner = walk(c);
      if (c.classList && c.classList.contains('key')) return `<strong>${inner}</strong>`;
      if (c.tagName === 'P') return `<p>${inner}</p>`;
      if (c.tagName === 'BR') return '<br>';
      return inner;
    }).join('');
    return walk(doc.body.firstChild);
  }
  const announce = (msg) => { $live.textContent = ''; setTimeout(() => { $live.textContent = msg; }, 50); };

  // ── Derivations ───────────────────────────────────────────────────────
  function statusOf(o, now) {
    if (o.payment_status === 'pending') return S.pending;
    if (isRefunded(o)) return S.refunded;
    const j = o.job || {};
    if (j.status === 'failed') return S.failed;
    if (j.status === 'delivered') {
      const ready = emailOf(o, 'guide_ready');
      return ready && ready.status === 'failed' ? S.emailFailed : S.delivered;
    }
    if (mins(j.started_at || o.paid_at, now) > CONFIG.SLOW_AFTER_MIN) return S.slow;
    if (!j.status || j.status === 'queued') return S.starting;
    if (j.status === 'editing') return S.editing;
    return j.retry_count > 0 ? S.retrying : S.writing;
  }

  // Each item names a person and says what's wrong in plain words.
  function attentionItems(now) {
    const items = [];
    state.orders.forEach((o) => {
      const s = statusOf(o, now);
      const name = first(o.name);
      if (s === S.slow) items.push({ o, icon: 'clock', at: o.paid_at, title: `${name}’s guide is taking longer than usual`, meta: `${product(o.product)} · ${mins(o.job.started_at || o.paid_at, now)} min so far` });
      if (s === S.failed) items.push({ o, icon: 'alert', at: o.job.finished_at || o.paid_at, title: `Guide couldn’t be finished for ${name}. We’ve been alerted.`, meta: `${product(o.product)} · since ${fmtWhen(o.job.finished_at || o.paid_at, now)}` });
      if (s === S.emailFailed) { const e = emailOf(o, 'guide_ready'); items.push({ o, icon: 'mail', at: e.sent_at, title: `Email to ${name} didn’t send`, meta: `The guide is ready · ${product(o.product)} · ${fmtWhen(e.sent_at, now)}` }); }
      // Post-launch (email sequence): check-in answer "doesn't quite feel like me".
      if (o.checkin && o.checkin.answer === 'not_me' && !o.checkin.resolved) items.push({ o, icon: 'chat', at: o.checkin.at, title: `${name} said the guide doesn’t quite feel like them`, meta: `Day 5 check-in · ${product(o.product)} · ${fmtWhen(o.checkin.at, now)}` });
    });
    return items.sort((a, b) => toDate(b.at) - toDate(a.at));
  }

  // 2026-12-28: an automatic rewrite in progress needs nothing from Brooke; one
  // waiting for her (details unchanged) or one that failed does.
  const refreshState = (o) => (o.refresh_request && o.refresh_request.status) || null;
  const needsAttention = (o, s) => !!s.attention
    || ['waiting', 'failed'].includes(refreshState(o))
    || !!(o.checkin && o.checkin.answer === 'not_me' && !o.checkin.resolved && !['rewriting', 'sending'].includes(refreshState(o)));

  function inProgress(now) {
    return state.orders.filter((o) => statusOf(o, now).group === 'progress')
      .sort((a, b) => toDate(b.paid_at) - toDate(a.paid_at));
  }

  function periodStart(period, now) {
    if (period === 'today') return startOfDay(now);
    if (period === 'week') return new Date(startOfDay(now) - 6 * 864e5);
    return new Date(0);
  }

  // Cost card with the "Include testing" switch (2026-12-15).
  function costCard(st) {
    const t = st.testing, b = st.billed;
    const on = state.includeTesting && (t || b);
    let num, label, note;
    if (on && b) {
      // Anthropic's own bill: matches the Claude Console's Cost page.
      label = 'Anthropic bill';
      num = fmtUsd(b.total);
      const asOf = b.asOf ? new Date(b.asOf).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
      note = `Customers ${esc(fmtUsd(st.costTotalUsd))} · Testing &amp; other ${esc(fmtUsd(b.other))}<br><span class="mg-stat__fine">${b.todayOnly ? 'Today’s bill shows up within a day. ' : ''}From Anthropic${asOf ? `, updated ${esc(asOf)}` : ''}</span>`;
    } else if (on) {
      label = 'Cost incl. testing';
      num = t.withAll;
      note = `Customers ${esc(fmtUsd(st.costTotalUsd))} · Testing ${esc(fmtUsd(t.total))}<br><span class="mg-stat__fine" title="Logged from Dec 3. Anthropic’s bill is the final word.">Live tests ${esc(fmtUsd(t.live))} · Staging ${t.stagingMissing ? 'unavailable' : esc(fmtUsd(t.staging))}</span>`;
    } else {
      label = 'Cost to make guides';
      num = st.cost || '—';
      note = st.cost ? `About ${esc(st.costAvg)} per guide` : 'Tracked from Dec 3 on';
    }
    const toggle = (t || b) ? `<button type="button" class="mg-stat__toggle" data-action="testing" aria-pressed="${on ? 'true' : 'false'}">${on ? 'Customers only' : 'Include testing'}</button>` : '';
    return `<div class="mg-stat"><span class="mg-stat__label">${label}</span><span class="mg-stat__num">${esc(num)}</span><span class="mg-stat__note">${note}</span>${toggle}</div>`;
  }

  function stats(now) {
    const from = periodStart(state.period, now);
    const bought = state.orders.filter((o) => o.payment_status !== 'pending' && toDate(o.paid_at) >= from);
    const paid = bought.filter((o) => !isRefunded(o));   // fully refunded orders don't count as orders or revenue
    const refundedCount = bought.length - paid.length;
    const amounts = paid.map((o) => typeof o.amount_cents === 'number' ? o.amount_cents - refundedCents(o) : null).filter((c) => typeof c === 'number');
    const delivered = state.orders.filter((o) => o.guide && o.guide.delivered_at && toDate(o.guide.delivered_at) >= from);
    const avg = delivered.length ? Math.round(delivered.reduce((t, o) => t + mins(o.paid_at, o.guide.delivered_at), 0) / delivered.length) : null;
    const byProduct = (p) => paid.filter((o) => o.product === p).length;
    // Customer cost only: test orders' cost is counted under testing below.
    const costed = bought.filter((o) => !o.is_test && o.cost && typeof o.cost.usd === 'number');   // refunded guides still cost us
    const costTotal = costed.reduce((t, o) => t + o.cost.usd, 0);
    const tsum = (list) => (list || []).filter((e) => toDate(e.at) >= from).reduce((t, e) => t + (e.usd || 0), 0);
    const T = state.testing;
    const liveTest = T ? tsum(T.live) : 0;
    const stagingTest = T && T.staging ? tsum(T.staging) : 0;
    const testTotal = liveTest + stagingTest;
    // Anthropic's bill for the period (UTC days; lags 4-24h, so today is usually missing).
    const A = state.anthropic;
    const fromDay = new Date(from.getTime() - from.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
    const billed = A ? A.days.filter((d) => d.day >= fromDay).reduce((t, d) => t + d.usd, 0) : null;
    return {
      cost: costed.length ? fmtUsd(costTotal) : null,
      costAvg: costed.length ? fmtUsd(costTotal / costed.length) : null,
      costCount: costed.length,
      costTotalUsd: costTotal,
      testing: T ? {
        total: testTotal, live: liveTest, staging: stagingTest,
        stagingMissing: !T.staging,
        withAll: fmtUsd(costTotal + testTotal),
      } : null,
      billed: billed == null ? null : {
        total: billed,
        other: Math.max(0, billed - costTotal),
        asOf: A.refreshed_at || A.fetched_at,
        todayOnly: state.period === 'today',
      },
      orders: paid.length,
      split: `${byProduct('lift-light')} Lift · ${byProduct('launch-light')} Launch`,
      revenue: amounts.length ? fmtMoney(amounts.reduce((a, b) => a + b, 0)) : null,
      revenuePartial: amounts.length > 0 && amounts.length < paid.length,
      refundedCount,
      delivered: delivered.length,
      avg,
    };
  }

  function activity(now) {
    const ev = [];
    state.orders.forEach((o) => {
      const n = first(o.name);
      if (o.payment_status !== 'pending') ev.push({ at: o.paid_at, text: `${n} bought ${product(o.product)}` });
      if (o.refunded_at) ev.push({ at: o.refunded_at, text: `${n} was refunded${refundedCents(o) ? ' ' + fmtMoney(refundedCents(o)) : ''}` });
      if (o.guide && o.guide.delivered_at) ev.push({ at: o.guide.delivered_at, text: `${n}’s guide was delivered` });
      if (o.job && o.job.status === 'failed' && o.job.finished_at) ev.push({ at: o.job.finished_at, text: `${n}’s guide couldn’t be finished` });
      const r = o.reactions || {};
      if (r.hearts && r.hearts.length) ev.push({ at: r.hearts.map((h) => h.at).sort().pop(), text: `${n} hearted ${plural(r.hearts.length, 'slide', 'slides')}` });
      if (r.answers && r.answers.length) ev.push({ at: r.answers.map((a) => a.at).sort().pop(), text: `${n} answered the reflection questions` });
      if (r.notes && r.notes.length) ev.push({ at: r.notes.map((x) => x.at).sort().pop(), text: `${n} left notes on ${plural(r.notes.length, 'slide', 'slides')}` });
      // Email sequence (2026-12-17).
      const ci = o.checkin;
      if (ci && ci.at) ev.push({ at: ci.at, text: ci.answer === 'love' ? `${n} said they love their guide` : ci.answer === 'taking_in' ? `${n} is still taking their guide in` : ci.answer === 'just_ok' ? `${n} said their guide is just ok` : `${n} said the guide doesn’t quite feel like them` });
      if (o.testimonial) ev.push({ at: o.testimonial.at, text: `${n} wrote a testimonial` });
    });
    return ev.filter((e) => e.at && toDate(e.at) <= now).sort((a, b) => toDate(b.at) - toDate(a.at)).slice(0, 8);
  }

  function milestone(now) {
    const paid = state.orders.filter((o) => o.payment_status !== 'pending').sort((a, b) => toDate(a.paid_at) - toDate(b.paid_at));
    if (paid.length && isToday(paid[0].paid_at, now)) return { big: 'Your very first order came in today.', small: `${first(paid[0].name)} bought ${product(paid[0].product)} at ${fmtTime(paid[0].paid_at)}.` };
    const del = state.orders.filter((o) => o.guide && o.guide.delivered_at).sort((a, b) => toDate(a.guide.delivered_at) - toDate(b.guide.delivered_at));
    for (let i = MILESTONES.length - 1; i >= 0; i--) {
      const o = del[MILESTONES[i] - 1];
      if (o && isToday(o.guide.delivered_at, now)) {
        const h = toDate(o.guide.delivered_at).getHours();
        return { big: `Your ${ordinal(MILESTONES[i])} guide went out ${h < 12 ? 'this morning' : 'today'}.`, small: `It was ${first(o.name)}’s ${product(o.product)}, delivered in ${mins(o.paid_at, o.guide.delivered_at)} minutes.` };
      }
    }
    return null;
  }
  const ordinal = (n) => n + (['th', 'st', 'nd', 'rd'][(n % 100 - 20) % 10] || ['th', 'st', 'nd', 'rd'][n % 100] || 'th');

  function greeting(now) {
    const h = now.getHours();
    const part = h < 12 ? 'morning' : h < 17 ? 'afternoon' : 'evening';
    const name = (state.me && state.me.first_name) || '';
    return `Good ${part}${name ? ', ' + name : ''}.`;
  }

  // ── Pieces ────────────────────────────────────────────────────────────
  const pill = (s, lg) => `<span class="mg-pill mg-pill--${s.tone}${lg ? ' mg-pill--lg' : ''}">${ico(s.icon)}${esc(s.label)}</span>`;
  const mark = '<span class="mg-mark" aria-hidden="true"><span></span></span>';
  const orderHref = (o) => `#/orders/${encodeURIComponent(o.order_number)}`;

  function mailCell(o) {
    const e = emailOf(o, 'guide_ready');
    if (!e) return '<span class="mg-mail mg-mail--none">Not yet</span>';
    return e.status === 'failed'
      ? `<span class="mg-mail mg-mail--failed">${ico('x')}Didn’t send</span>`
      : `<span class="mg-mail mg-mail--sent">${ico('check')}Sent</span>`;
  }
  function tookText(o, now, short) {
    const s = statusOf(o, now);
    if (o.guide && o.guide.delivered_at) return short ? `Took ${mins(o.paid_at, o.guide.delivered_at)} min` : `${mins(o.paid_at, o.guide.delivered_at)} min`;
    if (s.group === 'progress') return s === S.starting && mins(o.paid_at, now) < 2 ? 'Just bought' : `${mins((o.job && o.job.started_at) || o.paid_at, now)} min so far`;
    return '—';
  }

  // ── Views: app ────────────────────────────────────────────────────────
  function viewOverview(now) {
    const attn = attentionItems(now);
    const prog = inProgress(now);
    const st = stats(now);
    const ms = milestone(now);
    const today = state.orders.filter((o) => isToday(o.paid_at, now));
    const deliveredToday = state.orders.filter((o) => o.guide && isToday(o.guide.delivered_at, now)).length;
    const lede = attn.length
      ? `${plural(attn.length, 'person', 'people')} could use your eye. Everything else is running smoothly.`
      : deliveredToday
        ? `Everything’s running smoothly. ${plural(deliveredToday, 'guide', 'guides')} went out today.`
        : 'A quiet start. Everything is ready for the first order of the day.';
    const periods = [['today', 'Today'], ['week', 'Last 7 days'], ['all', 'All time']];

    const attnBlock = attn.length
      ? `<ul class="mg-list">${attn.map((a) => `
          <li><a class="mg-attn" href="${orderHref(a.o)}">
            <span class="mg-attn__icon">${ico(a.icon)}</span>
            <span class="mg-attn__text"><span class="mg-attn__title">${esc(a.title)}</span><span class="mg-attn__meta">${esc(a.meta)}</span></span>
            <span class="mg-attn__go"><span class="mg-attn__go-text">Open order </span>›</span>
          </a></li>`).join('')}</ul>`
      : `<div class="mg-empty">${mark}<p class="mg-empty__title">Nothing needs you right now.</p><p class="mg-lede">${today.length ? 'Every guide today arrived on time, and every email went out.' : 'No orders yet today. The moment someone buys a Light, you’ll see it here.'}</p></div>`;

    const progBlock = prog.length
      ? `<ul class="mg-list">${prog.map((o) => {
          const s = statusOf(o, now);
          const steps = STEPS.map((label, i) => `<li class="${i <= s.step ? 'is-done' : ''}${i === s.step ? ' is-now' : ''}">${esc(label)}</li>`).join('');
          const note = s === S.retrying ? 'restarted automatically' : s === S.slow ? 'taking longer than usual' : 'on track';
          return `<li><a class="mg-prog" href="${orderHref(o)}">
            <span class="mg-prog__who"><span class="mg-prog__name">${esc(o.name)}</span><span class="mg-prog__meta">${product(o.product)} · bought ${fmtTime(o.paid_at)}</span></span>
            <ol class="mg-steps" aria-label="Progress: ${esc(s.label)}">${steps}</ol>
            <span class="mg-prog__time"><span class="mg-prog__mins">${mins((o.job && o.job.started_at) || o.paid_at, now)} min</span><span class="mg-prog__note">${note}</span></span>
          </a></li>`;
        }).join('')}</ul>`
      : '<p class="mg-small">No guides being written right now.</p>';

    const feed = activity(now);
    const refreshNote = state.refreshFailedAt
      ? `<p class="mg-notice" role="status">We couldn’t refresh just now. Showing what we had at ${fmtTime(state.loadedAt)}.</p>` : '';

    return `<div class="mg-wrap">
      ${refreshNote}
      <section class="mg-row">
        <div class="mg-head">
          <div class="mg-eyebrow">${esc(fmtLongDay(now))}</div>
          <h1 class="mg-greet" tabindex="-1">${esc(greeting(now))}</h1>
          <p class="mg-lede">${esc(lede)}</p>
        </div>
        <div class="mg-seg" role="group" aria-label="Time period">
          ${periods.map(([id, label]) => `<button type="button" data-action="period" data-value="${id}" aria-pressed="${state.period === id}">${label}</button>`).join('')}
        </div>
      </section>

      <section class="mg-stats" aria-label="Headline numbers">
        <div class="mg-stat"><span class="mg-stat__label">Orders</span><span class="mg-stat__num">${st.orders}</span><span class="mg-stat__note mg-only-desktop">${esc(st.split)}${st.refundedCount ? ` · ${st.refundedCount} refunded` : ""}</span></div>
        <div class="mg-stat"><span class="mg-stat__label">Revenue</span><span class="mg-stat__num">${st.revenue ? esc(st.revenue) : '—'}</span><span class="mg-stat__note">${st.revenue ? (st.revenuePartial ? 'Some orders don’t have an amount yet' : '&nbsp;') : 'Appears once we save amounts'}</span></div>
        <div class="mg-stat"><span class="mg-stat__label">Guides delivered</span><span class="mg-stat__num">${st.delivered}</span><span class="mg-stat__note mg-only-desktop">${st.avg != null ? `Usually ${st.avg} min` : '&nbsp;'}</span></div>
        ${costCard(st)}
        <div class="mg-stat mg-stat--gold"><span class="mg-stat__label">Being written now</span><span class="mg-stat__num">${prog.length}</span><span class="mg-stat__note mg-only-desktop">${prog.some((o) => statusOf(o, now) === S.slow) ? 'One is slow' : prog.length ? 'On track' : '&nbsp;'}</span></div>
        <a class="mg-stat mg-stat--attn" href="#attention"><span class="mg-stat__label">${ico('alert')}Needs attention</span><span class="mg-stat__num">${attn.length}</span><span class="mg-stat__note mg-only-desktop">${attn.length ? 'See below' : 'All clear'}</span></a>
      </section>

      <div class="mg-cols">
        <div class="mg-col-main">
          <section class="mg-section" id="attention" aria-labelledby="h-attn"><h2 class="mg-h2" id="h-attn">Needs your attention</h2>${attnBlock}</section>
          <section class="mg-section" aria-labelledby="h-prog">
            <div class="mg-section__head"><h2 class="mg-h2" id="h-prog">Being written now</h2><span class="mg-small">Updates every 30 seconds</span></div>
            ${progBlock}
          </section>
        </div>
        <aside class="mg-col-side">
          <section class="mg-card" aria-labelledby="h-feed">
            <h2 class="mg-h3" id="h-feed" style="margin-bottom:8px">Recent activity</h2>
            ${feed.length ? `<ul class="mg-feed">${feed.map((e) => `<li><span>${esc(e.text)}</span><time datetime="${esc(e.at)}">${fmtWhen(e.at, now)}</time></li>`).join('')}</ul>` : '<p class="mg-small">Nothing yet today.</p>'}
            ${state.orders.some((o) => o.checkin) ? `<p class="mg-small" style="margin-top:10px"><a href="#/feedback" style="color:var(--ink);font-weight:700">See Day 5 check-in answers →</a></p>` : ''}
          </section>
          ${ms ? `<section class="mg-milestone"><div class="mg-eyebrow">A small milestone</div><p class="mg-milestone__big">${esc(ms.big)}</p><p class="mg-small" style="color:var(--ink)">${esc(ms.small)}</p></section>` : ''}
          <section class="mg-card mg-card--dashed">
            <div class="mg-section__head"><h2 class="mg-h3" style="font-size:22px">Your morning note</h2><span class="mg-soon">Soon</span></div>
            <p class="mg-small" style="margin-top:8px">A short email at 7am: “Yesterday: 16 orders, 16 delivered, nothing needed you.”</p>
          </section>
        </aside>
      </div>
    </div>`;
  }

  function filteredOrders(now) {
    const f = state.filters;
    const from = periodStart(f.range, now);
    const q = f.q.trim().toLowerCase();
    return state.orders.filter((o) => {
      const s = statusOf(o, now);
      if (toDate(o.paid_at) < from) return false;
      if (f.product !== 'all' && o.product !== f.product) return false;
      if (f.status === 'progress' && s.group !== 'progress') return false;
      if (f.status === 'delivered' && s.group !== 'delivered') return false;
      if (f.status === 'refunded' && s.group !== 'refunded') return false;
      if (f.status === 'attention' && !needsAttention(o, s)) return false;
      if (q && !(`${o.name} ${o.email} ${o.order_number}`.toLowerCase().includes(q))) return false;
      return true;
    }).sort((a, b) => toDate(b.paid_at) - toDate(a.paid_at));
  }

  function viewOrders(now) {
    const f = state.filters;
    const from = periodStart(f.range, now);
    const inRange = state.orders.filter((o) => toDate(o.paid_at) >= from && (f.product === 'all' || o.product === f.product));
    const count = (fn) => inRange.filter((o) => fn(statusOf(o, now), o)).length;
    const chips = [
      ['all', `All · ${inRange.length}`, ''],
      ['attention', `Needs attention · ${count((s, o) => needsAttention(o, s))}`, ' mg-chip--attn'],
      ['progress', `In progress · ${count((s) => s.group === 'progress')}`, ''],
      ['delivered', `Delivered · ${count((s) => s.group === 'delivered')}`, ''],
    ];
    const refundedN = count((s) => s.group === 'refunded');
    if (refundedN || f.status === 'refunded') chips.push(['refunded', `Refunded · ${refundedN}`, '']);
    return `<div class="mg-wrap">
      <div class="mg-row">
        <div class="mg-head"><h1 class="mg-h1" tabindex="-1">Orders</h1><p class="mg-small">${plural(state.orders.length, 'order', 'orders')} in all · newest first</p></div>
        <a class="mg-small mg-only-desktop" href="#/customers" style="font-weight:600">Group by customer ›</a>
      </div>
      <div class="mg-filters">
        <label class="mg-search"><span class="sr-only">Search by name or email</span>${ico('search')}
          <input class="mg-input" id="orders-q" type="search" data-filter="q" placeholder="Search by name or email" value="${esc(f.q)}" autocomplete="off"></label>
        <select class="mg-select" id="orders-product" data-filter="product" aria-label="Product">
          <option value="all"${f.product === 'all' ? ' selected' : ''}>All products</option>
          <option value="lift-light"${f.product === 'lift-light' ? ' selected' : ''}>Lift Light</option>
          <option value="launch-light"${f.product === 'launch-light' ? ' selected' : ''}>Launch Light</option>
        </select>
        <select class="mg-select" id="orders-range" data-filter="range" aria-label="Date range">
          <option value="today"${f.range === 'today' ? ' selected' : ''}>Today</option>
          <option value="week"${f.range === 'week' ? ' selected' : ''}>Last 7 days</option>
          <option value="all"${f.range === 'all' ? ' selected' : ''}>All time</option>
        </select>
      </div>
      <div class="mg-chips" role="group" aria-label="Filter by status">
        ${chips.map(([id, label, cls]) => `<button type="button" class="mg-chip${cls}" data-action="status" data-value="${id}" aria-pressed="${f.status === id}">${esc(label)}</button>`).join('')}
      </div>
      <div id="orders-results">${ordersResults(now)}</div>
    </div>`;
  }

  function ordersResults(now) {
    const rows = filteredOrders(now);
    if (!rows.length) {
      const none = !state.orders.length;
      return `<div class="mg-empty">${mark}<p class="mg-empty__title">${none ? 'No orders yet.' : 'No orders match.'}</p><p class="mg-lede">${none ? 'The moment someone buys a Light, it will show up here.' : 'Try a different name, status or date range.'}</p></div>`;
    }
    const table = `<div class="mg-table-wrap mg-only-desktop"><table class="mg-table">
      <thead><tr><th scope="col">Customer</th><th scope="col">Product</th><th scope="col">Bought</th><th scope="col">Status</th><th scope="col">Time to deliver</th><th scope="col">Guide email</th></tr></thead>
      <tbody>${rows.map((o) => `<tr class="mg-rowlink" data-href="${orderHref(o)}">
        <td><a class="mg-name" href="${orderHref(o)}">${esc(o.name)}</a><span class="mg-sub">${esc(o.email)}</span></td>
        <td>${product(o.product)}</td>
        <td class="mg-nowrap">${fmtWhen(o.paid_at, now)}</td>
        <td>${pill(statusOf(o, now))}</td>
        <td class="mg-nowrap">${tookText(o, now)}</td>
        <td>${mailCell(o)}</td>
      </tr>`).join('')}</tbody></table></div>`;
    const cards = `<ul class="mg-list mg-only-phone">${rows.map((o) => `<li><a class="mg-ocard" href="${orderHref(o)}">
        <span class="mg-ocard__top"><span class="mg-ocard__name">${esc(o.name)}</span><span class="mg-ocard__line">${fmtWhen(o.paid_at, now)}</span></span>
        <span class="mg-ocard__line">${esc(o.email)} · ${product(o.product).split(' ')[0]}</span>
        <span>${pill(statusOf(o, now))}</span>
        <span style="font-size:13px">${tookText(o, now, true)}${o.guide ? ' · ' + mailCell(o) : ''}</span>
      </a></li>`).join('')}</ul>`;
    return table + cards + `<p class="mg-small" style="margin-top:14px">Showing ${plural(rows.length, 'order', 'orders')}.</p>`;
  }

  function timeline(o, now) {
    const items = [];
    const add = (at, title, note, kind) => items.push({ at, title, note: note || '', kind: kind || 'ok' });
    const j = o.job || {};
    if (o.payment_status === 'pending') add(o.paid_at, 'Payment pending', 'Checkout hasn’t settled yet. Usually clears on its own.', 'wait');
    else add(o.paid_at, `Paid for ${product(o.product)}`, `Order ${o.order_number}`);
    const conf = emailOf(o, 'order_confirmation');
    if (conf) add(conf.sent_at, conf.status === 'failed' ? 'Order confirmation email didn’t send' : 'Order confirmation email sent', conf.status === 'failed' ? '' : `Delivered to ${o.email}`, conf.status === 'failed' ? 'bad' : 'ok');
    if (j.writing_started_at || j.started_at) add(j.writing_started_at || j.started_at, 'Being written', '');
    const retryAts = j.retry_at || [];
    for (let i = 0; i < (j.retry_count || 0); i++) add(retryAts[i] || null, 'We restarted it automatically', i === 0 ? 'This happens with about 1 in 4 guides. Nothing for you to do.' : '', 'retry');
    if (j.editing_started_at) add(j.editing_started_at, 'Final read-through', '');
    const s = statusOf(o, now);
    if (s.group === 'progress') add(null, s === S.slow ? `Still working · ${mins(j.started_at || o.paid_at, now)} min so far` : `${s.label} now`, s === S.slow ? 'Longer than usual. If it doesn’t finish, we’re alerted automatically.' : 'Usually ready in 10 to 15 minutes.', s === S.slow ? 'bad' : 'wait');
    if (j.status === 'failed') add(j.finished_at, 'Couldn’t finish', 'We’ve been alerted and are on it.', 'bad');
    if (o.guide && o.guide.delivered_at) add(o.guide.delivered_at, 'Guide ready', `${mins(o.paid_at, o.guide.delivered_at)} minutes from purchase`);
    const ready = emailOf(o, 'guide_ready');
    if (ready) add(ready.sent_at, ready.status === 'failed' ? '“Your guide is ready” email didn’t send' : '“Your guide is ready” email sent', ready.status === 'failed' ? 'The guide itself is fine. Resending is coming soon; for now, email the link yourself.' : `Delivered to ${o.email}`, ready.status === 'failed' ? 'bad' : 'ok');
    const r = o.reactions || {};
    const reactAt = [].concat((r.hearts || []).map((h) => h.at), (r.answers || []).map((a) => a.at), (r.notes || []).map((x) => x.at)).filter(Boolean).sort()[0];
    if (reactAt) add(reactAt, `${first(o.name)} left reactions in the guide`, [r.hearts && r.hearts.length ? plural(r.hearts.length, 'heart', 'hearts') : '', r.answers && r.answers.length ? plural(r.answers.length, 'reflection answer', 'reflection answers') : '', r.notes && r.notes.length ? plural(r.notes.length, 'slide note', 'slide notes') : ''].filter(Boolean).join(', '));
    const x = o.exercise;
    if (x && x.choice === 'yes') {
      add(x.chose_at, `${first(o.name)} asked for a practice exercise`, '', 'ok');
      if (x.status === 'sent') add(x.sent_at, 'Practice exercise emailed', x.title ? `“${x.title}”` : '');
      else if (x.status === 'failed') add(null, 'Practice exercise didn’t send yet', 'We retry automatically and get an alert if it keeps failing.', 'bad');
      else add(null, 'Writing their practice exercise', 'Usually arrives within a few minutes.', 'wait');
    }
    if (o.refunded_at) add(o.refunded_at, `Refunded${refundedCents(o) ? ' ' + fmtMoney(refundedCents(o)) : ''}`, isRefunded(o) ? 'Full refund in Stripe. Refund confirmation email sent automatically.' : 'Partial refund in Stripe.', 'retry');
    const icon = { ok: 'check', retry: 'retry', bad: 'alert', wait: 'dot' };
    return `<ol class="mg-timeline">${items.map((t) => `<li>
      <time${t.at ? ` datetime="${esc(t.at)}"` : ''}>${t.at ? fmtWhen(t.at, now) : ''}</time>
      <span class="mg-timeline__rail" aria-hidden="true"><span class="mg-dot mg-dot--${t.kind}">${ico(icon[t.kind])}</span></span>
      <span><span class="mg-timeline__title">${esc(t.title)}</span>${t.note ? `<br><span class="mg-timeline__note">${esc(t.note)}</span>` : ''}</span>
    </li>`).join('')}</ol>`;
  }

  // Practice exercise (guide's last slide, question 3).
  function exerciseBlock(o, n, now) {
    const x = o.exercise;
    if (!o.guide) return '';
    const head = (right) => `<div class="mg-section__head"><span class="mg-label">Practice exercise</span><span class="mg-small">${right}</span></div>`;
    if (!x) return `<div style="display:grid;gap:8px">${head('')}<p class="mg-small">${esc(n)} hasn’t answered the practice exercise question yet.</p></div>`;
    if (x.choice === 'no') return `<div style="display:grid;gap:8px">${head(fmtWhen(x.chose_at, now))}<p class="mg-small">${esc(n)} said no thanks.</p></div>`;
    const d = x.detail || null;
    const state = x.status === 'sent' ? `Emailed ${fmtWhen(x.sent_at, now)}` : x.status === 'failed' ? 'Didn’t send yet · retrying' : 'Being written';
    // 2026-12-08: Brooke's short card (title, time_label, growth_edge, notice,
    // practice, reflect_question). Older rows have minutes/why/steps/notice.
    const isCard = d && typeof d.practice === 'string';
    const body = isCard ? `<div class="mg-quote"><span class="mg-quote__q">${esc(d.title || '')}${d.time_label ? ' · ' + esc(d.time_label) : ''}</span>
        ${d.growth_edge ? `<p class="mg-small">Growth edge: <strong>${esc(d.growth_edge)}</strong></p>` : ''}
        ${d.notice ? `<p class="mg-small" style="color:var(--ink)">${esc(d.notice)}</p>` : ''}
        <p class="mg-small" style="color:var(--ink)"><strong>${esc(d.practice)}</strong></p>
        ${d.reflect_question ? `<p class="mg-small" style="margin-top:6px"><em>Afterward: ${esc(d.reflect_question)}</em></p>` : ''}</div>`
      : d ? `<div class="mg-quote"><span class="mg-quote__q">${esc(d.title || '')}${d.minutes ? ' · about ' + esc(String(d.minutes)) + ' min' : ''}</span>
        <p class="mg-small" style="color:var(--ink)">${esc(d.why || '')}</p>
        <ol style="margin:4px 0 0;padding-left:20px;display:grid;gap:4px">${(d.steps || []).map((st) => `<li class="mg-small" style="color:var(--ink)">${esc(st)}</li>`).join('')}</ol>
        ${d.notice ? `<p class="mg-small" style="margin-top:6px"><em>Afterward: ${esc(d.notice)}</em></p>` : ''}</div>`
      : `<p class="mg-small">${esc(n)} said yes. The exercise is being written from their guide.</p>`;
    const err = x.error ? `<p class="mg-small" style="color:var(--error-text)">${esc(x.error)}</p>` : '';
    return `<div style="display:grid;gap:8px">${head(esc(state))}${body}${err}</div>`;
  }

  function viewOrder(o, now) {
    if (!o) {
      return `<div class="mg-wrap mg-wrap--narrow"><a class="mg-back" href="#/orders">${ico('chevL')}All orders</a>
        <div class="mg-empty">${mark}<h1 class="mg-empty__title" tabindex="-1">We couldn’t find that order.</h1><p class="mg-lede">It may have a different order number. Try searching for the customer’s name.</p></div></div>`;
    }
    const s = statusOf(o, now);
    const n = first(o.name);
    const r = o.reactions || {};
    const titles = {};
    ((o.guide && o.guide.slides) || []).forEach((sl) => { titles[sl.n] = sl.title; });
    const slideCount = (o.guide && o.guide.slides && o.guide.slides.length) || null;
    const ci = o.checkin || null;
    const optLabels = [['love', 'I love it'], ['taking_in', 'Still taking it in'], ['just_ok', 'It’s just ok'], ['not_me', 'Some of it doesn’t feel like me']];
    const tech = state.me && state.me.technical;
    const j = o.job || {};
    const metaBits = [esc(o.email), `Bought ${esc(fmtLongDay(o.paid_at))} at ${fmtTime(o.paid_at)}`];
    if (o.guide && o.guide.delivered_at) metaBits.push(`Guide ready in ${mins(o.paid_at, o.guide.delivered_at)} minutes`);
    if (typeof o.amount_cents === 'number') metaBits.push(`Paid ${fmtMoney(o.amount_cents)}`);
    if (o.refunded_at) metaBits.push(`Refunded ${refundedCents(o) ? fmtMoney(refundedCents(o)) + ' ' : ''}on ${esc(fmtLongDay(o.refunded_at))}${o.courtesy_refund ? ' (courtesy, guide kept)' : ''}`);
    if (o.cost && typeof o.cost.usd === 'number') metaBits.push(`Cost to make ${fmtUsd(o.cost.usd)}${j.retry_count ? ' (includes the restart)' : ''}`);

    const notesHtml = r.notes && r.notes.length ? `<div style="display:grid;gap:10px"><div class="mg-label">Slide notes · ${r.notes.length}</div>
          ${slideNotesList(r.notes.map((x) => ({ x, o: null })), () => titles)}</div>` : '';
    const reactions = (r.answers && r.answers.length) || (r.hearts && r.hearts.length) || notesHtml
      ? `${notesHtml}${r.answers && r.answers.length ? `<div style="display:grid;gap:14px"><div class="mg-label">Reflection answers</div>${r.answers.slice().sort((a, b) => a.q - b.q).map((a) => `
          <div class="mg-quote"><span class="mg-quote__q">${esc(a.question || 'Reflection ' + a.q)}</span><p class="mg-quote__a">“${esc(a.text)}”</p></div>`).join('')}</div>` : ''}
         ${r.hearts && r.hearts.length ? `<div style="display:grid;gap:10px"><div class="mg-label">Slides ${esc(n)} hearted · ${r.hearts.length}${slideCount ? ' of ' + slideCount : ''}</div>
          <ul class="mg-hearts">${r.hearts.slice().sort((a, b) => a.slide - b.slide).map((h) => `<li><svg viewBox="0 0 24 24" aria-hidden="true">${P.heart}</svg><span><strong>Slide ${h.slide}</strong>${titles[h.slide] ? ' · ' + esc(titles[h.slide]) : ''}</span></li>`).join('')}</ul></div>` : ''}`
      : `<p class="mg-small">${o.guide ? `${esc(n)} hasn’t left any reactions yet.` : 'Reactions appear here once the guide is delivered and read.'}</p>`;

    return `<div class="mg-wrap">
      <a class="mg-back" href="#/orders">${ico('chevL')}All orders</a>
      <section style="display:grid;gap:14px">
        <div class="mg-eyebrow">${product(o.product)} · Order ${esc(o.order_number)}</div>
        <div class="mg-titlerow"><h1 class="mg-h1" tabindex="-1">${esc(o.name)}</h1>${pill(s, true)}</div>
        <p class="mg-lede">${metaBits.join(' · ')}</p>
        <div class="mg-actions">
          ${o.guide && o.guide.url ? `<a class="mg-btn mg-btn--primary mg-btn--lg" href="${esc(o.guide.url)}" target="_blank" rel="noopener">View ${esc(n)}’s guide ↗<span class="sr-only"> (opens in a new tab)</span></a>` : ''}
          <a class="mg-btn mg-btn--secondary mg-btn--lg" href="mailto:${esc(o.email)}?subject=${encodeURIComponent('Your Magnella ' + product(o.product))}">${ico('mail')}Email ${esc(n)}</a>
        </div>
        ${courtesyBlock(o, n)}
        <div class="mg-soonbar" role="group" aria-label="Actions coming soon">
          <span class="mg-soon">Coming soon</span>
          <button type="button" class="mg-btn mg-btn--soon" disabled>Resend guide email</button>
          <button type="button" class="mg-btn mg-btn--soon" disabled>Write the guide again</button>
          <button type="button" class="mg-btn mg-btn--soon" disabled>Open payment in Stripe</button>
        </div>
      </section>

      <div class="mg-cols">
        <div class="mg-col-main" style="gap:22px">
          <section class="mg-card mg-card--raised" style="display:grid;gap:16px" aria-labelledby="h-tl"><h2 class="mg-h2" id="h-tl">What happened</h2>${timeline(o, now)}</section>
          <section class="mg-card mg-card--raised" style="display:grid;gap:20px" aria-labelledby="h-told">
            <h2 class="mg-h2" id="h-told">What ${esc(n)} told us</h2>
            ${state.actionError ? `<p class="mg-small" role="alert"><strong>${esc(state.actionError)}</strong></p>` : ''}
            ${reactions}
            ${exerciseBlock(o, n, now)}
            <div style="display:grid;gap:10px">
              <div class="mg-section__head"><span class="mg-label">Day 5 check-in</span><span class="mg-small">${ci && ci.at ? fmtWhen(ci.at, now) : ''}</span></div>
              <div class="mg-opts">${optLabels.map(([k, l]) => `<span class="${ci && ci.answer === k ? 'is-picked' : ''}">${ci && ci.answer === k ? '✓ ' : ''}${l}</span>`).join('')}</div>
              ${checkinNote(o, n, now)}
            </div>
            ${refreshBlock(o, n, now)}
            ${testimonialBlock(o, n, now)}
          </section>
          <section class="mg-card mg-card--raised" style="display:grid;gap:12px" aria-labelledby="h-em">
            <h2 class="mg-h2" id="h-em">Emails to ${esc(n)}</h2>
            <ul class="mg-emails">${(o.emails || []).slice().sort((a, b) => toDate(a.sent_at) - toDate(b.sent_at)).map((e) => `<li>
              <span><span class="mg-emails__name">${e.type === 'order_confirmation' ? 'Order confirmation' : e.type === 'guide_ready' ? 'Your guide is ready' : esc(MAIL_LABELS[e.type] || e.label || e.type)}</span><span class="mg-sub">${fmtWhen(e.sent_at, now)}</span></span>
              ${mailStatus(e)}
            </li>`).join('') || '<li><span class="mg-small">No emails yet.</span></li>'}
</ul>
            ${followupStatus(o, n, now)}
            <p class="mg-small">“Delivered” means ${esc(n)}’s email provider accepted it. It can still land in a spam folder, and we don’t track whether emails are opened. That’s part of the privacy promise in every guide email.</p>
          </section>
        </div>

        <aside class="mg-col-side" style="gap:22px">
          ${o.guide ? guideViewer(o) : ''}
          <section class="mg-card" style="display:grid;gap:12px" aria-labelledby="h-birth">
            <h2 class="mg-h3" id="h-birth">Birth details</h2>
            <dl class="mg-dl">
              <dt>Date</dt><dd>${fmtDob(o.birth && o.birth.date)}</dd>
              <dt>Time</dt><dd>${o.birth && o.birth.time ? esc(fmtTime('2000-01-01T' + o.birth.time)) : 'Unknown'}</dd>
              <dt>Place</dt><dd>${esc([o.birth && o.birth.city, o.birth && o.birth.country].filter(Boolean).join(', ') || '—')}</dd>
              ${o.recent_roles ? `<dt>Recent roles</dt><dd>${esc(o.recent_roles)}</dd>` : ''}
            </dl>
          </section>
          ${tech ? `<details class="mg-tech"><summary>Technical detail <span style="font-weight:400;color:var(--muted)">· for Tom</span></summary>
            <dl class="mg-dl">
              <dt>job status</dt><dd>${esc(j.status || '—')}</dd>
              <dt>retry_count</dt><dd>${esc(j.retry_count || 0)}</dd>
              <dt>model</dt><dd>${esc((o.guide && o.guide.model) || j.model || '—')}</dd>
              <dt>quality check</dt><dd>${esc((o.guide && o.guide.quality_check) || '—')}</dd>
              <dt>stripe session</dt><dd>${esc(o.stripe_session_id || '—')}</dd>
              <dt>claude cost</dt><dd>${o.cost ? `${esc(fmtUsd(o.cost.usd))} · ${esc(o.cost.calls)} calls · in ${esc(o.cost.input_tokens)} · out ${esc(o.cost.output_tokens)} · cache read ${esc(o.cost.cache_read_tokens)} · cache write ${esc(o.cost.cache_write_tokens)}` : 'not tracked (before Dec 3)'}</dd>
              <dt>last error</dt><dd>${esc(j.last_error || '—')}</dd>
              ${(o.emails || []).filter((e) => e.error).map((e) => `<dt>${esc(e.type)} error</dt><dd>${esc(e.error)}</dd>`).join('')}
            </dl></details>` : ''}
        </aside>
      </div>
    </div>`;
  }

  // ── Email sequence on the order page (2026-12-17) ──────────────────────
  // Buttons send { action, intake_id } to admin-dashboard, then reload.
  const seqBtn = (o, action, label, primary) => `<button type="button" class="mg-btn ${primary ? 'mg-btn--primary' : 'mg-btn--secondary'}" data-action="seq" data-value="${action}" data-intake="${esc(o.intake_id || '')}"${state.busyAction ? ' disabled' : ''}>${state.busyAction === action ? 'Saving…' : label}</button>`;
  const SHARE = { first_name: 'OK to share with their first name', anonymous: 'OK to share anonymously', private: 'Please keep it private' };

  function checkinNote(o, n, now) {
    const ci = o.checkin;
    if (!ci) {
      if (!o.sequence) return '<p class="mg-small">This order isn’t in the follow-up emails (it came before they started, or it isn’t Lift Light).</p>';
      return `<p class="mg-small">No answer yet. If ${esc(n)} picks the last one, the order shows up in Needs attention.</p>`;
    }
    if (ci.answer === 'love') return `<p class="mg-small">${esc(n)} loves it.${o.testimonial ? '' : ' They haven’t written a testimonial yet.'}</p>`;
    const note = ci.note ? `<div class="mg-quote"><span class="mg-quote__q">${ci.answer === 'just_ok' ? 'What would have made you love it?' : 'What’s still on your mind?'}${ci.note_at ? ' · ' + fmtWhen(ci.note_at, now) : ''}</span><p class="mg-quote__a">“${esc(ci.note)}”</p></div>` : '';
    if (ci.answer === 'taking_in') return `${note}<p class="mg-small">${esc(n)} is still taking it in. No more asks; the Day 14 email still goes out.</p>`;
    if (ci.answer === 'just_ok') return `${note}<p class="mg-small">${esc(n)} said it’s just ok${ci.note ? '' : ' and didn’t leave a note'}. Their follow-up emails carry on as normal.</p>`;
    if (ci.resolved) return `<p class="mg-small">${esc(n)} said it doesn’t quite feel like them.${ci.handled_at ? ` Marked handled ${fmtWhen(ci.handled_at, now)}.` : ' Resolved.'}</p>`;
    return `<p class="mg-small">${esc(n)} said it doesn’t quite feel like them, so the order is in Needs attention and their follow-up emails are on hold. Reach out, then mark it handled.</p>
      <div>${seqBtn(o, 'checkin_handled', 'Mark as handled', true)}</div>`;
  }

  // Automatic rewrite (2026-12-28): where it is, and the button for the cases
  // that need Brooke (details unchanged, or the rewrite failed).
  const REWRITE = {
    waiting: (n) => `Their birth details didn’t change, so nothing has been rewritten yet. Have a look, then rewrite it. ${n} was promised the new guide within 24 hours.`,
    rewriting: (n) => `Rewriting ${n}’s guide now. They’ll get an email with the new guide as soon as it’s ready, usually within the hour.`,
    sending: (n) => `The new guide is ready and the email to ${n} is going out.`,
    failed: (n) => `The rewrite didn’t finish, so ${n} hasn’t been sent anything yet. Try again, or reply to them personally.`,
    refund_instead: (n) => `${n} asked for a refund instead.`,
  };
  function rewriteLine(o, n, now) {
    const rr = o.refresh_request;
    if (!rr || !rr.status) return '';
    if (rr.status === 'done') {
      const after = o.checkin_after_refresh;
      const ans = after ? { love: 'loves it', taking_in: 'is still taking it in', just_ok: 'said it’s just ok', not_me: 'said it still doesn’t feel like them (they can only choose a refund now)' }[after.answer] : null;
      return `<p class="mg-small"><strong>Guide rewritten</strong>${rr.completed_at ? ' ' + fmtWhen(rr.completed_at, now) : ''}.${rr.new_guide_url ? ` <a href="${esc(rr.new_guide_url)}" target="_blank" rel="noopener">Open the new guide</a>.` : ''} The check-in about it goes 3 days later.${ans ? ` After the rewrite, ${esc(n)} ${esc(ans)}.` : ''}</p>`;
    }
    const text = (REWRITE[rr.status] || (() => ''))(esc(n));
    const btn = ['waiting', 'failed'].includes(rr.status)
      ? `<div>${seqBtn(o, 'rewrite_guide', rr.status === 'failed' ? 'Try the rewrite again' : 'Rewrite guide now', true)}</div>` : '';
    return `<p class="mg-small">${text}</p>${state.actionError && btn ? `<p class="mg-small" role="alert"><strong>${esc(state.actionError)}</strong></p>` : ''}${btn}`;
  }

  function refreshBlock(o, n, now) {
    const rr = o.refresh_request;
    if (!rr) return '';
    const bits = [];
    if (rr.details_changed) bits.push('They changed their birth details');
    if (rr.birth_time_unknown) bits.push('They’re not sure of their birth time');
    return `<div class="mg-quote">
      <span class="mg-quote__q">${rr.choice === 'refund' ? 'Asked for a refund' : 'Asked for a rewrite'} · ${fmtWhen(rr.at, now)}${rr.handled_at ? ' · handled' : ''}</span>
      ${rr.what_didnt_land ? `<p class="mg-quote__a">“${esc(rr.what_didnt_land)}”</p>` : '<p class="mg-small">They didn’t say what didn’t land.</p>'}
      ${bits.length ? `<p class="mg-small">${esc(bits.join(' · '))}</p>` : ''}
    </div>${rewriteLine(o, n, now)}`;
  }

  function testimonialBlock(o, n, now) {
    const t = o.testimonial;
    if (!t) return '';
    return `<div style="display:grid;gap:10px">
      <div class="mg-section__head"><span class="mg-label">Testimonial</span><span class="mg-small">${fmtWhen(t.at, now)}</span></div>
      <div class="mg-quote"><span class="mg-quote__q">What the guide got right</span><p class="mg-quote__a">“${esc(t.got_right)}”</p></div>
      ${t.anything_else ? `<div class="mg-quote"><span class="mg-quote__q">Anything else</span><p class="mg-quote__a">“${esc(t.anything_else)}”</p></div>` : ''}
      <p class="mg-small"><strong>${esc(SHARE[t.share_permission] || t.share_permission)}.</strong> ${t.reviewed_at ? `Reviewed ${fmtWhen(t.reviewed_at, now)}.` : 'Not reviewed yet.'}</p>
      ${t.reviewed_at ? '' : `<div>${seqBtn(o, 'testimonial_reviewed', 'Mark reviewed', false)}</div>`}
    </div>`;
  }

  // Delivery per email (2026-12-17), from Resend. null = not reported (older
  // emails, or Resend hasn't said yet) → plain "Sent".
  const DELIVERY = {
    delivered: ['sent', 'check', 'Delivered'],
    delayed: ['none', 'clock', 'Delayed, still trying'],
    bounced: ['failed', 'x', 'Bounced'],
    complained: ['failed', 'x', 'Marked as spam'],
    failed: ['failed', 'x', 'Didn’t deliver'],
  };
  function mailStatus(e) {
    if (e.status === 'failed') return `<span class="mg-mail mg-mail--failed">${ico('x')}Didn’t send</span>`;
    const d = DELIVERY[e.delivery];
    if (!d) return `<span class="mg-mail mg-mail--sent">${ico('check')}Sent</span>`;
    return `<span class="mg-mail mg-mail--${d[0]}">${ico(d[1])}${d[2]}</span>`;
  }

  // Courtesy refund (2026-12-17): a full refund takes the guide offline. If the
  // money went back for another reason (a VIP who paid by mistake), this puts
  // the guide back and keeps the follow-up emails going.
  function courtesyBlock(o, n) {
    if (!isRefunded(o)) return '';
    return `<div class="mg-card" style="display:grid;gap:10px">
      <p class="mg-small"><strong>Refunded in full, so ${esc(n)}’s guide is offline</strong> and the follow-up emails have stopped. If this was a courtesy refund (for example a VIP who paid by mistake), you can give the guide back. The refund stays as it is in Stripe.</p>
      ${state.actionError ? `<p class="mg-small" role="alert"><strong>${esc(state.actionError)}</strong></p>` : ''}
      <div>${seqBtn(o, 'keep_guide', 'Keep guide (courtesy refund)', true)}</div>
    </div>`;
  }

  function followupStatus(o, n, now) {
    const s = o.sequence;
    if (!s) return '';
    if (s.bounced_at) {
      return `<p class="mg-small"><strong>Emails stopped.</strong> ${s.bounced_reason === 'complaint' ? `${esc(n)} marked one of our emails as spam` : `${esc(n)}’s email address bounced`} (${fmtWhen(s.bounced_at, now)}), so nothing more goes to it.</p>`;
    }
    const line = s.paused_at
      ? `<strong>Follow-up emails paused</strong> since ${fmtWhen(s.paused_at, now)}. Any email more than 3 days past due while paused is skipped.`
      : s.unsubscribed_at
        ? `${esc(n)} unsubscribed from the follow-up emails.`
        : `Follow-up emails are on. Pause them while you’re helping ${esc(n)} with something.`;
    return `<div style="display:grid;gap:10px"><p class="mg-small">${line}</p>
      ${s.unsubscribed_at && !s.paused_at ? '' : `<div>${s.paused_at ? seqBtn(o, 'resume_emails', 'Resume emails', true) : seqBtn(o, 'pause_emails', 'Pause follow-up emails', false)}</div>`}</div>`;
  }

  async function seqAction(action, intakeId) {
    if (state.busyAction) return;
    state.busyAction = action; state.actionError = ''; render();
    try {
      if (state.demo) {
        demoAction(action, intakeId);
      } else {
        const { data: { session } } = await sb.auth.getSession();
        if (!session) { state.busyAction = null; state.screen = 'signin'; render({ moveFocus: true }); return; }
        const res = await fetch(`${CONFIG.SUPABASE_URL}/functions/v1/${CONFIG.FUNCTION}`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${session.access_token}`, apikey: CONFIG.SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
          body: JSON.stringify({ action, intake_id: intakeId }),
        });
        if (!res.ok) { let m = ''; try { m = (await res.json()).error; } catch (e) { /* not json */ } throw new Error(m || 'save ' + res.status); }
        await load();
      }
    } catch (err) {
      console.warn('dashboard action failed:', err);
      state.actionError = 'That didn’t save. Please try again.';
    }
    state.busyAction = null; render();
  }

  // Demo mode: change the fake order in place.
  function demoAction(action, intakeId) {
    const o = state.orders.find((x) => x.intake_id === intakeId);
    if (!o) return;
    const t = new Date().toISOString();
    if (action === 'testimonial_reviewed' && o.testimonial) o.testimonial.reviewed_at = t;
    if (action === 'checkin_handled' && o.checkin) { o.checkin.resolved = true; o.checkin.handled_at = t; }
    if (action === 'pause_emails' && o.sequence) o.sequence.paused_at = t;
    if (action === 'resume_emails' && o.sequence) o.sequence.paused_at = null;
    if (action === 'keep_guide' && o.payment_status === 'refunded') { o.payment_status = 'paid'; o.courtesy_refund = true; }
    if (action === 'rewrite_guide' && o.refresh_request) o.refresh_request.status = 'rewriting';
  }

  // ── Guide viewer (read-only; reactions can't be added from here) ──────
  // Pages: cover, every content slide, then the reflection slide with their answers.
  function guidePages(o) {
    const g = o.guide;
    const n = first(o.name);
    const pages = [{ kind: 'cover' }];
    (g.slides || []).filter((s) => s.n > 1).forEach((s) => pages.push({ kind: 'slide', s }));
    const qs = g.reflect_questions || [];
    if (qs.length) pages.push({ kind: 'reflect', qs });
    return { pages, n };
  }
  // Preview (the real guide page, read-only) or Text (plain slide reader).
  function guideViewer(o) {
    const n = first(o.name);
    const failed = !!state.previewFailed[o.order_number];
    const mode = failed || !o.guide.url ? 'text' : state.viewMode;
    const seg = o.guide.url ? `<div class="mg-seg mg-seg--sm" role="group" aria-label="How to view the guide">
        <button type="button" data-action="viewmode" data-value="preview" aria-pressed="${mode === 'preview'}">Preview</button>
        <button type="button" data-action="viewmode" data-value="text" aria-pressed="${mode === 'text'}">Text</button>
      </div>` : '';
    const body = mode === 'preview'
      ? `<div class="mg-phone mg-phone--live" data-live-guide="${esc(o.order_number)}">
          <div class="mg-spin" role="status"><span class="mg-spin__wheel" aria-hidden="true"></span><span class="mg-small">Opening ${esc(n)}’s guide…</span></div>
        </div>
        <button type="button" class="mg-btn mg-btn--secondary" data-action="expand" data-order="${esc(o.order_number)}">${ico('expand')}Expand</button>
        <p class="mg-small" style="text-align:center">Exactly what ${esc(n)} sees, hearts and answers included. Swipe or use the arrows inside. Read-only: nothing you tap here changes ${esc(n)}’s guide.</p>`
      : `${failed ? '<p class="mg-notice" style="margin:0">The preview didn’t load, so here’s the text version.</p>' : ''}${textViewer(o)}`;
    return `<section class="mg-card mg-preview" aria-label="${esc(n)}’s guide">${seg}${body}</section>`;
  }

  function textViewer(o) {
    const { pages, n } = guidePages(o);
    const total = pages.length;
    const i = Math.min(Math.max(state.slideAt[o.order_number] || 0, 0), total - 1);
    const p = pages[i];
    const hearted = new Set(((o.reactions && o.reactions.hearts) || []).map((h) => h.slide));
    const answers = {};
    ((o.reactions && o.reactions.answers) || []).forEach((a) => { answers[a.q] = a.text; });
    let inner;
    if (p.kind === 'cover') {
      inner = `<div><div class="mg-phone__product">${product(o.product)}</div><p class="mg-phone__title">For ${esc(n)}</p></div>
        ${o.guide.cover_zinger ? `<p class="mg-phone__zinger">“${esc(o.guide.cover_zinger)}”</p>` : '<span></span>'}`;
    } else if (p.kind === 'slide') {
      const s = p.s;
      inner = `<div class="mg-slide">
          ${hearted.has(s.n) ? `<span class="mg-slide__heart" title="${esc(n)} hearted this slide"><svg viewBox="0 0 24 24" aria-hidden="true">${P.heart}</svg><span class="sr-only">${esc(n)} hearted this slide</span></span>` : ''}
          ${s.eyebrow ? `<div class="mg-phone__product">${esc(s.eyebrow)}</div>` : ''}
          ${s.headline ? `<p class="mg-slide__headline">${esc(s.headline)}</p>` : ''}
          <div class="mg-slide__body">${bodyHtml(s.body)}</div>
        </div>`;
    } else {
      inner = `<div class="mg-slide"><div class="mg-phone__product">A few questions to sit with</div>
          ${p.qs.map((q, k) => `<div class="mg-slide__q"><p class="mg-slide__qtext">${k + 1}. ${esc(q)}</p>
            <p class="mg-slide__answer">${answers[k + 1] ? '“' + esc(answers[k + 1]) + '”' : '<em>No answer yet</em>'}</p></div>`).join('')}
        </div>`;
    }
    return `
      <div class="mg-phone${p.kind === 'cover' ? '' : ' mg-phone--slide'}">
        ${inner}
        <span class="mg-phone__foot">Magnella · Slide ${i + 1} of ${total}</span>
      </div>
      <div class="mg-pager">
        <button type="button" class="mg-pager__btn" data-action="slide" data-order="${esc(o.order_number)}" data-value="${i - 1}"${i === 0 ? ' disabled' : ''} aria-label="Previous slide">${ico('chevL')}</button>
        <span class="mg-small" aria-live="polite">${i + 1} / ${total}</span>
        <button type="button" class="mg-pager__btn" data-action="slide" data-order="${esc(o.order_number)}" data-value="${i + 1}"${i === total - 1 ? ' disabled' : ''} aria-label="Next slide">${ico('chevR')}</button>
      </div>
      <p class="mg-small" style="text-align:center">The words of ${esc(n)}’s guide, slide by slide. A heart marks the slides ${esc(n)} saved.</p>`;
  }

  // ── Live guide preview (iframe) ───────────────────────────────────────
  // The guide page is fetched (same site as this dashboard) and shown in a
  // sandboxed frame: scripts run so slides and saved hearts/answers work, but
  // the frame can't touch this page, and saving is switched off so nothing
  // Brooke taps changes the customer's guide.
  const GUIDE_W = 390, GUIDE_H = 844;      // a typical phone screen
  const guideHtml = new Map();             // url -> Promise<string>
  function fetchGuide(url) {
    if (!guideHtml.has(url)) {
      guideHtml.set(url, fetch(url, { cache: 'no-cache' }).then((r) => { if (!r.ok) throw new Error('guide ' + r.status); return r.text(); })
        .catch((e) => { guideHtml.delete(url); throw e; }));
    }
    return guideHtml.get(url);
  }
  function previewDoc(html, url) {
    const lock = `<base href="${esc(url)}"><script>(function(){var f=window.fetch;window.fetch=function(u){try{if(String(u).indexOf('save-feedback')!==-1){return Promise.resolve(new Response('{"ok":true}',{status:200,headers:{'Content-Type':'application/json'}}));}}catch(e){}return f.apply(this,arguments);};})();<\/script>`
      + '<style>.heart-btn,.note-btn,.reflect-input{pointer-events:none!important}.reflect-input{caret-color:transparent}</style>';
    return /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (m) => m + lock) : lock + html;
  }
  function makeGuideFrame(o, w, h) {
    const f = document.createElement('iframe');
    f.className = 'mg-guideframe';
    f.setAttribute('sandbox', 'allow-scripts');
    f.setAttribute('title', `${first(o.name)}’s guide (preview, read-only)`);
    f.setAttribute('referrerpolicy', 'no-referrer');
    f.style.width = w + 'px';
    f.style.height = h + 'px';
    return f;
  }
  function mountPreviews() {
    document.querySelectorAll('[data-live-guide]').forEach((box) => {
      const o = state.orders.find((x) => x.order_number === box.dataset.liveGuide);
      if (!o || !o.guide || !o.guide.url) return;
      const scale = box.clientWidth / GUIDE_W;
      const f = makeGuideFrame(o, GUIDE_W, Math.round(box.clientHeight / scale));
      f.style.transform = `scale(${scale})`;
      f.style.visibility = 'hidden';
      f.addEventListener('load', () => { f.style.visibility = ''; const s = box.querySelector('.mg-spin'); if (s) s.remove(); });
      fetchGuide(o.guide.url).then((html) => {
        if (!box.isConnected) return;
        f.srcdoc = previewDoc(html, o.guide.url);
        box.appendChild(f);
      }).catch(() => { state.previewFailed[o.order_number] = true; render(); });
    });
  }

  // Expand: a big phone on desktop, the whole screen on a phone.
  function openExpanded(o) {
    let dlg = document.getElementById('mg-guide-dialog');
    if (!dlg) {
      dlg = document.createElement('dialog');
      dlg.id = 'mg-guide-dialog';
      dlg.className = 'mg-dialog';
      dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
      dlg.addEventListener('close', () => { dlg.innerHTML = ''; });
      document.body.appendChild(dlg);
    }
    const phone = window.innerWidth <= 720;
    const barH = 56;
    const availH = window.innerHeight - (phone ? 0 : 48) - barH;
    const availW = window.innerWidth - (phone ? 0 : 48);
    const scale = phone ? 1 : Math.min(1, availH / GUIDE_H, availW / GUIDE_W);
    const w = phone ? window.innerWidth : GUIDE_W;
    const h = phone ? availH : GUIDE_H;
    dlg.innerHTML = `<div class="mg-dialog__bar"><span class="mg-dialog__title">${esc(first(o.name))}’s guide · ${product(o.product)}</span>
        <button type="button" class="mg-btn mg-btn--secondary mg-dialog__close" data-dialog-close>Close</button></div>
      <div class="mg-dialog__stage${phone ? '' : ' mg-dialog__stage--phone'}" style="width:${Math.round(w * scale)}px;height:${Math.round(h * scale)}px">
        <div class="mg-spin" role="status"><span class="mg-spin__wheel" aria-hidden="true"></span><span class="mg-small">Opening ${esc(first(o.name))}’s guide…</span></div>
      </div>`;
    dlg.querySelector('[data-dialog-close]').addEventListener('click', () => dlg.close());
    const stage = dlg.querySelector('.mg-dialog__stage');
    const f = makeGuideFrame(o, w, h);
    f.style.transform = `scale(${scale})`;
    f.style.visibility = 'hidden';
    f.addEventListener('load', () => { f.style.visibility = ''; const s = stage.querySelector('.mg-spin'); if (s) s.remove(); });
    fetchGuide(o.guide.url).then((html) => { f.srcdoc = previewDoc(html, o.guide.url); stage.appendChild(f); })
      .catch(() => { stage.innerHTML = '<p class="mg-lede" style="padding:24px;color:#fff">The guide didn’t load. Close this and try the Text view.</p>'; });
    dlg.showModal();
    dlg.querySelector('[data-dialog-close]').focus();
  }

  // ── Customers ─────────────────────────────────────────────────────────
  function customers(now) {
    const m = new Map();
    state.orders.forEach((o) => {
      const k = String(o.email || '').toLowerCase();
      if (!m.has(k)) m.set(k, { email: o.email, name: o.name, orders: [] });
      m.get(k).orders.push(o);
    });
    return [...m.values()].map((c) => {
      c.orders.sort((a, b) => toDate(b.paid_at) - toDate(a.paid_at));
      c.name = c.orders[0].name;
      c.latest = c.orders[0];
      c.hearts = c.orders.reduce((t, o) => t + ((o.reactions && o.reactions.hearts) || []).length, 0);
      c.answers = c.orders.reduce((t, o) => t + ((o.reactions && o.reactions.answers) || []).length, 0);
      c.attention = c.orders.some((o) => needsAttention(o, statusOf(o, now)));
      return c;
    }).sort((a, b) => toDate(b.latest.paid_at) - toDate(a.latest.paid_at));
  }
  const customerHref = (c) => `#/customers/${encodeURIComponent(String(c.email).toLowerCase())}`;

  function viewCustomers(now) {
    const all = customers(now);
    const q = state.customersQ.trim().toLowerCase();
    const rows = q ? all.filter((c) => `${c.name} ${c.email}`.toLowerCase().includes(q)) : all;
    const reacts = (c) => [c.hearts ? `♥ ${c.hearts}` : '', c.answers ? plural(c.answers, 'answer', 'answers') : ''].filter(Boolean).join(' · ') || '—';
    return `<div class="mg-wrap">
      <div class="mg-head"><h1 class="mg-h1" tabindex="-1">Customers</h1><p class="mg-small">${plural(all.length, 'person', 'people')} · newest purchase first</p></div>
      <label class="mg-search"><span class="sr-only">Search customers</span>${ico('search')}
        <input class="mg-input" id="customers-q" type="search" data-filter="customers" placeholder="Search by name or email" value="${esc(state.customersQ)}" autocomplete="off"></label>
      ${!rows.length ? `<p class="mg-small">${all.length ? 'No one matches that search.' : 'No customers yet.'}</p>` : `
      <div class="mg-table-wrap mg-only-desktop"><table class="mg-table">
        <thead><tr><th scope="col">Customer</th><th scope="col">Orders</th><th scope="col">Latest</th><th scope="col">Status</th><th scope="col">Reactions</th></tr></thead>
        <tbody>${rows.map((c) => `<tr class="mg-rowlink" data-href="${customerHref(c)}">
          <td><a class="mg-name" href="${customerHref(c)}">${esc(c.name)}</a><span class="mg-sub">${esc(c.email)}</span></td>
          <td>${c.orders.length}</td>
          <td class="mg-nowrap">${product(c.latest.product)} · ${fmtWhen(c.latest.paid_at, now)}</td>
          <td>${pill(statusOf(c.latest, now))}</td>
          <td class="mg-nowrap">${esc(reacts(c))}</td>
        </tr>`).join('')}</tbody></table></div>
      <ul class="mg-list mg-only-phone">${rows.map((c) => `<li><a class="mg-ocard" href="${customerHref(c)}">
        <span class="mg-ocard__top"><span class="mg-ocard__name">${esc(c.name)}</span><span class="mg-ocard__line">${plural(c.orders.length, 'order', 'orders')}</span></span>
        <span class="mg-ocard__line">${esc(c.email)}</span>
        <span>${pill(statusOf(c.latest, now))}</span>
        <span style="font-size:13px">${esc(reacts(c))}</span>
      </a></li>`).join('')}</ul>`}
    </div>`;
  }

  function viewCustomer(email, now) {
    const c = customers(now).find((x) => String(x.email).toLowerCase() === email);
    if (!c) return `<div class="mg-wrap mg-wrap--narrow"><a class="mg-back" href="#/customers">${ico('chevL')}All customers</a>
      <div class="mg-empty">${mark}<h1 class="mg-empty__title" tabindex="-1">We couldn’t find that customer.</h1></div></div>`;
    const n = first(c.name);
    const answers = [];
    c.orders.forEach((o) => ((o.reactions && o.reactions.answers) || []).forEach((a) => answers.push({ o, a })));
    const latest = c.latest;
    return `<div class="mg-wrap">
      <a class="mg-back" href="#/customers">${ico('chevL')}All customers</a>
      <section style="display:grid;gap:14px">
        <div class="mg-eyebrow">Customer · ${plural(c.orders.length, 'order', 'orders')}</div>
        <h1 class="mg-h1" tabindex="-1">${esc(c.name)}</h1>
        <p class="mg-lede">${esc(c.email)} · First bought ${esc(fmtLongDay(c.orders[c.orders.length - 1].paid_at))}</p>
        <div class="mg-actions">
          ${latest.guide && latest.guide.url ? `<a class="mg-btn mg-btn--primary mg-btn--lg" href="${esc(latest.guide.url)}" target="_blank" rel="noopener">View ${esc(n)}’s latest guide ↗<span class="sr-only"> (opens in a new tab)</span></a>` : ''}
          <a class="mg-btn mg-btn--secondary mg-btn--lg" href="mailto:${esc(c.email)}">${ico('mail')}Email ${esc(n)}</a>
        </div>
      </section>
      <div class="mg-cols">
        <div class="mg-col-main" style="gap:22px">
          <section class="mg-card mg-card--raised" style="display:grid;gap:14px" aria-labelledby="h-co"><h2 class="mg-h2" id="h-co">Orders</h2>
            <ul class="mg-list">${c.orders.map((o) => `<li><a class="mg-ocard" href="${orderHref(o)}">
              <span class="mg-ocard__top"><span class="mg-ocard__name">${product(o.product)} · ${esc(o.order_number)}</span><span class="mg-ocard__line">${fmtWhen(o.paid_at, now)}</span></span>
              <span>${pill(statusOf(o, now))}</span>
              ${o.guide && o.guide.cover_zinger ? `<span class="mg-ocard__line" style="font-style:italic">“${esc(o.guide.cover_zinger)}”</span>` : ''}
            </a></li>`).join('')}</ul></section>
          <section class="mg-card mg-card--raised" style="display:grid;gap:14px" aria-labelledby="h-ca"><h2 class="mg-h2" id="h-ca">What ${esc(n)} told us</h2>
            ${answers.length ? answers.map(({ o, a }) => `<div class="mg-quote"><span class="mg-quote__q">${esc(a.question || 'Reflection ' + a.q)}${c.orders.length > 1 ? ' · ' + esc(o.order_number) : ''}</span><p class="mg-quote__a">“${esc(a.text)}”</p></div>`).join('')
              : `<p class="mg-small">${esc(n)} hasn’t answered the reflection questions yet.</p>`}
            ${c.hearts ? `<p class="mg-small">${esc(n)} hearted ${plural(c.hearts, 'slide', 'slides')}. Open an order to see which.</p>` : ''}
          </section>
        </div>
        <aside class="mg-col-side" style="gap:22px">
          <section class="mg-card" style="display:grid;gap:12px" aria-labelledby="h-cb"><h2 class="mg-h3" id="h-cb">Birth details</h2>
            <dl class="mg-dl">
              <dt>Date</dt><dd>${fmtDob(latest.birth && latest.birth.date)}</dd>
              <dt>Time</dt><dd>${latest.birth && latest.birth.time ? esc(fmtTime('2000-01-01T' + latest.birth.time)) : 'Unknown'}</dd>
              <dt>Place</dt><dd>${esc([latest.birth && latest.birth.city, latest.birth && latest.birth.country].filter(Boolean).join(', ') || '—')}</dd>
              ${latest.recent_roles ? `<dt>Recent roles</dt><dd>${esc(latest.recent_roles)}</dd>` : ''}
            </dl></section>
        </aside>
      </div>
    </div>`;
  }

  // ── Guides library ────────────────────────────────────────────────────
  function viewGuides(now) {
    const all = state.orders.filter((o) => o.guide).sort((a, b) => toDate(b.guide.delivered_at) - toDate(a.guide.delivered_at));
    const q = state.guidesQ.trim().toLowerCase();
    const f = state.filters.product;
    const rows = all.filter((o) => (!q || `${o.name} ${o.email} ${o.guide.cover_zinger || ''}`.toLowerCase().includes(q)) && (f === 'all' || o.product === f));
    return `<div class="mg-wrap">
      <div class="mg-head"><h1 class="mg-h1" tabindex="-1">Guides</h1><p class="mg-small">${plural(all.length, 'guide', 'guides')} delivered · newest first</p></div>
      <div class="mg-filters">
        <label class="mg-search"><span class="sr-only">Search guides</span>${ico('search')}
          <input class="mg-input" id="guides-q" type="search" data-filter="guides" placeholder="Search by name or cover line" value="${esc(state.guidesQ)}" autocomplete="off"></label>
        <select class="mg-select" id="guides-product" data-filter="product" aria-label="Product">
          <option value="all"${f === 'all' ? ' selected' : ''}>All products</option>
          <option value="lift-light"${f === 'lift-light' ? ' selected' : ''}>Lift Light</option>
          <option value="launch-light"${f === 'launch-light' ? ' selected' : ''}>Launch Light</option>
        </select>
      </div>
      ${rows.length ? `<ul class="mg-gallery">${rows.map((o) => {
        const h = ((o.reactions && o.reactions.hearts) || []).length;
        const a = ((o.reactions && o.reactions.answers) || []).length;
        return `<li class="mg-gcard">
          <a class="mg-gcard__cover" href="${orderHref(o)}">
            <span class="mg-phone__product">${product(o.product)}</span>
            <span class="mg-gcard__name">For ${esc(first(o.name))}</span>
            ${o.guide.cover_zinger ? `<span class="mg-gcard__zinger">“${esc(o.guide.cover_zinger)}”</span>` : ''}
          </a>
          <div class="mg-gcard__meta"><span>${esc(o.name)} · ${fmtDay(o.guide.delivered_at)}</span><span>${h ? '♥ ' + h : ''}${h && a ? ' · ' : ''}${a ? plural(a, 'answer', 'answers') : ''}</span></div>
          <div class="mg-gcard__links"><a href="${orderHref(o)}">Read here</a>${o.guide.url ? `<a href="${esc(o.guide.url)}" target="_blank" rel="noopener">Open guide ↗<span class="sr-only"> (opens in a new tab)</span></a>` : ''}</div>
        </li>`;
      }).join('')}</ul>` : `<p class="mg-small">${all.length ? 'No guides match.' : 'No guides delivered yet.'}</p>`}
    </div>`;
  }

  // ── Feedback ──────────────────────────────────────────────────────────
  // Testimonials from the Day 5 check-in (2026-12-17). New ones first; Brooke
  // marks each reviewed before anything is published.
  function testimonialsCard(now) {
    const list = state.orders.filter((o) => o.testimonial)
      .sort((a, b) => (a.testimonial.reviewed_at ? 1 : 0) - (b.testimonial.reviewed_at ? 1 : 0) || toDate(b.testimonial.at) - toDate(a.testimonial.at));
    const fresh = list.filter((o) => !o.testimonial.reviewed_at).length;
    return `<section class="mg-card mg-card--raised" style="display:grid;gap:16px" aria-labelledby="h-tm"><h2 class="mg-h2" id="h-tm">Testimonials${fresh ? ` · ${fresh} new` : ''}</h2>
      ${list.length ? list.map((o) => { const t = o.testimonial; return `<div style="display:grid;gap:8px">
          <div class="mg-quote">
            <span class="mg-quote__q"><a href="${orderHref(o)}" style="color:var(--ink);font-weight:700">${esc(o.name)}</a> · ${fmtWhen(t.at, now)} · ${esc(SHARE[t.share_permission] || t.share_permission)}</span>
            <p class="mg-quote__a">“${esc(t.got_right)}”</p>
            ${t.anything_else ? `<p class="mg-small">${esc(t.anything_else)}</p>` : ''}
          </div>
          <div>${t.reviewed_at ? `<span class="mg-small">Reviewed ${fmtWhen(t.reviewed_at, now)}</span>` : seqBtn(o, 'testimonial_reviewed', 'Mark reviewed', false)}</div>
        </div>`; }).join('')
        : '<p class="mg-small">No testimonials yet. They come from people who pick “I love it” on the Day 5 check-in email.</p>'}
    </section>`;
  }

  // Day 5 check-in answers in one place (2026-12-18, Brooke couldn't find them).
  const CHECKIN_LABEL = { love: 'I love it', taking_in: 'Still taking it in', just_ok: 'It’s just ok', not_me: 'Some of it doesn’t feel like me' };
  function checkinsCard(now) {
    const list = state.orders.filter((o) => o.checkin && o.checkin.at).sort((a, b) => toDate(b.checkin.at) - toDate(a.checkin.at));
    const count = (k) => list.filter((o) => o.checkin.answer === k).length;
    return `<section class="mg-card mg-card--raised" style="display:grid;gap:16px" aria-labelledby="h-ci"><h2 class="mg-h2" id="h-ci">Day 5 check-ins</h2>
      ${list.length ? `<div class="mg-opts">${Object.entries(CHECKIN_LABEL).map(([k, l]) => `<span class="${count(k) ? 'is-picked' : ''}">${l} · ${count(k)}</span>`).join('')}</div>
        <ul class="mg-emails">${list.map((o) => { const c = o.checkin; const open = c.answer === 'not_me' && !c.resolved; return `<li>
          <span><a class="mg-emails__name" href="${orderHref(o)}" style="color:var(--ink)">${esc(o.name)}</a><span class="mg-sub">${fmtWhen(c.at, now)}</span></span>
          <span class="mg-small">${open ? '<strong>' : ''}${CHECKIN_LABEL[c.answer] || esc(c.answer)}${open ? ' · needs a reply</strong>' : ''}${c.note ? `<br>“${esc(c.note.length > 90 ? c.note.slice(0, 88) + '…' : c.note)}”` : ''}</span>
        </li>`; }).join('')}</ul>`
        : '<p class="mg-small">No answers yet. These come from the four buttons in the Day 5 check-in email.</p>'}
    </section>`;
  }

  // Slide notes (2026-12-22, Brooke's mockup): one reaction + a note per slide.
  const NOTE_REACTION = { thats_me: 'That’s me', still_reflecting: 'Still reflecting on it', doesnt_fit: 'Doesn’t quite fit' };
  const NOTE_INTENT = { explore: 'Wants to explore this more', take_action: 'Wants to take action' };
  function slideNotesList(list, titles) {
    return `<ul class="mg-notes">${list.map(({ x, o }) => `<li>
        <div class="mg-notes__top">${o ? `<a href="${orderHref(o)}" style="color:var(--ink);font-weight:700">${esc(o.name)}</a> · ` : ''}<strong>Slide ${x.slide}</strong>${titles(o)[x.slide] ? ' · ' + esc(titles(o)[x.slide]) : ''}${x.reaction ? ` <span class="mg-notes__tag${x.reaction === 'doesnt_fit' ? ' mg-notes__tag--attn' : ''}">${esc(NOTE_REACTION[x.reaction] || x.reaction)}</span>` : ''}${Object.keys(NOTE_INTENT).filter((k) => x[k]).map((k) => ` <span class="mg-notes__tag mg-notes__tag--soft">${NOTE_INTENT[k]}</span>`).join('')}</div>
        ${x.note ? `<p class="mg-quote__a">“${esc(x.note)}”</p>` : ''}</li>`).join('')}</ul>`;
  }
  function slideNotesCard(now) {
    const all = [];
    state.orders.forEach((o) => ((o.reactions && o.reactions.notes) || []).forEach((x) => all.push({ o, x })));
    const counts = { thats_me: 0, still_reflecting: 0, doesnt_fit: 0 };
    const wants = { explore: 0, take_action: 0 };
    all.forEach(({ x }) => { if (counts[x.reaction] != null) counts[x.reaction] += 1; Object.keys(wants).forEach((k) => { if (x[k]) wants[k] += 1; }); });
    all.sort((a, b) => toDate(b.x.at) - toDate(a.x.at));
    const titlesOf = (o) => { const t = {}; ((o && o.guide && o.guide.slides) || []).forEach((s) => { t[s.n] = s.title; }); return t; };
    return `<section class="mg-card mg-card--raised" style="display:grid;gap:16px" aria-labelledby="h-fn"><h2 class="mg-h2" id="h-fn">Slide notes</h2>
      ${all.length ? `<p class="mg-small"><strong>My take:</strong> ${Object.keys(counts).map((k) => `${NOTE_REACTION[k]} · ${counts[k]}`).join('&nbsp;&nbsp;·&nbsp;&nbsp;')}<br><strong>I’d like to:</strong> Explore this more · ${wants.explore}&nbsp;&nbsp;·&nbsp;&nbsp;Try taking some action · ${wants.take_action}</p>
        ${slideNotesList(all.slice(0, 30), titlesOf)}${all.length > 30 ? `<p class="mg-small">Showing the newest 30 of ${all.length}. Open an order to see all of its notes.</p>` : ''}`
        : '<p class="mg-small">No slide notes yet. When people tap “My notes” on a slide, their take, what they’d like to do and their note show up here.</p>'}
    </section>`;
  }

  function viewFeedback(now) {
    const answers = [];
    const slideCount = {};
    const byPos = {};
    let heartTotal = 0;
    const noteTotal = state.orders.reduce((t, o) => t + ((o.reactions && o.reactions.notes) || []).length, 0);
    state.orders.forEach((o) => {
      const r = o.reactions || {};
      (r.answers || []).forEach((a) => answers.push({ o, a }));
      const titles = {};
      ((o.guide && o.guide.slides) || []).forEach((s) => { titles[s.n] = s.title; });
      (r.hearts || []).forEach((h) => {
        heartTotal += 1;
        byPos[h.slide] = (byPos[h.slide] || 0) + 1;
        const t = titles[h.slide];
        if (t) { const k = t.trim(); slideCount[k] = slideCount[k] || { title: k, count: 0, who: [] }; slideCount[k].count += 1; slideCount[k].who.push(o); }
      });
    });
    answers.sort((x, y) => toDate(y.a.at) - toDate(x.a.at));
    const topTitles = Object.values(slideCount).sort((a, b) => b.count - a.count).slice(0, 10);
    const positions = Object.entries(byPos).map(([n, c]) => ({ n: Number(n), c })).sort((a, b) => b.c - a.c).slice(0, 8);
    const maxPos = positions.length ? positions[0].c : 1;
    const readers = new Set(state.orders.filter((o) => o.reactions && ((o.reactions.hearts || []).length || (o.reactions.answers || []).length || (o.reactions.notes || []).length)).map((o) => o.order_number)).size;
    const delivered = state.orders.filter((o) => o.guide).length;
    return `<div class="mg-wrap">
      <div class="mg-head"><h1 class="mg-h1" tabindex="-1">Feedback</h1>
        <p class="mg-lede">${readers ? `${readers} of ${plural(delivered, 'guide', 'guides')} have reactions so far: ${plural(heartTotal, 'heart', 'hearts')}, ${plural(answers.length, 'reflection answer', 'reflection answers')} and ${plural(noteTotal, 'slide note', 'slide notes')}.` : 'No reactions yet. Hearts, slide notes and reflection answers show up here as people read their guides.'}</p></div>
      <div class="mg-cols">
        <div class="mg-col-main" style="gap:22px">
          ${checkinsCard(now)}
          ${testimonialsCard(now)}
          ${slideNotesCard(now)}
          <section class="mg-card mg-card--raised" style="display:grid;gap:16px" aria-labelledby="h-fa"><h2 class="mg-h2" id="h-fa">Reflection answers</h2>
            ${answers.length ? answers.map(({ o, a }) => `<div class="mg-quote">
                <span class="mg-quote__q"><a href="${orderHref(o)}" style="color:var(--ink);font-weight:700">${esc(o.name)}</a> · ${esc(a.question || 'Reflection ' + a.q)}${a.at ? ' · ' + fmtWhen(a.at, now) : ''}</span>
                <p class="mg-quote__a">“${esc(a.text)}”</p></div>`).join('')
              : '<p class="mg-small">No answers yet.</p>'}
          </section>
        </div>
        <aside class="mg-col-side" style="gap:22px">
          <section class="mg-card" style="display:grid;gap:12px" aria-labelledby="h-ft"><h2 class="mg-h3" id="h-ft">Most-hearted slides</h2>
            ${topTitles.length ? `<ol class="mg-rank">${topTitles.map((t) => `<li><span>${esc(t.title)}</span><span class="mg-rank__n">♥ ${t.count}</span></li>`).join('')}</ol>`
              : '<p class="mg-small">No hearts yet.</p>'}
          </section>
          ${positions.length ? `<section class="mg-card" style="display:grid;gap:12px" aria-labelledby="h-fp"><h2 class="mg-h3" id="h-fp">Hearts by slide number</h2>
            <ul class="mg-bars">${positions.map((p) => `<li><span>Slide ${p.n}</span><span class="mg-bars__bar"><span style="width:${Math.round((p.c / maxPos) * 100)}%"></span></span><span class="mg-rank__n">${p.c}</span></li>`).join('')}</ul>
            <p class="mg-small">Every guide is different, so this shows where in the guide people tend to heart.</p></section>` : ''}
        </aside>
      </div>
    </div>`;
  }

  function viewWaitlist(now) {
    const q = state.waitlistQ.trim().toLowerCase();
    const all = state.waitlist.slice().sort((a, b) => toDate(b.signed_up_at) - toDate(a.signed_up_at));
    const rows = q ? all.filter((w) => `${w.first_name} ${w.email}`.toLowerCase().includes(q)) : all;
    const week = all.filter((w) => toDate(w.signed_up_at) >= periodStart('week', now)).length;
    return `<div class="mg-wrap mg-wrap--narrow">
      <div class="mg-row">
        <div class="mg-head"><h1 class="mg-h1" tabindex="-1">Waitlist</h1>
          <p class="mg-lede">${all.length ? `<strong style="color:var(--ink)">${plural(all.length, 'person', 'people')}</strong> ${all.length === 1 ? 'is' : 'are'} waiting to hear from you. ${week} joined this week.` : 'No one on the waitlist yet.'}</p></div>
        ${all.length ? `<button type="button" class="mg-btn mg-btn--secondary" data-action="csv">${ico('download')}Download as CSV</button>` : ''}
      </div>
      ${all.length ? `<label class="mg-search"><span class="sr-only">Search by name or email</span>${ico('search')}
        <input class="mg-input" id="waitlist-q" type="search" data-filter="waitlist" placeholder="Search by name or email" value="${esc(state.waitlistQ)}" autocomplete="off"></label>` : ''}
      <div id="waitlist-results">${waitlistResults(rows)}</div>
    </div>`;
  }
  function waitlistResults(rows) {
    if (!state.waitlist.length) return `<div class="mg-empty">${mark}<p class="mg-empty__title">No signups yet.</p><p class="mg-lede">When someone joins the waitlist on magnella.com, they’ll show up here.</p></div>`;
    if (!rows.length) return '<p class="mg-small">No one matches that search.</p>';
    const shown = rows.slice(0, state.waitlistShown);
    return `<div class="mg-table-wrap"><table class="mg-table mg-table--sm">
      <thead><tr><th scope="col">Name</th><th scope="col">Email</th><th scope="col" class="mg-right">Joined</th></tr></thead>
      <tbody>${shown.map((w) => `<tr><td style="font-weight:700">${esc(w.first_name || '—')}</td><td>${esc(w.email)}</td><td class="mg-right mg-nowrap" style="color:var(--muted)">${fmtDay(w.signed_up_at)}, ${fmtTime(w.signed_up_at)}</td></tr>`).join('')}</tbody>
    </table></div>
    <div class="mg-row" style="align-items:center;margin-top:14px"><span class="mg-small">Showing ${shown.length} of ${rows.length}</span>
      ${rows.length > shown.length ? '<button type="button" class="mg-btn mg-btn--secondary" data-action="more-waitlist">Show more</button>' : ''}</div>`;
  }

  // ── Views: loading / error / auth ─────────────────────────────────────
  function viewLoading(now) {
    return `<div class="mg-wrap" aria-busy="true">
      <div class="mg-head"><div class="mg-eyebrow">${esc(fmtLongDay(now))}</div><h1 class="mg-greet" tabindex="-1">${esc(greeting(now))}</h1></div>
      <div class="mg-stats">${'<div class="mg-skeleton" style="height:120px"></div>'.repeat(5)}</div>
      <div style="display:grid;gap:10px">${'<div class="mg-skeleton" style="height:84px"></div>'.repeat(3)}</div>
      <span class="sr-only">Loading your dashboard</span></div>`;
  }
  function viewError() {
    return `<div class="mg-stage" style="background:var(--bg)"><div class="mg-signcard" role="alert">
      <h1 class="mg-h1" tabindex="-1" style="font-size:clamp(30px,6vw,40px)">We couldn’t load your orders.</h1>
      <p class="mg-lede">Try refreshing. Your customers’ guides are not affected; this is only the dashboard.</p>
      <div class="mg-signcard__actions"><button type="button" class="mg-btn mg-btn--primary" data-action="retry">Refresh</button></div></div></div>`;
  }
  function viewSignin() {
    const si = state.signin;
    return `<div class="mg-stage"><div class="mg-signcard">
      <div style="display:grid;gap:12px"><div class="mg-eyebrow">Magnella team</div><h1 class="mg-h1" tabindex="-1">Welcome back.</h1>
        <p class="mg-lede">Enter your team email and we’ll send you a link to sign in.</p></div>
      ${si.expired ? '<p class="mg-notice">That sign-in link has expired or was already used. Enter your email and we’ll send a fresh one.</p>' : ''}
      <form class="mg-form" data-form="signin" novalidate>
        <div class="mg-field"><label for="si-email">Email address</label>
          <input class="mg-input" id="si-email" name="email" type="email" autocomplete="email" inputmode="email" placeholder="you@magnella.com" value="${esc(si.email)}"${si.error ? ' aria-invalid="true" aria-describedby="si-err"' : ''}>
          ${si.error ? `<p class="mg-error" id="si-err" role="alert">${esc(si.error)}</p>` : ''}</div>
        <button type="submit" class="mg-btn mg-btn--primary mg-btn--lg mg-btn--block">Send my sign-in link</button>
      </form></div></div>`;
  }
  function viewSent() {
    const si = state.signin;
    return `<div class="mg-stage"><div class="mg-signcard" role="status">${mark}
      <h1 class="mg-h1" tabindex="-1">Check your inbox.</h1>
      <p class="mg-lede">If <strong style="color:var(--ink);word-break:break-all">${esc(si.email)}</strong> is on the team list, a sign-in link is on its way. Open it on this device and you’ll land right back here.</p>
      <p class="mg-small">The link is good for one hour.</p>
      <form class="mg-form" data-form="code" novalidate style="width:100%;text-align:left">
        <div class="mg-field"><label for="si-code">Or type the code from the email</label>
          <input class="mg-input" id="si-code" name="code" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="8" placeholder="Code from the email" value="${esc(si.code || '')}"${si.codeError ? ' aria-invalid="true" aria-describedby="si-code-err"' : ''}>
          ${si.codeError ? `<p class="mg-error" id="si-code-err" role="alert">${esc(si.codeError)}</p>` : ''}</div>
        <button type="submit" class="mg-btn mg-btn--primary mg-btn--block"${si.verifying ? ' disabled' : ''}>${si.verifying ? 'Checking…' : 'Sign in with code'}</button>
      </form>
      <div class="mg-signcard__actions">
        <button type="button" class="mg-btn mg-btn--secondary" data-action="resend"${si.cooldown ? ' disabled' : ''}>${si.cooldown ? `Send it again in ${si.cooldown}s` : 'Send it again'}</button>
        <button type="button" class="mg-textbtn" data-action="change-email">Use a different email</button>
      </div>
      <p class="mg-small" aria-live="polite">${esc(si.feedback)}</p></div></div>`;
  }
  // Arrived from the email link (2026-12-03): one tap uses the token, so
  // email security scanners that open links can't burn it first.
  function viewConfirm() {
    const si = state.signin;
    return `<div class="mg-stage"><div class="mg-signcard">${mark}
      <div style="display:grid;gap:12px"><div class="mg-eyebrow">Magnella team</div>
        <h1 class="mg-h1" tabindex="-1">One tap and you’re in.</h1>
        <p class="mg-lede">Press the button to open the dashboard.</p></div>
      <button type="button" class="mg-btn mg-btn--primary mg-btn--lg mg-btn--block" data-action="confirm-signin"${si.verifying ? ' disabled' : ''}>${si.verifying ? 'Signing you in…' : 'Sign me in'}</button>
      <p class="mg-small">We ask for this one tap so email security filters can’t use up your link before you do.</p></div></div>`;
  }
  async function confirmSignin() {
    if (state.demo) return bootDemo('attention');
    const tok = state.pendingToken;
    if (!tok) { state.screen = 'signin'; render({ moveFocus: true }); return; }
    state.signin.verifying = true; render();
    const { data, error } = await sb.auth.verifyOtp(tok);
    state.signin.verifying = false;
    state.pendingToken = null;
    if (error || !data || !data.session) { state.signin.expired = true; state.screen = 'signin'; render({ moveFocus: true }); return; }
    state.screen = 'loading'; render(); load();
  }
  function viewNotAllowed() {
    return `<div class="mg-stage"><div class="mg-signcard">
      <h1 class="mg-h1" tabindex="-1" style="font-size:clamp(30px,6vw,40px)">This page is for the Magnella team.</h1>
      <p class="mg-lede">You’re signed in as <strong style="color:var(--ink);word-break:break-all">${esc((state.me && state.me.email) || 'an email that isn’t on the list')}</strong>. If you think you should have access, write to ${esc(CONFIG.SUPPORT_EMAIL)}.</p>
      <a href="https://guides.magnella.com/account/" style="font-weight:600">Looking for your guides? Go to your account</a>
      <div class="mg-signcard__actions"><button type="button" class="mg-btn mg-btn--secondary" data-action="sign-out">Sign out</button></div></div></div>`;
  }

  // ── Render ────────────────────────────────────────────────────────────
  function route() {
    const h = location.hash.replace(/^#\/?/, '');
    if (h.startsWith('orders/')) return { name: 'order', id: decodeURIComponent(h.slice(7)) };
    if (h === 'orders') return { name: 'orders' };
    if (h === 'waitlist') return { name: 'waitlist' };
    if (h.startsWith('customers/')) return { name: 'customer', id: decodeURIComponent(h.slice(10)).toLowerCase() };
    if (h === 'customers') return { name: 'customers' };
    if (h === 'guides') return { name: 'guides' };
    if (h === 'feedback') return { name: 'feedback' };
    return { name: 'overview' };
  }

  function render(opts) {
    opts = opts || {};
    const now = new Date();
    const r = route();
    document.querySelectorAll('[data-signed-in]').forEach((el) => { el.hidden = !(state.screen === 'app'); });
    document.querySelectorAll('[data-me-email]').forEach((el) => { el.textContent = (state.me && state.me.email) || ''; });

    // Keep focus and caret across re-renders (auto-refresh, filter typing).
    const active = document.activeElement;
    const keep = active && active.id && $main.contains(active) ? { id: active.id, start: active.selectionStart, end: active.selectionEnd } : null;
    const scroll = window.scrollY;

    let html;
    $main.className = 'mg-main';
    if (state.screen === 'loading') html = viewLoading(now);
    else if (state.screen === 'signin') html = viewSignin();
    else if (state.screen === 'sent') html = viewSent();
    else if (state.screen === 'confirm') html = viewConfirm();
    else if (state.screen === 'notAllowed') html = viewNotAllowed();
    else if (state.screen === 'error') html = viewError();
    else {
      if (r.name === 'overview') { $main.className = 'mg-main mg-main--wash'; html = viewOverview(now); }
      else if (r.name === 'orders') html = viewOrders(now);
      else if (r.name === 'waitlist') html = viewWaitlist(now);
      else if (r.name === 'customers') html = viewCustomers(now);
      else if (r.name === 'customer') { $main.className = 'mg-main mg-main--wash'; html = viewCustomer(r.id, now); }
      else if (r.name === 'guides') html = viewGuides(now);
      else if (r.name === 'feedback') html = viewFeedback(now);
      else { $main.className = 'mg-main mg-main--wash'; html = viewOrder(state.orders.find((o) => o.order_number === r.id), now); }
    }
    $main.innerHTML = html;
    mountPreviews();

    // Nav state
    const attnCount = state.screen === 'app' ? attentionItems(now).length : 0;
    document.querySelectorAll('[data-attn-badge]').forEach((b) => { b.hidden = !attnCount; b.innerHTML = `${attnCount}<span class="sr-only"> need attention</span>`; });
    const navRoute = r.name === 'order' ? 'orders' : r.name === 'customer' ? 'customers' : r.name;
    document.querySelectorAll('[data-route]').forEach((a) => { if (a.dataset.route === navRoute) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
    document.title = state.screen !== 'app' ? 'Magnella Team'
      : `${attnCount ? '(' + attnCount + ') ' : ''}${{ overview: 'Overview', orders: 'Orders', waitlist: 'Waitlist', order: 'Order', customers: 'Customers', customer: 'Customer', guides: 'Guides', feedback: 'Feedback' }[r.name]} · Magnella Team`;

    const routeKey = state.screen + ':' + location.hash;
    if (keep && !opts.moveFocus) {
      const el = document.getElementById(keep.id);
      if (el) { el.focus(); try { el.setSelectionRange(keep.start, keep.end); } catch (e) { /* selects */ } }
      window.scrollTo(0, scroll);
    } else if (opts.moveFocus || routeKey !== lastRoute) {
      const h1 = $main.querySelector('h1');
      if (h1 && lastRoute !== null) h1.focus({ preventScroll: true });
      if (routeKey !== lastRoute) window.scrollTo(0, 0);
    } else {
      window.scrollTo(0, scroll);
    }
    lastRoute = routeKey;
  }

  function renderResults(id) {
    const now = new Date();
    if (id === 'orders') document.getElementById('orders-results').innerHTML = ordersResults(now);
    if (id === 'waitlist') {
      const q = state.waitlistQ.trim().toLowerCase();
      const rows = state.waitlist.slice().sort((a, b) => toDate(b.signed_up_at) - toDate(a.signed_up_at))
        .filter((w) => !q || `${w.first_name} ${w.email}`.toLowerCase().includes(q));
      document.getElementById('waitlist-results').innerHTML = waitlistResults(rows);
    }
  }

  // ── Events ────────────────────────────────────────────────────────────
  document.addEventListener('click', (e) => {
    // Whole table row opens the order/customer (the name stays a real link for keyboard users).
    const row = e.target.closest('tr[data-href]');
    if (row && !e.target.closest('a, button') && !String(window.getSelection && window.getSelection()).trim()) { location.hash = row.dataset.href.slice(1); return; }
    const t = e.target.closest('[data-action]');
    if (!t) return;
    const a = t.dataset.action;
    if (a === 'period') { state.period = t.dataset.value; render(); }
    if (a === 'testing') {
      state.includeTesting = !state.includeTesting;
      try { localStorage.setItem('mg.includeTesting', state.includeTesting ? '1' : '0'); } catch (e) { /* private mode: just this visit */ }
      render();
    }
    if (a === 'status') { state.filters.status = t.dataset.value; render(); }
    if (a === 'csv') downloadCsv();
    if (a === 'more-waitlist') { state.waitlistShown += CONFIG.WAITLIST_PAGE; renderResults('waitlist'); }
    if (a === 'retry') { state.screen = 'loading'; render(); load(); }
    if (a === 'sign-out') signOut();
    if (a === 'resend') sendLink(true);
    if (a === 'confirm-signin') confirmSignin();
    if (a === 'viewmode') { state.viewMode = t.dataset.value === 'text' ? 'text' : 'preview'; render(); }
    if (a === 'expand') { const o = state.orders.find((x) => x.order_number === t.dataset.order); if (o && o.guide && o.guide.url) openExpanded(o); }
    if (a === 'seq' && t.dataset.intake) seqAction(t.dataset.value, t.dataset.intake);
    if (a === 'slide') {
      const label = t.getAttribute('aria-label');
      state.slideAt[t.dataset.order] = Number(t.dataset.value) || 0;
      render();
      // Keep keyboard focus on the pager (render replaces the buttons).
      const btns = Array.from(document.querySelectorAll('[data-action="slide"]'));
      const same = btns.find((b) => b.getAttribute('aria-label') === label && !b.disabled) || btns.find((b) => !b.disabled);
      if (same) same.focus({ preventScroll: true });
    }
    if (a === 'change-email') { state.screen = 'signin'; state.signin.error = ''; state.signin.feedback = ''; render({ moveFocus: true }); }
  });
  document.addEventListener('input', (e) => {
    const f = e.target.dataset && e.target.dataset.filter;
    if (f === 'q') { state.filters.q = e.target.value; renderResults('orders'); }
    if (f === 'waitlist') { state.waitlistQ = e.target.value; state.waitlistShown = CONFIG.WAITLIST_PAGE; renderResults('waitlist'); }
    if (f === 'customers') { state.customersQ = e.target.value; render(); }
    if (f === 'guides') { state.guidesQ = e.target.value; render(); }
    if (e.target.id === 'si-code') { state.signin.code = e.target.value; if (state.signin.codeError) { state.signin.codeError = ''; render(); } }
    if (e.target.id === 'si-email' && state.signin.error) { state.signin.error = ''; state.signin.email = e.target.value; render(); }
  });
  document.addEventListener('change', (e) => {
    const f = e.target.dataset && e.target.dataset.filter;
    if (f === 'product' || f === 'range') { state.filters[f] = e.target.value; render(); }
  });
  document.addEventListener('submit', async (e) => {
    if (e.target.dataset.form === 'code') {
      // Sign in with the code from the email (2026-12-03).
      e.preventDefault();
      const si = state.signin;
      const token = String(e.target.code.value || '').replace(/\D/g, '');
      si.code = token;
      if (token.length < 6) { si.codeError = 'That code didn’t work. Check the numbers, or ask for a new email.'; render(); return; }
      if (state.demo) { si.codeError = ''; return bootDemo('attention'); }
      si.codeError = ''; si.verifying = true; render();
      const res = await sb.auth.verifyOtp({ email: si.email, token, type: 'email' });
      si.verifying = false;
      if (res.error || !res.data || !res.data.session) { si.codeError = 'That code didn’t work. Check the numbers, or ask for a new email.'; render(); return; }
      si.code = '';
      state.screen = 'loading'; render(); load();
      return;
    }
    if (e.target.dataset.form !== 'signin') return;
    e.preventDefault();
    state.signin.email = e.target.email.value.trim();
    sendLink(false);
  });
  window.addEventListener('hashchange', () => render());
  document.addEventListener('visibilitychange', () => { if (!document.hidden && state.screen === 'app') load({ silent: true }); });

  // ── CSV (waitlist) ────────────────────────────────────────────────────
  function csvCell(v) {
    let s = String(v == null ? '' : v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;                 // stop spreadsheet formulas
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }
  function downloadCsv() {
    const rows = [['first_name', 'email', 'signed_up_at']].concat(
      state.waitlist.slice().sort((a, b) => toDate(b.signed_up_at) - toDate(a.signed_up_at)).map((w) => [w.first_name, w.email, w.signed_up_at]));
    const blob = new Blob(['﻿' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `magnella-waitlist-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    announce(`Downloaded ${plural(state.waitlist.length, 'signup', 'signups')}.`);
  }

  // ── Auth + data (Supabase) ────────────────────────────────────────────
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  let cooldownTimer = null;

  async function sendLink(isResend) {
    const si = state.signin;
    if (!isResend) {
      if (!si.email) { si.error = 'We’ll need your email to send the link.'; render(); focusEmail(); return; }
      if (!EMAIL_RE.test(si.email)) { si.error = 'That email doesn’t look quite right. Could you check it once more?'; render(); focusEmail(); return; }
    }
    si.error = '';
    if (state.demo) { afterSend(isResend); return; }
    // shouldCreateUser:false + same "sent" screen for every email, so the page never reveals who is on the team list.
    const { error } = await sb.auth.signInWithOtp({ email: si.email, options: { emailRedirectTo: location.origin + location.pathname, shouldCreateUser: false } });
    if (error) {
      // An email that isn't a Supabase user comes back as "Signups not allowed"; treat it as sent.
      const unknownUser = /signups? not allowed|user not found/i.test(error.message || '');
      if (!unknownUser) {
        const msg = error.status === 429
          ? 'We’ve just sent you a link. Give it a minute, then you can ask for another.'
          : 'Something got in the way on our end. Please try again in a moment.';
        if (isResend) { si.feedback = msg; render(); return; }
        si.error = msg; render(); focusEmail(); return;
      }
    }
    afterSend(isResend);
  }
  function afterSend(isResend) {
    const si = state.signin;
    state.screen = 'sent';
    si.feedback = isResend ? 'Sent again. Give it a minute or two to arrive.' : '';
    si.cooldown = 30;
    clearInterval(cooldownTimer);
    cooldownTimer = setInterval(() => { si.cooldown -= 1; if (si.cooldown <= 0) { si.cooldown = 0; clearInterval(cooldownTimer); } if (state.screen === 'sent') render(); }, 1000);
    render({ moveFocus: !isResend });
  }
  const focusEmail = () => { const el = document.getElementById('si-email'); if (el) el.focus(); };

  async function signOut() {
    stopRefresh();
    if (sb) await sb.auth.signOut();
    state.me = null; state.orders = []; state.waitlist = [];
    state.signin = { email: '', error: '', expired: false, cooldown: 0, feedback: '' };
    state.screen = 'signin';
    render({ moveFocus: true });
  }

  async function fetchDashboard() {
    if (state.demo) return demoFetch(state.demo);
    const { data: { session } } = await sb.auth.getSession();
    if (!session) return { status: 401 };
    const res = await fetch(`${CONFIG.SUPABASE_URL}/functions/v1/${CONFIG.FUNCTION}`, {
      headers: { Authorization: `Bearer ${session.access_token}`, apikey: CONFIG.SUPABASE_ANON_KEY },
    });
    if (res.status === 401 || res.status === 403) return { status: res.status, email: session.user && session.user.email };
    if (!res.ok) throw new Error('dashboard ' + res.status);
    return { status: 200, data: await res.json() };
  }

  async function load(opts) {
    opts = opts || {};
    try {
      const r = await fetchDashboard();
      if (r.status === 401) { stopRefresh(); state.screen = 'signin'; render({ moveFocus: true }); return; }
      if (r.status === 403) { stopRefresh(); state.me = { email: r.email }; state.screen = 'notAllowed'; render({ moveFocus: true }); return; }
      // On an order page, a background refresh that changed nothing about that
      // order skips the redraw, so the live guide preview doesn't reload every 30s.
      const rt = route();
      const sig = (list) => JSON.stringify((list || []).find((x) => x.order_number === rt.id) || null);
      const unchanged = opts.silent && state.screen === 'app' && rt.name === 'order' && sig(state.orders) === sig(r.data.orders);
      state.me = r.data.me; state.orders = r.data.orders || []; state.waitlist = r.data.waitlist || []; state.testing = r.data.testing || null; state.anthropic = r.data.anthropic || null;
      if (unchanged) { state.loadedAt = new Date(); state.refreshFailedAt = null; return; }
      state.loadedAt = new Date(); state.refreshFailedAt = null;
      state.screen = 'app';
      render();
      startRefresh();
    } catch (err) {
      if (opts.silent && state.screen === 'app') { state.refreshFailedAt = new Date(); render(); return; }
      state.screen = 'error'; render({ moveFocus: true });
    }
  }
  function startRefresh() {
    if (refreshTimer) return;
    refreshTimer = setInterval(() => { if (!document.hidden && state.screen === 'app') load({ silent: true }); }, CONFIG.REFRESH_MS);
  }
  function stopRefresh() { clearInterval(refreshTimer); refreshTimer = null; }

  async function boot() {
    const params = new URLSearchParams(location.search);
    if (params.has('demo')) { state.demo = params.get('demo') || 'attention'; return bootDemo(state.demo); }
    if (!window.supabase || CONFIG.SUPABASE_URL.includes('YOUR-PROJECT')) { state.screen = 'error'; render(); return; }
    sb = window.supabase.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY);
    if (/error_code=otp_expired/.test(location.hash)) { state.signin.expired = true; history.replaceState(null, '', location.pathname + location.search); }
    // Scanner-proof sign-in (2026-12-03): the email link lands here with
    // ?token_hash=...; it's only used when the person taps "Sign me in".
    const th = params.get('token_hash');
    if (th) {
      const type = ['email', 'magiclink', 'signup', 'invite'].includes(params.get('type')) ? params.get('type') : 'email';
      params.delete('token_hash'); params.delete('type');
      const q = params.toString();
      history.replaceState(null, '', location.pathname + (q ? '?' + q : '') + location.hash);
      state.pendingToken = { token_hash: th, type };
      state.screen = 'confirm'; render({ moveFocus: true });
      return;
    }
    const { data: { session } } = await sb.auth.getSession();
    sb.auth.onAuthStateChange((evt, s) => { if (evt === 'SIGNED_IN' && s && (state.screen === 'signin' || state.screen === 'sent')) { state.screen = 'loading'; render(); load(); } });
    if (!session) { state.screen = 'signin'; render(); return; }
    state.screen = 'loading'; render(); load();
  }

  // ── Demo mode (?demo, ?demo=calm, busy, empty, loading, error, signed-out, not-allowed) ──
  function bootDemo(kind) {
    if (kind === 'signed-out') { state.screen = 'signin'; return render(); }
    if (kind === 'expired') { state.screen = 'signin'; state.signin.expired = true; return render(); }
    if (kind === 'confirm') { state.screen = 'confirm'; return render(); }
    if (kind === 'sent') { state.signin.email = 'brooke@magnella.com'; state.screen = 'sent'; return render(); }
    if (kind === 'not-allowed') { state.me = { email: 'alex.r@gmail.com' }; state.screen = 'notAllowed'; return render(); }
    state.me = { email: 'brooke@magnella.com', first_name: 'Brooke', technical: true };
    state.screen = 'loading'; render();
    if (kind === 'loading') return;
    setTimeout(() => load(), 700);
  }
  function demoFetch(kind) {
    if (kind === 'error') return Promise.reject(new Error('demo'));
    if (!demoFetch.cache) demoFetch.cache = makeDemo(kind, new Date());
    return Promise.resolve({ status: 200, data: demoFetch.cache });
  }

  function makeDemo(kind, now) {
    const sinceMidnight = (now - startOfDay(now)) / 60000;
    let seq = 10380;
    let seed = 7;
    const rand = () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };
    const at = (minsAgo) => new Date(now - minsAgo * 60000).toISOString();
    // Fit "today" orders inside today even early in the morning.
    const todayMins = (m, maxM) => (m <= 50 || sinceMidnight > maxM + 10 ? m : 50 + (m - 50) * Math.max(0, sinceMidnight - 60) / (maxM - 50));
    const cities = [['Asheville', 'United States'], ['Toronto', 'Canada'], ['Austin', 'United States'], ['London', 'United Kingdom'], ['Melbourne', 'Australia'], ['Denver', 'United States'], ['Lagos', 'Nigeria'], ['Chicago', 'United States']];
    const roles = ['Program manager; operations lead at a nonprofit', 'Senior product designer', 'High school teacher, moving into instructional design', 'Founder of a small bakery', 'Nurse practitioner', '', 'Marketing director', 'Software engineer, team lead'];
    const slides = ['Your Light at a glance', 'How you work best', 'Where your energy leads', 'Your natural strengths', 'What drains you', 'The rooms you shine in', 'The quiet authority', 'Your blind spot', 'Who you work well with', 'What to ask for', 'Your next 90 days', 'A question to keep', 'A note for hard days', 'Your Light, in one line'];
    const zingers = ['You steady a room without ever raising your voice.', 'You see the shortcut everyone else walks past.', 'Your curiosity is the strategy.', 'People trust you before you’ve said a word.', 'You build the bridge, then cross it first.'];
    const questions = ['What did this guide put into words for you?', 'What’s one thing you’ll ask for this month?', 'Which slide will you come back to?'];

    function order(name, email, prod, minsAgo, kind, o) {
      o = o || {};
      const paid = now - minsAgo * 60000;
      const t = (m) => new Date(paid + m * 60000).toISOString();
      const c = cities[seq % cities.length];
      const rec = {
        order_number: `MG-${seq++}`, name, email, product: prod,
        paid_at: t(0), payment_status: kind === 'pending' ? 'pending' : 'paid',
        amount_cents: null,                        // gap: not stored yet (README › Data gaps)
        stripe_session_id: `cs_test_${Math.random().toString(36).slice(2, 12)}`,
        birth: { date: `19${80 + (seq % 18)}-0${1 + (seq % 9)}-1${seq % 9}`, time: seq % 4 === 0 ? null : `0${5 + (seq % 4)}:${10 + (seq % 49)}`, city: c[0], country: c[1] },
        recent_roles: roles[seq % roles.length],
        job: null, guide: null, emails: [], reactions: { hearts: [], answers: [], notes: [] }, checkin: o.checkin || null,
        intake_id: `demo-${seq}`, testimonial: o.testimonial || null, refresh_request: o.refresh_request || null,
        sequence: prod === 'lift-light' && kind !== 'pending' ? Object.assign({ paused_at: null, bounced_at: null, bounced_reason: null, unsubscribed_at: null }, o.sequence || {}) : null,
      };
      if (kind === 'pending') return rec;
      rec.emails.push({ type: 'order_confirmation', sent_at: t(0.2), status: 'sent' });
      const took = o.took || (kind === 'delivered' || kind === 'emailFailed' ? 11 + Math.floor(rand() * 5) : 0);
      const retries = o.retries != null ? o.retries : (took > 20 ? 1 : 0);
      const j = rec.job = { status: 'queued', retry_count: 0, started_at: null, writing_started_at: null, editing_started_at: null, finished_at: null, last_error: null, model: '[model id]' };
      if (kind === 'starting') return rec;
      j.started_at = j.writing_started_at = t(0.6);
      j.status = 'writing';
      if (kind === 'writing') return rec;
      if (kind === 'retrying' || kind === 'slow') { j.retry_count = 1; j.retry_at = [t(12)]; j.last_error = 'writer: stream ended before final section (auto-retry)'; return rec; }
      if (kind === 'editing') { j.status = 'editing'; j.editing_started_at = at(1); return rec; }
      if (kind === 'failed') { j.status = 'failed'; j.retry_count = 2; j.retry_at = [t(12), t(26)]; j.finished_at = t(41); j.last_error = 'writer: timeout after 2 retries (validation failed: missing slide 9)'; return rec; }
      // delivered / emailFailed
      j.retry_count = retries; if (retries) { j.retry_at = [t(12)]; j.last_error = 'writer: stream ended before final section (auto-retry)'; }
      j.editing_started_at = t(took - 4); j.finished_at = t(took); j.status = 'delivered';
      rec.guide = {
        url: `https://guides.magnella.com/demo-${rec.order_number.toLowerCase()}.html`, delivered_at: t(took), quality_check: 'passed', model: '[model id]',
        cover_zinger: zingers[seq % zingers.length], slides: slides.map((title, i) => ({ n: i + 1, title })),
      };
      rec.emails.push(kind === 'emailFailed'
        ? { type: 'guide_ready', sent_at: t(took + 0.1), status: 'failed', error: '550 5.1.1 recipient mailbox unavailable' }
        : { type: 'guide_ready', sent_at: t(took + 0.1), status: 'sent' });
      if (o.react && took + 20 < minsAgo) {
        rec.reactions.hearts = o.react.map((n, i) => ({ slide: n, at: t(took + 20 + i) }));
        if (o.answers) rec.reactions.answers = o.answers.map((text, i) => ({ q: i + 1, question: questions[i], text, at: t(took + 24 + i) }));
        if (o.notes) rec.reactions.notes = o.notes.map((x, i) => ({ slide: x[0], reaction: x[1], note: x[2] || null, explore: !!x[3], take_action: !!x[4], at: t(took + 22 + i) }));
      }
      return rec;
    }

    // History: last 6 days + older (Launch Light was on sale before Lift Light).
    const names = ['Grace Liu', 'Marcus Webb', 'Tess Romero', 'Ifeoma Nwosu', 'Jordan Kite', 'Elena Vidal', 'Kofi Mensah', 'Rachel Bloom', 'Arjun Kapoor', 'Bea Solano', 'Nora Hale', 'Felix Grant', 'Ines Duarte', 'Owen Pike', 'Lila Moreau', 'Theo Banks', 'Yara Haddad', 'Caleb Stone', 'Mina Park', 'Ezra Cole'];
    const history = [];
    const histCount = kind === 'empty' ? 30 : 104;
    for (let i = 0; i < histCount; i++) {
      const daysAgo = i < 38 ? 1 + (i % 6) : 7 + Math.floor(rand() * 40);
      const nm = names[i % names.length];
      const prod = daysAgo > 7 ? 'launch-light' : (rand() < 0.75 ? 'lift-light' : 'launch-light');
      const m = sinceMidnight + (daysAgo - 1) * 1440 + 60 + rand() * 1300;
      const o = { took: rand() < 0.25 ? 23 + Math.floor(rand() * 5) : null, react: rand() < 0.5 ? [3, 7, 11] : null };
      if (i === 2 && kind === 'attention') {
        o.checkin = { answer: 'not_me', at: at(sinceMidnight + 60), resolved: false };
        o.refresh_request = { choice: 'refresh', what_didnt_land: 'The part about leading teams. I mostly work on my own.', details_changed: false, birth_time_unknown: false, at: at(sinceMidnight + 55), handled_at: null, status: 'waiting', completed_at: null, new_guide_url: null };
      }
      // Email sequence examples (2026-12-17): a love + testimonial, a reviewed one, taking it in, paused, bounced.
      if (i === 3) { o.checkin = { answer: 'love', at: at(sinceMidnight + 300) }; o.testimonial = { got_right: 'It named the way I quietly hold a team together. I read slide 7 three times.', anything_else: 'I sent it to my sister the same day.', share_permission: 'first_name', at: at(sinceMidnight + 296), reviewed_at: null }; }
      if (i === 5) { o.checkin = { answer: 'love', at: at(sinceMidnight + 1500) }; o.testimonial = { got_right: 'How specific it was. It felt written by someone who knows me.', anything_else: null, share_permission: 'anonymous', at: at(sinceMidnight + 1496), reviewed_at: at(sinceMidnight + 900) }; }
      if (i === 6) o.checkin = { answer: 'taking_in', at: at(sinceMidnight + 2000) };
      if (i === 9) o.checkin = { answer: 'love', at: at(sinceMidnight + 2900) };
      if (i === 10) o.checkin = { answer: 'taking_in', at: at(sinceMidnight + 3400), note: 'Slide 9 about rest. I keep coming back to it.', note_at: at(sinceMidnight + 3398) };
      if (i === 12) o.checkin = { answer: 'just_ok', at: at(sinceMidnight + 3600), note: 'More about my work life. It felt general in places.', note_at: at(sinceMidnight + 3597) };
      if (i === 11) o.checkin = { answer: 'not_me', at: at(sinceMidnight + 4100), resolved: true, handled_at: at(sinceMidnight + 3900) };
      if (i === 13) o.checkin = { answer: 'love', at: at(sinceMidnight + 4700) };
      if (i === 7) o.sequence = { paused_at: at(sinceMidnight + 700) };
      if (i === 8) o.sequence = { bounced_at: at(sinceMidnight + 2500), bounced_reason: 'bounce' };
      history.push(order(nm, nm.toLowerCase().replace(/\s+/, '.') + '@gmail.com', prod, m, 'delivered', o));
    }
    // One refunded order (2026-12-04) so the Refunded tag and filter show in the demo.
    // Practice exercise examples (2026-12-04; card shape 2026-12-08).
    if (history[0] && history[0].guide) { const g = toDate(history[0].guide.delivered_at).getTime(); history[0].exercise = { choice: 'yes', status: 'sent', chose_at: new Date(g + 30 * 60000).toISOString(), sent_at: new Date(g + 31 * 60000).toISOString(), title: 'Send the First Draft', detail: { title: 'Send the First Draft', time_label: 'A few minutes', growth_edge: 'Letting your voice be heard sooner', notice: 'You polish your ideas until they shine, so people usually only get the finished version.', practice: 'This week, let someone see the sketch. Put a thought that’s still taking shape in front of people whose opinion you value.', reflect_question: 'How did it feel to share it unfiltered, and what came back to you?' } }; }
    if (history[1] && history[1].guide) history[1].exercise = { choice: 'no', status: 'declined', chose_at: history[1].guide.delivered_at };
    if (history[4]) { const r = history[4]; r.amount_cents = 19900; r.payment_status = 'refunded'; r.refunded_amount_cents = 19900; r.refunded_at = new Date(toDate(r.paid_at).getTime() + 2 * 864e5 > now.getTime() ? now.getTime() - 60000 : toDate(r.paid_at).getTime() + 2 * 864e5).toISOString(); }
    // Delivery status examples (2026-12-17): most delivered, one delayed, one spam.
    history.forEach((h, k) => (h.emails || []).forEach((e) => { if (e.status === 'sent') e.delivery = 'delivered'; }));
    if (history[2]) (history[2].emails || []).slice(-1).forEach((e) => { e.delivery = 'delayed'; });
    if (history[6]) (history[6].emails || []).slice(-1).forEach((e) => { e.delivery = 'complained'; });

    let today = [];
    const D = 'delivered';
    if (kind === 'attention' || kind === 'calm') {
      const calm = kind === 'calm';
      const L = 'lift-light', N = 'launch-light';
      const max = 340;
      today = [
        order('Sam Patel', 'sam.patel@outlook.com', L, 1, 'starting'),
        order('Anna Reyes', 'anna.reyes@gmail.com', L, 7, 'writing'),
        order('Maya Chen', 'mayachen@icloud.com', L, todayMins(36, max), D, { took: 13, react: [2, 6, 9], notes: [[6, 'thats_me', 'This is exactly how I work. Saving this for my review.', false, true], [9, 'still_reflecting', null, true, false], [11, 'doesnt_fit', 'Not sure about the part on teams. I work alone.']] }),
        order('Diego Luna', 'diego@lunastudio.co', N, 19, 'retrying'),
        order('Sarah Mitchell', 'sarah.mitchell@gmail.com', L, calm ? 14 : 48, calm ? 'editing' : 'slow'),
        order('James Okafor', 'j.okafor@yahoo.com', N, todayMins(95, max), calm ? D : 'failed'),
        order('Priya Nair', 'priya.nair@gmail.com', L, todayMins(126, max), calm ? D : 'emailFailed', { took: 13 }),
        order('Leo Martins', 'leo.martins@gmail.com', L, todayMins(195, max), D, { took: 11, react: [1, 4, 12], answers: ['That I can lead without being the loudest person in the room.', 'A clear title for the work I already do.', 'Slide 12, on Monday mornings.'] }),
        order('Hannah Brooks', 'hbrooks@proton.me', L, todayMins(231, max), D, { took: 26, retries: 1, react: [3, 7, 11], answers: ['That I don’t have to be the loudest to lead. I’ve been apologising for that for years.', 'Ask for the operations director role before someone else names it.', 'Read slide 7 again on Monday morning.'] }),
        order('Olivia Grant', 'olivia.grant@gmail.com', N, todayMins(268, max), D, { took: 12 }),
        order('Ruth Adeyemi', 'ruth.a@gmail.com', L, todayMins(302, max), 'pending'),
        order('Chloe Park', 'chloe.park@hey.com', L, todayMins(331, max), D, { took: 14, react: [5], notes: [[5, 'thats_me', null]] }),
      ];
    } else if (kind === 'busy') {
      const first = ['Ava', 'Ben', 'Cora', 'Dev', 'Esme', 'Finn', 'Gia', 'Hugo', 'Isla', 'Jude', 'Kai', 'Luz', 'Milo', 'Nia', 'Omar', 'Pia', 'Quinn', 'Rosa', 'Sol', 'Tara', 'Uma', 'Vik', 'Wren', 'Xan', 'Yuki', 'Zoe', 'Abe', 'Bly', 'Cam', 'Dia'];
      const last = ['Hart', 'Ng', 'Osei', 'Reid', 'Lane', 'Shaw', 'Rossi', 'Kim', 'Ford', 'Vega'];
      const plan = ['starting', 'writing', 'writing', 'retrying', 'editing', 'slow'];
      for (let i = 0; i < 30; i++) {
        const k = i < plan.length ? plan[i] : D;
        const m = k === 'slow' ? 46 : i < plan.length ? 1 + i * 4 : todayMins(30 + i * 15, 480);
        const nm = `${first[i]} ${last[i % last.length]}`;
        today.push(order(nm, `${first[i].toLowerCase()}.${last[i % last.length].toLowerCase()}@gmail.com`, i % 4 === 3 ? 'launch-light' : 'lift-light', m, k, { react: i % 3 === 0 ? [2, 8] : null }));
      }
    }
    const wl = [];
    const wlNames = ['Grace', 'Marcus', 'Tess', 'Ifeoma', 'Jordan', 'Elena', 'Kofi', 'Rachel', 'Arjun', 'Bea', 'Noor', 'Pat', 'Lucia', 'Sven', 'Ada'];
    for (let i = 0; i < 212; i++) {
      const nm = wlNames[i % wlNames.length];
      wl.push({ first_name: nm, email: `${nm.replace(/\W/g, '').toLowerCase()}${i}@example.com`, signed_up_at: at(i < 9 ? 200 + i * 900 : 9000 + i * 400) });
    }
    // Testing costs (2026-12-15): a few live test calls + staging runs over the last week.
    const tAt = (h) => new Date(now - h * 36e5).toISOString();
    const testing = { live: [{ at: tAt(30), usd: 1.42, estimated: false }, { at: tAt(31), usd: 0.6, estimated: true }],
      staging: [2, 5, 26, 50, 75, 120].map((h, i) => ({ at: tAt(h), usd: [0.9, 1.1, 2.3, 1.7, 0.8, 1.6][i], estimated: i === 3 })) };
    const dayAgo = (n) => new Date(now - n * 864e5).toISOString().slice(0, 10);
    const anthropic = { days: [1, 2, 3, 4, 5, 6].map((n, i) => ({ day: dayAgo(n), usd: [4.1, 6.3, 2.2, 9.8, 3.4, 5.0][i] })), refreshed_at: new Date(now - 5 * 36e5).toISOString(), fetched_at: now.toISOString() };
    return { me: state.me, orders: today.concat(history), waitlist: wl, testing, anthropic, generated_at: now.toISOString() };
  }

  boot();
})();
