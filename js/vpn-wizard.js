/* vpn-wizard.js — unified, goal-first VPN onboarding */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.MikroTikVpnWizard = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var ROUTES = {
    branch: {
      wireguard: { panel: 'wireguard-pair-tool', version: '7', title: 'WireGuard · اتصال دو شعبه' },
      ipsec: { panel: 'ipsec-ikev2-tool', version: '7', title: 'IPsec / IKEv2 · اتصال دو شعبه' }
    },
    remote: {
      wireguard: { panel: 'wireguard-roadwarrior-tool', version: '7', title: 'WireGuard · دسترسی کاربران' },
      ipsec: { panel: 'ipsec-roadwarrior-tool', version: '7', title: 'IKEv2 · دسترسی کاربران' }
    },
    legacy: {
      pptp: { panel: 'pptp-legacy-tool', version: '7', title: 'PPTP · سازگاری قدیمی' }
    }
  };

  function resolve(goal, protocol, version) {
    var route = ROUTES[goal] && ROUTES[goal][protocol];
    if (!route) return { ok: false, reason: 'این ترکیب از نوع اتصال و پروتکل پشتیبانی نمی‌شود.' };
    if (protocol === 'wireguard' && String(version) !== '7') {
      return { ok: false, reason: 'WireGuard به RouterOS نسخه ۷ نیاز دارد. برای RouterOS نسخه ۶، IPsec/IKEv2 را انتخاب کنید.' };
    }
    return { ok: true, panel: route.panel, version: route.version, title: route.title };
  }

  function init() {
    var start = document.getElementById('step-start');
    var firstPanel = document.getElementById('wireguard-pair-tool');
    if (!start || !firstPanel || document.getElementById('vpn-unified-wizard')) return;

    var shell = document.createElement('section');
    shell.id = 'vpn-unified-wizard';
    shell.className = 'vpn-unified-wizard';
    shell.setAttribute('aria-labelledby', 'vpn-wizard-title');
    shell.innerHTML =
      '<div class="vpn-wizard-header">' +
        '<span class="wizard-kicker">دستیار یکپارچه VPN</span>' +
        '<h2 id="vpn-wizard-title">برای چه کاری VPN می‌خواهید؟</h2>' +
        '<p>ابتدا هدف را انتخاب کنید؛ سپس پروتکل مناسب را بر اساس نسخه روتر انتخاب می‌کنیم. فقط فرم مربوط به همان سناریو نمایش داده می‌شود.</p>' +
        '<ol class="vpn-wizard-steps"><li><b>۱</b> انتخاب هدف و پروتکل</li><li><b>۲</b> تکمیل اطلاعات اتصال</li><li><b>۳</b> بازبینی، دریافت فایل و اجرا</li></ol>' +
      '</div>' +
      '<div class="vpn-wizard-grid">' +
        '<div class="vpn-wizard-field"><label for="vpn-goal">۱. هدف اتصال</label>' +
          '<select id="vpn-goal">' +
            '<option value="branch">اتصال دو شعبه یا دو شبکه به یکدیگر (Site-to-Site)</option>' +
            '<option value="remote">اتصال کاربر، لپ‌تاپ یا موبایل به شبکه (Remote Access)</option>' +
            '<option value="legacy">اتصال دستگاه قدیمی که فقط PPTP دارد (Legacy)</option>' +
          '</select>' +
          '<small>Site-to-Site برای ارتباط دائمی شبکه‌هاست؛ Remote Access برای هر دستگاه یا کاربر جداگانه است.</small>' +
        '</div>' +
        '<div class="vpn-wizard-field"><label for="vpn-protocol">۲. پروتکل</label>' +
          '<select id="vpn-protocol">' +
            '<option value="wireguard">WireGuard — پیشنهاد برای RouterOS 7</option>' +
            '<option value="ipsec">IPsec / IKEv2 — مناسب RouterOS 6 و 7</option>' +
            '<option value="pptp">PPTP — فقط سازگاری موقت و ناامن</option>' +
          '</select>' +
          '<small id="vpn-protocol-help">WireGuard سریع و ساده است؛ کلید خصوصی روی خود روتر/دستگاه تولید می‌شود.</small>' +
        '</div>' +
        '<div class="vpn-wizard-field"><label for="vpn-version">۳. نسخه RouterOS</label>' +
          '<select id="vpn-version"><option value="7">RouterOS 7</option><option value="6">RouterOS 6</option></select>' +
          '<small>نسخه را از System → Resources یا پنجره WinBox بررسی کنید.</small>' +
        '</div>' +
      '</div>' +
      '<div class="vpn-wizard-mode" role="group" aria-label="سطح راهنمایی">' +
        '<span>نحوه راهنمایی:</span>' +
        '<button type="button" class="vpn-mode-choice selected" data-vpn-level="simple">راهنمای مبتدی</button>' +
        '<button type="button" class="vpn-mode-choice" data-vpn-level="advanced">کنترل پیشرفته</button>' +
        '<small class="vpn-mode-note">در حالت مبتدی، گزینه‌های فنی اختیاری با مقادیر پیشنهادی پنهان می‌شوند؛ در حالت پیشرفته همه قابل ویرایش‌اند.</small>' +
      '</div>' +
      '<div id="vpn-wizard-explanation" class="vpn-wizard-explanation" aria-live="polite"></div>' +
      '<div id="vpn-wizard-preparation" class="vpn-wizard-preparation" aria-live="polite"></div>' +
      '<details class="vpn-wizard-glossary"><summary>واژه‌نامه ساده شبکه و VPN</summary><dl><dt>Endpoint</dt><dd>آدرس عمومی یا نام دامنه‌ای که دستگاه مقابل برای پیدا کردن روتر استفاده می‌کند.</dd><dt>Peer</dt><dd>هر روتر یا دستگاهی که یک هویت مستقل در تونل VPN دارد.</dd><dt>Split Tunnel</dt><dd>فقط شبکه‌های انتخاب‌شده از VPN عبور می‌کنند؛ اینترنت عادی دستگاه از مسیر خودش می‌رود.</dd><dt>Public Key / Private Key</dt><dd>کلید عمومی برای شناسایی طرف مقابل به اشتراک گذاشته می‌شود؛ کلید خصوصی باید فقط روی همان روتر یا دستگاه باقی بماند.</dd><dt>NAT</dt><dd>ترجمه آدرس شبکه؛ برای عبور درست ترافیک VPN باید ترافیک تونل قبل از قانون Masquerade مستثنا شود.</dd><dt>CGNAT</dt><dd>اشتراک IP عمومی بین چند مشترک؛ معمولاً اتصال ورودی مستقیم به روتر را ممکن نمی‌کند.</dd></dl></details>' +
      '<div id="vpn-wizard-error" class="vpn-wizard-error hidden" role="alert"></div>' +
      '<div class="vpn-wizard-selected" id="vpn-wizard-selected" aria-live="polite"></div>';

    firstPanel.parentNode.insertBefore(shell, firstPanel);

    var panels = [
      'wireguard-pair-tool', 'wireguard-roadwarrior-tool',
      'ipsec-ikev2-tool', 'ipsec-roadwarrior-tool', 'pptp-legacy-tool'
    ].map(function (id) { return document.getElementById(id); }).filter(Boolean);

    panels.forEach(function (panel) {
      panel.classList.add('vpn-wizard-panel', 'hidden');
      panel.setAttribute('aria-hidden', 'true');
    });

    var goal = document.getElementById('vpn-goal');
    var protocol = document.getElementById('vpn-protocol');
    var version = document.getElementById('vpn-version');
    var explanation = document.getElementById('vpn-wizard-explanation');
    var error = document.getElementById('vpn-wizard-error');
    var selected = document.getElementById('vpn-wizard-selected');
    var protocolHelp = document.getElementById('vpn-protocol-help');
    var preparation = document.getElementById('vpn-wizard-preparation');
    var activePanel = null;
    var expertFieldIds = [
      'wg-a-interface','wg-a-port','wg-a-extra','wg-a-tunnel',
      'wg-b-interface','wg-b-port','wg-b-extra','wg-b-tunnel',
      'wg-rw-port','wg-rw-interface','wg-rw-tunnel','wg-rw-dns',
      'ipsec-name','ipsec-rw-name','ipsec-rw-pool','ipsec-rw-start','ipsec-rw-end','ipsec-rw-dns'
    ];

    function applyExpertVisibility(level) {
      var advanced = level === 'advanced';
      shell.setAttribute('data-level', advanced ? 'advanced' : 'simple');
      expertFieldIds.forEach(function (id) {
        var field = document.getElementById(id);
        if (!field) return;
        field.classList.add('vpn-expert-only');
        var label = document.querySelector('label[for="' + id + '"]');
        if (label) label.classList.add('vpn-expert-only');
        field.hidden = !advanced;
        if (label) label.hidden = !advanced;
      });
      var note = shell.querySelector('.vpn-mode-note');
      if (note) note.textContent = advanced
        ? 'همه پارامترهای فنی قابل ویرایش هستند؛ مقادیر را فقط با اطلاع از توپولوژی واقعی تغییر دهید.'
        : 'گزینه‌های فنی اختیاری پنهان‌اند و مقدار پیشنهادی آن‌ها استفاده می‌شود؛ برای تغییرشان «کنترل پیشرفته» را بزنید.';
    }

    function optionsForGoal() {
      var allowed = goal.value === 'legacy' ? ['pptp'] : ['wireguard', 'ipsec'];
      Array.prototype.forEach.call(protocol.options, function (option) {
        option.hidden = allowed.indexOf(option.value) === -1;
        option.disabled = option.hidden;
      });
      if (allowed.indexOf(protocol.value) === -1) protocol.value = allowed[0];
      protocolHelp.textContent = goal.value === 'legacy'
        ? 'PPTP فقط برای دستگاه‌های قدیمی است؛ رمزنگاری آن ضعیف است و برای استفاده جدید یا اطلاعات حساس مناسب نیست.'
        : protocol.value === 'wireguard'
          ? 'WireGuard سریع و ساده است؛ RouterOS کلید خصوصی روتر را خودش می‌سازد و ابزار آن را دریافت نمی‌کند.'
          : 'IKEv2 از گواهی یا PSK استفاده می‌کند. در دسترسی کاربران، گواهی مستقل برای هر دستگاه ساخته می‌شود.';
    }

    function syncVersion() {
      var route = resolve(goal.value, protocol.value, version.value);
      error.classList.add('hidden');
      panels.forEach(function (panel) {
        panel.classList.add('hidden');
        panel.setAttribute('aria-hidden', 'true');
      });
      activePanel = null;
      if (!route.ok) {
        error.textContent = route.reason;
        error.classList.remove('hidden');
        selected.textContent = 'پروتکل انتخاب‌شده با نسخه روتر سازگار نیست.';
        explanation.textContent = 'برای ادامه، نسخه یا پروتکل را تغییر دهید. هیچ خروجی ناسازگاری تولید نخواهد شد.';
        return;
      }

      activePanel = document.getElementById(route.panel);
      if (activePanel) {
        activePanel.classList.remove('hidden');
        activePanel.setAttribute('aria-hidden', 'false');
      }
      selected.textContent = 'سناریوی انتخاب‌شده: ' + route.title;
      if (goal.value === 'branch' && protocol.value === 'wireguard') {
        preparation.innerHTML = '<strong>قبل از شروع:</strong><ul><li>آدرس عمومی یا DDNS هر دو روتر را آماده کنید.</li><li>نام WAN و شبکه‌های LAN هر دو سمت را از WinBox بررسی کنید.</li><li>از هر دو روتر Backup بگیرید. ابتدا Bootstrap هر دو سمت را اجرا کنید، Public Keyها را جابه‌جا کنید و بعد فایل‌های Finalize را اجرا کنید.</li></ul>';
      } else if (goal.value === 'branch' && protocol.value === 'ipsec') {
        preparation.innerHTML = '<strong>قبل از شروع:</strong><ul><li>آدرس عمومی، WAN و شبکه‌های دو شعبه را مشخص کنید.</li><li>دو فایل خروجی باید با هم استفاده شوند؛ مقدار PSK placeholder را در هر دو فایل به‌صورت محلی با یک رمز تصادفی قوی و یکسان جایگزین کنید.</li><li>ساعت و NTP هر دو روتر باید هماهنگ باشد.</li></ul>';
      } else if (goal.value === 'remote' && protocol.value === 'wireguard') {
        preparation.innerHTML = '<strong>قبل از شروع:</strong><ul><li>برای هر لپ‌تاپ یا موبایل یک Peer جدا بسازید؛ Peer مشترک نسازید.</li><li>شبکه‌هایی را انتخاب کنید که کاربر واقعاً به آن‌ها نیاز دارد.</li><li>کلید خصوصی هر دستگاه فقط در برنامه WireGuard همان دستگاه تولید شود؛ در ابزار وارد نشود.</li></ul>';
      } else if (goal.value === 'remote' && protocol.value === 'ipsec') {
        preparation.innerHTML = '<strong>قبل از شروع:</strong><ul><li>IP عمومی یا DNS ثابت روتر و شبکه‌های داخلی مجاز را آماده کنید.</li><li>DNS باید داخل شبکه‌های Split Tunnel باشد.</li><li>برای هر دستگاه فایل PKCS12 مستقل می‌گیرید؛ آن را با Passphrase قوی محافظت و از مسیر امن منتقل کنید.</li></ul>';
      } else {
        preparation.innerHTML = '<strong>قبل از شروع:</strong><ul><li>فقط در صورت اجبار به سازگاری با دستگاه قدیمی ادامه دهید.</li><li>PPTP برای اطلاعات حساس و محیط Production مناسب نیست.</li><li>پس از مهاجرت به WireGuard یا IKEv2، حساب و سرویس PPTP را حذف یا غیرفعال کنید.</li></ul>';
      }
      if (goal.value === 'branch') {
        explanation.innerHTML = '<strong>اتصال شعبه به شعبه:</strong> اطلاعات هر دو روتر را وارد می‌کنید. برای WireGuard ابتدا Bootstrap هر دو روتر اجرا می‌شود؛ بعد از تبادل Public Key، فایل‌های Finalize ساخته می‌شوند. در IPsec دو فایل هماهنگ برای دو سمت دریافت می‌کنید.';
      } else if (goal.value === 'remote') {
        explanation.innerHTML = '<strong>دسترسی کاربر از راه دور:</strong> برای هر موبایل یا لپ‌تاپ هویت مستقل در نظر بگیرید تا در صورت گم‌شدن دستگاه بتوانید فقط همان دسترسی را لغو کنید. دسترسی شبکه باید به حداقل لازم محدود شود.';
      } else {
        explanation.innerHTML = '<strong>سازگاری موقت:</strong> PPTP از نظر امنیتی ضعیف است. فقط اگر دستگاه قدیمی هیچ گزینه امن‌تری ندارد ادامه دهید و پس از مهاجرت سرویس را خاموش کنید.';
      }

      if (protocol.value === 'wireguard') {
        document.getElementById('sel-version').value = '7';
      } else if (protocol.value === 'ipsec') {
        var ipsecVersion = goal.value === 'branch' ? ['ipsec-a-version', 'ipsec-b-version'] : ['ipsec-rw-version'];
        ipsecVersion.forEach(function (id) { var el = document.getElementById(id); if (el) el.value = version.value; });
      } else {
        var pptpVersion = document.getElementById('pptp-version');
        if (pptpVersion) pptpVersion.value = version.value;
      }
    }

    goal.addEventListener('change', function () { optionsForGoal(); syncVersion(); });
    protocol.addEventListener('change', function () { optionsForGoal(); syncVersion(); });
    version.addEventListener('change', syncVersion);

    Array.prototype.forEach.call(shell.querySelectorAll('[data-vpn-level]'), function (button) {
      button.addEventListener('click', function () {
        var level = button.getAttribute('data-vpn-level');
        Array.prototype.forEach.call(shell.querySelectorAll('[data-vpn-level]'), function (b) {
          b.classList.toggle('selected', b === button);
        });
        var legacyChoice = document.querySelector('[data-level="' + (level === 'advanced' ? 'advanced' : 'simple') + '"]');
        if (legacyChoice) legacyChoice.click();
        applyExpertVisibility(level);
        explanation.setAttribute('data-level', level);
        version.dispatchEvent(new Event('change', { bubbles: true }));
      });
    });

    // Keep the beginner/advanced choice aligned with saved project preferences.
    var advancedChoice = document.querySelector('[data-level="advanced"]');
    var isAdvanced = document.body.classList.contains('mode-pro') || (advancedChoice && advancedChoice.classList.contains('selected'));
    applyExpertVisibility(isAdvanced ? 'advanced' : 'simple');
    shell.querySelector('[data-vpn-level="advanced"]').classList.toggle('selected', isAdvanced);
    shell.querySelector('[data-vpn-level="simple"]').classList.toggle('selected', !isAdvanced);

    function applySelection(selection) {
      var saved = selection || {};
      if (['branch', 'remote', 'legacy'].indexOf(saved.goal) !== -1) goal.value = saved.goal;
      optionsForGoal();
      if (['wireguard', 'ipsec', 'pptp'].indexOf(saved.protocol) !== -1) protocol.value = saved.protocol;
      if (['6', '7'].indexOf(String(saved.version)) !== -1) version.value = String(saved.version);
      optionsForGoal();
      syncVersion();
      if (saved.level === 'advanced' || saved.level === 'simple') {
        var modeButton = shell.querySelector('[data-vpn-level="' + saved.level + '"]');
        if (modeButton && !modeButton.classList.contains('selected')) modeButton.click();
      }
    }

    window.MikroTikVpnWizardApplySelection = applySelection;
    optionsForGoal();
    applySelection(window.MikroTikVpnWizardInitialState || {});
  }

  return { resolve: resolve, init: init };
});
