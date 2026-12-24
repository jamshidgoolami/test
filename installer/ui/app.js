/* NetWatch Setup — منطق ویزارد (بدون وابستگی بیرونی) */
(function () {
  'use strict';

  const params = new URLSearchParams(location.search);
  const TOKEN = params.get('token') || '';
  if (params.has('token')) history.replaceState(null, '', location.pathname);

  const $ = (id) => document.getElementById(id);
  let state = null;
  let busy = false;
  let currentStep = 1;
  let manageInfo = null;
  let lastResultDir = null;

  /* ----------------------------- ابزار پایه ----------------------------- */

  async function api(path, { method = 'GET', body = null } = {}) {
    const opts = { method, headers: { 'X-Setup-Token': TOKEN } };
    if (body !== null) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    let res;
    try {
      res = await fetch(path, opts);
    } catch {
      throw new Error('ارتباط با ویزارد برقرار نشد. آیا ویزارد باز است؟');
    }
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    if (!res.ok || !data || data.ok === false) {
      const e = new Error((data && data.error) || `خطای سرور (HTTP ${res.status})`);
      e.code = data && data.code;
      e.detail = data && data.detail;
      throw e;
    }
    return data;
  }

  function showAlert(kind, msg) {
    const el = $('alert');
    if (!msg) {
      el.className = 'alert hidden';
      el.textContent = '';
      return;
    }
    el.className = `alert ${kind}`;
    el.textContent = msg;
  }

  function appendLog(line) {
    const el = $('log');
    el.textContent += (el.textContent ? '\n' : '') + line;
    el.scrollTop = el.scrollHeight;
  }

  function clearLog() {
    $('log').textContent = '';
    $('steps').textContent = '';
    $('resultBox').className = 'result hidden';
    $('resultBox').textContent = '';
    lastResultDir = null;
  }

  function setNote(el, text, kind = '') {
    el.textContent = text || '';
    el.className = `note ${kind}`.trim();
  }

  function syncPasswordNote() {
    const p = $('adminPassword').value;
    const p2 = $('adminPassword2').value;
    if (!p) return setNote($('passwordNote'), '');
    if (p.length < 12) return setNote($('passwordNote'), 'رمز باید حداقل ۱۲ نویسه باشد.', 'err');
    if (p2 && p !== p2) return setNote($('passwordNote'), 'تکرار رمز یکسان نیست.', 'err');
    return setNote($('passwordNote'), 'طول رمز مناسب است؛ قوانین کامل هنگام ثبت بررسی می‌شود.', 'ok');
  }

  /* ----------------------------- وضعیت و شروع ---------------------------- */

  async function refreshState() {
    const data = await api('/api/state');
    state = data;
    $('versionBadge').textContent = `نسخهٔ بسته: ${data.version}`;
    $('platformBadge').textContent = data.system.platform.isWindows
      ? `ویندوز${data.system.platform.isAdmin ? ' — دسترسی مدیر' : ''}`
      : `حالت آزمایشی (${data.system.platform.name})`;

    const dl = $('installedList');
    dl.textContent = '';
    for (const inst of data.system.installs || []) {
      const opt = document.createElement('option');
      opt.value = inst.installDir;
      opt.label = `${inst.installDir} — نسخه ${inst.version || '?'}`;
      dl.appendChild(opt);
    }
    const first = (data.system.installs || [])[0];
    if (first) {
      if (!$('updateDir').value) $('updateDir').value = first.installDir;
      if (!$('manageDir').value) $('manageDir').value = first.installDir;
    }
    const lan = data.system.lanAddresses || [];
    $('lanInfo').textContent = lan.length
      ? `آدرس‌های فعلی شبکهٔ این کامپیوتر: ${lan.map((a) => a.address).join('، ')}`
      : 'هیچ کارت شبکهٔ فعال IPv4 پیدا نشد.';
  }

  function fillDefaults() {
    if (!state) return;
    const d = state.system.defaults;
    if (!$('installDir').value) $('installDir').value = d.installDir;
    if (!$('dataDir').value) $('dataDir').value = d.dataDir;
    if (!$('tlsDir').value) $('tlsDir').value = d.tlsDir;
    if (!$('port').value) $('port').value = d.port;
    const auto = new Set(['localhost', '127.0.0.1', '::1']);
    $('tlsNames').value = (state.system.suggestedCertNames || []).filter((n) => !auto.has(n)).join('\n');
    $('mgrTlsNames').value = $('tlsNames').value;
  }

  /* ----------------------------- تب‌ها و مراحل ---------------------------- */

  function switchTab(name) {
    for (const btn of document.querySelectorAll('.tab[data-tab]')) {
      btn.classList.toggle('active', btn.dataset.tab === name);
    }
    for (const id of ['install', 'update', 'manage']) {
      $(`tab-${id}`).classList.toggle('active', id === name);
    }
  }

  function showStep(n) {
    currentStep = Math.max(1, Math.min(5, n));
    for (const page of document.querySelectorAll('.step-page')) {
      page.classList.toggle('hidden', Number(page.dataset.page) !== currentStep);
    }
    for (const st of document.querySelectorAll('.stepper .step')) {
      const num = Number(st.dataset.step);
      st.classList.toggle('current', num === currentStep);
      st.classList.toggle('done', num < currentStep);
    }
    $('prevStep').classList.toggle('hidden', currentStep === 1);
    $('nextStep').classList.toggle('hidden', currentStep === 5);
    $('installSubmit').classList.toggle('hidden', currentStep !== 5);
    if (currentStep === 5) renderInstallSummary();
  }

  function validateStep(n) {
    if (n === 1) {
      if (!$('installDir').value.trim()) return 'مسیر نصب را وارد کنید.';
      if (!$('dataDir').value.trim()) return 'مسیر داده را وارد کنید.';
    }
    if (n === 2) {
      if (!$('adminUsername').value.trim()) return 'نام کاربری مدیر را وارد کنید.';
      if ($('adminPassword').value.length < 8) return 'رمز عبور باید حداقل ۸ نویسه باشد (سیاست پیش‌فرض ۱۲ نویسه است).';
      if ($('adminPassword').value !== $('adminPassword2').value) return 'رمز عبور و تکرار آن یکسان نیستند.';
    }
    if (n === 3) {
      const port = Number($('port').value);
      const hp = Number($('httpPort').value || 0);
      if (!Number.isInteger(port) || port < 1 || port > 65535) return 'پورت برنامه باید ۱ تا ۶۵۵۳۵ باشد.';
      if (!Number.isInteger(hp) || hp < 0 || hp > 65535) return 'پورت ریدایرکت HTTP نامعتبر است.';
      if (hp && hp === port) return 'پورت برنامه و پورت ریدایرکت HTTP نباید یکی باشند.';
      if (currentHost() === 'custom') return 'آدرس دلخواه را وارد کنید.';
    }
    if (n === 4 && $('useTls').checked && !$('tlsDir').value.trim()) return 'مسیر گواهی‌ها را وارد کنید.';
    return null;
  }

  function currentHost() {
    const sel = $('hostSelect').value;
    return sel === 'custom' ? $('hostCustom').value.trim() : sel;
  }

  function parseNames(text) {
    return String(text || '')
      .split(/[\n,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }

  function buildInstallParams() {
    const useTls = $('useTls').checked;
    return {
      installDir: $('installDir').value.trim(),
      dataDir: $('dataDir').value.trim(),
      tlsDir: useTls ? $('tlsDir').value.trim() : undefined,
      host: currentHost(),
      port: Number($('port').value),
      httpPort: Number($('httpPort').value || 0),
      adminCidrs: $('adminCidrs').value.trim(),
      seedDemo: $('seedDemo').checked,
      firewall: $('firewall').checked,
      useTls,
      tlsNames: useTls ? parseNames($('tlsNames').value) : [],
      trustCa: useTls && $('trustCa').checked,
      trustScope: $('trustScope').value,
      ackExistingData: $('ackExistingData').checked,
      admin: {
        username: $('adminUsername').value.trim(),
        password: $('adminPassword').value,
        displayName: $('adminDisplayName').value.trim() || 'مدیر سامانه',
      },
    };
  }

  function renderInstallSummary() {
    const p = buildInstallParams();
    const lines = [
      `نسخهٔ بسته: ${state ? state.version : '?'}`,
      `مسیر نصب: ${p.installDir}`,
      `مسیر داده: ${p.dataDir}`,
      `آدرس شنود: ${p.host}:${p.port}${p.httpPort ? ` (ریدایرکت HTTP روی ${p.httpPort})` : ''}`,
      `HTTPS: ${p.useTls ? `فعال — ${p.tlsDir || '(پیش‌فرض)'}` : 'خاموش'}`,
      `نام‌های گواهی: ${p.useTls ? p.tlsNames.join(', ') || 'خودکار' : '-'}`,
      `فایروال: ${p.firewall ? 'فعال (شبکهٔ محلی)' : 'خاموش'}`,
      `اعتماد CA در این کامپیوتر: ${p.useTls && p.trustCa ? (p.trustScope === 'machine' ? 'کل کامپیوتر (UAC)' : 'کاربر جاری') : p.useTls ? 'انجام نمی‌شود (برای Chrome/Edge روی همین کامپیوتر لازم است)' : 'انجام نمی‌شود'}`,
      `حساب مدیر: ${p.admin.username}`,
      `دادهٔ نمونه: ${p.seedDemo ? 'بله' : 'خیر'}`,
      `محدودهٔ IP مدیر: ${p.adminCidrs || 'بدون محدودیت'}`,
    ];
    $('installSummary').textContent = lines.join('\n');
  }

  /* ----------------------------- اجرای کار و نمایش ----------------------- */

  function setBusy(v) {
    busy = v;
    for (const id of ['installSubmit', 'updateBtn', 'manageSubmit', 'rollbackBtn', 'uninstallBtn', 'closeBtn']) {
      $(id).disabled = v;
    }
    for (const btn of document.querySelectorAll('.tab[data-tab]')) btn.disabled = v;
  }

  function renderStep(ev) {
    const box = $('steps');
    let row = box.querySelector(`[data-key="${ev.key}"]`);
    if (!row) {
      row = document.createElement('div');
      row.dataset.key = ev.key;
      const dot = document.createElement('span');
      dot.className = 'dot';
      const label = document.createElement('span');
      label.className = 'label';
      const msg = document.createElement('span');
      msg.className = 'msg';
      row.append(dot, label, msg);
      box.appendChild(row);
    }
    row.className = `runstep ${ev.status || 'start'}`;
    row.querySelector('.label').textContent = ev.label || ev.key;
    let extra = '';
    if (ev.message) extra = ev.message;
    else if (ev.dir) extra = ev.dir;
    else if (ev.status === 'done' && ev.wasRunning === true) extra = 'برنامه متوقف شد';
    else if (ev.status === 'done' && ev.skipped) extra = 'رد شد';
    row.querySelector('.msg').textContent = extra;
  }

  function handleEvent(ev) {
    if (!ev || typeof ev !== 'object') return;
    if (ev.type === 'step') {
      renderStep(ev);
      const parts = [`[${ev.status}] ${ev.label || ev.key}`];
      if (ev.message) parts.push(ev.message);
      if (ev.dir) parts.push(ev.dir);
      appendLog(parts.join(' — '));
    } else if (ev.type === 'log') {
      appendLog(`[${ev.level || 'info'}] ${ev.message || ''}`);
    }
  }

  function downloadCa(installDir) {
    if (!installDir) return;
    showAlert('info', 'در حال دریافت ca.crt…');
    fetch(`/api/ca?installDir=${encodeURIComponent(installDir)}`, { headers: { 'X-Setup-Token': TOKEN } })
      .then(async (res) => {
        if (!res.ok) throw new Error('دریافت فایل CA ناموفق بود.');
        const blob = await res.blob();
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'netwatch-ca.crt';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
        showAlert('ok', 'فایل netwatch-ca.crt دریافت شد. آن را در کلاینت‌ها به‌عنوان مرجع معتبر نصب کنید.');
      })
      .catch((e) => showAlert('error', e.message));
  }

  function showResult(status, result, error) {
    const box = $('resultBox');
    box.textContent = '';
    box.className = `result${status === 'error' ? ' error' : ''}`;
    const title = document.createElement('h3');
    if (status === 'error') {
      title.textContent = 'عملیات ناموفق بود';
      box.appendChild(title);
      const p = document.createElement('p');
      p.textContent = error?.message || 'خطای ناشناخته';
      box.appendChild(p);
      if (error?.code) {
        const c = document.createElement('p');
        c.className = 'help';
        c.textContent = `کد خطا: ${error.code}`;
        box.appendChild(c);
      }
      const rb = error?.rollback;
      if (rb) {
        const rp = document.createElement('p');
        rp.textContent = `بازگشت خودکار: ${rb.ok ? 'موفق' : 'ناموفق'} — ${(rb.steps || []).join('، ')}`;
        box.appendChild(rp);
      }
      const d = error?.detail?.health?.logs;
      if (d) {
        const pre = document.createElement('pre');
        pre.className = 'summary';
        pre.textContent = [d.stdout, d.stderr].filter(Boolean).join('\n');
        box.appendChild(pre);
      }
      return;
    }
    title.textContent = 'عملیات با موفقیت انجام شد';
    box.appendChild(title);
    if (!result) return;
    if (result.fromVersion || result.toVersion) {
      const p = document.createElement('p');
      p.textContent = `نسخه: ${result.fromVersion || '?'} ← ${result.toVersion || result.version || '?'}`;
      box.appendChild(p);
    } else if (result.version) {
      const p = document.createElement('p');
      p.textContent = `نسخه: ${result.version}`;
      box.appendChild(p);
    }
    if (result.backupDir) {
      const p = document.createElement('p');
      p.textContent = `پشتیبان: ${result.backupDir}`;
      box.appendChild(p);
    }
    if (result.urls) {
      const div = document.createElement('div');
      div.className = 'urls';
      div.textContent = [result.urls.localUrl, ...(result.urls.lanUrls || []), result.urls.redirectUrl].filter(Boolean).join('\n');
      box.appendChild(div);
    }
    if (result.tls?.caFingerprint256 || result.caFingerprint256) {
      const p = document.createElement('p');
      p.className = 'help';
      p.textContent = `اثر انگشت SHA-256 گواهی CA: ${result.tls?.caFingerprint256 || result.caFingerprint256}`;
      box.appendChild(p);
    }
    if (result.oldDataDir) {
      const p = document.createElement('p');
      p.textContent = `داده‌ها به مسیر جدید منتقل شدند. پوشهٔ قبلی (${result.oldDataDir}) پاک نشده و پس از اطمینان می‌توانید آن را حذف کنید.`;
      box.appendChild(p);
    }
    if (result.trust && result.trust.ok === false) {
      const p = document.createElement('p');
      p.textContent = `اعتماد CA: ${result.trust.error || result.trust.warning || 'انجام نشد'}`;
      box.appendChild(p);
    }
    if (result.warnings && result.warnings.length) {
      const p = document.createElement('p');
      p.className = 'help';
      p.textContent = `هشدارها: ${result.warnings.join(' | ')}`;
      box.appendChild(p);
    }
    const dir = result.installDir || lastResultDir;
    if (dir) lastResultDir = dir;
    const actions = document.createElement('div');
    actions.className = 'actions';
    if (result.tls?.enabled || result.caFingerprint256) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn small secondary';
      btn.textContent = 'دانلود ca.crt';
      btn.addEventListener('click', () => downloadCa(dir));
      actions.appendChild(btn);
    }
    if (result.urls?.localUrl) {
      const a = document.createElement('a');
      a.className = 'btn small primary';
      a.href = result.urls.localUrl;
      a.target = '_blank';
      a.rel = 'noopener';
      a.textContent = 'بازکردن NetWatch';
      actions.appendChild(a);
    }
    if (actions.childElementCount) box.appendChild(actions);
  }

  async function streamJob(jobId) {
    const res = await fetch(`/api/jobs/${jobId}/stream`, { headers: { 'X-Setup-Token': TOKEN } });
    if (!res.ok || !res.body) throw new Error('دریافت پیشرفت عملیات ناموفق بود.');
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    let endInfo = null;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
      let idx;
      while ((idx = buf.indexOf('\n\n')) >= 0) {
        const frame = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        if (!frame.trim() || frame.startsWith(':')) continue;
        let event = 'message';
        const dataLines = [];
        for (const line of frame.split('\n')) {
          if (line.startsWith('event:')) event = line.slice(6).trim();
          else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
        }
        let data = null;
        try {
          data = JSON.parse(dataLines.join('\n'));
        } catch {
          data = null;
        }
        if (event === 'end') {
          endInfo = data || { status: 'done' };
        } else if (data) {
          handleEvent(data);
        }
      }
    }
    return endInfo;
  }

  async function startJob(type, jobParams) {
    if (busy) {
      showAlert('info', 'یک عملیات دیگر در حال اجراست.');
      return;
    }
    clearLog();
    showAlert('', '');
    setBusy(true);
    try {
      const started = await api('/api/jobs', { method: 'POST', body: { type, params: jobParams } });
      let endInfo = null;
      try {
        endInfo = await streamJob(started.jobId);
      } catch (streamErr) {
        // جایگزین: پرس‌وجوی وضعیت
        appendLog(`[warn] ارتباط زندهٔ پیشرفت قطع شد؛ وضعیت از سرور خوانده می‌شود (${streamErr.message})`);
        for (;;) {
          await new Promise((r) => setTimeout(r, 500));
          const snap = await api(`/api/jobs/${started.jobId}`);
          if (snap.job.status !== 'running') {
            endInfo = { status: snap.job.status, result: snap.job.result, error: snap.job.error };
            break;
          }
        }
      }
      const snap = await api(`/api/jobs/${started.jobId}`);
      const job = snap.job;
      setBusy(false);
      if (job.status === 'done') {
        showAlert('ok', 'عملیات با موفقیت انجام شد.');
        showResult('done', job.result, null);
      } else {
        showAlert('error', job.error?.message || 'عملیات ناموفق بود.');
        showResult('error', null, job.error || endInfo?.error);
      }
      await refreshState().catch(() => {});
      return { status: job.status, result: job.result, error: job.error };
    } catch (e) {
      setBusy(false);
      showAlert('error', e.message);
      appendLog(`[error] ${e.message}`);
      return { status: 'error', error: { message: e.message } };
    }
  }

  /* ----------------------------- رویدادهای نصب --------------------------- */

  $('nextStep').addEventListener('click', () => {
    const err = validateStep(currentStep);
    if (err) return showAlert('error', err);
    showAlert('', '');
    showStep(currentStep + 1);
  });
  $('prevStep').addEventListener('click', () => showStep(currentStep - 1));

  $('installDir').addEventListener('change', () => {
    // اگر مسیرهای داده/گواهی هنوز پیش‌فرض قبلی هستند، همراه مسیر نصب به‌روز شوند
    const dir = $('installDir').value.trim().replace(/[\\/]+$/, '');
    if (!dir) return;
    if (!$('dataDir').dataset.touched) $('dataDir').value = `${dir}/data`;
    if (!$('tlsDir').dataset.touched) $('tlsDir').value = `${dir}/certs`;
  });
  $('dataDir').addEventListener('input', () => ($('dataDir').dataset.touched = '1'));
  $('tlsDir').addEventListener('input', () => ($('tlsDir').dataset.touched = '1'));

  $('checkInstallPaths').addEventListener('click', async () => {
    const installDir = $('installDir').value.trim();
    if (!installDir) return showAlert('error', 'ابتدا مسیر نصب را وارد کنید.');
    try {
      const r = await api('/api/check-paths', {
        method: 'POST',
        body: { installDir, dataDir: $('dataDir').value.trim(), tlsDir: $('tlsDir').value.trim() },
      });
      $('existingDataWrap').classList.toggle('hidden', !r.dbExists);
      if (r.installed) setNote($('installPathNote'), 'در این مسیر NetWatch نصب است؛ برای تغییر نسخه از تب بروزرسانی و برای نصب مجدد از «تعمیر» استفاده کنید.', 'err');
      else if (!r.installDirEmpty) setNote($('installPathNote'), 'پوشهٔ نصب خالی نیست؛ نصب تازه در آن مجاز نیست.', 'err');
      else if (r.dbExists) setNote($('installPathNote'), 'نصب تازه است، ولی در مسیر داده پایگاه‌داده وجود دارد.', '');
      else setNote($('installPathNote'), 'مسیرها آمادهٔ نصب هستند.', 'ok');
    } catch (e) {
      setNote($('installPathNote'), e.message, 'err');
    }
  });

  $('adminPassword').addEventListener('input', syncPasswordNote);
  $('adminPassword2').addEventListener('input', syncPasswordNote);

  $('hostSelect').addEventListener('change', () => {
    $('customHostWrap').classList.toggle('hidden', $('hostSelect').value !== 'custom');
    updateNetworkHint();
  });
  $('hostCustom').addEventListener('input', updateNetworkHint);
  function updateNetworkHint() {
    const host = currentHost();
    if (host && host !== '127.0.0.1' && host !== '0.0.0.0' && host !== 'localhost') {
      setNote($('portNote'), 'برای انتشار در شبکه، HTTPS و قاعدهٔ فایروال را فعال کنید.');
    }
    if (host === '0.0.0.0' && !$('firewall').checked) {
      // فقط راهنما؛ کاربر می‌تواند فایروال را روشن کند
    }
  }

  $('checkPortBtn').addEventListener('click', async () => {
    const host = currentHost() || '127.0.0.1';
    const port = Number($('port').value);
    try {
      const r = await api('/api/check-port', { method: 'POST', body: { host: host === 'custom' ? '127.0.0.1' : host, port } });
      if (r.result.ok) {
        setNote($('portNote'), `پورت ${port} آزاد است.`, 'ok');
      } else {
        let msg = r.result.message || 'پورت در دسترس نیست.';
        if (r.suggestion) {
          msg += ` پیشنهاد: پورت ${r.suggestion} (برای انتخاب کلیک کنید)`;
          $('portNote').dataset.suggestion = String(r.suggestion);
        } else {
          delete $('portNote').dataset.suggestion;
        }
        setNote($('portNote'), msg, 'err');
      }
    } catch (e) {
      setNote($('portNote'), e.message, 'err');
    }
  });
  $('portNote').addEventListener('click', () => {
    const s = $('portNote').dataset.suggestion;
    if (s) {
      $('port').value = s;
      setNote($('portNote'), `پورت ${s} انتخاب شد؛ دوباره بررسی کنید.`, '');
      delete $('portNote').dataset.suggestion;
    }
  });

  $('installForm').addEventListener('submit', (e) => {
    e.preventDefault();
    for (let i = 1; i <= 4; i++) {
      const err = validateStep(i);
      if (err) {
        showStep(i);
        showAlert('error', err);
        return;
      }
    }
    startJob('install', buildInstallParams());
  });

  /* ----------------------------- بروزرسانی ------------------------------- */

  $('updateInspectBtn').addEventListener('click', async () => {
    const installDir = $('updateDir').value.trim();
    if (!installDir) return showAlert('error', 'مسیر نصب فعلی را وارد کنید.');
    try {
      const r = await api('/api/inspect-install', { method: 'POST', body: { installDir } });
      const info = r.result;
      if (!info.installed) {
        setNote($('updateNote'), 'در این مسیر نصب NetWatch پیدا نشد.', 'err');
        $('updateSummary').textContent = '';
        return;
      }
      const isLegacy = info.hasLegacy && !info.hasApp;
      const cfg = info.config;
      $('updateSummary').textContent = [
        `نسخهٔ فعلی: ${info.version || '?'}`,
        `نسخهٔ جدید بسته: ${state.version}`,
        `نوع نصب: ${isLegacy ? 'نصب قدیمی (ارتقا به چیدمان جدید با حفظ داده)' : 'چیدمان جدید'}`,
        cfg ? `آدرس: ${cfg.host}:${cfg.port} | HTTPS: ${cfg.useTls ? 'فعال' : 'خاموش'}` : 'تنظیمات: پس از ارتقا ساخته می‌شود',
        cfg ? `داده: ${cfg.dataDir}` : `داده: ${info.dataDir}`,
        cfg?.tlsDir ? `گواهی‌ها: ${cfg.tlsDir}` : '',
      ]
        .filter(Boolean)
        .join('\n');
      setNote($('updateNote'), 'نصب برای بروزرسانی آماده است.', 'ok');
      lastResultDir = installDir;
    } catch (e) {
      setNote($('updateNote'), e.message, 'err');
    }
  });

  $('updateBtn').addEventListener('click', () => {
    const installDir = $('updateDir').value.trim();
    if (!installDir) return showAlert('error', 'مسیر نصب فعلی را وارد کنید.');
    lastResultDir = installDir;
    startJob('update', { installDir });
  });

  /* ----------------------------- تنظیمات -------------------------------- */

  $('manageInspectBtn').addEventListener('click', async () => {
    const installDir = $('manageDir').value.trim();
    if (!installDir) return showAlert('error', 'مسیر نصب را وارد کنید.');
    try {
      const r = await api('/api/inspect-install', { method: 'POST', body: { installDir } });
      const info = r.result;
      if (!info.installed || !info.config) {
        setNote($('manageNote'), 'نصب دارای فایل تنظیمات پیدا نشد (نصب‌های قدیمی ابتدا باید یک‌بار بروزرسانی شوند).', 'err');
        return;
      }
      manageInfo = info;
      lastResultDir = installDir;
      const c = info.config;
      $('mgrHost').value = c.host;
      $('mgrPort').value = c.port;
      $('mgrHttpPort').value = c.httpPort || 0;
      $('mgrAdminCidrs').value = c.adminCidrs || '';
      $('mgrDataDir').value = c.dataDir;
      $('mgrTlsDir').value = c.tlsDir || '';
      $('mgrUseTls').checked = Boolean(c.useTls);
      $('mgrFirewall').checked = Boolean(info.meta?.firewall);
      $('mgrRenewTls').checked = false;
      $('mgrNewCa').checked = false;
      $('mgrTrust').value = '';
      $('mgrAdminPassword').value = '';
      $('mgrTlsNames').value = (state?.system?.suggestedCertNames || [])
        .filter((n) => !['localhost', '127.0.0.1', '::1'].includes(n))
        .join('\n');
      setNote(
        $('manageNote'),
        `نسخهٔ ${info.version || '?'} — ${c.useTls ? 'HTTPS فعال' : 'HTTPS خاموش'}${info.tls?.caFingerprint256 ? ` — CA: ${info.tls.caFingerprint256.slice(0, 23)}…` : ''}`,
        'ok'
      );
    } catch (e) {
      setNote($('manageNote'), e.message, 'err');
    }
  });

  $('manageForm').addEventListener('submit', (e) => {
    e.preventDefault();
    if (!manageInfo) return showAlert('error', 'ابتدا با دکمهٔ «بارگذاری تنظیمات» نصب را بخوانید.');
    const installDir = $('manageDir').value.trim();
    const c = manageInfo.config;
    const useTls = $('mgrUseTls').checked;
    const host = $('mgrHost').value.trim();
    const changes = {
      host,
      port: Number($('mgrPort').value),
      httpPort: Number($('mgrHttpPort').value || 0),
      adminCidrs: $('mgrAdminCidrs').value.trim(),
      dataDir: $('mgrDataDir').value.trim(),
      tlsDir: $('mgrTlsDir').value.trim(),
      useTls,
      firewall: $('mgrFirewall').checked,
    };
    if (useTls && ($('mgrRenewTls').checked || $('mgrNewCa').checked || host !== c.host)) {
      changes.tlsNames = parseNames($('mgrTlsNames').value);
    }
    if ($('mgrRenewTls').checked) changes.renewTls = true;
    if ($('mgrNewCa').checked) changes.newCa = true;
    const trust = $('mgrTrust').value;
    if (trust === 'add-user') changes.trustCa = 'user';
    else if (trust === 'add-machine') changes.trustCa = 'machine';
    else if (trust === 'remove-user') changes.removeTrustCa = 'user';
    else if (trust === 'remove-machine') changes.removeTrustCa = 'machine';
    const pw = $('mgrAdminPassword').value;
    if (pw) {
      changes.adminUsername = $('mgrAdminUser').value.trim() || 'admin';
      changes.adminPassword = pw;
    }
    lastResultDir = installDir;
    startJob('reconfigure', { installDir, changes }).then((r) => {
      if (r.status === 'done') {
        // تنظیمات تازه را دوباره بارگذاری کن
        $('mgrAdminPassword').value = '';
        $('manageInspectBtn').click();
      }
    });
  });

  $('manageCaBtn').addEventListener('click', () => {
    const dir = $('manageDir').value.trim() || $('updateDir').value.trim() || lastResultDir;
    downloadCa(dir);
  });

  $('rollbackBtn').addEventListener('click', () => {
    const installDir = $('manageDir').value.trim();
    if (!installDir) return showAlert('error', 'مسیر نصب را وارد کنید.');
    if (!window.confirm('برنامه به نسخهٔ قبلی برگردد؟ ابتدا از وضعیت فعلی پشتیبان گرفته می‌شود.')) return;
    lastResultDir = installDir;
    startJob('rollback', { installDir });
  });

  $('uninstallBtn').addEventListener('click', () => {
    const installDir = $('manageDir').value.trim();
    if (!installDir) return showAlert('error', 'مسیر نصب را وارد کنید.');
    if (!$('uninstallConfirm').checked) return showAlert('error', 'کادر تأیید حذف را بزنید.');
    const removeData = $('uninstallData').checked;
    if (removeData && !window.confirm('داده‌های برنامه (پایگاه‌داده، پشتیبان‌ها و گواهی‌ها) هم حذف شوند؟ این کار برگشت‌پذیر نیست.')) return;
    lastResultDir = installDir;
    startJob('uninstall', {
      installDir,
      removeData,
      confirm: true,
      confirmRemoveData: removeData,
    });
  });

  $('closeBtn').addEventListener('click', async () => {
    try {
      await api('/api/shutdown', { method: 'POST' });
      showAlert('info', 'ویزارد بسته شد. این تب را می‌توانید ببندید.');
      document.querySelectorAll('button, input, select, textarea').forEach((el) => (el.disabled = true));
    } catch (e) {
      showAlert('error', e.message);
    }
  });

  $('clearLogBtn').addEventListener('click', clearLog);

  for (const tab of document.querySelectorAll('.tab[data-tab]')) {
    tab.addEventListener('click', () => switchTab(tab.dataset.tab));
  }

  /* ----------------------------- شروع برنامه ---------------------------- */

  (async function init() {
    if (!TOKEN) {
      showAlert('error', 'توکن ویزارد در آدرس وجود ندارد. ویزارد را از فایل NetWatchSetup.cmd دوباره اجرا کنید.');
      return;
    }
    try {
      await refreshState();
      fillDefaults();
      showStep(1);
      const installed = state.system.installs || [];
      if (installed.length) {
        $('updateDir').value = installed[0].installDir;
        $('manageDir').value = installed[0].installDir;
        showAlert('info', `نصب موجود پیدا شد: ${installed[0].installDir} (نسخهٔ ${installed[0].version || '?'}). برای ارتقا از تب بروزرسانی استفاده کنید.`);
      }
    } catch (e) {
      showAlert('error', e.message);
    }
  })();
})();
