// Public password recovery shares the App's endpoint. Never attach an admin
// session, put secrets in URLs, or persist reset codes or passwords.
window.AdminRecovery = (() => {
  'use strict';
  const byId = id => document.getElementById(id);
  const loginForm = byId('adminLoginForm');
  const form = byId('adminRecoveryForm');
  const email = byId('recoveryEmail');
  const code = byId('recoveryCode');
  const password = byId('recoveryPassword');
  const confirmation = byId('recoveryConfirm');
  const send = byId('recoverySend');
  const submit = byId('recoverySubmit');
  const back = byId('recoveryBack');
  const show = byId('recoveryShow');
  const notice = byId('loginResetNotice');
  const status = byId('recoveryStatus');
  const error = byId('recoveryError');
  const endpoint = API_BASE_URL + '/auth/reset-password';
  const isOpen = () => !form.hidden;
  const address = () => email.value.trim().toLowerCase();
  let pending = null;
  let cooldownTimer;
  let lastAddress = '';
  let resendAt = 0;

  function message(el, text = '') {
    el.textContent = text;
    el.hidden = !text;
  }
  function clearError() {
    message(error);
    form.querySelectorAll('[aria-invalid]').forEach(field => field.removeAttribute('aria-invalid'));
  }
  function fail(text, field) {
    message(error, text);
    if (field) {
      field.setAttribute('aria-invalid', 'true');
      field.focus();
    }
  }
  function setVisibility(visible) {
    password.type = confirmation.type = visible ? 'text' : 'password';
    show.setAttribute('aria-pressed', String(visible));
    show.textContent = visible ? '隐藏密码' : '显示密码';
  }
  function syncButtons() {
    clearTimeout(cooldownTimer);
    const same = lastAddress && lastAddress === address();
    const seconds = same ? Math.ceil((resendAt - Date.now()) / 1000) : 0;
    const saving = pending?.action === 'save';
    const sending = pending?.action === 'send';
    email.readOnly = !!pending;
    code.readOnly = !!pending;
    password.readOnly = confirmation.readOnly = saving;
    back.disabled = saving;
    send.disabled = !!pending || seconds > 0;
    submit.disabled = !!pending;
    send.textContent = sending ? '发送中…' : seconds > 0 ? seconds + ' 秒后重发' : same ? '重新发送' : '发送验证码';
    submit.textContent = saving ? '正在保存…' : '保存新密码';
    if (isOpen() && seconds > 0) cooldownTimer = setTimeout(syncButtons, 1000);
  }
  function reset(keepResendDelay = false) {
    pending?.controller.abort();
    pending = null;
    clearTimeout(cooldownTimer);
    form.hidden = true;
    form.reset();
    setVisibility(false);
    clearError();
    message(status);
    message(notice);
    if (!keepResendDelay) {
      lastAddress = '';
      resendAt = 0;
    }
    loginForm.hidden = false;
  }
  function open() {
    if (loginSubmitting || authToken || isOpen()) return;
    byId('loginPassword').value = '';
    message(notice);
    email.value = byId('loginEmail').value.trim();
    loginForm.hidden = true;
    form.hidden = false;
    syncButtons();
    email.focus();
  }
  function returnToLogin(saved = false) {
    const value = email.value.trim();
    reset(!saved);
    byId('loginEmail').value = value;
    byId('loginPassword').value = '';
    if (saved) message(notice, '密码已更新，旧登录已失效。请用新密码登录。');
    byId(saved || value ? 'loginPassword' : 'loginEmail').focus();
  }

  async function perform(action) {
    if (!isOpen() || pending || authToken) return;
    const sending = action === 'send';
    const account = address();
    clearError();
    if (!account || !email.validity.valid || account.length > 100) {
      return fail('请输入有效的管理员邮箱。', email);
    }
    if (sending && account === lastAddress && Date.now() < resendAt) return;
    const payload = { email: account };
    if (!sending) {
      const token = code.value.trim();
      if (!/^[A-Za-z0-9_-]{43}$/.test(token)) {
        return fail('请从邮件里复制完整的重置码，注意区分大小写。', code);
      }
      if (password.value.length < 12 || new TextEncoder().encode(password.value).length > 72) {
        return fail('密码至少 12 个字符，最多 72 个字节。', password);
      }
      if (password.value !== confirmation.value) return fail('两次输入的密码不一致。', confirmation);
      payload.token = token;
      payload.newPassword = password.value;
    }
    message(status);
    const job = { action, controller: new AbortController() };
    pending = job;
    syncButtons();
    const timeout = setTimeout(() => job.controller.abort(), 20000);
    try {
      const response = await fetch(endpoint + (sending ? '/request' : ''), {
        method: 'POST', credentials: 'omit', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload), signal: job.controller.signal,
      });
      const data = await response.json().catch(() => null);
      if (pending !== job) return;
      if (response.status === 429) return fail('操作过于频繁，请 15 分钟后再试。');
      if (response.status === 410) return fail('邮箱重置暂未开放，请稍后再试或联系支持。');
      if (response.status === 400 && data?.code === 'PASSWORD_RECOVERY_CODE_INVALID') {
        return fail('邮箱或验证码不正确，或验证码已失效。请核对邮箱和最新邮件。', code);
      }
      if (response.status === 400 && data?.code === 'PASSWORD_RECOVERY_INPUT_INVALID') {
        return fail(sending ? '请核对邮箱格式。' : '请核对邮箱、验证码和新密码。', sending ? email : null);
      }
      if (sending && response.status === 202 && data?.code === 'PASSWORD_RECOVERY_REQUEST_ACCEPTED') {
        lastAddress = account;
        resendAt = Date.now() + 60000;
        code.value = '';
        message(status, '申请已受理。请查收「ReOwn 密码重置码」。没收到时，可核对邮箱并检查垃圾邮件。');
        code.focus();
      } else if (!sending && response.status === 200 && data?.code === 'PASSWORD_RECOVERY_COMPLETED') {
        returnToLogin(true);
      } else {
        throw new Error('Unconfirmed recovery response');
      }
    } catch {
      if (pending === job) fail(sending
        ? '暂时无法确认是否发送成功。请先检查邮箱，未收到再重试。'
        : '暂时无法确认密码是否已更新。请返回登录尝试新密码，或稍后重新申请验证码。');
    } finally {
      clearTimeout(timeout);
      if (pending === job) {
        pending = null;
        syncButtons();
      }
    }
  }

  byId('forgotPassword').addEventListener('click', open);
  byId('firstPassword').addEventListener('click', open);
  show.addEventListener('click', () => setVisibility(password.type === 'password'));
  back.addEventListener('click', () => returnToLogin());
  send.addEventListener('click', () => perform('send'));
  form.addEventListener('submit', event => {
    event.preventDefault();
    perform('save');
  });
  form.addEventListener('input', clearError);
  email.addEventListener('input', () => {
    code.value = '';
    message(status);
    syncButtons();
  });
  email.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      if (!send.disabled) perform('send');
      else code.focus();
    }
  });
  form.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !back.disabled) returnToLogin();
  });
  window.addEventListener('pagehide', () => reset());
  return { reset, isOpen };
})();
