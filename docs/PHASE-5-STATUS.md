# وضعیت اجرایی فاز ۵ — VPN سازمانی

آخرین بازبینی: 2026-12-26  
شاخه توسعه: `phase5/wireguard-site-to-site`  
PR: [#52](https://github.com/mrjeddi75/mikrotik-config/pull/52)  
آخرین commit بررسی‌شده: `6f2affd3c8789df069bea2289d3355ca953d092a`

## تکمیل‌شده

- [x] **5.1 — مدل داده و اعتبارسنجی اولیه VPN:** Site-to-Site و Road Warrior در مدل، تشخیص نسخه RouterOS، بررسی CIDR، Peer و سیاست دسترسی؛ ادغام‌شده در main.
- [x] **5.2.1 — هسته WireGuard Site-to-Site:** تولید Interface، Peer، Allowed Address، Route، قواعد Firewall و NAT bypass برای RouterOS v7.
- [x] **5.2.1 — جریان دو مرحله‌ای دو روتر:** Bootstrap برای ساخت Interface و تولید کلید در RouterOS؛ سپس تبادل Public Key و Finalize با Peer و Route متقابل.
- [x] **5.2.1 — رابط اولیه دو روتر:** ورودی مستقل Endpoint، WAN interface، LAN، Tunnel، Allowed Networks و Public Key؛ دانلود فایل‌های مجزای Bootstrap/Finalize برای هر روتر.
- [x] **5.2.1 — کنترل‌های fail-closed:** جلوگیری از Endpoint دستکاری‌شده، Public Key نامعتبر، هم‌پوشانی LAN/Tunnel، شبکه مجاز خارج از LAN، Multi-WAN و بازنویسی ناخواسته توپولوژی VLAN/Guest/Hotspot.
- [x] **5.2.1 — تست‌های آفلاین و CI:** آخرین CI سبز در commit `6f2affd3c8789df069bea2289d3355ca953d092a` با 217 تست موفق و 0 ناموفق.

## باقی‌مانده

### 5.2 — تکمیل WireGuard

- [x] Route/Firewall/NAT دوطرفه برای چند LAN/VLAN از قبل پیکربندی‌شده در Site-to-Site؛ VLAN جدید در این مسیر ساخته نمی‌شود و Guest/Cameras در مسیرهای مجاز VPN قرار نمی‌گیرند.
- [x] ورودی صریح برای NAT بالادست، الزام تأیید Port Forward و مسدودکردن CGNAT؛ راهنمای Port Forward در فایل Bootstrap اضافه شده است.
- [x] پیش‌نمایش خلاصه دو سمت، ترتیب اجرای Bootstrap/Finalize، توصیه Backup/Safe Mode و فایل Rollback مجزا برای هر روتر.
- [x] Road Warrior: مدل، اعتبارسنجی و تولید RouterOS برای هر دستگاه با Peer مستقل و آدرس /32.
- [x] قالب کلاینت WireGuard برای Windows، Android و iOS؛ Private Key فقط در برنامه WireGuard همان دستگاه تولید می‌شود و در ابزار وارد نمی‌شود.
- [x] تولید دستور لغو مستقل هر Peer با Public Key همان دستگاه.
- [x] Split Tunnel با شبکه‌های صریح مجاز؛ Full Tunnel و مسیرهای `0.0.0.0/0` و `::/0` در خروجی کلاینت تولید نمی‌شوند.

### 5.3 — IPsec/IKEv2

- [ ] Site-to-Site برای RouterOS v6 و v7 با پارامترهای هماهنگ هر دو سمت.
- [ ] مدل و اعتبارسنجی نسخه‌آگاه برای IKE profile، proposal، peer/identity، policy و NAT bypass.
- [ ] روش امن تکمیل PSK/secret خارج از ابزار؛ هیچ Secret واقعی در JSON، لاگ یا چت ذخیره نشود.
- [ ] Remote Access فقط پس از تکمیل و تست آفلاین Site-to-Site.
- [ ] خطای مسدودکننده برای ترکیب‌ها و تنظیمات ناسازگار.

### 5.4 — یکپارچگی رابط کاربری

- [ ] Wizard واحد و سؤال‌محور برای Site-to-Site و Road Warrior.
- [ ] مسیر پیشرفته برای کنترل جزئیات فنی.
- [ ] پیش‌نمایش هر دو سمت، محدوده دسترسی و قواعد Firewall/NAT.
- [ ] راهنمای فارسی نسخه RouterOS و دستگاه کلاینت.
- [ ] سازگاری ذخیره/بازیابی JSON و جلوگیری از از دست رفتن پروژه‌های قبلی.

### 5.5 — امنیت، رگرسیون و انتشار

- [ ] بازبینی یکپارچه ترتیب input/forward، WAN exposure، NAT bypass و جداسازی VLAN.
- [ ] تست‌های آفلاین IPv4/IPv6؛ IPv6 تا زمان پشتیبانی صریح باید fail-closed بماند.
- [ ] Multi-WAN + VPN تا پیاده‌سازی Policy Routing و مسیر برگشت Endpoint همچنان مسدود بماند.
- [ ] رگرسیون تمام سناریوهای قبلی، Port Forward، Guest، Cameras، Multi-WAN و فایل JSON قدیمی.
- [ ] تکمیل مستندات نصب، کلیدها، Backup/rollback، NAT و عیب‌یابی.
- [ ] ماتریس عملی RouterOS v6/v7 و CHR برای Site-to-Site، Road Warrior، IPsec، قطع/وصل تونل، Firewall، NAT و بازیابی دسترسی.
- [ ] انتشار پس از پذیرش نهایی و بررسی موفق GitHub Pages.

## محدودیت‌های نسخه فعلی PR #52

- رابط فعلی فقط توپولوژی تک-LAN را می‌پذیرد.
- Site-to-Site چند شبکه LAN/VLAN از قبل موجود را Route می‌کند، اما VLAN جدید نمی‌سازد؛ شبکه‌ها باید از قبل روی هر روتر پیکربندی شده باشند. نام Interface WireGuard نیز باید در هر روتر آزاد و یکتا باشد. Guest و Cameras از دسترسی VPN مستثنا هستند.
- Road Warrior اکنون در رابط مستقل و Generator تولید می‌شود؛ IPsec/IKEv2 هنوز تولید نمی‌شود.
- IPv6 VPN، Full Tunnel و Multi-WAN + VPN هنوز پشتیبانی نمی‌شوند.
- خروجی فعلی هنوز روی CHR/RouterOS واقعی آزمایش نشده و برای Production تأیید runtime ندارد.
- PR تا تکمیل زیرمرحله‌های بعدی و بازبینی نهایی Draft باقی می‌ماند.

## سیاست آزمون

تست‌های واحد، اعتبارسنجی، تولید متن و CI در هر مرحله اجرا می‌شوند. تمام تست‌های نیازمند روتر واقعی/CHR از فازهای قبلی و فاز ۵ در یک ماتریس نهایی نگه داشته می‌شوند. سبز بودن CI آفلاین به‌معنای تأیید runtime نیست.
