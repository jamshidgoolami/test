# قرارداد API نگار (یادداشت‌ها)

این سند قرارداد مسیرهای `/api/negar/*` را در حالت تعبیه‌شده داخل NetWatch خلاصه
می‌کند: هویت، جداسازی فضای کاری، مجوزها، شکل خطا، احراز هویت و بکاپ JSON.

---

## ۱. هویت و فضای کاری

- هویت هر درخواست **فقط** از نشست تأییدشدهٔ NetWatch (`req.user` پس از
  `requireAuth` و بررسی CSRF/Origin) گرفته می‌شود و از طریق
  `AsyncLocalStorage` به لایهٔ سرویس‌های نگار می‌رسد.
- هیچ هدر، پارامتر کوئری، فیلد بدنه یا هدر `Authorization` نمی‌تواند کاربر یا
  فضای کاری را جعل کند.
- برای هر کاربر NetWatch یک کاربر نگار با ایمیل
  `<username.toLowerCase()>@netwatch.local` و یک فضای کاری جداگانه ساخته
  می‌شود. تمام سرویس‌ها (یادداشت، پوشه، تگ، نسخه، پیوست، جست‌وجو، بکاپ JSON)
  با `workspaceId` همان کاربر محدود می‌شوند.
- دادهٔ فضای کاری قدیمی (`demo@negar.local`) در اولین درخواست یک کاربر
  Administrator (ترجیحاً `admin`) یک‌بار به‌صورت idempotent منتقل می‌شود؛ این
  مهاجرت در جدول `negar_identity_migrations` و رویداد حسابرسی
  `notes_legacy_workspace_migrated` ثبت می‌شود. سایر کاربران فضای کاری خالی
  مخصوص خود می‌گیرند.

## ۲. مجوزها

| عملیات | مجوز لازم |
| --- | --- |
| `GET/HEAD` مسیرهای عادی نگار (bootstrap، یادداشت‌ها، جست‌وجو، پیوست‌ها، health) | `notes:read` |
| `POST/PUT/PATCH/DELETE` مسیرهای نگار | `notes:write` |
| دریافت `GET /api/negar/backup` (JSON) | `notes:write` |
| `POST /api/negar/backup/restore` (JSON) | `notes:write` |

Viewer فقط `notes:read` دارد؛ در UI نیز کنترل‌های نوشتن/حذف/بازیابی را نمی‌بیند و
در صورت ارسال درخواست نوشتن، سرور با `403` پاسخ می‌دهد.

## ۳. شکل پاسخ‌ها و خطاها

- پاسخ موفق: JSON با ساختار مسیر مربوطه (اغلب مستقیم بدنهٔ داده یا
  `{ ok: true, ... }` در health).
- خطا: بدنهٔ استاندارد
  `{ "error": { "code": "<CODE>", "message": "<پیام>", "details"?: ... } }`.
  کدهای رایج: `FORBIDDEN` (403)، `UNAUTHORIZED` (401)، `NOT_FOUND` (404),
  `VALIDATION_ERROR` / `INVALID_JSON` (400/422)، `PAYLOAD_TOO_LARGE` (413)،
  `UNSUPPORTED_MEDIA_TYPE` (415)، `CONFLICT` / `VERSION_CONFLICT` (409)،
  `CROSS_ORIGIN_REQUEST` (403).
- برای `403` نگار پیام «شما اجازهٔ ویرایش یادداشت‌ها را ندارید.» برمی‌گردد.
- کلاینت `web/src/features/notes/lib/api-client.ts` هم بدنهٔ استاندارد
  `{ error: { code, message } }` و هم شکل ساده `{ error: "..." }` را نگاشت
  می‌کند؛ بر اساس status نیز کد پایدار (`401→UNAUTHORIZED`، `403→FORBIDDEN`،
  `409→CONFLICT`، `413→PAYLOAD_TOO_LARGE`، `415→UNSUPPORTED_MEDIA_TYPE`)
  تعیین می‌شود و UI پیام فارسی متناظر (مانند
  «شما اجازهٔ ویرایش یادداشت‌ها را ندارید.») را نمایش می‌دهد، نه پیام عمومی.

## ۴. احراز هویت و مسیرهای سیستمی

- ورود/خروج فقط از مسیرهای اصلی NetWatch (`/api/auth/login` و
  `/api/auth/logout`) انجام می‌شود. مسیرهای نگار
  `POST /api/negar/auth/login` و `POST /api/negar/auth/logout` عمداً غیرفعال‌اند
  تا نشست موازی یا دورزدن احراز هویت اصلی ایجاد نشود و با `404` و بدنهٔ
  استاندارد `NOT_FOUND` پاسخ می‌دهند.
- `GET /api/negar/health` با نشست معتبر NetWatch (مجوز `notes:read`) پاسخ `200`
  با JSON سلامت (`ok`, `database`, `time`, `uptimeSeconds`) یا `503` در خطای
  پایگاه‌داده می‌دهد و همان قواعد Authorization/CSRF/Origin سایر مسیرهای
  `/api/negar` را دارد.
- کد سمت سرور نگار دیگر هیچ وابستگی به `next/server` یا بستهٔ `next` ندارد و
  هندلرها با `Request`/`Response` استاندارد و helperهای داخلی اجرا می‌شوند.

## ۵. بکاپ JSON نگار

- `GET /api/negar/backup` فقط با `notes:write` و فقط برای فضای کاری خود کاربر
  خروجی JSON (`negar-backup-v1`) می‌دهد؛ Viewer پاسخ `403` می‌گیرد.
- `POST /api/negar/backup/restore` فقط با `notes:write` مجاز است، فقط فضای
  کاری `ctx.workspaceId` همان فراخوان را تغییر می‌دهد و هر payload که
  workspace/owner/user دیگری را در `backup.workspace` (یا فیلدهای سطح بالا
  `workspaceId`/`userId`/`ownerId`) اعلام کند با `403 FORBIDDEN` رد می‌شود.
  فیلدهای شناسه از payload برای تعیین مقصد استفاده نمی‌شوند.
- این بکاپ JSON **جایگزین پشتیبان کامل NetWatch نیست**؛ پشتیبان کامل
  `/api/system/backups` شامل پایگاه‌دادهٔ PGlite نگار، پیوست‌های نگار،
  SQLite،MBTiles و کلید اعتبارنامه است (به
  [پشتیبان‌گیری](11-backup-restore.md) مراجعه کنید).
