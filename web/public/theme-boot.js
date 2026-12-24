/*
 * اعمال تم پیش از رسم صفحه.
 *
 * این فایل بیرون از بستهٔ React و پیش از استایل‌ها اجرا می‌شود تا اگر کاربر تم
 * تاریک را انتخاب کرده باشد، لحظهٔ بارگذاری صفحه سفید/روشن دیده نشود. منطق آن
 * عیناً همان `web/src/lib/theme.tsx` است؛ اسکریپت درون‌خطی به‌دلیل CSP
 * (`script-src 'self'`) مجاز نیست، بنابراین یک فایل مستقل است.
 *
 * این اسکریپت کلاسیک (ES5) در مرورگرهای قدیمی هم اجرا می‌شود و اگر برنامهٔ
 * اصلی بارگذاری نشود، به‌جای چرخش بی‌پایان، پیام راهنما نشان می‌دهد.
 */
(function () {
  try {
    var saved = localStorage.getItem('nw.theme');
    var dark =
      saved === 'dark' ||
      ((!saved || saved === 'system') && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
    var root = document.documentElement;
    root.classList.toggle('dark', dark);
    root.dataset.theme = dark ? 'dark' : 'light';
    root.style.colorScheme = dark ? 'dark' : 'light';
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', dark ? '#090d14' : '#f6f8fb');
  } catch (error) {
    /* دسترسی به حافظهٔ مرورگر ممکن نیست؛ تم پیش‌فرض سیستم اعمال می‌شود */
  }

  var problemText = '';
  var problemStopsSpinner = false;
  var problemShown = false;

  function applyProblem() {
    if (!problemText || problemShown) return;
    var root = document.getElementById('root');
    if (!root) return;
    var boot = root.querySelector('.boot');
    if (!boot) {
      // React سوار شده است؛ نیازی به پیام نیست.
      problemText = '';
      return;
    }
    var p = boot.querySelector('p');
    if (p) {
      p.textContent = problemText;
      p.style.maxWidth = '620px';
      p.style.padding = '0 24px';
      p.style.textAlign = 'center';
      p.style.lineHeight = '2';
      p.style.fontSize = '14px';
    }
    if (problemStopsSpinner) {
      var ring = boot.querySelector('.boot-ring');
      if (ring) ring.style.display = 'none';
    }
    problemShown = true;
  }

  function showProblem(text, stopSpinner) {
    problemText = text;
    problemStopsSpinner = Boolean(stopSpinner);
    applyProblem();
  }

  function onReady() {
    applyProblem();
    if (problemText) return;
    if (!('noModule' in HTMLScriptElement.prototype)) {
      showProblem(
        'مرورگر شما از NetWatch پشتیبانی نمی‌کند. لطفاً از نسخهٔ جدید Chrome، Edge یا Firefox استفاده کنید.',
        true
      );
    }
  }

  var TRUST_HINT =
    'برنامه بارگذاری نشد. اگر هشدار گواهی HTTPS را رد کرده‌اید، فایل ca.crt را در این کامپیوتر نصب کنید. ' +
    'همچنین از نسخهٔ جدید Chrome، Edge یا Firefox استفاده کنید و صفحه را با Ctrl+F5 تازه کنید. ' +
    'جزئیات خطا در Console مرورگر (F12) است.';

  // خطای بارگذاری فایل اصلی برنامه (EChunk/ESM) پیش از پایان DOM هم رخ می‌دهد،
  // پس شنونده را همین‌جا و در فاز Capture نصب می‌کنیم.
  window.addEventListener(
    'error',
    function (event) {
      var target = event && event.target;
      if (!target || target.tagName !== 'SCRIPT') return;
      var src = target.getAttribute('src') || '';
      if (target.type === 'module' || src.indexOf('/assets/') !== -1) {
        showProblem(TRUST_HINT, true);
      }
    },
    true
  );

  // اگر هیچ خطای صریحی گزارش نشد ولی برنامه در زمان معقول سوار نشد (مثلاً
  // مرورگر قدیمی یا فایل کش‌شدهٔ ناموجود)، راهنما را نشان بده.
  window.setTimeout(function () {
    var root = document.getElementById('root');
    if (!root || !root.querySelector('.boot') || problemShown) return;
    showProblem(TRUST_HINT + ' اگر تازه نسخه را بروزرسانی کرده‌اید، یک بار Ctrl+F5 بزنید.', false);
  }, 15000);

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', onReady);
  else onReady();
})();
