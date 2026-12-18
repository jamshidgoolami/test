import React, { useEffect, useState } from 'react';
import ReactDOM from 'react-dom/client';
import '@fontsource/vazirmatn/400.css';
import '@fontsource/vazirmatn/500.css';
import '@fontsource/vazirmatn/600.css';
import '@fontsource/vazirmatn/700.css';
import '../index.css';
import { HashRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { Home, Monitor, Moon, Network, Sun } from 'lucide-react';
import Switches from '../pages/Switches';
import SwitchDetail from '../pages/SwitchDetail';

/*
 * صفحهٔ آزمایشی طراحی ماژول سوییچ.
 * ----------------------------------------------------------------
 * این فایل بخشی از باندل تولیدی نیست (در `vite build` ورودی ندارد): فقط برای
 * دیدن دو صفحهٔ فهرست و جزئیات بدون Sidebar و بدون ورود. برخلاف نسخهٔ اول،
 * دادهٔ نمایشی ندارد و همان صفحات واقعی را رندر می‌کند، پس **بک‌اند لازم است**.
 */

const THEME_KEY = 'nw.design.theme';

function useDarkMode() {
  const [dark, setDark] = useState(() => {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved) return saved === 'dark';
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    localStorage.setItem(THEME_KEY, dark ? 'dark' : 'light');
  }, [dark]);

  return [dark, setDark] as const;
}

function DesignChrome() {
  const [dark, setDark] = useDarkMode();
  const navigate = useNavigate();
  const location = useLocation();
  const isDetail = location.pathname.startsWith('/switches/');

  return (
    <div className="min-h-screen text-ink-800">
      <div className="sticky top-0 z-30 mb-4 border-b border-ink-200/70 bg-surface/85 backdrop-blur">
        <div className="mx-auto flex max-w-[1500px] flex-wrap items-center gap-3 px-4 py-2.5">
          <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-ink-700">
            <Network size={15} className="text-accent" /> آزمایشگاه طراحی — پایش سوییچ
          </span>
          <span className="chip border-sun-200 bg-sun-50 text-warning">دادهٔ واقعی · بک‌اند لازم است</span>
          <div className="ms-auto flex items-center gap-1.5">
            <button
              type="button"
              className="btn-ghost btn-xs"
              onClick={() => navigate('/switches')}
              aria-pressed={!isDetail}
            >
              <Home size={13} /> فهرست سوییچ‌ها
            </button>
            <button
              type="button"
              className="btn-ghost btn-xs"
              onClick={() => navigate('/switches/7')}
              aria-pressed={isDetail}
            >
              نمونهٔ سوییچ خطادار
            </button>
            <span className="mx-1 h-5 w-px bg-ink-200" aria-hidden />
            <button
              type="button"
              className="btn-ghost btn-xs"
              onClick={() => setDark(!dark)}
              title="تعویض تم"
              aria-label="تعویض تم"
            >
              {dark ? <Sun size={14} /> : <Moon size={14} />}
              {dark ? 'روشن' : 'تاریک'}
            </button>
            <span className="hidden items-center gap-1 text-[10.5px] text-ink-400 sm:inline-flex">
              <Monitor size={12} /> ۲۰ سوییچ
            </span>
          </div>
        </div>
      </div>
      <main className="mx-auto max-w-[1500px] px-4 pb-16">
        <Routes>
          <Route path="/switches" element={<Switches />} />
          <Route path="/switches/:id" element={<SwitchDetail />} />
          <Route path="*" element={<Switches />} />
        </Routes>
      </main>
    </div>
  );
}

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <HashRouter>
      <DesignChrome />
    </HashRouter>
  </React.StrictMode>
);
