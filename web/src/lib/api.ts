import type {
  Alert,
  AlertRule,
  AppHealthData,
  AppSettings,
  AuthUser,
  BackupStatus,
  Credential,
  CredentialCheckup,
  CredentialImportResult,
  CredentialInput,
  CredentialList,
  CredentialReveal,
  CredentialSummary,
  DashboardData,
  Device,
  DeviceAttachment,
  DocsLibrary,
  DeviceTemplate,
  DeviceType,
  DiagramAttachment,
  DiagramConnectionKind,
  DiagramDetail,
  DiagramEdge,
  DiagramGraph,
  DiagramLinkSide,
  DiagramNode,
  DiagramSummary,
  EngineStatus,
  FlapsData,
  GeneratedSecret,
  Group,
  InstallationReport,
  InventoryStats,
  MttrReport,
  MaintenanceRecord,
  MapLayer,
  MapPlace,
  MapMarker,
  MarkerType,
  OutageTimelineData,
  Paged,
  PasswordGeneratorOptions,
  ReportData,
  RetentionStatus,
  Series,
  ServerDetail,
  ServerInput,
  ServerList,
  ServerMutationResult,
  ServerSensorSeries,
  ServerSeries,
  Site,
  SwitchDetail,
  SwitchDiagnoseResult,
  SwitchInput,
  SwitchList,
  SwitchSeries,
  SwitchSummary,
  SimultaneousData,
  StatusData,
  Tag,
  TemplateField,
  TopOutageDevice,
} from './types';

const BASE = '/api';

/** هیچ درخواستی بدون مهلت باقی نمی‌ماند. */
export const DEFAULT_TIMEOUT_MS = 30000;
/** بارگذاری/ورود فایل و تولید خروجی حجیم مهلت بیشتری دارد، اما باز هم محدود است. */
export const UPLOAD_TIMEOUT_MS = 120000;
/**
 * بارگذاری MBTiles سقف زمانی کل ندارد (فایل چند گیگابایتی روی شبکهٔ کند ساعت‌ها
 * طول می‌کشد)؛ فقط اگر جریان داده این مدت بی‌حرکت بماند، انتقال لغو می‌شود.
 */
export const UPLOAD_STALL_TIMEOUT_MS = 120000;
/** مهلت پردازش سمت سرور پس از پایان انتقال (باز کردن فایل و شمارش کاشی). */
export const UPLOAD_PROCESS_TIMEOUT_MS = 300000;

export interface UploadOptions {
  /** پیشرفت انتقال؛ total اگر مرورگر حجم را نداند صفر است. */
  onProgress?: (loaded: number, total: number) => void;
  signal?: AbortSignal;
}
/**
 * عملیات سنگین و قابل‌پیشگیری (گزارش، پشتیبان، ذخیرهٔ دیاگرام بزرگ) که
 * ممکن است روی پایگاه‌دادهٔ بزرگ ده‌ها ثانیه طول بکشند. مهلت ۱۵ ثانیه‌ای
 * پیشین باعث می‌شد کلاینت درخواست را لغو کند و کاربر دوباره عملیات را شروع
 * کند؛ همین تکرار، بار را چند برابر می‌کرد.
 */
export const LONG_TIMEOUT_MS = 180000;

export class ApiError extends Error {
  status: number;
  code: 'HTTP' | 'TIMEOUT' | 'NETWORK' | 'ABORTED' | 'INVALID_RESPONSE';
  aborted: boolean;
  /** بدنهٔ خطای سرور (مثلاً `code: 'stale'` و نسخهٔ فعلی رکورد) */
  details: Record<string, unknown> | null;
  constructor(
    message: string,
    status = 0,
    options: { code?: ApiError['code']; aborted?: boolean; details?: Record<string, unknown> | null } = {}
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = options.code ?? 'HTTP';
    this.aborted = options.aborted ?? false;
    this.details = options.details ?? null;
  }
}

/** خطای لغو عمدی (تغییر صفحه/فیلتر یا Unmount) — نباید به کاربر نمایش داده شود */
export function isAbortError(error: unknown): boolean {
  return error instanceof ApiError ? error.aborted : (error as { name?: string } | null)?.name === 'AbortError';
}

/** توکن CSRF از کوکی خوانده می‌شود (کوکی عمداً HttpOnly نیست) */
function csrfToken(): string {
  if (typeof document === 'undefined') return '';
  const match = document.cookie.match(/(?:^|;\s*)nw_csrf=([^;]+)/);
  return match ? decodeURIComponent(match[1]) : '';
}

export interface RequestOptions extends RequestInit {
  /** مهلت این درخواست به میلی‌ثانیه (پیش‌فرض: ۱۵ ثانیه، فایل: ۱۲۰ ثانیه) */
  timeoutMs?: number;
}

export interface PasswordPolicy {
  minLength: number;
  maxLength?: number;
  requireComplexity?: boolean;
  rules?: string[];
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * تنها نقطهٔ ورود به API.
 *
 * • هر درخواست مهلت مشخص دارد و پس از آن واقعاً لغو می‌شود.
 * • Signal بیرونی (تغییر فیلتر/Unmount) به همان AbortController وصل می‌شود.
 * • خطای شبکه، مهلت، پاسخ غیر JSON و خطای HTTP همه به ApiError یکسان تبدیل
 *   می‌شوند تا صفحه‌ها یک نوع خطا را نمایش دهند.
 */
async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { timeoutMs, signal: externalSignal, ...init } = options;
  const method = (init.method || 'GET').toUpperCase();
  const headers = new Headers(init.headers || undefined);
  if (!(init.body instanceof FormData) && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  // CSRF double-submit: هدر باید با کوکی و با مقدار نشست بخواند.
  if (method !== 'GET' && method !== 'HEAD' && path !== '/auth/login' && path !== '/auth/setup') {
    headers.set('X-CSRF-Token', csrfToken());
  }

  const limit = timeoutMs ?? (init.body instanceof FormData ? UPLOAD_TIMEOUT_MS : DEFAULT_TIMEOUT_MS);
  const controller = new AbortController();
  let timedOut = false;
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      throw new ApiError('درخواست لغو شد.', 0, { code: 'ABORTED', aborted: true });
    }
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }
  // مهلت ۰ یعنی «بدون سقف کل»؛ فقط برای انتقال‌هایی به کار می‌رود که خودشان
  // نگهبان بی‌فعالیتی دارند.
  const timer =
    limit > 0
      ? setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, Math.max(1, limit))
      : null;

  try {
    const res = await fetch(`${BASE}${path}`, { ...init, method, headers, signal: controller.signal });
    const type = res.headers.get('content-type') || '';
    if (res.status === 401 && path !== '/auth/login' && path !== '/auth/me' && path !== '/auth/setup') {
      // نشست منقضی شده است؛ لایهٔ احراز هویت صفحهٔ ورود را نشان می‌دهد
      if (typeof window !== 'undefined') window.dispatchEvent(new Event('nw:unauthorized'));
    }
    // بدنه فقط یک‌بار خوانده می‌شود (پیش‌تر برای خطا و موفقیت دو مسیر جدا بود)
    const text = await res.text();
    const data = text ? parseJson(text) : undefined;

    if (!res.ok) {
      const apiMessage =
        data && typeof data === 'object' && typeof (data as { error?: unknown }).error === 'string'
          ? (data as { error: string }).error
          : `خطای ${res.status}`;
      throw new ApiError(apiMessage, res.status, {
        code: 'HTTP',
        details: data && typeof data === 'object' ? (data as Record<string, unknown>) : null,
      });
    }
    if (res.status === 204 || text === '') return undefined as T;
    if (type.includes('application/json')) {
      if (data === undefined) {
        throw new ApiError('پاسخ سرور JSON معتبر نبود. دوباره تلاش کنید.', res.status, { code: 'INVALID_RESPONSE' });
      }
      return data as T;
    }
    throw new ApiError('پاسخ سرور با قالب مورد انتظار هم‌خوانی ندارد.', res.status, { code: 'INVALID_RESPONSE' });
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (timedOut) {
      throw new ApiError(`پاسخ سرور در ${Math.round(limit / 1000)} ثانیه دریافت نشد. دوباره تلاش کنید.`, 0, { code: 'TIMEOUT' });
    }
    if (externalSignal?.aborted || (error as { name?: string } | null)?.name === 'AbortError') {
      throw new ApiError('درخواست لغو شد.', 0, { code: 'ABORTED', aborted: true });
    }
    throw new ApiError('ارتباط با سرور برقرار نشد. اتصال شبکه را بررسی کنید.', 0, { code: 'NETWORK' });
  } finally {
    if (timer) clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

/**
 * بارگذاری فایل با نمایش پیشرفت.
 *
 * از XMLHttpRequest استفاده می‌شود چون fetch پیشرفت آپلود را گزارش نمی‌کند.
 * مهلت کل ندارد: نقشهٔ MBTiles چهل گیگابایتی روی شبکهٔ کند ساعت‌ها طول می‌کشد و
 * همان مهلت ۱۲۰ ثانیه‌ای، بارگذاری را وسط کار قطع می‌کرد. در عوض دو نگهبان
 * دارد: بی‌فعالیتی انتقال و مهلت پردازش سرور. خطاها همان ApiError بقیهٔ
 * درخواست‌ها هستند تا صفحه‌ها یک نوع خطا ببینند.
 */
function uploadFile<T>(path: string, body: FormData, { onProgress, signal }: UploadOptions = {}): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const abortError = () => reject(new ApiError('درخواست لغو شد.', 0, { code: 'ABORTED', aborted: true }));
    if (signal?.aborted) {
      abortError();
      return;
    }
    const xhr = new XMLHttpRequest();
    let timer: ReturnType<typeof setTimeout> | null = null;
    let timedOut = false;
    let phase: 'upload' | 'process' = 'upload';
    const stop = () => {
      if (timer) clearTimeout(timer);
      timer = null;
    };
    const arm = (ms: number) => {
      stop();
      timer = setTimeout(() => {
        timedOut = true;
        xhr.abort();
      }, ms);
    };
    const onAbort = () => xhr.abort();
    const detach = () => {
      stop();
      signal?.removeEventListener('abort', onAbort);
    };
    const fail = (message: string, code: ApiError['code'], status = 0, details: Record<string, unknown> | null = null) =>
      reject(new ApiError(message, status, { code, details }));

    xhr.open('POST', `${BASE}${path}`);
    xhr.setRequestHeader('X-CSRF-Token', csrfToken());
    // تا وقتی بایت تازه می‌رسد انتقال ادامه دارد؛ پس از پایان انتقال، سرور فایل
    // را باز و اعتبارسنجی می‌کند و همان‌جا مهلت پردازش اعمال می‌شود.
    xhr.upload.onprogress = (event) => {
      arm(UPLOAD_STALL_TIMEOUT_MS);
      if (event.lengthComputable) onProgress?.(event.loaded, event.total);
    };
    xhr.upload.onload = () => {
      phase = 'process';
      arm(UPLOAD_PROCESS_TIMEOUT_MS);
    };
    xhr.onload = () => {
      detach();
      if (xhr.status === 401 && typeof window !== 'undefined') window.dispatchEvent(new Event('nw:unauthorized'));
      const data = parseJson(xhr.responseText || '');
      if (xhr.status >= 200 && xhr.status < 300) {
        if (data === undefined) {
          fail('پاسخ سرور JSON معتبر نبود. دوباره تلاش کنید.', 'INVALID_RESPONSE', xhr.status);
          return;
        }
        resolve(data as T);
        return;
      }
      const message =
        data && typeof data === 'object' && typeof (data as { error?: unknown }).error === 'string'
          ? (data as { error: string }).error
          : `خطای ${xhr.status}`;
      fail(message, 'HTTP', xhr.status, data && typeof data === 'object' ? (data as Record<string, unknown>) : null);
    };
    xhr.onerror = () => {
      detach();
      fail('ارتباط با سرور برقرار نشد. اتصال شبکه را بررسی کنید.', 'NETWORK');
    };
    xhr.onabort = () => {
      detach();
      if (timedOut) {
        fail(
          phase === 'upload'
            ? `انتقال فایل بیش از ${Math.round(UPLOAD_STALL_TIMEOUT_MS / 1000)} ثانیه بی‌حرکت ماند. اتصال شبکه را بررسی کنید.`
            : 'پردازش فایل در سرور بیش از حد طول کشید. دوباره تلاش کنید.',
          'TIMEOUT'
        );
        return;
      }
      abortError();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    arm(UPLOAD_STALL_TIMEOUT_MS);
    xhr.send(body);
  });
}

export function qs(params: Record<string, string | number | boolean | undefined | null> = {}): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '') continue;
    sp.set(k, String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : '';
}

export function downloadUrl(path: string, params: Record<string, string | number | undefined> = {}) {
  return `${BASE}${path}${qs(params)}`;
}

export const api = {
  /* ---------------- احراز هویت ---------------- */
  me: () => request<{ user: AuthUser }>('/auth/me'),
  login: (username: string, password: string) =>
    request<{ user: AuthUser }>('/auth/login', { method: 'POST', body: JSON.stringify({ username, password }) }),
  setupStatus: (signal?: AbortSignal) =>
    request<{ required: boolean; passwordPolicy: PasswordPolicy }>('/auth/setup', { signal }),
  setupAdmin: (body: { username: string; password: string; confirmPassword: string }) =>
    request<{ user: AuthUser }>('/auth/setup', { method: 'POST', body: JSON.stringify(body) }),
  logout: () => request<{ ok: boolean }>('/auth/logout', { method: 'POST', body: '{}' }),
  users: (signal?: AbortSignal) =>
    request<{
      items: AuthUser[];
      roles: { value: string; label: string }[];
      passwordPolicy: PasswordPolicy;
    }>('/auth/users', { signal }),
  createUser: (body: {
    username: string;
    password: string;
    role: 'admin' | 'operator' | 'viewer';
    displayName?: string;
    extraPermissions?: string[];
  }) =>
    request<AuthUser>('/auth/users', { method: 'POST', body: JSON.stringify(body) }),
  updateUser: (id: number, body: Record<string, unknown>) =>
    request<AuthUser>(`/auth/users/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteUser: (id: number) => request<{ deleted: number }>(`/auth/users/${id}`, { method: 'DELETE' }),
  unlockUser: (id: number) => request<AuthUser>(`/auth/users/${id}/unlock`, { method: 'POST', body: '{}' }),

  /* ---------------- داشبورد ---------------- */
  dashboard: (signal?: AbortSignal) => request<DashboardData>('/dashboard/summary', { signal }),

  /** وضعیت مستقل سرور، موتور، تجهیزات و سلامت برنامه برای نوار وضعیت و داشبورد */
  status: (signal?: AbortSignal) => request<StatusData>('/status', { signal }),

  /** سنجه‌های منابع خود برنامه (CPU/RAM/Heap/ELD/DB/SSE/صف) + تاریخچهٔ نمودار */
  appHealth: (signal?: AbortSignal) => request<AppHealthData>('/system/app-health', { signal }),

  /* ---------------- پایش سرورها ---------------- */
  /* ---------------- سوییچ‌ها ---------------- */
  switches: (signal?: AbortSignal) => request<SwitchList>('/switches', { signal }),
  switchDetail: (id: number, signal?: AbortSignal) => request<SwitchDetail>(`/switches/${id}`, { signal }),
  switchSeries: (id: number, range = '1h', signal?: AbortSignal) =>
    request<SwitchSeries>(`/switches/${id}/series?range=${encodeURIComponent(range)}`, { signal }),
  createSwitch: (body: SwitchInput) =>
    request<SwitchSummary>('/switches', { method: 'POST', body: JSON.stringify(body) }),
  updateSwitch: (id: number, body: Partial<SwitchInput>) =>
    request<SwitchSummary>(`/switches/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteSwitch: (id: number) => request<void>(`/switches/${id}`, { method: 'DELETE' }),
  testSwitch: (body: Partial<SwitchInput>) =>
    request<SwitchDiagnoseResult>('/switches/test', {
      method: 'POST',
      body: JSON.stringify(body),
      timeoutMs: LONG_TIMEOUT_MS,
    }),
  testSavedSwitch: (id: number) =>
    request<SwitchDiagnoseResult>(`/switches/${id}/test`, {
      method: 'POST',
      body: '{}',
      timeoutMs: LONG_TIMEOUT_MS,
    }),
  collectSwitch: (id: number) =>
    request<{ ok: boolean; durationMs: number; detail: SwitchDetail }>(`/switches/${id}/collect`, {
      method: 'POST',
      body: '{}',
      timeoutMs: LONG_TIMEOUT_MS,
    }),
  setSwitchPortWatch: (id: number, ifIndex: number, watch: boolean) =>
    request<{ ok: boolean }>(`/switches/${id}/ports/${ifIndex}/watch`, {
      method: 'PATCH',
      body: JSON.stringify({ watch }),
    }),

  servers: (signal?: AbortSignal) => request<ServerList>('/servers', { signal }),
  server: (id: number, signal?: AbortSignal) => request<ServerDetail>(`/servers/${id}`, { signal }),
  createServer: (body: ServerInput) =>
    request<ServerMutationResult>('/servers', { method: 'POST', body: JSON.stringify(body) }),
  updateServer: (id: number, body: ServerInput) =>
    request<ServerMutationResult>(`/servers/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteServer: (id: number) => request<void>(`/servers/${id}`, { method: 'DELETE' }),
  rotateServerAgentToken: (id: number) =>
    request<ServerMutationResult>(`/servers/${id}/rotate-agent-token`, { method: 'POST', body: '{}' }),
  collectServer: (id: number) =>
    request<{ ok: boolean; source: string; collectedAt: number; health: string; sensors: number; disks: number }>(
      `/servers/${id}/collect`,
      { method: 'POST', body: '{}', timeoutMs: LONG_TIMEOUT_MS }
    ),
  createDemoServer: (body: { name?: string } = {}) =>
    request<ServerMutationResult>('/servers/demo', { method: 'POST', body: JSON.stringify(body) }),
  serverMetrics: (id: number, range: string, signal?: AbortSignal) =>
    request<ServerSeries>(`/servers/${id}/metrics${qs({ range })}`, { signal }),
  serverSensorSeries: (id: number, range: string, signal?: AbortSignal) =>
    request<ServerSensorSeries>(`/servers/${id}/sensor-series${qs({ range })}`, { signal }),

  /* ---------------- تجهیزات ---------------- */
  devices: (params: Record<string, string | number | undefined> = {}, signal?: AbortSignal) =>
    request<Paged<Device>>(`/devices${qs(params)}`, { signal }),
  /** نقشه: محدودهٔ جغرافیایی + شمارش مستقل کل/دارای مختصات/بدون مختصات */
  mapDevices: (
    params: Record<string, string | number | undefined> = {},
    signal?: AbortSignal
  ) =>
    request<{
      items: {
        id: number;
        name: string;
        ip: string;
        status: string;
        latitude: number | null;
        longitude: number | null;
        deviceType: string;
        groupName: string | null;
        siteId: number | null;
        siteName: string | null;
        lastRtt: number | null;
        priority: string;
        location: string;
        mapLayerId: number | null;
      }[];
      total: number;
      withGeo: number;
      missingGeo: number;
      returned: number;
      truncated: boolean;
      stats: Record<string, number>;
      bbox: [number, number, number, number] | null;
      zoom: number;
      generatedAt: number;
    }>(`/devices/map${qs(params)}`, { signal }),
  device: (id: number | string, signal?: AbortSignal) => request<Device>(`/devices/${id}`, { signal }),
  deviceMeta: (signal?: AbortSignal) =>
    request<{
      groups: Group[];
      tags: Tag[];
      deviceTypes: DeviceType[];
      types: { value: string; count: number }[];
      locations: { value: string; count: number }[];
      vendors: { value: string; count: number }[];
      priorities: { value: string; count: number }[];
      layers: MapLayer[];
      settings: AppSettings;
      highLatency: number;
    }>('/devices/meta', { signal }),
  createDevice: (body: Partial<Device> & Record<string, unknown>) =>
    request<Device>('/devices', { method: 'POST', body: JSON.stringify(body) }),
  updateDevice: (id: number | string, body: Record<string, unknown>) =>
    request<Device>(`/devices/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteDevice: (id: number | string) => request<{ deleted: number }>(`/devices/${id}`, { method: 'DELETE' }),
  pingDevice: (id: number | string, body: Record<string, unknown> = {}) =>
    request<{ result: { ok: boolean; rtt: number | null; mode: string; error?: string }; device: Device }>(`/devices/${id}/ping`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  bulk: (ids: number[], action: string, payload: Record<string, unknown> = {}) =>
    request<{ affected?: number; queued?: boolean }>('/devices/bulk', { method: 'POST', body: JSON.stringify({ ids, action, payload }) }),
  series: (id: number | string, range: string, signal?: AbortSignal, span = 1) =>
    request<Series>(`/devices/${id}/series?range=${range}&span=${span}`, { signal }),
  /** سری زمانی یک پنجرهٔ دلخواه؛ برای نمای ماهانه/هفتگی/روزانه/ساعتی */
  seriesWindow: (id: number | string, window: { from: number; to: number; bucket: number }, signal?: AbortSignal) =>
    request<Series>(
      `/devices/${id}/series?from=${Math.round(window.from)}&to=${Math.round(window.to)}&bucket=${Math.round(window.bucket)}`,
      { signal }
    ),
  outages: (id: number | string, limit = 100, signal?: AbortSignal) =>
    request<{ total: number; open: { id: number; started_at: number; durationSec: number } | null; items: import('./types').Outage[] }>(
      `/devices/${id}/outages?limit=${limit}`,
      { signal }
    ),
  /** قطعی‌های همان پنجره؛ دقت شروع/پایان و مدت را از رکوردهای واقعی می‌آورد */
  outagesWindow: (id: number | string, window: { from: number; to: number; limit?: number }, signal?: AbortSignal) =>
    request<{ total: number; from?: number | null; to?: number | null; open: { id: number; started_at: number; durationSec: number } | null; items: import('./types').Outage[] }>(
      `/devices/${id}/outages?from=${Math.round(window.from)}&to=${Math.round(window.to)}&limit=${window.limit ?? 500}`,
      { signal }
    ),
  samples: (id: number | string, limit = 200, signal?: AbortSignal) =>
    request<{ items: { ts: number; rtt: number | null; lossPct: number; status: string; ok: boolean; mode: string; sent: number; received: number }[] }>(
      `/devices/${id}/samples?limit=${limit}`,
      { signal }
    ),
  availability: (id: number | string, range: string, signal?: AbortSignal) =>
    request<{
      range: string;
      bucketLabel: string;
      overall: number;
      checks: number;
      failed: number;
      worstBucket: { t: number; availability: number } | null;
      buckets: { t: number; availability: number; down: number; samples: number }[];
    }>(`/devices/${id}/availability?range=${range}`, { signal }),
  deviceHealth: (id: number | string, signal?: AbortSignal) =>
    request<{
      deviceId: number;
      daily: { day: string; checks: number; failed: number; avg_rtt: number | null; max_rtt: number | null; loss_pct: number | null; outages: number; downtime_sec: number; uptime_pct: number | null }[];
      mtbfSec: number | null;
      mttrSec: number | null;
      maintenance: number;
    }>(`/devices/${id}/health`, { signal }),
  deviceMaintenance: (id: number | string, signal?: AbortSignal) =>
    request<{ items: MaintenanceRecord[] }>(`/devices/${id}/maintenance`, { signal }),
  positions: (items: { id: number; latitude: number | null; longitude: number | null; mapLayerId?: number }[]) =>
    request<{ updated: number }>('/devices/positions', { method: 'POST', body: JSON.stringify({ items }) }),
  /** بررسی زنده بدون ثبت نمونه — برای پنجرهٔ شناور پینگ */
  probe: (id: number | string, params: Record<string, string | number | undefined> = {}) =>
    request<{
      result: { ok: boolean; rtt: number | null; packetsSent: number; packetsRecv: number; lossPct: number; mode: string; error?: string; at: number };
      deviceId: number;
      name: string;
      ip: string;
      threshold: number;
    }>(`/devices/${id}/probe${qs(params)}`),
  sparklines: (ids: number[], range = '1h', signal?: AbortSignal) =>
    request<{ range: string; bucketMs: number; series: Record<number, { t: number; rtt: number | null; loss: number }[]> }>(
      `/devices/sparklines${qs({ ids: ids.join(','), range })}`,
      { signal }
    ),

  /* ---------------- ورود/خروج گروهی ---------------- */
  importPreview: (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return request<{
      fileName: string;
      headers: string[];
      totalRows: number;
      valid: unknown[];
      errors: { row: number; name: string; ip: string; issues: string[] }[];
      duplicates: { row: number; name: string; ip: string; issues: string[] }[];
      summary: { valid: number; invalid: number; duplicates: number; newGroups: string[]; newTags: string[] };
    }>('/devices/import/preview', { method: 'POST', body: fd });
  },
  importCommit: (file: File, onlyValid = true) => {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('onlyValid', onlyValid ? '1' : '0');
    return request<{ inserted: number; skipped: number; failed: { name: string; ip: string; reason: string }[] }>('/devices/import/commit', {
      method: 'POST',
      body: fd,
    });
  },
  importGeo: (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return request<{ updated: number; errors: { row: number; reason: string }[] }>('/devices/import/geo', { method: 'POST', body: fd });
  },

  /* ---------------- هشدارها ---------------- */
  alerts: (params: Record<string, string | number | undefined> = {}, signal?: AbortSignal) =>
    request<
      Paged<Alert> & { stats: { active: number; acknowledged: number; resolved: number; suppressed: number; bySeverity: Record<string, number> } }
    >(`/alerts${qs(params)}`, { signal }),
  ackAlert: (id: number) => request<{ updated: number }>(`/alerts/${id}/ack`, { method: 'POST', body: '{}' }),
  resolveAlert: (id: number) => request<{ updated: number }>(`/alerts/${id}/resolve`, { method: 'POST', body: '{}' }),
  bulkAlerts: (ids: number[], action: string) =>
    request<{ updated: number }>('/alerts/bulk', { method: 'POST', body: JSON.stringify({ ids, action }) }),
  alertRules: (signal?: AbortSignal) => request<{ items: AlertRule[]; meta: { groups: Group[] } }>('/alert-rules', { signal }),
  createRule: (body: Partial<AlertRule>) => request<AlertRule>('/alert-rules', { method: 'POST', body: JSON.stringify(body) }),
  updateRule: (id: number, body: Partial<AlertRule>) => request<{ updated: number }>(`/alert-rules/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteRule: (id: number) => request<{ deleted: number }>(`/alert-rules/${id}`, { method: 'DELETE' }),

  /* ---------------- تعمیرات ---------------- */
  maintenance: (params: Record<string, string | number | undefined> = {}, signal?: AbortSignal) =>
    request<Paged<MaintenanceRecord> & { meta: { causes: string[]; actions: string[] } }>(`/maintenance${qs(params)}`, { signal }),
  createMaintenance: (body: Record<string, unknown>) => request<MaintenanceRecord>('/maintenance', { method: 'POST', body: JSON.stringify(body) }),
  updateMaintenance: (id: number, body: Record<string, unknown>) => request<MaintenanceRecord>(`/maintenance/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteMaintenance: (id: number) => request<{ deleted: number }>(`/maintenance/${id}`, { method: 'DELETE' }),
  windows: (signal?: AbortSignal) =>
    request<{ items: { id: number; device_id: number | null; deviceName?: string; title: string; days: string; start_time: string; end_time: string; enabled: number }[] }>(
      '/maintenance-windows',
      { signal }
    ),
  createWindow: (body: Record<string, unknown>) => request<unknown>('/maintenance-windows', { method: 'POST', body: JSON.stringify(body) }),
  updateWindow: (id: number, body: Record<string, unknown>) => request<{ updated: number }>(`/maintenance-windows/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteWindow: (id: number) => request<{ deleted: number }>(`/maintenance-windows/${id}`, { method: 'DELETE' }),

  /* ---------------- گزارش‌ها ---------------- */
  report: (params: Record<string, string | number | undefined> = {}, signal?: AbortSignal) =>
    request<ReportData>(`/reports/summary${qs(params)}`, { signal, timeoutMs: LONG_TIMEOUT_MS }),

  /* ---------------- گروه/تگ/لایه ---------------- */
  groups: (signal?: AbortSignal) => request<{ items: Group[] }>('/groups', { signal }),
  createGroup: (body: Record<string, unknown>) => request<Group>('/groups', { method: 'POST', body: JSON.stringify(body) }),
  updateGroup: (id: number, body: Record<string, unknown>) => request<{ updated: number }>(`/groups/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteGroup: (id: number, moveTo?: number) => request<{ deleted: number }>(`/groups/${id}${moveTo ? `?moveTo=${moveTo}` : ''}`, { method: 'DELETE' }),
  /** ایستگاه‌ها: تجهیزات هم‌مکان زیرمجموعهٔ گروه‌ها */
  sites: (signal?: AbortSignal) => request<{ items: Site[] }>('/sites', { signal }),
  createSite: (body: Record<string, unknown>) => request<Site>('/sites', { method: 'POST', body: JSON.stringify(body) }),
  updateSite: (id: number, body: Record<string, unknown>) =>
    request<{ updated: number }>(`/sites/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteSite: (id: number) => request<{ deleted: number }>(`/sites/${id}`, { method: 'DELETE' }),
  tags: (signal?: AbortSignal) => request<{ items: Tag[] }>('/tags', { signal }),
  createTag: (body: Record<string, unknown>) => request<Tag>('/tags', { method: 'POST', body: JSON.stringify(body) }),
  updateTag: (id: number, body: Record<string, unknown>) => request<{ updated: number }>(`/tags/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteTag: (id: number) => request<{ deleted: number }>(`/tags/${id}`, { method: 'DELETE' }),
  deviceTypes: (signal?: AbortSignal) => request<{ items: DeviceType[] }>('/device-types', { signal }),
  createDeviceType: (body: { name: string; color?: string }) =>
    request<DeviceType>('/device-types', { method: 'POST', body: JSON.stringify(body) }),
  updateDeviceType: (id: number, body: { name?: string; color?: string }) =>
    request<{ updated: number; item: DeviceType }>(`/device-types/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteDeviceType: (id: number) => request<{ deleted: number }>(`/device-types/${id}`, { method: 'DELETE' }),
  tagDevices: (tagId: number, ids: number[], mode: 'add' | 'remove') =>
    request<{ affected: number }>(`/tags/${tagId}/devices`, { method: 'POST', body: JSON.stringify({ ids, mode }) }),
  layers: (signal?: AbortSignal) =>
    request<{ items: MapLayer[]; files: { fileName: string; sizeBytes: number; modifiedAt: number }[]; tilesDir: string; settings: AppSettings    }>('/layers', { signal }),
  createLayer: (body: Record<string, unknown>) => request<MapLayer>('/layers', { method: 'POST', body: JSON.stringify(body) }),
  updateLayer: (id: number, body: Record<string, unknown>) => request<{ updated: number }>(`/layers/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteLayer: (id: number, removeFile = false) => request<{ deleted: number }>(`/layers/${id}${removeFile ? '?removeFile=1' : ''}`, { method: 'DELETE' }),
  uploadLayer: (file: File, name?: string, options: UploadOptions = {}) => {
    const fd = new FormData();
    fd.append('file', file);
    if (name) fd.append('name', name);
    return uploadFile<{ layer: MapLayer; info: { tileCount: number | null; format: string } }>('/layers/upload', fd, options);
  },
  layerInfo: (id: number) => request<{ layer: MapLayer; info: unknown }>(`/layers/${id}/info`),
  /** جست‌وجوی نام اماکن در کل نقشه (از فهرست آفلاین ساخته‌شده روی سرور). */
  mapPlaces: (layerId: number, q: string, signal?: AbortSignal) =>
    request<{ items: MapPlace[]; total: number }>(`/layers/${layerId}/places${qs({ q })}`, { signal }),

  /* ---------------- علامت‌های نقشه ---------------- */
  markerTypes: (signal?: AbortSignal) => request<{ items: MarkerType[] }>('/marker-types', { signal }),
  createMarkerType: (body: Record<string, unknown>) => request<MarkerType>('/marker-types', { method: 'POST', body: JSON.stringify(body) }),
  updateMarkerType: (id: number, body: Record<string, unknown>) => request<MarkerType>(`/marker-types/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteMarkerType: (id: number) => request<{ deleted: number }>(`/marker-types/${id}`, { method: 'DELETE' }),
  markers: (params: Record<string, string | number | undefined> = {}, signal?: AbortSignal) =>
    request<{ items: MapMarker[]; types: MarkerType[] }>(`/markers${qs(params)}`, { signal }),
  createMarker: (body: Record<string, unknown>) => request<MapMarker>('/markers', { method: 'POST', body: JSON.stringify(body) }),
  updateMarker: (id: number, body: Record<string, unknown>) => request<MapMarker>(`/markers/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteMarker: (id: number) => request<{ deleted: number }>(`/markers/${id}`, { method: 'DELETE' }),
  bulkDeleteMarkers: (ids: number[]) => request<{ deleted: number }>('/markers/bulk', { method: 'DELETE', body: JSON.stringify({ ids }) }),
  markerImportPreview: (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return request<{ fileName: string; totalRows: number; valid: number; invalid: number; newTypes: string[]; errors: { row: number; name: string; issues: string[] }[] }>(
      '/markers/import/preview',
      { method: 'POST', body: fd }
    );
  },
  markerImport: (file: File, mode: 'append' | 'replace' = 'append') => {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('mode', mode);
    return request<{ inserted: number; skipped: number; newTypes: string[]; errors: unknown[] }>('/markers/import', { method: 'POST', body: fd });
  },
  /** ورود علامت‌ها از KML/KMZ؛ نوع انتخاب‌شده در فهرست به آن‌ها داده می‌شود. */
  markerImportKml: (file: File, opts: { typeId?: number | null; type?: string; mode?: 'append' | 'replace' } = {}) => {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('mode', opts.mode ?? 'append');
    if (opts.typeId) fd.append('typeId', String(opts.typeId));
    if (opts.type) fd.append('type', opts.type);
    return request<{ inserted: number; skipped: number; badCoordinates: number; typeId: number }>('/markers/import/kml', {
      method: 'POST',
      body: fd,
    });
  },
  /* ---------------- دیاگرام‌های شبکه ---------------- */
  diagrams: (signal?: AbortSignal) => request<{ items: DiagramSummary[] }>('/diagrams', { signal }),
  /** نقشهٔ ارتباط بین فایل‌های دیاگرام (درخت + پیوندهای دستی) */
  diagramGraph: (signal?: AbortSignal) => request<DiagramGraph>('/diagrams/graph', { signal }),
  diagramAddLink: (
    id: number,
    body: {
      targetId: number;
      label?: string;
      description?: string;
      kind?: DiagramConnectionKind;
      fromSide?: DiagramLinkSide;
      toSide?: DiagramLinkSide;
    }
  ) =>
    request<DiagramDetail>(`/diagrams/${id}/links`, { method: 'POST', body: JSON.stringify(body) }),
  diagramUpdateLink: (
    id: number,
    nodeId: string,
    body: {
      targetId?: number;
      label?: string;
      description?: string;
      kind?: DiagramConnectionKind;
      fromSide?: DiagramLinkSide | null;
      toSide?: DiagramLinkSide | null;
    }
  ) =>
    request<DiagramDetail>(`/diagrams/${id}/links/${encodeURIComponent(nodeId)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  diagramDeleteLink: (id: number, nodeId: string) =>
    request<DiagramDetail>(`/diagrams/${id}/links/${encodeURIComponent(nodeId)}`, { method: 'DELETE' }),
  diagram: (id: number, signal?: AbortSignal) => request<DiagramDetail>(`/diagrams/${id}`, { signal }),
  createDiagram: (body: { name: string; description?: string; parentId?: number | null }) =>
    request<DiagramDetail>('/diagrams', { method: 'POST', body: JSON.stringify(body) }),
  updateDiagram: (id: number, body: { name?: string; description?: string; parentId?: number | null }) =>
    request<DiagramDetail>(`/diagrams/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteDiagram: (id: number) => request<{ deleted: number }>(`/diagrams/${id}`, { method: 'DELETE' }),
  saveDiagramContent: (id: number, body: { revision: number; nodes: DiagramNode[]; edges: DiagramEdge[] }) =>
    request<DiagramDetail>(`/diagrams/${id}/content`, { method: 'PUT', body: JSON.stringify(body) }),
  diagramAttachments: (id: number, signal?: AbortSignal) =>
    request<{ items: DiagramAttachment[]; maxBytes: number }>(`/diagrams/${id}/attachments`, { signal }),
  uploadDiagramAttachment: (id: number, file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return request<DiagramAttachment>(`/diagrams/${id}/attachments`, { method: 'POST', body: fd });
  },
  deleteDiagramAttachment: (id: number, attachmentId: number) =>
    request<{ deleted: number }>(`/diagrams/${id}/attachments/${attachmentId}`, { method: 'DELETE' }),

  /* ---------------- رویدادهای قطع و وصل ---------------- */
  flaps: (params: Record<string, string | number | undefined> = {}, signal?: AbortSignal) =>
    request<FlapsData>(`/events/flaps${qs(params)}`, { signal }),
  simultaneous: (params: Record<string, string | number | undefined> = {}, signal?: AbortSignal) =>
    request<SimultaneousData>(`/events/simultaneous${qs(params)}`, { signal }),
  outageTimeline: (params: Record<string, string | number | undefined> = {}, signal?: AbortSignal) =>
    request<OutageTimelineData>(`/events/timeline${qs(params)}`, { signal }),
  topOutageDevices: (params: Record<string, string | number | undefined> = {}, signal?: AbortSignal) =>
    request<{ days: number; items: TopOutageDevice[] }>(`/events/top-outage-devices${qs(params)}`, { signal }),

  /* ---------------- مستندات ---------------- */
  docs: (signal?: AbortSignal) => request<DocsLibrary>('/docs', { signal }),

  /* ---------------- موتور و تنظیمات ---------------- */
  engineStatus: (signal?: AbortSignal) =>
    request<EngineStatus & { lastLogs: { ts: number; level: string; message: string }[] }>('/engine/status', { signal }),
  engineControl: (action: 'start' | 'stop' | 'restart') => request<EngineStatus>(`/engine/control/${action}`, { method: 'POST', body: '{}' }),
  checkAll: () => request<{ queued: number }>('/engine/check-all', { method: 'POST', body: '{}' }),
  engineLog: (limit = 100, signal?: AbortSignal) =>
    request<{ items: { ts: number; level: string; message: string }[] }>(`/engine/log?limit=${limit}`, { signal }),
  settings: (signal?: AbortSignal) =>
    request<{ settings: AppSettings; engine: EngineStatus; icmpAvailable: boolean | null; sampleCount: number }>(
      '/settings',
      { signal }
    ),
  saveSettings: (patch: Partial<AppSettings>) =>
    request<{ settings: AppSettings; engine: EngineStatus; rejected?: string[] }>('/settings', { method: 'PUT', body: JSON.stringify(patch) }),
  resetDemo: () => request<{ ok: boolean; message: string }>('/settings/reset-demo', { method: 'POST', body: JSON.stringify({ confirm: 'reset' }) }),

  /* ---------------- نگهداری داده، پشتیبان و بازیابی ---------------- */
  retentionStatus: (signal?: AbortSignal) => request<RetentionStatus>('/system/retention', { signal }),
  runRetention: (dryRun = false) =>
    request<{ status: string; dryRun: boolean; deleted: Record<string, number>; deletedRows: number; freedBytes: number; blocked?: Record<string, string> }>(
      '/system/retention/run',
      { method: 'POST', body: JSON.stringify({ dryRun }), timeoutMs: LONG_TIMEOUT_MS }
    ),
  stopRetention: () => request<{ accepted: boolean; message: string }>('/system/retention/stop', { method: 'POST', body: '{}' }),
  backupStatus: (signal?: AbortSignal) =>
    request<{ dir: string; items: unknown[]; status: BackupStatus }>('/system/backups', { signal }),
  createBackup: () =>
    request<{ name: string; dir: string }>('/system/backups', { method: 'POST', body: JSON.stringify({}), timeoutMs: LONG_TIMEOUT_MS }),
  restoreStatus: (signal?: AbortSignal) =>
    request<{ status: string; inProgress: boolean; phase?: string; finishedAt?: number; error?: string; rolledBack?: boolean }>(
      '/system/restore/status',
      { signal }
    ),

  /* ---------------- قالب تجهیزات ---------------- */
  templates: (signal?: AbortSignal) => request<{ items: DeviceTemplate[]; fields: TemplateField[] }>('/templates', { signal }),
  createTemplate: (body: Record<string, unknown>) =>
    request<DeviceTemplate>('/templates', { method: 'POST', body: JSON.stringify(body) }),
  updateTemplate: (id: number, body: Record<string, unknown>) =>
    request<DeviceTemplate>(`/templates/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteTemplate: (id: number) => request<{ deleted: number }>(`/templates/${id}`, { method: 'DELETE' }),
  applyTemplate: (id: number, body: { deviceIds: number[]; fields?: string[]; overwrite?: boolean }) =>
    request<{ updated: number; skipped: number; overwrite: boolean; details: { deviceId: number; name: string; applied: string[]; preserved: string[] }[] }>(
      `/templates/${id}/apply`,
      { method: 'POST', body: JSON.stringify(body) }
    ),

  /** اعتبارنامه فقط با مجوز نوشتن و برای کپی صریح در صفحهٔ جزئیات. */
  deviceCredentials: (deviceId: number | string) =>
    request<{ username: string; password: string }>(`/devices/${deviceId}/credentials`),

  /* ---------------- پیوست تجهیز ---------------- */
  attachments: (deviceId: number | string, signal?: AbortSignal) =>
    request<{ items: DeviceAttachment[]; maxBytes: number }>(`/devices/${deviceId}/attachments`, { signal }),
  uploadAttachment: (deviceId: number | string, file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return request<DeviceAttachment>(`/devices/${deviceId}/attachments`, { method: 'POST', body: fd });
  },
  deleteAttachment: (deviceId: number | string, attachmentId: number) =>
    request<{ deleted: number }>(`/devices/${deviceId}/attachments/${attachmentId}`, { method: 'DELETE' }),
  setDeviceGroups: (deviceId: number | string, groupIds: number[]) =>
    request<Device>(`/devices/${deviceId}/groups`, { method: 'PUT', body: JSON.stringify({ groupIds }) }),

  /* ---------------- مخزن اعتبارنامه ---------------- */
  credentials: (params: Record<string, string | number | boolean | undefined> = {}, signal?: AbortSignal) =>
    request<CredentialList>(`/credentials${qs(params)}`, { signal }),
  credential: (id: number | string, signal?: AbortSignal) => request<Credential>(`/credentials/${id}`, { signal }),
  credentialSummary: (signal?: AbortSignal) => request<CredentialSummary>('/credentials/summary', { signal }),
  /** رمز خام؛ پاسخ کش نمی‌شود و روی سرور حسابرسی می‌شود. */
  revealCredential: (id: number | string) => request<CredentialReveal>(`/credentials/${id}/reveal`),
  createCredential: (body: CredentialInput) =>
    request<Credential>('/credentials', { method: 'POST', body: JSON.stringify(body) }),
  updateCredential: (id: number | string, body: CredentialInput) =>
    request<Credential>(`/credentials/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteCredential: (id: number | string) => request<undefined>(`/credentials/${id}`, { method: 'DELETE' }),
  markCredentialRotated: (id: number | string, rotateEveryDays?: number | null) =>
    request<Credential>(`/credentials/${id}/rotated`, { method: 'POST', body: JSON.stringify({ rotateEveryDays }) }),
  generateSecret: (options: Partial<PasswordGeneratorOptions>) =>
    request<GeneratedSecret>('/credentials/generate', { method: 'POST', body: JSON.stringify(options) }),
  importDeviceCredentials: () =>
    request<{ created: number; skipped: number; devices: number }>('/credentials/import-devices', {
      method: 'POST',
      body: JSON.stringify({}),
    }),
  recheckCredentials: () =>
    request<{ checked: number; updated: number; weak: number; unreadable: number }>('/credentials/recheck', {
      method: 'POST',
      body: JSON.stringify({}),
      timeoutMs: LONG_TIMEOUT_MS,
    }),
  /** بررسی امنیت خزانه: رمزهای ضعیف، تکراری و افشاشده (بدون رمز خام) */
  credentialCheckup: (signal?: AbortSignal) => request<CredentialCheckup>('/credentials/checkup', { signal }),
  /** ورود گروهی از فایل Excel/CSV */
  importCredentials: (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return request<CredentialImportResult>('/credentials/import', {
      method: 'POST',
      body: fd,
      timeoutMs: UPLOAD_TIMEOUT_MS,
    });
  },

  /* ---------------- گزارش‌های مدیریتی ---------------- */
  reportMttr: (params: Record<string, string | number | undefined> = {}, signal?: AbortSignal) =>
    request<{ range: { from: number; to: number } } & MttrReport>(`/reports/mttr${qs(params)}`, { signal, timeoutMs: LONG_TIMEOUT_MS }),
  installations: (params: Record<string, string | number | undefined> = {}, signal?: AbortSignal) =>
    request<InstallationReport>(`/reports/installations${qs(params)}`, { signal, timeoutMs: LONG_TIMEOUT_MS }),
  /** آمار تجهیزات به تفکیک تگ، مدل، سازنده، نوع، محل و تاریخ نصب */
  inventoryStats: (params: Record<string, string | number | undefined> = {}, signal?: AbortSignal) =>
    request<InventoryStats>(`/reports/inventory${qs(params)}`, { signal, timeoutMs: LONG_TIMEOUT_MS }),
};

export type Api = typeof api;

/**
 * دسترسی سطح‌پایین برای موارد خاص (آزمون‌ها/دانلودهای سفارشی).
 * همهٔ فراخوانی‌های معمول باید از `api` استفاده کنند تا قواعد CSRF و خطا یکسان بماند.
 */
export const apiRequest = request;
