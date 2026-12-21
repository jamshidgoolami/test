import { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import '@fontsource-variable/vazirmatn';
import '@fontsource-variable/inter';
import '@fontsource-variable/jetbrains-mono';
import '@/features/notes/notes.css';
import { AppShell } from '@/features/notes/components/app/AppShell';
import { apiFetch, errorMessage } from '@/features/notes/lib/api-client';
import { useWorkspaceStore } from '@/features/notes/stores/workspace-store';
import type { WorkspaceSnapshotDTO } from '@/features/notes/lib/types';
import { useDisplay } from '@/lib/display';

/**
 * ماژول یادداشت‌ها (نگار) داخل مرکز پایش شبکه.
 * داده از /api/negar/bootstrap خوانده می‌شود و پایگاه‌دادهٔ آن PGlite
 * (PostgreSQL درون‌پردازشی) در data/notes-pg است.
 */
export default function Notes() {
  const [data, setData] = useState<WorkspaceSnapshotDTO | null>(() => useWorkspaceStore.getState().snapshot);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(!data);
  const embedRef = useRef<HTMLDivElement>(null);
  const [embedHeight, setEmbedHeight] = useState<number | null>(null);
  const { density, present } = useDisplay();

  // ارتفاع کادر یادداشت‌ها از ابعاد واقعی پنجره و فاصلهٔ بالای آن محاسبه می‌شود
  // تا کادر تا پایین صفحه کشیده شود و فضای خالی زیر آن نماند.
  useEffect(() => {
    if (!data) return;
    const measure = () => {
      const element = embedRef.current;
      if (!element) return;
      const main = element.closest('main');
      const bottomPad = main ? Number.parseFloat(getComputedStyle(main).paddingBottom) || 0 : 0;
      const top = element.getBoundingClientRect().top;
      const next = Math.max(460, Math.floor(window.innerHeight - top - bottomPad - 2));
      setEmbedHeight((current) => (current === next ? current : next));
    };
    measure();
    const settle = window.setTimeout(measure, 150);
    window.addEventListener('resize', measure);
    return () => {
      window.clearTimeout(settle);
      window.removeEventListener('resize', measure);
    };
  }, [data, density, present]);

  const load = useCallback(async () => {
    setError(null);
    setLoading((value) => value || !useWorkspaceStore.getState().snapshot);
    try {
      const snapshot = await apiFetch<WorkspaceSnapshotDTO>('/api/bootstrap');
      useWorkspaceStore.getState().hydrate(snapshot);
      setData(snapshot);
    } catch (err) {
      setError(errorMessage(err, useWorkspaceStore.getState().snapshot?.settings.locale ?? 'fa'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (!data) {
    return (
      <div className="card grid min-h-[420px] place-items-center p-8 text-center">
        {loading ? (
          <div className="space-y-3">
            <div className="skeleton mx-auto h-10 w-10 rounded-2xl" />
            <p className="text-sm text-ink-500">در حال بارگذاری یادداشت‌ها…</p>
          </div>
        ) : (
          <div className="max-w-sm space-y-3">
            <p className="text-sm font-medium text-ink-800">بارگذاری یادداشت‌ها ناموفق بود.</p>
            {error ? <p className="text-xs text-ink-500">{error}</p> : null}
            <button type="button" className="btn-primary btn-xs mx-auto" onClick={() => void load()}>
              <RefreshCw size={14} />
              تلاش دوباره
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      ref={embedRef}
      className="notes-embed ngr"
      dir="auto"
      style={embedHeight ? { height: embedHeight } : undefined}
    >
      <AppShell initialData={data} />
    </div>
  );
}
