# وضعیت اجرایی فاز ۵ — VPN سازمانی

آخرین بازبینی: 2026-12-26  
شاخه توسعه: `main` (PR #52 ادغام شده است)  
PR: [#52](https://github.com/mrjeddi75/mikrotik-config/pull/52)  
آخرین commit بررسی‌شده: `ca1d5376b481e922cbaeaba4e35a9f84e0040831` (آخرین به‌روزرسانی وضعیت؛ Merge Commit کد: `b078f1e971019811080677638960e87e5106c8d4`)

## تکمیل‌شده

- [x] **5.1 — مدل داده و اعتبارسنجی اولیه VPN:** Site-to-Site و Road Warrior در مدل، تشخیص نسخه RouterOS، بررسی CIDR، Peer و سیاست دسترسی؛ ادغام‌شده در main.
- [x] **5.2.1 — هسته WireGuard Site-to-Site:** تولید Interface، Peer، Allowed Address، Route، قواعد Firewall و NAT bypass برای RouterOS v7.
- [x] **5.2.1 — جریان دو مرحله‌ای دو روتر:** Bootstrap برای ساخت Interface و تولید کلید در RouterOS؛ سپس تبادل Public Key و Finalize با Peer و Route متقابل.
- [x] **5.2.1 — رابط اولیه دو روتر:** ورودی مستقل Endpoint، WAN interface، LAN، Tunnel، Allowed Networks و Public Key؛ دانلود فایل‌های مجزای Bootstrap/Finalize برای هر روتر.
- [x] **5.2.1 — کنترل‌های fail-closed:** جلوگیری از Endpoint دستکاری‌شده، Public Key نامعتبر، هم‌پوشانی LAN/Tunnel، شبکه مجاز خارج از LAN، Multi-WAN و بازنویسی ناخواسته توپولوژی VLAN/Guest/Hotspot.
- [x] **5.2.1 — تست‌های آفلاین و CI:** CI روی آخرین main: **226 تست موفق، 0 ناموفق**. [گزارش CI](https://github.com/mrjeddi75/mikrotik-config/actions/runs/51951845555)

## باقی‌مانده

### 5.2 — تکمیل WireGuard

- [x] Route/Firewall/NAT دوطرفه برای چند LAN/VLAN از قبل پیکربندی‌شده در Site-to-Site؛ VLAN جدید در این مسیر ساخته نمی‌شود و Guest/Cameras در مسیرهای مجاز VPN قرار نمی‌گیرند.
- [x] ورودی صریح NAT برای Site-to-Site و Road Warrior، الزام تأیید Port Forward، مسدودکردن CGNAT و راهنمای UDP Port Forward در Bootstrap.
- [x] پیش‌نمایش خلاصه دو سمت، ترتیب اجرای Bootstrap/Finalize، توصیه Backup/Safe Mode و فایل Rollback مجزا برای هر روتر.
- [x] Road Warrior: مدل، اعتبارسنجی، Bootstrap و Finalize فقط-VPN برای هر دستگاه با Peer مستقل و آدرس /32.
- [x] قالب کلاینت WireGuard برای Windows، Android و iOS؛ Private Key فقط در برنامه WireGuard همان دستگاه تولید می‌شود و در ابزار وارد نمی‌شود.
- [x] تولید دستور لغو مستقل هر Peer و فایل Rollback کامل Road Warrior.
- [x] Split Tunnel با شبکه‌های صریح مجاز؛ Full Tunnel و مسیرهای `0.0.0.0/0` و `::/0` در خروجی کلاینت تولید نمی‌شوند.

### 5.3 — IPsec/IKEv2

- [x] Site-to-Site دوطرفه برای RouterOS v6 و v7 با IKEv2، Profile، Proposal، Peer، Identity و Policy هماهنگ.
- [x] Firewall ورودی محدود به IP عمومی Peer برای UDP/500، UDP/4500 و ESP؛ NAT bypass و استثنای FastTrack.
- [x] PSK فقط به‌صورت placeholder در فایل خروجی؛ Secret واقعی خارج از ابزار جایگزین می‌شود.
- [x] Road Warrior مبتنی بر Certificate برای RouterOS v6/v7؛ CA، گواهی سرور و گواهی مستقل کلاینت‌ها در خود RouterOS ساخته می‌شوند.
- [x] Pool اختصاصی، Split Include، Firewall محدودکننده شبکه‌های مجاز، NAT bypass و FastTrack bypass.
- [x] دستورات Export PKCS12 با placeholder passphrase و Rollback/revoke مستقل.
- [ ] تست runtime روی RouterOS v6/v7 و کلاینت‌های Windows/iOS/Android در ماتریس نهایی.
- [ ] بازبینی عملی نسخه‌به‌نسخه CLI، مخصوصاً Certificate، Mode Config و Policy generation.

### 5.3-L — PPTP Legacy

- [x] تولید سرور PPTP و حساب PPP با MS-CHAPv2 و MPPE اجباری.
- [x] ورودی TCP/1723 و GRE، Forward محدود به شبکه‌های مجاز و Rollback حساب/قواعد.
- [x] تولید فقط با تأیید صریح هشدار ناامن بودن؛ رمز صرفاً placeholder محلی.
- [ ] تست runtime روی RouterOS v6/v7 و کلاینت قدیمی؛ پس از مهاجرت باید سرویس خاموش شود.

### 5.4 — یکپارچگی رابط کاربری

- [x] انتخاب هدف اتصال در یک ورودی واحد: Site-to-Site، Remote Access و Legacy.
- [x] هدایت خودکار به فرم درست برای WireGuard، IPsec/IKEv2 و PPTP؛ فرم‌های نامرتبط پنهان می‌مانند.
- [x] کنترل سازگاری WireGuard با RouterOS v7 و هدایت کاربر v6 به IPsec/IKEv2.
- [x] دو سطح راهنمای مبتدی و کنترل پیشرفته؛ پارامترهای فنی اختیاری در حالت ساده با مقادیر پیشنهادی پنهان می‌شوند.
- [x] توضیح فارسی هدف هر اتصال، تفاوت پروتکل‌ها و هشدار روشن برای PPTP.
- [x] چیدمان واکنش‌گرا برای انتخاب‌گر یکپارچه VPN.
- [x] راهنمای آماده‌سازی قبل از هر سناریو، سه گام کار، واژه‌نامه ساده Endpoint/Peer/Split Tunnel/کلید/NAT/CGNAT و هشدارهای پروتکل‌ها.
- [x] پیش‌نمایش زنده ورودی‌ها و شبکه‌های مجاز برای هر پنج سناریو، همراه با هشدارهای CGNAT و PPTP.
- [x] راهنمای گام‌به‌گام پس از تولید برای Bootstrap/Finalize، نصب کلاینت‌ها، گواهی‌ها و لغو دسترسی.
- [ ] آزمون دستی تعاملات و چیدمان در مرورگرهای دسکتاپ و موبایل؛ CI آفلاین جایگزین این پذیرش دستی نیست.
- [x] ذخیره و بازیابی ورودی‌های هر پنج فرم VPN، انتخاب هدف/پروتکل/نسخه و سطح راهنمایی در پروژه JSON؛ فایل‌های قدیمی فاقد این داده‌ها با پیش‌فرض امن باز می‌شوند.
- [ ] آزمون دستی Export/Import و بازیابی پروژه در مرورگرهای دسکتاپ و موبایل.

### 5.5 — امنیت، رگرسیون و انتشار

- [x] بازبینی ایستا و اصلاح ترتیب مؤثر Ruleهای VPN: Allow قبل از Return و Isolation؛ جلوگیری از دورزدن محدودیت Road Warrior؛ مسدودکردن دسترسی مدیریتی از تونل به خود روتر؛ استثنای DNS فقط برای DNS انتخاب‌شده.
- [x] افزودن Anchor موقت برای زنجیره‌های خالی Firewall و NAT؛ حذف فرض `place-before=0` و پاک‌سازی Anchor در Rollback.
- [ ] تأیید همین ترتیب و Syntax روی RouterOS v6/v7 واقعی و بررسی تعامل با Firewallهای سفارشی موجود.
- [ ] تست‌های آفلاین IPv4/IPv6؛ IPv6 تا زمان پشتیبانی صریح باید fail-closed بماند.
- [ ] Multi-WAN + VPN تا پیاده‌سازی Policy Routing و مسیر برگشت Endpoint همچنان مسدود بماند.
- [ ] رگرسیون تمام سناریوهای قبلی، Port Forward، Guest، Cameras، Multi-WAN و فایل JSON قدیمی.
- [ ] تکمیل مستندات نصب، کلیدها، Backup/rollback، NAT و عیب‌یابی.
- [ ] ماتریس عملی RouterOS v6/v7 و CHR برای Site-to-Site، Road Warrior، IPsec، قطع/وصل تونل، Firewall، NAT و بازیابی دسترسی.
- [x] ادغام PR #52 در `main` با Merge Commit `b078f1e971019811080677638960e87e5106c8d4`.
- [ ] تأیید مستقل بارگذاری نسخه جدید در GitHub Pages؛ فایل‌های جدید در `main` هستند و Pages برای مخزن فعال است، اما وضعیت زنده deployment هنوز مستقلاً تأیید نشده است.
- [ ] پذیرش نهایی پس از تست‌های واقعی RouterOS/CHR.

## بهبود جریان Wizard پس از بازبینی تکمیلی

در PR #53:
- فرم سناریوی انتخاب‌شده به داخل Wizard منتقل شده و Wizard بلافاصله بعد از عنوان شروع نمایش داده می‌شود؛ دیگر فرم VPN در انتهای بخش شروع و پس از چند پنل عمومی پنهان نیست.
- اگر کاربر پس از تولید، هر ورودی همان سناریو را تغییر دهد، خروجی قبلی فوراً باطل و پنهان می‌شود و دانلود خروجی قدیمی ممکن نیست؛ پیام تولید مجدد نمایش داده می‌شود.
- نسخه انتخابی RouterOS برای IPsec و PPTP در نتیجه مسیر Wizard حفظ می‌شود.
- CI نهایی این اصلاحات: 227 تست موفق، 0 ناموفق؛ [Run 51952412248](https://github.com/mrjeddi75/mikrotik-config/actions/runs/51952412248).
- آزمون دستی UI در مرورگرهای دسکتاپ/موبایل و تست واقعی RouterOS/CHR همچنان جداگانه باقی است.

## تغییرات رابط یکپارچه VPN — ادغام‌شده در `main` با commit `b078f1e971019811080677638960e87e5106c8d4`

- انتخاب‌گر واحد هدف/پروتکل/نسخه در ابتدای مسیر VPN اضافه شده است.
- در هر بار فقط فرم سناریوی انتخاب‌شده نمایش داده می‌شود.
- حالت مبتدی، گزینه‌های فنی اختیاری را با پیش‌فرض‌ها پنهان می‌کند؛ حالت پیشرفته همه آن‌ها را در دسترس می‌گذارد.
- ذخیره/بازیابی تمام ورودی‌های فرم‌های VPN در JSON به `ui.js` اضافه شده و با پروژه‌های قدیمی نیز سازگار است.
- راهنمای پیش‌نیازها، واژه‌نامه آموزشی، پیش‌نمایش زنده طرح و چک‌لیست پس از تولید اضافه شده‌اند.
- `main.js` اکنون Wizard را پس از بازیابی وضعیت UI راه‌اندازی می‌کند؛ پیش از این فقط فایل Wizard بارگذاری می‌شد و `init()` آن فراخوانی نمی‌شد.
- 226 تست آفلاین روی Merge Commit در CI سبز هستند؛ گزارش: [Run 51951359283](https://github.com/mrjeddi75/mikrotik-config/actions/runs/51951359283).
- وضعیت آزمایشی و عدم تأیید Runtime روی RouterOS/CHR به‌صورت هشدار دائمی در ابتدای Wizard نمایش داده می‌شود.
- بازبینی دستی مرورگر و تست عملی RouterOS هنوز انجام نشده‌اند.

## محدودیت‌های نسخه فعلی در main

- Site-to-Site چند شبکه LAN/VLAN از قبل موجود را Route می‌کند، اما VLAN جدید نمی‌سازد؛ شبکه‌ها باید از قبل روی هر روتر پیکربندی شده باشند. نام Interface WireGuard نیز باید در هر روتر آزاد و یکتا باشد. Guest و Cameras از دسترسی VPN مستثنا هستند.
- WireGuard و IPsec/IKEv2 هر دو رابط مستقل دارند؛ PPTP نیز فقط به‌عنوان Legacy و با تأیید هشدار تولید می‌شود.
- IPv6 VPN، Full Tunnel و Multi-WAN + VPN هنوز پشتیبانی نمی‌شوند.
- خروجی فعلی هنوز روی CHR/RouterOS واقعی آزمایش نشده و برای Production تأیید runtime ندارد.
- PR #52 ادغام شده است؛ با این حال خروجی VPN تا انجام ماتریس تست RouterOS/CHR برای Production تأیید runtime ندارد.

## سیاست آزمون

تست‌های واحد، اعتبارسنجی، تولید متن و CI در هر مرحله اجرا می‌شوند. تمام تست‌های نیازمند روتر واقعی/CHR از فازهای قبلی و فاز ۵ در یک ماتریس نهایی نگه داشته می‌شوند. سبز بودن CI آفلاین به‌معنای تأیید runtime نیست.
