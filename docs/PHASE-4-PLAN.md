# فاز چهارم — Multi-WAN و Failover

## هدف
افزودن چند اتصال اینترنت با اولویت‌بندی و انتقال خودکار ترافیک به WAN سالم، بدون تغییر رفتار سناریوهای تک-WAN.

## محدوده
- ۲ تا ۴ اتصال WAN از نوع DHCP، Static یا PPPoE.
- Failover مبتنی بر بررسی دسترسی اینترنت؛ WAN با اولویت کمتر فقط هنگام ناموفق‌شدن مسیر بالاتر استفاده شود.
- بازگشت خودکار به WAN با اولویت بالاتر پس از بازیابی.
- پشتیبانی هدفمند از RouterOS v6 و v7.
- عدم دریافت رمز PPPoE؛ کاربر رمز را بعداً در WinBox وارد می‌کند.
- بدون Load Balancing و VPN در این فاز.
- بدون اتصال به روتر یا اجرای دستور.

## مراحل
1. **مدل داده و اعتبارسنجی** — تعریف ۲ تا ۴ WAN، نوع اتصال، اینترفیس، اولویت، مقصد بررسی سلامت و کنترل تداخل پورت/زیرشبکه. (تکمیل)
2. **تولید دستور** — مسیرهای Recursive برای Static، DHCP lease-script و PPPoE interface؛ کنترل Default Routeهای خودکار، فاصله مسیرها و بازگشت خودکار. (تکمیل)
3. **رابط کاربری** — فعال/غیرفعال‌کردن Failover، افزودن/حذف WAN، نوع اتصال، اولویت، Probe و تنظیمات بررسی سلامت. (تکمیل)
4. **یکپارچه‌سازی** — اتصال به اعتبارسنجی و Generator فعلی، NAT، WAN interface-list، Guest و Port Forward؛ حفظ رفتار تک-WAN و ذخیره/بازیابی JSON. (تکمیل)
5. **تست و مستندات** — تست‌های خودکار مدل، اعتبارسنجی و متن تولیدی برای RouterOS v6/v7. (تکمیل؛ ۱۸۸ تست موفق در CI شماره ۱۸۵). تست عملی CHR و بررسی واقعی قطع/بازیابی لینک همچنان در فاز نهایی الزامی است.

## تصمیم‌های ایمنی فنی
- DHCP Client نباید چند Default Route ناخواسته بسازد؛ Generator باید کنترل مسیرهای پیش‌فرض را صریحاً در دست بگیرد.
- مقصد بررسی سلامت برای هر WAN یکتا باشد تا مسیرهای Recursive با یکدیگر اشتباه نشوند.
- صرفاً خاموش‌شدن لینک یا فعال‌بودن Interface معیار سلامت اینترنت نیست.
- برای WANهای DHCP و PPPoE، تغییر Gateway پویا باید بدون وابستگی به حدس آدرس Gateway مدیریت شود.
- در حالت DHCP، Default Route پویا خاموش می‌شود و Lease Script مسیر Probe را با Gateway دریافت‌شده ایجاد/به‌روزرسانی/حذف می‌کند.
- در PPPoE، Default Route خودکار خاموش است و Probe از طریق اینترفیس PPPoE همان WAN مسیریابی می‌شود.
- تنظیم زمان Ping در RouterOS v7 سراسری است؛ در RouterOS v6 از زمان‌بندی داخلی RouterOS استفاده می‌شود.
- تا پایان CI و بازبینی نهایی، خروجی Multi-WAN نباید روی روتر واقعی اعمال شود؛ تست عملی CHR در فاز نهایی الزامی است.


## منابع رسمی MikroTik
- [Failover با مسیرهای Recursive و Check Gateway](https://manual.mikrotik.com/docs/high-availability-solutions/load-balancing/failover-wan-backup/)
- [DHCP Client و Lease Script برای مدیریت Gateway پویا](https://manual.mikrotik.com/docs/network-management/dhcp/client/)
- [تنظیمات Routing و زمان‌بندی Check Gateway در RouterOS v7](https://help.mikrotik.com/docs/spaces/ROS/pages/331612248/routing%2Bsettings)
