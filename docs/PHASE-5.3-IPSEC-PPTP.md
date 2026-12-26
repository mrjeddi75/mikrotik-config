# مرحله 5.3 — IPsec/IKEv2 و PPTP Legacy

## IPsec/IKEv2 — Site-to-Site (RouterOS 6 و 7)

- خروجی هماهنگ دو روتر با پروفایل IKEv2 و Proposal مستقل تولید می‌شود.
- الگوریتم پیش‌فرض: AES-256-CBC، SHA-256 و DH/PFS گروه MODP 2048؛ هر دو سمت باید دقیقاً پارامترهای هماهنگ داشته باشند.
- هر شبکه محلی به تمام شبکه‌های راه‌دور متناظر Policy می‌گیرد؛ Policy-based routing استفاده می‌شود و Route استاتیک جداگانه ساخته نمی‌شود.
- UDP/500، UDP/4500 و ESP فقط از IP عمومی Peer در زنجیره input پذیرفته می‌شوند.
- NAT bypass قبل از masquerade و قواعد IPsec قبل از FastTrack قرار می‌گیرند.
- در NAT بالادست، هدایت UDP/500 و UDP/4500 لازم است؛ در اتصال مستقیم ESP نیز باید عبور کند. CGNAT fail-closed است.
- Secret واقعی در ابزار، JSON یا چت گرفته نمی‌شود. رشته placeholder در دو فایل محلی با یک PSK طولانی و تصادفی جایگزین شود. PSK در برابر حمله آفلاین حساس است؛ برای امنیت بالاتر گواهی پیشنهاد می‌شود.
- ساعت/NTP هر دو روتر باید همگام باشد.

## IPsec/IKEv2 — Road Warrior با Certificate

- RouterOS v6 و v7؛ احراز هویت با گواهی X.509 به‌جای PSK.
- CA، گواهی سرور و گواهی مستقل هر دستگاه روی خود RouterOS ساخته می‌شوند.
- آدرس‌های کلاینت از Pool اختصاصی دریافت می‌شوند؛ Pool نباید با LAN یا VLANهای محلی هم‌پوشانی داشته باشد.
- Split Include فقط شبکه‌های انتخاب‌شده را به کلاینت اعلام می‌کند.
- فایروال علاوه بر Split Tunnel، دسترسی کلاینت‌ها را به همان شبکه‌های انتخابی محدود می‌کند؛ ترافیک خارج از فهرست مجاز Drop می‌شود.
- NAT bypass و قواعد عبور IPsec از FastTrack اضافه می‌شوند.
- فایل PKCS12 هر دستگاه شامل Private Key است و باید با passphrase قوی رمزگذاری و از مسیر امن منتقل شود. CA باید جداگانه روی دستگاه اعتماد شود.
- Windows از Machine Certificate، iOS از نصب و Trust کردن CA و Android از برنامه strongSwan استفاده می‌کند.
- محدودیت کلاینت‌ها: iOS/macOS ممکن است فقط اولین Split Include را اعمال کند؛ فایروال سرور همچنان محدودیت واقعی دسترسی را اعمال می‌کند.
- Rollback شامل لغو/حذف گواهی‌های ساخته‌شده، Policy، Pool، Identity و قواعد تگ‌دار است. پیش از اجرا، نشست‌های فعال و نام اشیای موجود را بررسی کنید.

## PPTP — Legacy compatibility only

- تولید Server و یک حساب PPP با IP مشخص و دسترسی Forward محدود به شبکه‌های انتخاب‌شده.
- احراز هویت MS-CHAPv2 و الزام MPPE از طریق PPP profile.
- Firewall شامل TCP/1723 و GRE (IP protocol 47) است؛ هر دو باید از NAT/Firewall بالادست عبور کنند.
- رمز عبور در فایل فقط placeholder است و باید پیش از Import به‌صورت محلی جایگزین شود.
- برای تولید، کاربر باید هشدار ناامن بودن PPTP را صریحاً تأیید کند.
- PPTP رمزنگاری قدیمی و ضعف‌های امنیتی شناخته‌شده دارد؛ برای داده حساس، مدیریت روتر یا استفاده دائمی مجاز/توصیه نمی‌شود. پس از مهاجرت به IKEv2 یا WireGuard، حساب و سرویس را غیرفعال کنید.
- Rollback حساب و قواعد فایروال تولیدشده را حذف می‌کند. خاموش کردن PPTP Server به‌صورت خودکار انجام نمی‌شود، چون ممکن است کاربران Legacy دیگری از همان سرویس استفاده کنند.

## مرز آزمون

تست‌های فعلی ساختار خروجی، اعتبارسنجی، ترتیب قواعد و عدم ذخیره Secret را بررسی می‌کنند. این تست‌ها جایگزین Import و آزمایش واقعی روی RouterOS 6/7 یا CHR نیستند. پیش از Production باید ماتریس runtime نهایی پروژه اجرا شود.

## منابع رسمی
- IPsec overview: https://manual.mikrotik.com/docs/virtual-private-networks/ipsec/
- Site-to-site: https://manual.mikrotik.com/docs/virtual-private-networks/ipsec/site-to-site/
- IKEv2 Road Warrior certificates: https://manual.mikrotik.com/docs/virtual-private-networks/ipsec/road-warrior-ikev2-certificates/
- PPTP warning: https://manual.mikrotik.com/docs/virtual-private-networks/pptp/
