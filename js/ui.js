/*
 * ui.js — منطق رابط کاربری (Wizard گام‌به‌گام)
 * تمام منطق تولید دستور و اعتبارسنجی در ماژول‌های جدا (generator/validation) است؛
 * این فایل فقط فرم، پیش‌نمایش و خروجی را مدیریت می‌کند.
 */
(function () {
  'use strict';

  var V = window.MikroTikValidation;
  var G = window.MikroTikGenerator;
  var T = window.MikroTikTemplates;
  var S = window.MikroTikStorage;
  var A = window.MikroTikAssistant;
  var OC = window.MikroTikOperationCenter;
  var H = window.MikroTikHardwareProfile;
  var PM = window.MikroTikProjectModel;
  var Wan = window.MikroTikWan;
  var Bridge = window.MikroTikBridge;
  var DHCP = window.MikroTikDhcp;

  /* ------------------------------- وضعیت ------------------------------- */

  var state = {
    cfg: null,
    projectBase: null,
    stepIndex: 0,
    steps: [],
    mode: 'simple',
    needVlan: false, // پیش‌فرض: بدون VLAN — مناسب سازمان‌های کوچک/متوسط
    generated: null,
    vpnPairGenerated: null,
    vpnRoadWarriorGenerated: null,
    ipsecGenerated: null,
    ipsecRoadWarriorGenerated: null,
    pptpGenerated: null,
    profile: 'home',
    level: 'simple',
    pendingOperation: null,
  };

  var STEP_TITLES = {
    start: 'شروع',
    features: 'امکانات',
    wan: 'اینترنت (WAN)',
    lan: 'شبکه‌ی داخلی',
    bridge: 'Bridge و شبکه‌های مستقل',
    dhcp: 'DHCP و رزرو IP',
    vlan: 'VLAN و پورت‌ها',
    guest: 'شبکه‌ی مهمان',
    hotspot: 'هات‌اسپات',
    extras: 'امکانات بیشتر',
    preview: 'پیش‌نمایش',
    output: 'خروجی',
  };

  var GUIDES = {
    start: [
      'به‌صورت پیش‌فرض «بدون VLAN» انتخاب است؛ برای اکثر سازمان‌های کوچک/متوسط همین گزینه کافی است.',
      'اگر واقعاً به چند شبکه‌ی جدا روی یک سوییچ نیاز دارید، از همین گام اول «با VLAN» را انتخاب کنید.',
      'قالب‌های آماده فقط فرم را پر می‌کنند و همه‌ی مقادیر آن‌ها قابل ویرایش است.',
    ],
    wan: [
      'WAN یعنی اینترفیس سمت اینترنت؛ LAN یعنی شبکه‌ی داخلی شما.',
      'اگر مودم/اپراتور IP خودکار می‌دهد، همان حالت DHCP را نگه دارید.',
      'تغییر نام اینترفیس‌ها فقط برای خوانایی است و خطری ندارد.',
    ],
    lan: [
      'آدرس IP روتر، دروازه‌ی (Gateway) دستگاه‌های داخلی می‌شود.',
      'رنج DHCP نباید شامل IP روتر باشد؛ مثلاً برای روتر 192.168.1.1 رنج 100 تا 200 مناسب است.',
      'در حالت مبتدی، مقادیر پیش‌فرض امن و استاندارد‌اند.',
    ],
    bridge: [
      'Bridge چند پورت فیزیکی را در یک شبکه‌ی لایه ۲ کنار هم قرار می‌دهد؛ می‌توانید چند Bridge مستقل بسازید.',
      'اگر IP روی Bridge می‌گذارید، آن IP روی خود Bridge قرار می‌گیرد، نه روی پورت‌های عضو آن.',
      'شبکه‌ی مستقل L3 روی پورت فقط وقتی درست است که آن پورت عضو هیچ Bridge دیگری نباشد.',
      'مسیر مدیریت واقعی روتر را با WinBox/SSH تطبیق دهید؛ تغییر اشتباه می‌تواند دسترسی را قطع کند.'
    ],
    dhcp: [
      'برای هر Bridge یا VLAN موجود فقط یک DHCP Server تعریف کنید.',
      'Pool باید داخل Subnet باشد و IP روتر، Network، Broadcast و IPهای رزرو را شامل نشود.',
      'برای دستگاه ثابت، IP رزرو را همراه MAC Address ثبت کنید؛ Leaseهای جاری روتر از این ابزار خوانده نمی‌شوند.',
      'DHCP Relay فقط وقتی کاربرد دارد که Server بالادست در Broadcast Domain دیگری باشد و از طریق Route قابل دسترسی باشد.'
    ],
    vlan: [
      'VLAN وقتی کاربرد دارد که چند شبکه‌ی جدا روی یک زیرساخت مشترک می‌خواهید (کارکنان، مهمان، IoT و…).',
      'پورت Trunk بین روتر و سوییچ/اکسس‌پوینت؛ پورت دسترسی برای دستگاه نهایی (کامپیوتر/تلفن).',
      'برای جلوگیری از قطع دسترسی، VLAN Filtering در انتهای کانفیگ فعال می‌شود.',
    ],
    guest: [
      'شبکه‌ی مهمان فقط به اینترنت دسترسی دارد و از LAN جدا می‌شود.',
      'دسترسی مهمان به شبکه‌های داخلی و سرویس‌های مدیریتی روتر مسدود است؛ DHCP و DNS فقط مطابق تنظیمات انتخابی مجاز می‌شوند.',
    ],
    hotspot: [
      'هات‌اسپات صفحه‌ی ورود (Captive Portal) می‌سازد؛ کاربران پس از لاگین به اینترنت می‌رسند.',
      'طبق سیاست امنیتی، این ابزار رمز عبور تولید نمی‌کند؛ پیش از استفاده برای هر کاربر رمز بگذارید.',
      'Walled Garden فهرست دامنه‌هایی است که بدون ورود قابل دسترسی‌اند.',
    ],
    extras: [
      'هر سه بخش این گام اختیاری‌اند؛ فقط در صورت نیاز فعالشان کنید.',
      'پورت فوروارد معمولاً به IP عمومی ثابت نیاز دارد و سرویس‌ها را در معرض اینترنت قرار می‌دهد.',
      'بسته‌ی امنیتی WinBox/SSH را از اینترنت می‌بندد؛ اگر از سمت مودم وصل می‌شوید، هشدار قفل‌شدگی را جدی بگیرید.',
    ],
    preview: [
      'خطاهای قرمز مانع ساخت خروجی می‌شوند؛ با «مرحله‌ی قبل» به فرم برگردید و اصلاح کنید.',
      'هشدارهای زرد مانع ساخت خروجی نمی‌شوند اما آن‌ها را جدی بگیرید.',
    ],
    output: [
      'فایل .rsc با کدگذاری UTF-8 و بلوک کامنت هشدار در ابتدا ساخته می‌شود.',
      'می‌توانید دستورها را در Terminal روتر Paste کنید یا فایل را import کنید.',
      'حتماً پیش از اعمال روی روتر واقعی، در محیط آزمایشی یا با دسترسی کنسول آزمایش کنید.',
    ],
  };



  /* ------------------------------- ابزارها ------------------------------ */

  function $(id) { return document.getElementById(id); }
  function activeHardwareInterfaces(types) {
    if (!H || !state.cfg || !state.cfg.hardware) return [];
    return H.available(state.cfg.hardware, types ? { types: types } : undefined);
  }

  function renderInterfaceDatalist() {
    var list = $('iface-options');
    if (!list) return;
    list.innerHTML = '';
    var names = activeHardwareInterfaces().slice();
    var logical = [];
    if (state.cfg) {
      logical.push(state.cfg.bridge && state.cfg.bridge.name, state.cfg.lan && state.cfg.lan.name);
      logical.push(state.cfg.wan && state.cfg.wan.name);
      (state.cfg.vlans || []).forEach(function (item) {
        if (item) logical.push('vlan' + item.id + '-' + item.name);
      });
    }
    logical.filter(Boolean).forEach(function (name) {
      if (names.indexOf(name) === -1) names.push(name);
    });
    names.forEach(function (name) {
      var option = document.createElement('option');
      option.value = name;
      list.appendChild(option);
    });
  }

  function updateHardwareProfileStatus() {
    var statusBox = $('hardware-profile-status');
    if (!statusBox || !state.cfg || !state.cfg.hardware || !H) return;
    var profile = state.cfg.hardware;
    var issues = H.validateProfile(profile);
    var blockers = issues.filter(function (item) { return item.field !== 'hardware.confirmed'; });
    if (blockers.length) {
      statusBox.textContent = 'پروفایل نیاز به اصلاح دارد: ' + blockers.map(function (item) { return item.message; }).join(' ');
    } else if (profile.confirmed === true) {
      statusBox.textContent = '✓ پروفایل سخت‌افزار تأیید شده است؛ نقش WAN، LAN و VLAN را جداگانه انتخاب کنید.';
    } else {
      statusBox.textContent = 'فهرست پورت‌ها آماده است؛ پس از تطبیق نام و نوع آن‌ها با روتر واقعی، گزینه تأیید را فعال کنید.';
    }
  }

  function renderHardwareProfile() {
    var select = $('hardware-model');
    var container = $('hardware-interfaces');
    if (!select || !container || !H || !state.cfg) return;
    var profile = state.cfg.hardware || H.createProfile('custom');
    var models = H.getModels();
    select.innerHTML = '';
    models.forEach(function (model) {
      var option = document.createElement('option');
      option.value = model.id;
      option.textContent = model.name;
      select.appendChild(option);
    });
    if (!models.some(function (model) { return model.id === profile.modelId; })) {
      var imported = document.createElement('option');
      imported.value = profile.modelId || 'imported';
      imported.textContent = profile.modelName || 'پروفایل واردشده';
      select.appendChild(imported);
    }
    select.value = profile.modelId || 'custom';
    container.innerHTML = '';
    (profile.interfaces || []).forEach(function (item, index) {
      var row = document.createElement('div');
      row.className = 'hardware-interface-row';
      row.dataset.index = String(index);

      var nameLabel = document.createElement('label');
      nameLabel.textContent = 'نام Interface';
      var name = document.createElement('input');
      name.type = 'text';
      name.dir = 'ltr';
      name.maxLength = 32;
      name.autocomplete = 'off';
      name.className = 'hardware-iface-name';
      name.value = item.name || '';
      name.placeholder = 'مثلاً ether1 یا sfp1';
      nameLabel.appendChild(name);

      var typeLabel = document.createElement('label');
      typeLabel.textContent = 'نوع';
      var type = document.createElement('select');
      type.className = 'hardware-iface-type';
      [
        ['ethernet', 'Ethernet'],
        ['sfp', 'SFP / SFP+'],
        ['wireless', 'Wireless'],
        ['lte', 'LTE']
      ].forEach(function (choice) {
        var option = document.createElement('option');
        option.value = choice[0];
        option.textContent = choice[1];
        type.appendChild(option);
      });
      type.value = item.type || 'ethernet';
      typeLabel.appendChild(type);

      var enabledLabel = document.createElement('label');
      enabledLabel.className = 'hardware-iface-enabled';
      var enabled = document.createElement('input');
      enabled.type = 'checkbox';
      enabled.className = 'hardware-iface-enabled-input';
      enabled.checked = item.enabled !== false;
      enabledLabel.appendChild(enabled);
      enabledLabel.appendChild(document.createTextNode(' فعال'));

      var remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'btn-remove hardware-iface-remove';
      remove.textContent = 'حذف';

      row.appendChild(nameLabel);
      row.appendChild(typeLabel);
      row.appendChild(enabledLabel);
      row.appendChild(remove);
      container.appendChild(row);
    });
    var confirmation = $('hardware-confirmed');
    if (confirmation) confirmation.checked = profile.confirmed === true;
    updateHardwareProfileStatus();
    renderInterfaceDatalist();
  }

  function collectHardwareFromForm() {
    if (!state.cfg || !$('hardware-model') || !$('hardware-interfaces') || !H) return;
    var profile = state.cfg.hardware || H.createProfile('custom');
    var modelId = val('hardware-model') || 'custom';
    var known = H.getModels().filter(function (model) { return model.id === modelId; })[0];
    profile.modelId = modelId;
    if (known) {
      profile.modelName = known.name;
      profile.source = modelId === 'custom' ? 'manual' : 'model';
    }
    profile.confirmed = checked('hardware-confirmed');
    profile.interfaces = [];
    Array.prototype.forEach.call(document.querySelectorAll('#hardware-interfaces .hardware-interface-row'), function (row) {
      profile.interfaces.push({
        name: row.querySelector('.hardware-iface-name').value.trim(),
        type: row.querySelector('.hardware-iface-type').value,
        enabled: row.querySelector('.hardware-iface-enabled-input').checked
      });
    });
    state.cfg.hardware = profile;
    updateHardwareProfileStatus();
  }

  function interfaceOptionsHtml(currentValue, allowedTypes) {
    var names = activeHardwareInterfaces(allowedTypes);
    var current = String(currentValue || '');
    var html = '<option value="">انتخاب اینترفیس از پروفایل سخت‌افزار</option>';
    if (current && names.indexOf(current) === -1) {
      html += '<option value="' + escapeAttr(current) + '" selected disabled>' + escapeHtml(current) + ' — خارج از پروفایل فعال</option>';
    }
    names.forEach(function (name) {
      html += '<option value="' + escapeAttr(name) + '"' + (name === current ? ' selected' : '') + '>' + escapeHtml(name) + '</option>';
    });
    return html;
  }

  function show(el) { if (el) el.classList.remove('hidden'); }
  function hide(el) { if (el) el.classList.add('hidden'); }
  function val(id) { var el = $(id); return el ? String(el.value).trim() : ''; }
  function setVal(id, v) { var el = $(id); if (el) el.value = v === undefined || v === null ? '' : v; }
  function checked(id) { var el = $(id); return !!(el && el.checked); }
  function setChecked(id, v) { var el = $(id); if (el) el.checked = v === true; }
  function boolSetting(value, fallback) {
    if (value === true || value === 'true') return true;
    if (value === false || value === 'false') return false;
    return fallback === true;
  }

  function debounce(fn, ms) {
    var t = null;
    return function () {
      var args = arguments, self = this;
      clearTimeout(t);
      t = setTimeout(function () { fn.apply(self, args); }, ms);
    };
  }

  /* --------------------------- گام‌ها و ناوبری --------------------------- */

  function computeSteps() {
    var sc = state.cfg.scenario, f = state.cfg.features || {};
    var steps = ['start', 'wan'];
    if (sc !== 'hotspot') steps.push('lan');
    if (sc === 'basic' || sc === 'beginner' || (state.cfg.bridgePlan && state.cfg.bridgePlan.enabled === true)) steps.push('bridge');
    // VLAN details are generated from safe defaults in Simple mode.
    // Only Advanced users need the low-level port/VLAN editor.
    if ((sc === 'vlan' || sc === 'vlan-guest') && state.mode === 'pro') steps.push('vlan');
    if (sc !== 'hotspot') steps.push('dhcp');
    steps.push('features');
    if (f.guest || sc === 'vlan-guest') steps.push('guest');
    if (f.hotspot || sc === 'hotspot') steps.push('hotspot');
    steps.push('extras', 'preview', 'output');
    return steps;
  }

  function renderStepper() {
    var ol = $('stepper');
    ol.innerHTML = '';
    state.steps.forEach(function (s, i) {
      var li = document.createElement('li');
      li.textContent = STEP_TITLES[s];
      if (i === state.stepIndex) li.classList.add('active');
      else if (i < state.stepIndex) li.classList.add('done');
      ol.appendChild(li);
    });
    $('step-indicator').textContent = 'گام ' + (state.stepIndex + 1) + ' از ' + state.steps.length;
  }

  function updateStepModeButton(button) {
    if (!button) return;
    var advanced = state.level === 'advanced';
    button.textContent = advanced ? 'پنهان‌کردن تنظیمات تخصصی این مسیر' : 'نمایش تنظیمات تخصصی این مسیر';
    button.setAttribute('aria-pressed', advanced ? 'true' : 'false');
  }

  function ensureStepModeToggle(section) {
    if (!section || document.body.classList.contains('operation-home') ||
        document.body.classList.contains('vpn-operation-mode') ||
        document.body.classList.contains('operation-tools-mode')) return;
    var row = section.querySelector('.step-mode-controls');
    if (!row) {
      row = document.createElement('div');
      row.className = 'step-mode-controls';
      var button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn btn-small btn-ghost';
      button.addEventListener('click', function () {
        var currentStep = section.id.replace(/^step-/, '');
        collectConfig();
        state.level = state.level === 'advanced' ? 'simple' : 'advanced';
        state.mode = state.level === 'advanced' ? 'pro' : 'simple';
        updateMode();
        state.steps = computeSteps();
        var index = state.steps.indexOf(currentStep);
        state.stepIndex = index === -1 ? 0 : index;
        updateOnboardingSummary();
        showStep();
      });
      row.appendChild(button);
      var heading = section.querySelector('.wizard-heading') || section.querySelector('h2');
      if (heading && heading.parentNode) heading.parentNode.insertBefore(row, heading.nextSibling);
      else section.insertBefore(row, section.firstChild);
    }
    updateStepModeButton(row.querySelector('button'));
  }

  function setStartHeading(title, description) {
    var heading = $('start-heading');
    if (!heading) return;
    var titleNode = heading.querySelector('h2');
    var descriptionNode = heading.querySelector('p');
    if (titleNode && title) titleNode.textContent = title;
    if (descriptionNode && description) descriptionNode.textContent = description;
  }

  function returnToOperations() {
    state.pendingOperation = null;
    if (state.cfg) {
      collectConfig();
      S.autosave(state.cfg);
    }
    hide($('router-onboarding'));
    hide($('vpn-unified-wizard'));
    show($('operation-center'));
    hide($('operation-back'));
    document.body.classList.remove('vpn-operation-mode', 'operation-tools-mode');
    document.body.classList.add('operation-home');
    setStartHeading('چه کاری می‌خواهید انجام دهید؟', 'هدف را انتخاب کنید؛ فقط مسیر و فرم‌های مربوط به همان کار باز می‌شوند.');
    state.steps = computeSteps();
    state.stepIndex = 0;
    showStep();
  }

  function openOperation(id) {
    var route = OC && typeof OC.resolve === 'function' ? OC.resolve(id) : null;
    if (!route) return;

    if (route.kind === 'tools') {
      document.body.classList.remove('operation-home', 'vpn-operation-mode');
      document.body.classList.add('operation-tools-mode');
      var toolbar = document.querySelector('.toolbar');
      if (toolbar && typeof toolbar.scrollIntoView === 'function') toolbar.scrollIntoView({ behavior: 'smooth', block: 'center' });
      status('ابزارهای ذخیره و بازیابی، ورود و خروج JSON و شروع مجدد در نوار کناری قرار دارند.');
      return;
    }

    collectConfig();
    if (!state.cfg.hardware || state.cfg.hardware.confirmed !== true) {
      state.pendingOperation = id;
      hide($('operation-center'));
      hide($('vpn-unified-wizard'));
      document.body.classList.remove('operation-home', 'vpn-operation-mode', 'operation-tools-mode');
      show($('operation-back'));
      show($('router-onboarding'));
      state.steps = computeSteps();
      state.stepIndex = Math.max(0, state.steps.indexOf('start'));
      setStartHeading('ابتدا سخت‌افزار روتر را معرفی کنید', 'تا زمانی که مدل و فهرست اینترفیس‌های واقعی تأیید نشوند، هیچ پورت WAN یا LAN به‌صورت پیش‌فرض انتخاب نمی‌شود.');
      showStep();
      status('برای ادامه «' + id + '»، ابتدا پروفایل سخت‌افزار را تکمیل و تأیید کنید.');
      return;
    }
    hide($('operation-center'));
    hide($('vpn-unified-wizard'));
    document.body.classList.remove('operation-home', 'vpn-operation-mode', 'operation-tools-mode');
    show($('operation-back'));

    if (route.kind === 'vpn') {
      hide($('router-onboarding'));
      state.steps = computeSteps();
      state.stepIndex = 0;
      document.body.classList.add('vpn-operation-mode');
      setStartHeading('دستیار VPN', 'هدف اتصال را انتخاب کنید تا فقط فرم و پروتکل سازگار نمایش داده شود.');
      showStep();
      var vpnShell = $('vpn-unified-wizard');
      if (vpnShell) show(vpnShell);
      else {
        returnToOperations();
        status('دستیار VPN در این صفحه در دسترس نیست؛ عملیات دیگری را انتخاب کنید.');
      }
      return;
    }

    if (route.profile) state.profile = route.profile;
    (route.features || []).forEach(function (feature) {
      setChecked('feature-' + feature, true);
    });
    if (route.step === 'start') show($('router-onboarding'));
    else hide($('router-onboarding'));

    applyOnboardingChoices();
    updateDesignQuestionVisibility();
    updateExtrasFields();
    collectConfig();
    S.autosave(state.cfg);
    state.steps = computeSteps();
    var stepIndex = state.steps.indexOf(route.step || 'start');
    state.stepIndex = stepIndex === -1 ? 0 : stepIndex;
    setStartHeading('راه‌اندازی روتر', 'پروفایل را انتخاب کنید؛ برای هر مرحله می‌توانید تنظیمات تخصصی همان مسیر را جداگانه باز کنید.');
    updateOnboardingSummary();
    showStep();
  }

  function showStep() {
    var step = state.steps[state.stepIndex];
    Array.prototype.forEach.call(document.querySelectorAll('.step'), function (el) {
      el.classList.add('hidden');
    });
    var cur = $('step-' + step);
    if (cur) cur.classList.remove('hidden');
    if (step === 'start' && !document.body.classList.contains('operation-home') &&
        !document.body.classList.contains('vpn-operation-mode')) {
      show($('router-onboarding'));
      hide($('operation-center'));
    }
    ensureStepModeToggle(cur);

    renderStepper();
    renderGuide(step);
    $('btn-prev').disabled = state.stepIndex === 0;
    $('btn-next').disabled = step === 'output';
    $('btn-next').textContent = step === 'preview' ? 'ساخت خروجی نهایی ›' : 'مرحله‌ی بعد ›';

    if (step === 'preview') renderPreview();
    if (step === 'output') renderOutput();

    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function renderGuide(step) {
    var box = $('guide-content');
    box.innerHTML = '';
    (GUIDES[step] || []).forEach(function (t) {
      var d = document.createElement('div');
      d.className = 'guide-item';
      d.textContent = t;
      box.appendChild(d);
    });
  }

  function goNext() {
    collectConfig();
    var step = state.steps[state.stepIndex];
    if (step === 'preview') { doGenerate(); return; }
    if (state.stepIndex < state.steps.length - 1) {
      state.stepIndex++;
      showStep();
    }
  }

  function goPrev() {
    if (state.stepIndex > 0) {
      collectConfig();
      state.stepIndex--;
      showStep();
    }
  }

  /* --------------------------- خواندن/نوشتن فرم -------------------------- */

  function applyLanPlanFromForm(extraOptions) {
    collectConfig();
    var layout = document.querySelector('input[name="lan-layout"]:checked');
    var method = document.querySelector('input[name="lan-vlan-method"]:checked');
    var options = {
      layout: layout ? layout.value : 'single',
      guest: checked('lan-segment-guest'),
      cameras: checked('lan-segment-cameras'),
      managedSwitch: !!(method && method.value === 'managed'),
      nvrIp: val('lan-nvr-ip'),
      nvrRestrictPorts: checked('lan-nvr-restrict-ports'),
      nvrTcpPorts: val('lan-nvr-tcp-ports'),
      nvrUdpPorts: val('lan-nvr-udp-ports'),
      cameraInternet: checked('lan-camera-internet')
    };
    if (extraOptions && Array.isArray(extraOptions.availablePorts)) options.availablePorts = extraOptions.availablePorts;
    else if (state.cfg.hardware) options.availablePorts = (state.cfg.lan.ports || []).slice();
    var result = A.configureLanPlan(state.cfg, options);
    var warning = $('lan-plan-warning');
    if (!result.ok) {
      warning.textContent = result.message;
      show(warning);
      return result;
    }
    hide(warning);
    setChecked('feature-guest', !!(state.cfg.features && state.cfg.features.guest));
    state.needVlan = state.cfg.scenario === 'vlan';
    renderVlanRows();
    renderPortRows();
    renderDhcpPlanEditor();
    updateGuestOptions();
    state.steps = computeSteps();
    renderStepper();
    updateLanPlanSummary();
    state.generated = null;
    liveValidationDebounced();
    return result;
  }

  function updateDesignQuestionVisibility() {
    var enterpriseRow = $('design-enterprise-segments-row');
    var commonSegmentsRow = $('design-common-segments-row');
    var remoteRow = $('design-remote-method-row');
    var wanRow = $('design-wan-count-row');
    var portsRow = $('design-available-ports-row');
    var cameraInternetRow = $('design-camera-internet-row');
    if (enterpriseRow) enterpriseRow.classList.toggle('hidden', state.profile !== 'enterprise');
    if (commonSegmentsRow) commonSegmentsRow.classList.toggle('hidden', state.profile === 'enterprise');
    if (remoteRow) remoteRow.classList.toggle('hidden', !checked('design-remote-management'));
    if (wanRow) wanRow.classList.toggle('hidden', !checked('design-internet-redundancy'));
    if (portsRow) portsRow.classList.toggle('hidden', !(checked('design-guest') || checked('design-cameras') || (state.profile === 'enterprise' && val('design-enterprise-segments') !== 'none')));
    if (cameraInternetRow) cameraInternetRow.classList.toggle('hidden', !checked('design-cameras') && !(state.profile === 'enterprise' && ['cameras','both'].indexOf(val('design-enterprise-segments')) !== -1));
  }

  function runNetworkDesign() {
    var managedValue = val('design-managed-switch');
    var guest = checked('design-guest');
    var cameras = checked('design-cameras');
    var deviceText = val('design-device-count');
    var portText = val('design-available-ports');
    var availablePorts = portText.split(/[\s,،;]+/).map(function (p) { return p.trim(); }).filter(Boolean);
    if (state.cfg && state.cfg.hardware) {
      var inventory = activeHardwareInterfaces(['ethernet', 'sfp', 'wireless']);
      var wanInterface = val('wan-interface');
      availablePorts = availablePorts.filter(function (name) {
        return inventory.indexOf(name) !== -1 && name !== wanInterface;
      });
    }
    var needs = {
      profile: state.profile,
      devices: deviceText === '' ? null : Number(deviceText),
      guest: guest,
      cameras: cameras,
      managedSwitch: managedValue === 'unknown' ? undefined : managedValue === 'yes',
      availablePorts: availablePorts,
      networkSegments: state.profile === 'enterprise' ? val('design-enterprise-segments') : undefined,
      remoteManagement: checked('design-remote-management'),
      remoteAccessMethod: val('design-remote-method'),
      internetRedundancy: checked('design-internet-redundancy'),
      cameraInternet: checked('design-camera-internet'),
      wanCount: val('design-wan-count')
    };
    var design = A.designNetworkNeeds(needs);
    var box = $('network-design-result');
    box.innerHTML = '';
    box.classList.remove('hidden');
    function addLine(tag, value, className) {
      var el = document.createElement(tag);
      el.textContent = value;
      if (className) el.className = className;
      box.appendChild(el);
    }
    if (!design.ok) {
      design.errors.forEach(function (item) { addLine('p', item, 'design-error'); });
      return;
    }
    if (design.questions.length) {
      addLine('strong', 'برای نهایی‌کردن طرح، به پاسخ این موارد نیاز داریم:');
      design.questions.forEach(function (item) { addLine('p', item.question, 'design-question'); });
      addLine('p', 'پاسخ را در ورودی مربوط در همین بخش انتخاب کنید و دوباره تحلیل را بزنید.', 'hint');
      return;
    }

    addLine('strong', 'خلاصه طرح پیشنهادی');
    (design.rationale || []).forEach(function (item) { addLine('p', 'دلیل طراحی: ' + item); });
    addLine('p', 'ساختار: ' + (design.design.layout === 'segmented' ? 'چند شبکه جدا' : 'یک شبکه مشترک'));
    addLine('p', 'تعداد تقریبی دستگاه‌ها: ' + design.design.deviceCount);
    if (design.design.layout === 'segmented') {
      var names = design.design.groups.map(function (group) {
        return group.name === 'staff' ? 'کارکنان' : (group.name === 'guest' ? 'مهمان' : 'دوربین‌ها');
      });
      addLine('p', 'بخش‌ها: ' + names.join('، ') + (design.generatorOptions.managedSwitch ? ' · اتصال Trunk به سوییچ VLANدار' : ' · پورت فیزیکی جدا برای هر بخش'));
    }
    design.warnings.forEach(function (item) { addLine('p', 'هشدار: ' + item, 'design-warning'); });

    if (!design.generatorReady) {
      addLine('p', 'طرح ثبت و تحلیل شد، اما به‌دلیل نیازهای پشتیبانی‌نشده به‌صورت خودکار روی Generator اعمال نشد. تنظیمات چند WAN یا VPN را دستی و با بررسی فنی انجام دهید.', 'design-warning');
      return;
    }

    collectConfig();
    var layout = design.generatorOptions.layout;
    $('lan-layout-' + layout).checked = true;
    setChecked('lan-segment-guest', design.generatorOptions.guest);
    setChecked('lan-segment-cameras', design.generatorOptions.cameras);
    $('lan-vlan-managed').checked = design.generatorOptions.managedSwitch;
    $('lan-vlan-direct').checked = !design.generatorOptions.managedSwitch;
    setChecked('lan-camera-internet', design.generatorOptions.cameraInternet);
    var applied = applyLanPlanFromForm({ availablePorts: design.generatorOptions.availablePorts });
    if (!applied || !applied.ok) {
      addLine('p', applied && applied.message ? applied.message : 'اعمال طرح روی فرم ناموفق بود؛ تنظیمات شبکه را بررسی کنید.', 'design-error');
      return;
    }
    addLine('strong', 'طرح قابل پشتیبانی به فرم Wizard اعمال شد.');
    if (layout === 'segmented' && Array.isArray(state.cfg.vlans)) {
      state.cfg.vlans.forEach(function (vlan) {
        addLine('p', 'VLAN ' + vlan.id + ' · ' + vlan.name + ' · ' + vlan.subnet + ' · Gateway: ' + vlan.gateway + ' · DHCP: ' + vlan.dhcpStart + ' تا ' + vlan.dhcpEnd);
      });
      addLine('strong', 'اتصال فیزیکی پیشنهادی');
      (state.cfg.ports || []).forEach(function (port) {
        if (port.isTrunk) {
          addLine('p', port.interface + ': پورت Trunk با VLANهای Tagged ' + (port.tagged || []).join('، '));
        } else {
          var vlan = state.cfg.vlans.filter(function (item) { return Number(item.id) === Number(port.untagged); })[0];
          addLine('p', port.interface + ': پورت Access برای ' + (vlan ? vlan.name + ' (VLAN ' + vlan.id + ')' : 'VLAN ' + port.untagged));
        }
      });
      if (design.generatorOptions.managedSwitch) {
        addLine('p', 'روی سوییچ نیز باید VLANهای بالا تعریف و پورت متصل به MikroTik به‌صورت Trunk تنظیم شود. این ابزار سوییچ را پیکربندی نمی‌کند.', 'design-warning');
      } else {
        addLine('p', 'هر بخش به یک پورت فیزیکی مستقل MikroTik نیاز دارد؛ پیش از اعمال، کابل‌کشی و پورت‌های آزاد را با این نقشه تطبیق دهید.', 'design-warning');
      }
    } else if (state.cfg.lan && state.cfg.lan.ip) {
      addLine('p', 'شبکه داخلی: ' + state.cfg.lan.ip + ' · DHCP: ' + state.cfg.lan.dhcpStart + ' تا ' + state.cfg.lan.dhcpEnd);
      addLine('p', 'پورت‌های LAN: ' + ((state.cfg.lan.ports || []).join('، ') || 'طبق تنظیمات فعلی'));
      addLine('p', 'در طرح تک‌شبکه، همه دستگاه‌های LAN در یک شبکه و دامنه Broadcast مشترک قرار می‌گیرند.');
    }
    addLine('p', 'این نقشه، طرح منطقی است؛ پیش از تولید فایل، WAN، کابل‌کشی، مدل روتر و سوییچ را با آن تطبیق دهید. سپس اعتبارسنجی نهایی را بررسی کنید.', 'hint');
  }

  function updateLanPlanSummary() {
    var summary = $('lan-plan-summary');
    var panel = $('lan-segment-options');
    if (!summary || !panel) return;
    var layout = document.querySelector('input[name="lan-layout"]:checked');
    var segmented = !!(layout && layout.value === 'segmented');
    panel.classList.toggle('hidden', !segmented);
    var nvrRow = $('lan-nvr-row');
    if (nvrRow) nvrRow.classList.toggle('hidden', !segmented || !checked('lan-segment-cameras'));
    ['lan-basic-name-row','lan-basic-ports-row','lan-assistant-summary','lan-basic-address-row','lan-basic-dhcp-toggle','lan-dhcp-fields','lan-basic-lease-row'].forEach(function(id){
      var el = $(id);
      if (el) el.classList.toggle('hidden', segmented);
    });
    if (!segmented) {
      summary.textContent = 'دستیار: همه دستگاه‌ها در یک شبکه هستند؛ برای خانه و دفتر کوچک معمولاً همین کافی است.';
      return;
    }
    var groups = ['کارکنان'];
    if (checked('lan-segment-guest')) groups.push('مهمان');
    if (checked('lan-segment-cameras')) groups.push('دوربین‌ها');
    var method = document.querySelector('input[name="lan-vlan-method"]:checked');
    var ports = state.cfg.ports || [];
    var map = ports.map(function (p) { return p.interface + (p.isTrunk ? ' (اتصال به سوییچ مدیریتی)' : ' (شبکه ' + p.untagged + ')'); });
    summary.textContent = 'دستیار: شبکه‌های ' + groups.join('، ') + ' با آدرس و DHCP جدا ساخته می‌شوند. ' +
      (method && method.value === 'managed' ? 'یک پورت برای اتصال سوییچ VLANدار استفاده می‌شود.' : 'برای هر شبکه یک پورت فیزیکی جدا در نظر گرفته می‌شود.') +
      (map.length ? ' نگاشت فعلی پورت‌ها: ' + map.join('؛ ') + '.' : '');
    if (checked('lan-segment-cameras')) {
      var nvrIp = val('lan-nvr-ip').trim();
      summary.textContent += nvrIp
        ? ' شبکه دوربین‌ها از شبکه‌های دیگر جداست؛ فقط NVR با آدرس ' + nvrIp + ' اجازه اتصال به دوربین‌ها را دارد.'
        : ' شبکه دوربین‌ها از شبکه‌های دیگر جداست؛ تا زمان معرفی IP دستگاه ضبط (NVR)، دسترسی بین شبکه کارکنان و دوربین‌ها بسته می‌ماند.';
      if (nvrIp && checked('lan-nvr-restrict-ports')) {
        summary.textContent += ' دسترسی NVR به پورت‌های TCP [' + (val('lan-nvr-tcp-ports') || '—') + '] و UDP [' + (val('lan-nvr-udp-ports') || '—') + '] محدود شده است.';
      } else if (nvrIp) {
        summary.textContent += ' محدودیت بر اساس IP است و همه پورت‌های NVR مجاز هستند.';
      }
      var nvrPortFields = $('lan-nvr-port-fields');
      if (nvrPortFields) nvrPortFields.classList.toggle('hidden', !checked('lan-nvr-restrict-ports'));
      summary.textContent += ' دسترسی دوربین‌ها به اینترنت ' + (checked('lan-camera-internet') ? 'مجاز است.' : 'مسدود است؛ فقط پاسخ اتصال‌های ورودی Port Forward شده مجاز می‌ماند.') + ' دسترسی دوربین‌ها به روتر نیز محدود است: DHCP، ICMPv6 ضروری و DNS فقط در صورت فعال بودن DNS روتر.' + ' جداسازی IPv6 در RouterOS v7 خودکار است؛ در RouterOS v6 برای فایروال IPv6 باید بسته IPv6 نصب/فعال و گزینه مربوطه روشن باشد.';
    }
    if (checked('lan-segment-guest')) {
      summary.textContent += ' شبکه مهمان فقط به اینترنت دسترسی دارد؛ دسترسی مهمان به کارکنان/دوربین‌ها، دسترسی کارکنان به مهمان و دسترسی مدیریتی مهمان به خود روتر مسدود است.';
    }
  }

  function updateLanAssistantSummary() {
    var summary = $('lan-assistant-summary');
    if (!summary) return;
    var wanPort = val('wan-interface') || 'هنوز انتخاب نشده';
    var selected = Array.prototype.map.call(
      document.querySelectorAll('#lan-ports input[type="checkbox"]:checked'),
      function (cb) { return cb.value; }
    );
    var network = val('lan-ip') || '192.168.1.1/24';
    var dhcpText = checked('lan-dhcp-enabled') ? 'آدرس‌دهی خودکار روشن است' : 'آدرس‌دهی خودکار خاموش است';
    summary.textContent = 'دستیار: ' +
      (selected.length ? 'پورت‌های داخلی ' + selected.join('، ') : 'هنوز پورتی برای شبکه‌ی داخلی انتخاب نشده') +
      '؛ پورت ' + wanPort + ' فقط برای اینترنت رزرو است. شبکه‌ی داخلی: ' + network + '؛ ' + dhcpText + '.';
  }

  function renderLanPortChecks() {
    var box = $('lan-ports');
    if (!box) return;
    A.normalizeLanPorts(state.cfg);
    var selected = state.cfg.lan.ports || [];
    var wanPorts = [val('wan-interface') || state.cfg.wan.interface, val('wan-name') || state.cfg.wan.name];
    if (checked('multiwan-enabled')) {
      Array.prototype.forEach.call(document.querySelectorAll('#multiwan-rows [data-field="interface"]'), function (field) {
        var name = String(field.value || '').trim();
        if (name && wanPorts.indexOf(name) === -1) wanPorts.push(name);
      });
    }
    var names = activeHardwareInterfaces(['ethernet', 'sfp', 'wireless']);
    box.innerHTML = '';
    if (!names.length) {
      var empty = document.createElement('p');
      empty.className = 'hint';
      empty.textContent = 'ابتدا پروفایل سخت‌افزار را تعریف کنید تا فقط پورت‌های واقعی نمایش داده شوند.';
      box.appendChild(empty);
      updateLanAssistantSummary();
      return;
    }
    names.forEach(function (name) {
      var isWan = wanPorts.indexOf(name) !== -1;
      var label = document.createElement('label');
      var cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.value = name;
      cb.checked = !isWan && selected.indexOf(name) !== -1;
      cb.disabled = isWan;
      cb.addEventListener('change', onFormChanged);
      label.appendChild(cb);
      label.appendChild(document.createTextNode(isWan ? ' ' + name + ' — پورت WAN (رزرو)' : ' ' + name));
      box.appendChild(label);
    });
    updateLanAssistantSummary();
  }

  function bridgeWanNames() {
    var names = [];
    function add(value) { var v = String(value || '').trim(); if (v && names.indexOf(v) === -1) names.push(v); }
    if (state.cfg.multiWan && state.cfg.multiWan.enabled === true) {
      (state.cfg.multiWan.connections || []).forEach(function (wan) { if (wan) { add(wan.interface); add(wan.name); } });
    } else if (state.cfg.wan) {
      add(state.cfg.wan.interface); add(state.cfg.wan.name);
    }
    return names;
  }

  function renderBridgePlanEditor() {
    var bridgeBox = $('bridge-plan-bridges'), standaloneBox = $('bridge-plan-standalone');
    if (!bridgeBox || !standaloneBox || !Bridge || !state.cfg) return;
    state.cfg.bridgePlan = Bridge.normalizePlan(state.cfg.bridgePlan);
    var plan = state.cfg.bridgePlan;
    setChecked('bridge-plan-enabled', plan.enabled);
    setChecked('bridge-plan-confirmed', plan.managementConfirmed === true);
    var editor = $('bridge-plan-editor');
    if (editor) { if (plan.enabled) show(editor); else hide(editor); }
    bridgeBox.innerHTML = '';
    standaloneBox.innerHTML = '';
    if (!plan.enabled) return;
    var names = activeHardwareInterfaces(['ethernet', 'sfp', 'wireless']);
    var wanNames = bridgeWanNames();
    var used = Object.create(null);
    plan.bridges.forEach(function (bridge, index) {
      var card = document.createElement('article');
      card.className = 'bridge-plan-card';
      card.dataset.bridgeId = bridge.id;
      var own = Object.create(null);
      (bridge.ports || []).forEach(function (port) { own[port] = true; });
      var portHtml = names.map(function (name) {
        var isWan = wanNames.indexOf(name) !== -1;
        var elsewhere = !!used[name] && used[name] !== bridge.id;
        var disabled = (isWan || elsewhere) && !own[name];
        var checkedAttr = own[name] ? ' checked' : '';
        var disabledAttr = disabled ? ' disabled' : '';
        var note = isWan ? ' — پورت WAN رزرو است' : (elsewhere ? ' — در Bridge دیگر است' : '');
        return '<label><input class="bridge-plan-port" type="checkbox" data-field="port" value="' + escapeAttr(name) + '"' + checkedAttr + disabledAttr + '> ' + escapeHtml(name + note) + '</label>';
      }).join('');
      (bridge.ports || []).forEach(function (port) { used[port] = bridge.id; });
      var mgmt = bridge.management === true;
      var l3 = bridge.l3 || {};
      card.innerHTML =
        '<div class="bridge-plan-card-head"><h3>Bridge ' + (index + 1) + '</h3><button type="button" class="btn btn-small btn-ghost" data-remove-bridge="' + escapeAttr(bridge.id) + '">حذف</button></div>' +
        '<div class="bridge-plan-grid">' +
          '<label>نام Bridge<input data-field="name" dir="ltr" value="' + escapeAttr(bridge.name) + '" placeholder="bridge-lan"></label>' +
          '<label>پروتکل Spanning Tree<select data-field="protocolMode"><option value="rstp"' + (bridge.protocolMode === 'rstp' ? ' selected' : '') + '>RSTP (پیشنهادی)</option><option value="none"' + (bridge.protocolMode === 'none' ? ' selected' : '') + '>None</option></select></label>' +
        '</div>' +
        '<div class="form-row"><strong>پورت‌های عضو این Bridge</strong><div class="checkbox-grid bridge-plan-port-list">' + (portHtml || '<p class="hint">ابتدا پروفایل سخت‌افزار را تعریف و تأیید کنید.</p>') + '</div></div>' +
        '<label class="check-label"><input type="checkbox" data-field="l3-enabled"' + (l3.enabled ? ' checked' : '') + '> برای این Bridge یک شبکه IP مستقل بساز</label>' +
        '<div class="bridge-plan-grid' + (l3.enabled ? '' : ' hidden') + '" data-l3-fields>' +
          '<label>IP روتر و Prefix<input data-field="l3-ip" dir="ltr" value="' + escapeAttr(l3.ip) + '" placeholder="192.168.10.1/24"></label>' +
          '<label class="check-label"><input type="checkbox" data-field="l3-dhcp-enabled"' + (l3.dhcpEnabled ? ' checked' : '') + '> DHCP این شبکه فعال باشد</label>' +
          '<label>شروع محدوده DHCP<input data-field="l3-dhcp-start" dir="ltr" value="' + escapeAttr(l3.dhcpStart) + '" placeholder="192.168.10.100"></label>' +
          '<label>پایان محدوده DHCP<input data-field="l3-dhcp-end" dir="ltr" value="' + escapeAttr(l3.dhcpEnd) + '" placeholder="192.168.10.200"></label>' +
          '<label>Lease Time<input data-field="l3-lease" dir="ltr" value="' + escapeAttr(l3.lease) + '" placeholder="1d"></label>' +
        '</div>' +
        '<label class="check-label"><input type="radio" name="bridge-plan-management" value="bridge:' + escapeAttr(bridge.id) + '"' + (mgmt ? ' checked' : '') + '> این Bridge مسیر مدیریت روتر است</label>';
      bridgeBox.appendChild(card);
    });
    plan.standalone.forEach(function (port, index) {
      var card = document.createElement('article');
      card.className = 'bridge-plan-card';
      card.dataset.standaloneId = port.id;
      var options = ['<option value="">انتخاب پورت فیزیکی</option>'];
      names.forEach(function (name) {
        var isWan = wanNames.indexOf(name) !== -1;
        var member = !!used[name] && used[name] !== port.id;
        var selected = port.interface === name;
        options.push('<option value="' + escapeAttr(name) + '"' + (selected ? ' selected' : '') +
          ((isWan || (member && !selected)) ? ' disabled' : '') + '>' + escapeHtml(name + (isWan ? ' — WAN رزرو است' : (member && !selected ? ' — عضو Bridge است' : ''))) + '</option>');
      });
      var l3 = port.l3 || {};
      card.innerHTML =
        '<div class="bridge-plan-card-head"><h3>شبکه مستقل L3 ' + (index + 1) + '</h3><button type="button" class="btn btn-small btn-ghost" data-remove-standalone="' + escapeAttr(port.id) + '">حذف</button></div>' +
        '<div class="bridge-plan-grid">' +
          '<label>پورت فیزیکی خارج از Bridge<select data-field="interface">' + options.join('') + '</select></label>' +
          '<label>IP روتر و Prefix<input data-field="l3-ip" dir="ltr" value="' + escapeAttr(l3.ip) + '" placeholder="192.168.30.1/24"></label>' +
          '<label class="check-label"><input type="checkbox" data-field="l3-dhcp-enabled"' + (l3.dhcpEnabled ? ' checked' : '') + '> DHCP فعال باشد</label>' +
          '<label>شروع محدوده DHCP<input data-field="l3-dhcp-start" dir="ltr" value="' + escapeAttr(l3.dhcpStart) + '" placeholder="192.168.30.100"></label>' +
          '<label>پایان محدوده DHCP<input data-field="l3-dhcp-end" dir="ltr" value="' + escapeAttr(l3.dhcpEnd) + '" placeholder="192.168.30.200"></label>' +
          '<label>Lease Time<input data-field="l3-lease" dir="ltr" value="' + escapeAttr(l3.lease) + '" placeholder="1d"></label>' +
        '</div>' +
        '<p class="hint">این پورت عضو Bridge نیست؛ IP مستقیماً روی خود پورت فیزیکی ساخته می‌شود.</p>' +
        '<label class="check-label"><input type="radio" name="bridge-plan-management" value="port:' + escapeAttr(port.id) + '"' + (port.management ? ' checked' : '') + '> این پورت مسیر مدیریت روتر است</label>';
      standaloneBox.appendChild(card);
      if (port.interface) used[port.interface] = port.id;
    });
    if (!names.length) {
      var help = document.createElement('p');
      help.className = 'hint';
      help.textContent = 'ابتدا فهرست Interfaces را در Hardware Profile تعریف، تطبیق و تأیید کنید.';
      bridgeBox.insertBefore(help, bridgeBox.firstChild);
    }
    updateBridgePlanSummary();
  }

  function collectBridgePlanFromForm() {
    if (!Bridge || !state.cfg || !$('bridge-plan-enabled')) return;
    var plan = Bridge.normalizePlan(state.cfg.bridgePlan);
    plan.enabled = checked('bridge-plan-enabled');
    plan.managementConfirmed = checked('bridge-plan-confirmed');
    if (!plan.enabled) { state.cfg.bridgePlan = plan; return; }
    var selectedManagement = document.querySelector('input[name="bridge-plan-management"]:checked');
    var target = selectedManagement ? selectedManagement.value : '';
    plan.bridges = [];
    Array.prototype.forEach.call(document.querySelectorAll('#bridge-plan-bridges .bridge-plan-card'), function (card, index) {
      function field(name) { var el = card.querySelector('[data-field="' + name + '"]'); return el ? String(el.value || '').trim() : ''; }
      function flag(name) { var el = card.querySelector('[data-field="' + name + '"]'); return !!(el && el.checked); }
      var id = card.dataset.bridgeId || ('bridge-' + (index + 1));
      var management = target === 'bridge:' + id;
      plan.bridges.push({
        id: id, name: field('name'), protocolMode: field('protocolMode') || 'rstp',
        ports: Array.prototype.map.call(card.querySelectorAll('[data-field="port"]:checked'), function (cb) { return cb.value; }),
        l3: { enabled: flag('l3-enabled'), ip: field('l3-ip'), dhcpEnabled: flag('l3-dhcp-enabled'),
          dhcpStart: field('l3-dhcp-start'), dhcpEnd: field('l3-dhcp-end'), lease: field('l3-lease') || '1d' },
        management: management, managementConfirmed: management && plan.managementConfirmed
      });
    });
    plan.standalone = [];
    Array.prototype.forEach.call(document.querySelectorAll('#bridge-plan-standalone .bridge-plan-card'), function (card, index) {
      function field(name) { var el = card.querySelector('[data-field="' + name + '"]'); return el ? String(el.value || '').trim() : ''; }
      function flag(name) { var el = card.querySelector('[data-field="' + name + '"]'); return !!(el && el.checked); }
      var id = card.dataset.standaloneId || ('port-' + (index + 1));
      var management = target === 'port:' + id;
      plan.standalone.push({
        id: id, interface: field('interface'),
        l3: { enabled: true, ip: field('l3-ip'), dhcpEnabled: flag('l3-dhcp-enabled'),
          dhcpStart: field('l3-dhcp-start'), dhcpEnd: field('l3-dhcp-end'), lease: field('l3-lease') || '1d' },
        management: management, managementConfirmed: management && plan.managementConfirmed
      });
    });
    state.cfg.bridgePlan = plan;
  }

  function updateBridgePlanSummary() {
    var summary = $('bridge-plan-summary');
    if (!summary || !state.cfg || !state.cfg.bridgePlan) return;
    var plan = Bridge.normalizePlan(state.cfg.bridgePlan);
    var networks = Bridge.getNetworks({ bridgePlan: plan });
    summary.textContent = plan.enabled
      ? 'طرح فعال: ' + plan.bridges.length + ' Bridge، ' + plan.standalone.length +
        ' شبکه مستقل روی پورت و ' + networks.length + ' شبکه IP؛ مسیر مدیریت باید با اتصال واقعی تطبیق داده شود.'
      : 'Wizard مستقل Bridge غیرفعال است؛ تنظیمات فعلی LAN بدون تغییر استفاده می‌شود.';
  }

  function newBridgePlanEntry(kind) {
    collectConfig();
    var plan = Bridge.normalizePlan(state.cfg.bridgePlan);
    plan.enabled = true;
    if (kind === 'bridge') {
      var suffix = 1;
      while (plan.bridges.some(function (item) { return item.id === 'bridge-' + suffix || item.name === 'bridge' + suffix; })) suffix++;
      var name = 'bridge' + suffix;
      plan.bridges.push({ id: 'bridge-' + suffix, name: name, protocolMode: 'rstp', ports: [],
        l3: { enabled: false, ip: '192.168.' + (10 + suffix) + '.1/24', dhcpEnabled: false, dhcpStart: '', dhcpEnd: '', lease: '1d' },
        management: false, managementConfirmed: false });
    } else {
      var index = 1;
      while (plan.standalone.some(function (item) { return item.id === 'port-' + index; })) index++;
      plan.standalone.push({ id: 'port-' + index, interface: '',
        l3: { enabled: true, ip: '192.168.' + (30 + index) + '.1/24', dhcpEnabled: false, dhcpStart: '', dhcpEnd: '', lease: '1d' },
        management: false, managementConfirmed: false });
    }
    state.cfg.bridgePlan = plan;
    renderBridgePlanEditor();
    renderDhcpPlanEditor();
    onFormChanged();
  }

    function renderDhcpPlanEditor() {
    var serverBox = $('dhcp-plan-servers'), relayBox = $('dhcp-plan-relays');
    if (!serverBox || !relayBox || !DHCP || !state.cfg) return;
    state.cfg.dhcpPlan = DHCP.normalizePlan(state.cfg.dhcpPlan);
    var plan = state.cfg.dhcpPlan;
    setChecked('dhcp-plan-enabled', plan.enabled);
    var editor = $('dhcp-plan-editor');
    if (editor) { if (plan.enabled) show(editor); else hide(editor); }
    serverBox.innerHTML = '';
    relayBox.innerHTML = '';
    if (!plan.enabled) { updateDhcpPlanSummary(); return; }
    var networks = DHCP.getNetworks(state.cfg);
    var networkOptions = function (selected, used, owner) {
      return ['<option value="">انتخاب شبکه موجود</option>'].concat(networks.map(function (network) {
        var occupied = !!used[network.networkId] && network.networkId !== owner;
        return '<option value="' + escapeAttr(network.networkId) + '"' +
          (network.networkId === selected ? ' selected' : '') +
          (occupied && network.networkId !== selected ? ' disabled' : '') + '>' +
          escapeHtml(network.label + ' — ' + network.interface + ' — ' + network.subnet) +
          (occupied && network.networkId !== selected ? ' (استفاده‌شده)' : '') + '</option>';
      })).join('');
    };
    var usedNetworks = Object.create(null);
    plan.servers.forEach(function (server) { if (server.networkId) usedNetworks[server.networkId] = server.id; });
    plan.relays.forEach(function (relay) { if (relay.networkId) usedNetworks[relay.networkId] = relay.id; });
    plan.servers.forEach(function (server, index) {
      var card = document.createElement('article');
      card.className = 'dhcp-plan-card';
      card.dataset.dhcpServerId = server.id;
      var reservations = (server.reservations || []).map(function (reservation) {
        return '<div class="dhcp-reservation-row" data-reservation-id="' + escapeAttr(reservation.id) + '">' +
          '<label>IP ثابت<input data-field="reservation-address" dir="ltr" value="' + escapeAttr(reservation.address) + '" placeholder="192.168.1.20"></label>' +
          '<label>MAC Address<input data-field="reservation-mac" dir="ltr" value="' + escapeAttr(reservation.macAddress) + '" placeholder="AA:BB:CC:DD:EE:FF"></label>' +
          '<label>نام دستگاه<input data-field="reservation-host" dir="ltr" value="' + escapeAttr(reservation.hostName) + '" placeholder="printer-office"></label>' +
          '<label>توضیح<input data-field="reservation-comment" value="' + escapeAttr(reservation.comment) + '" placeholder="پرینتر واحد اداری"></label>' +
          '<button type="button" class="btn-remove" data-remove-reservation title="حذف رزرو">✕</button></div>';
      }).join('');
      card.innerHTML =
        '<div class="dhcp-plan-card-head"><h3>DHCP Server ' + (index + 1) + '</h3><button type="button" class="btn btn-small btn-ghost" data-remove-dhcp-server>حذف</button></div>' +
        '<div class="dhcp-plan-grid">' +
          '<label>شبکه‌ی موجود<select data-field="networkId" dir="ltr">' + networkOptions(server.networkId, usedNetworks, server.id) + '</select></label>' +
          '<label>نام DHCP Server<input data-field="name" dir="ltr" value="' + escapeAttr(server.name) + '" placeholder="dhcp-office"></label>' +
          '<label>نام IP Pool<input data-field="poolName" dir="ltr" value="' + escapeAttr(server.poolName) + '" placeholder="pool-office"></label>' +
          '<label>Lease Time<input data-field="leaseTime" dir="ltr" value="' + escapeAttr(server.leaseTime) + '" placeholder="1d"></label>' +
          '<label>Gateway ارسالی به کلاینت<input data-field="gateway" dir="ltr" value="' + escapeAttr(server.gateway) + '" placeholder="192.168.1.1"></label>' +
          '<label>DNSهای کلاینت (با کاما)<input data-field="dnsServers" dir="ltr" value="' + escapeAttr(server.dnsServers) + '" placeholder="1.1.1.1,8.8.8.8"></label>' +
          '<label>Domain (اختیاری)<input data-field="domain" dir="ltr" value="' + escapeAttr(server.domain) + '" placeholder="office.local"></label>' +
        '</div>' +
        '<label class="check-label"><input type="checkbox" data-field="pool-enabled"' + (server.pool.enabled ? ' checked' : '') + '> تخصیص خودکار از Pool فعال باشد</label>' +
        '<div class="dhcp-plan-grid' + (server.pool.enabled ? '' : ' hidden') + '" data-pool-fields>' +
          '<label>شروع Pool<input data-field="pool-start" dir="ltr" value="' + escapeAttr(server.pool.start) + '" placeholder="192.168.1.100"></label>' +
          '<label>پایان Pool<input data-field="pool-end" dir="ltr" value="' + escapeAttr(server.pool.end) + '" placeholder="192.168.1.200"></label>' +
        '</div>' +
        '<div class="dhcp-reservations-head"><strong>رزرو IP برای دستگاه‌های ثابت</strong><button type="button" class="btn btn-small" data-add-reservation>＋ رزرو دستگاه</button></div>' +
        '<div class="dhcp-reservations">' + (reservations || '<p class="hint">هنوز IP ثابتی رزرو نشده است.</p>') + '</div>' +
        '<p class="hint">IP رزرو باید خارج از Pool پویا باشد و MAC دستگاه یکتا و Unicast باشد. برای Static Only، تخصیص خودکار Pool را خاموش کنید و دست‌کم یک رزرو بسازید.</p>';
      serverBox.appendChild(card);
    });
    var usedRelays = Object.create(null);
    plan.relays.forEach(function (relay) { if (relay.networkId) usedRelays[relay.networkId] = relay.id; });
    plan.relays.forEach(function (relay, index) {
      var card = document.createElement('article');
      card.className = 'dhcp-plan-card';
      card.dataset.dhcpRelayId = relay.id;
      card.innerHTML =
        '<div class="dhcp-plan-card-head"><h3>DHCP Relay ' + (index + 1) + '</h3><button type="button" class="btn btn-small btn-ghost" data-remove-dhcp-relay>حذف</button></div>' +
        '<div class="dhcp-plan-grid">' +
          '<label>شبکه‌ی کلاینت‌ها<select data-field="networkId" dir="ltr">' + networkOptions(relay.networkId, usedNetworks, relay.id) + '</select></label>' +
          '<label>نام Relay<input data-field="name" dir="ltr" value="' + escapeAttr(relay.name) + '" placeholder="relay-branch"></label>' +
          '<label>DHCP Server بالادست (IPها با کاما)<input data-field="dhcpServers" dir="ltr" value="' + escapeAttr((relay.dhcpServers || []).join(',')) + '" placeholder="10.0.0.10"></label>' +
          '<label>Local Address (اختیاری)<input data-field="localAddress" dir="ltr" value="' + escapeAttr(relay.localAddress) + '" placeholder="192.168.20.1"></label>' +
        '</div>' +
        '<p class="hint">در صورت خالی‌بودن Local Address، RouterOS آن را از IPهای Interface انتخاب می‌کند.</p>';
      relayBox.appendChild(card);
    });
    if (!networks.length) {
      var empty = document.createElement('p');
      empty.className = 'hint';
      empty.textContent = 'ابتدا یک LAN، Bridge دارای IP یا VLAN معتبر بسازید؛ DHCP به شبکه‌ی ناموجود متصل نمی‌شود.';
      serverBox.insertBefore(empty, serverBox.firstChild);
    }
    updateDhcpPlanSummary();
  }

  function collectDhcpPlanFromForm() {
    if (!DHCP || !state.cfg || !$('dhcp-plan-enabled')) return;
    var plan = DHCP.normalizePlan(state.cfg.dhcpPlan);
    plan.enabled = checked('dhcp-plan-enabled');
    if (!plan.enabled) { state.cfg.dhcpPlan = plan; return; }
    plan.servers = [];
    Array.prototype.forEach.call(document.querySelectorAll('#dhcp-plan-servers .dhcp-plan-card'), function (card, index) {
      function field(name) { var el = card.querySelector('[data-field="' + name + '"]'); return el ? String(el.value || '').trim() : ''; }
      function flag(name) { var el = card.querySelector('[data-field="' + name + '"]'); return !!(el && el.checked); }
      var reservations = [];
      Array.prototype.forEach.call(card.querySelectorAll('.dhcp-reservation-row'), function (row, reservationIndex) {
        function rfield(name) { var el = row.querySelector('[data-field="' + name + '"]'); return el ? String(el.value || '').trim() : ''; }
        reservations.push({
          id: row.dataset.reservationId || ('reservation-' + (reservationIndex + 1)),
          address: rfield('reservation-address'), macAddress: rfield('reservation-mac'),
          hostName: rfield('reservation-host'), comment: rfield('reservation-comment')
        });
      });
      plan.servers.push({
        id: card.dataset.dhcpServerId || ('server-' + (index + 1)),
        networkId: field('networkId'), name: field('name'), poolName: field('poolName'),
        pool: { enabled: flag('pool-enabled'), start: field('pool-start'), end: field('pool-end') },
        leaseTime: field('leaseTime'), gateway: field('gateway'),
        dnsServers: field('dnsServers'), domain: field('domain'), reservations: reservations
      });
    });
    plan.relays = [];
    Array.prototype.forEach.call(document.querySelectorAll('#dhcp-plan-relays .dhcp-plan-card'), function (card, index) {
      function field(name) { var el = card.querySelector('[data-field="' + name + '"]'); return el ? String(el.value || '').trim() : ''; }
      plan.relays.push({
        id: card.dataset.dhcpRelayId || ('relay-' + (index + 1)),
        networkId: field('networkId'), name: field('name'),
        dhcpServers: field('dhcpServers'), localAddress: field('localAddress')
      });
    });
    state.cfg.dhcpPlan = plan;
  }

  function updateDhcpPlanSummary() {
    var summary = $('dhcp-plan-summary');
    if (!summary || !state.cfg || !state.cfg.dhcpPlan || !DHCP) return;
    var plan = DHCP.normalizePlan(state.cfg.dhcpPlan);
    summary.textContent = plan.enabled
      ? 'طرح فعال: ' + plan.servers.length + ' DHCP Server، ' + plan.relays.length +
        ' Relay و ' + plan.servers.reduce(function (count, server) { return count + (server.reservations || []).length; }, 0) +
        ' IP رزرو‌شده؛ تولید DHCP قدیمی برای جلوگیری از Server تکراری متوقف است.'
      : 'Wizard مستقل DHCP غیرفعال است؛ DHCP فعلی LAN/VLAN/Bridge بدون تغییر استفاده می‌شود.';
  }

  function addDhcpServer() {
    collectConfig();
    var plan = DHCP.normalizePlan(state.cfg.dhcpPlan);
    var networks = DHCP.getNetworks(state.cfg);
    var used = Object.create(null);
    plan.servers.forEach(function (server) { used[server.networkId] = true; });
    plan.relays.forEach(function (relay) { used[relay.networkId] = true; });
    var network = networks.filter(function (item) { return !used[item.networkId]; })[0];
    if (!network) { status('برای DHCP Server جدید، شبکه‌ی آزاد و دارای IP بسازید یا یکی از Serverهای موجود را حذف کنید.'); return; }
    plan.enabled = true;
    var index = plan.servers.length + 1;
    while (plan.servers.some(function (item) { return item.id === 'server-' + index; })) index++;
    var server = DHCP.createServer(network, index - 1, state.cfg);
    server.id = 'server-' + index;
    plan.servers.push(server);
    state.cfg.dhcpPlan = plan;
    setChecked('dhcp-plan-enabled', true);
    renderDhcpPlanEditor();
    onFormChanged();
  }

  function addDhcpRelay() {
    collectConfig();
    var plan = DHCP.normalizePlan(state.cfg.dhcpPlan);
    var networks = DHCP.getNetworks(state.cfg), used = Object.create(null);
    plan.servers.forEach(function (server) { used[server.networkId] = true; });
    plan.relays.forEach(function (relay) { used[relay.networkId] = true; });
    var network = networks.filter(function (item) { return !used[item.networkId]; })[0];
    if (!network) { status('برای DHCP Relay، شبکه‌ی آزاد و موجودی که DHCP Server محلی ندارد انتخاب کنید.'); return; }
    plan.enabled = true;
    var index = 1;
    while (plan.relays.some(function (item) { return item.id === 'relay-' + index; })) index++;
    var relay = DHCP.createRelay(network, index - 1);
    relay.id = 'relay-' + index;
    plan.relays.push(relay);
    state.cfg.dhcpPlan = plan;
    setChecked('dhcp-plan-enabled', true);
    renderDhcpPlanEditor();
    onFormChanged();
  }

    function renderVlanRows() {
    var box = $('vlans-container');
    if (!box) return;
    box.innerHTML = '';
    (state.cfg.vlans || []).forEach(function (v, i) {
      var row = document.createElement('div');
      row.className = 'dyn-row vlan-row';
      row.dataset.idx = i;
      row.innerHTML =
        '<span class="row-title">VLAN</span>' +
        '<label>شناسه <input class="v-id short" type="number" min="1" max="4094" value="' + (v.id || '') + '"></label>' +
        '<label>نام <input class="v-name short" dir="ltr" value="' + escapeAttr(v.name) + '"></label>' +
        '<label>زیرشبکه <input class="v-subnet mid" dir="ltr" value="' + escapeAttr(v.subnet) + '" placeholder="192.168.10.0/24"></label>' +
        '<label>IP روتر <input class="v-gateway mid" dir="ltr" value="' + escapeAttr(v.gateway) + '" placeholder="192.168.10.1"></label>' +
        '<label><input type="checkbox" class="v-dhcp"' + (v.dhcpEnabled ? ' checked' : '') + '> DHCP</label>' +
        '<label>رنج از <input class="v-start mid" dir="ltr" value="' + escapeAttr(v.dhcpStart) + '"></label>' +
        '<label>تا <input class="v-end mid" dir="ltr" value="' + escapeAttr(v.dhcpEnd) + '"></label>' +
        '<button type="button" class="btn-remove" title="حذف">✕</button>';
      box.appendChild(row);
    });
  }

  function renderPortRows() {
    var box = $('ports-container');
    if (!box) return;
    box.innerHTML = '';
    (state.cfg.ports || []).forEach(function (p, i) {
      var row = document.createElement('div');
      row.className = 'dyn-row port-row';
      row.dataset.idx = i;

      var taggedBox = (state.cfg.vlans || []).map(function (v) {
        var on = (p.tagged || []).map(Number).indexOf(Number(v.id)) !== -1;
        return '<label><input type="checkbox" class="p-tag" value="' + v.id + '"' + (on ? ' checked' : '') + '> ' + v.id + '</label>';
      }).join('');

      var untaggedOpts = '<option value="">—</option>' + (state.cfg.vlans || []).map(function (v) {
        return '<option value="' + v.id + '"' + (Number(p.untagged) === Number(v.id) ? ' selected' : '') + '>VLAN ' + v.id + ' (' + escapeAttr(v.name) + ')</option>';
      }).join('');

      row.innerHTML =
        '<span class="row-title">پورت</span>' +
        '<select class="p-iface mid" dir="ltr">' + interfaceOptionsHtml(p.interface, ['ethernet', 'sfp', 'wireless']) + '</select>' +
        '<label><input type="checkbox" class="p-trunk"' + (p.isTrunk ? ' checked' : '') + '> Trunk</label>' +
        '<label><input type="checkbox" class="p-access"' + (p.isAccess ? ' checked' : '') + '> دسترسی</label>' +
        '<div class="tagged-box"><span>تگ‌دار:</span>' + taggedBox + '</div>' +
        '<label>بدون تگ: <select class="p-untagged">' + untaggedOpts + '</select></label>' +
        '<button type="button" class="btn-remove" title="حذف">✕</button>';
      box.appendChild(row);
    });
  }

  function renderHsUserRows() {
    var box = $('hs-users-container');
    if (!box) return;
    box.innerHTML = '';
    (state.cfg.hotspot.users || []).forEach(function (u, i) {
      var row = document.createElement('div');
      row.className = 'dyn-row hs-user-row';
      row.dataset.idx = i;
      row.innerHTML =
        '<span class="row-title">کاربر</span>' +
        '<label>نام کاربری <input class="u-name short" dir="ltr" value="' + escapeAttr(u.name) + '"></label>' +
        '<label>پروفایل <input class="u-profile short" dir="ltr" value="' + escapeAttr(u.profile) + '"></label>' +
        '<label>محدودیت سرعت <input class="u-rate short" dir="ltr" placeholder="2M/2M" value="' + escapeAttr(u.rateLimit) + '"></label>' +
        '<label>توضیح <input class="u-comment mid" value="' + escapeAttr(u.comment) + '"></label>' +
        '<button type="button" class="btn-remove" title="حذف">✕</button>';
      box.appendChild(row);
    });
  }

  function renderPfRows() {
    var box = $('pf-container');
    if (!box) return;
    box.innerHTML = '';
    ((state.cfg.extras && state.cfg.extras.portForward && state.cfg.extras.portForward.rules) || []).forEach(function (r, i) {
      var row = document.createElement('div');
      row.className = 'dyn-row pf-row';
      row.dataset.idx = i;
      var protoOpts = ['tcp', 'udp', 'tcp,udp'].map(function (p) {
        var lbl = p === 'tcp,udp' ? 'هر دو (TCP+UDP)' : p.toUpperCase();
        return '<option value="' + p + '"' + (r.protocol === p ? ' selected' : '') + '>' + lbl + '</option>';
      }).join('');
      row.innerHTML =
        '<span class="row-title">قاعده</span>' +
        '<label>نام <input class="pf-name short" value="' + escapeAttr(r.name) + '" placeholder="DVR"></label>' +
        '<label>پروتکل <select class="pf-proto">' + protoOpts + '</select></label>' +
        '<label>پورت خارجی <input class="pf-dst short" dir="ltr" value="' + escapeAttr(r.dstPort) + '" placeholder="8008"></label>' +
        '<label>آدرس داخلی <input class="pf-ip mid" dir="ltr" value="' + escapeAttr(r.toIp) + '" placeholder="192.168.1.100"></label>' +
        '<label>پورت داخلی <input class="pf-toport short" dir="ltr" value="' + escapeAttr(r.toPort) + '" placeholder="80"></label>' +
        '<button type="button" class="btn-remove" title="حذف">✕</button>';
      box.appendChild(row);
    });
  }

  function escapeAttr(s) {
    return String(s === undefined || s === null ? '' : s)
      .replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  }

  function updateGuestOptions() {
    var sel = $('guest-vlan');
    if (!sel) return;
    var current = sel.value;
    sel.innerHTML = '';
    var availableVlans = state.cfg.vlans || [];
    var staffVlan = availableVlans.filter(function (v) { return v && v.name === 'staff'; })[0] ||
      availableVlans.filter(function (v) { return v && v.name !== 'guest' && v.name !== 'cameras'; })[0];
    availableVlans.filter(function (v) {
      return v && v.name !== 'cameras' && (!staffVlan || Number(v.id) !== Number(staffVlan.id));
    }).forEach(function (v) {
      var opt = document.createElement('option');
      opt.value = v.id;
      opt.textContent = 'VLAN ' + v.id + ' — ' + v.name;
      sel.appendChild(opt);
    });
    if (current) sel.value = current;
    if (state.cfg.guest && state.cfg.guest.vlanId) sel.value = String(state.cfg.guest.vlanId);
    if (!sel.value && sel.options.length) sel.selectedIndex = 0;
  }

  function updateMode() {
    state.level = state.mode === 'pro' ? 'advanced' : 'simple';
    var hidePro = state.mode === 'simple' || state.cfg.scenario === 'beginner';
    document.body.classList.toggle('mode-simple', state.mode === 'simple');
    document.body.classList.toggle('mode-pro', state.mode === 'pro');
    document.body.classList.toggle('hide-pro', hidePro);
    if (state.cfg) { state.cfg.profile = state.profile; state.cfg.level = state.level; }
    S.saveSettings({ mode: state.mode, level: state.level, profile: state.profile, routerosVersion: state.cfg.routerosVersion });
  }

  function escapeHtml(value) {
    return String(value === undefined || value === null ? '' : value).replace(/[&<>\"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '\"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function renderMultiWanRows(plan) {
    var container = $('multiwan-rows');
    if (!container) return;
    var rows = plan && Array.isArray(plan.connections) ? plan.connections : [];
    container.innerHTML = '';
    rows.forEach(function (wan, index) {
      wan = wan || {};
      var row = document.createElement('div');
      row.className = 'multiwan-row';
      row.dataset.index = String(index);
      row.innerHTML = '<div class="multiwan-row-heading"><strong>WAN ' + (index + 1) + '</strong>' +
        '<button type="button" class="btn btn-small btn-ghost multiwan-remove" data-index="' + index + '"' + (rows.length <= 2 ? ' disabled' : '') + '>حذف</button></div>' +
        '<div class="form-grid">' +
        '<div class="form-row"><label>اینترفیس فیزیکی</label><select data-field="interface" dir="ltr">' + interfaceOptionsHtml(wan.interface) + '</select></div>' +
        '<div class="form-row"><label>نام منطقی WAN</label><input data-field="name" dir="ltr" value="' + escapeHtml(wan.name) + '"></div>' +
        '<div class="form-row"><label>نوع اتصال</label><select data-field="type"><option value="dhcp"' + (wan.type === 'dhcp' ? ' selected' : '') + '>DHCP</option><option value="static"' + (wan.type === 'static' ? ' selected' : '') + '>Static</option><option value="pppoe"' + (wan.type === 'pppoe' ? ' selected' : '') + '>PPPoE</option></select></div>' +
        '<div class="form-row"><label>اولویت (۱ = اصلی)</label><input data-field="priority" type="number" min="1" max="4" value="' + escapeHtml(wan.priority) + '"></div>' +
        '<div class="form-row"><label>مقصد بررسی سلامت (IPv4)</label><input data-field="checkTarget" dir="ltr" value="' + escapeHtml(wan.checkTarget) + '"></div>' +
        '<div class="form-row"><label>IP ثابت با Prefix</label><input data-field="ip" dir="ltr" value="' + escapeHtml(wan.ip) + '" placeholder="203.0.113.2/24"></div>' +
        '<div class="form-row"><label>Gateway ثابت</label><input data-field="gateway" dir="ltr" value="' + escapeHtml(wan.gateway) + '" placeholder="203.0.113.1"></div>' +
        '<div class="form-row"><label>نام کاربری PPPoE</label><input data-field="pppoeUser" dir="ltr" value="' + escapeHtml(wan.pppoeUser) + '"></div>' +
        '<div class="form-row"><label>نام سرویس PPPoE (اختیاری)</label><input data-field="pppoeService" dir="ltr" value="' + escapeHtml(wan.pppoeService) + '"></div>' +
        '<div class="form-row"><label class="check-label"><input data-field="usePeerDns" type="checkbox"' + (wan.usePeerDns !== false ? ' checked' : '') + '> دریافت DNS از این WAN</label></div>' +
        '</div>';
      container.appendChild(row);
    });
    $('multiwan-add').disabled = rows.length >= 4;
  }

  function updateMultiWanVisibility() {
    var enabled = checked('multiwan-enabled');
    var single = $('wan-single-fields'), multi = $('multiwan-fields');
    if (single) single.classList.toggle('hidden', enabled);
    if (multi) multi.classList.toggle('hidden', !enabled);
  }

  function renderWanInterfaceOptions() {
    var select = $('wan-interface');
    if (!select) return;
    var current = state.cfg && state.cfg.wan ? String(state.cfg.wan.interface || '') : String(select.value || '');
    var profile = state.cfg && state.cfg.hardware;
    var interfaces = profile && Array.isArray(profile.interfaces) ? profile.interfaces.filter(function (item) {
      return item && item.enabled !== false && item.name && H.isValidName(item.name);
    }) : [];
    select.innerHTML = '';
    var placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = 'انتخاب رابط فعال از پروفایل سخت‌افزار';
    select.appendChild(placeholder);
    var found = false;
    interfaces.forEach(function (item) {
      var option = document.createElement('option');
      option.value = item.name;
      var kind = item.type === 'lte' ? 'LTE' : item.type === 'wireless' ? 'Wireless' : item.type === 'sfp' ? 'SFP' : 'Ethernet';
      option.textContent = item.name + ' · ' + kind;
      if (item.name === current) found = true;
      select.appendChild(option);
    });
    if (current && !found) {
      var missing = document.createElement('option');
      missing.value = current;
      missing.textContent = current + ' · خارج از فهرست فعال';
      missing.disabled = true;
      select.appendChild(missing);
    }
    select.value = current && found ? current : '';
  }

  function updateWanFields() {
    var topology = document.querySelector('input[name="wan-topology"]:checked');
    var mode = topology ? topology.value : 'router';
    var w = state.cfg && state.cfg.wan ? state.cfg.wan : {};
    var medium = Wan ? Wan.inferMedium(w, state.cfg && state.cfg.hardware) : (w.medium || 'ethernet');
    var router = mode === 'router' && medium === 'ethernet';
    var box = $('wan-router-fields');
    document.body.classList.toggle('wan-router-mode', router);
    if (box) { if (router) show(box); else hide(box); }

    var forceDhcp = router || medium === 'lte';
    Array.prototype.forEach.call(document.querySelectorAll('input[name="wan-type"]'), function (item) {
      item.disabled = forceDhcp && item.value !== 'dhcp';
    });
    if (forceDhcp) $('wan-type-dhcp').checked = true;
    var selectedType = document.querySelector('input[name="wan-type"]:checked');
    var type = selectedType ? selectedType.value : 'dhcp';
    var staticBox = $('wan-static-fields'), pppoeBox = $('wan-pppoe-fields');
    if (type === 'static' && !forceDhcp) show(staticBox); else hide(staticBox);
    if (pppoeBox && type === 'pppoe' && !forceDhcp) show(pppoeBox); else hide(pppoeBox);
    var diagnosis = $('wan-type-diagnosis');
    if (diagnosis) { if (type === 'unknown') show(diagnosis); else hide(diagnosis); }

    var vlanFields = $('wan-vlan-fields');
    if (vlanFields) { if (medium === 'ethernet' && mode !== 'router') show(vlanFields); else hide(vlanFields); }
    var vlanDetail = $('wan-vlan-detail');
    if (vlanDetail) { if (checked('wan-vlan-enabled')) show(vlanDetail); else hide(vlanDetail); }
    var lteFields = $('wan-lte-fields'), wifiFields = $('wan-wireless-fields');
    if (lteFields) { if (medium === 'lte') show(lteFields); else hide(lteFields); }
    if (wifiFields) { if (medium === 'wireless') show(wifiFields); else hide(wifiFields); }
    var networkApn = $('wan-lte-network-apn');
    if (networkApn) {
      networkApn.disabled = String($('sel-version').value) !== '7';
      if (networkApn.disabled) networkApn.checked = false;
    }

    var summary = $('wan-medium-summary');
    if (summary) {
      var labels = { ethernet: 'Ethernet / SFP — اتصال کابلی', lte: 'LTE — مودم سیم‌کارتی داخلی', wireless: 'Wireless — اتصال Wi‑Fi در حالت Station' };
      summary.textContent = labels[medium] || 'نوع رابط مشخص نیست.';
    }
    var rec = $('wan-router-recommendation');
    if (rec && state.cfg && state.cfg.lan) rec.textContent = 'پیشنهاد: WAN از مودم IP می‌گیرد؛ شبکه داخلی برای جلوگیری از تداخل با مودم روی ' + (state.cfg.lan.ip || '192.168.2.1/24') + ' تنظیم می‌شود.';
    var typeHelp = $('wan-type-help');
    if (typeHelp) typeHelp.textContent = forceDhcp ? (medium === 'lte' ? 'رابط LTE از APN اپراتور آدرس می‌گیرد؛ DHCP Client جداگانه ساخته نمی‌شود.' : 'مودم Router است؛ MikroTik باید آدرس را به‌صورت خودکار دریافت کند.') :
      type === 'pppoe' ? 'نام کاربری لازم است؛ رمز را پس از تولید در WinBox وارد کنید.' :
      type === 'static' ? 'IP/CIDR و Gateway باید از اپراتور دریافت شده و در یک زیرشبکه باشند.' :
      type === 'unknown' ? 'تا زمان تشخیص نوع اتصال، تولید خروجی متوقف می‌ماند.' :
      'اگر اطلاعات Static یا PPPoE ندارید، معمولاً DHCP انتخاب مناسبی است.';

    var dhcpOn = checked('lan-dhcp-enabled');
    var dhcpBox = $('lan-dhcp-fields');
    if (dhcpBox) { if (dhcpOn) show(dhcpBox); else hide(dhcpBox); }
  }

  function updateExtrasFields() {
    var pairs = [
      ['pf-enabled', 'pf-fields'],
      ['sec-enabled', 'sec-fields'],
      ['bw-enabled', 'bw-fields'],
    ];
    pairs.forEach(function (p) {
      var body = $(p[1]);
      if (body) { if (checked(p[0])) show(body); else hide(body); }
    });
    var pcqBox = $('bw-pcq-fields');
    if (pcqBox) {
      var bm = document.querySelector('input[name="bw-mode"]:checked');
      if (bm && bm.value === 'pcq') show(pcqBox); else hide(pcqBox);
    }
  }


  /* -------------------- باطل‌کردن خروجی VPN قدیمی -------------------- */
  var VPN_OUTPUT_MAP = {
    'wireguard-pair-tool': { state: 'vpnPairGenerated', output: 'wg-pair-output', status: 'wg-pair-status' },
    'wireguard-roadwarrior-tool': { state: 'vpnRoadWarriorGenerated', output: 'wg-rw-output', status: 'wg-rw-status' },
    'ipsec-ikev2-tool': { state: 'ipsecGenerated', output: 'ipsec-output', status: 'ipsec-status' },
    'ipsec-roadwarrior-tool': { state: 'ipsecRoadWarriorGenerated', output: 'ipsec-rw-output', status: 'ipsec-rw-status' },
    'pptp-legacy-tool': { state: 'pptpGenerated', output: 'pptp-output', status: 'pptp-status' }
  };

  function invalidateVpnPanel(panelId) {
    var config = VPN_OUTPUT_MAP[panelId];
    if (!config) return;
    var output = $(config.output);
    var hadOutput = !!state[config.state] || !!(output && !output.classList.contains('hidden'));
    if (!hadOutput) return;
    state[config.state] = null;
    hide(output);
    var statusBox = $(config.status);
    if (statusBox) {
      statusBox.textContent = 'اطلاعات این سناریو تغییر کرده است؛ خروجی قبلی باطل شد. برای دریافت فایل به‌روز، دوباره اعتبارسنجی و تولید را اجرا کنید.';
      show(statusBox);
    }
  }

  /* ---------------------- ذخیره‌سازی فضای کاری VPN ---------------------- */
  var VPN_WORKSPACE_PANELS = [
    'wireguard-pair-tool', 'wireguard-roadwarrior-tool',
    'ipsec-ikev2-tool', 'ipsec-roadwarrior-tool', 'pptp-legacy-tool'
  ];

  function collectVpnWorkspace() {
    var workspace = { fields: {}, selection: {} };
    VPN_WORKSPACE_PANELS.forEach(function (panelId) {
      var panel = $(panelId);
      if (!panel) return;
      Array.prototype.forEach.call(panel.querySelectorAll('input, select, textarea'), function (field) {
        if (!field.id || field.readOnly || field.disabled ||
            ['button', 'submit', 'reset', 'file', 'password'].indexOf(field.type) !== -1) return;
        workspace.fields[field.id] = field.type === 'checkbox' ? field.checked : field.value;
      });
    });
    var goal = $('vpn-goal'), protocol = $('vpn-protocol'), version = $('vpn-version');
    if (goal && protocol && version) {
      workspace.selection = {
        goal: goal.value, protocol: protocol.value, version: version.value,
        level: document.querySelector('#vpn-unified-wizard [data-vpn-level].selected') ?
          document.querySelector('#vpn-unified-wizard [data-vpn-level].selected').getAttribute('data-vpn-level') : 'simple'
      };
    }
    return workspace;
  }

  function applyVpnWorkspace(workspace) {
    if (!workspace || typeof workspace !== 'object') {
      VPN_WORKSPACE_PANELS.forEach(function (panelId) {
        var panel = $(panelId);
        if (!panel) return;
        Array.prototype.forEach.call(panel.querySelectorAll('input, select, textarea'), function (field) {
          if (!field.id || field.readOnly || field.disabled ||
              ['button', 'submit', 'reset', 'file', 'password'].indexOf(field.type) !== -1) return;
          if (field.type === 'checkbox') field.checked = field.defaultChecked;
          else if (field.tagName === 'SELECT') {
            var selected = Array.prototype.filter.call(field.options, function (option) { return option.defaultSelected; })[0];
            field.value = selected ? selected.value : (field.options.length ? field.options[0].value : '');
          } else field.value = field.defaultValue || '';
        });
      });
      window.MikroTikVpnWizardInitialState = { goal: 'branch', protocol: 'wireguard', version: '7', level: 'simple' };
      if (typeof window.MikroTikVpnWizardApplySelection === 'function') {
        window.MikroTikVpnWizardApplySelection(window.MikroTikVpnWizardInitialState);
      }
      return;
    }
    var fields = workspace.fields || {};
    Object.keys(fields).forEach(function (id) {
      var field = $(id);
      if (!field || field.readOnly || field.disabled) return;
      if (field.type === 'checkbox') field.checked = fields[id] === true;
      else if (typeof fields[id] === 'string' || typeof fields[id] === 'number') field.value = String(fields[id]);
    });
    window.MikroTikVpnWizardInitialState = workspace.selection || {};
    if (typeof window.MikroTikVpnWizardApplySelection === 'function') {
      window.MikroTikVpnWizardApplySelection(workspace.selection || {});
    }
  }

  /* ------------------------- خواندن فرم به cfg --------------------------- */

  function collectConfig() {
    collectHardwareFromForm();
    var cfg = state.cfg;
    cfg.routerosVersion = $('sel-version').value;
    cfg.identity = val('identity');

    cfg.wan.interface = val('wan-interface');
    cfg.wan.name = val('wan-name');
    var topology = document.querySelector('input[name="wan-topology"]:checked');
    cfg.wan.connectionMode = topology ? topology.value : (cfg.wan.connectionMode || 'router');
    cfg.wan.modemIp = val('wan-modem-ip') || '192.168.1.1';
    cfg.wan.modemPrefix = Number(val('wan-modem-prefix') || cfg.wan.modemPrefix || 24);
    var wt = document.querySelector('input[name="wan-type"]:checked');
    cfg.wan.type = wt ? wt.value : 'dhcp';
    cfg.wan.ip = val('wan-ip');
    cfg.wan.gateway = val('wan-gateway');
    cfg.wan.usePeerDns = checked('wan-peer-dns');
    cfg.wan.pppoeUser = val('wan-pppoe-user');
    cfg.wan.pppoeService = val('wan-pppoe-service');
    cfg.wan.medium = Wan ? Wan.inferMedium({ interface: cfg.wan.interface, medium: cfg.wan.medium }, cfg.hardware) : (cfg.wan.medium || 'ethernet');
    cfg.wan.routeDistance = Number(val('wan-route-distance') || cfg.wan.routeDistance || 1);
    cfg.wan.vlan = { enabled: checked('wan-vlan-enabled'), id: Number(val('wan-vlan-id') || 100), name: val('wan-vlan-name') || 'wan-vlan' };
    cfg.wan.lte = { apn: val('wan-lte-apn'), allowRoaming: checked('wan-lte-roaming'), useNetworkApn: checked('wan-lte-network-apn') };
    cfg.wan.wireless = { driver: val('wan-wireless-driver') || 'legacy', ssid: val('wan-wireless-ssid'), security: val('wan-wireless-security') || 'wpa2-psk' };

    var multiEnabled = checked('multiwan-enabled');
    var multiPlan = state.cfg.multiWan || window.MikroTikMultiWan.defaultPlan();
    multiPlan.enabled = multiEnabled;
    multiPlan.mode = 'failover';
    multiPlan.healthCheck = { method: 'ping', interval: val('multiwan-interval') || '10s', timeout: val('multiwan-timeout') || '1s' };
    multiPlan.connections = [];
    Array.prototype.forEach.call(document.querySelectorAll('#multiwan-rows .multiwan-row'), function (row) {
      function field(name) { var el = row.querySelector('[data-field="' + name + '"]'); return el ? el.value.trim() : ''; }
      var peer = row.querySelector('[data-field="usePeerDns"]');
      multiPlan.connections.push({
        id: 'wan' + (multiPlan.connections.length + 1), interface: field('interface'), name: field('name'),
        type: field('type'), priority: Number(field('priority')), checkTarget: field('checkTarget'),
        ip: field('ip'), gateway: field('gateway'), pppoeUser: field('pppoeUser'), pppoeService: field('pppoeService'),
        usePeerDns: !!(peer && peer.checked)
      });
    });
    cfg.multiWan = multiPlan;
    if (multiEnabled && multiPlan.connections.length) {
      var primary = multiPlan.connections.filter(function (w) { return Number(w.priority) === 1; })[0] || multiPlan.connections[0];
      cfg.wan.interface = primary.interface; cfg.wan.name = primary.name; cfg.wan.type = primary.type;
      cfg.wan.ip = primary.ip; cfg.wan.gateway = primary.gateway; cfg.wan.pppoeUser = primary.pppoeUser;
      cfg.wan.pppoeService = primary.pppoeService; cfg.wan.usePeerDns = primary.usePeerDns;
      cfg.wan.connectionMode = 'bridge'; // Multi-WAN does not use the legacy single-modem topology wizard.
    }

    cfg.lan.name = val('lan-name');
    cfg.lan.ip = val('lan-ip');
    cfg.lan.dhcpEnabled = checked('lan-dhcp-enabled');
    cfg.lan.dhcpStart = val('lan-dhcp-start');
    cfg.lan.dhcpEnd = val('lan-dhcp-end');
    cfg.lan.lease = val('lan-lease') || '1d';
    var layout = document.querySelector('input[name="lan-layout"]:checked');
    var vlanMethod = document.querySelector('input[name="lan-vlan-method"]:checked');
    cfg.lan.networkPlan = {
      layout: layout ? layout.value : 'single',
      guest: checked('lan-segment-guest'),
      cameras: checked('lan-segment-cameras'),
      managedSwitch: !!(vlanMethod && vlanMethod.value === 'managed'),
      nvrIp: val('lan-nvr-ip'),
      nvrRestrictPorts: checked('lan-nvr-restrict-ports'),
      nvrTcpPorts: val('lan-nvr-tcp-ports'),
      nvrUdpPorts: val('lan-nvr-udp-ports'),
      cameraInternet: checked('lan-camera-internet')
    };
    cfg.lan.ports = [];
    Array.prototype.forEach.call(document.querySelectorAll('#lan-ports input[type=checkbox]:checked'), function (cb) {
      cfg.lan.ports.push(cb.value);
    });

    cfg.dns.servers = val('dns-servers');
    cfg.dns.allowRemote = checked('dns-allow-remote');
    cfg.nat.masquerade = checked('nat-masquerade');

    cfg.bridge.name = val('bridge-name') || 'bridge1';
    collectBridgePlanFromForm();

    // VLANها از ردیف‌های پویا
    cfg.vlans = [];
    Array.prototype.forEach.call(document.querySelectorAll('#vlans-container .vlan-row'), function (row) {
      cfg.vlans.push({
        id: Number(row.querySelector('.v-id').value) || 0,
        name: row.querySelector('.v-name').value.trim(),
        subnet: row.querySelector('.v-subnet').value.trim(),
        gateway: row.querySelector('.v-gateway').value.trim(),
        dhcpEnabled: row.querySelector('.v-dhcp').checked,
        dhcpStart: row.querySelector('.v-start').value.trim(),
        dhcpEnd: row.querySelector('.v-end').value.trim(),
        lease: '1d',
      });
    });

    // پورت‌ها
    cfg.ports = [];
    Array.prototype.forEach.call(document.querySelectorAll('#ports-container .port-row'), function (row) {
      var tagged = [];
      Array.prototype.forEach.call(row.querySelectorAll('.p-tag:checked'), function (cb) {
        tagged.push(Number(cb.value));
      });
      var uv = row.querySelector('.p-untagged').value;
      cfg.ports.push({
        interface: row.querySelector('.p-iface').value.trim(),
        isTrunk: row.querySelector('.p-trunk').checked,
        isAccess: row.querySelector('.p-access').checked,
        tagged: tagged,
        untagged: uv === '' ? null : Number(uv),
      });
    });

    collectDhcpPlanFromForm();

    // مهمان
    cfg.features = cfg.features || {};
    cfg.features.guest = checked('feature-guest'); cfg.features.hotspot = checked('feature-hotspot');
    if (cfg.features.guest || cfg.scenario === 'vlan-guest') {
      var gv = $('guest-vlan').value;
      cfg.guest = { enabled: true, vlanId: gv === '' ? null : Number(gv) };
    }

    // هات‌اسپات
    if (cfg.features.hotspot || cfg.scenario === 'hotspot') {
      cfg.hotspot.interface = val('hs-interface');
      cfg.hotspot.network = val('hs-network');
      cfg.hotspot.gateway = val('hs-gateway');
      cfg.hotspot.poolStart = val('hs-pool-start');
      cfg.hotspot.poolEnd = val('hs-pool-end');
      cfg.hotspot.lease = val('hs-lease') || '1h';
      cfg.hotspot.dnsName = val('hs-dns-name');
      cfg.hotspot.profileName = val('hs-profile') || 'hsprof1';
      cfg.hotspot.serverName = val('hs-server') || 'hotspot1';
      cfg.hotspot.idleTimeout = val('hs-idle') || '5m';
      cfg.hotspot.addressesPerMac = Number(val('hs-per-mac')) || 2;
      cfg.hotspot.walledGarden = val('hs-garden').split(/\n+/).map(function (s) { return s.trim(); }).filter(Boolean);
      cfg.hotspot.users = [];
      Array.prototype.forEach.call(document.querySelectorAll('#hs-users-container .hs-user-row'), function (row) {
        cfg.hotspot.users.push({
          name: row.querySelector('.u-name').value.trim(),
          profile: row.querySelector('.u-profile').value.trim(),
          rateLimit: row.querySelector('.u-rate').value.trim(),
          comment: row.querySelector('.u-comment').value.trim(),
        });
      });
    }

    // امکانات بیشتر (اختیاری)
    var pfRules = [];
    Array.prototype.forEach.call(document.querySelectorAll('#pf-container .pf-row'), function (row) {
      pfRules.push({
        name: row.querySelector('.pf-name').value.trim(),
        protocol: row.querySelector('.pf-proto').value,
        dstPort: row.querySelector('.pf-dst').value.trim(),
        toIp: row.querySelector('.pf-ip').value.trim(),
        toPort: row.querySelector('.pf-toport').value.trim(),
      });
    });
    var bwMode = document.querySelector('input[name="bw-mode"]:checked');
    cfg.system = { ntp: { enabled: checked('ntp-enabled'), primary: val('ntp-primary'), secondary: val('ntp-secondary') }, adminUser: { enabled: checked('admin-enabled'), name: val('admin-username') } };
    cfg.extras = {
      portForward: { enabled: checked('feature-portforward') || checked('pf-enabled'), hairpin: checked('pf-hairpin'), rules: pfRules },
      security: { enabled: checked('feature-security') || checked('sec-enabled'), allowIcmp: checked('sec-icmp'), ipv6Enabled: checked('sec-ipv6-enabled') },
      bandwidth: {
        enabled: checked('feature-bandwidth') || checked('bw-enabled'),
        mode: bwMode ? bwMode.value : 'pcq',
        downRate: val('bw-down'),
        upRate: val('bw-up'),
        perUserDown: val('bw-user-down'),
        perUserUp: val('bw-user-up'),
      },
    };

    if ($('vpn-goal') && $('vpn-protocol') && $('vpn-version')) cfg.vpnWorkspace = collectVpnWorkspace();
    if (PM) { state.cfg = PM.normalize(cfg); cfg = state.cfg; }
    state.generated = null; // هر تغییری خروجی قبلی را باطل می‌کند
    return cfg;
  }

  /* ------------------------- نوشتن cfg در فرم ---------------------------- */

  function applyConfig(cfg) {
    state.cfg = PM ? PM.normalize(cfg) : T.clone(cfg);
    if (!state.cfg.hardware && H) state.cfg.hardware = H.inferFromConfig(state.cfg);
    if (!state.cfg.scenario) state.cfg.scenario = 'basic';
    if (Bridge) state.cfg.bridgePlan = Bridge.normalizePlan(state.cfg.bridgePlan);
    if (DHCP) state.cfg.dhcpPlan = DHCP.normalizePlan(state.cfg.dhcpPlan);
    renderHardwareProfile();
    renderInterfaceDatalist();
    renderWanInterfaceOptions();
    if (Wan) state.cfg.wan.medium = Wan.inferMedium(state.cfg.wan, state.cfg.hardware);
    if (state.cfg.wan.medium !== 'ethernet' && state.cfg.wan.connectionMode === 'router') state.cfg.wan.connectionMode = 'bridge';
    var onboarding = A.resolveOnboarding(state.cfg, { profile: state.profile, level: state.level, mode: state.mode });
    state.profile = onboarding.profile;
    state.level = onboarding.level;
    state.cfg.profile = onboarding.profile;
    state.cfg.level = onboarding.level;
    state.mode = onboarding.level === 'advanced' ? 'pro' : 'simple';
    // هماهنگ‌سازی انتخاب VLAN با سناریوی بارگذاری‌شده (هات‌اسپات مستقل است و تغییری نمی‌دهد)
    if (state.cfg.scenario === 'vlan' || state.cfg.scenario === 'vlan-guest') state.needVlan = true;
    else if (state.cfg.scenario === 'basic' || state.cfg.scenario === 'beginner') state.needVlan = false;

    setVal('sel-version', state.cfg.routerosVersion || '7');
    setVal('identity', state.cfg.identity);
    setVal('wan-interface', state.cfg.wan.interface);
    renderWanInterfaceOptions();
    setVal('wan-name', state.cfg.wan.name);
    state.cfg.wan.vlan = Object.assign({ enabled: false, id: 100, name: 'wan-vlan' }, state.cfg.wan.vlan || {});
    state.cfg.wan.lte = Object.assign({ apn: '', allowRoaming: false, useNetworkApn: true }, state.cfg.wan.lte || {});
    state.cfg.wan.wireless = Object.assign({ driver: 'legacy', ssid: '', security: 'wpa2-psk' }, state.cfg.wan.wireless || {});
    var topology = state.cfg.wan.connectionMode || (state.cfg.wan.type === 'dhcp' ? 'router' : 'bridge');
    var topologyRadio = document.querySelector('input[name="wan-topology"][value="' + topology + '"]');
    if (topologyRadio) topologyRadio.checked = true;
    setVal('wan-modem-ip', state.cfg.wan.modemIp || '192.168.1.1');
    setVal('wan-modem-prefix', state.cfg.wan.modemPrefix || 24);
    if (state.cfg.wan.type === 'static') { $('wan-type-static').checked = true; }
    else if (state.cfg.wan.type === 'pppoe') { $('wan-type-pppoe').checked = true; }
    else if (state.cfg.wan.type === 'unknown') { var unknownType = document.querySelector('input[name="wan-type"][value="unknown"]'); if (unknownType) unknownType.checked = true; }
    else { $('wan-type-dhcp').checked = true; }
    setChecked('wan-vlan-enabled', state.cfg.wan.vlan.enabled === true);
    setVal('wan-vlan-id', state.cfg.wan.vlan.id);
    setVal('wan-vlan-name', state.cfg.wan.vlan.name);
    setVal('wan-lte-apn', state.cfg.wan.lte.apn);
    setChecked('wan-lte-roaming', state.cfg.wan.lte.allowRoaming === true);
    setChecked('wan-lte-network-apn', state.cfg.wan.lte.useNetworkApn === true);
    setVal('wan-wireless-driver', state.cfg.wan.wireless.driver || 'legacy');
    setVal('wan-wireless-ssid', state.cfg.wan.wireless.ssid);
    setVal('wan-wireless-security', state.cfg.wan.wireless.security || 'wpa2-psk');
    setVal('wan-route-distance', state.cfg.wan.routeDistance === undefined ? 1 : state.cfg.wan.routeDistance);
    setVal('wan-ip', state.cfg.wan.ip);
    setVal('wan-gateway', state.cfg.wan.gateway);
    setChecked('wan-peer-dns', boolSetting(state.cfg.wan.usePeerDns, true));
    setVal('wan-pppoe-user', state.cfg.wan.pppoeUser);
    setVal('wan-pppoe-service', state.cfg.wan.pppoeService);
    updateWanFields();
    var multiPlan = state.cfg.multiWan || window.MikroTikMultiWan.defaultPlan();
    setChecked('multiwan-enabled', multiPlan.enabled === true);
    setVal('multiwan-interval', multiPlan.healthCheck && multiPlan.healthCheck.interval || '10s');
    setVal('multiwan-timeout', multiPlan.healthCheck && multiPlan.healthCheck.timeout || '1s');
    renderMultiWanRows(multiPlan);
    updateMultiWanVisibility();

    setVal('lan-name', state.cfg.lan.name);
    setVal('lan-ip', state.cfg.lan.ip);
    var plan = state.cfg.lan.networkPlan || {};
    var layoutValue = plan.layout || 'single';
    var layoutRadio = document.querySelector('input[name="lan-layout"][value="' + layoutValue + '"]');
    if (layoutRadio) layoutRadio.checked = true;
    setChecked('lan-segment-guest', state.cfg.scenario === 'vlan-guest' || boolSetting(plan.guest, false) || boolSetting(state.cfg.features && state.cfg.features.guest, false));
    setChecked('lan-segment-cameras', plan.cameras === true || (state.cfg.vlans || []).some(function(v){return v.name === 'cameras';}));
    setVal('lan-nvr-ip', plan.nvrIp || '');
    setChecked('lan-nvr-restrict-ports', boolSetting(plan.nvrRestrictPorts, false));
    setVal('lan-nvr-tcp-ports', plan.nvrTcpPorts || '');
    setVal('lan-nvr-udp-ports', plan.nvrUdpPorts || '');
    setChecked('lan-camera-internet', boolSetting(plan.cameraInternet, true));
    var methodRadio = document.querySelector('input[name="lan-vlan-method"][value="' + (plan.managedSwitch || (state.cfg.ports || []).some(function(p){return p.isTrunk;}) ? 'managed' : 'direct') + '"]');
    if (methodRadio) methodRadio.checked = true;
    updateLanPlanSummary();
    setChecked('lan-dhcp-enabled', boolSetting(state.cfg.lan.dhcpEnabled, true));
    setVal('lan-dhcp-start', state.cfg.lan.dhcpStart);
    setVal('lan-dhcp-end', state.cfg.lan.dhcpEnd);
    setVal('lan-lease', state.cfg.lan.lease);
    renderLanPortChecks();
      renderBridgePlanEditor();
    renderInterfaceDatalist();

    setVal('dns-servers', state.cfg.dns && state.cfg.dns.servers);
    setChecked('dns-allow-remote', boolSetting(state.cfg.dns && state.cfg.dns.allowRemote, false));
    setChecked('nat-masquerade', boolSetting(state.cfg.nat && state.cfg.nat.masquerade, true));

    setVal('bridge-name', state.cfg.bridge && state.cfg.bridge.name);
    renderVlanRows();
    renderPortRows();
    renderBridgePlanEditor();
    renderDhcpPlanEditor();
    updateGuestOptions();

    var h = state.cfg.hotspot || {};
    state.cfg.features = state.cfg.features || {};
    setChecked('feature-guest', state.cfg.scenario === 'vlan-guest' || boolSetting(state.cfg.features.guest, false));
    setChecked('feature-hotspot', state.cfg.scenario === 'hotspot' || boolSetting(state.cfg.features.hotspot, false));
    var sys = state.cfg.system || {}; sys.ntp = sys.ntp || {}; sys.adminUser = sys.adminUser || {};
    setChecked('ntp-enabled', boolSetting(sys.ntp.enabled, false)); setChecked('feature-ntp', boolSetting(sys.ntp.enabled, false)); var ntpDefaultPrimary = state.cfg.routerosVersion === '6' ? '162.159.200.1' : 'time.cloudflare.com'; var ntpDefaultSecondary = state.cfg.routerosVersion === '6' ? '162.159.200.123' : 'pool.ntp.org'; setVal('ntp-primary', sys.ntp.primary || ntpDefaultPrimary); setVal('ntp-secondary', sys.ntp.secondary || ntpDefaultSecondary);
    setChecked('admin-enabled', boolSetting(sys.adminUser.enabled, false)); setChecked('feature-admin', boolSetting(sys.adminUser.enabled, false)); setVal('admin-username', sys.adminUser.name || 'netadmin');
    setVal('hs-interface', h.interface);
    setVal('hs-network', h.network);
    setVal('hs-gateway', h.gateway);
    setVal('hs-pool-start', h.poolStart);
    setVal('hs-pool-end', h.poolEnd);
    setVal('hs-lease', h.lease);
    setVal('hs-dns-name', h.dnsName);
    setVal('hs-profile', h.profileName);
    setVal('hs-server', h.serverName);
    setVal('hs-idle', h.idleTimeout);
    setVal('hs-per-mac', h.addressesPerMac);
    setVal('hs-garden', (h.walledGarden || []).join('\n'));
    renderHsUserRows();

    // امکانات بیشتر — نرمال‌سازی پروژه‌های قدیمی که extras ندارند
    var d = T.defaultConfig();
    state.cfg.extras = state.cfg.extras || {};
    state.cfg.extras.portForward = state.cfg.extras.portForward || d.extras.portForward;
    state.cfg.extras.security = state.cfg.extras.security || d.extras.security;
    state.cfg.extras.bandwidth = state.cfg.extras.bandwidth || d.extras.bandwidth;
    var ex = state.cfg.extras;
    setChecked('pf-enabled', boolSetting(ex.portForward.enabled, false)); setChecked('feature-portforward', boolSetting(ex.portForward.enabled, false));
    setChecked('pf-hairpin', ex.portForward.hairpin === true);
    renderPfRows();
    setChecked('sec-enabled', boolSetting(ex.security.enabled, false)); setChecked('feature-security', boolSetting(ex.security.enabled, false));
    setChecked('sec-icmp', boolSetting(ex.security.allowIcmp, true));
    setChecked('sec-ipv6-enabled', boolSetting(ex.security.ipv6Enabled, false));
    setChecked('bw-enabled', boolSetting(ex.bandwidth.enabled, false)); setChecked('feature-bandwidth', boolSetting(ex.bandwidth.enabled, false));
    if (ex.bandwidth.mode === 'simple') { $('bw-mode-simple').checked = true; }
    else { $('bw-mode-pcq').checked = true; }
    setVal('bw-down', ex.bandwidth.downRate);
    setVal('bw-up', ex.bandwidth.upRate);
    setVal('bw-user-down', ex.bandwidth.perUserDown);
    setVal('bw-user-up', ex.bandwidth.perUserUp);
    updateExtrasFields(); updateFeatureFields();
    applyVpnWorkspace(state.cfg.vpnWorkspace);
    state.projectBase = PM ? PM.clone(state.cfg) : T.clone(state.cfg);

    renderScenarioCards();
    renderTemplates();
    state.steps = computeSteps();
    if (state.stepIndex >= state.steps.length) state.stepIndex = 0;
    updateWanFields();
    updateMode();
    runLiveValidation();
    showStep();
    state.generated = null;
    S.autosave(state.cfg);
  }

  /* ---------------------------- کارت سناریو ----------------------------- */

  function vlanMatches(cardVlan, needVlan) {
    if (cardVlan === 'both') return true;
    // هم مقدار رشته‌ای ('yes'/'no' در data-attributes) و هم boolean (در متادیتای قالب‌ها) پشتیبانی می‌شود
    var wantsVlan = (cardVlan === 'yes' || cardVlan === true);
    return wantsVlan === needVlan;
  }

  function renderScenarioCards() {
    Array.prototype.forEach.call(document.querySelectorAll('#scenario-cards .scenario-card'), function (card) {
      card.classList.toggle('selected', card.dataset.scenario === state.cfg.scenario);
      card.style.display = vlanMatches(card.dataset.vlan, state.needVlan) ? '' : 'none';
    });
    // کارت‌های انتخاب VLAN
    Array.prototype.forEach.call(document.querySelectorAll('.vlan-choice'), function (card) {
      card.classList.toggle('selected', (card.dataset.vlan === 'yes') === state.needVlan);
    });
  }

  function onVlanChoice(needVlan) {
    collectConfig();
    state.needVlan = needVlan;
    // اگر سناریوی فعلی با انتخاب جدید هم‌خوان نیست، سناریوی پیش‌فرض آن حالت
    var current = document.querySelector('#scenario-cards .scenario-card[data-scenario="' + state.cfg.scenario + '"]');
    if (current && !vlanMatches(current.dataset.vlan, needVlan)) {
      state.cfg.scenario = needVlan ? 'vlan' : 'basic';
      var defaults = T.defaultConfig(state.cfg.scenario);
      if (needVlan) {
        if (!state.cfg.vlans || !state.cfg.vlans.length) state.cfg.vlans = defaults.vlans;
        if (!state.cfg.ports || !state.cfg.ports.length) state.cfg.ports = defaults.ports;
        if (!state.cfg.bridge) state.cfg.bridge = defaults.bridge;
      }
    }
    state.stepIndex = 0;
    state.steps = computeSteps();
    renderScenarioCards();
    renderTemplates();
    updateMode();
    showStep();
  }

  function onScenarioChange(id) {
    collectConfig();
    var defaults = T.defaultConfig(id);
    state.cfg.scenario = id;
    // ساختارهای اختصاصی سناریو: فقط اگر خالی‌اند از پیش‌فرض پر شوند
    if (id === 'vlan' || id === 'vlan-guest') {
      if (!state.cfg.vlans || !state.cfg.vlans.length) state.cfg.vlans = defaults.vlans;
      if (!state.cfg.ports || !state.cfg.ports.length) state.cfg.ports = defaults.ports;
      if (!state.cfg.bridge) state.cfg.bridge = defaults.bridge;
    }
    if (id === 'vlan-guest') {
      if (!state.cfg.guest || !state.cfg.guest.vlanId) state.cfg.guest = defaults.guest;
    }
    if (id === 'hotspot') {
      if (!state.cfg.hotspot) state.cfg.hotspot = defaults.hotspot;
    }
    state.stepIndex = 0;
    state.steps = computeSteps();
    updateMode();
    renderScenarioCards();
    renderVlanRows();
    renderPortRows();
    renderDhcpPlanEditor();
    renderHsUserRows();
    updateGuestOptions();
    showStep();
  }

  function renderTemplates() {
    var box = $('templates-row');
    box.innerHTML = '';
    T.listTemplates().forEach(function (t) {
      if (!vlanMatches(t.vlan, state.needVlan)) return;
      var card = document.createElement('button');
      card.type = 'button';
      card.className = 'template-card';
      card.dataset.template = t.id;
      var badge = t.vlan === true ? ' <span class="tpl-badge">VLAN</span>' : '';
      card.innerHTML =
        '<span class="sc-icon">' + t.icon + '</span>' +
        '<span class="tpl-title">' + t.title + badge + '</span>' +
        '<span class="tpl-desc">' + t.description + '</span>';
      card.addEventListener('click', function () {
        var cfg = T.getTemplate(t.id);
        if (state.cfg && state.cfg.hardware) {
          cfg.hardware = H.clone(state.cfg.hardware);
          cfg.hardware.confirmed = state.cfg.hardware.confirmed === true;
          // Templates provide network intent, not physical-port assignments.
          cfg.wan.interface = '';
          cfg.lan.ports = [];
          cfg.ports = [];
          cfg.hotspot.interface = '';
          if (cfg.multiWan && Array.isArray(cfg.multiWan.connections)) {
            cfg.multiWan.connections.forEach(function (wan) { wan.interface = ''; });
          }
        }
        applyConfig(cfg);
        status('قالب «' + t.title + '» اعمال شد؛ پورت‌های فیزیکی از پروفایل روتر شما باقی مانده‌اند و باید نقش WAN/LAN را خودتان انتخاب کنید.');
      });
      box.appendChild(card);
    });
  }

  /* ---------------------------- اعتبارسنجی ------------------------------ */

  function renderIssues(container, issues, okMessage) {
    container.innerHTML = '';
    if (!issues.length) {
      var ok = document.createElement('div');
      ok.className = 'issue-ok';
      ok.textContent = okMessage || '✓ مشکلی دیده نشد.';
      container.appendChild(ok);
      return;
    }
    issues.forEach(function (i) {
      var d = document.createElement('div');
      d.className = 'issue-item ' + i.level;
      d.textContent = (i.level === 'error' ? '⛔ خطا: ' : '⚠️ هشدار: ') + i.message;
      container.appendChild(d);
    });
  }

  function runLiveValidation() {
    var issues = V.validateProject(state.cfg);
    renderIssues($('live-issues'), issues, '✓ ورودی‌ها معتبر به نظر می‌رسند.');

    // هشدار تداخل پورت WAN/LAN
    var w = $('wan-conflict-warning');
    if (w) {
      var conflict = (state.cfg.lan.ports || []).indexOf(state.cfg.wan.interface) !== -1 ||
        (state.cfg.lan.ports || []).indexOf(state.cfg.wan.name) !== -1;
      if (conflict) show(w); else hide(w);
    }
  }

  var liveValidationDebounced = debounce(function () {
    collectConfig();
    runLiveValidation();
    S.autosave(state.cfg);
  }, 350);

  function onFormChanged() {
    state.generated = null;
    updateLanAssistantSummary();
    updateBridgePlanSummary();
    updateDhcpPlanSummary();
    liveValidationDebounced();
  }

  /* ------------------------------ پیش‌نمایش ------------------------------ */

  function renderPreview() {
    collectConfig();
    var issues = V.validateProject(state.cfg);
    renderIssues($('preview-issues'), issues, '✓ اعتبارسنجی موفق بود؛ می‌توانید خروجی بسازید.');

    var errors = V.errorsOf(issues);
    $('btn-generate').disabled = errors.length > 0;
    $('btn-generate').title = errors.length > 0 ? 'ابتدا خطاها را برطرف کنید' : '';

    // جدول اثرها
    var tbody = $('preview-effects').querySelector('tbody');
    tbody.innerHTML = '';
    G.buildEffects(state.cfg).forEach(function (e) {
      var tr = document.createElement('tr');
      var td1 = document.createElement('td');
      td1.textContent = e.choice;
      var td2 = document.createElement('td');
      td2.textContent = e.effect;
      tr.appendChild(td1);
      tr.appendChild(td2);
      tbody.appendChild(tr);
    });

    if (PM) {
      var changePlan = PM.preview(state.projectBase || state.cfg, state.cfg);
      if (changePlan.changes.length) changePlan.changes.forEach(function (change) {
        var tr = document.createElement('tr');
        var choice = document.createElement('td');
        var effect = document.createElement('td');
        choice.textContent = 'تغییر منبع: ' + change.path;
        effect.textContent = change.impact + ' مالک: ' + change.owner;
        tr.appendChild(choice); tr.appendChild(effect); tbody.appendChild(tr);
      });
    }
    renderSummary($('preview-summary'), G.summarize(state.cfg));
  }

  function renderSummary(container, groups) {
    container.innerHTML = '';
    groups.forEach(function (g) {
      var box = document.createElement('div');
      box.className = 'summary-group';
      var h = document.createElement('h4');
      h.textContent = g.group;
      box.appendChild(h);
      var dl = document.createElement('dl');
      g.items.forEach(function (it) {
        var dt = document.createElement('dt');
        dt.textContent = it.label;
        var dd = document.createElement('dd');
        dd.textContent = it.value;
        dl.appendChild(dt);
        dl.appendChild(dd);
      });
      box.appendChild(dl);
      container.appendChild(box);
    });
  }

  /* ------------------------------- خروجی -------------------------------- */

  function doGenerate() {
    collectConfig();
    var issues = V.validateProject(state.cfg);
    var errors = V.errorsOf(issues);
    if (errors.length) {
      renderIssues($('preview-issues'), issues);
      $('btn-generate').disabled = true;
      return;
    }
    if (PM) {
      var committed = PM.commit(state.projectBase || state.cfg, state.cfg, {
        expectedRevision: PM.revision(state.projectBase || state.cfg), requireValid: true
      });
      if (!committed.ok) {
        renderIssues($('preview-issues'), committed.conflicts || [], 'تغییرات پروژه ثبت نشدند.');
        $('btn-generate').disabled = true;
        return;
      }
      state.cfg = committed.config;
      state.projectBase = PM.clone(state.cfg);
    }
    state.generated = G.generateProject(state.cfg);
    state.stepIndex = state.steps.indexOf('output');
    showStep();
  }

  function renderOutput() {
    if (!state.generated) {
      state.generated = G.generateProject(state.cfg);
    }
    $('output-commands').textContent = state.generated.rsc;
    $('output-wan-rollback').textContent = state.generated.wanRollback || '';
    $('output-wan-troubleshooting').textContent = state.generated.wanTroubleshooting || '';

    var issues = V.validateProject(state.cfg);
    renderIssues($('output-warnings'), issues.filter(function (i) { return i.level === 'warning'; }),
      '✓ هشداری وجود ندارد.');

    renderSummary($('output-summary'), G.summarize(state.cfg));
  }

  function copyCommands() {
    var text = $('output-commands').textContent;
    var done = function (ok) {
      $('copy-status').textContent = ok ? '✓ کپی شد' : 'کپی ممکن نشد؛ متن را دستی انتخاب کنید.';
      setTimeout(function () { $('copy-status').textContent = ''; }, 2500);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(legacyCopy(text)); });
    } else {
      done(legacyCopy(text));
    }
  }

  function legacyCopy(text) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      var ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch (e) { return false; }
  }

  function rscFilename() {
    var d = new Date();
    var pad = function (n) { return String(n).padStart(2, '0'); };
    var stamp = d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' + pad(d.getHours()) + pad(d.getMinutes());
    return 'mikrotik-config-' + state.cfg.scenario + '-' + state.cfg.routerosVersion + '-' + stamp + '.rsc';
  }

  function downloadRsc() {
    if (!state.generated) state.generated = G.generateProject(state.cfg);
    S.downloadText(state.generated.rsc, rscFilename(), 'text/plain');
  }

  function downloadWanRollback() {
    if (!state.generated) state.generated = G.generateProject(state.cfg);
    if (state.generated.wanRollback) S.downloadText(state.generated.wanRollback, 'mikrotik-wan-rollback.rsc', 'text/plain');
  }

  /* --------------------------- ذخیره/بازیابی ----------------------------- */

  function status(msg) {
    var el = $('toolbar-status');
    if (!el) {
      el = document.createElement('div');
      el.id = 'toolbar-status';
      el.className = 'toolbar-note';
      document.querySelector('.toolbar').appendChild(el);
    }
    el.textContent = msg;
  }

  function refreshSavedList() {
    var sel = $('saved-projects');
    sel.innerHTML = '';
    var names = S.listProjects();
    if (!names.length) {
      var opt = document.createElement('option');
      opt.value = '';
      opt.textContent = '(پروژه‌ای ذخیره نشده)';
      sel.appendChild(opt);
      return;
    }
    names.forEach(function (n) {
      var opt = document.createElement('option');
      opt.value = n;
      opt.textContent = n;
      sel.appendChild(opt);
    });
  }

  function bindTwoStepButton(btn, action, label2) {
    var armed = false, timer = null;
    btn.addEventListener('click', function () {
      if (!armed) {
        armed = true;
        btn.textContent = label2;
        btn.classList.add('btn-primary');
        clearTimeout(timer);
        timer = setTimeout(function () {
          armed = false;
          btn.textContent = btn.dataset.label;
          btn.classList.remove('btn-primary');
        }, 3000);
        return;
      }
      armed = false;
      clearTimeout(timer);
      btn.textContent = btn.dataset.label;
      btn.classList.remove('btn-primary');
      action();
    });
    btn.dataset.label = btn.textContent;
  }

  function bindToolbar() {
    $('btn-save').addEventListener('click', function () {
      collectConfig();
      var name = $('save-name').value.trim();
      if (!name) { status('برای ذخیره، نام پروژه را وارد کنید.'); return; }
      if (S.saveProject(name, state.cfg)) {
        refreshSavedList();
        $('saved-projects').value = name;
        status('✓ پروژه «' + name + '» ذخیره شد.');
      } else {
        status('ذخیره ممکن نشد (دسترسی به localStorage مسدود است).');
      }
    });

    $('btn-load').addEventListener('click', function () {
      var name = $('saved-projects').value;
      if (!name) { status('پروژه‌ای برای بازیابی انتخاب نشده است.'); return; }
      var p = S.loadProject(name);
      if (p && p.cfg) {
        applyConfig(p.cfg);
        status('✓ پروژه «' + name + '» بازیابی شد.');
      } else {
        status('پروژه یافت نشد.');
      }
    });

    bindTwoStepButton($('btn-delete'), function () {
      var name = $('saved-projects').value;
      if (!name) { status('پروژه‌ای انتخاب نشده است.'); return; }
      S.deleteProject(name);
      refreshSavedList();
      status('پروژه «' + name + '» حذف شد.');
    }, 'مطمئنید؟ دوباره بزنید');

    $('btn-export').addEventListener('click', function () {
      collectConfig();
      S.exportJSON(state.cfg, 'mikrotik-project-' + state.cfg.scenario + '.json');
      status('فایل JSON دانلود شد.');
    });

    $('btn-import').addEventListener('click', function () {
      $('import-file').click();
    });

    $('import-file').addEventListener('change', function (e) {
      var file = e.target.files && e.target.files[0];
      if (!file) return;
      S.importJSON(file).then(function (cfg) {
        applyConfig(cfg);
        status('✓ پروژه از فایل JSON بارگذاری شد.');
      }, function (err) {
        status('⚠️ ' + err.message);
      });
      e.target.value = '';
    });

    bindTwoStepButton($('btn-reset'), function () {
      S.clearAutosave();
      state.profile = 'home';
      state.level = 'simple';
      state.mode = 'simple';
      var resetConfig = T.defaultConfig('basic');
      resetConfig.hardware = H.createProfile('custom');
      resetConfig.wan.interface = '';
      resetConfig.lan.ports = [];
      resetConfig.hotspot.interface = '';
      applyConfig(resetConfig);
      updateOnboardingSummary();
      status('فرم به حالت اولیه بازگشت.');
    }, 'مطمئنید؟ دوباره بزنید');
  }

  function updateOnboardingSummary() {
    var profileNames = { home: 'خانه', small: 'سازمان کوچک', enterprise: 'سازمان بزرگ' };
    var summary = $('onboarding-summary');
    if (summary) summary.textContent = profileNames[state.profile] + ' · RouterOS v' + $('sel-version').value;
    Array.prototype.forEach.call(document.querySelectorAll('[data-profile]'), function (b) {
      b.classList.toggle('selected', b.dataset.profile === state.profile);
    });
  }

  function applyOnboardingChoices() {
    collectConfig();
    state.cfg.features = state.cfg.features || {};
    var plan = state.cfg.lan && state.cfg.lan.networkPlan;
    var scenario = plan && plan.layout === 'segmented' ? 'vlan' : A.resolveScenario(state.profile, state.cfg.features);
    state.mode = state.level === 'advanced' ? 'pro' : 'simple';
    if (state.cfg.scenario !== scenario) {
      // Guest requires VLAN; seed a complete isolated guest-network template.
      var defaults = T.defaultConfig(scenario === 'vlan' && state.cfg.features.guest ? 'vlan-guest' : scenario);
      state.cfg.scenario = scenario;
      if (scenario === 'vlan') {
        state.cfg.vlans = defaults.vlans;
        state.cfg.ports = state.cfg.hardware ? [] : defaults.ports;
        state.cfg.bridge = defaults.bridge;
        if (state.cfg.features.guest) state.cfg.guest = defaults.guest;
      } else {
        state.cfg.guest = { enabled: false, vlanId: null };
      }
    }
    state.cfg.profile = state.profile;
    state.cfg.level = state.level;
    if (scenario === 'vlan' && plan && plan.layout === 'segmented') {
      A.configureLanPlan(state.cfg, { layout: 'segmented', guest: !!state.cfg.features.guest, cameras: !!plan.cameras, managedSwitch: !!plan.managedSwitch });
    } else if (scenario === 'vlan' && state.cfg.features.guest) A.ensureGuestNetwork(state.cfg, T.defaultConfig);
    if (scenario === 'vlan' && state.cfg.features.hotspot && state.cfg.vlans && state.cfg.vlans[0]) {
      var firstVlan = state.cfg.vlans[0];
      state.cfg.hotspot.interface = 'vlan' + firstVlan.id + '-' + firstVlan.name;
      state.cfg.hotspot.network = firstVlan.subnet; state.cfg.hotspot.gateway = firstVlan.gateway;
      state.cfg.hotspot.poolStart = firstVlan.dhcpStart; state.cfg.hotspot.poolEnd = firstVlan.dhcpEnd;
    }
    state.needVlan = scenario === 'vlan';
    state.steps = computeSteps();
    renderScenarioCards();
    updateMode();
    renderVlanRows();
    renderPortRows();
    updateGuestOptions();
    updateFeatureFields();
    updateOnboardingSummary();
    updateLanPlanSummary();
  }

  function updateFeatureFields() {
    var vlan = state.cfg.scenario === 'vlan' || state.cfg.scenario === 'vlan-guest';
    hide($('guest-needs-vlan'));
    // Guest is a user need, not an enterprise-only option; scenario selection is automatic.
    $('feature-guest').disabled = false;
    if (checked('feature-ntp')) setChecked('ntp-enabled', true);
    if (checked('feature-hotspot') && vlan) {
      var selectedVlan = (state.cfg.vlans || []).filter(function (item) { return val('hs-interface') === 'vlan' + item.id + '-' + item.name; })[0];
      if (!selectedVlan) {
        selectedVlan = (state.cfg.vlans || [])[0];
        if (selectedVlan) {
          setVal('hs-interface', 'vlan' + selectedVlan.id + '-' + selectedVlan.name);
          setVal('hs-network', selectedVlan.subnet); setVal('hs-gateway', selectedVlan.gateway);
          setVal('hs-pool-start', selectedVlan.dhcpStart); setVal('hs-pool-end', selectedVlan.dhcpEnd);
        }
      }
    }
    if (checked('feature-hotspot') && !vlan) {
      var hsPort = val('hs-interface');
      Array.prototype.forEach.call(document.querySelectorAll('#lan-ports input[type="checkbox"]'), function (cb) {
        if (cb.value === hsPort) cb.checked = false;
      });
    }
    if (checked('feature-admin')) setChecked('admin-enabled', true);
    if (checked('feature-portforward')) setChecked('pf-enabled', true);
    if (checked('feature-security')) setChecked('sec-enabled', true);
    if (checked('feature-bandwidth')) setChecked('bw-enabled', true);
    if (checked('ntp-enabled')) show($('ntp-fields')); else hide($('ntp-fields'));
    if (checked('admin-enabled')) show($('admin-fields')); else hide($('admin-fields'));
  }


  /* ------------------- WireGuard دو روتر: Bootstrap/Finalize ------------------- */

  function vpnFieldValue(id) {
    var saved = PM && state.cfg ? PM.workspaceField(state.cfg, id) : undefined;
    return saved === undefined ? val(id) : String(saved === null ? '' : saved);
  }

  function vpnFieldChecked(id) {
    var saved = PM && state.cfg ? PM.workspaceField(state.cfg, id) : undefined;
    return saved === undefined ? checked(id) : saved === true;
  }

  function pairField(id) {
    return vpnFieldValue(id).trim();
  }

  function buildWireGuardPairConfig(side) {
    var prefix = side === 'A' ? 'wg-a-' : 'wg-b-';
    var cfg = JSON.parse(JSON.stringify(state.cfg));
    cfg.scenario = 'basic';
    cfg.routerosVersion = '7';
    cfg.multiWan = cfg.multiWan || { enabled: false, connections: [] };
    cfg.multiWan.enabled = false;
    cfg.features = { guest: false, hotspot: false };
    cfg.lan = cfg.lan || {};
    cfg.lan.ip = pairField(prefix + 'lan');
    cfg.wan.interface = pairField(prefix + 'wan') || cfg.wan.interface;
    var lanRange = window.MikroTikVpn.parseCidr(cfg.lan.ip);
    if (lanRange && cfg.lan.dhcpEnabled) {
      function toIp(n) { return [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.'); }
      var first = lanRange.start + 1, last = lanRange.end - 1;
      if (lanRange.ip === first) first++;
      if (lanRange.ip === last) last--;
      if (first > last) cfg.lan.dhcpEnabled = false;
      else {
        var poolStart = Math.min(last, first + Math.min(9, last - first));
        var poolEnd = Math.min(last, poolStart + 99);
        if (lanRange.ip >= poolStart && lanRange.ip <= poolEnd) {
          if (lanRange.ip < last) poolStart = lanRange.ip + 1;
          else poolEnd = lanRange.ip - 1;
        }
        if (poolStart > poolEnd) cfg.lan.dhcpEnabled = false;
        else {
          cfg.lan.dhcpStart = toIp(poolStart);
          cfg.lan.dhcpEnd = toIp(poolEnd);
        }
      }
    }
    cfg.vpn = window.MikroTikVpn.defaultPlan();
    cfg.vpn.enabled = true;
    cfg.vpn.protocol = 'wireguard';
    cfg.vpn.mode = 'site-to-site';
    cfg.vpn.interfaceName = pairField(prefix + 'interface') || 'wireguard1';
    cfg.vpn.publicEndpointAddress = pairField(prefix + 'endpoint');
    cfg.vpn.listenPort = Number(pairField(prefix + 'port'));
    cfg.vpn.tunnelAddress = pairField(prefix + 'tunnel');
    cfg.vpn.localPublicKey = pairField(prefix + 'key');
    cfg.vpn.access.allowedNetworks = pairField(prefix + 'allowed').split(',').map(function (item) { return item.trim(); }).filter(Boolean);
    cfg.vpn.localNetworks = pairField(prefix + 'extra').split(',').map(function (item) { return item.trim(); }).filter(Boolean);
    cfg.vpn.behindNat = vpnFieldChecked('wg-' + side.toLowerCase() + '-behind-nat');
    cfg.vpn.portForwardConfirmed = vpnFieldChecked('wg-' + side.toLowerCase() + '-forwarded');
    cfg.vpn.cgnat = vpnFieldChecked('wg-' + side.toLowerCase() + '-cgnat');
    return PM ? PM.toConfig(cfg) : cfg;
  }

  function renderWireGuardPair() {
    var statusBox = $('wg-pair-status');
    var outputBox = $('wg-pair-output');
    var finalizeBox = $('wg-pair-finalize-wrap');
    statusBox.textContent = '';
    hide(outputBox);
    hide(finalizeBox);
    state.vpnPairGenerated = null;
    collectConfig();
    if (!['basic', 'beginner'].includes(state.cfg.scenario) || (state.cfg.features && (state.cfg.features.guest || state.cfg.features.hotspot))) {
      statusBox.textContent = 'این ابزار فعلاً فقط توپولوژی تک‌شبکه‌ای LAN را پشتیبانی می‌کند. برای شبکه‌های VLAN، مهمان یا Hotspot باید از مسیر طراحی مربوط به همان روتر استفاده شود؛ هیچ‌کدام به‌صورت خودکار حذف یا بازنویسی نمی‌شوند.';
      show(statusBox);
      return;
    }
    if (state.cfg.multiWan && state.cfg.multiWan.enabled) {
      statusBox.textContent = 'در این نسخه ترکیب Multi-WAN و VPN پشتیبانی نمی‌شود. ابتدا باید یکی از این دو قابلیت را انتخاب کنید.';
      show(statusBox);
      return;
    }
    if ($('sel-version').value !== '7') {
      statusBox.textContent = 'این ابزار برای WireGuard به RouterOS v7 نیاز دارد. نسخه روتر را در ابتدای فرم روی ۷ قرار دهید.';
      show(statusBox);
      return;
    }
    try {
      var a = buildWireGuardPairConfig('A');
      var b = buildWireGuardPairConfig('B');
      [a, b].forEach(function (base, index) {
        base.vpn.enabled = false;
        var errors = V.errorsOf(V.validateProject(base));
        if (errors.length) throw new Error('پیکربندی پایه روتر ' + (index === 0 ? 'A' : 'B') + ' معتبر نیست: ' + errors.map(function (item) { return item.message; }).join('؛ '));
        base.vpn.enabled = true;
      });
      var pair = G.generateWireGuardSiteToSitePair(a, b);
      if (!pair.ok) {
        statusBox.textContent = pair.error || 'اطلاعات واردشده معتبر نیست.';
        show(statusBox);
        return;
      }
      state.vpnPairGenerated = pair;
      $('wg-a-bootstrap').value = pair.bootstrap.routerA;
      $('wg-b-bootstrap').value = pair.bootstrap.routerB;
      $('wg-a-rollback').value = pair.rollback ? pair.rollback.routerA : '';
      $('wg-b-rollback').value = pair.rollback ? pair.rollback.routerB : '';
      $('wg-pair-summary').textContent = [
        'Router A — ' + pairField('wg-a-endpoint') + ':' + pairField('wg-a-port'),
        'Interface: ' + pairField('wg-a-interface') + ' | WAN: ' + pairField('wg-a-wan'),
        'LANهای محلی: ' + [pairField('wg-a-lan'), pairField('wg-a-extra')].filter(Boolean).join(', '),
        'شبکه‌های مجاز از سمت B: ' + pairField('wg-a-allowed'),
        '',
        'Router B — ' + pairField('wg-b-endpoint') + ':' + pairField('wg-b-port'),
        'Interface: ' + pairField('wg-b-interface') + ' | WAN: ' + pairField('wg-b-wan'),
        'LANهای محلی: ' + [pairField('wg-b-lan'), pairField('wg-b-extra')].filter(Boolean).join(', '),
        'شبکه‌های مجاز از سمت A: ' + pairField('wg-b-allowed'),
        '',
        'مرحله خروجی: ' + (pair.complete ? 'Finalize آماده است' : 'فقط Bootstrap آماده است'),
        'NAT بالادست: A=' + (checked('wg-a-behind-nat') ? (checked('wg-a-forwarded') ? 'Port Forward تأیید شده' : 'نیازمند Port Forward') : 'ندارد') +
          ' | B=' + (checked('wg-b-behind-nat') ? (checked('wg-b-forwarded') ? 'Port Forward تأیید شده' : 'نیازمند Port Forward') : 'ندارد')
      ].join('\n');
      $('wg-b-bootstrap').value = pair.bootstrap.routerB;
      show(outputBox);
      if (pair.complete && pair.finalize) {
        $('wg-a-finalize').value = pair.finalize.routerA;
        $('wg-b-finalize').value = pair.finalize.routerB;
        show(finalizeBox);
        statusBox.textContent = 'اعتبارسنجی موفق بود. ابتدا Bootstrap هر دو روتر را اجرا کنید؛ سپس با Public Keyهای واقعی، فایل‌های Finalize را تولید کرده‌اید. فایل هر روتر را فقط روی همان روتر اجرا کنید.';
      } else {
        statusBox.textContent = 'Bootstrap هر دو روتر آماده است. آن‌ها را اجرا کنید، Public Key هر Interface را از RouterOS بخوانید و در فیلد Public Key همان روتر وارد کنید؛ سپس دوباره تولید را بزنید تا Finalize ساخته شود.';
      }
      show(statusBox);
    } catch (error) {
      statusBox.textContent = 'تولید خروجی متوقف شد: ' + (error && error.message ? error.message : String(error));
      show(statusBox);
    }
  }

  function downloadWireGuardPair(key, filename) {
    var pair = state.vpnPairGenerated;
    if (!pair) return;
    var parts = key.split('.');
    var value = pair;
    parts.forEach(function (part) { value = value && value[part]; });
    if (typeof value === 'string' && value) S.downloadText(value, filename, 'text/plain');
  }


  /* ------------------- WireGuard Road Warrior ------------------- */

  function buildWireGuardRoadWarriorConfig() {
    collectConfig();
    var cfg = JSON.parse(JSON.stringify(state.cfg));
    cfg.routerosVersion = state.cfg.routerosVersion;
    cfg.vpn = window.MikroTikVpn.defaultPlan();
    cfg.vpn.enabled = true;
    cfg.vpn.protocol = 'wireguard';
    cfg.vpn.mode = 'road-warrior';
    cfg.vpn.interfaceName = vpnFieldValue('wg-rw-interface').trim();
    cfg.vpn.listenPort = Number(vpnFieldValue('wg-rw-port'));
    cfg.vpn.tunnelAddress = vpnFieldValue('wg-rw-tunnel').trim();
    cfg.vpn.publicEndpointAddress = vpnFieldValue('wg-rw-endpoint').trim();
    cfg.vpn.wanInterface = vpnFieldValue('wg-rw-wan').trim();
    cfg.vpn.localPublicKey = vpnFieldValue('wg-rw-server-key').trim();
    cfg.vpn.clientDns = vpnFieldValue('wg-rw-dns').trim();
    cfg.vpn.behindNat = vpnFieldChecked('wg-rw-behind-nat');
    cfg.vpn.portForwardConfirmed = vpnFieldChecked('wg-rw-forwarded');
    cfg.vpn.cgnat = vpnFieldChecked('wg-rw-cgnat');
    cfg.vpn.access.allowedNetworks = vpnFieldValue('wg-rw-allowed').split(',').map(function (item) { return item.trim(); }).filter(Boolean);
    cfg.vpn.peers = vpnFieldValue('wg-rw-peers').split(/\r?\n/).map(function (line) {
      var parts = line.split('|').map(function (item) { return item.trim(); });
      if (!line.trim()) return null;
      if (parts.length !== 3) throw new Error('هر خط دستگاه باید دقیقاً سه بخش داشته باشد: name|address/32|public-key');
      return { name: parts[0], tunnelAddress: parts[1], publicKey: parts[2] };
    }).filter(Boolean);
    return PM ? PM.toConfig(cfg) : cfg;
  }

  function renderWireGuardRoadWarrior() {
    var statusBox = $('wg-rw-status'), outputBox = $('wg-rw-output'), finalizeBox = $('wg-rw-finalize-wrap');
    statusBox.textContent = '';
    hide(outputBox); hide(finalizeBox);
    state.vpnRoadWarriorGenerated = null;
    try {
      var cfg = buildWireGuardRoadWarriorConfig();
      var result = G.generateWireGuardRoadWarrior(cfg);
      if (!result.ok) {
        statusBox.textContent = result.error || 'اطلاعات واردشده معتبر نیست.';
        show(statusBox);
        return;
      }
      state.vpnRoadWarriorGenerated = result;
      $('wg-rw-bootstrap').value = result.bootstrap || '';
      $('wg-rw-rollback').value = result.rollback || '';
      show(outputBox);
      if (result.stage === 'finalize') {
        $('wg-rw-server').value = result.server || '';
        $('wg-rw-clients').value = result.clients.map(function (client) {
          return '# ===== ' + client.name + ' (' + client.address + ') =====\n' + client.config;
        }).join('\n');
        $('wg-rw-revoke').value = result.clients.map(function (client) {
          return '# لغو دسترسی ' + client.name + '\n' + client.revoke;
        }).join('\n\n');
        show(finalizeBox);
        statusBox.textContent = 'خروجی نهایی آماده است. هر کلاینت را جداگانه در برنامه WireGuard خودش تکمیل کنید؛ Private Key فقط در همان دستگاه ساخته و نگهداری شود.';
      } else {
        statusBox.textContent = 'Bootstrap آماده است. آن را روی روتر اجرا کنید، Public Key سرور را از RouterOS بردارید و در فیلد مربوط وارد کنید؛ سپس دوباره تولید را بزنید.';
      }
      show(statusBox);
    } catch (error) {
      statusBox.textContent = 'تولید متوقف شد: ' + (error && error.message ? error.message : String(error));
      show(statusBox);
    }
  }

  function downloadWireGuardRoadWarrior(key, filename) {
    var result = state.vpnRoadWarriorGenerated;
    if (!result) return;
    if (key === 'bootstrap') S.downloadText(result.bootstrap, filename, 'text/plain');
    if (key === 'server' && result.server) S.downloadText(result.server, filename, 'text/plain');
    if (key === 'rollback' && result.rollback) S.downloadText(result.rollback, filename, 'text/plain');
    if (key === 'clients' && result.clients) S.downloadText(result.clients.map(function (client) {
      return '# ===== ' + client.name + ' (' + client.address + ') =====\n' + client.config;
    }).join('\n'), filename, 'text/plain');
    if (key === 'revoke' && result.clients) S.downloadText(result.clients.map(function (client) {
      return '# لغو دسترسی ' + client.name + '\n' + client.revoke;
    }).join('\n\n'), filename, 'text/plain');
  }


  /* ------------------- IPsec/IKEv2 and Legacy PPTP ------------------- */

  function renderIpsecPair() {
    collectConfig();
    var statusBox = $('ipsec-status'), outputBox = $('ipsec-output');
    hide(outputBox); statusBox.textContent = '';
    function lines(id) { return vpnFieldValue(id).split(/\\r?\\n/).map(function (x) { return x.trim(); }).filter(Boolean); }
    function makeSide(side, other) {
      var key = 'ipsec-' + side + '-', p = {
        protocol: 'ipsec-ikev2', mode: 'site-to-site', ipsecName: vpnFieldValue('ipsec-name').trim(),
        publicEndpointAddress: vpnFieldValue(key + 'endpoint').trim(), wanInterface: vpnFieldValue(key + 'wan').trim(),
        localNetworks: lines(key + 'local'), remoteNetworks: lines('ipsec-' + other + '-local'),
        behindNat: vpnFieldChecked(key + 'nat'), portForwardConfirmed: vpnFieldChecked(key + 'forward'),
        cgnat: vpnFieldChecked(key + 'cgnat'), listenPort: 500
      };
      return { routerosVersion: vpnFieldValue(key + 'version'), multiWan: { enabled: false }, vpn: p };
    }
    var a = makeSide('a', 'b'), b = makeSide('b', 'a');
    var result = window.MikroTikLegacyVpn.generateIpsecSiteToSitePair(a, b);
    if (!result.ok) {
      statusBox.textContent = result.error; show(statusBox); return;
    }
    state.ipsecGenerated = result;
    $('ipsec-a-output').value = result.routerA;
    $('ipsec-b-output').value = result.routerB;
    $('ipsec-a-rollback').value = result.rollbackA;
    $('ipsec-b-rollback').value = result.rollbackB;
    statusBox.textContent = result.warning + ' ابتدا ساعت/NTP و مسیر UDP 500/4500 و ESP را بررسی کنید. فایل هر سمت فقط روی همان روتر اجرا شود.';
    show(outputBox); show(statusBox);
  }


  function renderIpsecRoadWarrior() {
    collectConfig();
    var statusBox = $('ipsec-rw-status'), outputBox = $('ipsec-rw-output');
    hide(outputBox); statusBox.textContent = '';
    var result = window.MikroTikLegacyVpn.generateIpsecRoadWarriorServer({
      routerosVersion: vpnFieldValue('ipsec-rw-version'), name: vpnFieldValue('ipsec-rw-name').trim(),
      publicEndpointAddress: vpnFieldValue('ipsec-rw-endpoint').trim(), wanInterface: vpnFieldValue('ipsec-rw-wan').trim(),
      poolCidr: vpnFieldValue('ipsec-rw-pool').trim(), poolStart: vpnFieldValue('ipsec-rw-start').trim(),
      poolEnd: vpnFieldValue('ipsec-rw-end').trim(), dns: vpnFieldValue('ipsec-rw-dns').trim(),
      allowedNetworks: vpnFieldValue('ipsec-rw-networks').split(/\\r?\\n/).map(function (x) { return x.trim(); }).filter(Boolean),
      clients: vpnFieldValue('ipsec-rw-clients').split(/\\r?\\n/).map(function (x) { return x.trim(); }).filter(Boolean),
      behindNat: vpnFieldChecked('ipsec-rw-nat'), portForwardConfirmed: vpnFieldChecked('ipsec-rw-forward'),
      cgnat: vpnFieldChecked('ipsec-rw-cgnat')
    });
    if (!result.ok) {
      statusBox.textContent = result.error; show(statusBox); return;
    }
    state.ipsecRoadWarriorGenerated = result;
    $('ipsec-rw-server').value = result.server;
    $('ipsec-rw-exports').value = result.clientExports;
    $('ipsec-rw-rollback').value = result.rollback;
    statusBox.textContent = result.warning + ' برای iOS، CA را جداگانه نصب و Trusted کنید؛ برای Android از strongSwan استفاده کنید. Windows باید روی IKEv2 و Use machine certificates تنظیم شود.';
    show(outputBox); show(statusBox);
  }

  function renderPptpLegacy() {
    collectConfig();
    var statusBox = $('pptp-status'), outputBox = $('pptp-output');
    hide(outputBox); statusBox.textContent = '';
    var result = window.MikroTikLegacyVpn.generatePptpLegacyServer({
      enabled: vpnFieldChecked('pptp-enabled'), acknowledgeInsecure: vpnFieldChecked('pptp-enabled'),
      routerosVersion: vpnFieldValue('pptp-version'), wanInterface: vpnFieldValue('pptp-wan').trim(),
      username: vpnFieldValue('pptp-user').trim(), localAddress: vpnFieldValue('pptp-local').trim(),
      remoteAddress: vpnFieldValue('pptp-remote').trim(),
      allowedNetworks: vpnFieldValue('pptp-networks').split(/\\r?\\n/).map(function (x) { return x.trim(); }).filter(Boolean)
    });
    if (!result.ok) {
      statusBox.textContent = result.error; show(statusBox); return;
    }
    state.pptpGenerated = result;
    $('pptp-server').value = result.server;
    $('pptp-rollback').value = result.rollback;
    statusBox.textContent = result.warning + ' رمز کاربر فقط در فایل محلی جایگزین شود؛ آن را در فرم یا چت وارد نکنید.';
    show(outputBox); show(statusBox);
  }

  function downloadLegacyVpn(kind) {
    if (kind.indexOf('ipsec-') === 0 && state.ipsecGenerated) {
      var map = {
        'ipsec-a': ['routerA', 'ipsec-router-a.rsc'],
        'ipsec-b': ['routerB', 'ipsec-router-b.rsc'],
        'ipsec-a-rollback': ['rollbackA', 'ipsec-router-a-rollback.rsc'],
        'ipsec-b-rollback': ['rollbackB', 'ipsec-router-b-rollback.rsc']
      };
      var item = map[kind];
      if (item) S.downloadText(state.ipsecGenerated[item[0]], item[1], 'text/plain');
    }
    if (kind === 'pptp-server' && state.pptpGenerated) S.downloadText(state.pptpGenerated.server, 'pptp-legacy-server.rsc', 'text/plain');
    if (kind === 'pptp-rollback' && state.pptpGenerated) S.downloadText(state.pptpGenerated.rollback, 'pptp-legacy-rollback.rsc', 'text/plain');
  }

  /* ------------------------------ رخدادها ------------------------------- */

  function bindEvents() {
    if (OC && typeof OC.bind === 'function') {
      OC.bind(document, { onSelect: openOperation, onBack: returnToOperations });
    } else {
      Array.prototype.forEach.call(document.querySelectorAll('[data-operation]'), function (button) {
        button.addEventListener('click', function () { openOperation(button.getAttribute('data-operation')); });
      });
      var backButton = $('operation-back');
      if (backButton) backButton.addEventListener('click', returnToOperations);
    }

    $('btn-design-network').addEventListener('click', runNetworkDesign);
    $('dhcp-plan-enabled').addEventListener('change', function () {
      if (checked('dhcp-plan-enabled') && (!state.cfg.dhcpPlan || !state.cfg.dhcpPlan.servers || !state.cfg.dhcpPlan.servers.length) &&
          (!state.cfg.dhcpPlan || !state.cfg.dhcpPlan.relays || !state.cfg.dhcpPlan.relays.length)) {
        state.cfg.dhcpPlan = DHCP.fromConfig(state.cfg);
      } else if (state.cfg.dhcpPlan) {
        state.cfg.dhcpPlan.enabled = checked('dhcp-plan-enabled');
      }
      renderDhcpPlanEditor();
      collectConfig();
      renderDhcpPlanEditor();
      onFormChanged();
    });
    $('btn-add-dhcp-server').addEventListener('click', addDhcpServer);
    $('btn-add-dhcp-relay').addEventListener('click', addDhcpRelay);
    ['dhcp-plan-servers','dhcp-plan-relays'].forEach(function (id) {
      var box = $(id);
      box.addEventListener('input', function () { collectConfig(); onFormChanged(); });
      box.addEventListener('change', function (event) {
        var card = event.target.closest('.dhcp-plan-card');
        if (event.target.matches('[data-field="pool-enabled"]') && card) {
          var fields = card.querySelector('[data-pool-fields]');
          if (fields) fields.classList.toggle('hidden', !event.target.checked);
        }
        collectConfig();
        onFormChanged();
      });
      box.addEventListener('click', function (event) {
        var serverCard = event.target.closest('[data-dhcp-server-id]');
        var relayCard = event.target.closest('[data-dhcp-relay-id]');
        if (event.target.closest('[data-remove-dhcp-server]') && serverCard) {
          collectConfig();
          state.cfg.dhcpPlan.servers = state.cfg.dhcpPlan.servers.filter(function (server) { return server.id !== serverCard.dataset.dhcpServerId; });
          renderDhcpPlanEditor(); onFormChanged(); return;
        }
        if (event.target.closest('[data-remove-dhcp-relay]') && relayCard) {
          collectConfig();
          state.cfg.dhcpPlan.relays = state.cfg.dhcpPlan.relays.filter(function (relay) { return relay.id !== relayCard.dataset.dhcpRelayId; });
          renderDhcpPlanEditor(); onFormChanged(); return;
        }
        if (event.target.closest('[data-add-reservation]') && serverCard) {
          collectConfig();
          var server = state.cfg.dhcpPlan.servers.filter(function (item) { return item.id === serverCard.dataset.dhcpServerId; })[0];
          if (server) {
            var n = 1;
            while (server.reservations.some(function (item) { return item.id === 'reservation-' + server.id + '-' + n; })) n++;
            server.reservations.push({ id: 'reservation-' + server.id + '-' + n, address: '', macAddress: '', hostName: '', comment: '' });
          }
          renderDhcpPlanEditor(); onFormChanged(); return;
        }
        var removeReservation = event.target.closest('[data-remove-reservation]');
        var reservationRow = removeReservation && removeReservation.closest('[data-reservation-id]');
        if (reservationRow && serverCard) {
          collectConfig();
          var selectedServer = state.cfg.dhcpPlan.servers.filter(function (item) { return item.id === serverCard.dataset.dhcpServerId; })[0];
          if (selectedServer) selectedServer.reservations = selectedServer.reservations.filter(function (item) { return item.id !== reservationRow.dataset.reservationId; });
          renderDhcpPlanEditor(); onFormChanged();
        }
      });
    });

    $('bridge-plan-enabled').addEventListener('change', function () {
      if (checked('bridge-plan-enabled') && (!state.cfg.bridgePlan || !state.cfg.bridgePlan.bridges || !state.cfg.bridgePlan.bridges.length)) {
        state.cfg.bridgePlan = Bridge.fromLegacyConfig(state.cfg);
      } else if (state.cfg.bridgePlan) {
        state.cfg.bridgePlan.enabled = checked('bridge-plan-enabled');
      }
      renderBridgePlanEditor(); collectConfig(); renderBridgePlanEditor(); renderDhcpPlanEditor(); onFormChanged();
    });
    $('bridge-plan-confirmed').addEventListener('change', function () { collectConfig(); onFormChanged(); });
    $('btn-add-bridge').addEventListener('click', function () { newBridgePlanEntry('bridge'); });
    $('btn-add-standalone').addEventListener('click', function () { newBridgePlanEntry('standalone'); });
    ['bridge-plan-bridges','bridge-plan-standalone'].forEach(function (id) {
      var box = $(id);
      box.addEventListener('input', function () { collectConfig(); onFormChanged(); });
      box.addEventListener('change', function (event) {
        var card = event.target.closest('.bridge-plan-card');
        if (event.target.matches('[data-field="l3-enabled"]') && card) {
          var fields = card.querySelector('[data-l3-fields]'); if (fields) fields.classList.toggle('hidden', !event.target.checked);
        }
        collectConfig();
        if (event.target.matches('[data-field="port"],[data-field="interface"]')) renderBridgePlanEditor();
        renderDhcpPlanEditor();
        onFormChanged();
      });
      box.addEventListener('click', function (event) {
        var removeBridge = event.target.closest('[data-remove-bridge]');
        var removePort = event.target.closest('[data-remove-standalone]');
        if (!removeBridge && !removePort) return;
        collectConfig();
        if (removeBridge) state.cfg.bridgePlan.bridges = state.cfg.bridgePlan.bridges.filter(function (item) { return item.id !== removeBridge.dataset.removeBridge; });
        if (removePort) state.cfg.bridgePlan.standalone = state.cfg.bridgePlan.standalone.filter(function (item) { return item.id !== removePort.dataset.removeStandalone; });
        renderBridgePlanEditor(); renderDhcpPlanEditor(); onFormChanged();
      });
    });
    $('btn-wg-pair-generate').addEventListener('click', renderWireGuardPair);
    $('btn-wg-rw-generate').addEventListener('click', renderWireGuardRoadWarrior);
    $('btn-ipsec-generate').addEventListener('click', renderIpsecPair);
    $('btn-ipsec-rw-generate').addEventListener('click', renderIpsecRoadWarrior);
    $('btn-ipsec-rw-server').addEventListener('click', function () { if (state.ipsecRoadWarriorGenerated) S.downloadText(state.ipsecRoadWarriorGenerated.server, 'ikev2-roadwarrior-server.rsc', 'text/plain'); });
    $('btn-ipsec-rw-exports').addEventListener('click', function () { if (state.ipsecRoadWarriorGenerated) S.downloadText(state.ipsecRoadWarriorGenerated.clientExports, 'ikev2-roadwarrior-client-exports.rsc', 'text/plain'); });
    $('btn-ipsec-rw-rollback').addEventListener('click', function () { if (state.ipsecRoadWarriorGenerated) S.downloadText(state.ipsecRoadWarriorGenerated.rollback, 'ikev2-roadwarrior-rollback.rsc', 'text/plain'); });
    $('btn-pptp-generate').addEventListener('click', renderPptpLegacy);
    VPN_WORKSPACE_PANELS.forEach(function (panelId) {
      var panel = $(panelId);
      if (!panel) return;
      panel.addEventListener('input', function () {
        invalidateVpnPanel(panelId); collectConfig(); S.autosave(state.cfg);
      });
      panel.addEventListener('change', function () {
        invalidateVpnPanel(panelId); collectConfig(); S.autosave(state.cfg);
      });
    });
    $('btn-ipsec-a').addEventListener('click', function () { downloadLegacyVpn('ipsec-a'); });
    $('btn-ipsec-b').addEventListener('click', function () { downloadLegacyVpn('ipsec-b'); });
    $('btn-ipsec-a-rollback').addEventListener('click', function () { downloadLegacyVpn('ipsec-a-rollback'); });
    $('btn-ipsec-b-rollback').addEventListener('click', function () { downloadLegacyVpn('ipsec-b-rollback'); });
    $('btn-pptp-server').addEventListener('click', function () { downloadLegacyVpn('pptp-server'); });
    $('btn-pptp-rollback').addEventListener('click', function () { downloadLegacyVpn('pptp-rollback'); });
    $('btn-wg-rw-bootstrap').addEventListener('click', function () { downloadWireGuardRoadWarrior('bootstrap', 'wireguard-roadwarrior-bootstrap.rsc'); });
    $('btn-wg-rw-rollback').addEventListener('click', function () { downloadWireGuardRoadWarrior('rollback', 'wireguard-roadwarrior-rollback.rsc'); });
    $('btn-wg-rw-server').addEventListener('click', function () { downloadWireGuardRoadWarrior('server', 'wireguard-roadwarrior-server.rsc'); });
    $('btn-wg-rw-clients').addEventListener('click', function () { downloadWireGuardRoadWarrior('clients', 'wireguard-roadwarrior-clients.conf.txt'); });
    $('btn-wg-rw-revoke').addEventListener('click', function () { downloadWireGuardRoadWarrior('revoke', 'wireguard-roadwarrior-revoke.rsc'); });
    $('btn-wg-a-bootstrap').addEventListener('click', function () { downloadWireGuardPair('bootstrap.routerA', 'wireguard-router-a-bootstrap.rsc'); });
    $('btn-wg-b-bootstrap').addEventListener('click', function () { downloadWireGuardPair('bootstrap.routerB', 'wireguard-router-b-bootstrap.rsc'); });
    $('btn-wg-a-rollback').addEventListener('click', function () { downloadWireGuardPair('rollback.routerA', 'wireguard-router-a-rollback.rsc'); });
    $('btn-wg-b-rollback').addEventListener('click', function () { downloadWireGuardPair('rollback.routerB', 'wireguard-router-b-rollback.rsc'); });
    $('btn-wg-a-finalize').addEventListener('click', function () { downloadWireGuardPair('finalize.routerA', 'wireguard-router-a-finalize.rsc'); });
    $('btn-wg-b-finalize').addEventListener('click', function () { downloadWireGuardPair('finalize.routerB', 'wireguard-router-b-finalize.rsc'); });
    ['design-remote-management','design-internet-redundancy','design-guest','design-cameras','design-enterprise-segments','design-camera-internet'].forEach(function (id) {
      $(id).addEventListener('change', updateDesignQuestionVisibility);
    });
    $('btn-next').addEventListener('click', goNext);
    $('btn-prev').addEventListener('click', goPrev);
    $('btn-generate').addEventListener('click', doGenerate);
    $('btn-copy').addEventListener('click', copyCommands);
    $('btn-download-rsc').addEventListener('click', downloadRsc);
    $('btn-download-wan-rollback').addEventListener('click', downloadWanRollback);
    $('btn-download-json').addEventListener('click', function () {
      collectConfig();
      S.exportJSON(state.cfg, 'mikrotik-project-' + state.cfg.scenario + '.json');
    });

    $('hardware-model').addEventListener('change', function () {
      collectConfig();
      var next = H.createProfile(val('hardware-model'));
      state.cfg.hardware = next;
      state.cfg.wan.interface = '';
      state.cfg.lan.ports = [];
      state.cfg.ports = [];
      state.cfg.hotspot.interface = '';
      renderWanInterfaceOptions();
      if (state.cfg.multiWan && Array.isArray(state.cfg.multiWan.connections)) {
        state.cfg.multiWan.connections.forEach(function (wan) { wan.interface = ''; });
      }
      applyConfig(state.cfg);
      status('مدل انتخاب شد؛ پورت‌ها را با WinBox تطبیق دهید و سپس نقش WAN/LAN را جداگانه تعیین کنید.');
    });
    $('btn-add-hardware-interface').addEventListener('click', function () {
      collectConfig();
      state.cfg.hardware.interfaces.push({ name: '', type: 'ethernet', enabled: true });
      state.cfg.hardware.confirmed = false;
      renderHardwareProfile();
      renderWanInterfaceOptions();
      renderLanPortChecks();
      renderBridgePlanEditor();
      renderPortRows();
      renderMultiWanRows(state.cfg.multiWan || window.MikroTikMultiWan.defaultPlan());
      updateWanFields();
      onFormChanged();
    });
    $('hardware-interfaces').addEventListener('input', function () {
      $('hardware-confirmed').checked = false;
      collectHardwareFromForm();
      renderInterfaceDatalist();
      renderWanInterfaceOptions();
      renderLanPortChecks();
      renderBridgePlanEditor();
      renderPortRows();
      renderMultiWanRows(state.cfg.multiWan || window.MikroTikMultiWan.defaultPlan());
      updateWanFields();
      onFormChanged();
    });
    $('hardware-interfaces').addEventListener('change', function () {
      $('hardware-confirmed').checked = false;
      collectHardwareFromForm();
      renderInterfaceDatalist();
      renderWanInterfaceOptions();
      renderLanPortChecks();
      renderBridgePlanEditor();
      renderPortRows();
      renderMultiWanRows(state.cfg.multiWan || window.MikroTikMultiWan.defaultPlan());
      updateWanFields();
      onFormChanged();
    });
    $('hardware-interfaces').addEventListener('click', function (e) {
      if (!e.target.classList.contains('hardware-iface-remove')) return;
      var row = e.target.closest('.hardware-interface-row');
      if (!row) return;
      row.parentNode.removeChild(row);
      $('hardware-confirmed').checked = false;
      collectHardwareFromForm();
      renderInterfaceDatalist();
      renderWanInterfaceOptions();
      renderLanPortChecks();
      renderBridgePlanEditor();
      renderPortRows();
      renderMultiWanRows(state.cfg.multiWan || window.MikroTikMultiWan.defaultPlan());
      updateWanFields();
      onFormChanged();
    });
    $('hardware-confirmed').addEventListener('change', function () {
      collectHardwareFromForm();
      var issues = H.validateProfile(state.cfg.hardware).filter(function (item) { return item.field !== 'hardware.confirmed'; });
      if (checked('hardware-confirmed') && issues.length) {
        $('hardware-confirmed').checked = false;
        state.cfg.hardware.confirmed = false;
        updateHardwareProfileStatus();
        status('پروفایل تأیید نشد؛ ابتدا خطاهای فهرست اینترفیس‌ها را اصلاح کنید.');
      } else {
        updateHardwareProfileStatus();
      }
      renderLanPortChecks();
      renderBridgePlanEditor();
      renderPortRows();
      renderMultiWanRows(state.cfg.multiWan || window.MikroTikMultiWan.defaultPlan());
      onFormChanged();
      if (state.cfg.hardware.confirmed === true && state.pendingOperation) {
        var pending = state.pendingOperation;
        state.pendingOperation = null;
        openOperation(pending);
      }
    });

    $('sel-version').addEventListener('change', onFormChanged);
    ['lan-nvr-ip','lan-nvr-tcp-ports','lan-nvr-udp-ports'].forEach(function (id) {
      $(id).addEventListener('input', function () { onFormChanged(); updateLanPlanSummary(); });
    });
    $('lan-nvr-restrict-ports').addEventListener('change', function () { applyLanPlanFromForm(); updateLanPlanSummary(); });
    Array.prototype.forEach.call(document.querySelectorAll('[data-profile]'), function (button) {
      button.addEventListener('click', function () {
        state.profile = button.dataset.profile;
        applyOnboardingChoices();
        updateDesignQuestionVisibility();
      });
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-level]'), function (button) {
      button.addEventListener('click', function () {
        state.level = button.dataset.level;
        applyOnboardingChoices();
      });
    });
    $('sel-version').addEventListener('change', updateOnboardingSummary);
    $('multiwan-enabled').addEventListener('change', function () { updateMultiWanVisibility(); renderLanPortChecks();
      renderBridgePlanEditor(); onFormChanged(); });
    $('multiwan-add').addEventListener('click', function () {
      collectConfig();
      var p = state.cfg.multiWan;
      if (p.connections.length >= 4) return;
      var n = p.connections.length + 1;
      var usedNames = p.connections.map(function (w) { return w.name; });
      var usedIfaces = p.connections.map(function (w) { return w.interface; });
      var usedTargets = p.connections.map(function (w) { return w.checkTarget; });
      var logicalName = 'wan' + n;
      while (usedNames.indexOf(logicalName) !== -1) { n++; logicalName = 'wan' + n; }
      var targetOptions = ['1.1.1.1','8.8.8.8','9.9.9.9','208.67.222.222'];
      var iface = '';
      var target = targetOptions.filter(function (x) { return usedTargets.indexOf(x) === -1; })[0] || '';
      p.connections.push({ id: 'wan' + (p.connections.length + 1), interface: iface, name: logicalName, type: 'dhcp', priority: p.connections.length + 1,
        checkTarget: target, usePeerDns: true, ip: '', gateway: '', pppoeUser: '', pppoeService: '' });
      renderMultiWanRows(p); onFormChanged();
    });
    $('multiwan-rows').addEventListener('click', function (e) {
      if (!e.target.classList.contains('multiwan-remove')) return;
      collectConfig();
      var p = state.cfg.multiWan, index = Number(e.target.dataset.index);
      if (p.connections.length <= 2 || !Number.isInteger(index)) return;
      p.connections.splice(index, 1);
      p.connections.forEach(function (wan, i) { wan.id = 'wan' + (i + 1); wan.priority = i + 1; });
      renderMultiWanRows(p); onFormChanged();
    });
    $('multiwan-rows').addEventListener('change', function () {
      collectConfig();
      renderLanPortChecks();
      renderBridgePlanEditor();
      onFormChanged();
    });
    ['lan-layout-single','lan-layout-segmented','lan-segment-guest','lan-segment-cameras','lan-vlan-direct','lan-vlan-managed','lan-camera-internet'].forEach(function(id){
      $(id).addEventListener('change', function(){ applyLanPlanFromForm(); updateLanPlanSummary(); });
    });
    ['feature-guest','feature-hotspot','feature-portforward','feature-security','feature-bandwidth','feature-ntp','feature-admin'].forEach(function (id) {
      $(id).addEventListener('change', function () {
        if (id === 'feature-guest') {
          state.cfg.features = state.cfg.features || {};
          state.cfg.features.guest = checked(id);
          if (state.cfg.lan && state.cfg.lan.networkPlan && state.cfg.lan.networkPlan.layout === 'segmented') {
            setChecked('lan-segment-guest', checked(id));
          }
          applyOnboardingChoices();
          state.steps = computeSteps();
          renderStepper();
          return;
        }
        if (id === 'feature-ntp') setChecked('ntp-enabled', checked(id));
        if (id === 'feature-admin') setChecked('admin-enabled', checked(id));
        if (id === 'feature-portforward') setChecked('pf-enabled', checked(id));
        if (id === 'feature-security') setChecked('sec-enabled', checked(id));
        if (id === 'feature-bandwidth') setChecked('bw-enabled', checked(id));
        state.cfg.features = state.cfg.features || {}; state.cfg.features.guest = checked('feature-guest'); state.cfg.features.hotspot = checked('feature-hotspot');
        updateExtrasFields(); updateFeatureFields(); state.steps = computeSteps(); renderStepper();
      });
    });

    // کارت‌های سناریو
    Array.prototype.forEach.call(document.querySelectorAll('.scenario-card[data-scenario]'), function (card) {
      card.addEventListener('click', function () {
        onScenarioChange(card.dataset.scenario);
      });
    });

    // انتخاب VLAN (گام اول)
    Array.prototype.forEach.call(document.querySelectorAll('.vlan-choice'), function (card) {
      card.addEventListener('click', function () {
        onVlanChoice(card.dataset.vlan === 'yes');
      });
    });

    // پیشنهادهای مرحله WAN برای کاربرانی که نوع اتصال را نمی‌دانند.
    Array.prototype.forEach.call(document.querySelectorAll('[data-wan-topology-suggestion]'), function (button) {
      button.addEventListener('click', function () {
        var mode = button.getAttribute('data-wan-topology-suggestion');
        var radio = document.querySelector('input[name="wan-topology"][value="' + mode + '"]');
        if (radio) { radio.checked = true; radio.dispatchEvent(new Event('change', { bubbles: true })); }
      });
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-wan-type-suggestion]'), function (button) {
      button.addEventListener('click', function () {
        var type = button.getAttribute('data-wan-type-suggestion');
        var radio = document.querySelector('input[name="wan-type"][value="' + type + '"]');
        if (radio) { radio.checked = true; radio.dispatchEvent(new Event('change', { bubbles: true })); }
      });
    });
    // تغییرات فرم
    $('content').addEventListener('input', onFormChanged);
    $('content').addEventListener('change', function (e) {
      if (e.target.name === 'wan-topology') {
        collectConfig();
        A.applyWanTopology(state.cfg, e.target.value, val('wan-modem-ip'), val('wan-modem-prefix'));
        A.normalizeLanPorts(state.cfg);
        applyConfig(state.cfg);
      }
      if ((e.target.id === 'wan-modem-ip' || e.target.id === 'wan-modem-prefix') &&
          document.querySelector('input[name="wan-topology"]:checked').value === 'router') {
        collectConfig(); A.applyWanTopology(state.cfg, 'router', val('wan-modem-ip'), val('wan-modem-prefix'));
        A.normalizeLanPorts(state.cfg); applyConfig(state.cfg);
      }
      if (e.target.id === 'wan-interface') {
        collectConfig();
        var medium = Wan ? Wan.inferMedium(state.cfg.wan, state.cfg.hardware) : 'ethernet';
        state.cfg.wan.medium = medium;
        if (medium !== 'ethernet' && document.querySelector('input[name="wan-topology"]:checked').value === 'router') {
          var bridgeRadio = document.querySelector('input[name="wan-topology"][value="bridge"]');
          if (bridgeRadio) bridgeRadio.checked = true;
          A.applyWanTopology(state.cfg, 'bridge', val('wan-modem-ip'), val('wan-modem-prefix'));
        }
        A.normalizeLanPorts(state.cfg); renderLanPortChecks();
      renderBridgePlanEditor(); updateWanFields();
      }
      if (e.target.id === 'wan-name') { collectConfig(); A.normalizeLanPorts(state.cfg); renderLanPortChecks();
      renderBridgePlanEditor(); }
      if (e.target.name === 'wan-type' || e.target.id === 'wan-vlan-enabled' || e.target.id === 'sel-version') updateWanFields();
      if (e.target.id === 'lan-dhcp-enabled') updateWanFields();
      if (e.target.name === 'bw-mode') updateExtrasFields();
      if (e.target.id === 'pf-enabled' || e.target.id === 'sec-enabled' || e.target.id === 'bw-enabled') updateExtrasFields();
      onFormChanged();
    });

    // افزودن قاعده‌ی پورت فوروارد
    $('btn-add-pf').addEventListener('click', function () {
      collectConfig();
      if (!state.cfg.extras.portForward.rules.length) {
        state.cfg.extras.portForward.rules.push({ name: 'DVR', protocol: 'tcp', dstPort: '8008', toIp: '', toPort: '80' });
      } else {
        state.cfg.extras.portForward.rules.push({ name: '', protocol: 'tcp', dstPort: '', toIp: '', toPort: '' });
      }
      renderPfRows();
      onFormChanged();
    });

    // جداول پویا
    $('btn-add-vlan').addEventListener('click', function () {
      collectConfig();
      var nextId = 10;
      var used = state.cfg.vlans.map(function (v) { return Number(v.id); });
      while (used.indexOf(nextId) !== -1) nextId += 10;
      state.cfg.vlans.push({
        id: nextId, name: 'vlan' + nextId,
        subnet: '192.168.' + nextId + '.0/24', gateway: '192.168.' + nextId + '.1',
        dhcpEnabled: true, dhcpStart: '192.168.' + nextId + '.100', dhcpEnd: '192.168.' + nextId + '.200', lease: '1d',
      });
      renderVlanRows();
      renderPortRows();
      renderDhcpPlanEditor();
      updateGuestOptions();
      onFormChanged();
    });

    $('btn-add-port').addEventListener('click', function () {
      collectConfig();
      state.cfg.ports.push({ interface: '', isTrunk: false, isAccess: true, tagged: [], untagged: null });
      renderPortRows();
      onFormChanged();
    });

    $('btn-add-user').addEventListener('click', function () {
      collectConfig();
      state.cfg.hotspot.users.push({ name: 'user' + (state.cfg.hotspot.users.length + 1), profile: 'up-default', rateLimit: '', comment: '' });
      renderHsUserRows();
      onFormChanged();
    });

    // حذف ردیف‌ها
    document.addEventListener('click', function (e) {
      if (!e.target.classList || !e.target.classList.contains('btn-remove')) return;
      var row = e.target.closest('.dyn-row');
      if (!row) return;
      if (row.classList.contains('vlan-row')) {
        collectConfig();
        state.cfg.vlans.splice(Number(row.dataset.idx), 1);
        renderVlanRows();
        renderPortRows();
        renderDhcpPlanEditor();
        updateGuestOptions();
      } else if (row.classList.contains('port-row')) {
        collectConfig();
        state.cfg.ports.splice(Number(row.dataset.idx), 1);
        renderPortRows();
      } else if (row.classList.contains('hs-user-row')) {
        collectConfig();
        state.cfg.hotspot.users.splice(Number(row.dataset.idx), 1);
        renderHsUserRows();
      } else if (row.classList.contains('pf-row')) {
        collectConfig();
        state.cfg.extras.portForward.rules.splice(Number(row.dataset.idx), 1);
        renderPfRows();
      }
      onFormChanged();
    });

    // تغییر شناسه/نام VLAN گزینه‌های پورت‌ها را به‌روز می‌کند
    $('vlans-container').addEventListener('change', function (e) {
      if (e.target.classList && (e.target.classList.contains('v-id') || e.target.classList.contains('v-name'))) {
        collectConfig();
        renderPortRows();
        renderInterfaceDatalist();
        renderDhcpPlanEditor();
        updateGuestOptions();
      }
    });
  }

  /* ------------------------------- شروع -------------------------------- */

  function init() {
    var settings = S.loadSettings() || {};
    state.mode = settings.mode === 'pro' ? 'pro' : 'simple';

    var autosave = S.loadAutosave();
    var cfg = autosave && autosave.cfg ? autosave.cfg : T.defaultConfig('basic');
    if (autosave && autosave.cfg) {
      if (!cfg.hardware) cfg.hardware = H.inferFromConfig(cfg);
    } else {
      cfg.hardware = H.createProfile('custom');
      cfg.wan.interface = '';
      cfg.lan.ports = [];
      cfg.hotspot.interface = '';
    }
    if (settings.routerosVersion && (!cfg.routerosVersion)) cfg.routerosVersion = settings.routerosVersion;
    var onboarding = A.resolveOnboarding(cfg, settings);
    state.profile = onboarding.profile;
    state.level = onboarding.level;
    state.mode = state.level === 'advanced' ? 'pro' : 'simple';

    renderTemplates();
    bindToolbar();
    bindEvents();
    if(!cfg.wan.connectionMode)cfg.wan.connectionMode=cfg.wan.type==='dhcp'?'router':'bridge';
    if(!cfg.wan.modemIp)cfg.wan.modemIp='192.168.1.1';
    if(!cfg.wan.modemPrefix)cfg.wan.modemPrefix=24;
    if(cfg.wan.connectionMode==='router')A.applyWanTopology(cfg,'router',cfg.wan.modemIp,cfg.wan.modemPrefix);
    applyConfig(cfg);
    updateOnboardingSummary();
    updateDesignQuestionVisibility();
    refreshSavedList();
    if (autosave) status('آخرین وضعیت فرم بازیابی شد (ذخیره‌ی خودکار مرورگر).');
  }

  window.MikroTikUI = { init: init, invalidateVpnPanel: invalidateVpnPanel };
})();
