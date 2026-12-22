# Phase 1 — MikroTik CHR Lab & Acceptance Plan

این سند معیار پذیرش فاز اول است. تا وقتی سناریوهای حیاتی روی CHR اجرا و نتیجه ثبت نشده‌اند، فاز اول «آزمایش‌شده در محیط واقعی RouterOS» محسوب نمی‌شود.

## 1) هدف و محدوده

اعتبارسنجی خروجی RSC تولیدشده توسط ابزار روی RouterOS واقعی، بدون اتصال به شبکه عملیاتی.

موارد تحت آزمون:
- WAN: DHCP، PPPoE و Static؛ حالت مودم Router و Bridge
- LAN ساده و شبکه‌های Staff / Guest / Cameras
- اتصال مستقیم پورت‌ها و Trunk به سوییچ VLAN-aware
- آدرس‌دهی، DHCP، DNS، NAT و جلوگیری از subnet overlap
- Firewall، جداسازی بین VLANها و دسترسی محدود NVR
- import، اجرای دستورات، reboot و پایداری پیکربندی

موارد خارج از پذیرش این مرحله:
- عملکرد و پیکربندی خود سوییچ فیزیکی یا Access Point
- IPv6 policy کامل
- محدودسازی سرویس/پورت NVR (در این نسخه دسترسی بر اساس IP است)
- کارایی throughput؛ CHR رایگان برای benchmark سرعت مناسب نیست.

## 2) ایمنی و جداسازی

**هرگز CHR آزمایشگاهی را به Port Group یا شبکه عملیاتی سازمان Bridge نکنید.**

روی ESXi یک vSwitch آزمایشگاهی مستقل بسازید:
- بدون Uplink فیزیکی
- بدون اتصال به Management Network یا شبکه تولید
- فقط Port Groupهای آزمایشگاهی به آن متصل باشند
- دسترسی مدیریتی به CHR از یک ماشین آزمایشگاهی داخل همین vSwitch باشد

پیشنهاد Port Groupها برای آزمون پورت‌های مستقل:
- `LAB-WAN`: شبکه شبیه‌ساز مودم/ISP؛ DHCP یا PPPoE Server آزمایشی در این بخش قرار می‌گیرد.
- `LAB-STAFF`: کلاینت آزمایشی کارکنان
- `LAB-GUEST`: کلاینت آزمایشی مهمان
- `LAB-CAMERAS`: کلاینت/دوربین آزمایشی
- `LAB-MGMT`: مدیریت CHR و مشاهده وضعیت؛ فقط در صورت نیاز و با دسترسی محدود

برای آزمون Trunk:
- یک Port Group جدا با VLAN ID برابر `4095` روی vSwitch استاندارد ESXi برای VGT بسازید.
- فقط NIC مربوط به Trunk در CHR و VM سوییچ/کلاینت آزمایشی به آن وصل شود.
- روی vSwitch توزیع‌شده، روش معادل را مطابق تنظیمات و نسخه ESXi بررسی کنید؛ VLAN 4095 را بدون بررسی روی محیط تولید اعمال نکنید.

## 3) ماشین‌های مجازی پیشنهادی

1. **CHR تحت آزمون**: 1 vCPU، حدود 256–512 MB RAM، دیسک کوچک؛ حداقل 3 NIC برای WAN، LAN و مدیریت. برای تست Direct-Port ممکن است NICهای بیشتری لازم شود.
2. **Upstream simulator**: یک Linux VM یا CHR دوم برای شبیه‌سازی مودم/ISP و ارائه DHCP یا PPPoE. این VM باید فقط به LAB-WAN متصل باشد.
3. **Client-Staff**: یک VM سبک برای DHCP، gateway، DNS و تست دسترسی.
4. **Client-Guest**: یک VM سبک برای آزمون جداسازی مهمان.
5. **Client-Camera**: یک VM سبک یا دوربین آزمایشی؛ ترجیحاً بدون اتصال به شبکه واقعی.
6. **NVR simulator**: یک VM با IP ثابت در subnet کارکنان برای آزمون اجازه محدود NVR.

برای شروع می‌توان کلاینت‌ها را یکی‌یکی اجرا کرد؛ لازم نیست همه VMها هم‌زمان روشن باشند.

## 4) آماده‌سازی CHR

1. ایمیج نصب CHR را فقط از وب‌سایت رسمی MikroTik دریافت کنید و checksum منتشرشده را در صورت ارائه بررسی کنید.
2. CHR را در ESXi به‌صورت VM جدید نصب کنید؛ برای سازگاری NIC، از مدل پشتیبانی‌شده در مستندات جاری MikroTik/ESXi استفاده کنید.
3. NICها را به Port Groupهای آزمایشگاهی وصل کنید؛ ترتیب NICها را یادداشت کنید و در RouterOS با `/interface print` تطبیق دهید.
4. مجوز رایگان CHR برای تست عملکرد پایه کافی است؛ محدودیت سرعت آن را در نتایج throughput لحاظ کنید.
5. قبل از هر import، از CHR snapshot یا backup بگیرید. در زمان تغییرات حساس از Console خود ESXi استفاده کنید تا قطع دسترسی شبکه باعث قفل‌شدن آزمایش نشود.
6. نسخه دقیق RouterOS، نوع image، مدل NICها و mapping اینترفیس‌ها را ثبت کنید.

منابع رسمی:
- https://mikrotik.com/download
- https://help.mikrotik.com/docs/
- https://help.mikrotik.com/docs/spaces/ROS/pages/18350234/CHR

## 5) روش اجرای هر سناریو

برای هر سناریو:
1. CHR را به snapshot تمیز برگردانید یا تنظیمات قبلی را پاک‌سازی کنید.
2. پروژه را در سایت بسازید و خروجی RSC را دانلود کنید.
3. فایل را بازبینی کنید؛ نام Interfaceها و مقادیر IP/VLAN را با توپولوژی آزمایش تطبیق دهید.
4. ابتدا از Console و در صورت پشتیبانی، Safe Mode استفاده کنید. فایل ناشناخته را بدون بازبینی روی روتر اصلی اجرا نکنید.
5. RSC را import کنید و خطاهای ترمینال را ذخیره کنید.
6. دستورات بررسی بخش بعد را اجرا کنید.
7. تست‌های ارتباطی را از کلاینت‌ها انجام دهید.
8. نتیجه را با PASS / FAIL / BLOCKED ثبت و از خروجی‌ها/ترمینال شواهد نگه‌داری کنید.

نمونه بررسی‌های RouterOS (نام Interfaceها را با محیط واقعی تطبیق دهید):
```routeros
/system resource print
/system package print
/interface print detail
/ip address print detail
/ip route print detail
/ip dhcp-server print detail
/ip dhcp-server lease print detail
/ip firewall filter print detail
/ip firewall nat print detail
/interface vlan print detail
/interface list member print detail
/log print
```

## 6) ماتریس پذیرش

| ID | سناریو | معیار PASS |
|---|---|---|
| LAB-01 | Import پایه روی نسخه پشتیبانی‌شده RouterOS 7 | بدون خطای syntax یا دستور ناشناخته |
| LAB-02 | WAN DHCP از Upstream simulator | دریافت IP، gateway و route؛ دسترسی اینترنت آزمایشگاهی |
| LAB-03 | مودم در حالت Router | WAN از DHCP آدرس می‌گیرد؛ LAN جدا و بدون overlap است |
| LAB-04 | WAN Static | آدرس، prefix و gateway صحیح؛ route برقرار |
| LAB-05 | WAN PPPoE | اتصال برقرار، آدرس/route و NAT مطابق سناریو |
| LAB-06 | LAN ساده | کلاینت IP صحیح، gateway و DNS می‌گیرد و به WAN آزمایشگاهی دسترسی دارد |
| LAB-07 | Staff VLAN | VLAN ID، gateway و DHCP pool صحیح |
| LAB-08 | Guest VLAN | DHCP صحیح؛ اینترنت مجاز؛ دسترسی به Staff و خود روتر طبق policy مسدود |
| LAB-09 | Camera VLAN | DHCP صحیح؛ ارتباط به Staff/Guest مسدود |
| LAB-10 | NVR مجاز | فقط IP تعریف‌شده NVR می‌تواند ارتباط مورد انتظار با دوربین‌ها را آغاز کند؛ پاسخ همان connection برقرار است |
| LAB-11 | NVR نامجاز | یک کلاینت دیگر در Staff نتواند به Camera دسترسی آغاز کند |
| LAB-12 | Camera به شبکه داخلی | دوربین نتواند ارتباط جدید به Staff یا Guest آغاز کند |
| LAB-13 | Camera به روتر | با Base Security فعال، DHCP/DNS لازم طبق تنظیم DNS مجاز و سایر دسترسی‌های input مسدود |
| LAB-14 | Guest دوطرفه | نه Guest به LAN داخلی و نه LAN به Guest دسترسی مستقیم نداشته باشد |
| LAB-15 | Modem subnet overlap | در صورت اشغال رنج پیش‌فرض VLAN توسط مودم، subnet آزاد انتخاب شود |
| LAB-16 | Static WAN overlap | subnet انتخابی LAN با WAN ثابت تداخل نکند |
| LAB-17 | Direct ports | پورت WAN به اشتباه عضو LAN نباشد؛ هر LAN segment به پورت درست متصل شود |
| LAB-18 | Managed switch trunk | VLANها روی trunk tagged باشند؛ کلاینت‌های VLAN-aware در VLAN صحیح قرار بگیرند |
| LAB-19 | Reboot persistence | پس از reboot، تنظیمات و ارتباطات باقی بمانند |
| LAB-20 | RouterOS 6 compatibility | فقط اگر v6 رسماً در دامنه پشتیبانی محصول است؛ همه سناریوهای مربوط به v6 جداگانه PASS شوند |

**نکته:** موفقیت import به‌تنهایی PASS محسوب نمی‌شود. تست ارتباط واقعی و آزمون منفی فایروال نیز الزامی است.

## 7) تست‌های امنیتی منفی

این تست‌ها باید حتماً انجام شوند:
- از Guest به IP کلاینت Staff اتصال جدید برقرار نکنید.
- از Staff به IP کلاینت Guest اتصال جدید برقرار نکنید.
- از Camera به IP کلاینت Staff و Guest اتصال جدید برقرار نکنید.
- از یک کلاینت Staff غیر از NVR به Camera اتصال نزنید؛ باید مسدود شود.
- از NVR تعریف‌شده به Camera اتصال بزنید؛ باید مجاز باشد.
- از Camera به سرویس مدیریتی روتر اتصال نزنید؛ با Base Security فعال باید مسدود شود.
- اگر DNS روتر خاموش است، قانون اجازه DNS دوربین نباید ایجاد شود.
- تست‌های منفی را با connection tracking تمیز یا connection جدید انجام دهید تا نشست‌های قبلی نتیجه را مخدوش نکنند.

## 8) برگه ثبت نتیجه

برای هر ردیف ماتریس، این موارد ثبت شود:
- تاریخ و نام آزمایشگر
- commit ابزار و نسخه RouterOS
- سناریو و تنظیمات ورودی پروژه
- نام فایل RSC و نسخه آن
- نتیجه import و متن کامل خطاها
- نتیجه تست مثبت و منفی
- وضعیت PASS / FAIL / BLOCKED
- شواهد: خروجی ترمینال، screenshot و لاگ

الگوی ثبت:
```text
Test ID:
RouterOS version:
Project commit:
Scenario:
Import: PASS / FAIL
Connectivity: PASS / FAIL
Security negative tests: PASS / FAIL / N/A
Evidence:
Notes:
Final: PASS / FAIL / BLOCKED
```

## 9) معیار بستن فاز اول

فاز اول فقط وقتی بسته می‌شود که:
- همه سناریوهای حیاتی WAN، LAN، Guest، Camera، NVR، NAT و Firewall در RouterOS 7 PASS باشند.
- هیچ خطای syntax یا import حل‌نشده باقی نماند.
- تست‌های منفی جداسازی شبکه‌ها PASS باشند.
- سناریوهای overlap و انتخاب پورت/trunk PASS باشند.
- هر سناریوی خارج از دامنه یا مسدودشده مستند شود.
- در صورت اعلام پشتیبانی RouterOS 6، ماتریس v6 نیز جداگانه اجرا شود؛ در غیر این صورت نباید v6 را تأییدشده معرفی کرد.

تا آن زمان وضعیت محصول: **تست واحد و CI موفق؛ اعتبارسنجی عملی CHR در انتظار اجرا**.
