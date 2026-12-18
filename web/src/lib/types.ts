export type DeviceStatus = 'online' | 'offline' | 'warning' | 'unknown' | 'maintenance';
export type Priority = 'low' | 'normal' | 'high' | 'critical';
export type Severity = 'info' | 'warning' | 'critical';
export type ChartRange = '15m' | '1h' | '6h' | '24h' | '7d' | '30d' | '90d';

export interface Tag {
  id: number;
  name: string;
  color: string;
  show_on_map: number | boolean;
  icon?: string;
  device_count?: number;
}

export interface Group {
  id: number;
  name: string;
  description: string;
  color: string;
  device_count?: number;
  online?: number;
  offline?: number;
  warning?: number;
  uptime?: number | null;
}

/** ایستگاه: چند تجهیز هم‌مکان که زیرمجموعهٔ یک گروه نمایش داده می‌شوند */
export interface Site {
  id: number;
  name: string;
  group_id: number | null;
  group_name?: string | null;
  device_count?: number;
  created_at: number;
}

/** نوع تجهیز از فهرست مرجع تنظیمات (قابل افزودن/تغییر نام) */
export interface DeviceType {
  id: number;
  name: string;
  color: string;
  device_count?: number;
  created_at?: number;
}

export interface Device {
  id: number;
  name: string;
  ip: string;
  hostname: string;
  deviceType: string;
  groupId: number | null;
  groupName: string | null;
  groupColor: string | null;
  /** عضویت چندگروهی (شامل گروه اصلی قدیمی) */
  groupIds: number[];
  groups: DeviceGroupRef[];
  /** تاریخ نصب به‌صورت epoch milliseconds؛ ذخیره مستقل از تقویم نمایشی */
  installedAt: number | null;
  location: string;
  building: string;
  rack: string;
  latitude: number | null;
  longitude: number | null;
  mapLayerId: number | null;
  vendor: string;
  model: string;
  serial: string;
  firmware: string;
  /** آدرس MAC به قالب استاندارد AA:BB:CC:DD:EE:FF یا رشتهٔ خالی */
  macAddress: string;
  /** پلاک اموال / شماره دارایی سازمانی */
  assetTag: string;
  /** نام کاربری دسترسی؛ در پایگاه‌داده رمزنگاری‌شده ذخیره می‌شود. */
  accessUsername: string;
  /** آیا رمز عبوری ثبت شده است؛ خود رمز فقط از مسیر credentials خوانده می‌شود. */
  hasAccessPassword: boolean;
  owner: string;
  notes: string;
  priority: Priority;
  enabled: boolean;
  monitoringEnabled: boolean;
  pingInterval: number | null;
  timeoutMs: number | null;
  packetCount: number | null;
  retries: number | null;
  latencyThreshold: number | null;
  lossThreshold: number | null;
  status: DeviceStatus;
  statusReason: string;
  /** سلامت سرویس روی پورت سنجیده‌شده؛ جدا از دسترسی شبکه (status) */
  serviceStatus?: 'unknown' | 'available' | 'unavailable';
  servicePort?: number | null;
  serviceCheckedAt?: number | null;
  lastCheckAt: number | null;
  lastStatusChangeAt: number | null;
  lastRtt: number | null;
  minRtt: number | null;
  maxRtt: number | null;
  avgRtt: number | null;
  lossPct: number;
  successCount: number;
  failCount: number;
  totalChecks: number;
  consecutiveFailures: number;
  consecutiveSuccesses: number;
  uptimePct: number | null;
  lastOutageAt: number | null;
  currentOutageId: number | null;
  currentOutageStartedAt: number | null;
  lastRecoveryAt: number | null;
  createdAt: number;
  updatedAt: number;
  outageCount?: number;
  tags: Tag[];
  effective?: {
    pingInterval: number;
    timeoutMs: number;
    packetCount: number;
    retries: number;
    latencyThreshold: number;
    lossThreshold: number;
  };
  stats?: {
    outages: number;
    openOutage: number | null;
    packets: { sent: number; received: number; lost: number };
  };
}

export interface DeviceGroupRef {
  id: number;
  name: string;
  color: string;
}

export interface SeriesPoint {
  t: number;
  rtt: number | null;
  minRtt: number | null;
  maxRtt: number | null;
  loss: number;
  availability: number;
  samples: number;
  ok: number;
  down: number;
  status: DeviceStatus;
}

export interface Series {
  range: string;
  /** تعداد پنجره‌های خوانده‌شده؛ ۱ یعنی فقط بازهٔ انتخاب‌شده */
  span?: number;
  bucketMs: number;
  bucketLabel: string;
  from: number;
  to: number;
  points: SeriesPoint[];
}

export interface Outage {
  id: number;
  startedAt: number;
  endedAt: number | null;
  durationSec: number;
  cause: string;
  detail: string;
  lat: number | null;
  lng: number | null;
  open: boolean;
  maintenance: { id: number; action: string; technician: string } | null;
}

export interface Alert {
  id: number;
  deviceId: number | null;
  serverId?: number | null;
  switchId?: number | null;
  deviceName?: string | null;
  serverName?: string | null;
  switchName?: string | null;
  deviceIp?: string | null;
  ruleId: number | null;
  ruleName?: string | null;
  severity: Severity;
  kind: string;
  title: string;
  message: string;
  value: number | null;
  createdAt: number;
  status: 'active' | 'acknowledged' | 'resolved' | 'suppressed';
  acknowledgedAt?: number | null;
  acknowledgedBy?: string | null;
  resolvedAt?: number | null;
}

export interface AlertRule {
  id: number;
  name: string;
  enabled: number;
  metric: 'offline' | 'latency' | 'loss' | 'recovery';
  comparator: string;
  threshold: number;
  duration_sec: number;
  severity: Severity;
  scope_group_id: number | null;
  groupName?: string | null;
  cooldown_sec: number;
  apply_to_unmon: number;
  silent: number;
}

export interface MaintenanceRecord {
  id: number;
  deviceId: number;
  deviceName?: string;
  deviceIp?: string;
  groupName?: string;
  groupColor?: string;
  outageId: number | null;
  title: string;
  cause: string;
  action: string;
  startedAt: number;
  endedAt: number | null;
  downtimeSec: number;
  technician: string;
  cost: number;
  description: string;
  notes: string;
  status: 'open' | 'closed';
  createdAt?: number;
}

export interface MapLayer {
  id: number;
  name: string;
  description: string;
  kind: 'builtin' | 'mbtiles' | 'empty';
  file_name: string | null;
  min_zoom: number;
  max_zoom: number;
  attribution: string;
  visible: number;
  is_default: number;
  tile_count: number;
  created_at: number;
  fileInfo?: {
    tileCount: number | null;
    format: string;
    isVector?: boolean;
    /** اندازهٔ واقعی کاشی (۲۵۶/۵۱۲)؛ خوانده‌شده از خود فایل */
    tileSize?: number | null;
    gzip?: boolean;
    minzoom?: number;
    maxzoom?: number;
    bounds?: string | null;
    vectorLayers?: { id: string; minzoom?: number; maxzoom?: number }[];
  } | null;
}

/** یک مکان از فهرست جست‌وجوی سراسری اماکن (نام و مختصات). */
export interface MapPlace {
  name: string;
  /** زیردستهٔ دقیق OMT (مثلاً muslim یا fast_food) */
  sub: string;
  /** دستهٔ کلی OMT (مثلاً place_of_worship) */
  cls: string;
  lat: number;
  lng: number;
}

export interface AppSettings {
  site_name: string;
  engine_enabled: boolean;
  engine_mode: 'auto' | 'icmp' | 'tcp' | 'simulate';
  ping_interval: number;
  timeout_ms: number;
  retries: number;
  packet_count: number;
  max_workers: number;
  latency_threshold: number;
  loss_threshold: number;
  failures_for_offline: number;
  successes_for_online: number;
  retention_days: number;
  // ---- Data Retention Policy (Phase 2) ----
  retention_enabled: boolean;
  retention_run_time: string;
  retention_interval_minutes: number;
  retention_batch_size: number;
  retention_max_rows_per_run: number;
  samples_retention_days: number;
  daily_stats_retention_days: number;
  outages_retention_days: number;
  alerts_retention_days: number;
  engine_log_retention_days: number;
  audit_retention_days: number;
  retention_legal_hold: boolean;
  retention_prune_backups: boolean;
  backup_enabled: boolean;
  backup_interval_hours: number;
  backup_keep: number;
  backup_prune_enabled: boolean;
  backup_daily_keep: number;
  backup_weekly_keep: number;
  checkpoint_interval_minutes: number;
  chart_default_range: ChartRange;
  tcp_port: number;
  calendar: 'jalali' | 'gregorian';
  timezone_offset_minutes: number;
  alerting_enabled: boolean;
  alert_cooldown: number;
  alert_delay: number;
  suppression_enabled: boolean;
  suppression_start: string;
  suppression_end: string;
  notify_browser: boolean;
  notify_sound: boolean;
  repair_causes: string[];
  repair_actions: string[];
  map_default_center: [number, number];
  map_default_zoom: number;
  map_show_labels: boolean;
  device_detail_widgets: WidgetConfig[];
  dashboard_widgets: WidgetConfig[];
  // محدودهٔ مقاصد مجاز برای Probe/Ping دستی؛ خارج از این CIDRها، Probe رد می‌شود
  // (خطای NOT_IN_ALLOWLIST). سیاست کامل در server/net-policy.js است.
  probe_allowed_cidrs: string[];
}

export type WidgetSize = 'sm' | 'md' | 'lg' | 'full';

/** چهار سطح ارتفاع یکسان برای همهٔ ویجت‌ها (از کم به زیاد) */
export type WidgetHeight = 'sm' | 'md' | 'lg' | 'xl';

/** چیدمان یک ویجت/بخش نمایشی: شناسه، نمایش، اندازه، ارتفاع و ترتیب */
export interface WidgetConfig {
  id: string;
  visible: boolean | number;
  size: WidgetSize;
  /** ارتفاع قدیمی بر اساس چهار سطح؛ برای سازگاری با تنظیمات ذخیره‌شده حفظ می‌شود */
  height?: WidgetHeight;
  /** ارتفاع دقیق ویجت به پیکسل که با کشیدن لبهٔ پایین تنظیم می‌شود */
  heightPx?: number;
  order: number;
}

export interface RetentionRun {
  id: number;
  startedAt: number;
  finishedAt: number | null;
  trigger: string;
  actor: string;
  dryRun: boolean;
  status: string;
  stage: string;
  deleted: Record<string, number>;
  deletedRows: number;
  freedBytes: number;
  batches: number;
  durationMs: number | null;
  error: string;
}

export interface RetentionStatus {
  owner: string;
  running: boolean;
  stopRequested: boolean;
  policy: Record<string, string | number | boolean>;
  lock: { owner: string | null; expiresAt: number; heldByThisProcess: boolean };
  lastRun: RetentionRun | null;
  runs: RetentionRun[];
  nextRunAt: number;
  lastStatus: string;
  lastDeletedRows: number;
  lastFreedBytes: number;
  storage: { pageSize: number; pages: number; freePages: number; dbBytes: number; freeBytes: number; walBytes: number };
}

export interface BackupStatus {
  dir: string;
  appVersion: string;
  schemaVersion: number;
  count: number;
  lastBackupAt: number | null;
  latest: { name: string; createdAt: string; createdAtMs: number; dbBytes: number; integrity: string } | null;
  running: boolean;
  restoring: boolean;
  restore: {
    status: string;
    inProgress: boolean;
    phase?: string;
    finishedAt?: number;
    error?: string;
    rolledBack?: boolean;
  };
  policy: { enabled: boolean; intervalHours: number; pruneEnabled: boolean; dailyKeep: number; weeklyKeep: number };
  freeBytes: number;
}

export interface MarkerType {
  id: number;
  name: string;
  color: string;
  icon: string;
  description: string;
  markerCount?: number;
  createdAt?: number;
}

export interface MapMarker {
  id: number;
  typeId: number | null;
  typeName: string | null;
  typeColor: string | null;
  typeIcon: string | null;
  name: string;
  latitude: number;
  longitude: number;
  notes: string;
  createdAt?: number;
  updatedAt?: number;
}

export interface FlapEvent {
  id: string;
  outageId: number;
  deviceId: number;
  deviceName: string;
  deviceIp: string;
  kind: 'up' | 'down';
  ts: number;
  cause: string;
  durationSec: number | null;
}

export interface FlapsData {
  hours: number;
  from: number;
  to: number;
  bucketMs: number;
  series: { t: number; down: number; up: number }[];
  items: FlapEvent[];
}

export interface SimultaneousCluster {
  start: number;
  end: number;
  durationSec: number;
  count: number;
  devices: { id: number; name: string }[];
}

export interface SimultaneousData {
  hours: number;
  from: number;
  to: number;
  bucketMs: number;
  series: { t: number; concurrent: number }[];
  items: SimultaneousCluster[];
  overlapping: number;
}

export interface OutageTimelineBar {
  id: number;
  start: number;
  end: number;
  open: boolean;
  cause: string;
}

export interface OutageTimelineData {
  hours: number;
  from: number;
  to: number;
  total: number;
  devices: { deviceId: number; name: string; ip: string; bars: OutageTimelineBar[] }[];
}

export interface TopOutageDevice {
  id: number;
  name: string;
  ip: string;
  status: DeviceStatus;
  groupName: string | null;
  groupColor: string | null;
  outages: number;
  downtimeSec: number;
  lastOutageAt: number | null;
}

export interface EngineStatus {
  running: boolean;
  /** نمونهٔ رهبر موتور (تنها نمونه‌ای که Ping می‌زند) */
  leader?: boolean;
  mode: string;
  icmpAvailable: boolean | null;
  interval: number;
  maxWorkers: number;
  inflight: number;
  cycles: number;
  checksRun: number;
  lastRunAt: number | null;
  startedAt: number | null;
  errors: number;
  skipped: number;
}

/** یک ردیف آمار «تعداد و وضعیت اتصال» در ویجت‌های تفکیک داشبورد */
export interface DeviceBreakdownRow {
  label: string;
  total: number;
  up: number;
  down: number;
}

export interface DashboardData {
  kpis: {
    total: number;
    active: number;
    up: number;
    down: number;
    inactive: number;
    online: number;
    offline: number;
    warning: number;
    unknown: number;
    maintenance: number;
    disabled: number;
    monitoring: number;
    openOutages: number;
  };
  health: {
    score: number;
    grade: { label: string; tone: string };
    availability: number;
    avgRtt: number | null;
    lossAvg: number | null;
    checks24h: number;
    alertsActive: number;
    alertCounts: Record<string, number>;
  };
  statusDistribution: { key: string; label: string; value: number; color: string }[];
  offlineTrend: { t: number; offline: number; devices: number }[];
  outagesPerDay: { day: string; count: number; downtimeSec: number }[];
  topLatency: {
    id: number;
    name: string;
    ip: string;
    status: DeviceStatus;
    avgRtt: number;
    maxRtt: number;
    lastRtt: number;
    lossPct: number;
    groupName: string | null;
    groupColor: string | null;
  }[];
  topDowntime: {
    id: number;
    name: string;
    ip: string;
    status: DeviceStatus;
    groupName: string | null;
    groupColor: string | null;
    outages: number;
    downtimeSec: number;
  }[];
  groupStatus: {
    id: number;
    name: string;
    color: string;
    total: number;
    online: number;
    offline: number;
    warning: number;
    uptime: number | null;
    avgRtt: number | null;
  }[];
  healthTrend: { day: string; availability: number; checks: number; health: number | null }[];
  avgRttTrend: { day: string; health?: number; avgRtt?: number | null }[];
  recentAlerts: Alert[];
  degraded: {
    id: number;
    name: string;
    ip: string;
    status: DeviceStatus;
    avgRtt: number | null;
    lossPct: number;
    uptime: number | null;
  }[];
  typeDistribution: { label: string; count: number; offline: number; warning: number }[];
  breakdowns: {
    type: DeviceBreakdownRow[];
    group: DeviceBreakdownRow[];
    vendor: DeviceBreakdownRow[];
    model: DeviceBreakdownRow[];
    tag: DeviceBreakdownRow[];
  };
  topLoss: {
    id: number;
    name: string;
    ip: string;
    status: DeviceStatus;
    lossPct: number;
    avgRtt: number | null;
    groupName: string | null;
    groupColor: string | null;
  }[];
  openOutages: {
    id: number;
    deviceId: number;
    deviceName: string;
    ip: string;
    status: DeviceStatus;
    startedAt: number;
    durationSec: number;
    groupName: string | null;
  }[];
  lastStatusChangeAt: number | null;
  engine: EngineStatus;
  settings: {
    siteName: string;
    latencyThreshold: number;
    lossThreshold: number;
    chartRange: ChartRange;
    engineMode: string;
    calendar: string;
  };
  generatedAt: number;
}

/** بخش «سلامت برنامه» از /api/status — مستقل از سلامت شبکه */
export interface AppHealth {
  db: { ok: boolean; sizeBytes: number | null };
  sse: { clients: number; peak: number; skippedFrames: number; deliveredFrames: number; droppedClients: number };
  backup: {
    enabled: boolean;
    count: number;
    lastBackupAt: number | null;
    running: boolean;
    restoring: boolean;
    ok: boolean;
  };
  disk: { freeBytes: number | null; minFreeBytes: number; ok: boolean };
  probe: { lastSuccessAt: number | null; lastStatusChangeAt: number | null };
  jobs: { queued: number; running: number; rejected: number };
  generatedAt: number;
}

export interface StatusData {
  server: { ok: boolean; ts: number; uptime: number };
  engine: EngineStatus & { stale: boolean; staleMs: number | null };
  devices: { total: number; up: number; down: number; inactive: number; monitoring: number };
  app: AppHealth;
  generatedAt: number;
}

export interface ReportRow {
  id: number;
  name: string;
  ip: string;
  deviceType: string;
  status: DeviceStatus;
  priority: Priority;
  groupName: string | null;
  groupColor: string | null;
  location: string;
  checks: number;
  okCount: number;
  failed: number;
  availability: number | null;
  minRtt: number | null;
  maxRtt: number | null;
  avgRtt: number | null;
  lossPct: number | null;
  outages: number;
  downtimeSec: number;
  mttrSec: number | null;
  mttrEvents?: number;
  mtbfSec: number | null;
  alerts: number;
}

export interface ReportData {
  range: { from: number; to: number; days: number };
  totals: {
    devices: number;
    checks: number;
    failed: number;
    outages: number;
    downtimeSec: number;
    alerts: number;
    availability: number | null;
    avgRtt: number | null;
    maxRtt: number;
    mttrSec: number;
    mttrEvents?: number;
    mttrExcluded?: number;
  };
  mttr?: MttrReport;
  items: ReportRow[];
  days: { day: string; checks: number; availability: number | null; avgRtt: number | null; lossPct: number | null }[];
  dailyOutages: { day: string; count: number; downtimeSec: number }[];
  causes: { label: string; count: number; downtimeSec: number }[];
  actions: { label: string; count: number; cost: number }[];
}

export interface Paged<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  pages: number;
}

export type AuthRole = 'admin' | 'operator' | 'viewer';

export interface AuthUser {
  id: number;
  username: string;
  role: AuthRole;
  roleLabel?: string;
  permissions?: string[];
  /** مجوزهای اختصاصیِ اعطاشده توسط مدیر (خارج از نقش پایه) */
  extraPermissions?: string[];
  displayName: string;
  disabled?: boolean;
  createdAt?: number;
  lastLoginAt?: number | null;
  locked?: boolean;
  lockedUntil?: number | null;
  failedLoginCount?: number;
}

/* --------------------------- Application Health --------------------------- */

export interface LatencyStats {
  count: number;
  mean?: number;
  p50: number;
  p95: number;
  p99: number;
  max: number;
}

export interface AppHealthData {
  generatedAt: number;
  ok: boolean;
  process: {
    uptimeSec: number;
    node: string;
    cpu: { processPct: number; systemPct: number; cores: number; loadAvg: number[] };
    memory: {
      rssBytes: number;
      heapTotalBytes: number;
      heapUsedBytes: number;
      externalBytes: number;
      arrayBuffersBytes: number;
      rssMb: number;
      heapUsedMb: number;
      heapTotalMb: number;
    };
    eventLoop: LatencyStats;
    queries: { count: number; errors: number; overall: LatencyStats };
    api: { count: number; serverErrors: number; overall: LatencyStats };
    handles: number | null;
  };
  db: {
    sizeBytes: number | null;
    walBytes: number | null;
    queries: {
      count: number;
      errors: number;
      slow: { thresholdMs: number; count: number; totalMs: number };
      overall: LatencyStats;
      top: { sql: string; count: number; avgMs: number; maxMs: number; errors: number; latency: LatencyStats }[];
      recentSlow: { sql: string; ms: number; at: number }[];
    };
  };
  engine: {
    running: boolean;
    leader: boolean;
    mode: string;
    simulation: boolean;
    activeProbes: number;
    maxWorkers: number;
    queueDepth: number;
    backlog: number;
    lastCycleAt: number | null;
    lastCycleMs: number | null;
    lastTickMs: number | null;
    lastTickReady: number;
    lastTickLaunched: number;
    checksRun: number;
    stalled: boolean;
    tickLagMs: number;
  };
  sse: {
    clients: number;
    peak: number;
    droppedClients: number;
    skippedFrames: number;
    deliveredFrames: number;
  };
  jobs: { queued: number; running: number; rejected: number; activeWorkers: number; maxConcurrency: number };
  api: {
    count: number;
    serverErrors: number;
    overall: LatencyStats;
    routes: { route: string; count: number; p50: number; p95: number; p99: number; max: number }[];
  };
  backup: {
    enabled: boolean;
    lastBackupAt: number | null;
    count: number;
    running: boolean;
    intervalHours: number | null;
  } | null;
  retention: {
    lastStatus: string;
    lastRunAt: number | null;
    lastFinishedAt: number | null;
    lastDeletedRows: number;
    nextRunAt: number | null;
    running: boolean;
  } | null;
  history: {
    t: number;
    cpuPct: number;
    rssMb: number;
    heapMb: number;
    eldP99: number;
    apiP95: number;
    dbP95: number;
  }[];
}

/* ------------------------- مدیریت و توسعه ------------------------- */

export interface MttrEvent {
  outageId: number;
  deviceId: number;
  deviceName: string;
  ip: string;
  startedAt: number;
  endedAt: number;
  durationSec: number;
  maintenanceId: number;
  action: string;
  technician: string;
  cause: string;
}

export interface MttrReport {
  avgSec: number | null;
  minSec: number | null;
  maxSec: number | null;
  count: number;
  excluded: number;
  totalOutages: number;
  events: MttrEvent[];
  eventsTruncated: boolean;
  byDevice: { id: number; name: string; ip: string; events: number; avgSec: number | null }[];
  criteria: string;
}

export interface DeviceTemplate {
  id: number;
  name: string;
  description: string;
  deviceType: string;
  settings: Record<string, unknown>;
  createdBy: string;
  createdAt: number;
  updatedAt: number;
  deviceCount?: number;
}

export interface TemplateField {
  key: string;
  label: string;
}

export interface DeviceAttachment {
  id: number;
  deviceId: number;
  fileName: string;
  mime: string;
  sizeBytes: number;
  kind: 'image' | 'file';
  uploadedBy: string;
  createdAt: number;
  downloadUrl: string;
}

export interface InstallationReport {
  range: { from: number; to: number; months: number; label: string };
  total: number;
  items: {
    id: number;
    name: string;
    ip: string;
    deviceType: string;
    status: DeviceStatus;
    installedAt: number;
    installedAtLabel: string;
    vendor: string;
    model: string;
    location: string;
    groupName: string | null;
    groupColor: string | null;
  }[];
  byType: { label: string; count: number }[];
  byMonth: { label: string; count: number }[];
}
/** یک سبد از گزارش آماری تجهیزات (یک تگ، مدل، محل، ماه نصب و…) */
export interface InventoryStatBucket {
  label: string;
  count: number;
  share: number;
  online: number;
  warning: number;
  offline: number;
  other: number;
  installed: number;
}

export type InventoryDimension =
  | 'tags'
  | 'models'
  | 'vendors'
  | 'types'
  | 'locations'
  | 'groups'
  | 'statuses'
  | 'priorities'
  | 'installMonths'
  | 'installYears';

/** آمار تجهیزات بر اساس تگ/مدل/محل/نوع/تاریخ نصب و ابعاد دیگر */
export interface InventoryStats {
  total: number;
  tagged: number;
  withModel: number;
  withLocation: number;
  withInstalled: number;
  generatedAt: number;
  dimensions: Record<InventoryDimension, InventoryStatBucket[]>;
}

/* ------------------------------------------------------------------ */
/* دیاگرام‌های ماژولار شبکه                                            */
/* ------------------------------------------------------------------ */

export type DiagramNodeType = 'device' | 'shape' | 'note' | 'group' | 'image' | 'diagram';
export type DiagramConnectionKind = 'fiber' | 'otn' | 'copper' | 'bandwidth' | 'radio' | 'modem';
export type DiagramLinkSide = 'top' | 'right' | 'bottom' | 'left';
export type DiagramShape = 'rect' | 'circle';

/** یک کامنت کوتاه روی گره یا لینک؛ همراه خود دیاگرام ذخیره می‌شود. */
export interface DiagramComment {
  id: string;
  text: string;
  author: string;
  createdAt: number;
}

/** دادهٔ مشترک همهٔ اجزای بوم؛ هر نوع فقط زیرمجموعه‌ای از آن را می‌نویسد. */
export interface DiagramNodeData extends Record<string, unknown> {
  label: string;
  /** کلید تجهیز در فهرست تجهیزات (switch، hub، …) */
  deviceType?: string;
  /** شناسهٔ تجهیز واقعی مانیتورینگ که این جزء از آن ساخته شده است */
  deviceId?: number;
  color?: string;
  model?: string;
  serial?: string;
  assetTag?: string;
  description?: string;
  shape?: DiagramShape;
  text?: string;
  /** نشانی IP تجهیز متصل؛ با همگام‌سازی از رکورد تجهیز به‌روز می‌شود */
  ip?: string;
  /** زمان آخرین همگام‌سازی نام/نوع/مدل با تجهیز واقعی */
  syncedAt?: number;
  /** نشانی تصویر پیوست‌شده (فقط برای جزء نوع image) */
  src?: string;
  /** شناسهٔ پیوست دیاگرام برای جایگزینی/حذف تصویر */
  attachmentId?: number;
  /** توضیح زیر تصویر */
  caption?: string;
  /** شناسهٔ دیاگرام مقصد (فقط برای جزء نوع diagram) */
  diagramId?: number;
  /** یادداشت‌های کاربر روی این جزء */
  comments?: DiagramComment[];
  /** فقط برای گروه: اجزای داخل کادر پنهان شده‌اند */
  collapsed?: boolean;
  /** فقط برای جزء پیوند: نوع و سمت‌های اتصال در نقشهٔ ارتباط */
  linkKind?: DiagramConnectionKind;
  fromSide?: DiagramLinkSide;
  toSide?: DiagramLinkSide;
}

export interface DiagramNode {
  id: string;
  type: DiagramNodeType;
  position: { x: number; y: number };
  width?: number;
  height?: number;
  data: DiagramNodeData;
}

export interface DiagramEdgeData extends Record<string, unknown> {
  kind: DiagramConnectionKind;
  label: string;
  comments?: DiagramComment[];
}

export interface DiagramEdge {
  id: string;
  source: string;
  target: string;
  sourceHandle: string;
  targetHandle: string;
  kind: DiagramConnectionKind;
  label: string;
  comments?: DiagramComment[];
}

export interface DiagramSummary {
  id: number;
  parentId: number | null;
  name: string;
  description: string;
  revision: number;
  nodeCount: number;
  edgeCount: number;
  createdBy: string;
  createdAt: number;
  updatedAt: number;
}

export interface DiagramDetail extends DiagramSummary {
  nodes: DiagramNode[];
  edges: DiagramEdge[];
}

/** پیوند دستی از یک دیاگرام به دیاگرام دیگر (جزء نوع diagram) */
export interface DiagramGraphLink {
  from: number;
  to: number;
  /** شناسهٔ جزء پیوند روی بوم دیاگرام مبدأ */
  nodeId: string;
  /** نام نمایشی همان جزء (برچسب یال) */
  nodeLabel: string;
  label: string;
  /** نوع ارتباط و سمت‌های انتخاب‌شده؛ پیوندهای قدیمی مقدار ندارند. */
  kind: DiagramConnectionKind;
  fromSide?: DiagramLinkSide;
  toSide?: DiagramLinkSide;
}

/** پیوندی که مقصدش حذف شده است؛ برای پاک کردن از بوم مبدأ */
export interface DiagramGraphBrokenLink {
  from: number;
  fromName: string;
  nodeId: string;
  nodeLabel: string;
  /** شناسهٔ دیاگرام حذف‌شده */
  to: number;
}

export interface DiagramGraphItem {
  id: number;
  parentId: number | null;
  name: string;
  description: string;
  nodeCount: number;
  edgeCount: number;
  revision?: number;
  updatedAt: number;
  inLinks: number;
  outLinks: number;
  childCount: number;
  brokenLinks: number;
}

export interface DiagramGraphStats {
  diagrams: number;
  links: number;
  children: number;
  broken: number;
  roots: number;
  orphans: number;
}

/** نمایش کلی ارتباط بین فایل‌های دیاگرام */
export interface DiagramGraph {
  items: DiagramGraphItem[];
  links: DiagramGraphLink[];
  broken: DiagramGraphBrokenLink[];
  stats: DiagramGraphStats;
}

/** تصویر/لوگوی پیوست‌شده به یک دیاگرام (برای جزء نوع image) */
export interface DiagramAttachment {
  id: number;
  diagramId: number;
  fileName: string;
  mime: string;
  sizeBytes: number;
  kind: string;
  uploadedBy: string;
  createdAt: number;
  downloadUrl: string;
}

/* ------------------------- مخزن اعتبارنامه ------------------------- */

/** نوع اعتبارنامهٔ تجهیز؛ با فهرست سمت سرور هم‌خوان است. */
export type CredentialKind =
  'ssh' | 'https' | 'telnet' | 'snmp' | 'console' | 'wifi' | 'api' | 'database' | 'mail' | 'other';

/**
 * یک ردیف مخزن اعتبارنامه. رمز هرگز در فهرست/جزئیات برنمی‌گردد؛ فقط
 * `hasSecret` و مسیر صریح `reveal` وجود دارد.
 */
export interface Credential {
  id: number;
  deviceId: number | null;
  deviceName: string | null;
  deviceIp: string | null;
  label: string;
  kind: CredentialKind;
  kindLabel: string;
  username: string;
  host: string;
  port: number | null;
  tags: string[];
  /** امتیاز ذخیره‌شده ۰..۴ (سرور محاسبه کرده است) */
  strength: number;
  strengthLabel: string;
  weak: boolean;
  weakReasons: string[];
  hasSecret: boolean;
  due: boolean;
  dueAt: number | null;
  lastRotatedAt: number | null;
  rotateEveryDays: number | null;
  createdBy: string;
  updatedBy: string;
  createdAt: number;
  updatedAt: number;
  /** فقط در جزئیات برمی‌گردد */
  notes?: string;
}

export interface CredentialSummary {
  total: number;
  weak: number;
  critical: number;
  detached: number;
  due: number;
  avgStrength: number;
  kinds: { kind: CredentialKind; label: string; count: number }[];
}

export interface CredentialKindOption {
  id: CredentialKind;
  label: string;
}

export interface CredentialList extends Paged<Credential> {
  search: string;
  kindLabels: CredentialKindOption[];
}

export interface CredentialReveal {
  id: number;
  label: string;
  username: string;
  secret: string;
}

/** ایرادهای بررسی امنیت خزانه */
export type CredentialIssue = 'weak' | 'reused' | 'breached';

export interface CredentialCheckupItem {
  id: number;
  label: string;
  kind: CredentialKind;
  kindLabel: string;
  deviceName: string | null;
  strength: number;
  strengthLabel: string;
  weakReasons: string[];
  issues: CredentialIssue[];
  /** چند ورودی همین رمز را دارند (برای ایراد تکراری) */
  sharedWith: number;
}

export interface CredentialCheckup {
  checked: number;
  weak: number;
  reused: number;
  breached: number;
  secure: number;
  unreadable: number;
  issues: number;
  items: CredentialCheckupItem[];
  generatedAt: number;
}

export interface CredentialImportError {
  row: number | null;
  label: string;
  issues: string[];
}

export interface CredentialImportResult {
  fileName?: string;
  total: number;
  created: number;
  skipped: number;
  failed: number;
  errors: CredentialImportError[];
}

/** گزینه‌های تولید رمز؛ با نرمال‌سازی سمت سرور هم‌خوان است. */
export interface PasswordGeneratorOptions {
  mode: 'random' | 'passphrase';
  length: number;
  lower: boolean;
  upper: boolean;
  digits: boolean;
  symbols: boolean;
  avoidAmbiguous: boolean;
  requireEach: boolean;
  words: number;
  separator: string;
  addNumber: boolean;
  capitalize: boolean;
  /** پیش‌فرض سرور: true — رمز تازه با رمزهای موجود مقایسه می‌شود */
  unique?: boolean;
}

export interface CredentialAssessment {
  score: number;
  label: string;
  weak: boolean;
  reasons: string[];
  entropyBits: number;
}

export interface GeneratedSecret {
  mode: 'random' | 'passphrase';
  value: string;
  charsetSize: number;
  entropyBits: number;
  options: PasswordGeneratorOptions;
  assessment: CredentialAssessment;
  /** رمز تولیدشده با رمزهای موجود در خزانه یکتا است */
  unique?: boolean;
}

/** بدنهٔ ساخت/ویرایش اعتبارنامه؛ `secret` فقط هنگام تعیین رمز فرستاده می‌شود. */
/* ---------------------------- مستندات ---------------------------- */
export interface DocHeading {
  id: string;
  text: string;
  level: 2 | 3;
}

export interface DocDocument {
  id: string;
  slug: string;
  group: 'course' | 'guides' | 'reports';
  title: string;
  summary: string;
  content: string;
  headings: DocHeading[];
  words: number;
  readingMinutes: number;
}

export interface DocGroup {
  id: 'course' | 'guides' | 'reports';
  label: string;
  description: string;
  docIds: string[];
}

export interface DocsLibrary {
  version: number;
  generatedAt: number;
  groups: DocGroup[];
  docs: DocDocument[];
}

export interface CredentialInput {
  label?: string;
  kind?: CredentialKind;
  deviceId?: number | null;
  username?: string;
  secret?: string;
  notes?: string;
  host?: string;
  port?: number | null;
  tags?: string[];
  rotateEveryDays?: number | null;
}

/* ------------------------- پایش سرورها ------------------------- */

export type ServerHealth = 'unknown' | 'ok' | 'warning' | 'critical';

export interface ServerMetric {
  id: number;
  ts: number;
  source: 'agent' | 'redfish' | 'ipmi' | 'demo';
  cpuPct: number | null;
  memTotalBytes: number | null;
  memUsedBytes: number | null;
  memPct: number | null;
  diskTotalBytes: number | null;
  diskUsedBytes: number | null;
  diskMaxPct: number | null;
  netRxBps: number | null;
  netTxBps: number | null;
  netRxErrors: number | null;
  netTxErrors: number | null;
  maxTempC: number | null;
  powerWatts: number | null;
  uptimeSec: number | null;
  health: ServerHealth;
}

export interface ServerLatest {
  agent: ServerMetric | null;
  redfish: ServerMetric | null;
  ipmi: ServerMetric | null;
  demo: ServerMetric | null;
  health: ServerHealth;
}

export interface ServerInventory {
  manufacturer: string;
  model: string;
  serial: string;
  biosVersion: string;
  bmcFirmware: string;
  cpuModel: string;
  cpuCores: number | null;
  cpuThreads: number | null;
  memoryTotalBytes: number | null;
  dimmCount: number | null;
  psuCount: number | null;
  osName: string;
  osVersion: string;
  raw?: Record<string, unknown>;
  updatedAt: number;
}

export interface ServerDisk {
  key: string;
  source: string;
  kind: 'volume' | 'physical' | string;
  name: string;
  mount: string;
  filesystem: string;
  totalBytes: number | null;
  freeBytes: number | null;
  usedPct: number | null;
  health: ServerHealth;
  temperatureC: number | null;
  wearPct: number | null;
  readErrors: number | null;
  writeErrors: number | null;
  powerOnHours: number | null;
  updatedAt: number;
}

export interface ServerNic {
  key: string;
  source: string;
  name: string;
  mac: string;
  speedBps: number | null;
  rxBps: number | null;
  txBps: number | null;
  rxErrors: number | null;
  txErrors: number | null;
  linkStatus: string;
  updatedAt: number;
}

export interface ServerSensor {
  key: string;
  source: string;
  name: string;
  type: 'temperature' | 'fan' | 'voltage' | 'power' | 'other' | string;
  reading: number | null;
  unit: string;
  status: ServerHealth;
  upperCritical: number | null;
  upperCaution: number | null;
  lowerCaution: number | null;
  lowerCritical: number | null;
  updatedAt: number;
}

export interface ServerSummary {
  id: number;
  name: string;
  osHostname: string;
  osIp: string;
  vendor: string;
  model: string;
  serial: string;
  location: string;
  rack: string;
  enabled: boolean;
  agentConfigured: boolean;
  agentKeyPrefix: string;
  agentRegisteredAt: number | null;
  bmcIp: string;
  bmcProtocol: 'redfish' | 'ipmi' | 'smcipmi' | 'demo' | 'none';
  bmcUsername: string;
  hasBmcPassword: boolean;
  bmcVerifyTls: boolean;
  bmcHasCa: boolean;
  bmcSystemId: string;
  bmcChassisId: string;
  pollIntervalSec: number;
  alertEnabled: boolean;
  alertCpuPct: number;
  alertMemPct: number;
  alertTempC: number;
  lastPollAt: number | null;
  lastPollOk: boolean | null;
  lastPollError: string;
  lastAgentAt: number | null;
  lastAgentError: string;
  lastSeenAt: number | null;
  stale: boolean;
  createdAt: number;
  updatedAt: number;
  openAlerts: number;
  latest: ServerLatest;
}

export interface ServerDetail extends ServerSummary {
  inventory: ServerInventory | null;
  disks: ServerDisk[];
  nics: ServerNic[];
  sensors: ServerSensor[];
}

export interface ServerList {
  items: ServerSummary[];
  summary: {
    total: number;
    enabled: number;
    online: number;
    stale: number;
    healthy: number;
    warning: number;
    critical: number;
    unknown: number;
    avgCpuPct: number | null;
    maxTempC: number | null;
  };
}

export interface ServerSeriesPoint {
  t: number;
  cpuPct: number | null;
  memPct: number | null;
  diskMaxPct: number | null;
  netRxBps: number | null;
  netTxBps: number | null;
  maxTempC: number | null;
  powerWatts: number | null;
  health: ServerHealth;
}

export interface ServerSeries {
  range: string;
  bucketMs: number;
  from: number;
  to: number;
  points: ServerSeriesPoint[];
}

export interface ServerSensorSeriesPoint {
  t: number;
  reading: number;
}

export interface ServerSensorSeriesItem {
  key: string;
  name: string;
  type: string;
  unit: string;
  status: ServerHealth;
  upperCaution: number | null;
  upperCritical: number | null;
  points: ServerSensorSeriesPoint[];
}

export interface ServerSensorSeries {
  range: string;
  bucketMs: number;
  from: number;
  to: number;
  /** شمار سنسورهای ثبت‌شده در snapshot فعلی، تفکیک‌شده بر اساس نوع */
  available: { temperature: number; fan: number };
  sensors: ServerSensorSeriesItem[];
}

export interface ServerMutationResult {
  server: ServerSummary;
  agentToken: string | null;
}

export type ServerInput = Record<string, unknown>;

/* ------------------------- پایش سوییچ‌ها ------------------------- */
/**
 * مدل‌های پشتیبانی‌شده. «خانواده» فقط نحوهٔ خواندن MIB و برچسب پورت‌ها را عوض
 * می‌کند؛ بقیهٔ رابط کاربری یکسان می‌ماند. `generic` برای سوییچ‌هایی است که
 * فقط MIB استاندارد IF-MIB را پاسخ می‌دهند.
 */
export type SwitchFamily = 'cbs350' | 'catalyst9200' | 'generic';

export type SwitchHealth = 'ok' | 'warning' | 'critical' | 'unknown';

/**
 * وضعیت نمایشی هر پورت. این پنج حالت از سه منبع SNMP ساخته می‌شوند:
 * ifAdminStatus، ifOperStatus و شمارنده‌های خطا/ترافیک.
 */
export type SwitchPortState = 'active' | 'idle' | 'down' | 'disabled' | 'error';

export interface SwitchPortCounts {
  total: number;
  up: number;
  active: number;
  idle: number;
  down: number;
  disabled: number;
  error: number;
}

export interface SwitchSystem {
  sysName: string;
  sysDescr: string;
  sysObjectId: string;
  serial: string;
  firmware: string;
  hardware: string;
  uptimeSec: number | null;
  bootAt: number | null;
  mgmtVlan: number;
  mgmtIp: string;
  snmpUser: string;
  snmpAuth: string;
  snmpPriv: string;
  snmpProfile: string;
  pollIntervalSec: number;
  timeoutMs: number;
  retries: number;
  stackMembers: number;
  poeBudgetW: number | null;
  poeUsedW: number | null;
  tempC: number | null;
  psuStatus: 'ok' | 'degraded';
  fanStatus: 'ok' | 'fail';
}

export interface SwitchPort {
  /** ifIndex واقعی سوییچ؛ کلید پایدار برای تاریخچه */
  index: number;
  /** شمارهٔ عضو استک؛ برای سوییچ مستقل همیشه ۱ است */
  member: number;
  /** همان برچسبی که سوییچ گزارش می‌کند؛ عمداً ترجمه نمی‌شود */
  name: string;
  short: string;
  kind: 'copper' | 'sfp';
  adminUp: boolean;
  operUp: boolean;
  state: SwitchPortState;
  speedMbps: number | null;
  duplex: 'full' | 'half' | null;
  vlan: number | null;
  vlanMode: 'access' | 'trunk';
  alias: string;
  macCount: number;
  rxBps: number | null;
  txBps: number | null;
  errors: number;
  discards: number;
  crcErrors: number;
  poeWatts: number | null;
  lastChangeAt: number | null;
  flapCount: number;
}

export interface SwitchMacEntry {
  mac: string;
  port: number;
  portName: string;
  vlan: number;
  type: 'dynamic' | 'static';
  ageSec: number;
  vendor: string;
  duplicate: boolean;
}

export interface SwitchEvent {
  id: string;
  at: number;
  severity: 'info' | 'warning' | 'critical';
  kind: 'link' | 'snmp' | 'poe' | 'error';
  port: string | null;
  message: string;
}

export interface SwitchPortTrafficPoint {
  t: number;
  rx: number | null;
  tx: number | null;
}

export interface SwitchPortTraffic {
  port: number;
  from: number;
  to: number;
  /** فاصلهٔ نمونه‌ها؛ در حالت ۱ ساعته ۶۰٬۰۰۰ میلی‌ثانیه */
  bucketMs: number;
  points: SwitchPortTrafficPoint[];
}

export interface SwitchSummary {
  id: number;
  name: string;
  ip: string;
  family: SwitchFamily;
  model: string;
  location: string;
  role: string;
  enabled: boolean;
  health: SwitchHealth;
  stale: boolean;
  lastPollAt: number | null;
  lastPollOk: boolean | null;
  lastPollError: string;
  counts: SwitchPortCounts;
  rxBps: number;
  txBps: number;
  macCount: number;
  openAlerts: number;
  firmware: string;
  uptimeSec: number | null;
  mgmtVlan: number;
  /** منبع داده: `snmp` برای دادهٔ واقعی سرور، `demo` برای دادهٔ نمایشی صفحهٔ سوییچ */
  source: 'snmp' | 'demo';
}

export interface SwitchDetail extends SwitchSummary {
  system: SwitchSystem;
  ports: SwitchPort[];
  macs: SwitchMacEntry[];
  events: SwitchEvent[];
}

/* ------------------------------------------------------------------ */
/* API پایش سوییچ                                                      */
/* ------------------------------------------------------------------ */

export interface SwitchSpark {
  rx: number[];
  tx: number[];
}

export interface SwitchListItem extends SwitchSummary {
  spark?: SwitchSpark;
}

export interface SwitchList {
  items: SwitchListItem[];
  generatedAt: number;
}

export interface SwitchSeriesBucket {
  t: number[];
  rx: (number | null)[];
  tx: (number | null)[];
}

export interface SwitchSeries {
  bucketMs: number;
  from: number;
  to: number;
  series: Record<string, SwitchSeriesBucket>;
}

export type SwitchDiagnoseStep = 'udp' | 'engine' | 'auth' | 'ifCount' | 'sampleWalk';

export interface SwitchDiagnoseResult {
  ok: boolean;
  steps: { step: SwitchDiagnoseStep; ok: boolean; ms: number; detail: string }[];
  durationMs: number;
  errorCode?: string;
}

export interface SwitchInput {
  name: string;
  host: string;
  family: SwitchFamily;
  model?: string;
  location?: string;
  role?: string;
  mgmtVlan?: number | null;
  pollIntervalSec?: number;
  timeoutMs?: number;
  retries?: number;
  snmpUser: string;
  authProto?: string;
  privProto?: string;
  authKey?: string;
  privKey?: string;
  enabled?: boolean;
}
