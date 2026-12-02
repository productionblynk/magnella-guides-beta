/* Magnella account page.
 * Adopted from design agent's reference 2026-10-19 with these customizations:
 *   - SUPABASE_URL + ANON_KEY wired to Magnella prod project
 *   - fetchGuides joins reports -> intakes (our schema) instead of a single view
 *   - shouldCreateUser left as default (true) because customers may be first-time
 *     logging in after a prior guide purchase. The design agent's privacy stance
 *     (shouldCreateUser:false, show "sent" anyway) assumes accounts exist; ours
 *     need to be created on first login.
 *
 * Open with ?demo (or ?demo=empty, ?demo&signed-in) to click through states
 * without Supabase. Useful for design iteration without burning auth emails.
 */
(() => {
  const SUPABASE_URL = 'https://eueefsdmdxeluhnbnffq.supabase.co';
  const SUPABASE_ANON_KEY = 'sb_publishable_N6LQ3dtHkMAdp9JD0GfdEg_vW_uUUjc';
  // Guide HTML hosting URL template. Keep in sync with where the generator pushes.
  // 2026-12-02: prod guides publish to guides.magnella.com (same link as the
  // guide-ready email). The old productionblynk address 404s for prod guides.
  const GUIDE_URL_TEMPLATE = 'https://guides.magnella.com/{id}.html';
  // Signed storage URLs serve the guide as text/plain (raw code), so the
  // click-through uses the direct link until a proper delivery page exists.
  const USE_SIGNED_URLS = false;
  // true = rows show "For {name}" + "View {name}'s guide" (gift-buying UX).
  // false = rows show product + date only, button "View your guide".
  // Scope decision 2026-10-19: v1 ships self-recipient only (false). When
  // gift-buying launches, flip to true — the design + schema already support it.
  const SHOW_RECIPIENT = false;
  const RESEND_COOLDOWN_S = 30;

  const params = new URLSearchParams(location.search);
  const DEMO = params.has('demo');
  const sb = !DEMO && window.supabase ? window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;

  const COPY = {
    empty: "We'll need your email to send the link.",
    invalid: "That email doesn't look quite right. Could you check it once more?",
    failed: 'Something got in the way on our end. Please try again in a moment.',
    rateLimited: "We've just sent you a link. Give it a minute, then you can ask for another.",
    resent: 'Sent again. Give it a minute or two to arrive.',
    expired: "That sign-in link has expired. They only last an hour, to keep your guides private. Enter your email and we'll send a fresh one.",
  };

  const $ = (s) => document.querySelector(s);
  const $$ = (s) => document.querySelectorAll(s);
  const views = { signin: $('#view-signin'), sent: $('#view-sent'), account: $('#view-account') };
  const form = $('#signin-form');
  const input = $('#email');
  const err = $('#email-error');
  let lastEmail = '';
  let cooldownTimer = null;

  function show(view) {
    Object.entries(views).forEach(([k, el]) => (el.hidden = k !== view));
    const signedIn = view === 'account';
    $$('[data-when="signed-in"]').forEach((el) => (el.hidden = !signedIn));
    $$('[data-when="signed-out"]').forEach((el) => (el.hidden = signedIn));
    const focusTarget = view === 'sent' ? $('#sent-title') : view === 'account' ? $('#account-title') : null;
    if (focusTarget) focusTarget.focus({ preventScroll: true });
  }

  function setError(msg) {
    err.textContent = msg || '';
    err.hidden = !msg;
    input.setAttribute('aria-invalid', msg ? 'true' : 'false');
  }
  function setNotice(msg) {
    const n = $('#signin-notice');
    n.textContent = msg || '';
    n.hidden = !msg;
  }
  input.addEventListener('input', () => setError(''));

  const validEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v);

  async function sendLink(email) {
    if (DEMO) return { error: null };
    return sb.auth.signInWithOtp({
      email,
      options: {
        emailRedirectTo: location.origin + location.pathname,
        // Allow first-time logins. Customers may have purchased a guide
        // (intake row exists) before ever creating an auth account; the
        // magic-link flow needs to be able to create their auth user on
        // first sign-in. RLS filters by email so no data leak if they
        // happen to not have intakes.
      },
    });
  }
  const isRateLimit = (e) => e && (e.status === 429 || /rate|seconds/i.test(e.message || ''));

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = input.value.trim();
    if (!email) return setError(COPY.empty);
    if (!validEmail(email)) return setError(COPY.invalid);
    const btn = form.querySelector('button[type="submit"]');
    btn.disabled = true;
    const { error } = await sendLink(email);
    btn.disabled = false;
    if (error && isRateLimit(error)) return setError(COPY.rateLimited);
    if (error) return setError(COPY.failed);
    lastEmail = email;
    $('#sent-email').textContent = email;
    $('#sent-feedback').textContent = '';
    setNotice('');
    show('sent');
    startCooldown();
  });

  function startCooldown() {
    const btn = $('[data-action="resend"]');
    let left = RESEND_COOLDOWN_S;
    btn.disabled = true;
    clearInterval(cooldownTimer);
    const tick = () => {
      btn.textContent = left > 0 ? `Send it again (${left}s)` : 'Send it again';
      if (left-- <= 0) { btn.disabled = false; clearInterval(cooldownTimer); }
    };
    tick();
    cooldownTimer = setInterval(tick, 1000);
  }

  $('[data-action="resend"]').addEventListener('click', async () => {
    const { error } = await sendLink(lastEmail);
    $('#sent-feedback').textContent = error ? (isRateLimit(error) ? COPY.rateLimited : COPY.failed) : COPY.resent;
    startCooldown();
  });
  $('[data-action="change-email"]').addEventListener('click', () => {
    input.value = lastEmail;
    show('signin');
    input.focus();
    input.select();
  });

  $$('[data-action="sign-out"]').forEach((b) =>
    b.addEventListener('click', async () => {
      if (sb) await sb.auth.signOut();
      input.value = '';
      setError('');
      show('signin');
    })
  );

  const fmtDate = (iso) =>
    new Date(iso).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });

  const productLabel = (key) => {
    if (key === 'launch-light') return 'Launch Light';
    if (key === 'lift-light') return 'Lift Light';
    return key;
  };

  const firstName = (fullName) => (fullName || '').trim().split(/\s+/)[0] || 'You';

  // ---- In-progress orders (added 2026-12-02) ----
  // A paid intake with no passing report yet = guide still being written.
  // RLS already limits intakes + reports to the signed-in email.
  const SLOW_AFTER_MIN = 45;
  let pendingPoll = null;

  async function fetchPending() {
    if (DEMO) {
      if (!params.has('pending')) return [];
      const stage = params.get('pending') || 'writing'; // ?pending=read-through / delayed to preview
      return [{ id: 'demo', product: 'Lift Light', stage, paid_at: new Date(Date.now() - 3 * 60000).toISOString() }];
    }
    // Preferred: order-status function returns each order's current step.
    try {
      const { data: { session } } = await sb.auth.getSession();
      const res = await fetch(`${SUPABASE_URL}/functions/v1/order-status`, {
        method: 'POST',
        headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${session.access_token}` },
      });
      if (res.ok) {
        const body = await res.json();
        return (body.orders || []).map((o) => ({ id: o.intake_id, product: productLabel(o.product), paid_at: o.paid_at, stage: o.stage }));
      }
      console.warn('order-status failed:', res.status);
    } catch (e) {
      console.warn('order-status errored:', e);
    }
    // Fallback: direct query, no step info.
    const { data, error } = await sb
      .from('intakes')
      .select('id, product, paid_at, created_at, reports(id, validation_status)')
      .eq('payment_status', 'paid')
      .order('created_at', { ascending: false });
    if (error) throw error;
    return (data || [])
      .filter((r) => !(r.reports || []).some((rep) => rep.validation_status === 'pass'))
      .map((r) => ({ id: r.id, product: productLabel(r.product), paid_at: r.paid_at || r.created_at }));
  }

  function renderPending(rows) {
    const tpl = $('#guide-pending-row');
    return rows.map((p) => {
      const li = tpl.content.firstElementChild.cloneNode(true);
      li.querySelector('.mg-guide__product').textContent = p.product;
      const mins = (Date.now() - new Date(p.paid_at).getTime()) / 60000;
      const slow = p.stage === 'delayed' || mins >= SLOW_AFTER_MIN;
      const step = slow
        ? { title: 'Taking a little longer', pill: 'In progress',
            text: "This one is taking a little longer than usual. We're on it and will email you as soon as it's ready. Questions? hello@magnella.com" }
        : p.stage === 'read-through'
        ? { title: 'Final read-through', pill: 'Almost ready',
            text: "Every guide is read through before it's sent. Almost there. We'll email you the moment it's ready." }
        : { title: 'Being written', pill: 'Writing',
            text: "Your guide is being written now. We'll email you the moment it's ready, usually within 10 to 15 minutes." };
      li.querySelector('.mg-guide__title').textContent = step.title;
      li.querySelector('.mg-pill__label').textContent = step.pill;
      li.querySelector('.mg-guide__date').textContent = step.text;
      return li;
    });
  }

  async function fetchGuides() {
    if (DEMO) {
      await new Promise((r) => setTimeout(r, 700));
      if (params.get('demo') === 'empty') return [];
      const url = 'https://productionblynk.github.io/magnella-guides-beta/28dc1817-45f9-43eb-ad70-124c66b15d31.html';
      // MVP demo: single-user, their own guide. When gift-buying launches,
      // this can expand to show multiple recipients.
      return [
        { id: '28dc1817-45f9-43eb-ad70-124c66b15d31', created_at: '2026-10-12', product: 'Lift Light', recipient_first_name: 'You', guide_url: url },
      ];
    }
    // Real query: pull delivered reports for signed-in user (RLS filters by email).
    const { data, error } = await sb
      .from('reports')
      .select('id, product, created_at, delivered_at, validation_status, intakes!inner(legal_name)')
      .eq('validation_status', 'pass')
      .order('created_at', { ascending: false });
    if (error) throw error;
    return (data || []).map((row) => ({
      id: row.id,
      created_at: row.delivered_at || row.created_at,
      product: productLabel(row.product),
      recipient_first_name: firstName(row.intakes?.legal_name),
      guide_url: GUIDE_URL_TEMPLATE.replace('{id}', row.id),
    }));
  }

  function renderGuides(rows) {
    const list = $('#guides-list');
    const tpl = $('#guide-row');
    list.replaceChildren();
    rows.forEach((g) => {
      const li = tpl.content.firstElementChild.cloneNode(true);
      li.querySelector('.mg-guide__product').textContent = g.product;
      const title = li.querySelector('.mg-guide__title');
      if (SHOW_RECIPIENT) {
        title.textContent = `For ${g.recipient_first_name}`;
      } else {
        title.textContent = fmtDate(g.created_at);
      }
      li.querySelector('.mg-guide__date').textContent = SHOW_RECIPIENT ? `Created ${fmtDate(g.created_at)}` : '';
      const a = li.querySelector('a');
      const label = li.querySelector('.mg-guide__label');
      const readyLabel = SHOW_RECIPIENT ? `View ${g.recipient_first_name}'s guide` : 'View your guide';
      label.textContent = readyLabel;
      // Fallback href — direct public Pages URL. Used if the signed-URL
      // endpoint isn't deployed yet, or if the call fails for any reason.
      a.href = g.guide_url;
      a.setAttribute('target', '_blank');
      a.setAttribute('rel', 'noopener');

      // Intercept clicks to request a fresh signed URL each time — a leaked
      // Pages URL from a prior session can't be shared permanently if we
      // route through private storage with short-lived access.
      a.addEventListener('click', async (e) => {
        if (DEMO || !sb || !USE_SIGNED_URLS) return; // let the direct href take over
        e.preventDefault();
        const original = label.textContent;
        label.textContent = 'Opening…';
        try {
          const signed = await requestSignedGuideUrl(g.id);
          window.open(signed || g.guide_url, '_blank', 'noopener');
        } finally {
          label.textContent = original;
        }
      });

      list.appendChild(li);
    });
  }

  // Call the issue-guide-url edge function to get a short-lived signed URL
  // for a specific report. Returns the URL string, or null if the call
  // failed (caller falls back to the public Pages URL).
  async function requestSignedGuideUrl(reportId) {
    try {
      const { data: { session } } = await sb.auth.getSession();
      if (!session?.access_token) return null;
      const res = await fetch(`${SUPABASE_URL}/functions/v1/issue-guide-url`, {
        method: 'POST',
        headers: {
          'apikey': SUPABASE_ANON_KEY,
          'Authorization': `Bearer ${session.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ report_id: reportId }),
      });
      if (!res.ok) {
        console.warn('issue-guide-url failed:', res.status);
        return null;
      }
      const body = await res.json();
      return body?.url || null;
    } catch (err) {
      console.warn('issue-guide-url call errored:', err);
      return null;
    }
  }

  async function enterAccount(email, quiet = false) {
    $('#account-email').textContent = email;
    if (!quiet) {
      ['#guides-list', '#guides-empty', '#guides-missing', '#guides-error'].forEach((s) => ($(s).hidden = true));
      $('#guides-loading').hidden = false;
      show('account');
    }
    try {
      const rows = await fetchGuides();
      // Pending lookup is best-effort: never let it hide finished guides.
      const pending = await fetchPending().catch((e) => (console.warn('fetchPending failed:', e), []));
      $('#guides-loading').hidden = true;
      clearTimeout(pendingPoll);
      if (pending.length) pendingPoll = setTimeout(() => enterAccount(email, true), 30000);
      if (!rows.length && !pending.length) return ($('#guides-empty').hidden = false);
      $('#guides-empty').hidden = true;
      renderGuides(rows);
      $('#guides-list').prepend(...renderPending(pending));
      $('#guides-list').hidden = false;
      $('#guides-missing').hidden = !rows.length;
    } catch (e) {
      if (quiet) return; // background refresh: keep what's on screen
      console.error('fetchGuides failed:', e);
      $('#guides-loading').hidden = true;
      $('#guides-error').hidden = false;
    }
  }

  // Arriving straight from Stripe checkout (success_url adds ?session_id=...).
  // Tell them the order landed before asking for an email. Added 2026-12-02.
  function applyJustOrderedCopy() {
    if (!params.has('session_id') && params.get('demo') !== 'ordered') return;
    // Already signed in? They skip the sign-in card, so show it on the account view too.
    $('#ordered-notice').hidden = false;
    $('#signin-eyebrow').textContent = 'Order received';
    $('#signin-title').textContent = 'Thank you. Your guide is being written.';
    $('#signin-lede').textContent =
      "A confirmation is on its way to your inbox now, and your guide will follow by email, usually within 10 to 15 minutes. " +
      "Want to watch it come together? Enter the email you used at checkout and we'll send you a link to sign in.";
  }

  async function init() {
    applyJustOrderedCopy();
    const hash = new URLSearchParams(location.hash.slice(1));
    if (hash.get('error_code') === 'otp_expired' || /expired/i.test(hash.get('error_description') || '')) {
      setNotice(COPY.expired);
      history.replaceState(null, '', location.pathname + location.search);
    }
    if (DEMO) {
      if (params.has('signed-in')) return enterAccount('jennifer.r@gmail.com');
      return show('signin');
    }
    const { data } = await sb.auth.getSession();
    if (data.session) return enterAccount(data.session.user.email);
    show('signin');
    sb.auth.onAuthStateChange((evt, session) => {
      if (evt === 'SIGNED_IN' && session) enterAccount(session.user.email);
    });
  }

  init();
})();
