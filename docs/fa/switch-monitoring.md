# پایش سوییچ‌های سیسکو (CBS350 و Catalyst 9200)

> **این سند طرح است، ولی رابط کاربری آن ساخته و تأیید شده است.** صفحه‌های `/switches` و `/switches/:id` با دادهٔ نمایشی کامل کار می‌کنند؛ لایهٔ شبکه (SNMP) هنوز نوشته نشده. هدف این سند، ثبت تصمیم‌های فنی و قراردادهای دقیق است تا پیاده‌سازی بک‌اند بدون ابهام شروع شود.
>
> **هشدار دامنه:** SNMP در نسخهٔ ۱.۴ به‌طور کامل از NetWatch حذف شد (کامیت `07ba72c`، Migration 11 با نام `retired-snmp-removal`). پس این ماژول **دامنهٔ جدید** است، نه احیای یک قابلیت موجود. هر جا در این سند از SNMP حرف می‌زنیم، منظور پیاده‌سازی تازه با تست و مستندات خودش است.

## ۱. خلاصهٔ اجرایی

| موضوع        | تصمیم                                                                     |
| ------------ | ------------------------------------------------------------------------- |
| جدایی داده   | جدول‌های مستقل `switches` / `switch_*`؛ **نه** افزودن ستون به `devices`   |
| مسیر داده    | **فقط SNMP v3**؛ syslog/SSH خارج از دامنهٔ نسخهٔ اول                      |
| کلاینت SNMP  | `net-snmp` (JS خالص، بدون بایناری بومی) + پوستهٔ محدودکنندهٔ داخلی        |
| Schema       | Migration **۲۷**                                                          |
| مجوزها       | `switches:read` برای همهٔ نقش‌ها، `switches:write` برای operator و بالاتر |
| حالت         | فقط خواندن؛ هیچ عملیات نوشتنی روی سوییچ (بدون SNMP SET)                   |
| مدل‌ها       | CBS350 و Catalyst 9200 (به‌علاوهٔ حالت عمومی برای مدل ناشناخته)           |
| مقیاس        | ≈ ۲۰ سوییچ، تا ~۱۰۰۰ پورت                                                 |
| نمایش        | فهرست با شمارش پورت + جزئیات با Faceplate بالای صفحه                       |
| دقت ترافیک   | ۱ دقیقه برای هر پورت                                                      |
| نگهداشت      | دو لایه: خام ۶۰ ثانیه‌ای (۴۸ ساعت) + ساعتی (۳۰ روز)                       |
| پیش‌نیاز محیط | **VLAN مدیریت جدا** از شبکهٔ کاربری                                       |

## ۲. دامنه

### در دامنه

* ثبت سوییچ با نام، IP، مدل، محل و اعتبارنامهٔ SNMPv3.
* کشف خودکار تعداد پورت‌ها از `ifDescr`/`ifName` (بدون وارد کردن دستی ۴۸ پورت).
* شمارش **کل / متصل / فعال / بی‌کار / قطع / غیرفعال** پورت‌ها در فهرست و جزئیات.
* Faceplate تصویری با رنگ وضعیت هر پورت، در بالای صفحهٔ جزئیات.
* جدول پورت‌ها با وضعیت، سرعت، VLAN، PoE، شمار MAC و **نمودار ترافیک یک‌ساعتهٔ کوچک و پهن** برای هر پورت.
* جدول MAC یادگیری‌شده به تفکیک پورت.
* همسایه‌های LLDP/CDP (برای فهمیدن «این پورت به چه چیزی وصل است»).
* رویدادهای تغییر وضعیت پورت و هشدارهای آستانه‌ای در مرکز هشدار موجود.
* دیده‌شدن IP مدیریت سوییچ در `/devices` به‌عنوان یک دستگاه پینگ عادی (پایین را ببینید).

### خارج از دامنه (صریح)

* **هر عملیات نوشتنی روی سوییچ**: enable/disable پورت، PoE cycle، تغییر VLAN، ری‌استارت. این ماژول SNMP SET ندارد و UI هیچ دکمهٔ کنترلی نمایش نمی‌دهد.
* **SNMP v1/v2c و community string**: فقط v3. نه فرم v2c، نه ستون `snmp_community_enc`، نه هشدار «community امن نیست».
* کشف شبکه (Network Discovery) و نقشهٔ توپولوژی خودکار؛ فقط همسایه‌های یک‌گامی ذخیره می‌شوند.
* دریافت Trap و Syslog به‌صورت سرور شنونده. در فاز ۱ فقط Poll فعال.
* مدل‌های غیر از CBS350 / Catalyst 9200 به‌صورت تضمین‌شده؛ مدل داده عمومی است و هر سوییچ استاندارد دیگری با نام `generic` خوانده می‌شود، ولی تست فقط روی این دو خانواده انجام می‌شود.

### پیش‌نیاز محیطی: VLAN مدیریت جدا

Polling با SNMPv3 انجام می‌شود و اعتبارنامه روی شبکه رد و بدل می‌شود؛ همچنین پاسخ‌ها شامل کل جدول MAC و توپولوژی است. بنابراین:

* IP مدیریتی سوییچ‌ها باید در یک **VLAN مدیریت اختصاصی** باشد که فقط سرور NetWatch و ایستگاه‌های مدیریت به آن دسترسی دارند.
* ACL روی خود سوییچ باید فقط IP سرور NetWatch را برای UDP/161 مجاز کند و بقیه را drop کند.
* این پیش‌نیاز در چک‌لیست نصب (پیوست الف) و در `docs/fa/08-security.md` مستند می‌شود و در فرم افزودن سوییچ به‌صورت یادآوری نشان داده می‌شود.
* برای Catalyst 9200 که معمولاً در هسته/توزیع است، این جداسازی سخت‌گیرانه‌تر لازم است؛ چون یک خطای پیکربندی می‌تواند کل شبکه را در معرض دید بگذارد.

## ۳. شناخت دستگاه‌ها

دو خانواده در دامنه هستند. هر دو SNMP استاندارد دارند، ولی در نام‌گذاری پورت، پشته‌سازی و برخی زیردرخت‌ها فرق می‌کنند؛ به همین دلیل یک ستون `family` کل رفتار Faceplate و پارس را تعیین می‌کند.

### ۳.۱ Cisco Business 350 (CBS350)

خانوادهٔ CBS350 یک سوییچ مدیریت‌شدهٔ لایهٔ ۲/۳ با فرم‌فکتورهای ۸ تا ۴۸ پورت است. نکات مؤثر بر طراحی:

| ویژگی | اثر طراحی |
|---|---|
| تنوع مدل (۸/۱۶/۲۴/۴۸ پورت، ۲ یا ۴ uplink، نسخهٔ PoE و non-PoE، مدل‌های Multigigabit و ۱۰G) | تعداد و چیدمان پورت **نباید hard-code** شود؛ از SNMP خوانده شود و مدل فقط برای چیدمان Faceplate و اعتبارسنجی استفاده می‌شود |
| حداکثر ۴ سوییچ در استک | ستون `stack_member` و کلید یکتای `(switch_id, stack_member, if_index)` لازم است |
| پورت‌های combo (RJ45/SFP) | یک `ifIndex` ممکن است دو رسانه داشته باشد؛ فیلد `media` و نمایش «Combo» |
| PoE روی مدل‌های P/FP | نیاز به بودجهٔ توان و توان هر پورت (POWER-ETHERNET-MIB) |
| بدون REST API مستند | SNMP تنها مسیر پایدار است؛ CLI/SSH برای تشخیص دستی، نه Poll دوره‌ای |

### ۳.۲ Cisco Catalyst 9200

Catalyst 9200 سوییچ دسترسی/توزیع سازمانی است و در این شبکه احتمالاً در لایهٔ توزیع یا هسته قرار می‌گیرد. تفاوت‌های مهم:

| ویژگی | اثر طراحی |
|---|---|
| نام پورت بلند: `GigabitEthernet1/0/1` یا `TenGigabitEthernet1/1/1` | **برچسب فنی عیناً از SNMP خوانده و نمایش داده می‌شود**؛ هیچ کوتاه‌سازی یا فارسی‌سازی‌ای روی آن انجام نمی‌شود. کوتاه‌سازی فقط برای جاهای تنگ با `title` کامل مجاز است |
| مدل‌های ۲۴/۴۸ پورت با ماژول‌های uplink قابل تغییر | تعداد پورت uplink از SNMP (`ifHighSpeed ≥ 10000`) تشخیص داده می‌شود، نه از نام مدل |
| StackWise-160 / StackWise-480 | پشته تا ۸ عضو؛ `stack_members` از `ifName` شمارش می‌شود، با سقف ایمنی ۸ |
| PoE+ و PoE++ (802.3at/bt) | بودجهٔ توان بالاتر (تا ۱۴۴۰W)؛ نمایش همان‌طور، فقط عدد بزرگ‌تر |
| CISCO-PROCESS-MIB و CISCO-ENTITY-SENSOR-MIB | دما و وضعیت PSU/Fan دقیق‌تر از CBS350 در دسترس است |
| `ifName` همیشه پر است | منبع اصلی نام پورت `ifName` است و `ifDescr` فقط fallback |

**قاعدهٔ مشترک:** فیلتر پورت `ifType ∈ {6, 117}` است (CBS350 گاهی uplink را `117` گزارش می‌کند) و تفکیک مسی/SFP از **سرعت + الگوی نام** انجام می‌شود، نه از `ifType`.

### ۳.۳ پیش‌فرض‌های مدل (فقط برای چیدمان Faceplate)

این جدول در کد به‌صورت ثابت (`SWITCH_MODELS`) نگه داشته می‌شود، نه در پایگاه‌داده. مقدار واقعی همیشه از SNMP تأیید می‌شود و در صورت اختلاف، **دادهٔ SNMP برنده است**.

| الگو | خانواده | پورت مسی | Uplink | PoE |
|---|---|---|---|---|
| `CBS350-8T-E-2G` | cbs350 | ۸ | ۲×1G | — |
| `CBS350-8P-E-2G` | cbs350 | ۸ | ۲×1G | ✔ |
| `CBS350-16T-E-2G` | cbs350 | ۱۶ | ۲×1G | — |
| `CBS350-24T-4G` | cbs350 | ۲۴ | ۴×1G | — |
| `CBS350-24P-4G` | cbs350 | ۲۴ | ۴×1G | ✔ |
| `CBS350-48T-4G` | cbs350 | ۴۸ | ۴×1G | — |
| `CBS350-48P-4G` | cbs350 | ۴۸ | ۴×1G | ✔ |
| `CBS350-24T-4X` | cbs350 | ۲۴ | ۴×10G | — |
| `CBS350-48FP-4X` | cbs350 | ۴۸ | ۴×10G | ✔ full |
| `CBS350-8MGP-2X` | cbs350 | ۸ | ۲×10G | ✔ multigig |
| `CBS350-24NGP-4X` | cbs350 | ۲۴ | ۴×10G | ✔ multigig |
| `CBS350-48NGP-4X` | cbs350 | ۴۸ | ۴×10G | ✔ multigig |
| `C9200-24T` | catalyst9200 | ۲۴ | ۴×1G (ماژول) | — |
| `C9200-48T` | catalyst9200 | ۴۸ | ۴×1G (ماژول) | — |
| `C9200-24P` | catalyst9200 | ۲۴ | ۴×1G (ماژول) | ✔ |
| `C9200-48P` | catalyst9200 | ۴۸ | ۴×1G (ماژول) | ✔ |
| `C9200L-24T-4G` | catalyst9200 | ۲۴ | ۴×1G | — |
| `C9200L-48P-4G` | catalyst9200 | ۴۸ | ۴×1G | ✔ |
| `C9200L-24P-4X` | catalyst9200 | ۲۴ | ۴×10G | ✔ |

اگر مدل ناشناخته بود: `port_count` از تعداد ردیف‌های `ifTable` با `ifType ∈ {6, 117}` محاسبه می‌شود و Faceplate با چیدمان عمومی (دو ردیف مساوی + یک ردیف uplink) رسم می‌شود. هیچ‌وقت خطا نمی‌دهیم؛ فقط برچسب «مدل نامشخص» می‌خورد.

## ۴. مسیرهای جمع‌آوری داده

| مسیر | چه می‌دهد | هزینه | تصمیم |
|---|---|---|---|
| **SNMP v3 (authPriv)** | وضعیت پورت، شمارنده، MAC، LLDP، PoE، دما | پیچیده‌تر از v2c، ~۲ برابر CPU | **تنها مسیر مجاز** |
| SNMP v1/v2c | همان | سبک | **حذف‌شده**؛ حتی در فرم ثبت سوییچ هم انتخاب‌پذیر نیست |
| SSH / CLI | خروجی `show interface status` | نیاز به اسکریپت‌پذیری CLI و مدیریت کلید | فقط تشخیص دستی خارج از برنامه؛ در برنامه پیاده نمی‌شود |
| Syslog | link up/down لحظه‌ای | نیاز به شنوندهٔ UDP | خارج از دامنهٔ نسخهٔ اول |
| Cisco Business Dashboard / DNA Center | فقط GUI یا API سنگین | — | خارج از دامنه |

**نتیجه:** طراحی روی SNMPv3 بنا می‌شود، ولی لایهٔ `collect.js` را طوری می‌نویسیم که بعداً منبع دیگری (syslog) کنارش بنشیند بدون تغییر جدول‌ها.

### ۴.۱ چرا فقط v3

* v1/v2c رمز (community) را **بدون رمزنگاری** روی شبکه می‌فرستد؛ هر کسی با دسترسی به همان VLAN می‌تواند آن را ببیند و کل جدول MAC و پیکربندی را بخواند.
* پشتیبانی از دو مسیر یعنی دو برابر کد، دو برابر تست و دو برابر حالت خطا در UI؛ در حالی که هر دو خانوادهٔ CBS350 و Catalyst 9200 v3 را کامل پشتیبانی می‌کنند.
* الزام سازمانی: فقط `authPriv` (احراز هویت + رمزنگاری). `noAuthNoPriv` و `authNoPriv` در مدل داده مجاز هستند ولی در فرم با هشدار زرد نمایش داده می‌شوند و پیش‌فرض `authPriv` است.
* پروتکل‌ها: `sha` (یا `sha256` اگر دستگاه پشتیبانی کرد) و `aes`؛ `md5`/`des` فقط برای سازگاری با تجهیزات قدیمی‌تر، با برچسب «ضعیف».
* از این تصمیم نتیجه می‌شود که **هیچ فیلد community و هیچ رمزنگاری community در Schema لازم نیست** — یک ستون و یک مسیر کد کمتر، و یک کلاس خطای امنیتی حذف می‌شود.

## ۵. معماری

```
┌─────────────────────────────────────────────────────────────────┐
│  web/src/pages/Switches.tsx        (فهرست + جست‌وجو + شمارش)     │
│  web/src/pages/SwitchDetail.tsx    (Faceplate + جدول پورت + MAC) │
└───────────────────────────┬─────────────────────────────────────┘
                            │  /api/switches/*
┌───────────────────────────▼─────────────────────────────────────┐
│  server/routes/switches.js        ← routePermission(read/write)  │
└───────────────────────────┬─────────────────────────────────────┘
                            │
┌───────────────────────────▼─────────────────────────────────────┐
│  server/switch-monitoring/                                       │
│   ├── store.js     خواندن/نوشتن، publicSwitch، شمارش پورت‌ها      │
│   ├── poller.js    زمان‌بندی (5s tick، CONCURRENCY، due rows)     │
│   ├── collect.js   ارکستراسیون: walk ها → normalize → persist     │
│   ├── snmp.js      پوستهٔ net-snmp: authPriv، مهلت، سقف ردیف      │
│   ├── oids.js      ماتریس OID و پارس مقادیر (مشترک دو خانواده)    │
│   ├── normalize.js تبدیل جدول‌های SNMP به مدل داخلی               │
│   ├── counters.js  ریاضیات شمارندهٔ ۶۴بیتی، wrap، reset، bps      │
│   ├── alerts.js    هشدارهای آستانه‌ای (switch_id)                 │
│   └── prune.js     نگهداشت و rollup ساعتی                        │
└───────────────────────────┬─────────────────────────────────────┘
                            │  UDP/161 (SNMPv3 / USM)
                  ┌─────────▼──────────┐
                  │ CBS350 / C9200     │
                  └────────────────────┘
```

### چرا ماژول مستقل و نه زیرمجموعهٔ `devices`

`devices` جدول مرکزی پینگ است: هر ردیف یک هدف ICMP با تاریخچهٔ `samples` و `outages` است. اگر شمارندهٔ ۴۸ پورت را آنجا بریزیم:

* جدول `devices` با ستون‌های بی‌ربط (اعتبارنامهٔ v3، مدل، بودجهٔ PoE) شلوغ می‌شود؛
* حذف یک سوییچ باید هزاران ردیف متریک را cascade کند، در حالی که حذف یک دستگاه پینگ باید سریع بماند؛
* اعتبارنامهٔ SNMP در همان ردیفی می‌نشیند که در فهرست `/devices` نمایش داده می‌شود و ریسک نشت افزایش می‌یابد.

پس الگوی `servers` تکرار می‌شود: جدول مستقل + `device_id` برای اتصال به پینگ و نقشه.

### ۵.۱ پیوند با `/devices` — یک سوییچ، دو نما

الزام صریح: **IP مدیریتی سوییچ باید در فهرست دستگاه‌ها دیده شود و مثل بقیه پینگ شود.** راه‌حل، تکرار تاریخچه نیست؛ پیوند است:

1. هنگام ثبت سوییچ، اگر دستگاهی با همان `host` در `devices` هست، `switches.device_id` به آن وصل می‌شود؛ اگر نیست، یک ردیف `devices` ساخته می‌شود و `device_id` پر می‌شود.
2. موتور پینگ موجود، بدون تغییر، همان ردیف را پینگ می‌کند: `samples`، `outages`، `status` و هشدار «دستگاه قطع شد» همه از مسیر موجود می‌آیند.
3. در `/devices` یک نشان کوچک «سوییچ» کنار نام نمایش داده می‌شود و کلیک روی آن به `/switches/:id` می‌رود؛ در صفحهٔ سوییچ هم لینک «در فهرست دستگاه‌ها» به `/devices?q=<ip>` هست.
4. حذف سوییچ، ردیف `devices` را حذف **نمی‌کند** (کاربر ممکن است فقط پایش SNMP را قطع کند)؛ فقط `device_id` را `SET NULL` می‌کند. حذف دستگاه از `/devices` هم `device_id` سوییچ را `NULL` می‌کند.
5. تاریخچهٔ ICMP فقط در `devices` می‌ماند و تاریخچهٔ پورت فقط در `switch_*`؛ هیچ داده‌ای دو بار نوشته نمی‌شود.
6. اگر سوییچ در `devices` غیرفعال باشد ولی در `switches` فعال، SNMP ادامه پیدا می‌کند و برعکس؛ دو تنظیم مستقل. UI این اختلاف را با اشارهٔ کوچک («پینگ خاموش») نشان می‌دهد.

## ۶. کلاینت SNMP

### تصمیم نهایی: `net-snmp` (خالص JS، بدون بایناری بومی)

طرح اول می‌گفت BER را دستی بنویسیم تا وابستگی اضافه نشود. **این تصمیم بازنگری و رد شد** و کد فعلی از `net-snmp` استفاده می‌کند. دلیل:

| معیار | BER دست‌ساز | `net-snmp` (انتخاب‌شده) |
|---|---|---|
| کد امنیتی | باید USM/HMAC/AES را خودمان بنویسیم | پیاده‌سازی آزمودهٔ RFC 3414 |
| سطح امنیتی | فقط `authPriv` اگر خودمان بسازیم | همهٔ ترکیب‌ها، و ما فقط `authPriv` را باز می‌کنیم |
| پروتکل‌ها | sha/aes فقط | md5/sha/sha224/256/384/512 و des/aes128/aes256b/aes256r |
| بایناری بومی | ندارد | **ندارد** — JS خالص، روی ویندوز x64 هم نصب می‌شود |
| هزینهٔ بستهٔ آفلاین | صفر | ۱۰ بستهٔ کوچک که در `package-lock` قفل شده‌اند |
| ریسک | باگ در رمزنگاری = خطای امنیتی خاموش | باگ در کد ما محدود به لایهٔ بالای کتابخانه |

نکتهٔ کلیدی: `net-snmp` **بایناری بومی ندارد**، پس ادعای «بستهٔ آفلاین ویندوز به‌هم می‌ریزد» درست نبود. `scripts/offline/prepare.mjs` با `npm ci --os=win32 --cpu=x64` این را پوشش می‌دهد و `net-snmp` در `package-lock.json` قفل است.

### لایهٔ ما روی کتابخانه

`server/switch-monitoring/snmp.js` یک پوستهٔ نازک است، نه بازنویسی:

| کار | چرا لازم است |
|---|---|
| `assertAuthPriv` | کتابخانه همهٔ سطوح را قبول می‌کند؛ ما `authPriv` را **الزامی** می‌کنیم و پیام فارسی می‌دهیم |
| `mapSnmpError` | پیام خام کتابخانه به هفت کد قرارداد UI نگاشت می‌شود |
| `walk` با مهلت و سقف | `subtree` کتابخانه بی‌پایان است؛ ما `LIMITS.deadlineMs` و `maxRows` را تحمیل می‌کنیم و در مهلت، **آنچه خوانده شده** را برمی‌گردانیم نه خطا |
| `counterText` | `net-snmp` مقدار Counter64 را `Buffer` هشت‌اکتتی می‌دهد، نه عدد؛ بدون این تبدیل نرخ هیچ پورتی محاسبه نمی‌شد |
| session per poll | کش engine در کتابخانه کوتاه‌عمر است؛ هر Poll یک session تازه با `close()` صریح |

```js
// الگوی واقعی: فقط authPriv، فقط سه عملیات
const client = createClient(host, { user, authProto, authKey, privProto, privKey }, { timeoutMs, retries });
const sys = varbindMap(await client.get([SYS.descr, SYS.name, SYS.uptime]));
const ports = await client.walk(IF.name, { deadline: Date.now() + LIMITS.deadlineMs, maxRows: LIMITS.maxRows });
client.close();
```

### مشخصات ثابت کلاینت

| ثابت | مقدار | دلیل |
|---|---|---|
| `maxRepetitions` | ۱۰ | سازش بین سرعت walk و اندازهٔ پاسخ |
| `maxRows` | ۵۰۰۰ | سقف ایمنی برای `dot1qTpFdbTable` در سوییچ شلوغ |
| `deadlineMs` | ۸۰۰۰ | یک سوییچ کند نباید کل tick را قفل کند |
| `macWalkMs` | ۵۰۰۰ | بودجهٔ جدا برای جدول MAC، مستقل از بودجهٔ پورت‌ها |
| `timeout` پیش‌فرض | ۱۵۰۰ms | قابل تنظیم per-switch (۵۰۰–۱۰۰۰۰) |
| `retries` پیش‌فرض | ۱ | ۰ تا ۳ |
| `poll_interval_sec` | ۶۰ (۳۰–۳۰۰) | زیر ۳۰ ثانیه فشار بی‌مورد روی CPU سوییچ |
| `PHYSICAL_IF_TYPES` | `{6, 117}` | `ethernetCsmacd` و `gigabitEthernet` |

### کدهای خطا (قرارداد ثابت، برای UI و لاگ)

`SNMP_TIMEOUT` · `SNMP_AUTH` · `SNMP_STATUS` · `SNMP_ADDRESS` · `SNMP_PARSE` · `SNMP_TOO_BIG` · `SNMP_NOT_SUPPORTED`

نگاشت در `mapSnmpError`:

| الگوی پیام کتابخانه | کد | پیام فارسی |
|---|---|---|
| `timed out` / `no response` | `SNMP_TIMEOUT` | «سوییچ در مهلت تعیین‌شده پاسخ نداد.» |
| `unknown user` / `wrong digest` / `usmstat` | `SNMP_AUTH` | «احراز هویت SNMPv3 رد شد…» |
| `not in time window` / `unknown engine` | `SNMP_AUTH` | «پنجرهٔ زمانی USM نامعتبر است؛ ساعت سوییچ و سرور (NTP) را بررسی کنید.» |
| `too big` | `SNMP_TOO_BIG` | «پاسخ SNMP از حجم مجاز بزرگ‌تر است.» |
| `no such` / `not supported` | `SNMP_NOT_SUPPORTED` | «این مدل این OID را ارائه نمی‌کند.» |
| `getaddrinfo` / `econnrefused` / `ehostunreach` | `SNMP_ADDRESS` | «آدرس سوییچ قابل دسترسی نیست.» |
| بقیه | `SNMP_STATUS` | پیام خام کتابخانه |

خطاهای `SNMP_NOT_SUPPORTED` **نباید** سوییچ را offline نشان دهند؛ فقط آن بخش داده خالی می‌ماند. این تفکیک حیاتی است، چون firmwareهای مختلف CBS350 و نسل‌های IOS-XE روی Catalyst 9200 همگی همهٔ زیردرخت‌ها را ندارند.

### دو رفتار عملیاتی که فقط با تجربهٔ میدانی پیدا می‌شوند

**۱. Failover استک.** در CBS350 و StackWise، `engineID` متعلق به عضو master است نه به IP. با تغییر master (یا reboot یک عضو)، کش engine و کلیدهای مشتق‌شده بی‌اعتبار می‌شوند و اولین Poll بعدی با `unknown engine id` یا `not in time window` شکست می‌خورد. رفتار درست: در اولین خطای احراز/engine، کش را پاک کن، یک discovery تازه بزن و **یک‌بار** تکرار کن؛ اگر باز هم شکست خورد، خطا را ثبت کن. بدون این «تلاش دوبارهٔ یک‌باره»، هر جابه‌جایی master یک هشدار کاذب `switch_unreachable` می‌سازد. کد فعلی این را با **ساخت session تازه در هر Poll** و تلاش دوبارهٔ داخلی `net-snmp` پوشش می‌دهد — کش engine کوتاه‌عمر است، پس کد کهنه‌ای برای پاک‌کردن وجود ندارد.

**۲. تشخیص reboot.** reboot یعنی شمارنده‌ها از صفر شروع شده‌اند. اگر delta ساده حساب شود، یک جهش منفی و یک «ریست» کاذب ثبت می‌شود. کد این را از **جهت شمارنده** تشخیص می‌دهد، نه از `sysUpTime`: در `counterDelta`، مقدار جدید کوچک‌تر از قبلی با `prev > 2^63` به‌عنوان wrap و در غیر این صورت به‌عنوان reset تفسیر می‌شود. در حالت reset، delta این دور `null` است، نرخ ثبت نمی‌شود و baseline به‌روز می‌شود؛ دور بعدی سالم است. نتیجه در نمودار یک **گپ** است، نه یک قلهٔ کاذب (`connectNulls={false}`).

`sysUpTime`/`boot_at` هم ذخیره می‌شوند، ولی فقط **اطلاعاتی** هستند (تب «سیستم» و «آخرین بوت»). مقایسه‌شان برای تشخیص reset لازم نیست، چون کاهش شمارنده خودش کافی و دقیق‌تر است: یک reboot ممکن است `sysUpTime` را طوری تغییر دهد که با دو نمونهٔ ۶۰ ثانیه‌ای قابل تفکیک نباشد، ولی شمارندهٔ بایت هرگز دروغ نمی‌گوید.

### امنیت اعتبارنامه

* `authPriv` الزامی است؛ `noAuthNoPriv` و `authNoPriv` با خطای `SNMP_AUTH` رد می‌شوند. (این سخت‌گیرانه‌تر از طرح اول است که آن‌ها را «مجاز با هشدار» می‌دانست.)
* passphrase فقط در `auth_enc`/`priv_enc` با AES-256-GCM و AAD یکتا (`switch:<id>:auth` / `switch:<id>:priv`) ذخیره می‌شود؛ در پاسخ API هرگز برنمی‌گردد.
* `net-snmp` پیام خطای خام را در `details.raw` نگه می‌دارد؛ این فیلد **نباید** به کلاینت برود، فقط در لاگ سرور با سطح `debug`.


## ۷. مدل داده (Migration ۲۷)

هشت جدول جدید + یک ستون در `alerts`. همهٔ `switch_*`ها با `ON DELETE CASCADE` به `switches` وصل‌اند؛ حذف سوییچ همه‌چیز را پاک می‌کند، بدون اثر روی `devices`.

### ۷.۱ `switches` — هویت، اتصال و آخرین وضعیت

```sql
CREATE TABLE IF NOT EXISTS switches (
  id                    INTEGER PRIMARY KEY AUTOINCREMENT,
  name                  TEXT NOT NULL,
  host                  TEXT NOT NULL UNIQUE,
  family                TEXT NOT NULL DEFAULT 'generic',   -- cbs350 | catalyst9200 | generic
  model                 TEXT NOT NULL DEFAULT '',
  location              TEXT NOT NULL DEFAULT '',
  role                  TEXT NOT NULL DEFAULT '',
  mgmt_vlan             INTEGER,
  enabled               INTEGER NOT NULL DEFAULT 1,
  poll_interval_sec     INTEGER NOT NULL DEFAULT 60,
  timeout_ms            INTEGER NOT NULL DEFAULT 1500,
  retries               INTEGER NOT NULL DEFAULT 1,
  -- SNMPv3: فقط این شش ستون. نه snmp_version، نه community.
  snmp_user             TEXT NOT NULL DEFAULT '',
  snmp_auth_proto       TEXT NOT NULL DEFAULT 'sha256',
  snmp_priv_proto       TEXT NOT NULL DEFAULT 'aes256',
  snmp_context          TEXT NOT NULL DEFAULT '',
  auth_enc              TEXT NOT NULL DEFAULT '',          -- AES-256-GCM
  priv_enc              TEXT NOT NULL DEFAULT '',          -- AES-256-GCM
  -- آخرین نتیجهٔ Poll
  last_poll_at          INTEGER,
  last_poll_ok          INTEGER,
  last_poll_error       TEXT NOT NULL DEFAULT '',
  last_poll_error_code  TEXT NOT NULL DEFAULT '',
  last_poll_ms          INTEGER,
  consecutive_failures  INTEGER NOT NULL DEFAULT 0,
  -- هویت خوانده‌شده از SNMP
  sys_name              TEXT NOT NULL DEFAULT '',
  sys_descr             TEXT NOT NULL DEFAULT '',
  sys_object_id         TEXT NOT NULL DEFAULT '',
  sys_uptime_sec        INTEGER,
  boot_at               INTEGER,
  firmware              TEXT NOT NULL DEFAULT '',
  hardware              TEXT NOT NULL DEFAULT '',
  serial                TEXT NOT NULL DEFAULT '',
  temp_c                REAL,
  psu_status            TEXT NOT NULL DEFAULT 'unknown',
  fan_status            TEXT NOT NULL DEFAULT 'unknown',
  poe_budget_w          REAL,
  poe_used_w            REAL,
  stack_members         INTEGER NOT NULL DEFAULT 1,
  device_id             INTEGER REFERENCES devices(id) ON DELETE SET NULL,
  created_at            INTEGER NOT NULL,
  updated_at            INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_switches_enabled ON switches(enabled);
CREATE INDEX IF NOT EXISTS idx_switches_device  ON switches(device_id);
```

**چرا `snmp_version` وجود ندارد:** اگر ستون باشد، دیر یا زود کسی مقدار `2c` در آن می‌گذارد و مسیر ناامن باز می‌شود. نبودن ستون، این کار را در سطح schema غیرممکن می‌کند. همین استدلال برای `snmp_community_enc` هم برقرار است.

`device_id` عمداً `ON DELETE SET NULL` است، نه `CASCADE`: حذف دستگاه از `/devices` نباید پایش SNMP را نابود کند. (`switch_*`ها برعکس، `CASCADE` هستند.)

### ۷.۲ `switch_ports` — وضعیت جاری هر پورت

```sql
CREATE TABLE IF NOT EXISTS switch_ports (
  switch_id        INTEGER NOT NULL REFERENCES switches(id) ON DELETE CASCADE,
  if_index         INTEGER NOT NULL,
  stack_member     INTEGER NOT NULL DEFAULT 1,
  if_name          TEXT NOT NULL,                 -- Gi1/0/1 یا GigabitEthernet1/0/1
  if_name_raw      TEXT NOT NULL DEFAULT '',      -- مقدار خام ifName برای عیب‌یابی
  if_alias         TEXT NOT NULL DEFAULT '',
  if_type          INTEGER,                       -- 6 | 117
  kind             TEXT NOT NULL DEFAULT 'copper', -- copper | sfp
  admin_up         INTEGER NOT NULL DEFAULT 1,
  oper_up          INTEGER NOT NULL DEFAULT 0,
  speed_mbps       INTEGER,
  duplex           TEXT,
  vlan             INTEGER,
  vlan_mode        TEXT NOT NULL DEFAULT 'access',
  bridge_port      INTEGER,                       -- dot1dBasePort، برای نگاشت FDB
  capacity_bps     REAL,                          -- سرعت × 1e6، مبنای محاسبهٔ util
  mac_count        INTEGER NOT NULL DEFAULT 0,
  -- شمارندهٔ خام ۶۴بیتی به‌صورت متن
  last_rx_octets   TEXT,
  last_tx_octets   TEXT,
  last_counter_at  INTEGER,
  -- آخرین نرخ محاسبه‌شده (برای نمایش سریع، بدون کوئری سری زمانی)
  rx_bps           REAL,
  tx_bps           REAL,
  errors           INTEGER NOT NULL DEFAULT 0,
  discards         INTEGER NOT NULL DEFAULT 0,
  crc_errors       INTEGER NOT NULL DEFAULT 0,
  poe_watts        REAL,
  flap_count       INTEGER NOT NULL DEFAULT 0,
  watch            INTEGER NOT NULL DEFAULT 0,    -- پورت پین‌شده توسط اپراتور
  last_change_at   INTEGER,
  updated_at       INTEGER NOT NULL,
  PRIMARY KEY (switch_id, if_index)
);
CREATE INDEX IF NOT EXISTS idx_switch_ports_order ON switch_ports(switch_id, stack_member, if_index);
```

کلید اصلی `(switch_id, if_index)` است، **نه** `(switch_id, stack_member, if_index)`: `ifIndex` در استک CBS350/Catalyst در کل استک یکتاست و `stack_member` فقط برای گروه‌بندی Faceplate است.

### ۷.۳ `switch_port_metrics` — سری زمانی دقیقه‌ای

```sql
CREATE TABLE IF NOT EXISTS switch_port_metrics (
  switch_id       INTEGER NOT NULL REFERENCES switches(id) ON DELETE CASCADE,
  if_index        INTEGER NOT NULL,
  stack_member    INTEGER NOT NULL DEFAULT 1,
  ts              INTEGER NOT NULL,               -- برش‌خورده به دقیقه
  rx_bps          REAL,
  tx_bps          REAL,
  util_pct        REAL,
  rx_delta_bytes  INTEGER,
  tx_delta_bytes  INTEGER,
  errors          INTEGER NOT NULL DEFAULT 0,
  discards        INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (switch_id, if_index, ts)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_switch_metrics_switch_ts ON switch_port_metrics(switch_id, ts DESC);
CREATE INDEX IF NOT EXISTS idx_switch_metrics_ts ON switch_port_metrics(ts);
```

`rx_delta_bytes`/`tx_delta_bytes` به‌صورت `INTEGER` ذخیره می‌شوند چون اختلاف دو نمونه در یک دقیقه هرگز از ۲^۵۳ نمی‌گذرد (یک لینک ۴۰۰G در یک دقیقه ≈ ۳×۱۰¹² بایت). مقدار **خام** شمارنده در `switch_ports` و به‌صورت متن می‌ماند.

`rx_bps`/`tx_bps` عمداً `REAL` هستند نه `INTEGER`: نرخ محاسبه‌شده کسری است و گرد کردن در زمان درج، خطای تجمعی می‌سازد. گرد کردن فقط در لایهٔ نمایش انجام می‌شود.

### ۷.۴ `switch_port_hourly` — رول‌آپ ساعتی

```sql
CREATE TABLE IF NOT EXISTS switch_port_hourly (
  switch_id    INTEGER NOT NULL REFERENCES switches(id) ON DELETE CASCADE,
  if_index     INTEGER NOT NULL,
  hour_ts      INTEGER NOT NULL,
  rx_avg_bps   REAL,
  tx_avg_bps   REAL,
  rx_peak_bps  REAL,
  tx_peak_bps  REAL,
  util_avg     REAL,
  samples      INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (switch_id, if_index, hour_ts)
) WITHOUT ROWID;
```

### ۷.۵ `switch_macs` — جدول MAC یادگیری‌شده

```sql
CREATE TABLE IF NOT EXISTS switch_macs (
  switch_id   INTEGER NOT NULL REFERENCES switches(id) ON DELETE CASCADE,
  mac         TEXT NOT NULL,                      -- 'aa:bb:cc:dd:ee:ff'
  vlan        INTEGER NOT NULL DEFAULT 0,
  if_index    INTEGER NOT NULL,
  port_name   TEXT NOT NULL DEFAULT '',
  entry_type  TEXT NOT NULL DEFAULT 'dynamic',    -- dynamic | static
  age_sec     INTEGER NOT NULL DEFAULT 0,
  vendor      TEXT NOT NULL DEFAULT '',
  seen_at     INTEGER NOT NULL,
  PRIMARY KEY (switch_id, mac, vlan, if_index)
);
CREATE INDEX IF NOT EXISTS idx_switch_macs_switch ON switch_macs(switch_id, vlan);
CREATE INDEX IF NOT EXISTS idx_switch_macs_mac    ON switch_macs(mac);
```

کلید شامل `if_index` است چون یک MAC می‌تواند هم‌زمان روی چند پورت (مثلاً در یک LAG) دیده شود. `vendor` از OUI استخراج می‌شود و `age_sec` از `dot1dTpFdbStatus`/زمان یادگیری.

### ۷.۶ `switch_neighbors` — LLDP

```sql
CREATE TABLE IF NOT EXISTS switch_neighbors (
  switch_id        INTEGER NOT NULL REFERENCES switches(id) ON DELETE CASCADE,
  local_if         TEXT NOT NULL,                 -- نام پورت، نه ifIndex
  remote_name      TEXT NOT NULL DEFAULT '',
  remote_port      TEXT NOT NULL DEFAULT '',
  remote_platform  TEXT NOT NULL DEFAULT '',
  protocol         TEXT NOT NULL DEFAULT 'lldp',
  seen_at          INTEGER NOT NULL,
  PRIMARY KEY (switch_id, local_if, remote_name, remote_port)
);
```

`local_if` عمداً **نام پورت** است نه `ifIndex`: همسایه‌ها در UI با نام پورت نمایش داده می‌شوند و اگر `ifIndex` عوض شود (reboot/stack تغییر)، ردیف یتیم نمی‌ماند.

### ۷.۷ `switch_events` — تاریخچهٔ خام تغییرات

```sql
CREATE TABLE IF NOT EXISTS switch_events (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  switch_id   INTEGER NOT NULL REFERENCES switches(id) ON DELETE CASCADE,
  at          INTEGER NOT NULL,
  severity    TEXT NOT NULL DEFAULT 'info',       -- info | warning | critical
  kind        TEXT NOT NULL DEFAULT 'link',       -- link | error | poe | snmp | config
  port        TEXT,
  message     TEXT NOT NULL DEFAULT '',
  detail_json TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_switch_events_switch_at ON switch_events(switch_id, at DESC);
```

این جدول **رویداد** است نه هشدار: هشدارها در `alerts` می‌مانند. یک `port_down` هم رویداد است و هم ممکن است هشدار شود؛ جدول جدا نگه داشتن اجازه می‌دهد هشدار بی‌صدا شود ولی تاریخچه حفظ شود.

### ۷.۸ `switch_polls` — تاریخچهٔ دسترسی

```sql
CREATE TABLE IF NOT EXISTS switch_polls (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  switch_id   INTEGER NOT NULL REFERENCES switches(id) ON DELETE CASCADE,
  started_at  INTEGER NOT NULL,
  finished_at INTEGER,
  ok          INTEGER NOT NULL DEFAULT 0,
  error_code  TEXT NOT NULL DEFAULT '',
  error       TEXT NOT NULL DEFAULT '',
  duration_ms INTEGER,
  ports_seen  INTEGER NOT NULL DEFAULT 0,
  macs_seen   INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_switch_polls_switch_started ON switch_polls(switch_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_switch_polls_started ON switch_polls(started_at);
```

`AUTOINCREMENT` برخلاف بقیهٔ جدول‌هاست چون هر سوییچ در هر دقیقه یک ردیف می‌سازد و حذف‌های دوره‌ای نباید `rowid` را بازاستفاده کنند (وگرنه شناسهٔ poll در UI/لاگ تکراری می‌شود).

### ۷.۹ ستون جدید در `alerts`

```sql
ALTER TABLE alerts ADD COLUMN switch_id INTEGER REFERENCES switches(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS idx_alerts_switch_status ON alerts(switch_id, status);
```

`ON DELETE CASCADE` برخلاف `device_id` در `switches`: اگر سوییچ حذف شود، هشدارهایش هم باید بروند؛ هشدار «سوییچ فلان قطع است» برای سوییچی که دیگر وجود ندارد بی‌معناست.

### ۷.۱۰ نکات اجرایی Migration ۲۷

* `ALTER TABLE ... ADD COLUMN` در SQLite ارزان است، ولی با `hasColumn('alerts','switch_id')` محافظت شده تا اجرای دوباره خطا ندهد (همان الگوی Migration ۲۵).
* `SCHEMA_VERSION` از ۲۶ به **۲۷** رفت و ردیف `{ version: 27, name: 'switch-monitoring' }` به `MIGRATIONS` اضافه شد.
* جداول جدید **در `SCHEMA_SQL` نیستند** و فقط در Migration ۲۷ ساخته می‌شوند. این همان الگوی ماژول سرورهاست: `SCHEMA_SQL` فقط پایهٔ نسخهٔ ۱ را می‌سازد و روی نصب تازه `PRAGMA user_version` صفر است، پس همهٔ Migrationها از ۱ تا ۲۷ اجرا می‌شوند و نتیجه یکی است. اگر جدول‌ها را در `SCHEMA_SQL` هم می‌گذاشتیم، دو منبع حقیقت می‌شد و تست برابری schema می‌شکست.
* `switch_polls` تنها جدولی است که `AUTOINCREMENT` دارد؛ بقیه `WITHOUT ROWID` یا کلید ترکیبی‌اند.


## ۸. ریاضیات شمارنده — بخش حساس کل ماژول

`ifHCInOctets`/`ifHCOutOctets` شمارندهٔ ۶۴ بیتی و **تجمعی از زمان بوت** هستند. سه دام اینجا کمین کرده است:

1. **دقت جاوااسکریپت:** مقادیر بالاتر از `2^53` با `Number` دقیق نیستند. یک لینک ۱۰ گیگابیتی بعد از ~۸۳ روز بوت از این مرز می‌گذرد. راه‌حل: `net-snmp` این مقدار را `Buffer` هشت‌اکتتی می‌دهد؛ `counterText()` آن را به رشتهٔ اعشاری تبدیل می‌کند و محاسبه با `BigInt` انجام می‌شود. ذخیره هم **متنی** است (`last_rx_octets TEXT`).
2. **سرریز (wrap):** در تئوری شمارنده به `2^64` می‌رسد و صفر می‌شود. با `BigInt` و ماسک `2^64 - 1` محاسبه می‌شود.
3. **ریست شمارنده:** سوییچ reboot می‌شود یا پورت reset می‌شود؛ شمارندهٔ جدید **کوچک‌تر** از قبلی است. این حالت نباید به یک جهش عظیم تبدیل شود.
4. **پورت خاموش/روشن:** در زمان down بودن پورت، شمارنده ثابت است؛ Δt بزرگ با Δbytes کوچک، bps را کم می‌کند که درست است، ولی نباید گپ را «ترافیک صفر» تفسیر کنیم.

الگوریتم:

```
Δt_ms = now - last_counter_at
if Δt_ms <= 0            → skip
if Δt_ms > 10 * interval → reset baseline (skip sample; پورت در بازهٔ گمشده بود)

cur = BigInt(rawNow); prev = BigInt(rawPrev)
MOD = 1n << 64n
Δ = (cur >= prev) ? cur - prev : (MOD - prev + cur)   -- با ماسک

capacity_bps = ifHighSpeed * 1e6          (برای 1G: 1e9)
plausible    = capacity_bps * Δt_ms / 8000 * 1.20     -- بایت، با ۲۰٪ حاشیه
if Δ > plausible         → counter reset/out-of-order → ذخیره نکن، baseline را به‌روز کن

rx_bps   = Δ * 8000 / Δt_ms               (عدد صحیح)
rx_util  = rx_bps / capacity_bps * 100    (سقف ۱۰۰ برای نمایش)
```

خطاها و دورریزها هم تجمعی‌اند: `Δerrors = cur - prev` با همان منطق reset؛ منفی → صفر.

### چرا ذخیرهٔ delta و نه مقدار خام

اگر مقدار خام را ذخیره کنیم، برای هر بازهٔ نمودار باید ردیف‌به‌ردیف اختلاف بگیریم (کار زیاد + خطا در مرز بازه). با ذخیرهٔ delta، تجمیع یک `SUM` ساده است:

```
bps در بازه = SUM(rx_delta_bytes) * 8000 / (bucket_end - bucket_start)
```

این **میانگین وزنی بر حسب حجم** است، نه میانگین سادهٔ نمونه‌ها؛ یعنی یک دقیقهٔ پرمصرف بیشتر از یک دقیقهٔ خلوت در عدد نهایی اثر می‌گذارد. این همان چیزی است که اپراتور انتظار دارد.

### سطوح تجمیع در API

| بازه | منبع | سطل | تعداد نقطه |
|---|---|---|---|
| `1h` | خام (`switch_port_metrics`) | **۱ دقیقه** | ۶۰ |
| `6h` | خام | ۵ دقیقه | ۷۲ |
| `24h` | خام | ۱۵ دقیقه | ۹۶ |
| `7d` | ساعتی (`switch_port_hourly`) | ۱ ساعت | ۱۶۸ |
| `30d` | ساعتی | **۴ ساعت** | ۱۸۰ |

این‌ها عیناً همان `RANGES` در `store.js` هستند و `bucketMs` هر بازه توسط `rangeSpec()` برگردانده می‌شود. تعداد نقطه قید جداگانه‌ای در کد ندارد: `seriesFor` بازه را با `from = to - spec.ms + spec.bucketMs` می‌سازد و چون گام ثابت است، همین تعداد دقیقاً نتیجه می‌شود.

**دو نکته که در پیادهٔ اول اشتباه بود:**

1. **`30d` روی ۴ ساعت است، نه ۶ ساعت.** با ۷۲۰ ساعت داده و سطل ۶ ساعته فقط ۱۲۰ نقطه می‌شد؛ با ۴ ساعت ۱۸۰ نقطه می‌شود و منحنی در یک نمودار باریک ۲۴۰ پیکسلی خوانا می‌ماند.
2. **موتور سطل‌بندی از `poll_interval_sec` مستقل است.** سطل همیشه ثابت است و کلاینت آن را از پاسخ `bucketMs` می‌خواند. اگر پورت روی ۳۰ ثانیه تنظیم شده باشد، `1h` همچنان ۶۰ سطل یک‌دقیقه‌ای است و هر سطل میانگین دو نمونه را دارد — نه ۱۲۰ سطل ۳۰ ثانیه‌ای. این عمدی است تا نمودار همهٔ سوییچ‌ها با هم قابل مقایسه بماند.

**قاعدهٔ سطل خالی:** اگر در یک سطل هیچ نمونه‌ای نباشد، مقدار `null` برمی‌گردد، نه صفر. صفر یعنی «لینک بود و ترافیکش صفر بود»؛ `null` یعنی «داده‌ای نداریم» (سوییچ خاموش بود، Poll نشد، یا سطل پیش از نصب ما است). کلاینت با `connectNulls={false}` این دو را از هم جدا می‌کند و در نمودار یک شکاف نشان می‌دهد، نه سقوط به صفر.

## ۹. معنای دقیق شمارش‌ها

شش شمارش داریم و UI دقیقاً همین شش را نشان می‌دهد (فهرست: «متصل / فعال / بی‌کار / قطع»، جزئیات: هر شش + خطا). تعریف‌ها باید در `title` هر ستون و در tooltip صفحهٔ جزئیات عیناً تکرار شوند، وگرنه «پورت فعال» برای هر کاربر معنای دیگری پیدا می‌کند.

| برچسب UI | کلید API | تعریف فنی | منبع |
|---|---|---|---|
| **کل** | `total` | همهٔ `ifIndex` با `ifType ∈ {6,117}` و `ifAdminStatus ≠ notPresent` | `ifTable` |
| **متصل** | `up` | `ifOperStatus = up` (لینک برقرار است) | `ifOperStatus` |
| **فعال** | `active` | `operStatus = up` **و** (`rx_bps+tx_bps > 100 kbps` در ۵ دقیقهٔ اخیر **یا** ≥۱ MAC روی پورت) | متریک + MAC |
| **بی‌کار** | `idle` | `operStatus = up` ولی هیچ‌کدام از شرط‌های «فعال» برقرار نیست — کابل وصل است، ترافیکی رد نمی‌شود | متریک + MAC |
| **قطع** | `down` | `ifOperStatus = down` و `ifAdminStatus = up` (کابل نیست یا طرف مقابل خاموش است) | `ifOperStatus` |
| **غیرفعال (admin down)** | `disabled` | `ifAdminStatus = down` — اپراتور عمداً بسته است | `ifAdminStatus` |
| **خطادار** | `error` | `operStatus = up` ولی `Δerrors+Δdiscards > 0` در ۵ دقیقه | متریک |
| **PoE فعال** | — | `pethPsePortAdminEnable = true` و توان > ۰ | POWER-ETHERNET-MIB |

⚠️ «قطع» و «غیرفعال» دو چیز متفاوت‌اند و **نباید** در یک عدد جمع شوند: اولی یعنی کابل وصل نیست، دومی یعنی اپراتور عمداً پورت را بسته است. در فهرست هر دو ستون جدا نمایش داده می‌شوند. همچنین `up = active + idle` همیشه باید برقرار باشد؛ این یک ناسازگاری است که در تست واحد بررسی می‌شود.

⚠️ «خطادار» یک **زیرمجموعهٔ** «متصل» است و به‌تنهایی جمع نمی‌شود؛ یعنی `total ≥ up + down + disabled` و `up = active + idle`، ولی `error` می‌تواند هم‌پوشان با `active` باشد.

تغییر وضعیت پورت (flap) وقتی ثبت می‌شود که وضعیت در دو Poll متوالی متفاوت باشد یا در ۱۰ دقیقه بیش از ۳ بار تغییر کند (`port_flap`).

تغییر وضعیت پورت (flap) وقتی ثبت می‌شود که وضعیت در دو Poll متوالی متفاوت باشد یا در ۱۰ دقیقه بیش از ۳ بار تغییر کند (`port_flap`).

## ۱۰. ماتریس OID

| داده | OID | نوع | یادداشت |
|---|---|---|---|
| نام سیستم | `1.3.6.1.2.1.1.5.0` | STRING | `sysName` |
| توضیح سیستم | `1.3.6.1.2.1.1.1.0` | STRING | مدل و نسخهٔ firmware داخلش هست |
| Uptime | `1.3.6.1.2.1.1.3.0` | TimeTicks | برای تأیید reboot |
| نام پورت | `1.3.6.1.2.1.2.2.1.2` | STRING | `ifDescr` — `Gi1/0/1` |
| نوع پورت | `1.3.6.1.2.1.2.2.1.3` | INTEGER | ۶ = ethernet |
| سرعت | `1.3.6.1.2.1.2.2.1.5` | Gauge32 | bps؛ برای ۱۰G اشتباه می‌دهد |
| سرعت بالا | `1.3.6.1.2.1.31.1.1.1.15` | Gauge32 | Mbps — **منبع اصلی** |
| MAC پورت | `1.3.6.1.2.1.2.2.1.6` | OCTET STRING | فقط برای MAC سوییچ |
| adminStatus | `1.3.6.1.2.1.2.2.1.7` | INTEGER | ۱=up ۲=down ۳=testing |
| operStatus | `1.3.6.1.2.1.2.2.1.8` | INTEGER | ۱=up ۲=down … |
| آخرین تغییر | `1.3.6.1.2.1.2.2.1.9` | TimeTicks | تبدیل به epoch با uptime |
| نام منطقی | `1.3.6.1.2.1.31.1.1.1.1` | STRING | `ifName` |
| alias | `1.3.6.1.2.1.31.1.1.1.18` | STRING | `ifAlias` — توضیح اپراتور |
| rx octets | `1.3.6.1.2.1.31.1.1.1.6` | Counter64 | `ifHCInOctets` |
| tx octets | `1.3.6.1.2.1.31.1.1.1.10` | Counter64 | `ifHCOutOctets` |
| rx errors | `1.3.6.1.2.1.2.2.1.14` | Counter32 | `ifInErrors` |
| tx errors | `1.3.6.1.2.1.2.2.1.20` | Counter32 | `ifOutErrors` |
| rx discards | `1.3.6.1.2.1.2.2.1.13` | Counter32 | `ifInDiscards` |
| tx discards | `1.3.6.1.2.1.2.2.1.19` | Counter32 | `ifOutDiscards` |
| سرعت duplex | `1.3.6.1.2.1.10.7.2.1.19` | INTEGER | `dot3StatsDuplexStatus` |
| MAC table | `1.3.6.1.2.1.17.4.3.1.1/.2/.3` | — | MAC / ifIndex / status |
| پورت پایه | `1.3.6.1.2.1.17.1.4.1.2` | INTEGER | نگاشت bridge port → ifIndex |
| LLDP همسایه | `1.0.8802.1.1.2.1.4.1.1.*` | — | `lldpRemTable` |
| CDP همسایه | `1.3.6.1.4.1.9.9.23.1.2.1.1.*` | — | اگر LLDP خاموش بود |
| PoE وضعیت | `1.3.6.1.2.1.105.1.1.1.3` | INTEGER | `pethPsePortAdminEnable` |
| PoE توان | `1.3.6.1.2.1.105.1.1.1.6` | INTEGER | میلی‌وات |
| PoE بودجه | `1.3.6.1.2.1.105.1.3.1.1.*` | — | `pethMainPseTable` |
| VLAN پورت | `1.3.6.1.2.1.17.7.1.4.2.1.2` | INTEGER | `dot1qPvid` |

### ۱۰.۱ افزوده‌های مخصوص هر خانواده

| داده | OID | خانواده | یادداشت |
|---|---|---|---|
| دما | `1.3.6.1.4.1.9.9.13.1.3.1.3` | catalyst9200 | `ciscoEnvMonTemperatureStatusValue` (CISCO-ENVMON-MIB) — منبع اصلی دما روی Catalyst |
| دما (جایگزین) | `1.3.6.1.4.1.9.9.91.1.1.1.1.4` | catalyst9200 | `entSensorValue` (CISCO-ENTITY-SENSOR-MIB)؛ اگر ENVMON خالی بود |
| وضعیت PSU | `1.3.6.1.4.1.9.9.13.1.5.1.3` | catalyst9200 | `ciscoEnvMonSupplyState` |
| وضعیت فن | `1.3.6.1.4.1.9.9.13.1.4.1.3` | catalyst9200 | `ciscoEnvMonFanState` |
| CPU ۵ ثانیه | `1.3.6.1.4.1.9.9.109.1.1.1.1.3` | catalyst9200 | `cpmCPUTotal5sec` (CISCO-PROCESS-MIB) — نشانهٔ فشار Poll |
| CPU (CBS350) | `1.3.6.1.4.1.9.6.1.101.1.7.0` | cbs350 | MIB اختصاصی CBS؛ ممکن است موجود نباشد → `SNMP_NOT_SUPPORTED` |
| موجودیت (استک) | `1.3.6.1.2.1.47.1.1.1.1.7` | هر دو | `entPhysicalName` برای تشخیص «Switch 1/2» در پشته |
| توان PoE کل | `1.3.6.1.2.1.105.1.3.1.1.4` | هر دو | `pethMainPsePower` (واحد: ۰.۱ وات) |

**همهٔ این OIDها باید روی دستگاه واقعی تأیید شوند.** CBS350 در برخی firmwareها `ifAlias`، `pethMainPseTable` یا `dot1dTpFdbTable` را کامل پیاده نکرده است، و Catalyst 9200 بسته به نسخهٔ IOS-XE ممکن است `CISCO-ENVMON-MIB` را محدود ارائه کند (در آن حالت `CISCO-ENTITY-SENSOR-MIB` جایگزین است). چک‌لیست تأیید در پیوست الف آمده.

**قاعدهٔ کلی برای دادهٔ غایب:** هر گروه OID مستقل خوانده می‌شود و نبودش فقط همان بخش را خالی می‌گذارد. `SNMP_NOT_SUPPORTED` هرگز باعث `stale` یا هشدار «سوییچ قطع است» نمی‌شود؛ فقط در تب «سخت‌افزار» یک خط «این مدل این داده را ارائه نمی‌کند» نمایش داده می‌شود.

### ۱۰.۲ ترتیب و بودجهٔ walk در هر Poll

هر Poll ۶۰ ثانیه‌ای یک بودجهٔ زمانی ۸ ثانیه‌ای دارد. ترتیب عمدی است: اول چیزی که برای «وضعیت» لازم است، آخر چیزی که فقط تزئینی است.

| # | گروه | هر چند ثانیه | اولویت قطع در بودجه |
|---|---|---|---|
| ۱ | `sysName`/`sysUpTime`/`sysDescr` (GET، تک‌بسته) | ۶۰ | هرگز |
| ۲ | `ifTable` پایه: `ifName`، `adminStatus`، `operStatus` | ۶۰ | هرگز |
| ۳ | شمارنده‌ها: `ifHCInOctets`/`ifHCOutOctets` + خطاها | ۶۰ | هرگز |
| ۴ | `ifHighSpeed` + `ifAlias` + `dot1qPvid` | ۶۰ | آخرین گروه حیاتی |
| ۵ | PoE per-port (`pethPsePortTable`) | ۶۰ | اگر بودجه تمام شد، با نمونهٔ قبلی پر می‌شود |
| ۶ | جدول MAC (`dot1dTpFdbTable`) | ۱۲۰ | مستقل از Poll، بودجهٔ جدا ۵ ثانیه |
| ۷ | LLDP (`lldpRemTable`) | ۳۰۰ | کم‌ترین اولویت |
| ۸ | دما/PSU/Fan/CPU | ۶۰ | فقط یک GET کوچک، ارزان |

اگر بودجهٔ یک سوییچ تمام شد، گروه‌های ۵–۸ برای آن نوبت رد می‌شوند ولی Poll **موفق** حساب می‌شود (شمارنده‌ها و وضعیت پورت ثبت شده‌اند). این تفکیک مهم است: یک MAC table بزرگ نباید کل سوییچ را «قطع» نشان دهد.

### تولید MAC، نه بستن همه‌چیز به یک walk

MAC table در سوییچ ۴۸ پورتی شلوغ می‌تواند ۳۰۰۰ تا ۸۰۰۰ ردیف باشد و هر walk چند صد بستهٔ UDP است. بنابراین:

* walk فقط هر ۱۲۰ ثانیه (نه هر ۶۰ ثانیه) و با `MAX_WALK_ROWS = 5000`؛
* اگر به سقف رسیدیم، رکورد `mac_limit` ثبت می‌شود ولی Poll شکست‌خورده محسوب نمی‌شود؛
* `mac_count` هر پورت از همان یک walk محاسبه و در `switch_ports` ذخیره می‌شود؛ صفحهٔ MAC از جدول `switch_macs` خوانده می‌شود، بدون walk تازه.

## ۱۱. API

پیشوند: `/api/switches` — نصب در `server/routes/index.js` با `app.use('/api/switches', switchesRouter)`.

```js
router.use(routePermission({ read: 'switches:read', write: 'switches:write' }));
```

| متد | مسیر | مجوز | توضیح |
|---|---|---|---|
| GET | `/api/switches?q=&health=&family=` | read | فهرست + `summary` + `spark` ۳۰ نمونه‌ای هر سوییچ |
| GET | `/api/switches/models` | read | خانواده‌ها و پروتکل‌های مجاز برای فرم |
| POST | `/api/switches/test` | write | تست اتصال **بدون ذخیره** (اعتبارنامه در بدنه) |
| POST | `/api/switches` | write | ثبت سوییچ (همراه ساخت/اتصال ردیف `devices`) |
| GET | `/api/switches/:id` | read | جزئیات + شمارش پورت + آخرین خطا |
| PATCH | `/api/switches/:id` | write | ویرایش |
| DELETE | `/api/switches/:id` | write | حذف (cascade روی `switch_*`، بدون حذف ردیف `devices`) |
| POST | `/api/switches/:id/test` | write | تست اتصال سوییچ ذخیره‌شده |
| POST | `/api/switches/:id/collect` | write | Poll فوری، پاسخ پس از اتمام (۵۰۲ در خطا) |
| GET | `/api/switches/:id/ports` | read | پورت‌ها + `counts` |
| PATCH | `/api/switches/:id/ports/:ifIndex/watch` | write | پین/آنپین پورت (فقط متادیتای NetWatch، نه تغییر سوییچ) |
| GET | `/api/switches/:id/series?range=1h&ports=all` | read | سری زمانی **گروهی** همهٔ پورت‌ها |
| GET | `/api/switches/:id/macs` | read | جدول MAC |
| GET | `/api/switches/:id/neighbors` | read | همسایه‌های LLDP |
| GET | `/api/switches/:id/polls` | read | تاریخچهٔ دسترسی و latency |

**سه اندپوینتی که در طرح اول بود و ساخته نشد:**

| حذف‌شده | چرا |
|---|---|
| `GET /:id/ports/:ifIndex/series` | با `series` گروهی جایگزین شد؛ ۴۸ درخواست موازی برای ۴۸ نمودار در یک صفحه، هم کند بود و هم سقف اتصال مرورگر را می‌شکست. `ports=1,2,3` برای زیرمجموعه کافی است. |
| `GET /:id/events` | رویدادها **از قبل** در پاسخ `GET /:id` (فیلد `events`) و در تب «رویدادها» برمی‌گردند. مسیر جدا فقط یک راه دوم برای همان داده بود. |
| `GET /:id/polls?range=24h` | پارامتر `range` پیاده نشد؛ `pollsFor(id)` آخرین ۵۰ پول را می‌دهد که برای تب کافی است. |

قواعد مشترک (همان الگوی `server/routes/servers.js`):

* همهٔ پاسخ‌های خواندنی `Cache-Control: no-store`.
* خطای کنترل‌شده: `res.status(Number(error?.status) || 400).json({ error })` با پیام فارسی.
* **هیچ رازی در پاسخ خروجی نیست**: نه passphrase، نه `enc`، نه `engineID`. `publicSystem` فقط `snmpUser`، `snmpAuth`، `snmpPriv` و `snmpProfile` را برمی‌گرداند.
* **بدون SSE اختصاصی:** ماژول روی bus رویداد منتشر نمی‌کند. فهرست با `useAsync(..., { interval: 60_000 })` خودش را تازه می‌کند و صفحهٔ جزئیات بعد از هر `collect` پاسخ کامل می‌گیرد. این عمدی است: ۲۰ سوییچ × ۴۸ پورت رویداد پورت‌به‌پورت، کانال SSE موجود را بی‌دلیل شلوغ می‌کرد و شمارش‌ها فقط هر دقیقه عوض می‌شوند.
* **هیچ اندپوینت نوشتنی روی دستگاه وجود ندارد** (`POST /ports/:ifIndex/enable`، `/poe/cycle`، `/vlans`): این ماژول read-only است و نبود این مسیرها عمدی و مستند است. تنها `PATCH` موجود، `watch` است که فقط یک ستون در دیتابیس NetWatch را عوض می‌کند و به سوییچ کاری ندارد.

### نمونهٔ پاسخ فهرست

```json
{
  "items": [
    {
      "id": 3,
      "name": "DIST-SW-11",
      "ip": "10.10.20.41",
      "family": "catalyst9200",
      "model": "C9200-48P",
      "location": "اتاق سرور — رک B",
      "role": "توزیع",
      "enabled": true,
      "health": "warning",
      "stale": false,
      "lastPollAt": 1796400000000,
      "lastPollOk": true,
      "lastPollError": "",
      "counts": { "total": 52, "up": 44, "active": 31, "idle": 13, "down": 8, "disabled": 0, "error": 2 },
      "rxBps": 1250000000,
      "txBps": 840000000,
      "macCount": 412,
      "openAlerts": 1,
      "firmware": "17.09.04a",
      "uptimeSec": 1843200,
      "mgmtVlan": 99,
      "source": "snmp"
    }
  ],
  "generatedAt": 1796400060000
}
```

`summary` **در پاسخ نیست**: کلاینت خودش از همان `items` جمع می‌زند (یک `useMemo` روی ۲۰ ردیف، ارزان‌تر از یک فیلد اضافی که باید با فیلترهای `health`/`family` هم‌زمان درست بماند). اگر سرور جمع می‌زد، با فیلتر سمت کلاینت ناسازگار می‌شد.

`spark` (۳۰ نمونهٔ آخر مجموع همهٔ پورت‌ها) در همان پاسخ و به‌ازای هر سوییچ می‌آید تا جدول فهرست بدون ۲۰ درخواست اضافی نمودار کوچک داشته باشد.

### نمونهٔ پاسخ جزئیات

```json
{
  "id": 3,
  "name": "DIST-SW-11",
  "ip": "10.10.20.41",
  "family": "catalyst9200",
  "model": "C9200-48P",
  "counts": { "total": 52, "up": 44, "active": 31, "idle": 13, "down": 8, "disabled": 0, "error": 2 },
  "system": {
    "sysName": "DIST-SW-11.example.local",
    "sysDescr": "Cisco IOS Software [Cupertino], Catalyst L3 Switch Software…",
    "sysObjectId": "1.3.6.1.4.1.9.1.2417",
    "serial": "FOC2345X0YZ",
    "firmware": "17.09.04a",
    "hardware": "C9200-48P",
    "uptimeSec": 1843200,
    "bootAt": 1794556800000,
    "mgmtVlan": 99,
    "mgmtIp": "10.10.20.41",
    "snmpUser": "netwatch-ro",
    "snmpAuth": "SHA-256",
    "snmpPriv": "AES-128",
    "snmpProfile": "authPriv",
    "pollIntervalSec": 60,
    "timeoutMs": 1500,
    "retries": 1,
    "stackMembers": 1,
    "poeBudgetW": 1440,
    "poeUsedW": 412.5,
    "tempC": 43.8,
    "psuStatus": "ok",
    "fanStatus": "ok"
  },
  "ports": [
    {
      "index": 10101,
      "member": 1,
      "name": "GigabitEthernet1/0/1",
      "short": "Gi1/0/1",
      "kind": "copper",
      "adminUp": true,
      "operUp": true,
      "state": "active",
      "speedMbps": 1000,
      "duplex": "full",
      "vlan": 20,
      "vlanMode": "access",
      "alias": "دوربین ورودی",
      "macCount": 3,
      "rxBps": 1250000,
      "txBps": 840000,
      "errors": 0,
      "discards": 0,
      "crcErrors": 0,
      "poeWatts": 4.3,
      "lastChangeAt": 1796300000000,
      "flapCount": 0
    }
  ],
  "macs": [],
  "events": []
}
```

### نمونهٔ پاسخ سری زمانی

```json
{
  "port": 10101,
  "from": 1796396400000,
  "to": 1796400000000,
  "bucketMs": 60000,
  "points": [
    { "t": 1796396400000, "rx": 1200000, "tx": 800000 },
    { "t": 1796396460000, "rx": 1310000, "tx": 910000 }
  ]
}
```

**نکتهٔ کلیدی برای نمودار:** در بازهٔ یک‌ساعته `bucketMs` دقیقاً `۶۰۰۰۰` است و هر نقطه یک نمونهٔ ۶۰ ثانیه‌ای. بنابراین طول آرایه `points` حداکثر ۶۰ است و اگر پورت تازه روشن شده باشد، نقاط **قبل از آن** به‌صورت `null` برمی‌گردند (`rx: null`) تا خط نمودار گمراه‌کننده از صفر شروع نشود. کلاینت `connectNulls={false}` دارد.


## ۱۲. مجوزها، امنیت و حسابرسی

| مورد | تصمیم |
|---|---|
| مجوزها | افزودن `switches:read` و `switches:write` به `ALL_PERMISSIONS` |
| viewer | `switches:read` (همراه با `servers:read`) |
| operator | `switches:write` (در `OPERATOR_PERMISSIONS`) |
| admin | هر دو |
| ستون‌های راز | فقط `auth_enc` و `priv_enc` در جدول `switches`؛ AES-256-GCM با AAD یکتای هر سوییچ: `` `switch:${id}:auth` `` و `` `switch:${id}:priv` `` |
| چرا AAD | AAD به رمز نمی‌چسبد ولی در احراز دخالت می‌کند؛ اگر ردیف `auth_enc` یک سوییچ به سوییچ دیگر کپی شود، رمزگشایی **شکست می‌خورد**. بدون AAD، جابه‌جایی ciphertext بین دو ردیف بی‌صدا پذیرفته می‌شد و کاربر می‌توانست با ویرایش دستی DB یک سوییچ را به سوییچ دیگر وصل کند |
| نام فیلد در API | `authKey` / `privKey` (نه `authpass`)؛ در پاسخ هیچ‌وقت برنمی‌گردند و در حسابرسی هم پوشانده می‌شوند |
| نمایش در UI | فقط «تنظیم شده / تنظیم نشده»؛ دکمهٔ «تغییر گذرواژه»؛ ارسال رشتهٔ خالی یعنی «تغییر نده»، نه «پاک کن» (در `updateSwitch` مقدار خالی نادیده گرفته می‌شود) |
| لاگ | `audit.js`: `TARGET_TYPES` شامل `switches: 'switch'`، و regex `SENSITIVE_KEY` شامل `authKey`، `privKey`، `auth_key`، `priv_key` (تأییدشده با تست دستی: `authProto`/`privProto`/`snmpUser`/`host`/`name` پوشانده **نمی‌شوند**) |
| نوع هدف حسابرسی | `switches: 'switch'` در `TARGET_TYPES` تا لاگ «ویرایش سوییچ» با نام درست ثبت شود |
| محدودیت شبکه | هشدار در فرم اگر `host` خارج از رنج‌های مدیریتی سازمان است (SSRF-lite؛ SNMP فقط UDP است، ولی اسکن پورت داخلی همان‌قدر بد است) |
| نرخ | حداکثر ۱ Poll دستی هم‌زمان به‌ازای هر سوییچ (قفل in-memory) تا دکمهٔ «پایش فوری» به اسپم تبدیل نشود |
| read-only | هیچ اندپوینت و هیچ دکمه‌ای برای نوشتن روی سوییچ وجود ندارد؛ این یک قید معماری است، نه یک تنظیم قابل تغییر |

**یادداشت امنیتی (نه هشدار v2c):** چون تمام ارتباط با SNMPv3 و `authPriv` است، اعتبارنامه روی شبکه رمزنگاری می‌شود و پاسخ‌ها با HMAC احراز می‌شوند. باقی‌ماندهٔ ریسک، **دسترسی به VLAN مدیریت** است: هر کسی که به آن VLAN راه پیدا کند و کاربر v3 را بداند، همان داده را می‌خواند. پس ACL روی سوییچ و جداسازی VLAN، بخشی از طراحی امنیتی است، نه یک توصیهٔ اختیاری. در `docs/fa/08-security.md` یک زیربخش «پایش سوییچ و VLAN مدیریت» اضافه می‌شود که همین را با جزئیات ACL/CISCO-AVAILABLE چک‌لیست می‌کند.

## ۱۳. رابط کاربری (ساخته و تأیید شده)

این بخش دیگر طرح پیشنهادی نیست؛ **شرح چیزی است که الان در کد هست**. هر دو صفحه به API واقعی وصل‌اند (`api.switches` / `api.switchDetail`) و هیچ fallback به دادهٔ نمایشی ندارند: اگر بک‌اند بالا نباشد، خطای شبکه نشان می‌دهند، نه سوییچ الکی.

> **وضعیت harness طراحی:** فایل `web/design-switches.html` باقی مانده تا دو صفحه را بدون Sidebar بشود دید (مثلاً برای گرفتن اسکرین‌شات مستندات). در نسخهٔ اول این harness خودش دادهٔ نمایشی تزریق می‌کرد؛ با اتصال صفحه‌ها به API آن مسیر مرده شد. در این نسخه:
>
> * `web/src/features/switches/demo.ts` (۷۳۲ خط) **حذف شد** — هیچ import‌کننده‌ای نداشت.
> * برچسب «نمایشی» در هدر جزئیات و مقدار `'demo'` در نوع `SwitchSummary.source` **حذف شدند**؛ نوع الان فقط `'snmp'` است، چون هیچ مسیری دادهٔ نمایشی تولید نمی‌کند.
> * برچسب harness به «دادهٔ واقعی · بک‌اند لازم است» تغییر کرد، چون دیگر داده‌ای تزریق نمی‌کند.
> * harness در `vite build` ورودی ندارد (`web/vite.config.ts` هیچ `rollupOptions.input` ندارد)، پس در باندل تولیدی نیست.

| فایل | نقش |
|---|---|
| `web/src/pages/Switches.tsx` | فهرست سوییچ‌ها، فیلتر، سنجه‌های کل، جدول، فرم افزودن/ویرایش |
| `web/src/pages/SwitchDetail.tsx` | جزئیات: Faceplate همیشه بالا + ۵ تب |
| `web/src/features/switches/Faceplate.tsx` | نمای فیزیکی پورت‌ها (فقط نمایش/انتخاب) |
| `web/src/features/switches/PortTrafficChart.tsx` | نمودار ترافیک پهن و کوتاه هر پورت |
| `web/src/features/switches/SwitchForm.tsx` | فرم ثبت/ویرایش با تست اتصال SNMPv3 |
| `web/src/features/switches/shared.tsx` | رنگ/برچسب وضعیت، نشان سلامت، قالب اعداد |
| `web/design-switches.html` + `web/src/design/switches-main.tsx` | Harness طراحی: همان دو صفحهٔ واقعی را بدون Sidebar رندر می‌کند؛ **دادهٔ نمایشی ندارد** و برای دیدن داده باید بک‌اند بالا و نشست معتبر باشد |

مسیرها: `/switches` و `/switches/:id`. آیتم منو در گروه «پایش» و بالای `/map` قرار گرفته، با آیکن `Network`.

### ۱۳.۱ فهرست `/switches`

```
┌────────────────────────────────────────────────────────────────────────────┐
│ پایش سوییچ‌ها                        [دادهٔ نمایشی]  [به‌روزرسانی]         │
│ ۲۰ سوییچ سیسکو، وضعیت پورت و ترافیک                                        │
├──────────────────────┬──────────────────────┬──────────────┬──────────────┤
│ سوییچ‌ها ۲۰          │ پورت متصل ۶۱۰/۷۳۴   │ نیازمند بررسی│ ترافیک کل ۹.۲G│
├──────────────────────┴──────────────────────┴──────────────┴──────────────┤
│ ترافیک کل (۱ ساعت)                          │ توزیع پورت‌ها                │
│ [نمودار پهن ۱۲۰px با دو سری دریافت/ارسال]   │ فعال/بی‌کار/قطع/غیرفعال/خطا  │
├────────────────────────────────────────────────────────────────────────────┤
│ [جست‌وجو: نام، IP، مدل یا محل…]  [همه][سالم][هشدار][بحرانی]  [مدل ▾]      │
├────────────────────────────────────────────────────────────────────────────┤
│ سوییچ        │وضعیت│پورت‌ها │متصل│فعال│بی‌کار│قطع│ترافیک ۱ ساعت│MAC│آخرین پول│
│ CORE-SW-01   │ ●   │▓▓▓▓░░  │ 44 │ 31 │  13 │  8 │ [نمودار]    │412│ ۱۲ ثانیه│
└────────────────────────────────────────────────────────────────────────────┘
```

نکات پیاده‌سازی:

* **چهار سنجهٔ بالای صفحه**: تعداد سوییچ، پورت متصل (با درصد اشغال)، سوییچ‌های نیازمند بررسی (هشدار + بحرانی + کهنه)، ترافیک کل لحظه‌ای.
* **کارت ترافیک کل** یک نمودار پهن با دو سری RX/TX و راهنمای رنگ است؛ همان کامپوننت `PortTrafficChart` با ارتفاع بیشتر.
* **کارت توزیع پورت‌ها** پنج نوار افقی (فعال، بی‌کار، قطع، غیرفعال، خطا) با درصد نسبت به کل.
* **فیلترها** در URL ذخیره می‌شوند (`?health=warning&family=catalyst9200&q=...`) تا لینک قابل اشتراک باشد؛ `useSearchParams` الگوی موجود پروژه.
* **ستون‌های عددی** با `title` تعریف فنی هر شمارش (همان جدول بخش ۹) — کاربر بدون خواندن مستندات می‌فهمد «فعال» یعنی چه.
* **ستون ترافیک** یک نمودار کوچک ۱۳۰×۳۴ بدون محور است؛ فقط شکل موج برای مقایسهٔ سریع بین سوییچ‌ها.
* **وضعیت** با نشان رنگی + متن: سالم (سبز)، هشدار (کهربایی)، بحرانی (قرمز)، کهنه (خاکستری خط‌چین)، نامشخص.
* روی موبایل، جدول به کارت‌های عمودی تبدیل می‌شود؛ نمودار کوچک حذف نمی‌شود چون همان چیزی است که کاربر موبایل بیشتر لازم دارد.

![فهرست سوییچ‌ها، تم روشن](assets/switch-list-light.png)

![فهرست سوییچ‌ها، تم تاریک](assets/switch-list-dark.png)

### ۱۳.۲ صفحهٔ جزئیات `/switches/:id`

چیدمان از بالا به پایین (این ترتیب عمدی است و در کد اعمال شده):

1. **هدر** — لینک بازگشت، نام + نشان سلامت + نشان خانواده + «نمایشی» + «دادهٔ کهنه»، سپس یک خط `dir="ltr"` با IP · مدل · firmware · VLAN مدیریت · تعداد عضو استک، محل نصب، «آخرین پول: ۱۲ ثانیه پیش» و دکمهٔ به‌روزرسانی.
2. **بنر خطا** (فقط اگر `stale`): «آخرین پول ناموفق بوده است؛ اعداد این صفحه قابل اعتماد نیستند» + متن خطای فنی در یک خط `dir="ltr"` با `truncate` و `title` کامل.
3. **شش سنجه**: پورت متصل (x/y + درصد)، فعال، قطع/غیرفعال، پورت خطادار، ترافیک (rx+tx)، MAC. هر سنجه یک «راهنمای یک‌خطی» دارد.
4. **Faceplate — همیشه بالای صفحه، مستقل از تب.** زیرش یک نوار راهنما با شمارش هر وضعیت و جملهٔ «برای دیدن جزئیات هر پورت، روی آن در نمای بالا بزنید».
5. **تب‌ها**: پورت‌ها | جدول MAC | رویدادها | سخت‌افزار | SNMP و پول.

> **تصمیم مهم:** Faceplate از داخل تب «پورت‌ها» بیرون کشیده شد. اگر داخل تب باشد، با عوض کردن تب ناپدید می‌شود و «نگاه اول = کدام پورت» از دست می‌رود. حالا Faceplate ثابت است و تب‌ها فقط محتوای زیرش را عوض می‌کنند. کلیک روی پورت در هر تب، خودش تب «پورت‌ها» را فعال می‌کند و بعد اسکرول می‌کند.

#### Faceplate

یک قاب تیرهٔ مستقل از تم (`#1b2432`) که شبیه پنل جلوی دستگاه است؛ داخل صفحهٔ RTL با `dir="ltr"`.

| ویژگی | تصمیم پیاده‌شده |
|---|---|
| رندر | `div` + CSS Grid؛ هر پورت یک `<button>` واقعی، نه تصویر و نه `div` کلیک‌پذیر |
| جهت | کانتینر `dir="ltr"` — پورت ۱ همیشه چپ‌ترین است. اگر این را از دست بدهیم، اپراتور کابل را در پورت اشتباه می‌کشد |
| چیدمان مسی | یک شبکهٔ ۲۴ ستونه (`repeat(24, minmax(0,1fr))`)؛ ۴۸ پورت = دو ردیف ۲۴تایی، ۲۴ پورت = یک ردیف |
| چیدمان uplink | ستون جدا با `repeat(4, 34px)` و جداکنندهٔ عمودی؛ پهن‌تر از پورت مسی تا `SFP` جا شود |
| اندازه | پورت مسی `h-9` (~۳۶px)، uplink `h-11` (~۴۴px)؛ عدد پورت داخل هر خانه |
| استک | برای هر عضو یک پنل جدا با برچسب `Member 1/2/…` و همان چیدمان |
| کلیک | پورت انتخاب می‌شود → حلقهٔ `ring-2` روی همان پورت + اسکرول نرم به ردیف متناظر در فهرست |
| Hover | `title` با نام کامل، alias، وضعیت، سرعت، VLAN، تعداد MAC، rx/tx |
| کیبورد | هر پورت `Tab`-پذیر است؛ `aria-label` شامل نام لاتین، وضعیت فارسی، alias؛ `aria-pressed` وضعیت انتخاب |
| رنگ تنها حامل معنا نیست | شکل نشانه هم تغییر می‌کند: پر (فعال)، توخالی (بی‌کار)، کم‌رنگ (قطع)، میلهٔ باریک (غیرفعال)، مربع چرخیده (خطا) |
| سرریز | در عرض کم، قاب `overflow-x-auto` دارد و شبکه حداقل ۷۲۰px می‌ماند؛ پورت‌ها هرگز به ۱۶px فشرده نمی‌شوند |

رنگ‌ها (مشترک بین تم روشن و تاریک، چون روی قاب تیره ثابت‌اند):

| وضعیت | رنگ | نشانه |
|---|---|---|
| فعال | `#16a34a` | توپر + هالهٔ نبض |
| بی‌کار | `#0ea5e9` | توخالی |
| قطع | `#94a3b8` | کم‌رنگ و کوچک |
| غیرفعال | `#64748b` | میلهٔ باریک افقی |
| خطا | `#dc2626` | مربع چرخیدهٔ ۴۵ درجه |

راهنمای پایین قاب، همان پنج رنگ را با برچسب فارسی تکرار می‌کند (دوباره: رنگ تنها حامل معنا نیست، برچسب هم هست).

#### فهرست پورت‌ها (تب اول)

بالای فهرست یک نوار فیلتر: جست‌وجو (نام، alias، VLAN)، چیپ «همه (۵۲)» و سپس یک چیپ برای هر وضعیت با تعدادش، و راهنمای رنگ نمودار. زیرش یک خط راهنما: «۵۲ پورت نمایش داده می‌شود · نمودارها فقط وقتی در دید باشند رسم می‌شوند».

هر ردیف (`PortRow`) یک کارت افقی است:

| ناحیه | محتوا |
|---|---|
| راست | نام پورت لاتین (دکمه، `dir="ltr"`)، چیپ وضعیت با رنگ همان وضعیت، چیپ سرعت (`1G`، `100M`، ` half`)، چیپ VLAN یا `trunk`، و alias فارسی زیرش |
| وسط | عنوان «۱ ساعت گذشته» + `↓ rx` و `↑ tx` با `formatBitrate`، سپس **نمودار پهن ۹۶px** |
| چپ | ستون آمار: تعداد MAC، خطا (با راهنمای CRC)، PoE (`تأمین` یا `بدون PoE`)، و هشدار «نوسان لینک: n بار» یا زمان آخرین تغییر |

* **تنبل‌سازی:** نمودار هر ردیف با `IntersectionObserver` و `rootMargin: '300px 0px'` فقط یک‌بار ساخته می‌شود. با ۵۲ پورت، این تفاوت بین «صفحه در ۰.۲ ثانیه باز می‌شود» و «۳ ثانیه فریز» است.
* **پورت قطع/غیرفعال** نمودار ندارد؛ به‌جایش یک پنل خط‌چین با متن «لینک قطع است — ترافیکی نیست» یا «پورت از طرف مدیر غیرفعال است» و زمان آخرین تغییر.
* ردیف انتخاب‌شده `ring-2` دارد تا کلیک روی Faceplate و ردیف متناظر به هم وصل شوند.

#### نمودار ترافیک پورت

* ارتفاع ۹۶px (و ۳۴px در فهرست)، عرض کامل ستون — **پهن و کم‌ارتفاع**، دقیقاً همان چیزی که برای مقایسهٔ چشمی لازم است.
* دو سری `AreaChart` نیمه‌شفاف: دریافت آبی (`#2563eb`)، ارسال بنفش (`#8b5cf6`).
* محور X فقط چند ساعت (با `minTickGap`)، بدون محور Y — عدد دقیق در tooltip و در خط بالای نمودار هست.
* `Tooltip` سفارشی: ساعت + دریافت + ارسال با `formatBitrate`.
* سطل ۱ دقیقه، حداکثر ۶۰ نقطه، `connectNulls={false}` تا گپ داده به‌صورت شکست در خط دیده شود نه خط مستقیم گمراه‌کننده.
* **پورت متصل با شمارندهٔ صفر** پیام «در این یک ساعت ترافیکی رد و بدل نشده» می‌گیرد، نه خط تخت روی صفر؛ این تفاوت بین «پورت مرده» و «پورت سالم بی‌مصرف» است.
* بدون انیمیشن (`isAnimationActive={false}`) — با ۵۰ نمودار، انیمیشن فقط هزینه است.

#### تب جدول MAC

جست‌وجو روی MAC و نام پورت، چیپ «فقط MAC تکراری»، شمارش نتایج، و جدول: MAC (لاتین)، پورت، VLAN، نوع، وندور، عمر. حداکثر ۴۰۰ ردیف رندر می‌شود (با پیام اگر بیشتر بود). ردیف‌های تکراری پس‌زمینهٔ قرمز کم‌رنگ و نشان «تکراری» دارند — نشانهٔ حلقه یا جابه‌جایی MAC.

#### تب رویدادها

تایم‌لاین عمودی با نقطهٔ رنگی شدت (info/warning/critical)، نشان شدت، چیپ پورت (اگر مربوط به پورت باشد)، زمان نسبی + تاریخ کامل جلالی، و متن رویداد.

#### تب سخت‌افزار

دو کارت:
* **شناسنامه**: sysName، sysObjectID، مدل، سری، نسخهٔ سخت‌افزار، firmware، uptime، زمان روشن‌شدن، و `sysDescr` کامل در یک بلوک `dir="ltr"`.
* **محیط و توان**: دما، PoE مصرفی/بودجه با نوار پیشرفت (بالای ۸۵٪ قرمز)، وضعیت PSU، وضعیت فن، و شمارش پورت مسی/SFP.

#### تب SNMP و پول

دو کارت:
* **اعتبارنامهٔ SNMPv3**: کاربر، سطح امنیتی، پروتکل احراز هویت، پروتکل رمزنگاری، آدرس مدیریت، VLAN مدیریت — با یادداشت صریح «فقط خواندن؛ این ماژول هیچ فرمانی به سوییچ نمی‌فرستد».
* **زمان‌بندی پول**: تناوب، مهلت، تعداد تلاش، زمان آخرین پول موفق، آستانهٔ کهنگی، و چیپ‌های MIB استفاده‌شده (IF-MIB، Q-BRIDGE-MIB، BRIDGE-MIB، POWER-ETHERNET-MIB، CISCO-PROCESS-MIB).

> گذرواژه‌ها هرگز نمایش داده نمی‌شوند؛ فقط «تنظیم شده» و دکمهٔ «تغییر».

![صفحهٔ جزئیات، تم روشن](assets/switch-detail-light.png)

![صفحهٔ جزئیات، تم تاریک](assets/switch-detail-dark.png)

### ۱۳.۳ حالت‌های خالی و خطا

| حالت | پیام |
|---|---|
| هیچ سوییچی ثبت نشده | «هنوز سوییچی اضافه نشده» + دکمهٔ افزودن |
| فیلتر نتیجه نداد | «سوییچی با این فیلتر پیدا نشد» + دکمهٔ پاک‌کردن فیلترها |
| فیلتر پورت نتیجه نداد | «پورتی با این فیلتر نیست» |
| سوییچ تازه، هنوز Poll نشده | «در حال دریافت اطلاعات از سوییچ…» با اسپینر |
| SNMP timeout | «سوییچ به درخواست SNMP پاسخ نداد» + [تست اتصال] + راهنمای ACL |
| SNMP auth | «احراز هویت SNMPv3 رد شد» + اشاره به نام کاربری/پروتکل/اختلاف ساعت |
| OID پشتیبانی نمی‌شود | همان بخش: «این مدل یا نسخهٔ firmware این داده را ارائه نمی‌کند» — نه خطای کلی |
| سوییچ ناموجود | صفحهٔ «سوییچ پیدا نشد» + لینک بازگشت به فهرست |

![نمای موبایل (۳۹۰px، ارتفاع کامل)](assets/switch-mobile.png)

![Faceplate یک استک دو عضوی، تم روشن](assets/switch-stack-light.png)

### ۱۳.۴ دسترس‌پذیری

* هر نمودار و هر گروه رنگ، معادل متنی دارد (نشان وضعیت + برچسب + `aria-label`).
* هر پورت Faceplate یک دکمهٔ واقعی با `aria-pressed` است؛ نمودارها `aria-hidden` هستند چون اطلاعاتشان در متن آمده.
* ترتیب `Tab` منطقی است: فیلترها → Faceplate → تب‌ها → ردیف‌ها.
* در `prefers-reduced-motion`، اسکرول نرم و نبض پورت خاموش می‌شود.
* اعداد فارسی، برچسب‌های فنی لاتین (`Gi1/0/1`، `1G`، MAC، VLAN) — همان تصمیم صریح کاربر.


## ۱۴. هشدارها

`alerts` با ستون `switch_id` (Migration ۲۷) و `duplicate_key = switch:<id>:<kind>` — دقیقاً همان قرارداد `server:<id>:<kind>`.

هفت نوع، همه در مجموعهٔ `kinds` در `alerts.js` و همه **واقعاً ساخته می‌شوند**:

| نوع | شرط دقیق | شدت | نقطهٔ فراخوانی |
|---|---|---|---|
| `switch_unreachable` | `consecutive_failures >= 3` | critical | `markPollFailure` → `alertUnreachable` |
| `switch_port_down` | پورتِ `watch=1` از `oper_up` به down رفت | warning | `saveCollection.watchDown` → `alertPortDown` |
| `switch_port_flap` | ≥۳ تغییر وضعیت در ۱۰ دقیقه | warning | `alertPortHealth` |
| `switch_port_errors` | نرخ خطا از آستانه گذشت | warning | `alertPortHealth` |
| `switch_poe_budget` | `poeUsedW / poeBudgetW >= 0.90` | warning | `saveCollection.facts` → `alertPoeBudget` |
| `switch_neighbor_lost` | همسایه‌ای که در Poll قبل بود و الان نیست | warning | `saveCollection.facts.lostNeighbors` → `alertNeighborLost` |
| `switch_mac_limit` | `macsSeen >= LIMITS.maxRows` | info | `saveCollection.facts.macsSeen` → `alertMacLimit` |

**`switch_recovered` وجود ندارد و نباید داشته باشد.** بازگشت از خطا یک **نوع جدید** نیست؛ همان ردیف `switch_unreachable` است که `status`ش به `resolved` تغییر می‌کند (`resolveSwitchAlert`). ساختن ردیف تازه برای بازگشت، مرکز هشدار را با «هشدار بازیابی» پر می‌کرد که هیچ اقدامی لازم ندارد. همین قاعده برای شش نوع دیگر هم برقرار است: `alertPoeBudget`، `alertNeighborLost` و `alertMacLimit` وقتی شرط برطرف شد، هشدار فعال را resolve می‌کنند و `null` برمی‌گردانند.

قواعد:

* **یکتا بودن:** `duplicate_key = switch:<id>:<kind>` و `openSwitchAlert` پیش از درج، ردیف `active`/`acknowledged` موجود را برمی‌گرداند (`{created:false}`). پس Poll هر ۶۰ ثانیه یک هشدار ۹۰٪ PoE را ۱۴۴۰ بار در روز نمی‌سازد.
* **`alert_enabled = 0`** روی سوییچ → هیچ هشداری ساخته نمی‌شود، ولی داده ثبت می‌شود (`alertsVisible` در مسیر Poll).
* **پنجرهٔ تعمیرات** فعال (`maintenance_windows`) هشدار را `suppressed` می‌کند اگر به `device_id` وصل باشد؛ در غیر این صورت فقط سطح سوییچ.
* **بازگشت به نرمال** → همان ردیف `resolved` می‌شود، نه ردیف جدید.
* **`switch_poe_budget` با بودجهٔ نامعلوم:** اگر سوییچ `poeBudgetW` را گزارش نکند (CBS350 بدون PoE، یا MIB ناقص)، تابع بی‌صدا `null` برمی‌گرداند — نه هشدار کاذب با مخرج صفر.
* **`switch_mac_limit` اطلاعاتی است، نه خطا:** رسیدن به سقف `walk` یعنی جدول MAC بزرگ‌تر از بودجهٔ ما است، نه اینکه سوییچ خراب است. Severity آن `info` است و در مرکز هشدار نباید قرمز نمایش داده شود.
* **اتصال به مرکز هشدار:** `server/routes/ops.js` با `LEFT JOIN switches sw ON sw.id = a.switch_id` و `sw.name AS switchName` هشدار سوییچ را **نام‌دار** برمی‌گرداند و `Alerts.tsx` با شاخهٔ `alert.switchId` به `/switches/:id` لینک می‌دهد. بدون این دو، هشدار سوییچ بی‌نام و غیرقابل‌کلیک بود — این یک باگ واقعی بود که در بازبینی پیدا و رفع شد.

## ۱۵. تنظیمات و متغیرهای محیطی

پنج متغیر، همه با پیش‌فرض امن و بازهٔ مرزگذاری‌شده در `envInt()`:

| متغیر | پیش‌فرض | بازهٔ مجاز | توضیح |
|---|---|---|---|
| `NETWATCH_SWITCH_POLL` | `1` | `0`/`1` | `0` → زمان‌بند کاملاً خاموش (مثل `NETWATCH_SERVER_POLL`) |
| `NETWATCH_SWITCH_CONCURRENCY` | `3` | ۱..۱۰ | تعداد Poll هم‌زمان در هر دسته |
| `NETWATCH_SWITCH_RAW_HOURS` | `48` | ۱..۷۲۰ | نگهداشت سری دقیقه‌ای |
| `NETWATCH_SWITCH_HOURLY_DAYS` | `30` | ۲..۳۶۵۰ | نگهداشت رول‌آپ ساعتی |
| `NETWATCH_SWITCH_EVENT_DAYS` | `90` | ۷..۳۶۵۰ | نگهداشت `switch_events` |
| `NETWATCH_SWITCH_POLL_DAYS` | `30` | ۱..۳۶۵۰ | نگهداشت `switch_polls` |

قاعدهٔ مرزگذاری: هر مقدار غیرعددی، منفی یا خارج از بازه **بی‌صدا به پیش‌فرض برمی‌گردد**، نه به مقدار وارد‌شده. این عمدی است: `NETWATCH_SWITCH_RAW_HOURS=0` نباید کل سری زمانی را در اولین تیک پاک کند و `=100000` نباید دیسک را پر کند.

**این ماژول هیچ رازی از محیط نمی‌خواند.** اعتبارنامهٔ SNMPv3 برای هر سوییچ جداگانه در پایگاه‌داده و با AES-256-GCM ذخیره می‌شود؛ متغیر محیطی برای passphrase وجود ندارد و نباید اضافه شود (متغیر محیطی در `ps`، `/proc/<pid>/environ` و فایل یونیت systemd قابل خواندن است).

تنظیمات per-switch در `store.js` با `clampInt()` مرزگذاری می‌شوند و در جدول `switches` ذخیره می‌شوند، نه در `settings`:

| فیلد | پیش‌فرض | بازه |
|---|---|---|
| `pollIntervalSec` | ۶۰ | ۳۰..۳۰۰ |
| `timeoutMs` | ۱۵۰۰ | ۵۰۰..۳۰۰۰۰ |
| `retries` | ۱ | ۰..۵ |

`clampInt` برخلاف `envInt` مقدار خارج از بازه را به نزدیک‌ترین مرز **می‌چسباند** (نه به پیش‌فرض): کاربری که ۵۰۰ وارد کند، ۳۰۰ می‌گیرد و در فرم می‌بیند، نه یک بازگشت بی‌صدا به ۶۰.

## ۱۶. نگهداشت و حجم

تخمین برای یک سوییچ ۴۸ پورتی با Poll ۶۰ ثانیه (و بعد ضرب در ۲۰):

| جدول | ردیف در روز | نگهداشت واقعی |
|---|---|---|
| `switch_port_metrics` | ۴۸ × ۱۴۴۰ = **۶۹٬۱۲۰** | ۴۸ ساعت (`RAW_HOURS`) ≈ ۱۳۸k ردیف/سوییچ |
| `switch_port_hourly` | ۴۸ × ۲۴ = ۱٬۱۵۲ | ۳۰ روز (`HOURLY_DAYS`) ≈ ۳۵k |
| `switch_macs` | **صفر رشد** — هر Poll با `DELETE` + `INSERT` جایگزین می‌شود | بدون نگهداشت؛ فقط snapshot فعلی |
| `switch_neighbors` | **صفر رشد** — همان الگوی MAC | بدون نگهداشت |
| `switch_polls` | ۱٬۴۴۰ | ۳۰ روز (`POLL_DAYS`) ≈ ۴۳k |
| `switch_events` | چند ده | ۹۰ روز (`EVENT_DAYS`) |

**دو جدولی که «نگهداشت» ندارند:** `switch_macs` و `switch_neighbors` هرگز تاریخچه جمع نمی‌کنند؛ در هر Poll کل محتوای آن سوییچ پاک و از نو نوشته می‌شود. دلیل: جدول MAC یک **وضعیت** است نه یک رویداد — MACی که ۱۰ دقیقه پیش یاد گرفته شده و الان نیست، برای اپراتور فقط نویز است. تاریخچهٔ «چه زمانی چه MACی آمد» در `switch_events` می‌ماند، نه اینجا. پس هر دو جدول اندازه‌شان با تعداد پورت و MAC فعال محدود می‌شود، نه با زمان.

**برای ۲۰ سوییچ:** حدود **۱.۴ میلیون ردیف خام در روز** (۲۰ × ۶۹٬۱۲۰)، و در نگهداشت ۴۸ ساعته حدود **۲.۸ میلیون ردیف** در اوج. این عدد بزرگ به نظر می‌رسد ولی:

* **فعلاً همهٔ پورت‌ها نوشته می‌شوند**، از جمله پورت‌های down (که نرخشان صفر است). فیلترکردنشان ۳۰–۵۰٪ صرفه دارد ولی پیاده نشده؛ دلیل: یک پورت down که تازه up شده باید سری پیوسته داشته باشد، و «سوراخ» در سری، نمودار را بدتر از یک خط صفر گمراه می‌کند. اگر حجم مشکل شد، این اولین جایی است که باید بهینه شود.
* هر ردیف کوچک است: اندازه‌گیری‌شده **۹۲.۶ بایت** با ایندکس و WAL (تخمین قبلی ۷۰–۹۰ بود).
* پس حجم فایل SQLite برای **یک روز** ۲۰ سوییچ ۱۲۲ مگابایت است؛ در اوج نگهداشت ۴۸ ساعته حدود **۲۵۰ مگابایت** به‌علاوهٔ جدول‌های ساعتی و `switch_polls`. تخمین قبلی «۳۰۰–۴۰۰ مگابایت» کمی بدبینانه بود ولی مرتبهٔ بزرگی درست است.

### آزمون بار — **اجرا شد** (بخش ۱۶ دیگر تخمین نیست)

`server/tests/heavy/switch-load.test.mjs` همان سناریوی پذیرش را اجرا می‌کند: **۲۰ سوییچ × ۴۸ پورت × ۱۴۴۰ دقیقه = ۱٬۳۸۱٬۴۴۰ ردیف** از مسیر واقعی `saveCollection` (نه درج مستقیم SQL). با `npm run test:heavy` اجرا می‌شود؛ `NETWATCH_LOAD_SCALE=0.05` نسخهٔ دودیِ سریعش است.

| سنجه | نتیجهٔ اندازه‌گیری‌شده | معیار |
|---|---|---|
| ردیف متریک | ۱٬۳۸۱٬۴۴۰ | ۲۰ × ۴۸ × ۱۳۹۹ (نخستین Poll هر پورت baseline است و ردیف ندارد) |
| زمان درج کل | **۳۱.۲ ثانیه** | — |
| نرخ درج | **۴۴٬۲۷۲ ردیف/ثانیه** | — |
| حجم فایل (db+wal) | **۱۲۲ مگابایت** | سقف تست: ۴۰۰ |
| بایت به‌ازای ردیف | **۹۲.۶** | — |
| کوئری «۶۰ نقطهٔ آخر یک پورت» | **p95 = ۰.۰۲ms** | < ۵۰ms ✅ |
| `getSwitchDetail` | ۰.۷ms | — |
| `seriesFor('1h')` | ۵.۲ms | — |
| `sparklinesFor(۲۰ سوییچ)` | ۱۱.۹ms | — |

یافتهٔ مهم: کوئری نمودار **سه مرتبهٔ بزرگی** زیر سقف است، پس تنگنا نیست. زمان درج ۴۴k ردیف/ثانیه یعنی یک Poll واقعی (۲۰ سوییچ × ۴۸ پورت = ۹۶۰ ردیف) زیر ۲۵ میلی‌ثانیه طول می‌کشد — کاملاً در حاشیهٔ امن. اگر روزی ۲۰۰ سوییچ شد، درج به ۳۱۲ ثانیه در روز می‌رسد که هنوز ۰.۴٪ زمان است، ولی حجم فایل به ۲.۵ گیگابایت می‌رود؛ **آن نقطه** جایی است که بند ۶ («فقط پورت‌های up») لازم می‌شود.

> **توجه:** این آزمون درج و کوئری را می‌سنجد، **نه** بار هم‌زمانِ ۲۰ سوییچ واقعی روی SNMP. تأخیر شبکه و محدودیت CPU سوییچ در `qa:load`/`qa:soak` سنجیده می‌شود، نه اینجا.

با `WITHOUT ROWID` و کلید `(switch_id, if_index, ts)` درج‌ها به‌صورت append در B-tree انجام می‌شوند و کوئری بازه (همیشه `if_index` + بازهٔ زمانی) یک range scan باریک است.

**آزمون پذیرش:** ✅ **اجرا شد** — نتیجه در جدول بالا. اگر کوئری از ۵۰ms بگذرد آزمون fail می‌شود، پس رگرسیون کارایی در CI سنگین دیده می‌شود، نه در محیط کاربر.

کارایی — **آنچه پیاده شده** و **آنچه پیشنهاد است**:

| # | کار | وضعیت |
|---|---|---|
| ۱ | همهٔ پورت‌های یک سوییچ در **یک تراکنش** با prepared statement | ✅ پیاده شده (`transaction()` در `saveCollection`) |
| ۲ | Rollup ساعتی **پیش از** حذف ردیف‌های خام | ✅ پیاده شده (`pruneSwitchMetrics` اول `rollupHourly(rawBefore)`، بعد حذف) |
| ۳ | حذف دسته‌ای ۳۰ سطلی با سقف ۲۰۰ دور، تا هر تراکنش write-lock کوتاه داشته باشد | ✅ پیاده شده |
| ۴ | `PRAGMA optimize` پس از هر prune | ✅ پیاده شده |
| ۵ | Prune در همان `setInterval` با `unref()`، هر ۶ ساعت | ✅ پیاده شده (`PRUNE_MS`) |
| ۶ | نوشتن فقط پورت‌های `up` | ⬜ انجام نشده — ۳۰–۵۰٪ صرفه، با هزینهٔ سوراخ‌شدن سری. آزمون بار نشان داد تا ~۲۰۰ سوییچ لازم نیست |
| ۷ | `ANALYZE` دوره‌ای روی جدول متریک | ⬜ انجام نشده |

**ترتیب rollup و حذف، یک قید درستی است نه بهینه‌سازی:** اگر حذف قبل از rollup اجرا شود، ردیف‌های خامی که هنوز در `switch_port_hourly` تجمیع نشده‌اند برای همیشه از دست می‌روند و بازهٔ `7d`/`30d` سوراخ می‌شود. کد فعلی این ترتیب را رعایت می‌کند و تست `switch-store` آن را می‌پاید.

## ۱۷. طرح تست

**۴۷ تست موجود، همه سبز** (در مجموع ۳۷۸ تست واحد پروژه):

| سطح | چه چیزی | فایل | تعداد |
|---|---|---|---|
| واحد | تبدیل `Buffer` هشت‌اکتتی → رشتهٔ اعشاری، wrap/reset/gap، نرخ، درصد اشغال، شش وضعیت پورت | `switch-counters.test.mjs` | ۶ |
| واحد | نگاشت خطای `net-snmp` به هفت کد قرارداد، الزام `authPriv`، نگاشت نام پروتکل‌ها | `switch-snmp.test.mjs` | ۴ |
| واحد | ایجنت SNMP جعلی روی `node:dgram`: پاسخ سالم و سناریوی timeout | `switch-snmp-agent.test.mjs` | ۲ |
| واحد | پارس `sysDescr` → مدل/firmware/خانواده؛ `stack_members`؛ ساختار Faceplate ۸/۲۴/۴۸ پورت؛ نرمال‌سازی نام پورت | `switch-normalize.test.mjs` | ۷ |
| واحد | `saveCollection`، upsert وضعیت پورت، رول‌آپ، `pruneSwitchMetrics`، سطل مرزی، MAC/همسایه، cascade | `switch-store.test.mjs` | ۱۰ |
| واحد | هر هفت نوع هشدار: باز شدن، عدم تکرار، resolve، `facts` | `switch-alerts.test.mjs` | ۱۱ |
| واحد | `collect.js` با کلاینت جعلی: کشف، پورت‌ها، FDB، LLDP، تحمل `SNMP_NOT_SUPPORTED` | `switch-collect.test.mjs` | ۴ |
| یکپارچگی | CRUD + ماتریس RBAC (viewer نمی‌تواند POST کند) + مسیرهای سری/MAC/همسایه | `integration/switch-api.test.mjs` | ۸ |
| بار (heavy) | ۲۰ سوییچ × ۴۸ پورت × ۲۴ ساعت از مسیر واقعی `saveCollection`؛ نرخ درج، حجم فایل، p95 کوئری ۶۰ نقطه | `heavy/switch-load.test.mjs` | ۱ (`npm run test:heavy`) |

**آنچه در طرح بود و ساخته نشد:**

| مورد | چرا |
|---|---|
| `server/tests/integration/switch-migration.test.mjs` | Migration ۲۷ idempotent است و با هر اجرای تست یکپارچه روی DB تازه ساخته می‌شود؛ تست جدا ارزش اضافه نداشت. ولی **ارتقا از نسخهٔ ۲۶** تست اختصاصی ندارد — شکاف واقعی |
| `server/tests/e2e/switch-flow.test.mjs` | جریان «افزودن → فهرست → جزئیات → کلیک پورت» فقط دستی و با اسکرین‌شات بررسی شد |
| تست UI با Playwright | اسکرین‌شات‌ها در `docs/fa/assets/` هستند، ولی تست خودکار نیست |
| تست ارتقا از Schema 26 به 27 | شکاف واقعی: migration روی DB خالی تست شده، نه روی DB پر از دادهٔ نسخهٔ قبل |

ایجنت جعلی (`switch-snmp-agent`) مهم‌ترین قطعه است: بدون آن، هر تست SNMP به دستگاه فیزیکی وابسته می‌شد. **محدودیت فعلی:** فقط پاسخ سالم و timeout را شبیه‌سازی می‌کند، نه `error-status` واقعی و نه پاسخ بزرگ‌تر از بسته. افزودن این دو، تست را از «شاد» به «مقاوم» می‌برد.

## ۱۸. فازبندی

| فاز | محتوا | وضعیت |
|---|---|---|
| ۰ | تأیید OID روی دستگاه واقعی با `snmpwalk` (پیوست الف) | ⬜ باقی‌مانده — پیش‌نیاز فاز ۲ |
| ۱ | **UI با دادهٔ نمایشی**: فهرست، جزئیات، Faceplate، نمودار پورت، ۵ تب، حالت‌های خالی | ✅ **انجام شد** (`Switches.tsx`, `SwitchDetail.tsx`, `features/switches/*`) |
| ۲ | Migration ۲۷ + `store.js` + API خواندن + جایگزینی `demo.ts` با `useAsync` | ✅ انجام شد — `server/db-migrations.js`، `switch-monitoring/store.js` (۱۱۱۰ خط)، `routes/switches.js`، هر دو صفحه به API وصل‌اند |
| ۳ | `snmp.js` (پوستهٔ net-snmp) + `oids.js` + `normalize.js` + `counters.js` + `poller.js` + تست واحد و ایجنت جعلی | ✅ انجام شد — `switch-snmp` ۴، `switch-snmp-agent` ۲، `switch-collect` ۴، `switch-normalize` ۷، `switch-counters` ۶ |
| ۴ | MAC/همسایه/رویداد واقعی + هشدارها + اتصال به مرکز هشدار | ✅ انجام شد — `switch-store` ۱۰، `switch-alerts` ۱۱ (هر هفت نوع)، `ops.js` join و لینک در `Alerts.tsx` |
| ۵ | اتصال به `/devices` (بخش ۵.۱) + تب SNMP واقعی + تست اتصال | ✅ انجام شد — تطبیق IP و `device_id`، `/test` بی‌ذخیره و `/test` ذخیره‌شده هر دو، تب «SNMP و پول» |
| ۶ | تست بار ۲۰ سوییچ + Playwright + مستندات (`06-api`، `05-database`، `08-security`، `12-retention`، `.env.example`) | 🟡 **تست بار ✅ انجام شد** (بخش ۱۶: ۱٬۳۸۱٬۴۴۰ ردیف، ۳۱ ثانیه، ۱۲۲MB، p95 = ۰.۰۲ms)؛ مستندات ✅ (بخش ۲۲)؛ `switch-api` ۸ تست ✅؛ **Playwright باقی‌مانده** |

**تنها کار واقعاً باقی‌مانده:**

1. **فاز ۰ — تأیید OID روی سخت‌افزار واقعی.** بدون این، همهٔ ۴۷ تست سبز روی ایجنت جعلی اجرا شده‌اند، نه روی سوییچ. تفاوت OID بین firmwareها بزرگ‌ترین ریسک این ماژول است (بخش ۱۹).
2. **Playwright برای دو صفحهٔ سوییچ.** الان فقط با اسکرین‌شات دستی بررسی شده‌اند. این تنها نبودِ **خودکارسازی** است، نه نبودِ قابلیت.
3. **افزودن `error-status` و بستهٔ بزرگ به ایجنت جعلی** تا تست SNMP از «مسیر شاد» فراتر رود.

> ✅ **تست بار ۲۰ سوییچ انجام شد** — دیگر تخمین نیست. ارقام اندازه‌گیری‌شده در بخش ۱۶ آمده است: ۱۲۲MB برای یک روز (نه ۳۰۰–۴۰۰MB)، p95 کوئری ۰.۰۲ms (نه «زیر ۵۰»).

**قید بازگشتی:** اگر در فاز ۰ معلوم شد سوییچ موجود `authPriv` را پشتیبانی نمی‌کند یا ساعتش drift شدید دارد، تصمیم **قبل از استقرار** گرفته شود — نه اینکه مدل داده در حین بهره‌برداری عوض شود.

## ۱۹. ریسک‌ها

| ریسک | اثر | کاهش |
|---|---|---|
| SNMP روی سوییچ خاموش یا ACL مسدود کرده | ماژول هیچ داده‌ای نمی‌گیرد | دکمهٔ «تست اتصال» با پیام دقیق؛ چک‌لیست نصب در مستندات |
| تفاوت OID بین firmwareها | بخشی از داده خالی | تفکیک `SNMP_NOT_SUPPORTED` از خطای واقعی؛ UI بخش غایب را «پشتیبانی نمی‌شود» نشان دهد |
| MAC table بزرگ و کند | Poll طولانی، timeout | walk فقط هر ۲ دقیقه، سقف ردیف، بودجهٔ زمانی |
| سرریز/ریست شمارنده | جهش‌های ۴۰۰۰ برابری در نمودار | الگوریتم بخش ۸ + تست واحد صریح |
| دسترسی به VLAN مدیریت | خواندن کل جدول MAC و توپولوژی توسط مهاجم | ACL محدود به IP سرور NetWatch + کاربر v3 فقط‌خواندنی + مستندسازی در `08-security.md` |
| تنظیم نادرست USM روی دستگاه | هر Poll با `SNMP_AUTH` شکست می‌خورد و عیب‌یابی سخت می‌شود | پیام خطای تفکیک‌شده (کلید/HMAC/ساعت) + دکمهٔ «تست اتصال» + چک‌لیست پیوست الف |
| اختلاف ساعت سرور و سوییچ | خطای احراز هویت بی‌دلیل | پنجرهٔ ±۱۵۰ ثانیه + پیام صریح «اختلاف ساعت؛ NTP را بررسی کنید» |
| حجم نوشتن SQLite | کندی موتور پینگ | درج دسته‌ای، فقط پورت‌های up، rollup، نگهداشت کوتاه خام |
| ۴۸ نمودار در یک صفحه | فریز مرورگر | lazy render + کش + `content-visibility` |
| Faceplate نادرست برای مدل ناشناخته | سردرگمی اپراتور | fallback عمومی + برچسب «مدل نامشخص» + دادهٔ SNMP به‌عنوان مرجع |

## ۲۰. تصمیم‌های گرفته‌شده و سؤالات باقی‌مانده

| # | پرسش | وضعیت |
|---|---|---|
| ۱ | نسخهٔ SNMP | ✅ **فقط v3** — v1 و v2c حذف شدند، نه فقط غیرپیش‌فرض |
| ۲ | تعداد سوییچ | ✅ حدود **۲۰ سوییچ** (~۱۰۰۰ پورت) |
| ۳ | دقت ترافیک per-port | ✅ **۱ دقیقه** کافی است |
| ۴ | عملیات نوشتنی | ✅ **فقط پایش**؛ هیچ SET، toggle یا PoE cycle |
| ۵ | زبان برچسب پورت | ✅ `Gi1/0/1` و `GigabitEthernet1/0/1` **لاتین و بدون ترجمه** بمانند |
| ۶ | مدل‌ها | ✅ **CBS350 و Catalyst 9200** |
| ۷ | VLAN مدیریت | ✅ **جداست** — پیش‌نیاز استقرار، نه گزینه |
| ۸ | نمایش در `/devices` | ✅ IP سوییچ باید در فهرست دستگاه‌ها باشد و پینگ شود (بخش ۵.۱) |
| ۹ | محل Faceplate | ✅ **بالای صفحه و همیشه دیده شود**، نه داخل تب |

### سؤالاتی که هنوز باید پیش از فاز ۲ پاسخ بگیرند

1. **مدل و firmware دقیق** هر سوییچ (مثلاً `C9200-48P` / IOS-XE 17.09.04a و `CBS350-24P-4G` / 3.5.0.20) — کدام زیردرخت‌ها واقعاً وجود دارند.
2. آیا **فایل MIB سیسکو** (CISCO-BUSINESS / CISCO-PROCESS / CISCO-ENTITY-SENSOR) در دسترس است تا نام‌ها و enumها تأیید شوند؟ (اجباری نیست؛ طراحی به رشتهٔ خام وابسته نیست، ولی پیام‌های خطا دقیق‌تر می‌شوند)
3. آیا **PoE per-port** (توان هر پورت) واقعاً استفاده می‌شود یا فقط بودجهٔ کل مهم است؟ (اثر روی یک گروه OID و یک ستون UI)
4. آیا **نگهداشت ۳۰ روز** رول‌آپ ساعتی کافی است یا الزام سازمانی ۹۰/۳۶۵ روز است؟
5. آیا سوییچ‌ها باید روی **نقشه** هم با LLDP دیده شوند یا صفحهٔ مستقل کافی است؟
6. کاربر SNMPv3 روی دستگاه با کدام سطح دسترسی ساخته می‌شود؟ (باید read-only باشد؛ `snmp-server view` محدود به SYSTEM/IF/BRIDGE/Q-BRIDGE/POWER-ETHERNET)

## ۲۱. پیوست الف — چک‌لیست تأیید روی دستگاه

پیش از نوشتن کد، این‌ها را روی **یک نمونه از هر خانواده** اجرا کنید. خروجی خالی یعنی آن زیردرخت پشتیبانی نمی‌شود و باید در `oids.js` اختیاری علامت بخورد.

```bash
# متغیرهای محیطی — هرگز گذرواژه را در تاریخچهٔ شل نگذارید
: "${SW:?}"; : "${V3USER:?}"
# خواندن passphrase از فایل امن:
read -rs AUTHPASS < ~/.netwatch-auth; read -rs PRIVPASS < ~/.netwatch-priv

SNMP="snmpwalk -v3 -l authPriv -u $V3USER -a SHA-256 -A $AUTHPASS -x AES -X $PRIVPASS $SW"

# ۱. هویت و مدل
$SNMP 1.3.6.1.2.1.1.1.0      # sysDescr  → مدل + نسخهٔ firmware
$SNMP 1.3.6.1.2.1.1.5.0      # sysName
$SNMP 1.3.6.1.2.1.1.3.0      # sysUpTime
$SNMP 1.3.6.1.4.1.9.2.1.3.0  # SNMPv2-MIB::snmpEngineID (برای تأیید discovery)

# ۲. نام پورت‌ها — تأیید الگوی Gi1/0/1 در برابر GigabitEthernet1/0/1
$SNMP 1.3.6.1.2.1.31.1.1.1.1    # ifName
$SNMP 1.3.6.1.2.1.2.2.1.2       # ifDescr (fallback)
$SNMP 1.3.6.1.2.1.2.2.1.3       # ifType  → باید 6 (ethernet) و گاهی 117 ببینید

# ۳. شمارنده‌های ۶۴ بیتی — اگر خالی بود، ifHC* پشتیبانی نمی‌شود
$SNMP 1.3.6.1.2.1.31.1.1.1.6    # ifHCInOctets
$SNMP 1.3.6.1.2.1.31.1.1.1.10   # ifHCOutOctets
$SNMP 1.3.6.1.2.1.31.1.1.1.15   # ifHighSpeed → Mbps، منبع اصلی سرعت

# ۴. وضعیت و خطا
$SNMP 1.3.6.1.2.1.2.2.1.7       # ifAdminStatus
$SNMP 1.3.6.1.2.1.2.2.1.8       # ifOperStatus
$SNMP 1.3.6.1.2.1.2.2.1.14      # ifInErrors
$SNMP 1.3.6.1.2.1.2.2.1.20      # ifOutErrors

# ۵. جدول MAC و VLAN
$SNMP 1.3.6.1.2.1.17.4.3.1.2 | wc -l   # تعداد MAC — اگر ۰ بود، bridge خاموش است
$SNMP 1.3.6.1.2.1.17.1.4.1.2          # نگاشت bridge port → ifIndex
$SNMP 1.3.6.1.2.1.17.7.1.4.2.1.2      # dot1qPvid

# ۶. PoE (فقط مدل‌های P)
$SNMP 1.3.6.1.2.1.105.1.1.1.6
$SNMP 1.3.6.1.2.1.105.1.3.1.1.4

# ۷. LLDP
$SNMP 1.0.8802.1.1.2.1.4.1.1.9 | head

# ۸. سخت‌افزار — فقط Catalyst 9200 (روی CBS350 معمولاً خالی است)
$SNMP 1.3.6.1.4.1.9.9.13.1.3.1.3   # دما
$SNMP 1.3.6.1.4.1.9.9.13.1.5.1.3   # PSU
$SNMP 1.3.6.1.4.1.9.9.109.1.1.1.1.3 # CPU ۵ ثانیه
```

روی خود سوییچ (CLI، فقط برای تأیید پیکربندی):

```
show snmp user                     # باید کاربر netwatch-ro با authPriv دیده شود
show snmp group                    # view باید read-only باشد
show interfaces status
show mac address-table count
show power inline                 # CBS350 و مدل‌های P
show env all                      # Catalyst 9200: دما/PSU/Fan
```

**معیار پذیرش پیوست:** اگر همهٔ گروه‌های ۱–۵ خروجی دارند، فاز ۲ می‌تواند شروع شود. اگر گروه ۲ نام پورت را به شکل غیرمنتظره می‌دهد، ابتدا `normalize.js` را با همان الگو بنویسید، نه اینکه نام را دستی map کنید.

## ۲۲. پیوست ب — کارهای مستندات (انجام‌شده)

| فایل | وضعیت |
|---|---|
| `docs/fa/README.md` | ✅ ردیف ۲۰ با عنوان دو خانواده؛ هدر به ۱.۵.۳ / `SCHEMA_VERSION = 27` اصلاح شد (از ۱.۴.۱ / ۲۵) |
| `docs/fa/06-api.md` | ✅ بخش ۷ «سوییچ‌ها»: جدول کامل اندپوینت‌ها، بدنهٔ ایجاد، نمونهٔ پاسخ، سه اندپوینت حذف‌شده با دلیل؛ شمارهٔ بخش‌های بعدی جابه‌جا شد |
| `docs/fa/05-database.md` | ✅ جدول Migration ۲۷ + هشت جدول `switch_*` + دو رابطهٔ ER؛ `SCHEMA_VERSION` و ردیف Migration ۲۶ هم اصلاح شد |
| `docs/fa/08-security.md` | ✅ زیربخش «پایش سوییچ و VLAN مدیریت»: ACL، view فقط‌خواندنی، AAD، و چرا v1/v2c وجود ندارد |
| `docs/fa/12-retention.md` | ✅ بخش ۹ تازه: چهار `NETWATCH_SWITCH_*`، تفاوت `envInt` با کف‌های `retention.js`، و قید «rollup قبل از حذف» |
| `docs/fa/17-changelog.md` | ✅ نسخهٔ ۱.۵.۳ با Schema 27، SNMPv3، هفت هشدار، و دو باگ رفع‌شده |
| `docs/fa/03-installation.md` | ✅ مرحلهٔ آماده‌سازی سوییچ: کاربر v3، ACL، `snmpget` آزمون، و اینکه رازها در `.env` نیستند |
| `.env.example` | ✅ شش متغیر و بازه‌ها؛ با یادداشت «هیچ passphrase از env خوانده نمی‌شود» |
| `server/audit.js` | ✅ `switches: 'switch'` در `TARGET_TYPES`؛ `authKey`/`privKey`/`auth_key`/`priv_key` در `SENSITIVE_KEY` |
| `docs/fa/switch-monitoring-plan.md` | 🗑 **حذف شد** — سند بازبینی کهنه بود و ادعا می‌کرد «هیچ جدول یا API وجود ندارد». محتوای یگانه‌اش (failover استک، تشخیص reboot) به بخش ۶ همین فایل منتقل شد |
| `docs/fa/assets/switch-*.png` | ✅ شش اسکرین‌شات واقعی (فهرست/جزئیات در دو تم، موبایل، استک) — در بخش ۱۳ همین فایل جاسازی شده‌اند |
| `server/routes/docs.js` + `web/src/lib/docs.ts` | ✅ مسیر `GET /api/docs/assets/:name` و بازنویسی آدرس تصویر؛ `express.static` فقط `dist` را می‌سرو کرد، پس تصاویر درون‌برنامه‌ای ۴۰۴ می‌شدند. ۶ تست یکپارچه در `docs-assets.test.mjs` |
| `docs/fa/06-api.md` | ✅ بخش ۱۳ تازه: «کتابخانهٔ مستندات» (دو اندپوینت، allow-list، رد traversal)؛ بخش‌های ۱۳–۱۵ به ۱۴–۱۶ جابه‌جا شدند |
| `docs/fa/01-introduction.md` | ✅ هدر از ۱.۴.۱ / ۲۵ به ۱.۵.۳ / ۲۷ اصلاح شد؛ ردیف ارتقا از ۱.۴.۱ افزوده شد |
| `docs/fa/15-upgrade-release.md` | ✅ `SCHEMA_VERSION = 25` → `27` و ردیف Migrationهای ۲۶ و ۲۷ به جدول اضافه شد |
| `docs/fa/14-testing.md` | ✅ نتیجهٔ اجرا با اعداد واقعی این نسخه به‌روز شد (۳۷۸ / ۸۴ / ۱۷۶) و `test:e2e`/`test:ui` صریحاً «این دور اجرا نشد» علامت خوردند |
| `web/src/features/switches/demo.ts` | 🗑 **حذف شد** — ۷۳۲ خط، صفر import‌کننده؛ مقدار `'demo'` از نوع `SwitchSummary.source` و برچسب «نمایشی» از هدر جزئیات هم برداشته شد |

**تنها کار باقی‌ماندهٔ مستندات:** ردیف `.env.example` هرگز به‌روز نشده بود، الان هست. هیچ فایل مستند دیگری باز نیست.

> **یادداشت برای نگه‌داری:** همهٔ اعداد این فایل از کد همان نسخه استخراج شده‌اند. اگر کد عوض شد، `RANGES` در `store.js`، `LIMITS` در `oids.js` و پیش‌فرض‌های `poller.js` را دوباره بخوانید؛ نه این جدول‌ها را.

ثبت این فایل در `docs/fa/` کافی است تا در کتابخانهٔ مستندات درون‌برنامه‌ای دیده شود؛ مسیر `server/routes/docs.js` پوشهٔ `fa` را خودکار فهرست می‌کند و فقط ردیف فهرست README دستی است.

---

### جمع‌بندی یک‌خطی

> سوییچ‌ها جدول و Poller مستقل خودشان را دارند، فقط با SNMPv3/authPriv (روی `net-snmp`، بدون بایناری بومی) خوانده می‌شوند، رابط کاربری و بک‌اند هر دو نوشته شده‌اند و Faceplate بالای صفحه ثابت است، شمارش‌های پورت تعریف صریح و قابل‌مشاهده دارند، و همان IP در `/devices` هم پینگ می‌شود. بزرگ‌ترین ریسک باقی‌مانده، تفاوت OID بین firmwareها و تأیید روی دستگاه واقعی است.
