// StreamForge website: Google / email sign-in, account page and latest-release download.
// Talks to Supabase Auth + RPCs over REST. The publishable key below is public by design.
(() => {
  const SB = 'https://tayhrbjhrikaloyajqsn.supabase.co';
  const KEY = 'sb_publishable_QFDlZxucnuGk9lMdZJYt4w_O9PMjIVd';
  const REPO = 'ZedDaProgrammer/StreamForge';
  const STORE = 'sf_web_session';
  const PENDING_PLAN = 'sf_pending_plan';
  // What PayMongo charges (keep in sync with supabase/functions/_shared/plans.ts)
  const PRICE_LABELS = { basic: '₱249', pro: '₱449' };
  // 'manual' = GCash/Maya + admin approval (no PayMongo account needed).
  // 'paymongo' = automatic checkout once your PayMongo account is verified.
  const PAYMENT_MODE = 'manual';
  const HERE = location.origin + location.pathname;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');

  // ---------- latest release -> download buttons ----------
  async function syncRelease() {
    try {
      const r = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' } });
      if (!r.ok) return;
      const rel = await r.json();
      const exe = (rel.assets || []).find((a) => /\.exe$/i.test(a.name) && /setup/i.test(a.name))
        || (rel.assets || []).find((a) => /\.exe$/i.test(a.name));
      const ver = String(rel.tag_name || '').replace(/^v/i, '');
      document.querySelectorAll('[data-dl]').forEach((a) => { if (exe) a.href = exe.browser_download_url; });
      document.querySelectorAll('[data-ver]').forEach((el) => {
        if (ver) el.textContent = el.dataset.ver === 'long' ? `Version ${ver}` : `v${ver}`;
      });
    } catch (_) { /* keep the releases/latest page link */ }
  }

  // ---------- session storage ----------
  let session = null;
  try { session = JSON.parse(localStorage.getItem(STORE) || 'null'); } catch (_) {}
  const save = (s) => { session = s; if (s) localStorage.setItem(STORE, JSON.stringify(s)); else localStorage.removeItem(STORE); };
  const fromTokens = (d) => ({
    access_token: d.access_token,
    refresh_token: d.refresh_token,
    expires_at: Date.now() + (Number(d.expires_in) || 3600) * 1000,
  });

  async function api(path, { method = 'GET', body, auth = false } = {}) {
    const headers = { apikey: KEY, 'Content-Type': 'application/json' };
    if (auth) {
      await fresh();
      if (!session) throw new Error('Sign in again.');
      headers.Authorization = 'Bearer ' + session.access_token;
    }
    const r = await fetch(SB + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (_) { data = text; }
    if (!r.ok) {
      const msg = (data && (data.msg || data.message || data.error_description || data.error)) || `Request failed (${r.status})`;
      throw new Error(friendly(String(msg)));
    }
    return data;
  }

  function friendly(m) {
    if (/invalid login credentials/i.test(m)) return 'Wrong email or password.';
    if (/email not confirmed/i.test(m)) return 'Confirm your email first. Check your inbox for the link.';
    if (/already registered|already exists/i.test(m)) return 'This email already has an account. Sign in instead.';
    if (/password should be|weak/i.test(m)) return 'Choose a stronger password (at least 8 characters).';
    if (/rate limit|too many/i.test(m)) return 'Too many tries. Wait a minute and try again.';
    return m;
  }

  async function fresh() {
    if (!session) return;
    if (Date.now() < session.expires_at - 60000) return;
    try {
      const d = await fetch(SB + '/auth/v1/token?grant_type=refresh_token', {
        method: 'POST',
        headers: { apikey: KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: session.refresh_token }),
      }).then((r) => (r.ok ? r.json() : null));
      save(d && d.access_token ? fromTokens(d) : null);
    } catch (_) { /* offline: keep the old token */ }
  }

  // ---------- returning from Google / email links ----------
  let recovery = false;
  let justPaid = false;
  let paypalOrder = '';
  let paypalCancelled = false;
  function readRedirect() {
    const h = new URLSearchParams(location.hash.slice(1));
    const q = new URLSearchParams(location.search);
    let landed = false;
    if (h.get('access_token')) {
      save(fromTokens({ access_token: h.get('access_token'), refresh_token: h.get('refresh_token'), expires_in: h.get('expires_in') }));
      recovery = h.get('type') === 'recovery';
      landed = true;
    } else if (h.get('error') || h.get('error_description')) {
      flash(h.get('error_description') || 'Sign-in did not finish.', true);
      landed = true;
    }
    if (q.has('paid')) justPaid = true;
    if (q.get('paypal') === 'return' && /^[A-Z0-9]{10,40}$/.test(q.get('token') || '')) paypalOrder = q.get('token');
    if (q.get('paypal') === 'cancel') paypalCancelled = true;
    if (landed || q.has('confirmed') || q.has('reset') || q.has('signin') || q.has('paid') || q.has('paypal')) {
      history.replaceState(null, '', location.pathname + '#account');
      if (q.has('confirmed') && session) flash('Email confirmed. You are signed in.');
    }
  }

  // ---------- UI ----------
  let mode = 'signin';
  let account = null;

  function flash(msg, bad) {
    const el = $('acMsg');
    if (!el) return;
    el.textContent = msg || '';
    el.className = 'acmsg' + (bad ? ' bad' : '') + (msg ? ' on' : '');
  }

  function setBusy(on) {
    document.querySelectorAll('#account-view button, #account-view input').forEach((el) => { el.disabled = on; });
  }

  async function run(fn) {
    flash('');
    setBusy(true);
    try { await fn(); } catch (err) { flash(err.message || String(err), true); } finally { setBusy(false); }
  }

  function fmtDate(iso) {
    if (!iso) return 'Never (lifetime)';
    const d = new Date(iso);
    return d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  }

  async function loadAccount() {
    if (!session) { account = null; return; }
    try {
      account = await api('/rest/v1/rpc/get_my_account', { method: 'POST', body: {}, auth: true });
    } catch (err) {
      if (/sign in again|jwt|401/i.test(err.message)) { save(null); account = null; }
      else { account = { error: err.message }; }
    }
  }

  function render() {
    const nav = $('navAcct');
    if (nav) nav.textContent = session ? 'Account' : 'Sign in';
    const out = $('acOut'), inn = $('acIn'), rec = $('acReset');
    if (!out) return;
    out.hidden = Boolean(session) || recovery;
    rec.hidden = !recovery;
    inn.hidden = !session || recovery;
    if (!session) {
      $('acTitle').textContent = mode === 'signin' ? 'Sign in.' : 'Create your account.';
      document.querySelectorAll('[data-mode]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.mode === mode)));
      $('acConfirmRow').hidden = mode !== 'signup';
      $('acForgot').hidden = mode !== 'signin';
      $('acSubmit').textContent = mode === 'signin' ? 'Sign in' : 'Create account';
      $('acPass').autocomplete = mode === 'signin' ? 'current-password' : 'new-password';
      return;
    }
    if (recovery) return;
    $('acTitle').textContent = 'Your account.';
    if (!account) { $('acData').innerHTML = '<p class="sub">Loading...</p>'; return; }
    if (account.error) { $('acData').innerHTML = `<p class="sub">${esc(account.error)}</p>`; return; }
    const a = account.account || {};
    const now = Date.now();
    const exp = a.expires_at ? Date.parse(a.expires_at) : null;
    const active = a.status === 'active' && (!exp || exp > now);
    const plan = a.role === 'admin' ? 'Admin' : a.plan === 'basic' ? 'Basic' : 'Pro';
    const status = a.status === 'revoked' ? 'Revoked' : active ? 'Active' : a.status === 'active' ? 'Expired' : 'No plan yet';
    const trialOn = account.app_config && account.app_config.trialEnabled;
    $('acData').innerHTML = `
      <dl class="kv">
        <div><dt>Signed in as</dt><dd>${esc(a.email || a.username || '')}</dd></div>
        <div><dt>Plan</dt><dd>${active ? `<span class="badge">${esc(plan)}</span>` : '<span class="badge o">None</span>'}</dd></div>
        <div><dt>Status</dt><dd>${esc(status)}</dd></div>
        <div><dt>Renews / ends</dt><dd>${active ? esc(fmtDate(a.expires_at)) : '-'}</dd></div>
        <div><dt>Live on</dt><dd>${account.live && a.active_session_pc ? esc(a.active_session_pc) : 'Not open on any PC'}</dd></div>
      </dl>`;
    $('acTrial').hidden = active || a.status === 'revoked' || account.trial_used || !trialOn;
    $('acBuyTitle').textContent = active ? (a.expires_at ? 'Renew or upgrade' : 'Lifetime access') : 'Get a plan';
    $('acBuy').hidden = a.status === 'revoked' || (active && !a.expires_at);
    $('acBuyBasic').hidden = active && a.plan === 'pro';
    if (trialOn) $('acTrialHrs').textContent = String(Number(account.app_config.trialHours) || 24);
  }

  function bind() {
    document.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => { mode = b.dataset.mode; flash(''); render(); }));

    $('acGoogle').addEventListener('click', () => {
      location.href = `${SB}/auth/v1/authorize?provider=google&redirect_to=${encodeURIComponent(HERE + '?signin=1')}`;
    });

    $('acForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const email = $('acEmail').value.trim().toLowerCase();
      const password = $('acPass').value;
      run(async () => {
        if (mode === 'signup') {
          if (password.length < 8) throw new Error('Password must be at least 8 characters.');
          if (password !== $('acPass2').value) throw new Error('Passwords do not match.');
          const d = await api('/auth/v1/signup?redirect_to=' + encodeURIComponent(HERE + '?confirmed=1'), {
            method: 'POST', body: { email, password, data: { display_name: email.split('@')[0] } },
          });
          if (d && d.access_token) { save(fromTokens(d)); await afterSignIn(); return; }
          if (d && Array.isArray(d.identities) && d.identities.length === 0) throw new Error('This email already has an account. Sign in instead.');
          mode = 'signin';
          $('acPass').value = ''; $('acPass2').value = '';
          render();
          flash(`Check ${email} for a confirmation link, then sign in.`);
          return;
        }
        // Accounts made in older app versions use a username instead of an email
        const login = email.includes('@') ? email : `${email}@users.streamforge.app`;
        const d = await api('/auth/v1/token?grant_type=password', { method: 'POST', body: { email: login, password } });
        save(fromTokens(d));
        $('acPass').value = '';
        await afterSignIn();
      });
    });

    $('acForgot').addEventListener('click', () => {
      const email = $('acEmail').value.trim();
      if (!email.includes('@')) { flash('Type your email above first.', true); return; }
      run(async () => {
        await api('/auth/v1/recover?redirect_to=' + encodeURIComponent(HERE + '?reset=1'), { method: 'POST', body: { email } });
        flash(`If ${email} has an account, a reset link is on its way.`);
      });
    });

    $('acResetForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const p1 = $('acNew').value, p2 = $('acNew2').value;
      run(async () => {
        if (p1.length < 8) throw new Error('Password must be at least 8 characters.');
        if (p1 !== p2) throw new Error('Passwords do not match.');
        await api('/auth/v1/user', { method: 'PUT', body: { password: p1 }, auth: true });
        recovery = false;
        $('acNew').value = ''; $('acNew2').value = '';
        await afterSignIn();
        flash('Password updated. Use it to sign in to the app.');
      });
    });

    $('acRedeem').addEventListener('submit', (e) => {
      e.preventDefault();
      const code = $('acKey').value.trim().toUpperCase();
      run(async () => {
        const d = await api('/rest/v1/rpc/redeem_key', { method: 'POST', auth: true, body: { p_code: code, p_pc_name: 'Website', p_app_version: '' } });
        $('acKey').value = '';
        await afterSignIn();
        flash((d && d.message) || 'Key redeemed.');
      });
    });

    $('payCopy').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText($('payNumber').textContent.replace(/\s/g, ''));
        $('payCopy').textContent = 'Copied';
        setTimeout(() => { $('payCopy').textContent = 'Copy'; }, 1500);
      } catch (_) {}
    });
    $('payClose').addEventListener('click', () => { $('acPay').hidden = true; });
    $('payPaypalBtn').addEventListener('click', () => run(startPaypal));
    $('payForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const ref = $('payRef').value.trim();
      const sender = $('paySender').value.trim();
      run(async () => {
        const d = await api('/rest/v1/rpc/submit_payment_request', {
          method: 'POST', auth: true,
          body: { p_plan: payPlan, p_method: payMethod, p_reference: ref, p_sender_name: sender },
        });
        $('payRef').value = '';
        $('acPay').hidden = true;
        if (d && d.status === 'approved') { await loadAccount(); render(); }
        await loadMyRequests();
        flash((d && d.message) || 'Got it. Your plan turns on once the payment arrives.');
      });
    });

    $('acTrialBtn').addEventListener('click', () => run(async () => {
      const d = await api('/rest/v1/rpc/start_free_trial', { method: 'POST', auth: true, body: { p_pc_name: 'Website', p_app_version: '' } });
      await afterSignIn();
      flash((d && d.message) || 'Free trial started. Open the app and sign in.');
    }));

    $('acOutBtn').addEventListener('click', () => run(async () => {
      const token = session && session.access_token;
      save(null);
      account = null;
      myRequests = [];
      renderRequests();
      $('acPay').hidden = true;
      if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
      render();
      if (token) fetch(SB + '/auth/v1/logout', { method: 'POST', headers: { apikey: KEY, Authorization: 'Bearer ' + token } }).catch(() => {});
    }));
  }

  async function afterSignIn() {
    account = null;
    render();
    await loadAccount();
    render();
    loadMyRequests();
    const pending = sessionStorage.getItem(PENDING_PLAN);
    if (pending && session && !recovery) buy(pending);
  }

  // ---------- PayMongo checkout ----------
  async function startCheckout(plan) {
    if (!session) {
      sessionStorage.setItem(PENDING_PLAN, plan);
      location.hash = '#account';
      mode = 'signin';
      render();
      flash(`Sign in or register first. Then we'll take you to checkout for ${plan === 'pro' ? 'Pro' : 'Basic'}.`);
      return;
    }
    sessionStorage.removeItem(PENDING_PLAN);
    flash('Opening checkout...');
    await fresh();
    const r = await fetch(SB + '/functions/v1/paymongo-checkout', {
      method: 'POST',
      headers: { apikey: KEY, Authorization: 'Bearer ' + session.access_token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ plan }),
    });
    const d = await r.json().catch(() => null);
    if (!r.ok || !d || !d.url) throw new Error((d && d.error) || 'Could not open checkout. Try again.');
    location.href = d.url;
  }

  // ---------- PayPal ----------
  async function paypalCall(body) {
    await fresh();
    if (!session) throw new Error('Sign in again.');
    const r = await fetch(SB + '/functions/v1/paypal', {
      method: 'POST',
      headers: { apikey: KEY, Authorization: 'Bearer ' + session.access_token, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const d = await r.json().catch(() => null);
    if (!r.ok || !d) throw new Error((d && d.error) || 'PayPal error. Try again.');
    return d;
  }

  async function startPaypal() {
    flash('Opening PayPal...');
    const d = await paypalCall({ action: 'create', plan: payPlan });
    location.href = d.url;
  }

  async function finishPaypal(orderId) {
    flash('Confirming your PayPal payment...');
    const d = await paypalCall({ action: 'capture', orderId });
    if (d.status === 'approved') await waitForPayment();
    else flash(d.message || 'PayPal is still processing your payment.');
  }

  // ---------- Manual GCash / Maya ----------
  let payInfo = null;
  let paypal = { enabled: false, test: true };
  let payPlan = 'pro';
  let payMethod = 'gcash';
  let myRequests = [];
  let pollTimer = null;

  async function loadPayInfo() {
    fetch(SB + '/functions/v1/paypal', {
      method: 'POST',
      headers: { apikey: KEY, 'Content-Type': 'application/json' },
      body: '{"action":"status"}',
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d) paypal = { enabled: Boolean(d.enabled), test: d.test !== false };
        if (!$('acPay').hidden) renderPay();
      })
      .catch(() => {});
    try {
      payInfo = await api('/rest/v1/rpc/get_payment_info', { method: 'POST', body: {} });
      if (payInfo) {
        PRICE_LABELS.basic = '₱' + payInfo.price_basic;
        PRICE_LABELS.pro = '₱' + payInfo.price_pro;
        document.querySelectorAll('[data-price]').forEach((el) => { el.textContent = PRICE_LABELS[el.dataset.price] || ''; });
      }
    } catch (_) { payInfo = null; }
  }

  async function loadMyRequests() {
    if (!session) { myRequests = []; return; }
    try {
      const d = await api('/rest/v1/rpc/my_payment_requests', { method: 'POST', body: {}, auth: true });
      myRequests = Array.isArray(d) ? d : [];
    } catch (_) { myRequests = []; }
    renderRequests();
    // While something is waiting for approval, check every 20s so the plan shows up by itself
    const waiting = myRequests.some((r) => r.status === 'pending');
    if (waiting && !pollTimer) {
      pollTimer = setInterval(async () => {
        await loadAccount();
        await loadMyRequests();
        render();
      }, 20000);
    } else if (!waiting && pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  function renderRequests() {
    const box = $('acReqs');
    if (!box) return;
    if (!myRequests.length) { box.hidden = true; return; }
    box.hidden = false;
    const label = { pending: 'Checking payment', approved: 'Approved', rejected: 'Rejected' };
    $('acReqList').innerHTML = myRequests.slice(0, 5).map((r) => `
      <li class="req-${esc(r.status)}">
        <div><b>${r.plan === 'pro' ? 'Pro' : 'Basic'} · ₱${esc(r.amount_php)}</b>
        <span class="sub">${r.method === 'maya' ? 'Maya' : 'GCash'} ref ${esc(r.reference)}</span>
        ${r.status === 'rejected' && r.admin_note ? `<span class="sub">${esc(r.admin_note)}</span>` : ''}</div>
        <span class="st">${esc(label[r.status] || r.status)}</span>
      </li>`).join('');
  }

  function methods() {
    const m = [];
    if (payInfo && payInfo.gcash_number) m.push('gcash');
    if (payInfo && payInfo.maya_number) m.push('maya');
    return m;
  }

  function renderPay() {
    const box = $('acPay');
    const ms = methods();
    if (!ms.includes(payMethod)) payMethod = ms[0] || 'gcash';
    const price = payInfo ? (payPlan === 'pro' ? payInfo.price_pro : payInfo.price_basic) : '';
    $('payTitle').textContent = `Pay for ${payPlan === 'pro' ? 'Pro' : 'Basic'}`;
    $('payAmount').textContent = '₱' + price;
    $('payDays').textContent = String((payInfo && payInfo.days) || 30);
    $('payTabs').innerHTML = ms.map((m) => `<button type="button" role="tab" data-method="${m}" aria-selected="${m === payMethod}">${m === 'maya' ? 'Maya' : 'GCash'}</button>`).join('');
    $('payTabs').hidden = ms.length < 2;
    $('payTabs').querySelectorAll('[data-method]').forEach((b) => b.addEventListener('click', () => { payMethod = b.dataset.method; renderPay(); }));
    const a = (account && account.account) || {};
    const pp = paypal.enabled && (!paypal.test || a.role === 'admin');
    $('payNone').hidden = ms.length > 0 || pp;
    $('payBody').hidden = ms.length === 0;
    $('payPaypal').hidden = !pp;
    $('payOr').hidden = !pp || ms.length === 0;
    $('payPaypalBtn').textContent = `Pay ₱${price} with PayPal or card` + (paypal.test ? ' (test mode)' : '');
    if (ms.length) {
      $('payApp').textContent = payMethod === 'maya' ? 'Maya' : 'GCash';
      $('payNumber').textContent = payMethod === 'maya' ? payInfo.maya_number : payInfo.gcash_number;
      $('payName').textContent = (payMethod === 'maya' ? payInfo.maya_name : payInfo.gcash_name) || '';
    }
    box.hidden = false;
  }

  async function openPay(plan) {
    payPlan = plan === 'pro' ? 'pro' : 'basic';
    if (!payInfo) await loadPayInfo();
    renderPay();
    // after the #account route has reset the scroll position
    setTimeout(() => {
      const top = $('acPay').getBoundingClientRect().top + scrollY - 80;
      scrollTo({ top, behavior: 'smooth' });
    }, 80);
  }

  // Pricing / account "buy" buttons
  async function buy(plan) {
    plan = plan === 'pro' ? 'pro' : 'basic';
    if (!session) {
      sessionStorage.setItem(PENDING_PLAN, plan);
      location.hash = '#account';
      mode = 'signin';
      render();
      flash(`Sign in or register first. Then you can pay for ${plan === 'pro' ? 'Pro' : 'Basic'}.`);
      return;
    }
    sessionStorage.removeItem(PENDING_PLAN);
    if (PAYMENT_MODE === 'paymongo') return run(() => startCheckout(plan));
    if (location.hash !== '#account') location.hash = '#account';
    await openPay(plan);
  }

  function wirePayButtons() {
    document.querySelectorAll('[data-pay]').forEach((a) => {
      a.addEventListener('click', (e) => {
        e.preventDefault();
        const plan = a.dataset.pay === 'pro' ? 'pro' : 'basic';
        buy(plan);
      });
    });
    document.querySelectorAll('[data-price]').forEach((el) => { el.textContent = PRICE_LABELS[el.dataset.price] || ''; });
  }

  async function waitForPayment() {
    flash('Payment received. Turning on your plan...');
    for (let i = 0; i < 10; i++) {
      await loadAccount();
      render();
      const a = (account && account.account) || {};
      if (a.status === 'active' && (!a.expires_at || Date.parse(a.expires_at) > Date.now())) {
        flash(`Done. ${a.plan === 'basic' ? 'Basic' : 'Pro'} is active. Open the app and sign in.`);
        return;
      }
      await new Promise((r) => setTimeout(r, 3000));
    }
    flash('Payment received. Your plan can take a minute to show up. Refresh this page shortly.');
  }

  readRedirect();
  wirePayButtons();
  if (PAYMENT_MODE === 'manual') loadPayInfo();
  bind();
  render();
  syncRelease();
  if (session && paypalOrder) run(() => finishPaypal(paypalOrder));
  else if (session && justPaid) waitForPayment();
  else if (session) afterSignIn();
  if (paypalCancelled) flash('PayPal payment cancelled. Nothing was charged.');
})();
