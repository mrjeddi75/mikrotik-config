/*
 * tests.js — تست‌های واحد منطق اعتبارسنجی و تولید دستور
 * اجرا با Node:  node tests/tests.js
 * اجرا در مرورگر: باز کردن tests/index.html
 * هیچ وابستگی به DOM یا فریم‌ورک تست ندارد.
 */
(function () {
  'use strict';

  var isNode = typeof module !== 'undefined' && module.exports;
  var V = isNode ? require('../js/validation.js') : window.MikroTikValidation;
  var G = isNode ? require('../js/generator.js') : window.MikroTikGenerator;
  var T = isNode ? require('../js/templates.js') : window.MikroTikTemplates;
  var A = isNode ? require('../js/assistant.js') : window.MikroTikAssistant;
  var VPN = isNode ? require('../js/vpn.js') : window.MikroTikVpn;
  var LegacyVPN = isNode ? require('../js/legacy-vpn.js') : window.MikroTikLegacyVpn;
  var VPNWizard = isNode ? require('../js/vpn-wizard.js') : window.MikroTikVpnWizard;
  var OperationCenter = isNode ? require('../js/operation-center.js') : window.MikroTikOperationCenter;
  var HardwareProfile = isNode ? require('../js/hardware-profile.js') : window.MikroTikHardwareProfile;
  var MultiWan = isNode ? require('../js/multiwan.js') : window.MikroTikMultiWan;
  var Wan = isNode ? require('../js/wan.js') : window.MikroTikWan;

  /* ------------------------------ هارنس تست ------------------------------ */
  var passed = 0, failed = 0, failures = [];
  var logLines = [];

  function log(msg) {
    logLines.push(msg);
    if (typeof document !== 'undefined') {
      var el = document.getElementById('log');
      if (el) {
        var line = document.createElement('div');
        line.className = msg.indexOf('✗') === 0 ? 'fail' : (msg.indexOf('✓') === 0 ? 'pass' : '');
        line.textContent = msg;
        el.appendChild(line);
      }
    } else if (typeof console !== 'undefined') {
      console.log(msg);
    }
  }

  function test(name, fn) {
    try {
      fn();
      passed++;
      log('✓ ' + name);
    } catch (e) {
      failed++;
      failures.push({ name: name, error: e });
      log('✗ ' + name + ' :: ' + (e && e.message ? e.message : e));
    }
  }

  function assert(cond, msg) {
    if (!cond) throw new Error(msg || 'assertion failed');
  }

  function assertEq(actual, expected, msg) {
    if (actual !== expected) {
      throw new Error((msg || 'assertEq') + ' — expected=' + JSON.stringify(expected) + ' actual=' + JSON.stringify(actual));
    }
  }

  function hasIssue(issues, level, fieldSubstr, msgSubstr) {
    return issues.some(function (i) {
      return i.level === level &&
        (fieldSubstr === null || String(i.field).indexOf(fieldSubstr) !== -1) &&
        (msgSubstr === null || String(i.message).indexOf(msgSubstr) !== -1);
    });
  }

  function noErrors(issues, label) {
    var errs = issues.filter(function (i) { return i.level === 'error'; });
    assert(errs.length === 0, (label || 'noErrors') + ' — خطاهای غیرمنتظره: ' + errs.map(function (e) { return e.message; }).join(' | '));
  }

  test('دستیار LAN: پورت WAN از فهرست پورت‌های LAN حذف می‌شود', function () {
    var cfg = T.defaultConfig('basic');
    cfg.wan.interface = 'ether2';
    cfg.lan.ports = ['ether2', 'ether3', 'ether4'];
    A.normalizeLanPorts(cfg);
    assertEq(cfg.lan.ports.join(','), 'ether3,ether4', 'WAN port must not remain in LAN');
  });

  test('دستیار LAN: نام فعلی و نام جدید WAN هر دو رزرو می‌شوند', function () {
    var cfg = T.defaultConfig('basic');
    cfg.wan.interface = 'ether1';
    cfg.wan.name = 'internet';
    cfg.lan.ports = ['ether1', 'ether2', 'internet', 'ether3'];
    A.normalizeLanPorts(cfg);
    assertEq(cfg.lan.ports.join(','), 'ether2,ether3', 'WAN interface aliases must be excluded');
  });

  test('دستیار LAN: اگر همه‌ی پورت‌ها با WAN تداخل داشته باشند، یک پورت آزاد پیشنهاد می‌شود', function () {
    var cfg = T.defaultConfig('basic');
    cfg.wan.interface = 'ether2';
    cfg.wan.name = 'ether2';
    cfg.lan.ports = ['ether2'];
    A.normalizeLanPorts(cfg);
    assertEq(cfg.lan.ports.join(','), 'ether3', 'assistant should choose first free LAN port');
  });

  test('Guest VLAN validation rejects the staff VLAN and camera VLAN', function () {
    var cfg = T.defaultConfig('basic');
    A.configureLanPlan(cfg, { layout: 'segmented', guest: true, cameras: true, managedSwitch: false });
    cfg.guest.vlanId = 10;
    assert(hasIssue(V.validateProject(cfg), 'error', 'guest.vlanId', 'کارکنان'), 'staff VLAN must not be selectable as guest');
    cfg.vlans.filter(function (vn) { return vn.id === 10; })[0].name = 'office';
    assert(hasIssue(V.validateProject(cfg), 'error', 'guest.vlanId', 'کارکنان'), 'renamed staff VLAN must not be selectable as guest');
    cfg.vlans.filter(function (vn) { return vn.id === 10; })[0].name = 'staff';
    cfg.guest.vlanId = 30;
    assert(hasIssue(V.validateProject(cfg), 'error', 'guest.vlanId', 'دوربین‌ها'), 'camera VLAN must not be selectable as guest');
    cfg.guest.vlanId = 20;
    assert(!hasIssue(V.validateProject(cfg), 'error', 'guest.vlanId', 'VLAN مهمان'), 'dedicated guest VLAN should remain valid');
  });

  test('دستیار شبکه: شبکه‌های کارکنان، مهمان و دوربین‌ها را با پورت‌های مستقل می‌سازد', function () {
    var cfg = T.defaultConfig('basic');
    var result = A.configureLanPlan(cfg, { layout: 'segmented', guest: true, cameras: true, managedSwitch: false });
    assert(result.ok, 'segmented plan should be accepted');
    assertEq(cfg.scenario, 'vlan', 'segmentation must use VLAN scenario');
    assertEq(cfg.vlans.map(function(v){return v.name;}).join(','), 'staff,guest,cameras', 'expected network groups');
    assertEq(cfg.ports.map(function(p){return p.interface + ':' + p.untagged;}).join(','), 'ether2:10,ether3:20,ether4:30', 'each network gets a separate access port');
    assertEq(cfg.features.guest, true, 'guest isolation feature should be enabled');
    noErrors(V.validateProject(cfg), 'segmented direct-port plan');
    var output = G.generateProject(cfg, { now: '2026-01-01T00:00:00Z' }).rsc;
    assert(output.indexOf('vlan-ids=10') !== -1 && output.indexOf('vlan-ids=20') !== -1 && output.indexOf('vlan-ids=30') !== -1, 'output must include each VLAN');
  });

  test('دستیار شبکه: برای سوییچ مدیریتی یک Trunk با همه VLANها می‌سازد', function () {
    var cfg = T.defaultConfig('basic');
    var result = A.configureLanPlan(cfg, { layout: 'segmented', guest: true, cameras: false, managedSwitch: true });
    assert(result.ok, 'managed-switch plan should be accepted');
    assertEq(cfg.ports.length, 1, 'one uplink only');
    assertEq(cfg.ports[0].interface, 'ether2', 'first free port is uplink');
    assertEq(cfg.ports[0].isTrunk, true, 'uplink must be trunk');
    assertEq(cfg.ports[0].tagged.join(','), '10,20', 'trunk must carry selected VLANs');
    noErrors(V.validateProject(cfg), 'managed switch plan');
  });

  test('دستیار شبکه: پورت WAN و نام آن از انتخاب پورت‌های شبکه جدا حذف می‌شوند', function () {
    var cfg = T.defaultConfig('basic');
    cfg.wan.interface = 'ether2';
    cfg.wan.name = 'ether3';
    A.configureLanPlan(cfg, { layout: 'segmented', guest: true, cameras: false, managedSwitch: false });
    assertEq(cfg.ports.map(function(p){return p.interface;}).join(','), 'ether4,ether5', 'WAN physical and alias must not be used by LAN');
  });

  test('دستیار شبکه: بدون انتخاب بخش دوم، طرح چندشبکه‌ای را نمی‌پذیرد', function () {
    var cfg = T.defaultConfig('basic');
    var result = A.configureLanPlan(cfg, { layout: 'segmented', guest: false, cameras: false, managedSwitch: false });
    assertEq(result.ok, false, 'a segmented plan needs at least two network groups');
  });

  test('دستیار شبکه: انتخاب یک شبکه، سناریوی پایه را حفظ می‌کند', function () {
    var cfg = T.defaultConfig('vlan');
    var result = A.configureLanPlan(cfg, { layout: 'single', guest: false, cameras: false, managedSwitch: false });
    assert(result.ok, 'single plan should be accepted');
    assertEq(cfg.scenario, 'basic', 'single network should use basic generator');
    assertEq(cfg.features.guest, false, 'guest feature should be disabled');
  });

  test('دستیار: پروفایل خانه و سازمان کوچک هر دو سناریوی پایه دارند اما هویتشان حفظ می‌شود', function () {
    assertEq(A.resolveScenario('home', { guest: false }), 'basic', 'سناریوی خانه');
    assertEq(A.resolveScenario('small', { guest: false }), 'basic', 'سناریوی سازمان کوچک');
    assertEq(A.resolveOnboarding({ scenario: 'basic' }, { profile: 'home', level: 'simple' }).profile, 'home', 'پروفایل خانه');
    assertEq(A.resolveOnboarding({ scenario: 'basic' }, { profile: 'small', level: 'simple' }).profile, 'small', 'پروفایل سازمان کوچک نباید به خانه تبدیل شود');
  });

  test('دستیار: نیاز به شبکه مهمان به‌صورت خودکار سناریوی VLAN را انتخاب می‌کند', function () {
    assertEq(A.resolveScenario('home', { guest: true }), 'vlan', 'خانه با شبکه مهمان');
    assertEq(A.resolveScenario('small', { guest: true }), 'vlan', 'دفتر کوچک با شبکه مهمان');
    assertEq(A.resolveScenario('enterprise', { guest: false }), 'vlan', 'سازمان بزرگ');
  });

  test('دستیار: سطح ساده/پیشرفته از تنظیمات ذخیره‌شده بازیابی می‌شود', function () {
    assertEq(A.resolveOnboarding({ scenario: 'basic' }, { profile: 'small', level: 'advanced' }).level, 'advanced', 'سطح پیشرفته');
    assertEq(A.resolveOnboarding({ scenario: 'basic' }, { profile: 'small', mode: 'pro' }).level, 'advanced', 'سازگاری تنظیم قدیمی');
    assertEq(A.resolveOnboarding({ scenario: 'basic' }, { profile: 'enterprise', level: 'simple' }).profile, 'home', 'پروفایل سازمان بزرگ نباید روی سناریوی پایه باقی بماند');
  });

  test('دستیار: افزودن مهمان به پروفایل VLAN موجود، VLAN و پورت مستقل می‌سازد', function () {
    var cfg = T.defaultConfig('vlan');
    cfg.features.guest = true;
    A.ensureGuestNetwork(cfg, T.defaultConfig);
    assertEq(cfg.vlans.length, 2, 'باید یک VLAN مهمان اضافه شود');
    assertEq(cfg.guest.vlanId, 20, 'شناسه VLAN مهمان');
    assert(cfg.ports[0].tagged.indexOf(20) !== -1, 'پورت Trunk باید VLAN مهمان را حمل کند');
    assert(cfg.ports.some(function (p) { return p.isAccess && Number(p.untagged) === 20; }), 'باید پورت دسترسی مهمان ساخته شود');
    A.ensureGuestNetwork(cfg, T.defaultConfig);
    assertEq(cfg.vlans.length, 2, 'اجرای دوباره نباید VLAN تکراری بسازد');

    var enterprise = T.defaultConfig('vlan');
    enterprise.guest = { enabled: true, vlanId: 10 }; // stale dropdown may still point to LAN
    enterprise.features.guest = true;
    A.ensureGuestNetwork(enterprise, T.defaultConfig);
    assertEq(enterprise.guest.vlanId, 20, 'VLAN اصلی LAN نباید به‌عنوان مهمان انتخاب شود');
    assertEq(enterprise.vlans.length, 2, 'VLAN مهمان باید به پروفایل موجود افزوده شود');
  });

  test('WAN assistant chooses a non-overlapping LAN subnet behind a router modem', function () {
    var cfg=T.defaultConfig('basic'); A.applyWanTopology(cfg,'router','192.168.1.1');
    assertEq(cfg.wan.type,'dhcp','WAN should use DHCP');
    assertEq(cfg.lan.ip,'192.168.2.1/24','LAN should avoid modem subnet');
    assertEq(cfg.lan.dhcpStart,'192.168.2.100','DHCP start should follow LAN subnet');
    assertEq(cfg.lan.dhcpEnd,'192.168.2.200','DHCP end should follow LAN subnet');
  });
  test('WAN assistant uses the configured modem prefix when choosing LAN subnet', function () {
    var cfg = T.defaultConfig('basic');
    cfg.lan.ip = '192.168.11.1/24';
    A.applyWanTopology(cfg, 'router', '192.168.10.1', 23);
    assertEq(cfg.lan.ip, '192.168.1.1/24', 'LAN overlapping the modem /23 should be moved to a free subnet');
    assertEq(cfg.wan.modemPrefix, 23, 'modem prefix should be persisted');
  });

  test('WAN assistant preserves a non-overlapping custom LAN subnet', function () {
    var cfg=T.defaultConfig('basic');cfg.lan.ip='10.20.30.1/24';cfg.lan.dhcpStart='10.20.30.100';cfg.lan.dhcpEnd='10.20.30.200';
    A.applyWanTopology(cfg,'router','192.168.1.1');assertEq(cfg.lan.ip,'10.20.30.1/24','custom LAN should be preserved');
  });
  test('WAN assistant moves an overlapping custom LAN subnet', function () {
    var cfg=T.defaultConfig('basic');cfg.lan.ip='192.168.1.10/24';
    A.applyWanTopology(cfg,'router','192.168.1.1');assertEq(cfg.lan.ip,'192.168.2.1/24','overlap should be resolved');
  });
  test('WAN assistant keeps the selected uplink type in bridge mode', function () {
    var cfg=T.defaultConfig('basic');cfg.wan.type='pppoe';
    A.applyWanTopology(cfg,'bridge','192.168.1.1');assertEq(cfg.wan.type,'pppoe','bridge should preserve PPPoE choice');
  });
  test('WAN static validation rejects network/broadcast interface addresses and gateways', function () {
    var cfg = T.defaultConfig('basic');
    cfg.wan.type = 'static';
    cfg.wan.ip = '192.168.10.0/24';
    cfg.wan.gateway = '192.168.10.1';
    assert(hasIssue(V.validateProject(cfg), 'error', 'wan.ip', 'Network'), 'WAN network address must be rejected');
    cfg.wan.ip = '192.168.10.2/24';
    cfg.wan.gateway = '192.168.10.255';
    assert(hasIssue(V.validateProject(cfg), 'error', 'wan.gateway', 'Broadcast'), 'WAN broadcast gateway must be rejected');
    cfg.wan.gateway = '192.168.10.2';
    assert(hasIssue(V.validateProject(cfg), 'error', 'wan.gateway', 'یکسان'), 'WAN gateway equal to interface IP must be rejected');
  });

  test('WAN static validation rejects an out-of-subnet gateway', function () {
    var cfg = T.defaultConfig('basic');
    cfg.wan.connectionMode = 'bridge';
    cfg.wan.type = 'static';
    cfg.wan.ip = '192.0.2.10/24';
    cfg.wan.gateway = '198.51.100.1';
    assert(hasIssue(V.validateProject(cfg), 'error', 'wan.gateway', 'خارج از زیرشبکه'), 'out-of-subnet gateway must be rejected when on-link routing is unsupported');
  });

  test('WAN static validation rejects unsupported /31 and /32 prefixes', function () {
    var cfg = T.defaultConfig('basic');
    cfg.wan.type = 'static';
    cfg.wan.ip = '192.0.2.0/31';
    cfg.wan.gateway = '192.0.2.1';
    assert(hasIssue(V.validateProject(cfg), 'error', 'wan.ip', '/31 و /32'), 'unsupported /31 prefix must be rejected');
    cfg.wan.ip = '192.0.2.10/32';
    assert(hasIssue(V.validateProject(cfg), 'error', 'wan.ip', '/31 و /32'), 'unsupported /32 prefix must be rejected');
  });

  test('WAN validation rejects an invalid modem address in router mode', function () {
    var cfg=T.defaultConfig('basic');cfg.wan.connectionMode='router';cfg.wan.modemIp='192.168.1.999';
    assert(hasIssue(V.validateProject(cfg),'error','wan.modemIp',null),'invalid modem IP should be rejected');
  });

  test('دستیار VLAN: رنج کارکنان با شبکه مودم تداخل ندارد', function () {
    var cfg = T.defaultConfig('basic');
    cfg.wan.connectionMode = 'router';
    cfg.wan.modemIp = '192.168.10.1';
    var result = A.configureLanPlan(cfg, { layout: 'segmented', guest: true, cameras: true, managedSwitch: false });
    assert(result.ok, 'segmented plan should be generated');
    assertEq(cfg.vlans[0].subnet, '192.168.11.0/24', 'allocator should choose the next free subnet after the preferred range');
    assert(!V.cidrsOverlap(cfg.vlans[0].subnet, '192.168.10.1/24'), 'staff VLAN must not overlap modem network');
    noErrors(V.validateProject(cfg), 'modem collision avoidance');
  });

  test('دستیار VLAN: رنج‌های همه شبکه‌ها با WAN ثابت تداخل ندارند', function () {
    var cfg = T.defaultConfig('basic');
    cfg.wan.connectionMode = 'bridge';
    cfg.wan.type = 'static';
    cfg.wan.ip = '192.168.20.2/24';
    cfg.wan.gateway = '192.168.20.1';
    var result = A.configureLanPlan(cfg, { layout: 'segmented', guest: true, cameras: true, managedSwitch: false });
    assert(result.ok, 'segmented plan should be generated');
    assert(!V.cidrsOverlap(cfg.vlans[0].subnet, cfg.wan.ip), 'staff must not overlap static WAN');
    assert(!V.cidrsOverlap(cfg.vlans[1].subnet, cfg.wan.ip), 'guest must not overlap static WAN');
    assert(!V.cidrsOverlap(cfg.vlans[2].subnet, cfg.wan.ip), 'cameras must not overlap static WAN');
    noErrors(V.validateProject(cfg), 'static WAN collision avoidance');
  });

  test('اعتبارسنجی VLAN: همپوشانی با شبکه مودم در حالت Router رد می‌شود', function () {
    var cfg = vlanCfg();
    cfg.wan.connectionMode = 'router';
    cfg.wan.modemIp = '192.168.10.1';
    assert(hasIssue(V.validateProject(cfg), 'error', 'vlans', 'شبکه‌ی مودم'), 'modem subnet overlap should be rejected');
  });

  test('اعتبارسنجی VLAN: Prefix واقعی مودم به‌جای فرض /24 بررسی می‌شود', function () {
    var cfg = vlanCfg();
    cfg.wan.connectionMode = 'router';
    cfg.wan.modemIp = '192.168.10.129';
    cfg.wan.modemPrefix = 25;
    cfg.vlans = [
      { id: 10, name: 'office', subnet: '192.168.10.0/25', gateway: '192.168.10.1', dhcpEnabled: true, dhcpStart: '192.168.10.10', dhcpEnd: '192.168.10.100', lease: '1d' }
    ];
    cfg.ports = [{ interface: 'ether2', isTrunk: true, isAccess: false, tagged: [10], untagged: null }];
    assert(!hasIssue(V.validateProject(cfg), 'error', 'vlans', 'شبکه‌ی مودم'), 'non-overlapping /25 subnets must not be rejected');
  });

  test('شبکه دوربین: NVR معتبر باید در شبکه کارکنان باشد', function () {
    var cfg = T.defaultConfig('basic');
    A.configureLanPlan(cfg, { layout: 'segmented', cameras: true, nvrIp: '192.168.10.10' });
    noErrors(V.validateProject(cfg), 'valid NVR address');
    cfg.lan.networkPlan.nvrIp = '192.168.99.10';
    assert(hasIssue(V.validateProject(cfg), 'error', 'nvrIp', 'شبکه کارکنان'), 'NVR outside staff subnet should be rejected');
  });

  test('فایروال دوربین: فقط NVR مجاز است و قاعده‌های منع قبل از سایر قواعد قرار می‌گیرند', function () {
    var cfg = T.defaultConfig('basic');
    A.configureLanPlan(cfg, { layout: 'segmented', cameras: true, nvrIp: '192.168.10.10' });
    var r = G.generateProject(cfg, { now: FIXED_NOW }).rsc;
    var allow = r.indexOf('src-address=192.168.10.10 action=accept');
    var denyStaff = r.indexOf('ممنوعیت دسترسی سایر دستگاه‌های شبکه کارکنان به دوربین‌ها');
    var denyCamera = r.indexOf('دوربین‌ها: ممنوعیت دسترسی به شبکه‌های داخلی');
    assert(allow !== -1, 'NVR allow rule missing');
    assert(denyStaff !== -1 && denyCamera !== -1, 'camera deny rules missing');
    assert(allow < denyStaff && denyStaff < denyCamera, 'NVR allow must precede deny rules');
    assert(r.indexOf('dst-address=192.168.10.10 connection-state=established,related action=accept') !== -1, 'NVR return traffic must be allowed');
    assert(r.indexOf('/interface list member add list=CAMERAS interface=vlan30-cameras') !== -1, 'camera interface list missing');
    assert(r.indexOf('/interface list member add list=LAN interface=vlan30-cameras') === -1, 'camera VLAN must not be in LAN list');
  });

  test('فایروال دوربین: دسترسی اینترنت به‌صورت پیش‌فرض مجاز و صریح است', function () {
    var cfg = T.defaultConfig('basic');
    A.configureLanPlan(cfg, { layout: 'segmented', cameras: true });
    var r = G.generateProject(cfg, { now: FIXED_NOW }).rsc;
    assert(r.indexOf('in-interface=vlan30-cameras out-interface-list=WAN action=accept') !== -1, 'camera internet allow rule missing');
    assert(r.indexOf('دوربین‌ها: مسدودسازی دسترسی به اینترنت') === -1, 'default policy must not block camera internet');
  });

  test('فایروال دوربین: با انتخاب کاربر، دسترسی اینترنت مسدود می‌شود', function () {
    var cfg = T.defaultConfig('basic');
    A.configureLanPlan(cfg, { layout: 'segmented', cameras: true, cameraInternet: false });
    var r = G.generateProject(cfg, { now: FIXED_NOW }).rsc;
    var replyAllow = r.indexOf('in-interface=vlan30-cameras out-interface-list=WAN connection-state=established,related connection-nat-state=dstnat action=accept');
    var internetDrop = r.indexOf('in-interface=vlan30-cameras out-interface-list=WAN action=drop');
    assert(replyAllow !== -1 && internetDrop !== -1 && replyAllow < internetDrop, 'DNAT replies must be allowed before camera outbound Internet drop');
    assert(r.indexOf('دوربین‌ها: اجازه دسترسی به اینترنت') === -1, 'camera internet must not be allowed');
  });

  test('فایروال دوربین: با مسدود بودن اینترنت خروجی، پاسخ Port Forward همچنان مجاز است', function () {
    var cfg = T.defaultConfig('basic');
    A.configureLanPlan(cfg, { layout: 'segmented', cameras: true, cameraInternet: false });
    var cameraIp = cfg.vlans.filter(function (vn) { return vn.name === 'cameras'; })[0].gateway.split('.').slice(0, 3).join('.') + '.50';
    cfg.extras.portForward = { enabled: true, hairpin: false, rules: [
      { name: 'Camera HTTPS', protocol: 'tcp', dstPort: '8443', toIp: cameraIp, toPort: '443' }
    ] };
    var r = G.generateProject(cfg, { now: FIXED_NOW }).rsc;
    var allowReply = r.indexOf('in-interface=vlan30-cameras out-interface-list=WAN connection-state=established,related connection-nat-state=dstnat action=accept');
    var dropOutbound = r.indexOf('in-interface=vlan30-cameras out-interface-list=WAN action=drop');
    assert(r.indexOf('chain=dstnat protocol=tcp dst-address-type=local dst-port=8443') !== -1, 'camera destination NAT rule missing');
    assert(allowReply !== -1 && dropOutbound !== -1 && allowReply < dropOutbound, 'only DNAT return traffic should bypass outbound block');
  });

  test('دستیار شبکه: تغییر پروفایل تنظیمات NVR و فهرست پورت‌ها را حفظ می‌کند', function () {
    var cfg = T.defaultConfig('basic');
    A.configureLanPlan(cfg, { layout: 'segmented', cameras: true, nvrIp: '192.168.10.10', nvrRestrictPorts: true, nvrTcpPorts: '554,8000', nvrUdpPorts: '554' });
    A.configureLanPlan(cfg, { layout: 'segmented', cameras: true, managedSwitch: true });
    assertEq(cfg.lan.networkPlan.nvrIp, '192.168.10.10', 'NVR IP should survive assistant reconfiguration');
    assertEq(cfg.lan.networkPlan.nvrRestrictPorts, true, 'NVR port restriction toggle should survive assistant reconfiguration');
    assertEq(cfg.lan.networkPlan.nvrTcpPorts, '554,8000', 'TCP ports should survive assistant reconfiguration');
    assertEq(cfg.lan.networkPlan.nvrUdpPorts, '554', 'UDP ports should survive assistant reconfiguration');
  });

  test('Hairpin NAT: برای مودم Router و WAN پشت NAT خطا می‌دهد', function () {
    var cfg = T.defaultConfig('basic');
    cfg.extras.portForward = { enabled: true, hairpin: true, rules: [{ name: 'Web', protocol: 'tcp', dstPort: '443', toIp: '192.168.1.10', toPort: '443' }] };
    assert(hasIssue(V.validateProject(cfg), 'error', 'pf.hairpin', 'Bridge'), 'hairpin must reject router-modem topology');
  });

  test('Hairpin NAT: برای مودم Bridge قواعد DNAT داخلی و SNAT برگشت تولید می‌شود', function () {
    var cfg = T.defaultConfig('basic');
    cfg.wan.connectionMode = 'bridge';
    cfg.extras.portForward = { enabled: true, hairpin: true, rules: [{ name: 'Web', protocol: 'tcp', dstPort: '443', toIp: '192.168.1.10', toPort: '8443' }] };
    noErrors(V.validateProject(cfg), 'hairpin with bridged modem');
    var r = G.generateProject(cfg, { now: FIXED_NOW }).rsc;
    assert(r.indexOf('chain=dstnat protocol=tcp dst-address-type=local dst-port=443 in-interface-list=LAN action=dst-nat to-addresses=192.168.1.10 to-ports=8443') !== -1, 'LAN hairpin DNAT missing');
    assert(r.indexOf('chain=srcnat in-interface-list=LAN out-interface-list=LAN connection-nat-state=dstnat dst-address=192.168.1.10 action=masquerade') !== -1, 'hairpin SNAT missing');
  });

  test('Hairpin NAT: بدون انتخاب کاربر قواعد Hairpin تولید نمی‌شود', function () {
    var cfg = T.defaultConfig('basic');
    cfg.extras.portForward = { enabled: true, hairpin: false, rules: [{ name: 'Web', protocol: 'tcp', dstPort: '443', toIp: '192.168.1.10', toPort: '443' }] };
    var r = G.generateProject(cfg, { now: FIXED_NOW }).rsc;
    assert(r.indexOf('Hairpin فوروارد') === -1, 'Hairpin must remain opt-in');
  });

  test('VLAN isolation: مهمان و دوربین حتی بدون بسته امنیت پایه در IPv4 و IPv6 ایزوله‌اند', function () {
    var cfg = T.defaultConfig('vlan');
    A.configureLanPlan(cfg, { layout: 'segmented', guest: true, cameras: true, managedSwitch: false, cameraInternet: true });
    cfg.extras.security.enabled = false;
    var r = G.generateProject(cfg, { now: FIXED_NOW }).rsc;
    assert(r.indexOf('chain=input in-interface-list=GUEST action=drop') !== -1, 'IPv4 guest router access must be blocked');
    assert(r.indexOf('chain=input in-interface-list=CAMERAS action=drop') !== -1, 'IPv4 camera router access must be blocked');
    assert(r.indexOf('chain=input in-interface-list=GUEST protocol=udp dst-port=67 action=accept') !== -1, 'guest DHCP must remain available');
    assert(r.indexOf('chain=input in-interface-list=CAMERAS protocol=udp dst-port=67 action=accept') !== -1, 'camera DHCP must remain available');
    assert(r.indexOf('chain=input in-interface-list=GUEST protocol=icmpv6 action=accept') !== -1, 'guest IPv6 neighbor discovery must remain available');
    assert(r.indexOf('chain=input in-interface-list=CAMERAS protocol=icmpv6 action=accept') !== -1, 'camera IPv6 neighbor discovery must remain available');
    assert(r.indexOf('chain=input in-interface-list=GUEST action=drop') !== -1, 'IPv6 guest router access must be blocked');
    assert(r.indexOf('chain=input in-interface-list=CAMERAS action=drop') !== -1, 'IPv6 camera router access must be blocked');
    assert(r.indexOf('chain=forward in-interface-list=GUEST out-interface-list=!WAN action=drop') !== -1, 'IPv6 guest-to-internal traffic must be blocked');
    assert(r.indexOf('chain=forward in-interface-list=!WAN out-interface-list=GUEST action=drop') !== -1, 'IPv6 internal-to-guest traffic must be blocked');
    assert(r.indexOf('chain=forward in-interface-list=WAN out-interface-list=GUEST connection-state=established,related action=accept') !== -1, 'only WAN return traffic to guest should be accepted');
    assert(r.indexOf('chain=forward in-interface-list=WAN out-interface-list=CAMERAS connection-state=established,related action=accept') !== -1, 'only WAN return traffic to cameras should be accepted');
    assert(r.indexOf('chain=forward connection-state=established,related,untracked action=accept') === -1, 'standalone segment rules must not globally accept established traffic');
    assert(r.indexOf('chain=forward in-interface-list=GUEST out-interface-list=WAN action=accept') !== -1, 'IPv6 guest Internet must remain available');
    assert(r.indexOf('chain=forward in-interface-list=CAMERAS out-interface-list=!WAN action=drop') !== -1, 'IPv6 camera-to-internal traffic must be blocked');
    assert(r.indexOf('chain=forward in-interface-list=CAMERAS out-interface-list=WAN action=accept') !== -1, 'IPv6 camera Internet must follow default allow policy');
    assert(r.indexOf('mikrotik-config:segment-forward6-anchor') !== -1, 'standalone IPv6 segmentation anchor missing');
  });

  test('VLAN isolation: فایروال کامل IPv6 از تولید قواعد مستقل و تکراری جلوگیری می‌کند', function () {
    var cfg = T.defaultConfig('vlan');
    A.configureLanPlan(cfg, { layout: 'segmented', guest: true, cameras: true, managedSwitch: false, cameraInternet: false });
    cfg.extras.security.enabled = true;
    cfg.extras.security.ipv6Enabled = true;
    var r = G.generateProject(cfg, { now: FIXED_NOW }).rsc;
    assert(r.indexOf('mikrotik-config:segment-forward6-anchor') === -1, 'standalone IPv6 segmentation must not duplicate full firewall');
    assert(r.indexOf('chain=forward in-interface-list=CAMERAS out-interface-list=WAN action=drop') !== -1, 'full IPv6 firewall must honor camera Internet opt-out');
    assert(r.indexOf('chain=input in-interface-list=CAMERAS action=drop') !== -1, 'full IPv4 firewall must restrict camera access to router');
  });

  test('RouterOS v6: قواعد مستقل IPv6 بدون انتخاب فایروال IPv6 تولید نمی‌شوند', function () {
    var cfg = T.defaultConfig('vlan');
    cfg.routerosVersion = '6';
    A.configureLanPlan(cfg, { layout: 'segmented', guest: true, cameras: true, managedSwitch: false });
    cfg.extras.security.enabled = false;
    var r = G.generateProject(cfg, { now: FIXED_NOW }).rsc;
    assert(r.indexOf('/ipv6 firewall filter') === -1, 'RouterOS v6 IPv6 package must not be assumed');
    assert(hasIssue(V.validateProject(cfg), 'warning', 'routerosVersion', 'بسته IPv6'), 'RouterOS v6 optional IPv6 package warning missing');
  });

  test('VLAN isolation: وجود VLAN دوربین بدون networkPlan باعث خطا نمی‌شود', function () {
    var cfg = T.defaultConfig('vlan');
    A.configureLanPlan(cfg, { layout: 'segmented', cameras: true, managedSwitch: false });
    cfg.lan.networkPlan = undefined;
    cfg.extras.security.enabled = true;
    cfg.extras.security.ipv6Enabled = true;
    var r = G.generateProject(cfg, { now: FIXED_NOW }).rsc;
    assert(r.indexOf('chain=forward in-interface-list=CAMERAS out-interface-list=WAN action=accept') !== -1, 'camera Internet should default to allow when no plan is supplied');
  });

  test('VLAN isolation: با فعال بودن فقط امنیت IPv4، جداسازی مستقل IPv6 حفظ می‌شود', function () {
    var cfg = T.defaultConfig('vlan');
    A.configureLanPlan(cfg, { layout: 'segmented', guest: true, cameras: true, managedSwitch: false, cameraInternet: true });
    cfg.extras.security.enabled = true;
    cfg.extras.security.ipv6Enabled = false;
    var r = G.generateProject(cfg, { now: FIXED_NOW }).rsc;
    assert(r.indexOf('mikrotik-config:segment-forward6-anchor') !== -1, 'IPv6 segmentation must not depend on full IPv6 security toggle');
    assert(r.indexOf('chain=input in-interface-list=GUEST action=drop') !== -1, 'IPv4 full security must restrict guest router access');
  });

  test('IPv6 firewall: DNS مهمان و دوربین در صورت فعال بودن DNS روتر مجاز است', function () {
    var cfg = T.defaultConfig('vlan');
    A.configureLanPlan(cfg, { layout: 'segmented', guest: true, cameras: true, managedSwitch: false });
    cfg.dns.allowRemote = true;
    cfg.extras.security.enabled = true;
    cfg.extras.security.ipv6Enabled = true;
    var r = G.generateProject(cfg, { now: FIXED_NOW }).rsc;
    var guestDnsUdp = r.indexOf('/ipv6 firewall filter add chain=input in-interface-list=GUEST protocol=udp dst-port=53 action=accept');
    var guestDnsTcp = r.indexOf('/ipv6 firewall filter add chain=input in-interface-list=GUEST protocol=tcp dst-port=53 action=accept');
    var cameraDnsUdp = r.indexOf('/ipv6 firewall filter add chain=input in-interface-list=CAMERAS protocol=udp dst-port=53 action=accept');
    var cameraDnsTcp = r.indexOf('/ipv6 firewall filter add chain=input in-interface-list=CAMERAS protocol=tcp dst-port=53 action=accept');
    var drop = r.indexOf('/ipv6 firewall filter add chain=input action=drop');
    assert(guestDnsUdp !== -1 && guestDnsTcp !== -1 && cameraDnsUdp !== -1 && cameraDnsTcp !== -1, 'IPv6 DNS exceptions missing for segmented VLANs');
    assert(guestDnsUdp < drop && guestDnsTcp < drop && cameraDnsUdp < drop && cameraDnsTcp < drop, 'IPv6 DNS exceptions must precede default input drop');
  });

  test('IPv6 firewall: DNS روتر خاموش باشد، DNS استثنای مهمان/دوربین تولید نمی‌شود', function () {
    var cfg = T.defaultConfig('vlan');
    A.configureLanPlan(cfg, { layout: 'segmented', guest: true, cameras: true, managedSwitch: false });
    cfg.dns.allowRemote = false;
    cfg.extras.security.enabled = true;
    cfg.extras.security.ipv6Enabled = true;
    var r = G.generateProject(cfg, { now: FIXED_NOW }).rsc;
    assert(r.indexOf('/ipv6 firewall filter add chain=input in-interface-list=GUEST protocol=udp dst-port=53 action=accept') === -1, 'guest DNS must follow allowRemote=false');
    assert(r.indexOf('/ipv6 firewall filter add chain=input in-interface-list=CAMERAS protocol=tcp dst-port=53 action=accept') === -1, 'camera DNS must follow allowRemote=false');
  });

  test('IPv6 firewall: قواعد input و forward با سیاست امن ساخته می‌شوند', function () {
    var cfg = T.defaultConfig('basic');
    cfg.extras.security.enabled = true;
    cfg.extras.security.ipv6Enabled = true;
    var r = G.generateProject(cfg, { now: FIXED_NOW }).rsc;
    assert(r.indexOf('/ipv6 firewall filter add chain=input protocol=icmpv6 action=accept') !== -1, 'ICMPv6 input rule missing');
    assert(r.indexOf('/ipv6 firewall filter add chain=input action=drop') !== -1, 'IPv6 input default drop missing');
    assert(r.indexOf('chain=forward in-interface-list=LAN out-interface-list=WAN action=accept') !== -1, 'IPv6 LAN to WAN rule missing');
    assert(r.indexOf('chain=forward in-interface-list=WAN out-interface-list=LAN protocol=icmpv6 action=accept') === -1, 'Unrestricted WAN to LAN ICMPv6 must not be accepted');
    var relatedForwardIndex = r.indexOf('chain=forward connection-state=established,related,untracked action=accept');
    var unsolicitedDropIndex = r.indexOf('chain=forward in-interface-list=WAN out-interface-list=LAN connection-state=new action=drop');
    assert(relatedForwardIndex !== -1 && unsolicitedDropIndex !== -1 && relatedForwardIndex < unsolicitedDropIndex, 'Related ICMPv6 errors must be handled before unsolicited WAN traffic is dropped');
    assert(r.indexOf('chain=forward in-interface-list=WAN out-interface-list=LAN connection-state=new action=drop') !== -1, 'IPv6 unsolicited WAN to LAN drop missing');
  });

  test('IPv6 firewall: شبکه مهمان و دوربین‌ها مطابق سیاست IPv4 به اینترنت دسترسی دارند', function () {
    var cfg = T.defaultConfig('basic');
    A.configureLanPlan(cfg, { layout: 'segmented', guest: true, cameras: true, managedSwitch: false, cameraInternet: true });
    cfg.extras.security.enabled = true;
    cfg.extras.security.ipv6Enabled = true;
    var r = G.generateProject(cfg, { now: FIXED_NOW }).rsc;
    assert(r.indexOf('chain=forward in-interface-list=GUEST out-interface-list=WAN action=accept') !== -1, 'IPv6 guest-to-WAN access missing');
    assert(r.indexOf('chain=forward in-interface-list=CAMERAS out-interface-list=WAN action=accept') !== -1, 'IPv6 camera-to-WAN access missing when enabled');
    assert(r.indexOf('chain=forward in-interface-list=GUEST out-interface-list=LAN action=accept') === -1, 'IPv6 guest must not gain access to LAN');
  });

  test('IPv6 firewall: اینترنت دوربین‌ها در صورت انتخاب کاربر مسدود می‌ماند', function () {
    var cfg = T.defaultConfig('basic');
    A.configureLanPlan(cfg, { layout: 'segmented', guest: false, cameras: true, managedSwitch: false, cameraInternet: false });
    cfg.extras.security.enabled = true;
    cfg.extras.security.ipv6Enabled = true;
    var r = G.generateProject(cfg, { now: FIXED_NOW }).rsc;
    assert(r.indexOf('chain=forward in-interface-list=CAMERAS out-interface-list=WAN action=drop') !== -1, 'IPv6 camera-to-WAN drop missing when disabled');
    assert(r.indexOf('chain=forward in-interface-list=CAMERAS out-interface-list=WAN action=accept') === -1, 'IPv6 camera-to-WAN must not be accepted when disabled');
  });

  test('IPv6 firewall: در حالت غیرفعال هیچ دستور IPv6 تولید نمی‌شود', function () {
    var cfg = T.defaultConfig('basic');
    cfg.extras.security.enabled = true;
    var r = G.generateProject(cfg, { now: FIXED_NOW }).rsc;
    assert(r.indexOf('/ipv6 firewall filter') === -1, 'IPv6 firewall must be opt-in');
  });

  test('فایروال دوربین: محدودسازی NVR فقط پورت‌های تعیین‌شده را مجاز می‌کند', function () {
    var cfg = T.defaultConfig('basic');
    A.configureLanPlan(cfg, { layout: 'segmented', cameras: true, nvrIp: '192.168.10.10', nvrRestrictPorts: true, nvrTcpPorts: '80,443,554', nvrUdpPorts: '554' });
    noErrors(V.validateProject(cfg), 'valid NVR port restrictions');
    var r = G.generateProject(cfg, { now: FIXED_NOW }).rsc;
    assert(r.indexOf('src-address=192.168.10.10 protocol=tcp dst-port=80 connection-state=new action=accept') !== -1, 'TCP 80 allow rule missing');
    assert(r.indexOf('src-address=192.168.10.10 protocol=tcp dst-port=443 connection-state=new action=accept') !== -1, 'TCP 443 allow rule missing');
    assert(r.indexOf('src-address=192.168.10.10 protocol=udp dst-port=554 connection-state=new action=accept') !== -1, 'UDP 554 allow rule missing');
    assert(r.indexOf('src-address=192.168.10.10 action=accept') === -1, 'unrestricted NVR allow rule must not exist');
  });

  test('اعتبارسنجی NVR: پورت نامعتبر و فهرست خالی در حالت محدودسازی رد می‌شود', function () {
    var cfg = T.defaultConfig('basic');
    A.configureLanPlan(cfg, { layout: 'segmented', cameras: true, nvrIp: '192.168.10.10', nvrRestrictPorts: true, nvrTcpPorts: '80,70000', nvrUdpPorts: '' });
    assert(hasIssue(V.validateProject(cfg), 'error', 'lan.networkPlan.nvrTcpPorts', 'نامعتبر'), 'invalid NVR port should be rejected');
    cfg.lan.networkPlan.nvrTcpPorts = '';
    assert(hasIssue(V.validateProject(cfg), 'error', 'lan.networkPlan.nvrTcpPorts', 'دست‌کم'), 'empty NVR port allowlist should be rejected');
  });

  test('اعتبارسنجی NVR: محدودسازی پورت بدون IP دستگاه ضبط رد می‌شود', function () {
    var cfg = T.defaultConfig('basic');
    A.configureLanPlan(cfg, { layout: 'segmented', cameras: true, nvrRestrictPorts: true, nvrTcpPorts: '554' });
    assert(hasIssue(V.validateProject(cfg), 'error', 'lan.networkPlan.nvrRestrictPorts', 'IP'), 'NVR IP is required for port restrictions');
  });

  test('فایروال دوربین: بدون IP دستگاه ضبط، هیچ دسترسی مجاز NVR ساخته نمی‌شود', function () {
    var cfg = T.defaultConfig('basic');
    A.configureLanPlan(cfg, { layout: 'segmented', cameras: true });
    var r = G.generateProject(cfg, { now: FIXED_NOW }).rsc;
    assert(r.indexOf('اجازه NVR مشخص‌شده') === -1, 'NVR allow rule must not exist without an address');
    assert(r.indexOf('دوربین‌ها: ممنوعیت دسترسی به شبکه‌های داخلی') !== -1, 'camera isolation must remain enabled');
  });

  /* --------------------------- داده‌های نمونه ---------------------------- */

  function baseCfg(overrides) {
    var cfg = {
      routerosVersion: '7',
      scenario: 'basic',
      identity: 'MikroTik-Home',
      wan: { interface: 'ether1', name: 'wan', type: 'dhcp', ip: '', gateway: '', usePeerDns: true },
      lan: {
        name: 'bridge-lan',
        ports: ['ether2', 'ether3', 'ether4', 'ether5'],
        ip: '192.168.88.1/24',
        dhcpEnabled: true,
        dhcpStart: '192.168.88.100',
        dhcpEnd: '192.168.88.200',
        lease: '1d',
      },
      dns: { servers: '8.8.8.8,1.1.1.1', allowRemote: true },
      nat: { masquerade: true },
    };
    if (overrides) {
      Object.keys(overrides).forEach(function (k) {
        if (typeof overrides[k] === 'object' && overrides[k] !== null && !Array.isArray(overrides[k]) && cfg[k] && typeof cfg[k] === 'object' && !Array.isArray(cfg[k])) {
          Object.assign(cfg[k], overrides[k]);
        } else {
          cfg[k] = overrides[k];
        }
      });
    }
    return cfg;
  }

  function vlanCfg(overrides) {
    var cfg = baseCfg({
      scenario: 'vlan',
      bridge: { name: 'bridge1', protocolMode: 'rstp' },
      vlans: [
        { id: 10, name: 'office', subnet: '192.168.10.0/24', gateway: '192.168.10.1', dhcpEnabled: true, dhcpStart: '192.168.10.100', dhcpEnd: '192.168.10.200', lease: '1d' },
        { id: 20, name: 'guest', subnet: '192.168.20.0/24', gateway: '192.168.20.1', dhcpEnabled: true, dhcpStart: '192.168.20.100', dhcpEnd: '192.168.20.200', lease: '1d' },
      ],
      ports: [
        { interface: 'ether2', isTrunk: true, isAccess: false, tagged: [10, 20], untagged: null },
        { interface: 'ether3', isTrunk: false, isAccess: true, tagged: [], untagged: 10 },
        { interface: 'ether4', isTrunk: false, isAccess: true, tagged: [], untagged: 20 },
      ],
      guest: { enabled: true, vlanId: 20 },
    });
    if (overrides) {
      Object.keys(overrides).forEach(function (k) { cfg[k] = overrides[k]; });
    }
    return cfg;
  }

  function hotspotCfg(overrides) {
    var cfg = baseCfg({
      scenario: 'hotspot',
      hotspot: {
        interface: 'ether5',
        network: '10.5.50.0/24',
        gateway: '10.5.50.1',
        poolStart: '10.5.50.10',
        poolEnd: '10.5.50.254',
        lease: '1h',
        profileName: 'hsprof1',
        serverName: 'hotspot1',
        dnsName: 'login.local',
        idleTimeout: '5m',
        addressesPerMac: 2,
        userProfiles: [{ name: 'up-default', rateLimit: '2M/2M', sharedUsers: 1 }],
        users: [
          { name: 'user1', profile: 'up-default', rateLimit: '', comment: 'کاربر مهمان' },
          { name: 'user2', profile: 'up-default', rateLimit: '1M/1M', comment: '' },
        ],
        walledGarden: ['example.com'],
      },
    });
    if (overrides) {
      Object.keys(overrides).forEach(function (k) { cfg[k] = overrides[k]; });
    }
    return cfg;
  }

  /* =========================== تست‌های IPv4/CIDR =========================== */

  test('isValidIPv4: آدرس‌های معتبر', function () {
    assert(V.isValidIPv4('192.168.1.1'));
    assert(V.isValidIPv4('0.0.0.0'));
    assert(V.isValidIPv4('255.255.255.255'));
    assert(V.isValidIPv4('10.0.0.250'));
  });

  test('isValidIPv4: آدرس‌های نامعتبر', function () {
    assert(!V.isValidIPv4('999.1.1.1'));
    assert(!V.isValidIPv4('192.168.1'));
    assert(!V.isValidIPv4('192.168.1.1.1'));
    assert(!V.isValidIPv4(''));
    assert(!V.isValidIPv4('a.b.c.d'));
    assert(!V.isValidIPv4('192.168.1.-1'));
    assert(!V.isValidIPv4('192.168.01.1')); // صفر ابتدایی
    assert(!V.isValidIPv4(null));
  });

  test('ipToInt / intToIp: رفت‌وبرگشت', function () {
    assertEq(V.intToIp(V.ipToInt('192.168.88.1')), '192.168.88.1');
    assertEq(V.intToIp(V.ipToInt('0.0.0.0')), '0.0.0.0');
    assertEq(V.ipToInt('10.0.0.1') < V.ipToInt('10.0.0.2'), true);
  });

  test('parseCIDR: زیرشبکه‌ی معتبر', function () {
    var c = V.parseCIDR('192.168.88.0/24');
    assert(c, 'parseCIDR null');
    assertEq(c.network, '192.168.88.0');
    assertEq(c.broadcast, '192.168.88.255');
    assertEq(c.firstHost, '192.168.88.1');
    assertEq(c.lastHost, '192.168.88.254');
    assertEq(c.prefix, 24);
    assertEq(c.mask, '255.255.255.0');
  });

  test('parseCIDR: نرمال‌سازی آدرس میزبان', function () {
    var c = V.parseCIDR('192.168.88.7/24');
    assert(c);
    assertEq(c.network, '192.168.88.0');
  });

  test('parseCIDR: موارد نامعتبر', function () {
    assert(!V.parseCIDR('192.168.1.0/33'));
    assert(!V.parseCIDR('192.168.1.0'));
    assert(!V.parseCIDR('300.1.1.0/24'));
    assert(!V.parseCIDR(''));
    assert(!V.isValidCIDR('192.168.1.0/x'));
  });

  test('cidrContainsIp: داخل و خارج', function () {
    assert(V.cidrContainsIp('192.168.88.0/24', '192.168.88.50'));
    assert(V.cidrContainsIp('192.168.88.0/24', '192.168.88.1'));
    assert(!V.cidrContainsIp('192.168.88.0/24', '192.168.89.1'));
  });

  test('isNetworkOrBroadcast: آدرس شبکه و broadcast', function () {
    assert(V.isNetworkOrBroadcast('192.168.88.0/24', '192.168.88.0'));
    assert(V.isNetworkOrBroadcast('192.168.88.0/24', '192.168.88.255'));
    assert(!V.isNetworkOrBroadcast('192.168.88.0/24', '192.168.88.1'));
  });

  test('isValidVlanId: بازه‌ی 1 تا 4094', function () {
    assert(V.isValidVlanId(1));
    assert(V.isValidVlanId(4094));
    assert(V.isValidVlanId('20'));
    assert(!V.isValidVlanId(0));
    assert(!V.isValidVlanId(4095));
    assert(!V.isValidVlanId(-1));
    assert(!V.isValidVlanId('a'));
  });

  /* =========================== تست‌های رنج/IP ============================= */

  test('rangesOverlap: همپوشانی و عدم همپوشانی', function () {
    assert(V.rangesOverlap({ startIp: '192.168.1.10', endIp: '192.168.1.50' }, { startIp: '192.168.1.40', endIp: '192.168.1.100' }));
    assert(!V.rangesOverlap({ startIp: '192.168.1.10', endIp: '192.168.1.50' }, { startIp: '192.168.1.51', endIp: '192.168.1.100' }));
    assert(V.rangesOverlap({ startIp: '192.168.1.10', endIp: '192.168.1.50' }, { startIp: '192.168.1.10', endIp: '192.168.1.50' }));
    assert(V.rangesOverlap({ startIp: '10.0.0.1', endIp: '10.0.0.254' }, { startIp: '10.0.0.100', endIp: '10.0.0.120' }));
  });

  test('ipInRange: داخل/خارج رنج', function () {
    assert(V.ipInRange('192.168.1.100', '192.168.1.200', '192.168.1.150'));
    assert(V.ipInRange('192.168.1.100', '192.168.1.200', '192.168.1.100'));
    assert(!V.ipInRange('192.168.1.100', '192.168.1.200', '192.168.1.201'));
    assert(!V.ipInRange('192.168.1.100', '192.168.1.200', '192.168.1.99'));
  });

  test('rangeInsideCIDR: رنج داخل/خارج زیرشبکه', function () {
    assert(V.rangeInsideCIDR({ startIp: '192.168.88.100', endIp: '192.168.88.200' }, '192.168.88.0/24'));
    assert(!V.rangeInsideCIDR({ startIp: '192.168.88.100', endIp: '192.168.89.10' }, '192.168.88.0/24'));
    assert(!V.rangeInsideCIDR({ startIp: '192.168.1.1', endIp: '192.168.1.50' }, '192.168.88.0/24'));
  });

  test('cidrsOverlap: تکراری و همپوشان', function () {
    assert(V.cidrsOverlap('192.168.1.0/24', '192.168.1.0/24'));
    assert(V.cidrsOverlap('192.168.1.0/24', '192.168.1.128/25'));
    assert(!V.cidrsOverlap('192.168.1.0/24', '192.168.2.0/24'));
  });

  test('dhcpRangeConflictsWithGateway: IP روتر داخل رنج', function () {
    assert(V.dhcpRangeConflictsWithGateway('192.168.88.1', '192.168.88.200', '192.168.88.1'));
    assert(V.dhcpRangeConflictsWithGateway('192.168.88.50', '192.168.88.100', '192.168.88.60'));
    assert(!V.dhcpRangeConflictsWithGateway('192.168.88.100', '192.168.88.200', '192.168.88.1'));
  });

  test('checkSubnetConflicts: زیرشبکه‌ی تکراری و همپوشان', function () {
    var dup = V.checkSubnetConflicts([
      { key: 'a', cidr: '192.168.10.0/24', label: 'VLAN10' },
      { key: 'b', cidr: '192.168.10.0/24', label: 'VLAN20' },
    ]);
    assert(hasIssue(dup, 'error', 'b', 'تکراری'), 'تکراری شناسایی نشد');
    var ovl = V.checkSubnetConflicts([
      { key: 'a', cidr: '192.168.1.0/24', label: 'A' },
      { key: 'b', cidr: '192.168.1.128/25', label: 'B' },
    ]);
    assert(hasIssue(ovl, 'error', 'b', 'همپوشانی'), 'همپوشانی شناسایی نشد');
    var ok = V.checkSubnetConflicts([
      { key: 'a', cidr: '192.168.10.0/24', label: 'A' },
      { key: 'b', cidr: '192.168.20.0/24', label: 'B' },
    ]);
    noErrors(ok, 'subnets ok');
    var bad = V.checkSubnetConflicts([{ key: 'a', cidr: '192.168.1.0/33', label: 'X' }]);
    assert(hasIssue(bad, 'error', 'a', 'نامعتبر'), 'cidr نامعتبر');
  });

  /* ========================= تست‌های تناقض پورت‌ها ======================== */

  test('checkPortConflicts: نقش دوگانه trunk و دسترسی', function () {
    var issues = V.checkPortConflicts(
      [{ interface: 'ether2', isTrunk: true, isAccess: true, tagged: [10], untagged: 10 }],
      [{ id: 10, name: 'office' }]
    );
    assert(hasIssue(issues, 'error', 'ports', 'هم‌زمان به‌عنوان Trunk و پورت دسترسی'), 'تناقض نقش');
  });

  test('checkPortConflicts: هم tagged و هم untagged در یک VLAN', function () {
    var issues = V.checkPortConflicts(
      [{ interface: 'ether2', isTrunk: true, isAccess: false, tagged: [10], untagged: 10 }],
      [{ id: 10, name: 'office' }]
    );
    assert(hasIssue(issues, 'error', 'ports', 'هم‌زمان tagged و untagged'), 'تناقض tagged/untagged');
  });

  test('checkPortConflicts: VLAN تعریف‌نشده', function () {
    var issues = V.checkPortConflicts(
      [{ interface: 'ether3', isTrunk: false, isAccess: true, tagged: [], untagged: 30 }],
      [{ id: 10, name: 'office' }]
    );
    assert(hasIssue(issues, 'error', 'ports', 'untagged به VLAN 30'), 'VLAN تعریف‌نشده');
  });

  test('checkPortConflicts: پورت تکراری', function () {
    var issues = V.checkPortConflicts(
      [
        { interface: 'ether2', isTrunk: true, isAccess: false, tagged: [10], untagged: null },
        { interface: 'ether2', isTrunk: false, isAccess: true, tagged: [], untagged: 10 },
      ],
      [{ id: 10, name: 'office' }]
    );
    assert(hasIssue(issues, 'error', 'ports', 'چند بار تعریف شده'), 'پورت تکراری');
  });

  test('checkPortConflicts: پیکربندی سالم خطا ندارد', function () {
    var issues = V.checkPortConflicts(
      [
        { interface: 'ether2', isTrunk: true, isAccess: false, tagged: [10, 20], untagged: null },
        { interface: 'ether3', isTrunk: false, isAccess: true, tagged: [], untagged: 10 },
        { interface: 'ether4', isTrunk: false, isAccess: true, tagged: [], untagged: 20 },
      ],
      [{ id: 10, name: 'office' }, { id: 20, name: 'guest' }]
    );
    noErrors(issues, 'ports ok');
  });

  test('checkPortConflicts: هیچ پورت مفیدی نیست', function () {
    var issues = V.checkPortConflicts(
      [{ interface: 'ether2', isTrunk: false, isAccess: false, tagged: [], untagged: null }],
      [{ id: 10, name: 'office' }]
    );
    assert(hasIssue(issues, 'error', 'ports', 'نقش Trunk یا دسترسی'), 'پورت بدون نقش');
  });

  /* ======================= تست‌های validateProject ======================= */

  test('validateProject: پیکربندی سالم سناریوی پایه', function () {
    noErrors(V.validateProject(baseCfg()), 'basic ok');
  });

  test('validateProject: IP داخلی نامعتبر', function () {
    var issues = V.validateProject(baseCfg({ lan: { ip: '999.1.1.1/24' } }));
    assert(hasIssue(issues, 'error', 'lan.ip', 'نامعتبر'), 'IP نامعتبر');
  });

  test('validateProject: رنج DHCP شامل IP روتر', function () {
    var issues = V.validateProject(baseCfg({ lan: { dhcpStart: '192.168.88.1', dhcpEnd: '192.168.88.200' } }));
    assert(hasIssue(issues, 'error', 'lan.dhcp.start', 'داخل رنج'), 'IP روتر داخل رنج DHCP');
  });

  test('validateProject: رنج DHCP خارج از زیرشبکه', function () {
    var issues = V.validateProject(baseCfg({ lan: { dhcpStart: '192.168.99.10', dhcpEnd: '192.168.99.50' } }));
    assert(hasIssue(issues, 'error', 'lan.dhcp.start', 'خارج از زیرشبکه'), 'رنج خارج از subnet');
  });

  test('validateProject: شروع رنج بزرگ‌تر از پایان', function () {
    var issues = V.validateProject(baseCfg({ lan: { dhcpStart: '192.168.88.200', dhcpEnd: '192.168.88.100' } }));
    assert(hasIssue(issues, 'error', 'lan.dhcp.start', 'کوچک‌تر'), 'start > end');
  });

  test('validateProject: هم‌زمانی پورت WAN و LAN', function () {
    var issues = V.validateProject(baseCfg({ lan: { ports: ['ether1', 'ether2'] } }));
    assert(hasIssue(issues, 'error', 'lan.ports', 'هم‌زمان برای WAN و LAN'), 'WAN==LAN');
  });

  test('validateProject: WAN ایستا بدون IP', function () {
    var issues = V.validateProject(baseCfg({ wan: { type: 'static', ip: '', gateway: '' } }));
    assert(hasIssue(issues, 'error', 'wan.ip', 'نامعتبر'), 'static بدون ip');
    assert(hasIssue(issues, 'error', 'wan.gateway', 'نامعتبر'), 'static بدون gateway');
  });

  test('validateProject: هم‌پوشانی LAN با WAN ایستا', function () {
    var issues = V.validateProject(baseCfg({
      wan: { type: 'static', ip: '192.168.88.2/24', gateway: '192.168.88.254' },
    }));
    assert(hasIssue(issues, 'error', 'lan.ip', 'همپوشانی'), 'overlap wan/lan');
  });

  test('validateProject: IP روتر = آدرس شبکه/براکست', function () {
    var issues = V.validateProject(baseCfg({ lan: { ip: '192.168.88.0/24', dhcpStart: '192.168.88.10', dhcpEnd: '192.168.88.20' } }));
    assert(hasIssue(issues, 'error', 'lan.ip', 'شبکه یا broadcast'), 'network address');
  });

  test('validateProject: DNS نامعتبر', function () {
    var issues = V.validateProject(baseCfg({ dns: { servers: '8.8.8.8,abc' } }));
    assert(hasIssue(issues, 'error', 'dns.servers', 'نامعتبر'), 'dns bad');
  });

  test('validateProject: بازه‌ی استاندارد 192.168.1.x بدون هشدار مودم', function () {
    var issues = V.validateProject(baseCfg({
      lan: { ip: '192.168.1.1/24', dhcpStart: '192.168.1.100', dhcpEnd: '192.168.1.200' },
    }));
    assert(!hasIssue(issues, 'warning', 'lan.ip', 'مودم'), 'بازه‌ی 192.168.1.x نباید هشدار مودم بدهد');
    assert(!hasIssue(issues, 'error', 'lan.ip', null), 'بازه‌ی استاندارد نباید خطا داشته باشد');
  });

  test('validateProject: بدون هشدار مودم برای زیرشبکه‌ی سفارشی 192.168.88', function () {
    var issues = V.validateProject(baseCfg());
    assert(!hasIssue(issues, 'warning', 'lan.ip', 'مودم'), 'unexpected modem warning');
  });

  test('validateProject: VLAN با زیرشبکه‌ی 192.168.1.0/24 بدون هشدار مودم', function () {
    var cfg = vlanCfg();
    cfg.vlans = [
      { id: 10, name: 'office', subnet: '192.168.1.0/24', gateway: '192.168.1.2', dhcpEnabled: true, dhcpStart: '192.168.1.100', dhcpEnd: '192.168.1.200', lease: '1d' },
    ];
    cfg.ports = [{ interface: 'ether2', isTrunk: true, isAccess: false, tagged: [10], untagged: null }];
    var issues = V.validateProject(cfg);
    assert(!hasIssue(issues, 'warning', 'vlans', 'مودم'), 'vlan با 192.168.1.x نباید هشدار مودم بدهد');
  });

  test('validateProject: هم‌پوشانی WAN و LAN (مودم 192.168.1.1) خطا می‌دهد', function () {
    var issues = V.validateProject(baseCfg({
      wan: { type: 'static', ip: '192.168.1.2/24', gateway: '192.168.1.1' },
      lan: { ip: '192.168.1.50/24', dhcpStart: '192.168.1.100', dhcpEnd: '192.168.1.200' },
    }));
    assert(hasIssue(issues, 'error', 'lan.ip', 'همپوشانی'), 'overlap error missing');
    assert(!hasIssue(issues, 'warning', 'lan.ip', 'مودم'), 'no duplicate modem warning expected');
  });

  test('validateProject: مدت اجاره‌ی نامعتبر', function () {
    var issues = V.validateProject(baseCfg({ lan: { lease: 'دو روز' } }));
    assert(hasIssue(issues, 'error', 'lan.dhcp.lease', 'اجاره'), 'lease bad');
  });

  test('defaultConfig: بازه‌ی پیش‌فرض ایرانی 192.168.1.x', function () {
    var c = T.defaultConfig();
    assertEq(c.lan.ip, '192.168.1.1/24', 'lan.ip');
    assertEq(c.lan.dhcpStart, '192.168.1.100', 'dhcpStart');
    assertEq(c.lan.dhcpEnd, '192.168.1.200', 'dhcpEnd');
    var r = G.generateProject(c, { now: FIXED_NOW });
    assert(r.rsc.indexOf('ranges=192.168.1.100-192.168.1.200') !== -1, 'pool بازه‌ی 192.168.1.x نیست');
    assert(r.rsc.indexOf('address=192.168.1.0/24 gateway=192.168.1.1') !== -1, 'dhcp network بازه‌ی 192.168.1.x نیست');
    assert(V.errorsOf(V.validateProject(c)).length === 0, 'پیکربندی پیش‌فرض نباید خطا داشته باشد');
    assert(V.warningsOf(V.validateProject(c)).length === 0, 'پیکربندی پیش‌فرض نباید هشدار داشته باشد');
  });

  test('validateProject: سناریوی VLAN سالم', function () {
    noErrors(V.validateProject(vlanCfg()), 'vlan ok');
  });

  test('validateProject: VLAN تکراری', function () {
    var cfg = vlanCfg();
    cfg.vlans = [
      { id: 10, name: 'office', subnet: '192.168.10.0/24', gateway: '192.168.10.1', dhcpEnabled: true, dhcpStart: '192.168.10.100', dhcpEnd: '192.168.10.200', lease: '1d' },
      { id: 10, name: 'guest', subnet: '192.168.20.0/24', gateway: '192.168.20.1', dhcpEnabled: true, dhcpStart: '192.168.20.100', dhcpEnd: '192.168.20.200', lease: '1d' },
    ];
    var issues = V.validateProject(cfg);
    assert(hasIssue(issues, 'error', 'vlans', 'تکراری'), 'vlan id dup');
  });

  test('validateProject: subnet تکراری بین VLANها', function () {
    var cfg = vlanCfg();
    cfg.vlans = [
      { id: 10, name: 'office', subnet: '192.168.10.0/24', gateway: '192.168.10.1', dhcpEnabled: true, dhcpStart: '192.168.10.100', dhcpEnd: '192.168.10.200', lease: '1d' },
      { id: 20, name: 'guest', subnet: '192.168.10.0/24', gateway: '192.168.10.1', dhcpEnabled: true, dhcpStart: '192.168.10.100', dhcpEnd: '192.168.10.200', lease: '1d' },
    ];
    var issues = V.validateProject(cfg);
    assert(hasIssue(issues, 'error', 'vlans', 'تکراری است'), 'subnet dup');
  });

  test('validateProject: مهمان بدون VLAN تعریف‌شده', function () {
    var cfg = vlanCfg({ scenario: 'vlan-guest', guest: { enabled: true, vlanId: 99 } });
    var issues = V.validateProject(cfg);
    assert(hasIssue(issues, 'error', 'guest.vlanId', 'تعریف نشده'), 'guest vlan missing');
  });

  test('validateProject: هات‌اسپات سالم', function () {
    noErrors(V.validateProject(hotspotCfg()), 'hotspot ok');
  });

  test('validateProject: کاربر تکراری هات‌اسپات', function () {
    var cfg = hotspotCfg();
    cfg.hotspot.users = [
      { name: 'user1', profile: 'up-default' },
      { name: 'user1', profile: 'up-default' },
    ];
    var issues = V.validateProject(cfg);
    assert(hasIssue(issues, 'error', 'hs.users', 'تکراری'), 'user dup');
  });

  test('validateProject: محدودیت سرعت نامعتبر', function () {
    var cfg = hotspotCfg();
    cfg.hotspot.users = [{ name: 'user1', rateLimit: 'سریع' }];
    var issues = V.validateProject(cfg);
    assert(hasIssue(issues, 'error', 'hs.users', 'محدودیت سرعت'), 'rate bad');
  });

  test('validateProject: رنج استخر هات‌اسپات شامل دروازه', function () {
    var cfg = hotspotCfg();
    cfg.hotspot.poolStart = '10.5.50.1';
    cfg.hotspot.poolEnd = '10.5.50.100';
    var issues = V.validateProject(cfg);
    assert(hasIssue(issues, 'error', 'hs.dhcp.start', 'داخل رنج'), 'hs pool gw');
  });

  /* ========================= تست‌های تولید دستور ========================== */

  var FIXED_NOW = new Date('2026-12-17T10:00:00.000Z');

  test('generateProject: هدر rsc شامل تاریخ، نسخه و هشدار', function () {
    var r = G.generateProject(baseCfg(), { now: FIXED_NOW });
    assert(r.rsc.indexOf('2026-12-17T10:00:00.000Z') !== -1, 'تاریخ در هدر نیست');
    assert(r.rsc.indexOf('RouterOS v7') !== -1, 'نسخه در هدر نیست');
    assert(r.rsc.indexOf('هشدار مهم') !== -1, 'هشدار در هدر نیست');
    assert(r.rsc.indexOf('کنسول') !== -1, 'یادآوری ایمنی نیست');
  });

  test('generateProject: سناریوی پایه — NAT، DHCP، DNS و rename', function () {
    var r = G.generateProject(baseCfg(), { now: FIXED_NOW });
    assert(r.rsc.indexOf('/ip firewall nat add chain=srcnat out-interface=wan action=masquerade') !== -1, 'masquerade نیست');
    assert(r.rsc.indexOf('/ip dhcp-server add name=dhcp-lan') !== -1, 'dhcp-server نیست');
    assert(r.rsc.indexOf('/ip dhcp-client add interface=wan') !== -1, 'dhcp-client نیست');
    assert(r.rsc.indexOf('/ip dns set servers=8.8.8.8,1.1.1.1') !== -1, 'dns نیست');
    assert(r.rsc.indexOf('/interface set [find name=ether1] name=wan') !== -1, 'rename نیست');
    assert(r.rsc.indexOf('/system identity set name="MikroTik-Home"') !== -1, 'identity نیست');
    assert(r.rsc.indexOf('/ip pool add name=pool-lan ranges=192.168.88.100-192.168.88.200') !== -1, 'pool نیست');
    assert(r.rsc.indexOf('/ip dhcp-server network add address=192.168.88.0/24 gateway=192.168.88.1') !== -1, 'dhcp network نیست');
  });

  test('generateProject: WAN ایستا — آدرس و مسیر پیش‌فرض', function () {
    var r = G.generateProject(baseCfg({ wan: { type: 'static', ip: '100.64.10.2/24', gateway: '100.64.10.1' } }), { now: FIXED_NOW });
    assert(r.rsc.indexOf('/ip address add address=100.64.10.2/24 interface=wan') !== -1, 'static ip نیست');
    assert(r.rsc.indexOf('/ip route add dst-address=0.0.0.0/0 gateway=100.64.10.1') !== -1, 'default route نیست');
    assert(r.rsc.indexOf('/ip dhcp-client') === -1, 'نباید dhcp-client باشد');
  });

  test('generateProject: سناریوی VLAN — بریج، جدول VLAN و فعال‌سازی در انتها', function () {
    var r = G.generateProject(vlanCfg(), { now: FIXED_NOW });
    assert(r.rsc.indexOf('/interface bridge add name=bridge1 vlan-filtering=no') !== -1, 'bridge نیست');
    assert(r.rsc.indexOf('frame-types=admit-only-vlan-tagged') !== -1, 'trunk frame-types نیست');
    assert(r.rsc.indexOf('frame-types=admit-only-vlan-untagged-and-priority-tagged') !== -1, 'access frame-types نیست');
    assert(r.rsc.indexOf('vlan-ids=10 tagged=bridge1,ether2 untagged=ether3') !== -1, 'bridge vlan entry نیست');
    assert(r.rsc.indexOf('vlan-ids=20 tagged=bridge1,ether2 untagged=ether4') !== -1, 'bridge vlan entry 2 نیست');
    assert(r.rsc.indexOf('/interface vlan add name=vlan10-office vlan-id=10 interface=bridge1') !== -1, 'vlan iface نیست');
    assert(r.rsc.indexOf('/interface bridge set bridge1 vlan-filtering=yes') !== -1, 'vlan-filtering نیست');
    // فیلتر VLAN باید پس از جدول VLAN، اینترفیس‌های VLAN، IP و DHCP فعال شود.
    var filteringIndex = r.rsc.indexOf('/interface bridge set bridge1 vlan-filtering=yes');
    assert(filteringIndex > r.rsc.indexOf('vlan-ids=20'), 'filtering must follow the VLAN table');
    assert(filteringIndex > r.rsc.indexOf('/interface vlan add name=vlan20-guest'), 'filtering must follow VLAN interface creation');
    assert(filteringIndex > r.rsc.indexOf('/ip dhcp-server add name=dhcp-vlan20'), 'filtering must follow DHCP configuration');
    assert(filteringIndex > r.rsc.indexOf('# بخش: یادآوری ایمنی'), 'filtering must be the final configuration section');
  });

  test('generateProject: شبکه‌ی مهمان — قواعد جداسازی', function () {
    var r = G.generateProject(vlanCfg({ scenario: 'vlan-guest' }), { now: FIXED_NOW });
    assert(r.rsc.indexOf('in-interface=vlan20-guest out-interface-list=LAN action=drop') !== -1, 'isolation نیست');
    assert(r.rsc.indexOf('in-interface=vlan20-guest out-interface=wan action=accept') !== -1, 'internet accept نیست');
    assert(r.rsc.indexOf('جداسازی شبکه‌ی مهمان') !== -1, 'comment جداسازی نیست');
  });

  test('generateProject: هات‌اسپات — پروفایل، سرور و کاربران', function () {
    var r = G.generateProject(hotspotCfg(), { now: FIXED_NOW });
    assert(r.rsc.indexOf('/ip hotspot profile add name=hsprof1 hotspot-address=10.5.50.1 dns-name="login.local"') !== -1, 'profile نیست');
    assert(r.rsc.indexOf('/ip hotspot add name=hotspot1 interface=ether5 address-pool=hs-pool profile=hsprof1') !== -1, 'hotspot server نیست');
    assert(r.rsc.indexOf('/ip hotspot user add name="user1" profile=up-default') !== -1, 'user نیست');
    assert(r.rsc.indexOf('/ip hotspot user profile add name=up-default rate-limit=2M/2M shared-users=1') !== -1, 'user profile نیست');
    assert(r.rsc.indexOf('/ip hotspot walled-garden add dst-host="example.com"') !== -1, 'walled garden نیست');
    assert(r.rsc.indexOf('src-address=10.5.50.0/24 action=masquerade') !== -1, 'hs masquerade نیست');
  });

  test('generateProject: هیچ رمز عبوری در خروجی نیست (امنیت)', function () {
    [baseCfg(), vlanCfg(), vlanCfg({ scenario: 'vlan-guest' }), hotspotCfg(), baseCfg({ scenario: 'beginner' })].forEach(function (cfg) {
      var r = G.generateProject(cfg, { now: FIXED_NOW });
      assert(!/password\s*=/i.test(r.rsc), 'خروجی نباید شامل password= باشد (' + cfg.scenario + ')');
    });
  });

  test('generateProject: توضیح تفاوت نسخه برای v6 و v7', function () {
    var r6 = G.generateProject(vlanCfg({ routerosVersion: '6' }), { now: FIXED_NOW });
    var r7 = G.generateProject(vlanCfg({ routerosVersion: '7' }), { now: FIXED_NOW });
    assert(r6.rsc.indexOf('[تفاوت نسخه]') !== -1, 'یادداشت نسخه‌ی v6 نیست');
    assert(r7.rsc.indexOf('[تفاوت نسخه]') !== -1, 'یادداشت نسخه‌ی v7 نیست');
    assert(r6.rsc.indexOf('6.41') !== -1, 'هشدار 6.41 نیست');
    assert(r7.rsc.indexOf('RouterOS v7') !== -1, 'عنوان v7 نیست');
  });

  test('generateProject: خروجی قطعی (deterministic)', function () {
    var a = G.generateProject(vlanCfg(), { now: FIXED_NOW });
    var b = G.generateProject(vlanCfg(), { now: FIXED_NOW });
    assertEq(a.rsc, b.rsc, 'خروجی باید قطعی باشد');
  });

  test('summarize: گروه‌ها و آیتم‌های خلاصه', function () {
    var s = G.summarize(vlanCfg());
    var names = s.map(function (x) { return x.group; });
    assert(names.indexOf('پایه') !== -1, 'گروه پایه');
    assert(names.indexOf('اینترنت (WAN)') !== -1, 'گروه WAN');
    assert(names.indexOf('VLAN و پورت‌ها') !== -1, 'گروه VLAN');
    var flat = [];
    s.forEach(function (x) { x.items.forEach(function (i) { flat.push(i.label + '=' + i.value); }); });
    assert(flat.some(function (t) { return t.indexOf('VLAN 10') === 0; }), 'VLAN 10 در خلاصه');
  });

  test('buildEffects: اثر انتخاب‌ها تولید می‌شود', function () {
    var e = G.buildEffects(vlanCfg({ scenario: 'vlan-guest' }));
    assert(e.length > 5, 'تعداد اثرها کم است');
    assert(e.some(function (x) { return x.choice.indexOf('Trunk') !== -1; }), 'اثر Trunk نیست');
    assert(e.some(function (x) { return x.choice.indexOf('مهمان') !== -1; }), 'اثر مهمان نیست');
  });

  /* ===================== تست‌های ویژگی‌های جدید (MVP-2) ===================== */

  test('isValidPort / isValidRate', function () {
    assert(V.isValidPort(1) && V.isValidPort('80') && V.isValidPort(65535));
    assert(!V.isValidPort(0) && !V.isValidPort(65536) && !V.isValidPort('abc') && !V.isValidPort(''));
    assert(V.isValidRate('20M') && V.isValidRate('512k') && V.isValidRate('1G'));
    assert(!V.isValidRate('20') && !V.isValidRate('M20') && !V.isValidRate('') && !V.isValidRate('20Mbps'));
  });

  test('PPPoE: تولید دستور pppoe-client بدون رمز عبور', function () {
    var r = G.generateProject(baseCfg({ wan: { type: 'pppoe', pppoeUser: '02112345678' } }), { now: FIXED_NOW });
    assert(r.rsc.indexOf('/interface pppoe-client add name=pppoe-out1 interface=wan user="02112345678"') !== -1, 'pppoe-client نیست');
    assert(r.rsc.indexOf('add-default-route=yes') !== -1, 'default route نیست');
    assert(!/password\s*=/i.test(r.rsc), 'نباید password= باشد');
    assert(r.rsc.indexOf('out-interface=pppoe-out1 action=masquerade') !== -1, 'masquerade باید روی pppoe-out1 باشد');
    assert(r.rsc.indexOf('/interface list member add list=WAN interface=pppoe-out1') !== -1, 'WAN list member باید pppoe-out1 باشد');
  });

  test('PPPoE: اعتبارسنجی نام کاربری خالی', function () {
    var issues = V.validateProject(baseCfg({ wan: { type: 'pppoe', pppoeUser: '' } }));
    assert(hasIssue(issues, 'error', 'wan.pppoeUser', 'خالی'), 'pppoe user خالی');
  });

  test('پورت فوروارد: تولید قاعده‌ی dstnat و گسترش tcp,udp', function () {
    var r = G.generateProject(baseCfg({
      extras: { portForward: { enabled: true, rules: [
        { name: 'DVR', protocol: 'tcp', dstPort: '8008', toIp: '192.168.88.100', toPort: '80' },
        { name: 'Cam', protocol: 'tcp,udp', dstPort: '554', toIp: '192.168.88.101', toPort: '554' },
      ] } },
    }), { now: FIXED_NOW });
    assert(r.rsc.indexOf('chain=dstnat protocol=tcp dst-address-type=local dst-port=8008 in-interface=wan action=dst-nat to-addresses=192.168.88.100 to-ports=80') !== -1, 'قاعده‌ی DVR نیست');
    assert(r.rsc.indexOf('chain=dstnat protocol=tcp dst-address-type=local dst-port=554') !== -1, 'tcp از هر دو نیست');
    assert(r.rsc.indexOf('chain=dstnat protocol=udp dst-address-type=local dst-port=554') !== -1, 'udp از هر دو نیست');
    assert(r.rsc.indexOf('IP عمومی ثابت') !== -1, 'هشدار IP ثابت نیست');
  });

  test('Port Forward: مقصد در VLAN مهمان یا دوربین هشدار امنیتی می‌دهد', function () {
    var cfg = T.defaultConfig('vlan');
    A.configureLanPlan(cfg, { layout: 'segmented', guest: true, cameras: true, managedSwitch: false, cameraInternet: false });
    var guestVlan = cfg.vlans.filter(function (vn) { return vn.name === 'guest'; })[0];
    var cameraVlan = cfg.vlans.filter(function (vn) { return vn.name === 'cameras'; })[0];
    var guestIp = guestVlan.gateway.split('.').slice(0, 3).join('.') + '.50';
    var cameraIp = cameraVlan.gateway.split('.').slice(0, 3).join('.') + '.50';
    cfg.extras.portForward = { enabled: true, hairpin: false, rules: [
      { name: 'Guest service', protocol: 'tcp', dstPort: '8443', toIp: guestIp, toPort: '8443' },
      { name: 'Camera service', protocol: 'tcp', dstPort: '8444', toIp: cameraIp, toPort: '8444' }
    ] };
    var issues = V.validateProject(cfg);
    assert(hasIssue(issues, 'warning', 'pf.rules', 'VLAN مهمان'), 'guest VLAN port forward warning missing');
    assert(hasIssue(issues, 'warning', 'pf.rules', 'VLAN دوربین'), 'camera VLAN port forward warning missing');
  });

  test('پورت فوروارد: اعتبارسنجی تکرار پورت و ورودی نامعتبر', function () {
    var dup = V.validateProject(baseCfg({
      extras: { portForward: { enabled: true, rules: [
        { name: 'A', protocol: 'tcp', dstPort: '8080', toIp: '192.168.88.10', toPort: '80' },
        { name: 'B', protocol: 'tcp', dstPort: '8080', toIp: '192.168.88.11', toPort: '80' },
      ] } },
    }));
    assert(hasIssue(dup, 'error', 'pf.rules', 'تکراری'), 'پورت تکراری');
    var bad = V.validateProject(baseCfg({
      extras: { portForward: { enabled: true, rules: [
        { name: 'A', protocol: 'tcp', dstPort: '99999', toIp: 'x.y.z', toPort: '0' },
      ] } },
    }));
    assert(hasIssue(bad, 'error', 'pf.rules', 'پورت خارجی'), 'پورت نامعتبر');
    assert(hasIssue(bad, 'error', 'pf.rules', 'آدرس داخلی'), 'IP نامعتبر');
    var empty = V.validateProject(baseCfg({ extras: { portForward: { enabled: true, rules: [] } } }));
    assert(hasIssue(empty, 'error', 'pf.rules', 'تعریف نشده'), 'بدون قاعده');
    var gw = V.validateProject(baseCfg({
      extras: { portForward: { enabled: true, rules: [{ name: 'X', protocol: 'tcp', dstPort: '80', toIp: '192.168.88.1', toPort: '80' }] } },
    }));
    assert(hasIssue(gw, 'warning', 'pf.rules', 'با IP روتر یکی'), 'هشدار IP روتر');
  });

  test('پورت فوروارد: هشدار نیاز به IP ثابت هنگام فعال بودن', function () {
    var issues = V.validateProject(baseCfg({
      extras: { portForward: { enabled: true, rules: [{ name: 'X', protocol: 'tcp', dstPort: '80', toIp: '192.168.88.10', toPort: '80' }] } },
    }));
    assert(hasIssue(issues, 'warning', 'portForward', 'IP عمومی ثابت'), 'هشدار IP ثابت');
  });

  test('بسته‌ی امنیتی: تولید قواعد با ترتیب درست', function () {
    var r = G.generateProject(baseCfg({ extras: { security: { enabled: true, allowIcmp: true } } }), { now: FIXED_NOW });
    var i1 = r.rsc.indexOf('connection-state=established,related,untracked action=accept place-before=[find where comment="mikrotik-config:input-anchor"]');
    var i2 = r.rsc.indexOf('connection-state=invalid action=drop place-before=[find where comment="mikrotik-config:input-anchor"]');
    var i3 = r.rsc.indexOf('in-interface-list=LAN action=accept place-before=[find where comment="mikrotik-config:input-anchor"]');
    var i4 = r.rsc.indexOf('in-interface-list=WAN protocol=icmp action=accept place-before=[find where comment="mikrotik-config:input-anchor"]');
    var i5 = r.rsc.indexOf('chain=input action=drop place-before=[find where comment="mikrotik-config:input-anchor"]');
    assert(i1 !== -1 && i2 !== -1 && i3 !== -1 && i4 !== -1 && i5 !== -1, 'قاعده‌ای نیست');
    assert(i1 < i2 && i2 < i3 && i3 < i4 && i4 < i5, 'ترتیب قواعد اشتباه است');
    assert(r.rsc.indexOf('Safe Mode') !== -1, 'هشدار Safe Mode نیست');
    assert(r.rsc.indexOf('IPv6') !== -1, 'هشدار IPv6 نیست');
    assert(r.rsc.indexOf('mikrotik-config:input-anchor') !== -1, 'لنگر موقت برای زنجیره خالی یا دارای قاعده لازم است');
    assert(r.rsc.indexOf('remove [find where comment="mikrotik-config:input-anchor"]') !== -1, 'لنگر موقت باید در پایان حذف شود');
    assert(r.rsc.indexOf('chain=input action=drop') !== -1, 'قاعده نهایی باید سایر دسترسی‌ها را مسدود کند');
    var noIcmp = G.generateProject(baseCfg({ extras: { security: { enabled: true, allowIcmp: false } } }), { now: FIXED_NOW });
    assert(noIcmp.rsc.indexOf('protocol=icmp') === -1, 'نباید ICMP باشد');
  });

  test('بسته‌ی امنیتی: هشدار قفل‌شدگی در اعتبارسنجی', function () {
    var issues = V.validateProject(baseCfg({ extras: { security: { enabled: true, allowIcmp: true } } }));
    assert(hasIssue(issues, 'warning', 'security', 'WinBox'), 'هشدار قفل‌شدگی');
  });

  test('محدودسازی سرعت: حالت ساده — Queue با max-limit', function () {
    var r = G.generateProject(baseCfg({
      extras: { bandwidth: { enabled: true, mode: 'simple', upRate: '5M', downRate: '20M' } },
    }), { now: FIXED_NOW });
    assert(r.rsc.indexOf('/queue simple add name=limit-lan target=192.168.88.0/24 max-limit=5M/20M') !== -1, 'queue ساده نیست');
    assert(r.rsc.indexOf('fasttrack') !== -1, 'هشدار fasttrack نیست');
  });

  test('محدودسازی سرعت: حالت عادلانه PCQ', function () {
    var r = G.generateProject(baseCfg({
      extras: { bandwidth: { enabled: true, mode: 'pcq', upRate: '5M', downRate: '20M', perUserDown: '4M', perUserUp: '1M' } },
    }), { now: FIXED_NOW });
    assert(r.rsc.indexOf('/queue type add name=pcq-download kind=pcq pcq-rate=4M pcq-classifier=dst-address') !== -1, 'pcq-download نیست');
    assert(r.rsc.indexOf('/queue type add name=pcq-upload kind=pcq pcq-rate=1M pcq-classifier=src-address') !== -1, 'pcq-upload نیست');
    assert(r.rsc.indexOf('queue=pcq-upload/pcq-download') !== -1, 'اتصال pcq به queue نیست');
  });

  test('محدودسازی سرعت: Queue برای هر VLAN در سناریوی VLAN', function () {
    var cfg = vlanCfg();
    cfg.extras = { bandwidth: { enabled: true, mode: 'simple', upRate: '5M', downRate: '20M' } };
    var r = G.generateProject(cfg, { now: FIXED_NOW });
    assert(r.rsc.indexOf('name=limit-vlan10 target=192.168.10.0/24') !== -1, 'queue vlan10 نیست');
    assert(r.rsc.indexOf('name=limit-vlan20 target=192.168.20.0/24') !== -1, 'queue vlan20 نیست');
  });

  test('محدودسازی سرعت: اعتبارسنجی سرعت نامعتبر', function () {
    var issues = V.validateProject(baseCfg({
      extras: { bandwidth: { enabled: true, mode: 'simple', upRate: '5', downRate: '20Mbps' } },
    }));
    assert(hasIssue(issues, 'error', 'bandwidth.downRate', 'نامعتبر'), 'downRate نامعتبر');
    assert(hasIssue(issues, 'error', 'bandwidth.upRate', 'نامعتبر'), 'upRate نامعتبر');
    var pcq = V.validateProject(baseCfg({
      extras: { bandwidth: { enabled: true, mode: 'pcq', upRate: '5M', downRate: '20M', perUserDown: '', perUserUp: '' } },
    }));
    assert(hasIssue(pcq, 'error', 'bandwidth.perUserDown', 'نامعتبر'), 'perUserDown نامعتبر');
  });

  test('امکانات غیرفعال: خروجی پایه نباید queue/forward/filter ورودی داشته باشد', function () {
    var r = G.generateProject(baseCfg(), { now: FIXED_NOW });
    assert(r.rsc.indexOf('/queue simple') === -1, 'نباید queue باشد');
    assert(r.rsc.indexOf('chain=dstnat') === -1, 'نباید dstnat فوروارد باشد');
    assert(r.rsc.indexOf('chain=input') === -1, 'نباید فایروال ورودی باشد');
    assert(r.rsc.indexOf('pppoe-client') === -1, 'نباید pppoe باشد');
  });

  test('امنیت: با همه‌ی امکانات + PPPoE باز هم password= تولید نمی‌شود', function () {
    var r = G.generateProject(baseCfg({
      wan: { type: 'pppoe', pppoeUser: 'user1' },
      extras: {
        portForward: { enabled: true, rules: [{ name: 'X', protocol: 'tcp', dstPort: '80', toIp: '192.168.88.10', toPort: '80' }] },
        security: { enabled: true, allowIcmp: true },
        bandwidth: { enabled: true, mode: 'pcq', upRate: '5M', downRate: '20M', perUserDown: '4M', perUserUp: '1M' },
      },
    }), { now: FIXED_NOW });
    assert(!/password\s*=/i.test(r.rsc), 'نباید password= باشد');
    assert(r.rsc.indexOf('pppoe-client') !== -1 && r.rsc.indexOf('chain=dstnat') !== -1 && r.rsc.indexOf('chain=input') !== -1 && r.rsc.indexOf('/queue') !== -1, 'همه‌ی بخش‌ها باید باشند');
  });


  test('فایروال: ترتیب قواعد با لنگر موقت در ابتدای زنجیره حفظ می‌شود', function () {
    var r = G.generateProject(baseCfg({ extras: { security: { enabled: true, allowIcmp: true } } }), { now: FIXED_NOW });
    var a = r.rsc.indexOf('connection-state=established,related,untracked action=accept place-before=[find where comment="mikrotik-config:input-anchor"]');
    var b = r.rsc.indexOf('connection-state=invalid action=drop place-before=[find where comment="mikrotik-config:input-anchor"]');
    var c = r.rsc.indexOf('in-interface-list=LAN action=accept place-before=[find where comment="mikrotik-config:input-anchor"]');
    var d = r.rsc.indexOf('in-interface-list=WAN protocol=icmp action=accept place-before=[find where comment="mikrotik-config:input-anchor"]');
    var e = r.rsc.indexOf('chain=input action=drop place-before=[find where comment="mikrotik-config:input-anchor"]');
    assert(a !== -1 && b !== -1 && c !== -1 && d !== -1 && e !== -1, 'همه قواعد امنیتی باید وجود داشته باشند');
    assert(a < b && b < c && c < d && d < e, 'ترتیب قواعد درج‌شده اشتباه است');
  });

  test('فایروال: VLAN مهمان عضو LAN نیست و دسترسی مدیریتی ندارد', function () {
    var r = G.generateProject(vlanCfg({ scenario: 'vlan-guest', extras: { security: { enabled: true, allowIcmp: false } } }), { now: FIXED_NOW });
    assert(r.rsc.indexOf('/interface list member add list=GUEST interface=vlan20-guest') !== -1, 'مهمان باید در GUEST باشد');
    assert(r.rsc.indexOf('/interface list member add list=LAN interface=vlan20-guest') === -1, 'مهمان نباید عضو LAN باشد');
    var guestDrop = r.rsc.indexOf('in-interface-list=GUEST action=drop place-before=[find where comment="mikrotik-config:input-anchor"]');
    var established = r.rsc.indexOf('connection-state=established,related,untracked action=accept place-before=[find where comment="mikrotik-config:input-anchor"]');
    assert(guestDrop !== -1 && guestDrop < established, 'مسدودسازی مهمان باید قبل از established باشد');
    assert(r.rsc.indexOf('in-interface-list=GUEST protocol=udp dst-port=67 action=accept place-before=[find where comment="mikrotik-config:input-anchor"]') !== -1, 'DHCP مهمان باید مجاز باشد');
  });

  test('فایروال: ICMP اختیاری و مستقل از نسخه RouterOS', function () {
    ['6', '7'].forEach(function (version) {
      var r = G.generateProject(baseCfg({ routerosVersion: version, extras: { security: { enabled: true, allowIcmp: false } } }), { now: FIXED_NOW });
      assert(r.rsc.indexOf('in-interface-list=WAN protocol=icmp') === -1, 'ICMP نباید در نسخه ' + version + ' فعال باشد');
      assert(r.rsc.indexOf('connection-state=established,related,untracked') !== -1, 'قواعد اتصال در نسخه ' + version + ' تولید نشد');
    });
  });


  test('VLAN: پورت Hybrid می‌پذیرد Tagged و Untagged را', function () {
    var cfg = vlanCfg();
    cfg.ports[1].tagged = [20];
    var r = G.generateProject(cfg, { now: FIXED_NOW });
    assert(r.rsc.indexOf('interface=ether3 pvid=10 frame-types=admit-all ingress-filtering=yes') !== -1, 'پورت Hybrid باید admit-all داشته باشد');
    assert(r.rsc.indexOf('vlan-ids=20 tagged=bridge1,ether2,ether3') !== -1, 'VLAN تگ‌دار باید روی پورت Hybrid ثبت شود');
    assert(r.rsc.indexOf('vlan-ids=10 tagged=bridge1,ether2 untagged=ether3') !== -1, 'VLAN بومی باید untagged باشد');
  });

  test('VLAN: Trunk با Native VLAN باید PVID و frame-types صحیح داشته باشد', function () {
    var cfg = vlanCfg();
    cfg.ports[0].untagged = 10;
    cfg.ports[0].tagged = [20];
    var r = G.generateProject(cfg, { now: FIXED_NOW });
    assert(r.rsc.indexOf('interface=ether2 pvid=10 frame-types=admit-all ingress-filtering=yes') !== -1, 'Trunk native باید PVID داشته باشد');
    assert(r.rsc.indexOf('vlan-ids=10 tagged=bridge1 untagged=ether2,ether3') !== -1, 'Native VLAN در جدول باید untagged باشد');
    assert(r.rsc.indexOf('vlan-ids=20 tagged=bridge1,ether2') !== -1, 'Tagged VLAN در جدول باید tagged باشد');
  });

  test('VLAN: Access بدون PVID و Trunk بدون Tagged خطا هستند', function () {
    var access = V.validateProject(vlanCfg({ ports: [
      { interface: 'ether2', isTrunk: true, isAccess: false, tagged: [10, 20], untagged: null },
      { interface: 'ether3', isTrunk: false, isAccess: true, tagged: [], untagged: null },
    ] }));
    assert(hasIssue(access, 'error', 'ports', 'باید یک VLAN بومی'), 'Access بدون PVID رد نشد');
    var trunk = V.validateProject(vlanCfg({ ports: [
      { interface: 'ether2', isTrunk: true, isAccess: false, tagged: [], untagged: null },
      { interface: 'ether3', isTrunk: false, isAccess: true, tagged: [], untagged: 10 },
    ] }));
    assert(hasIssue(trunk, 'error', 'ports', 'دست‌کم یک VLAN'), 'Trunk بدون VLAN تگ‌دار رد نشد');
  });

  test('VLAN: پورت بدون نقش، تداخل WAN و نام طولانی VLAN رد می‌شود', function () {
    var roleless = V.validateProject(vlanCfg({ ports: [
      { interface: 'ether2', isTrunk: false, isAccess: false, tagged: [10], untagged: null },
      { interface: 'ether3', isTrunk: false, isAccess: true, tagged: [], untagged: 20 },
    ] }));
    assert(hasIssue(roleless, 'error', 'ports', 'نقش Trunk یا Access'), 'پورت بدون نقش رد نشد');
    var wanCollision = vlanCfg();
    wanCollision.ports[0].interface = 'ether1';
    assert(hasIssue(V.validateProject(wanCollision), 'error', 'ports', 'WAN و VLAN'), 'تداخل WAN با VLAN رد نشد');
    var longName = vlanCfg();
    longName.vlans[0].name = 'abcdefghijklmnopqrstuvwxy';
    assert(hasIssue(V.validateProject(longName), 'error', 'vlans', 'بیش از 31'), 'نام interface طولانی رد نشد');
  });

  test('شبکه مهمان: VLAN بدون پورت عضو خطا است', function () {
    var cfg = vlanCfg({ scenario: 'vlan-guest' });
    cfg.ports = [
      { interface: 'ether2', isTrunk: true, isAccess: false, tagged: [10], untagged: null },
      { interface: 'ether3', isTrunk: false, isAccess: true, tagged: [], untagged: 10 },
    ];
    assert(hasIssue(V.validateProject(cfg), 'error', 'guest.vlanId', 'هیچ پورت'), 'VLAN مهمان بدون عضویت پورت رد نشد');
  });

  test('PPPoE: نام کاربری دارای نویسه‌های کنترلی/اجرایی رد می‌شود', function () {
    var issues = V.validateProject(baseCfg({ wan: { type: 'pppoe', pppoeUser: 'user";/system reboot' } }));
    assert(hasIssue(issues, 'error', 'wan.pppoeUser', 'حروف لاتین'), 'نام کاربری PPPoE ناامن رد نشد');
  });

  test('Port Forward: dst-address-type=local و پورت داخلی پیش‌فرض', function () {
    var cfg = baseCfg({ extras: { portForward: { enabled: true, rules: [
      { name: 'Web', protocol: 'tcp', dstPort: '8080', toIp: '192.168.88.20', toPort: '' },
    ] } } });
    var issues = V.validateProject(cfg);
    noErrors(issues, 'toPort خالی باید به پورت خارجی برگردد');
    var r = G.generateProject(cfg, { now: FIXED_NOW });
    assert(r.rsc.indexOf('dst-address-type=local dst-port=8080') !== -1, 'dstnat باید فقط مقصد local را بگیرد');
    assert(r.rsc.indexOf('to-addresses=192.168.88.20 to-ports=8080') !== -1, 'toPort خالی باید برابر dstPort شود');
  });

  test('Port Forward: آدرس شبکه یا Broadcast مقصد قابل قبول نیست', function () {
    var issues = V.validateProject(baseCfg({ extras: { portForward: { enabled: true, rules: [
      { name: 'Bad', protocol: 'tcp', dstPort: '8080', toIp: '192.168.88.255', toPort: '80' },
    ] } } }));
    assert(hasIssue(issues, 'error', 'pf.rules', 'Network یا Broadcast') || hasIssue(issues, 'error', 'pf.rules', 'Broadcast'), 'آدرس broadcast رد نشد');
  });

  test('PCQ: نرخ اعشاری معتبر، صفر نامعتبر و سقف بالاتر از کل هشدار دارد', function () {
    assert(V.isValidRate('1.5M'), 'نرخ اعشاری معتبر');
    assert(!V.isValidRate('0M'), 'نرخ صفر باید نامعتبر باشد');
    var issues = V.validateProject(baseCfg({ extras: { bandwidth: {
      enabled: true, mode: 'pcq', upRate: '1M', downRate: '10M', perUserUp: '2M', perUserDown: '4M',
    } } }));
    assert(hasIssue(issues, 'warning', 'bandwidth.perUserUp', 'بیشتر'), 'سقف بالاتر از کل باید هشدار دهد');
  });

  test('Hotspot: Walled Garden و نام کاربری فقط ورودی معتبر می‌پذیرند', function () {
    var bad = hotspotCfg({ hotspot: {
      interface: 'ether5', network: '10.5.50.0/24', gateway: '10.5.50.1', poolStart: '10.5.50.10', poolEnd: '10.5.50.254',
      lease: '1h', profileName: 'hsprof1', serverName: 'hotspot1', dnsName: 'login.local', idleTimeout: '5m', addressesPerMac: 2,
      userProfiles: [{ name: 'up-default', rateLimit: '2M/2M', sharedUsers: 1 }],
      users: [{ name: 'user";/system reboot', profile: 'up-default', rateLimit: '', comment: '' }],
      walledGarden: ['example.com";/system reboot'],
    } });
    var issues = V.validateProject(bad);
    assert(hasIssue(issues, 'error', 'hs.users', 'حروف لاتین'), 'نام کاربر ناامن رد نشد');
    assert(hasIssue(issues, 'error', 'hs.walledGarden', 'دامنه'), 'Walled Garden ناامن رد نشد');
  });

  test('DNS safety: missing allowRemote defaults to disabled', function () {
    var cfg = T.defaultConfig('basic');
    delete cfg.dns;
    var r = G.generateProject(cfg, { now: FIXED_NOW }).rsc;
    assert(r.indexOf('/ip dns set allow-remote-requests=no') !== -1, 'missing DNS config must not create an open resolver');
  });

  test('Validation rejects non-boolean security-sensitive settings', function () {
    var cfg = T.defaultConfig('basic');
    cfg.dns.allowRemote = 'false';
    assert(hasIssue(V.validateProject(cfg), 'error', 'dns.allowRemote', 'true یا false'), 'string DNS boolean must be rejected');
    cfg = T.defaultConfig('basic');
    cfg.extras.security.enabled = 'false';
    assert(hasIssue(V.validateProject(cfg), 'error', 'extras.security.enabled', 'true یا false'), 'string security boolean must be rejected');
    cfg = T.defaultConfig('basic');
    cfg.extras.portForward.enabled = 'false';
    assert(hasIssue(V.validateProject(cfg), 'error', 'extras.portForward.enabled', 'true یا false'), 'string Port Forward boolean must be rejected');
    cfg = T.defaultConfig('vlan');
    A.configureLanPlan(cfg, { layout: 'segmented', cameras: true, managedSwitch: false });
    cfg.lan.networkPlan.cameraInternet = 'false';
    assert(hasIssue(V.validateProject(cfg), 'error', 'lan.networkPlan.cameraInternet', 'true یا false'), 'string camera Internet boolean must be rejected');
  });

  test('WAN validation rejects unsupported connection mode and Router-mode static WAN', function () {
    var cfg = T.defaultConfig('basic');
    cfg.wan.connectionMode = 'invalid';
    assert(hasIssue(V.validateProject(cfg), 'error', 'wan.connectionMode', 'Router یا Bridge'), 'invalid WAN topology must be rejected');
    cfg.wan.connectionMode = 'router';
    cfg.wan.type = 'static';
    assert(hasIssue(V.validateProject(cfg), 'error', 'wan.type', 'مودم در حالت Router'), 'static WAN in router topology must be rejected');
  });

  test('DNS: جداکننده‌ی semicolon نرمال می‌شود و Resolver عمومی هشدار دارد', function () {
    var cfg = baseCfg({ dns: { servers: '8.8.8.8;1.1.1.1', allowRemote: true } });
    var r = G.generateProject(cfg, { now: FIXED_NOW });
    assert(r.rsc.indexOf('servers=8.8.8.8,1.1.1.1') !== -1, 'DNS list باید با comma ساخته شود');
    assert(hasIssue(V.validateProject(cfg), 'warning', 'dns.allowRemote', 'DNS Resolver عمومی'), 'هشدار DNS عمومی نیست');
  });

  test('متن‌های آزاد: newline و متغیر در رشته‌های نقل‌قول‌شده خنثی می‌شوند', function () {
    var r = G.generateProject(baseCfg({ identity: 'Office\n/system reboot $HOME' }), { now: FIXED_NOW });
    assert(r.rsc.indexOf('name="Office /system reboot \\$HOME"') !== -1, 'رشته‌ی Identity باید escape شود');
    assert(r.rsc.indexOf('name="Office\n/system reboot') === -1, 'newline نباید دستور جدید بسازد');
  });

  test('اعتبارسنجی: ورودی‌های واردشده با ردیف null خطا می‌دهند و باعث crash نمی‌شوند', function () {
    var vlanIssues = V.validateProject(vlanCfg({ vlans: [null, { id: 20, name: 'guest', subnet: '192.168.20.0/24', gateway: '192.168.20.1', dhcpEnabled: true, dhcpStart: '192.168.20.100', dhcpEnd: '192.168.20.200', lease: '1d' }] }));
    assert(hasIssue(vlanIssues, 'error', 'vlans', 'ساختار VLAN'), 'ردیف null در VLAN رد نشد');
    var hs = hotspotCfg();
    hs.hotspot.users = [null, { name: 'valid_user', profile: 'up-default', rateLimit: '', comment: '' }];
    assert(hasIssue(V.validateProject(hs), 'error', 'hs.users', 'ساختار کاربر'), 'ردیف null در کاربران Hotspot رد نشد');
  });


  test('RouterOS v6 و v7: VLAN، PPPoE، Port Forward، PCQ و فایروال تولید می‌شوند', function () {
    ['6', '7'].forEach(function (version) {
      var cfg = vlanCfg({ scenario: 'vlan-guest', routerosVersion: version });
      cfg.wan = { interface: 'ether1', name: 'wan', type: 'pppoe', pppoeUser: 'user@example.com', pppoeService: 'internet' };
      cfg.extras = {
        security: { enabled: true, allowIcmp: false },
        portForward: { enabled: true, rules: [
          { name: 'NVR', protocol: 'tcp', dstPort: '8443', toIp: '192.168.10.100', toPort: '443' },
        ] },
        bandwidth: { enabled: true, mode: 'pcq', upRate: '5M', downRate: '20M', perUserUp: '1M', perUserDown: '4M' },
      };
      noErrors(V.validateProject(cfg), 'RouterOS v' + version);
      var r = G.generateProject(cfg, { now: FIXED_NOW });
      assert(r.rsc.indexOf('pppoe-client add name=pppoe-out1') !== -1, 'PPPoE در v' + version + ' تولید نشد');
      assert(r.rsc.indexOf('dst-address-type=local dst-port=8443 in-interface=pppoe-out1') !== -1, 'Port Forward در v' + version + ' تولید نشد');
      assert(r.rsc.indexOf('pcq-classifier=dst-address') !== -1 && r.rsc.indexOf('pcq-classifier=src-address') !== -1, 'PCQ در v' + version + ' تولید نشد');
      assert(r.rsc.indexOf('vlan-filtering=yes') !== -1 && r.rsc.indexOf('mikrotik-config:input-anchor') !== -1, 'VLAN/Firewall در v' + version + ' تولید نشد');
    });
  });

  test('Hotspot: ارجاع به پروفایل تعریف‌نشده رد می‌شود', function () {
    var cfg = hotspotCfg();
    cfg.hotspot.users[0].profile = 'unknown-profile';
    assert(hasIssue(V.validateProject(cfg), 'error', 'hs.users', 'تعریف نشده'), 'پروفایل ناشناخته باید رد شود');
  });

  test('LAN: پورت فیزیکی تکراری یا برابر نام Bridge رد می‌شود', function () {
    var duplicate = V.validateProject(baseCfg({ lan: {
      name: 'bridge-lan', ports: ['ether2', 'ether2'], ip: '192.168.88.1/24',
      dhcpEnabled: true, dhcpStart: '192.168.88.100', dhcpEnd: '192.168.88.200', lease: '1d',
    } }));
    assert(hasIssue(duplicate, 'error', 'lan.ports', 'تکراری'), 'پورت LAN تکراری رد نشد');
    var bridge = V.validateProject(baseCfg({ lan: {
      name: 'bridge-lan', ports: ['bridge-lan'], ip: '192.168.88.1/24',
      dhcpEnabled: true, dhcpStart: '192.168.88.100', dhcpEnd: '192.168.88.200', lease: '1d',
    } }));
    assert(hasIssue(bridge, 'error', 'lan.ports', 'Bridge'), 'Bridge به‌عنوان پورت فیزیکی رد نشد');
  });

  test('Composite: VLAN guest and Hotspot coexist', function () {
    var cfg = T.defaultConfig('vlan'); cfg.features = { guest: true, hotspot: true };
    cfg.guest = { enabled: true, vlanId: 20 };
    cfg.vlans.push({ id: 20, name: 'guest', subnet: '192.168.20.0/24', gateway: '192.168.20.1', dhcpEnabled: true, dhcpStart: '192.168.20.100', dhcpEnd: '192.168.20.200', lease: '1d' });
    cfg.ports[0].tagged.push(20); cfg.ports.push({ interface: 'ether4', isTrunk: false, isAccess: true, tagged: [], untagged: 20 });
    cfg.hotspot.interface = 'vlan20-guest'; cfg.hotspot.network = '192.168.20.0/24'; cfg.hotspot.gateway = '192.168.20.1'; cfg.hotspot.poolStart = '192.168.20.100'; cfg.hotspot.poolEnd = '192.168.20.200';
    var r = G.generateProject(cfg, { now: FIXED_NOW });
    assert(r.rsc.indexOf('/ip hotspot add name=hotspot1 interface=vlan20-guest') !== -1, 'Hotspot overlay missing');
    assert(r.rsc.indexOf('address-pool=pool-vlan20 profile=hsprof1') !== -1, 'Hotspot should reuse VLAN DHCP pool');
    assert(r.rsc.indexOf('/ip dhcp-server add name=hs-dhcp') === -1, 'Duplicate DHCP server created on VLAN');
    assert(r.rsc.indexOf('جداسازی شبکه‌ی مهمان') !== -1, 'Guest isolation missing');
    noErrors(V.validateProject(cfg), 'composite config');
  });
  test('NTP and admin user generated safely', function () {
    var cfg = T.defaultConfig('basic');
    cfg.system = { ntp: { enabled: true, primary: 'time.cloudflare.com', secondary: 'pool.ntp.org' }, adminUser: { enabled: true, name: 'netadmin' } };
    var r = G.generateProject(cfg, { now: FIXED_NOW });
    assert(r.rsc.indexOf('/system ntp client servers add address=time.cloudflare.com') !== -1, 'NTP missing');
    assert(r.rsc.indexOf('/user add name="netadmin" group=full disabled=yes') !== -1, 'disabled admin missing');
    noErrors(V.validateProject(cfg), 'system services');
  });

  test('RouterOS v6: NTP client uses legacy server properties', function () {
    var cfg = T.defaultConfig('basic'); cfg.routerosVersion = '6';
    cfg.system = { ntp: { enabled: true, primary: '162.159.200.1', secondary: '162.159.200.123' }, adminUser: { enabled: false, name: 'netadmin' } };
    var r = G.generateProject(cfg, { now: FIXED_NOW });
    assert(r.rsc.indexOf('primary-ntp=162.159.200.1') !== -1, 'v6 primary NTP missing');
    assert(r.rsc.indexOf('secondary-ntp=162.159.200.123') !== -1, 'v6 secondary NTP missing');
  });
  test('RouterOS v6: فعال‌سازی فایروال IPv6 هشدار نصب بسته را می‌دهد', function () {
    var cfg = T.defaultConfig('basic');
    cfg.routerosVersion = '6';
    cfg.extras.security.enabled = true;
    cfg.extras.security.ipv6Enabled = true;
    assert(hasIssue(V.validateProject(cfg), 'warning', 'security.ipv6Enabled', 'بسته IPv6'), 'IPv6 package prerequisite warning missing');
  });

  test('RouterOS v6: نام دامنه برای NTP رد و آدرس IPv4 پذیرفته می‌شود', function () {
    var cfg = T.defaultConfig('basic');
    cfg.routerosVersion = '6';
    cfg.system = { ntp: { enabled: true, primary: 'time.cloudflare.com', secondary: 'pool.ntp.org' }, adminUser: { enabled: false, name: 'netadmin' } };
    assert(hasIssue(V.validateProject(cfg), 'error', 'system.ntp', 'IPv4'), 'RouterOS v6 must reject NTP hostnames');
    cfg.system.ntp.primary = '162.159.200.1';
    cfg.system.ntp.secondary = '162.159.200.123';
    noErrors(V.validateProject(cfg), 'RouterOS v6 NTP IPv4 addresses');
  });

  test('System validation: malformed NTP and admin names are rejected', function () {
    var cfg = T.defaultConfig('basic');
    cfg.system = { ntp: { enabled: true, primary: 'bad..host', secondary: '' }, adminUser: { enabled: true, name: 'bad name' } };
    var issues = V.validateProject(cfg);
    assert(hasIssue(issues, 'error', 'system.ntp', null), 'bad NTP server accepted');
    assert(hasIssue(issues, 'error', 'system.adminUser', null), 'bad admin name accepted');
  });

  test('فایروال VLAN دوربین: DHCP و DNS لازم به روتر مجاز و دسترسی مدیریتی مسدود است', function () {
    var cfg = T.defaultConfig('basic');
    A.configureLanPlan(cfg, { layout: 'segmented', cameras: true });
    cfg.dns = cfg.dns || {};
    cfg.dns.allowRemote = true;
    cfg.extras = { security: { enabled: true, allowIcmp: false } };
    var r = G.generateProject(cfg, { now: FIXED_NOW }).rsc;
    var dhcp = r.indexOf('/ip firewall filter add chain=input in-interface-list=CAMERAS protocol=udp dst-port=67 action=accept');
    var dnsUdp = r.indexOf('/ip firewall filter add chain=input in-interface-list=CAMERAS protocol=udp dst-port=53 action=accept');
    var dnsTcp = r.indexOf('/ip firewall filter add chain=input in-interface-list=CAMERAS protocol=tcp dst-port=53 action=accept');
    var drop = r.indexOf('/ip firewall filter add chain=input in-interface-list=CAMERAS action=drop');
    assert(dhcp !== -1 && dnsUdp !== -1 && dnsTcp !== -1 && drop !== -1, 'camera DHCP/DNS and input isolation rules must exist');
    assert(dhcp < drop && dnsUdp < drop && dnsTcp < drop, 'required camera services must precede camera input drop');
    assert(r.indexOf('in-interface-list=CAMERAS action=accept') === -1, 'camera VLAN must not receive general router access');
  });

  test('فایروال VLAN دوربین: با غیرفعال بودن DNS روتر، فقط DHCP مجاز می‌ماند', function () {
    var cfg = T.defaultConfig('basic');
    A.configureLanPlan(cfg, { layout: 'segmented', cameras: true });
    cfg.dns = cfg.dns || {};
    cfg.dns.allowRemote = false;
    cfg.extras = { security: { enabled: true, allowIcmp: false } };
    var r = G.generateProject(cfg, { now: FIXED_NOW }).rsc;
    assert(r.indexOf('in-interface-list=CAMERAS protocol=udp dst-port=67 action=accept') !== -1, 'camera DHCP must remain allowed');
    assert(r.indexOf('in-interface-list=CAMERAS protocol=udp dst-port=53 action=accept') === -1, 'camera DNS UDP must follow DNS setting');
    assert(r.indexOf('in-interface-list=CAMERAS protocol=tcp dst-port=53 action=accept') === -1, 'camera DNS TCP must follow DNS setting');
  });

  test('فایروال شبکه مهمان: دسترسی کارکنان به مهمان نیز مسدود است', function () {
    var cfg = T.defaultConfig('basic');
    A.configureLanPlan(cfg, { layout: 'segmented', guest: true, cameras: false });
    var r = G.generateProject(cfg, { now: FIXED_NOW }).rsc;
    assert(r.indexOf('in-interface-list=LAN out-interface=vlan20-guest action=drop') !== -1, 'staff-to-guest isolation rule missing');
    assert(r.indexOf('in-interface=vlan20-guest out-interface-list=LAN action=drop') !== -1, 'guest-to-staff isolation rule missing');
    assert(r.indexOf('in-interface=vlan20-guest out-interface=wan action=accept') !== -1, 'guest internet access rule missing');
  });

  test('Phase 3 design defaults home to one LAN', function () {
    var r = A.designNetworkNeeds({ profile: 'home', devices: 8, guest: false, cameras: false, managedSwitch: false });
    assert(r.ok, 'valid home design expected'); assertEq(r.design.layout, 'single', 'home should use one LAN');
    assertEq(r.design.groups.length, 1, 'only staff group expected');
  });
  test('Phase 3 design maps guest and camera networks explicitly', function () {
    var r = A.designNetworkNeeds({ profile: 'small', devices: 40, guest: true, cameras: true, managedSwitch: true });
    assert(r.ok, 'valid segmented design expected'); assertEq(r.design.layout, 'segmented', 'segmentation expected');
    assertEq(r.design.groups.length, 3, 'three groups expected'); assertEq(r.design.groups[1].vlanId, 20, 'guest VLAN');
    assertEq(r.design.groups[2].vlanId, 30, 'camera VLAN'); assert(r.generatorOptions.managedSwitch, 'switch option lost');
  });
  test('Phase 3 asks before assuming a managed switch', function () {
    var r = A.designNetworkNeeds({ profile: 'enterprise', devices: 120, guest: true });
    assert(r.design.needsManagedSwitchConfirmation, 'switch availability must not be guessed');
    assert(r.questions.some(function (q) { return q.key === 'managedSwitch'; }), 'switch question missing');
  });
  test('Phase 3 rejects invalid device counts', function () {
    var r = A.designNetworkNeeds({ profile: 'small', devices: -2 }); assert(!r.ok, 'negative count must fail');
  });
  test('Phase 3 warns and asks about secure remote management', function () {
    var r = A.designNetworkNeeds({ profile: 'small', devices: 20, remoteManagement: true });
    assert(r.warnings.some(function (w) { return w.indexOf('VPN') !== -1; }), 'VPN warning missing');
    assert(r.questions.some(function (q) { return q.key === 'remoteAccessMethod'; }), 'VPN method question missing');
  });
  test('Phase 3 does not force an unsupported single-group VLAN design for enterprise', function () {
    var r = A.designNetworkNeeds({ profile: 'enterprise', devices: 120, managedSwitch: false });
    assertEq(r.design.layout, 'single', 'do not create segmented plan without a second group');
    assert(r.questions.some(function (q) { return q.key === 'networkSegments'; }), 'enterprise segmentation question missing');
  });
  test('Phase 3 accepts an explicitly confirmed single-segment enterprise network', function () {
    var r = A.designNetworkNeeds({ profile: 'enterprise', devices: 120, networkSegments: 'none' });
    assert(r.ok, 'confirmed single-segment enterprise design should be valid');
    assertEq(r.design.layout, 'single', 'confirmed none should stay single LAN');
    assert(!r.questions.some(function (q) { return q.key === 'networkSegments'; }), 'no segment question expected after explicit confirmation');
  });

  test('Phase 3 enterprise design requires an explicit segment decision', function () {
    var r = A.designNetworkNeeds({ profile: 'enterprise', devices: 120 });
    assert(r.questions.some(function (q) { return q.key === 'networkSegments'; }), 'enterprise must ask instead of assuming one LAN');
    r = A.designNetworkNeeds({ profile: 'enterprise', devices: 120, networkSegments: 'none' });
    assertEq(r.design.layout, 'single', 'explicit none should produce one LAN');
    r = A.designNetworkNeeds({ profile: 'enterprise', devices: 120, networkSegments: 'both', managedSwitch: true });
    assertEq(r.design.layout, 'segmented', 'both segments should be applied');
    assert(r.design.guestIsolation && r.design.cameraIsolation, 'both segment flags should be enabled');
  });
  test('Phase 3 remote VPN and multi-WAN are never silently generated', function () {
    var remote = A.designNetworkNeeds({ profile: 'small', devices: 30, remoteManagement: true });
    assert(remote.questions.some(function (q) { return q.key === 'remoteAccessMethod'; }), 'remote VPN method should be requested');
    remote = A.designNetworkNeeds({ profile: 'small', devices: 30, remoteManagement: true, remoteAccessMethod: 'wireguard' });
    assert(!remote.questions.length, 'answered VPN question should be resolved');
    assert(!remote.generatorReady && remote.unsupportedFeatures.indexOf('remote-management-vpn') !== -1, 'VPN must remain outside generator scope');
    var multi = A.designNetworkNeeds({ profile: 'small', devices: 30, internetRedundancy: true });
    assert(multi.questions.some(function (q) { return q.key === 'wanCount'; }), 'WAN count should be requested');
    multi = A.designNetworkNeeds({ profile: 'small', devices: 30, internetRedundancy: true, wanCount: '2' });
    assert(!multi.generatorReady && multi.unsupportedFeatures.indexOf('multi-wan') !== -1, 'multi-WAN must not be auto-generated');
  });
  test('Phase 3 supported basic design is marked generator-ready only after questions are answered', function () {
    var pending = A.designNetworkNeeds({ profile: 'small', guest: true });
    assert(!pending.generatorReady, 'unanswered switch/device questions must block apply');
    var ready = A.designNetworkNeeds({ profile: 'small', devices: 24, guest: true, managedSwitch: false, availablePorts: ['ether2','ether3'] });
    assert(ready.generatorReady, 'fully specified supported plan should be ready');
    var large = A.designNetworkNeeds({ profile: 'home', devices: 150 });
    assert(large.warnings.some(function (w) { return w.indexOf('DHCP') !== -1; }), 'large device count should warn about default DHCP capacity');
  });

  test('Phase 3 topology preview inputs: direct ports map one-to-one to VLAN groups', function () {
    var cfg = T.defaultConfig('basic');
    var r = A.configureLanPlan(cfg, { layout: 'segmented', guest: true, cameras: true, managedSwitch: false });
    assert(r.ok, 'direct-port topology should be constructible');
    assertEq(cfg.ports.length, 3, 'three segments need three access ports');
    assert(cfg.ports.every(function (p) { return p.isAccess && !p.isTrunk; }), 'direct ports must be access ports');
    assert(cfg.ports.every(function (p) { return p.interface !== cfg.wan.interface; }), 'WAN must not be assigned to LAN segment');
    assertEq(cfg.ports.map(function (p) { return Number(p.untagged); }).join(','), '10,20,30', 'each segment should map to its intended VLAN');
  });
  test('Phase 3 topology preview inputs: managed switch uses one tagged trunk', function () {
    var cfg = T.defaultConfig('basic');
    var r = A.configureLanPlan(cfg, { layout: 'segmented', guest: true, cameras: true, managedSwitch: true });
    assert(r.ok, 'managed-switch topology should be constructible');
    assertEq(cfg.ports.length, 1, 'managed switch should use one router trunk');
    assert(cfg.ports[0].isTrunk && !cfg.ports[0].isAccess, 'router port should be trunk');
    assertEq(cfg.ports[0].tagged.join(','), '10,20,30', 'all selected VLANs should be tagged');
    assert(cfg.ports[0].interface !== cfg.wan.interface, 'WAN must not be used as trunk');
  });

  test('Phase 3 segmented design requires explicit physical LAN ports', function () {
    var pending = A.designNetworkNeeds({ profile: 'small', devices: 30, guest: true, managedSwitch: false });
    assert(pending.questions.some(function (q) { return q.key === 'availablePorts'; }), 'physical ports must not be guessed');
    var ready = A.designNetworkNeeds({ profile: 'small', devices: 30, guest: true, managedSwitch: false, availablePorts: ['ether2','ether3'] });
    assert(!ready.questions.some(function (q) { return q.key === 'availablePorts'; }), 'explicit ports should resolve the question');
    assertEq(ready.generatorOptions.availablePorts.length, 2, 'provided physical ports should be retained');
  });
  test('Phase 3 generator uses only explicitly supplied physical LAN ports', function () {
    var cfg = T.defaultConfig('basic');
    var r = A.configureLanPlan(cfg, { layout: 'segmented', guest: true, cameras: true, managedSwitch: false, availablePorts: ['ether3','ether5','ether6'] });
    assert(r.ok, 'three supplied LAN ports should build the plan');
    assertEq(cfg.ports.map(function (p) { return p.interface; }).join(','), 'ether3,ether5,ether6', 'use supplied physical ports in order');
    cfg = T.defaultConfig('basic');
    r = A.configureLanPlan(cfg, { layout: 'segmented', guest: true, cameras: true, managedSwitch: false, availablePorts: ['ether3','ether5'] });
    assert(!r.ok, 'insufficient physical ports must fail safely');
  });
  test('Phase 3 physical port selection rejects WAN and invalid interface names', function () {
    var cfg = T.defaultConfig('basic');
    var r = A.configureLanPlan(cfg, { layout: 'segmented', guest: true, managedSwitch: false, availablePorts: ['ether1','bad port','ether3','ether4'] });
    assert(r.ok, 'one valid non-WAN port is enough for one segment');
    assertEq(cfg.ports[0].interface, 'ether3', 'WAN and malformed names must be excluded');
  });

  test('Phase 3 camera internet access requires an explicit user choice', function () {
    var pending = A.designNetworkNeeds({ profile: 'small', devices: 25, cameras: true, managedSwitch: false, availablePorts: ['ether2','ether3'] });
    assert(pending.questions.some(function (q) { return q.key === 'cameraInternet'; }), 'camera internet policy must be explicit');
    var blocked = A.designNetworkNeeds({ profile: 'small', devices: 25, cameras: true, managedSwitch: false, availablePorts: ['ether2','ether3'], cameraInternet: false });
    assert(!blocked.design.cameraInternet, 'camera internet should remain disabled when not allowed');
    assert(blocked.warnings.some(function (w) { return w.indexOf('غیرفعال می‌ماند') !== -1; }), 'disabled camera internet rationale missing');
    var allowed = A.designNetworkNeeds({ profile: 'small', devices: 25, cameras: true, managedSwitch: false, availablePorts: ['ether2','ether3'], cameraInternet: true });
    assert(allowed.design.cameraInternet, 'explicitly allowed camera internet should be reflected');
  });


  /* ------------------------ Phase 4: Multi-WAN foundation ------------------------ */
  var MW = isNode ? require('../js/multiwan.js') : window.MikroTikMultiWan;

  test('Phase 4 default Multi-WAN plan is disabled and contains two ordered WANs', function () {
    var plan = MW.defaultPlan();
    assertEq(plan.enabled, false, 'default must preserve single-WAN behavior');
    assertEq(plan.connections.length, 2, 'two WAN entries expected');
    assertEq(plan.connections[0].priority, 1, 'primary priority');
    assertEq(plan.connections[1].priority, 2, 'backup priority');
    noErrors(MW.validate(plan, '7'), 'disabled plan');
  });

  test('Phase 4 accepts a valid two-DHCP failover model with explicitly selected interfaces', function () {
    var plan = MW.defaultPlan(); plan.enabled = true;
    plan.connections[0].interface = 'ether1';
    plan.connections[1].interface = 'sfp1';
    noErrors(MW.validate(plan, '7'), 'two DHCP WANs with explicit ports');
  });

  test('Phase 4 rejects fewer than two and more than four WANs', function () {
    var plan = MW.defaultPlan(); plan.enabled = true; plan.connections = [plan.connections[0]];
    assert(hasIssue(MW.validate(plan, '7'), 'error', 'connections', 'دست‌کم دو'), 'one WAN must be rejected');
    plan.connections = [1,2,3,4,5].map(function (n) {
      return { id:'wan'+n, interface:'ether'+n, name:'wan'+n, type:'dhcp', priority:n, checkTarget:'1.1.1.'+n };
    });
    assert(hasIssue(MW.validate(plan, '7'), 'error', 'connections', 'حداکثر چهار'), 'five WANs must be rejected');
  });

  test('Phase 4 rejects duplicate interfaces, names, targets and priorities', function () {
    var plan = MW.defaultPlan(); plan.enabled = true;
    plan.connections[0].interface = 'ether1';
    plan.connections[1].interface = 'sfp1';
    plan.connections[1].interface = plan.connections[0].interface;
    plan.connections[1].name = plan.connections[0].name;
    plan.connections[1].checkTarget = plan.connections[0].checkTarget;
    plan.connections[1].priority = plan.connections[0].priority;
    var issues = MW.validate(plan, '7');
    assert(hasIssue(issues, 'error', '.interface', 'نمی‌تواند'), 'duplicate physical interface');
    assert(hasIssue(issues, 'error', '.name', 'تکراری'), 'duplicate logical name');
    assert(hasIssue(issues, 'error', '.checkTarget', 'یکتا'), 'duplicate health target');
    assert(hasIssue(issues, 'error', '.priority', 'تکراری'), 'duplicate priority');
  });

  test('Phase 4 validates Static WAN subnet and gateway relationship', function () {
    var plan = MW.defaultPlan(); plan.enabled = true;
    plan.connections[0].interface = 'ether1';
    plan.connections[1].interface = 'sfp1';
    plan.connections[0].type = 'static'; plan.connections[0].ip = '203.0.113.2/24'; plan.connections[0].gateway = '203.0.113.1';
    noErrors(MW.validate(plan, '7'), 'valid static WAN');
    plan.connections[0].gateway = '198.51.100.1';
    assert(hasIssue(MW.validate(plan, '7'), 'error', '.gateway', 'همان زیرشبکه'), 'out-of-subnet gateway');
  });

  test('Phase 4 requires PPPoE username but never asks for a password', function () {
    var plan = MW.defaultPlan(); plan.enabled = true;
    plan.connections[0].interface = 'ether1';
    plan.connections[1].interface = 'sfp1';
    plan.connections[0].type = 'pppoe'; plan.connections[0].pppoeUser = '';
    assert(hasIssue(MW.validate(plan, '7'), 'error', '.pppoeUser', 'نام کاربری'), 'empty PPPoE username');
    plan.connections[0].pppoeUser = 'subscriber@example';
    noErrors(MW.validate(plan, '7'), 'valid PPPoE username');
    assert(JSON.stringify(plan).indexOf('password') === -1, 'Multi-WAN model must not contain password fields');
  });

  test('Phase 4 rejects unsupported mode, RouterOS version and invalid health-check values', function () {
    var plan = MW.defaultPlan(); plan.enabled = true; plan.mode = 'load-balance';
    plan.healthCheck.interval = 'soon'; plan.healthCheck.timeout = '0s';
    var issues = MW.validate(plan, '8');
    assert(hasIssue(issues, 'error', 'mode', 'Load Balancing'), 'load balancing must remain unsupported');
    assert(hasIssue(issues, 'error', 'routerosVersion', '۶ یا ۷'), 'unknown RouterOS version');
    assert(hasIssue(issues, 'error', 'interval', 'فاصله'), 'invalid interval');
    assert(hasIssue(issues, 'error', 'timeout', 'مهلت'), 'invalid timeout');
  });

  test('Phase 4 rejects invalid health targets and non-contiguous priorities', function () {
    var plan = MW.defaultPlan(); plan.enabled = true;
    plan.connections[0].checkTarget = '224.0.0.1';
    plan.connections[1].priority = 3;
    var issues = MW.validate(plan, '6');
    assert(hasIssue(issues, 'error', '.checkTarget', 'Unicast'), 'multicast health target');
    assert(hasIssue(issues, 'error', 'connections', 'پیوسته'), 'priority gap');
  });


  test('Phase 4 generator: DHCP WANs use lease-bound probe routes and recursive failover defaults', function () {
    var cfg = T.defaultConfig('basic');
    cfg.multiWan = MW.defaultPlan(); cfg.multiWan.enabled = true;
    cfg.multiWan.connections[0].interface = 'ether1';
    cfg.multiWan.connections[1].interface = 'sfp1';
    var r = G.generateProject(cfg, { now: FIXED_NOW }).rsc;
    assert(r.indexOf('add-default-route=no') !== -1, 'DHCP must not create competing dynamic default routes');
    assert(r.indexOf('gateway=$"gateway-address" scope=10') !== -1, 'DHCP lease script must bind probe route to its own gateway');
    assert(r.indexOf('gateway=1.1.1.1 target-scope=11 check-gateway=ping distance=1') !== -1, 'primary recursive default route missing');
    assert(r.indexOf('gateway=8.8.8.8 target-scope=11 check-gateway=ping distance=2') !== -1, 'backup recursive default route missing');
    assert(r.indexOf('/routing/settings set check-gateway-ping-interval=10s check-gateway-ping-timeout=1s') !== -1, 'v7 ping timing must be applied');
  });

  test('Phase 4 generator: Static and PPPoE WANs create interface-bound probe routes', function () {
    var cfg = T.defaultConfig('basic');
    cfg.multiWan = MW.defaultPlan(); cfg.multiWan.enabled = true;
    cfg.multiWan.connections[0].interface = 'ether1';
    cfg.multiWan.connections[1].interface = 'sfp1';
    cfg.multiWan.connections[0].type = 'static';
    cfg.multiWan.connections[0].ip = '203.0.113.2/24';
    cfg.multiWan.connections[0].gateway = '203.0.113.1';
    cfg.multiWan.connections[1].type = 'pppoe';
    cfg.multiWan.connections[1].pppoeUser = 'isp-user';
    var r = G.generateProject(cfg, { now: FIXED_NOW }).rsc;
    assert(r.indexOf('gateway=203.0.113.1 scope=10') !== -1, 'Static probe route must use configured gateway');
    assert(r.indexOf('name=pppoe-wan2 interface=wan2 user="isp-user" add-default-route=no') !== -1, 'PPPoE client must not add its own default route');
    assert(r.indexOf('gateway=pppoe-wan2 scope=10') !== -1, 'PPPoE probe route must use its own interface');
  });

  test('Phase 4 generator: NAT and WAN interface list include every failover egress', function () {
    var cfg = T.defaultConfig('basic');
    cfg.multiWan = MW.defaultPlan(); cfg.multiWan.enabled = true;
    cfg.multiWan.connections[0].interface = 'ether1';
    cfg.multiWan.connections[1].interface = 'sfp1';
    cfg.multiWan.connections[1].type = 'pppoe';
    cfg.multiWan.connections[1].pppoeUser = 'backup-user';
    var r = G.generateProject(cfg, { now: FIXED_NOW }).rsc;
    assert(r.indexOf('out-interface=wan1 action=masquerade') !== -1, 'primary WAN NAT missing');
    assert(r.indexOf('out-interface=pppoe-wan2 action=masquerade') !== -1, 'PPPoE WAN NAT missing');
    assert(r.indexOf('list=WAN interface=wan1') !== -1, 'primary WAN interface list membership missing');
    assert(r.indexOf('list=WAN interface=pppoe-wan2') !== -1, 'PPPoE WAN interface list membership missing');
  });

  test('Phase 4 project validation blocks invalid enabled Multi-WAN plans', function () {
    var cfg = T.defaultConfig('basic');
    cfg.multiWan = MW.defaultPlan(); cfg.multiWan.enabled = true;
    cfg.multiWan.connections[0].interface = 'ether1';
    cfg.multiWan.connections[1].interface = 'sfp1';
    cfg.multiWan.connections[1].interface = cfg.multiWan.connections[0].interface;
    assert(hasIssue(V.validateProject(cfg), 'error', 'multiWan.connections.1.interface', 'نمی‌تواند'), 'project validation must include Multi-WAN errors');
  });

  test('Phase 4 RouterOS v6 omits v7-only global ping timing settings', function () {
    var cfg = T.defaultConfig('basic');
    cfg.routerosVersion = '6';
    cfg.multiWan = MW.defaultPlan(); cfg.multiWan.enabled = true;
    cfg.multiWan.connections[0].interface = 'ether1';
    cfg.multiWan.connections[1].interface = 'sfp1';
    var r = G.generateProject(cfg, { now: FIXED_NOW }).rsc;
    assert(r.indexOf('/routing/settings set') === -1, 'v7 routing settings must not be emitted on v6');
    assert(r.indexOf('gateway=1.1.1.1 target-scope=11 check-gateway=ping distance=1') !== -1, 'recursive route must exist on v6');
  });


  test('Phase 4 rejects WAN interfaces that are also assigned to LAN ports', function () {
    var cfg = T.defaultConfig('basic');
    cfg.multiWan = MW.defaultPlan(); cfg.multiWan.enabled = true;
    cfg.multiWan.connections[0].interface = 'ether1';
    cfg.multiWan.connections[1].interface = 'ether3';
    assert(hasIssue(V.validateProject(cfg), 'error', 'multiWan.connections.1.interface', 'هم‌زمان در شبکه LAN'), 'WAN/LAN port overlap must be blocked');
  });

  test('Phase 4 rejects RouterOS v7 ping timeout values above one second', function () {
    var plan = MW.defaultPlan(); plan.enabled = true; plan.healthCheck.timeout = '2s';
    assert(hasIssue(MW.validate(plan, '7'), 'error', 'healthCheck.timeout', 'بین 1ms تا 1s'), 'unsupported timeout should be rejected');
  });

  test('Phase 4 Multi-WAN defaults leave physical port assignment to the hardware profile', function () {
    var plan = MW.defaultPlan();
    assertEq(plan.connections[0].interface, '', 'primary WAN must not assume ether1');
    assertEq(plan.connections[1].interface, '', 'backup WAN must not assume ether6');
    plan.enabled = true;
    var issues = MW.validate(plan, '7');
    assert(hasIssue(issues, 'error', 'connections.0.interface', 'انتخاب'), 'primary WAN port must be selected by the user');
    assert(hasIssue(issues, 'error', 'connections.1.interface', 'انتخاب'), 'backup WAN port must be selected by the user');
  });

  test('Phase 4 Multi-WAN applies guest and port-forward rules to all WANs', function () {
    var cfg = T.defaultConfig('vlan-guest');
    cfg.multiWan = MW.defaultPlan(); cfg.multiWan.enabled = true;
    cfg.multiWan.connections[0].interface = 'ether1';
    cfg.multiWan.connections[1].interface = 'sfp1';
    cfg.extras.portForward = { enabled: true, hairpin: false, rules: [
      { name: 'web', protocol: 'tcp', dstPort: '8080', toIp: '192.168.10.10', toPort: '80' }
    ] };
    var r = G.generateProject(cfg, { now: FIXED_NOW }).rsc;
    assert(r.indexOf('out-interface-list=WAN action=accept') !== -1, 'guest internet rule must allow every failover WAN');
    assert(r.indexOf('in-interface-list=WAN action=dst-nat') !== -1, 'port forward must accept traffic from every WAN');
  });


  test('Phase 4 rejects Static WAN subnet overlap with LAN and another WAN', function () {
    var cfg = T.defaultConfig('basic');
    cfg.multiWan = MW.defaultPlan(); cfg.multiWan.enabled = true;
    cfg.multiWan.connections[0].interface = 'ether1';
    cfg.multiWan.connections[1].interface = 'sfp1';
    cfg.multiWan.connections[0].type = 'static';
    cfg.multiWan.connections[0].ip = '192.168.1.2/24';
    cfg.multiWan.connections[0].gateway = '192.168.1.254';
    var issues = V.validateProject(cfg);
    assert(hasIssue(issues, 'error', 'multiWan.connections.0.ip', 'با lan.ip'), 'Static WAN/LAN overlap must be blocked');

    cfg.multiWan.connections[0].ip = '203.0.113.2/24';
    cfg.multiWan.connections[0].gateway = '203.0.113.1';
    cfg.multiWan.connections[1].type = 'static';
    cfg.multiWan.connections[1].ip = '203.0.113.3/24';
    cfg.multiWan.connections[1].gateway = '203.0.113.1';
    issues = V.validateProject(cfg);
    assert(hasIssue(issues, 'error', 'multiWan.connections.1.ip', 'با WAN شماره 1'), 'Static WAN/WAN overlap must be blocked');
  });

  test('Phase 4 rejects Static WAN network and broadcast addresses', function () {
    var plan = MW.defaultPlan(); plan.enabled = true;
    plan.connections[0].interface = 'ether1';
    plan.connections[1].interface = 'sfp1';
    plan.connections[0].type = 'static'; plan.connections[0].ip = '203.0.113.0/24'; plan.connections[0].gateway = '203.0.113.1';
    assert(hasIssue(MW.validate(plan, '7'), 'error', '.ip', 'Network یا Broadcast'), 'network address must be rejected');
    plan.connections[0].ip = '203.0.113.255/24';
    assert(hasIssue(MW.validate(plan, '7'), 'error', '.ip', 'Network یا Broadcast'), 'broadcast address must be rejected');
  });

  test('Phase 4 preserves legacy single-WAN output when Multi-WAN is disabled', function () {
    var cfg = T.defaultConfig('basic');
    cfg.multiWan = MW.defaultPlan();
    var r = G.generateProject(cfg, { now: FIXED_NOW }).rsc;
    assert(r.indexOf('mw-probe-') === -1, 'disabled Multi-WAN must not add probe routes');
    assert(r.indexOf('/ip dhcp-client add interface=wan disabled=no') !== -1, 'legacy DHCP client generation must remain unchanged');
    assert(r.indexOf('out-interface=wan action=masquerade') !== -1, 'legacy single-WAN NAT must remain unchanged');
  });

  test('Phase 5.1 VPN: طرح غیرفعال هیچ خطایی تولید نمی‌کند', function () {
    assertEq(VPN.validate(VPN.defaultPlan(), '7').length, 0, 'disabled VPN should be inert');
  });

  test('Phase 5.1 VPN: WireGuard روی RouterOS v6 رد می‌شود', function () {
    var p = VPN.defaultPlan();
    p.enabled = true;
    p.protocol = 'wireguard';
    p.mode = 'site-to-site';
    p.localNetworks = ['192.168.10.0/24'];
    p.remoteNetworks = ['192.168.20.0/24'];
    p.tunnelAddress = '10.255.0.1/30';
    p.endpointAddress = 'vpn.example.com';
    assert(hasIssue(VPN.validate(p, '6'), 'error', 'vpn.protocol', 'فقط در RouterOS v7'), 'WireGuard must be blocked on v6');
  });

  test('Phase 5.1 VPN: هم‌پوشانی شبکه محلی و سمت مقابل مسدود می‌شود', function () {
    var p = VPN.defaultPlan();
    p.enabled = true;
    p.localNetworks = ['192.168.10.0/24'];
    p.remoteNetworks = ['192.168.10.128/25'];
    p.tunnelAddress = '10.255.0.1/30';
    p.endpointAddress = '198.51.100.10';
    assert(hasIssue(VPN.validate(p, '7'), 'error', 'vpn.remoteNetworks', 'هم‌پوشانی'), 'overlapping site networks must be rejected');
  });

  test('Phase 5.1 VPN: Subnet تونل نباید با LAN تداخل داشته باشد', function () {
    var p = VPN.defaultPlan();
    p.enabled = true;
    p.localNetworks = ['10.255.0.0/24'];
    p.remoteNetworks = ['192.168.20.0/24'];
    p.tunnelAddress = '10.255.0.1/30';
    p.endpointAddress = '198.51.100.10';
    assert(hasIssue(VPN.validate(p, '7'), 'error', 'vpn.tunnelAddress', 'هم‌پوشانی'), 'tunnel subnet overlap must be rejected');
  });

  test('Phase 5.1 VPN: Remote Access به Public Key معتبر هر دستگاه نیاز دارد', function () {
    var p = VPN.defaultPlan();
    p.enabled = true;
    p.mode = 'road-warrior';
    p.localNetworks = ['192.168.10.0/24'];
    p.tunnelAddress = '10.255.0.1/24';
    p.peers = [{ name: 'laptop-1', tunnelAddress: '10.255.0.2/32', publicKey: '' }];
    assert(hasIssue(VPN.validate(p, '7'), 'error', 'vpn.peers.0.publicKey', 'Public Key'), 'peer public key must be required');
  });

  test('Phase 5.1 VPN: آدرس Endpoint و پورت خارج از محدوده رد می‌شوند', function () {
    var p = VPN.defaultPlan();
    p.enabled = true;
    p.localNetworks = ['192.168.10.0/24'];
    p.remoteNetworks = ['192.168.20.0/24'];
    p.tunnelAddress = '10.255.0.1/30';
    p.endpointAddress = 'bad host name';
    p.endpointPort = 70000;
    var issues = VPN.validate(p, '7');
    assert(hasIssue(issues, 'error', 'vpn.endpointAddress', 'آدرس IP یا نام دامنه'), 'invalid endpoint must be rejected');
    assert(hasIssue(issues, 'error', 'vpn.endpointPort', '1 تا 65535'), 'invalid port must be rejected');
  });

  test('Phase 5.1 VPN: شبکه‌های مجاز باید زیرمجموعه LAN انتخاب‌شده باشند', function () {
    var p = VPN.defaultPlan();
    p.enabled = true;
    p.mode = 'road-warrior';
    p.localNetworks = ['192.168.10.0/24'];
    p.tunnelAddress = '10.255.0.1/24';
    p.peers = [{ name: 'laptop-1', tunnelAddress: '10.255.0.2/32', publicKey: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' }];
    p.access.allowedNetworks = ['192.168.20.0/24'];
    assert(hasIssue(VPN.validate(p, '7'), 'error', 'vpn.access.allowedNetworks.0', 'داخل یکی از شبکه‌های محلی'), 'out-of-scope access network must be rejected');
  });

  test('Phase 5.2 VPN: Site-to-Site معتبر بدون خطای مسدودکننده اعتبارسنجی می‌شود', function () {
    var p = VPN.defaultPlan(); p.enabled = true; p.protocol = 'wireguard'; p.mode = 'site-to-site';
    p.localNetworks = ['192.168.10.0/24']; p.remoteNetworks = ['192.168.20.0/24']; p.tunnelAddress = '10.255.0.1/30'; p.access.allowedNetworks = ['192.168.10.0/24'];
    p.endpointAddress = 'vpn.example.net'; p.peers = [{ name: 'branch', tunnelAddress: '10.255.0.2/32', publicKey: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' }];
    assert(!VPN.validate(p, '7').some(function (x) { return x.level === 'error'; }), 'valid S2S plan should pass');
  });

  test('Phase 5.2 VPN: Site-to-Site خروجی WireGuard و Route شبکه مقابل را تولید می‌کند', function () {
    var cfg = T.defaultConfig('basic'); cfg.vpn = VPN.defaultPlan(); cfg.vpn.enabled = true;
    cfg.vpn.localNetworks = []; cfg.vpn.remoteNetworks = ['192.168.20.0/24']; cfg.vpn.tunnelAddress = '10.255.0.1/30'; cfg.vpn.access.allowedNetworks = ['192.168.88.0/24']; cfg.vpn.access.allowedNetworks = ['192.168.88.0/24'];
    cfg.vpn.endpointAddress = 'vpn.example.net'; cfg.vpn.peers = [{ name: 'branch', tunnelAddress: '10.255.0.2/32', publicKey: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' }];
    var r = G.generateProject(cfg, { now: FIXED_NOW }).rsc;
    assert(r.indexOf('/interface wireguard add name=wireguard1 listen-port=51820') !== -1, 'WireGuard interface missing');
    assert(r.indexOf('allowed-address=10.255.0.2/32,192.168.20.0/24') !== -1, 'peer allowed-address missing');
    assert(r.indexOf('dst-address=192.168.20.0/24 gateway=wireguard1') !== -1, 'remote route missing');
    assert(r.indexOf('action=accept place-before=0') < r.indexOf('action=masquerade'), 'NAT bypass must precede masquerade');
    assert(r.indexOf('private-key=') === -1, 'private key must never be generated or stored');
  });

  test('Phase 5.2 VPN: Rule ورودی WireGuard قبل از Drop فایروال امنیتی درج می‌شود', function () {
    var cfg = T.defaultConfig('basic'); cfg.vpn = VPN.defaultPlan(); cfg.vpn.enabled = true;
    cfg.vpn.localNetworks = []; cfg.vpn.remoteNetworks = ['192.168.20.0/24']; cfg.vpn.tunnelAddress = '10.255.0.1/30';
    cfg.vpn.endpointAddress = 'vpn.example.net'; cfg.vpn.peers = [{ name: 'branch', tunnelAddress: '10.255.0.2/32', publicKey: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' }];
    cfg.vpn.access.allowedNetworks = ['192.168.88.0/24'];
    cfg.extras.security.enabled = true;
    var r = G.generateProject(cfg, { now: FIXED_NOW }).rsc;
    var allow = r.indexOf('protocol=udp dst-port=51820 action=accept place-before=[find where comment="mikrotik-config:input-anchor"]');
    var drop = r.indexOf('chain=input action=drop place-before=[find where comment="mikrotik-config:input-anchor"]');
    assert(allow !== -1 && drop !== -1 && allow < drop, 'WireGuard input allow must precede final input drop');
    assert(r.indexOf('src-address=192.168.88.0/24 dst-address=192.168.20.0/24 action=accept') !== -1, 'forward rules must infer LAN from project topology');
  });

  test('Phase 5.2 VPN: دسترسی به VLAN مهمان و دوربین برای جلوگیری از دور زدن جداسازی مسدود است', function () {
    var cfg = T.defaultConfig('vlan-guest'); cfg.vpn = VPN.defaultPlan(); cfg.vpn.enabled = true;
    cfg.vpn.localNetworks = []; cfg.vpn.remoteNetworks = ['10.90.0.0/24']; cfg.vpn.tunnelAddress = '10.255.0.1/30';
    cfg.vpn.endpointAddress = 'vpn.example.net'; cfg.vpn.peers = [{ name: 'branch', tunnelAddress: '10.255.0.2/32', publicKey: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' }];
    cfg.vpn.access.allowedNetworks = ['192.168.20.0/24'];
    assert(hasIssue(V.validateProject(cfg), 'error', 'vpn.access.allowedNetworks.0', 'دور زده نشود'), 'guest VLAN must not be exposed through VPN');
  });

  test('Phase 5.2 VPN: Multi-WAN ترکیب VPN را مسدود می‌کند', function () {
    var cfg = T.defaultConfig('basic'); cfg.vpn = VPN.defaultPlan(); cfg.vpn.enabled = true;
    cfg.multiWan = { enabled: true, mode: 'failover', connections: [] };
    assert(hasIssue(V.validateProject(cfg), 'error', 'vpn', 'Multi-WAN'), 'VPN with Multi-WAN must fail closed');
  });


  test('Phase 5.2.1 VPN: خروجی Bootstrap برای هر دو روتر بدون Peer و Private Key ساخته می‌شود', function () {
    var a = T.defaultConfig('basic'), b = T.defaultConfig('basic');
    a.lan.ip = '192.168.88.1/24'; b.lan.ip = '192.168.89.1/24';
    a.vpn = VPN.defaultPlan(); b.vpn = VPN.defaultPlan();
    [a.vpn, b.vpn].forEach(function (p) {
      p.enabled = true; p.protocol = 'wireguard'; p.mode = 'site-to-site';
      p.tunnelAddress = '10.255.0.1/30'; p.publicEndpointAddress = 'vpn-a.example.net';
      p.access.allowedNetworks = ['192.168.88.0/24'];
    });
    b.vpn.tunnelAddress = '10.255.0.2/30'; b.vpn.publicEndpointAddress = 'vpn-b.example.net';
    b.vpn.access.allowedNetworks = ['192.168.89.0/24'];
    var pair = G.generateWireGuardSiteToSitePair(a, b, { now: FIXED_NOW });
    assert(pair.ok && pair.stage === 'bootstrap' && !pair.complete, 'bootstrap stage should be returned without public keys');
    assert(pair.bootstrap.routerA.indexOf('/interface wireguard add name=wireguard1 listen-port=51820') !== -1, 'Router A interface missing');
    assert(pair.bootstrap.routerB.indexOf('10.255.0.2/30') !== -1, 'Router B tunnel address missing');
    assert(pair.bootstrap.routerA.indexOf('/interface wireguard peers add') === -1, 'bootstrap must not create incomplete peer');
    assert(pair.bootstrap.routerA.indexOf('private-key=') === -1 && pair.bootstrap.routerB.indexOf('private-key=') === -1, 'private keys must never appear');
  });

  test('Phase 5.2.1 VPN: Finalize دو روتر endpoint، Public Key و Route متقابل می‌سازد', function () {
    var a = T.defaultConfig('basic'), b = T.defaultConfig('basic');
    a.lan.ip = '192.168.88.1/24'; b.lan.ip = '192.168.89.1/24';
    a.vpn = VPN.defaultPlan(); b.vpn = VPN.defaultPlan();
    [a.vpn, b.vpn].forEach(function (p) {
      p.enabled = true; p.protocol = 'wireguard'; p.mode = 'site-to-site';
      p.access.allowedNetworks = ['192.168.88.0/24'];
    });
    a.vpn.tunnelAddress = '10.255.0.1/30'; b.vpn.tunnelAddress = '10.255.0.2/30';
    a.vpn.publicEndpointAddress = 'vpn-a.example.net'; b.vpn.publicEndpointAddress = 'vpn-b.example.net';
    a.vpn.localPublicKey = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';
    b.vpn.localPublicKey = 'BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=';
    b.vpn.access.allowedNetworks = ['192.168.89.0/24'];
    var pair = G.generateWireGuardSiteToSitePair(a, b, { now: FIXED_NOW });
    assert(pair.ok && pair.complete && pair.finalize, 'finalize outputs should be generated when both public keys exist');
    assert(pair.finalize.routerA.indexOf('endpoint-address=vpn-b.example.net endpoint-port=51820') !== -1, 'Router A must target Router B public endpoint');
    assert(pair.finalize.routerB.indexOf('endpoint-address=vpn-a.example.net endpoint-port=51820') !== -1, 'Router B must target Router A public endpoint');
    assert(pair.finalize.routerA.indexOf('public-key="BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB="') !== -1, 'Router A must use Router B public key');
    assert(pair.finalize.routerB.indexOf('public-key="AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="') !== -1, 'Router B must use Router A public key');
    assert(pair.finalize.routerA.indexOf('dst-address=192.168.89.0/24 gateway=wireguard1') !== -1, 'Router A remote route missing');
    assert(pair.finalize.routerB.indexOf('dst-address=192.168.88.0/24 gateway=wireguard1') !== -1, 'Router B remote route missing');
    assert(pair.finalize.routerA.indexOf('private-key=') === -1 && pair.finalize.routerB.indexOf('private-key=') === -1, 'private keys must never appear');
  });

  test('Phase 5.2.1 VPN: Public Key نامعتبر یا Tunnel subnet نامتطابق خروجی را مسدود می‌کند', function () {
    var a = T.defaultConfig('basic'), b = T.defaultConfig('basic');
    a.lan.ip = '192.168.88.1/24'; b.lan.ip = '192.168.89.1/24';
    a.vpn = VPN.defaultPlan(); b.vpn = VPN.defaultPlan();
    [a.vpn, b.vpn].forEach(function (p) {
      p.enabled = true; p.protocol = 'wireguard'; p.mode = 'site-to-site';
      p.publicEndpointAddress = 'vpn.example.net'; p.localPublicKey = 'invalid';
    });
    a.vpn.tunnelAddress = '10.255.0.1/30'; b.vpn.tunnelAddress = '10.255.1.2/30';
    var pair = G.generateWireGuardSiteToSitePair(a, b, { now: FIXED_NOW });
    assert(!pair.ok && !pair.finalize, 'mismatched tunnel subnet must block both bootstrap and finalize');
  });


  test('Phase 5.2.1 VPN: کلید عمومی ناقص/نامعتبر Finalize را مسدود می‌کند', function () {
    var a = T.defaultConfig('basic'), b = T.defaultConfig('basic');
    a.lan.ip = '192.168.88.1/24'; b.lan.ip = '192.168.89.1/24';
    a.vpn = VPN.defaultPlan(); b.vpn = VPN.defaultPlan();
    [a.vpn, b.vpn].forEach(function (p) {
      p.enabled = true; p.protocol = 'wireguard'; p.mode = 'site-to-site';
      p.access.allowedNetworks = ['192.168.88.0/24'];
      p.publicEndpointAddress = 'vpn.example.net';
    });
    a.vpn.tunnelAddress = '10.255.0.1/30'; b.vpn.tunnelAddress = '10.255.0.2/30';
    a.vpn.localPublicKey = 'not-a-wireguard-key';
    var pair = G.generateWireGuardSiteToSitePair(a, b, { now: FIXED_NOW });
    assert(!pair.ok && !pair.finalize, 'invalid public key must fail closed');
  });

  test('Phase 5.2.1 VPN: شبکه‌های مجاز باید زیرمجموعه LAN همان روتر باشند', function () {
    var a = T.defaultConfig('basic'), b = T.defaultConfig('basic');
    a.lan.ip = '192.168.88.1/24'; b.lan.ip = '192.168.89.1/24';
    a.vpn = VPN.defaultPlan(); b.vpn = VPN.defaultPlan();
    [a.vpn, b.vpn].forEach(function (p) {
      p.enabled = true; p.protocol = 'wireguard'; p.mode = 'site-to-site';
      p.publicEndpointAddress = 'vpn.example.net';
    });
    a.vpn.tunnelAddress = '10.255.0.1/30'; b.vpn.tunnelAddress = '10.255.0.2/30';
    a.vpn.access.allowedNetworks = ['192.168.99.0/24'];
    b.vpn.access.allowedNetworks = ['192.168.89.0/24'];
    var pair = G.generateWireGuardSiteToSitePair(a, b, { now: FIXED_NOW });
    assert(!pair.ok && !pair.finalize, 'out-of-scope network must fail closed');
  });


  test('Phase 5.2.1 VPN: آدرس عمومی نامعتبر یا دارای نویسه‌های اجرایی رد می‌شود', function () {
    var a = T.defaultConfig('basic'), b = T.defaultConfig('basic');
    a.lan.ip = '192.168.88.1/24'; b.lan.ip = '192.168.89.1/24';
    a.vpn = VPN.defaultPlan(); b.vpn = VPN.defaultPlan();
    [a.vpn, b.vpn].forEach(function (p) {
      p.enabled = true; p.protocol = 'wireguard'; p.mode = 'site-to-site';
      p.access.allowedNetworks = ['192.168.88.0/24'];
      p.tunnelAddress = '10.255.0.1/30';
    });
    a.vpn.publicEndpointAddress = 'vpn-a.example.net';
    b.vpn.publicEndpointAddress = '999.999.999.999';
    b.vpn.access.allowedNetworks = ['192.168.89.0/24'];
    b.vpn.tunnelAddress = '10.255.0.2/30';
    var pair = G.generateWireGuardSiteToSitePair(a, b, { now: FIXED_NOW });
    assert(!pair.ok && !pair.finalize, 'invalid IPv4 endpoint must fail closed');
    b.vpn.publicEndpointAddress = 'vpn-b.example.net; /system reset-configuration';
    pair = G.generateWireGuardSiteToSitePair(a, b, { now: FIXED_NOW });
    assert(!pair.ok && !pair.finalize, 'command-like endpoint must fail closed');
  });

  test('Phase 5.2.1 VPN: شبکه‌های LAN دو روتر نباید هم‌پوشانی داشته باشند', function () {
    var a = T.defaultConfig('basic'), b = T.defaultConfig('basic');
    a.lan.ip = '192.168.88.1/24'; b.lan.ip = '192.168.88.2/24';
    a.vpn = VPN.defaultPlan(); b.vpn = VPN.defaultPlan();
    [a.vpn, b.vpn].forEach(function (p) {
      p.enabled = true; p.protocol = 'wireguard'; p.mode = 'site-to-site';
      p.publicEndpointAddress = 'vpn.example.net';
      p.access.allowedNetworks = ['192.168.88.0/24'];
    });
    a.vpn.tunnelAddress = '10.255.0.1/30'; b.vpn.tunnelAddress = '10.255.0.2/30';
    var pair = G.generateWireGuardSiteToSitePair(a, b, { now: FIXED_NOW });
    assert(!pair.ok && !pair.finalize, 'overlapping LANs must fail closed');
  });


  test('Phase 5.2.2 WireGuard Road Warrior: ابتدا Bootstrap بدون کلید سرور تولید می‌شود', function () {
    var cfg = T.defaultConfig('basic');
    cfg.vpn = VPN.defaultPlan();
    cfg.vpn.enabled = true; cfg.vpn.protocol = 'wireguard'; cfg.vpn.mode = 'road-warrior';
    cfg.vpn.publicEndpointAddress = 'vpn.example.net'; cfg.vpn.listenPort = 51820;
    cfg.vpn.tunnelAddress = '10.77.0.1/24'; cfg.vpn.access.allowedNetworks = ['192.168.1.0/24'];
    cfg.vpn.peers = [{ name: 'laptop', tunnelAddress: '10.77.0.2/32', publicKey: 'A'.repeat(43) + '=' }];
    var result = G.generateWireGuardRoadWarrior(cfg, { now: FIXED_NOW });
    assert(result.ok && result.stage === 'bootstrap', 'bootstrap stage should be returned before server public key');
    assert(result.bootstrap.indexOf('/interface wireguard add') !== -1, 'server interface should be created');
    assert(result.bootstrap.indexOf('private-key=') === -1, 'bootstrap must not contain private key');
    assert(!result.server && result.clients.length === 0, 'final outputs must wait for server public key');
  });

  test('Phase 5.2.2 WireGuard Road Warrior: Split Tunnel، Peer مستقل و دستور لغو تولید می‌شود', function () {
    var cfg = T.defaultConfig('basic');
    cfg.vpn = VPN.defaultPlan();
    cfg.vpn.enabled = true; cfg.vpn.protocol = 'wireguard'; cfg.vpn.mode = 'road-warrior';
    cfg.vpn.publicEndpointAddress = 'vpn.example.net'; cfg.vpn.listenPort = 51820;
    cfg.vpn.tunnelAddress = '10.77.0.1/24'; cfg.vpn.localPublicKey = 'B'.repeat(43) + '=';
    cfg.vpn.access.allowedNetworks = ['192.168.1.0/24'];
    cfg.vpn.clientDns = '192.168.1.1';
    cfg.vpn.peers = [{ name: 'laptop-01', tunnelAddress: '10.77.0.2/32', publicKey: 'A'.repeat(43) + '=' }];
    var result = G.generateWireGuardRoadWarrior(cfg, { now: FIXED_NOW });
    assert(result.ok && result.stage === 'finalize', result.error || 'finalize expected');
    assert(result.server.indexOf('allowed-address=10.77.0.2/32') !== -1, 'peer must be restricted to its own /32');
    assert(result.server.indexOf('in-interface=wan protocol=udp dst-port=51820') !== -1, 'WAN UDP listener rule missing');
    assert(result.server.indexOf('chain=forward in-interface=wireguard1 src-address=10.77.0.2/32 dst-address=192.168.1.0/24') !== -1, 'client-to-LAN rule missing');
    assert(result.server.indexOf('chain=forward out-interface=wireguard1 src-address=192.168.1.0/24 dst-address=10.77.0.2/32') !== -1, 'LAN-to-client rule missing');
    assert(result.server.indexOf('private-key=') === -1 && result.server.indexOf('preshared-key=') === -1, 'router output must not contain secrets');
    assert(result.server.indexOf('WG-RW-wireguard1-INPUT-DROP') !== -1 && result.server.indexOf('WG-RW-wireguard1-FWD-DROP-IN') !== -1, 'Road Warrior must isolate router input and unapproved forwarding');
    assert(result.server.indexOf('DNS-UDP-laptop-01') !== -1 && result.rollback.indexOf('DNS-TCP-laptop-01') !== -1, 'configured DNS access must be narrow and reversible');
    assert(result.server.indexOf('place-before=0') === -1, 'WireGuard Road Warrior must handle empty firewall chains');
    assert(result.server.indexOf('/interface bridge add') === -1, 'Road Warrior Finalize must not recreate the base bridge');
    assert(result.server.indexOf('/ip dhcp-server add') === -1, 'Road Warrior Finalize must not recreate DHCP services');
    assertEq(result.clients.length, 1, 'one client config expected');
    assert(result.clients[0].config.indexOf('PrivateKey = REPLACE_LOCALLY_WITH_DEVICE_PRIVATE_KEY') !== -1, 'client private key must remain a local placeholder');
    assert(result.clients[0].config.indexOf('AllowedIPs = 192.168.1.0/24') !== -1, 'client must use selected split tunnel networks');
    assert(result.clients[0].config.indexOf('0.0.0.0/0') === -1 && result.clients[0].config.indexOf('::/0') === -1, 'full tunnel must not be generated');
    assert(result.clients[0].revoke.indexOf('public-key=') !== -1, 'peer revocation command missing');
    assert(result.rollback.indexOf('WG-RW-' + cfg.vpn.interfaceName + '-IFACE') !== -1, 'Road Warrior rollback must target the generated interface');
    assert(result.rollback.indexOf('WG-RW-' + cfg.vpn.interfaceName + '-PEER-laptop-01') !== -1, 'Road Warrior rollback must remove the matching peer');
    assert(result.server.indexOf('WG-RW-' + cfg.vpn.interfaceName + '-INPUT') !== -1, 'Road Warrior input rule must have a unique rollback tag');
  });

  test('Phase 5.2.2 WireGuard Road Warrior: ورودی‌های ناامن و Peer تکراری fail-closed هستند', function () {
    var cfg = T.defaultConfig('basic');
    cfg.vpn = VPN.defaultPlan();
    cfg.vpn.enabled = true; cfg.vpn.protocol = 'wireguard'; cfg.vpn.mode = 'road-warrior';
    cfg.vpn.publicEndpointAddress = 'vpn.example.net'; cfg.vpn.listenPort = 51820;
    cfg.vpn.tunnelAddress = '10.77.0.1/24'; cfg.vpn.localPublicKey = 'B'.repeat(43) + '=';
    cfg.vpn.access.allowedNetworks = ['192.168.1.0/24'];
    cfg.vpn.peers = [
      { name: 'laptop-01', tunnelAddress: '10.77.0.2/32', publicKey: 'A'.repeat(43) + '=' },
      { name: 'phone-01', tunnelAddress: '10.77.0.2/32', publicKey: 'C'.repeat(43) + '=' }
    ];
    var result = G.generateWireGuardRoadWarrior(cfg, { now: FIXED_NOW });
    assert(!result.ok, 'duplicate peer address must be rejected');
    cfg.vpn.peers[1].tunnelAddress = '10.77.0.3/32';
    cfg.vpn.peers[1].name = 'bad; /system reset';
    result = G.generateWireGuardRoadWarrior(cfg, { now: FIXED_NOW });
    assert(!result.ok, 'command injection in peer name must be rejected');
    cfg.vpn.peers[1].name = 'phone-01';
    cfg.vpn.peers[1].publicKey = 'not-a-key';
    result = G.generateWireGuardRoadWarrior(cfg, { now: FIXED_NOW });
    assert(!result.ok, 'invalid public key must be rejected');
  });

  test('Phase 5.2.2 WireGuard Road Warrior: Guest VLAN از طریق VPN قابل دور زدن نیست', function () {
    var cfg = vlanCfg();
    cfg.vpn = VPN.defaultPlan();
    cfg.vpn.enabled = true; cfg.vpn.protocol = 'wireguard'; cfg.vpn.mode = 'road-warrior';
    cfg.vpn.publicEndpointAddress = 'vpn.example.net'; cfg.vpn.listenPort = 51820;
    cfg.vpn.tunnelAddress = '10.77.0.1/24'; cfg.vpn.localPublicKey = 'B'.repeat(43) + '=';
    cfg.vpn.access.allowedNetworks = ['192.168.20.0/24'];
    cfg.vpn.peers = [{ name: 'laptop-01', tunnelAddress: '10.77.0.2/32', publicKey: 'A'.repeat(43) + '=' }];
    var result = G.generateWireGuardRoadWarrior(cfg, { now: FIXED_NOW });
    assert(!result.ok, 'guest VLAN must remain blocked from Road Warrior');
  });


  test('Phase 5.2.2 WireGuard Road Warrior: NAT بالادست بدون Port Forward و CGNAT مسدود می‌شوند', function () {
    var cfg = T.defaultConfig('basic');
    cfg.vpn = VPN.defaultPlan();
    cfg.vpn.enabled = true; cfg.vpn.protocol = 'wireguard'; cfg.vpn.mode = 'road-warrior';
    cfg.vpn.publicEndpointAddress = 'vpn.example.net'; cfg.vpn.listenPort = 51820;
    cfg.vpn.tunnelAddress = '10.77.0.1/24'; cfg.vpn.localPublicKey = 'B'.repeat(43) + '=';
    cfg.vpn.access.allowedNetworks = ['192.168.1.0/24'];
    cfg.vpn.peers = [{ name: 'laptop-01', tunnelAddress: '10.77.0.2/32', publicKey: 'A'.repeat(43) + '=' }];
    cfg.vpn.behindNat = true;
    var result = G.generateWireGuardRoadWarrior(cfg, { now: FIXED_NOW });
    assert(!result.ok && result.error.indexOf('هدایت') !== -1, 'upstream NAT without forwarding must fail: ' + (result.error || 'no error'));
    cfg.vpn.portForwardConfirmed = true;
    result = G.generateWireGuardRoadWarrior(cfg, { now: FIXED_NOW });
    assert(result.ok && result.bootstrap.indexOf('NAT بالادست') !== -1, 'bootstrap should include upstream NAT instructions');
    cfg.vpn.cgnat = true;
    result = G.generateWireGuardRoadWarrior(cfg, { now: FIXED_NOW });
    assert(!result.ok && result.error.indexOf('CGNAT') !== -1, 'CGNAT must fail closed');
  });

  test('Phase 5.2.2 VPN model: طرح معتبر Road Warrior خطای مسدودکننده ندارد', function () {
    var p = VPN.defaultPlan();
    p.enabled = true; p.protocol = 'wireguard'; p.mode = 'road-warrior';
    p.publicEndpointAddress = 'vpn.example.net'; p.listenPort = 51820;
    p.tunnelAddress = '10.77.0.1/24';
    p.access.allowedNetworks = ['192.168.1.0/24'];
    p.peers = [{ name: 'laptop-01', tunnelAddress: '10.77.0.2/32', publicKey: 'A'.repeat(43) + '=' }];
    noErrors(VPN.validate(p, '7', ['192.168.1.0/24']), 'Road Warrior plan');
  });

  test('Phase 5.2.2 VPN model: آدرس عمومی IPv4 نامعتبر پذیرفته نمی‌شود', function () {
    var p = VPN.defaultPlan();
    p.enabled = true; p.protocol = 'wireguard'; p.mode = 'road-warrior';
    p.publicEndpointAddress = '999.999.999.999'; p.listenPort = 51820;
    p.tunnelAddress = '10.77.0.1/24'; p.access.allowedNetworks = ['192.168.1.0/24'];
    p.peers = [{ name: 'laptop-01', tunnelAddress: '10.77.0.2/32', publicKey: 'A'.repeat(43) + '=' }];
    assert(hasIssue(VPN.validate(p, '7', ['192.168.1.0/24']), 'error', 'vpn.publicEndpointAddress', null), 'invalid numeric IPv4 endpoint must be rejected');
  });


  function roadPairForNetworkTests() {
    var a = T.defaultConfig('basic'), b = T.defaultConfig('basic');
    a.lan.ip = '192.168.10.1/24'; b.lan.ip = '192.168.20.1/24';
    a.vpn = VPN.defaultPlan(); b.vpn = VPN.defaultPlan();
    [a.vpn, b.vpn].forEach(function (p) {
      p.enabled = true; p.protocol = 'wireguard'; p.mode = 'site-to-site';
      p.publicEndpointAddress = 'vpn.example.net';
      p.localPublicKey = 'A'.repeat(43) + '=';
    });
    a.vpn.localPublicKey = 'A'.repeat(43) + '=';
    b.vpn.localPublicKey = 'B'.repeat(43) + '=';
    a.vpn.tunnelAddress = '10.255.0.1/30'; b.vpn.tunnelAddress = '10.255.0.2/30';
    a.vpn.localNetworks = ['192.168.11.0/24']; b.vpn.localNetworks = ['192.168.21.0/24'];
    a.vpn.access.allowedNetworks = ['192.168.10.0/24', '192.168.11.0/24'];
    b.vpn.access.allowedNetworks = ['192.168.20.0/24', '192.168.21.0/24'];
    return { a: a, b: b };
  }

  test('Phase 5.2 WireGuard Site-to-Site: چند LAN موجود Route و Firewall متقابل می‌گیرند', function () {
    var pairCfg = roadPairForNetworkTests();
    var result = G.generateWireGuardSiteToSitePair(pairCfg.a, pairCfg.b, { now: FIXED_NOW });
    assert(result.ok && result.complete, result.error || 'paired multi-network configuration expected');
    assert(result.finalize.routerA.indexOf('dst-address=192.168.21.0/24') !== -1, 'Router A must route the additional remote LAN');
    assert(result.finalize.routerA.indexOf('/interface wireguard add name=wireguard1') === -1, 'Finalize must not recreate the interface created by Bootstrap');
    assert(result.finalize.routerA.indexOf('/ip address add address=10.255.0.1/30 interface=wireguard1') === -1, 'Finalize must not duplicate the tunnel address');
    assert(result.finalize.routerA.indexOf('/interface bridge add') === -1, 'Finalize must not recreate the base bridge');
    assert(result.finalize.routerA.indexOf('/ip dhcp-server add') === -1, 'Finalize must not recreate DHCP services');
    assert(result.finalize.routerA.indexOf('WG-S2S-wireguard1-NAT-LOCAL-REMOTE') !== -1, 'Finalize must include VPN NAT bypass rules');
    assert(result.finalize.routerB.indexOf('dst-address=192.168.11.0/24') !== -1, 'Router B must route the additional remote LAN');
    assert(result.finalize.routerA.indexOf('src-address=192.168.11.0/24 dst-address=192.168.21.0/24') !== -1, 'additional LAN-to-LAN traffic must be permitted');
    var natLines = result.finalize.routerA.split('\n').filter(function (line) { return line.indexOf('NAT') !== -1; }).join(' | ');
    assert(result.finalize.routerA.indexOf('WG-S2S-wireguard1-NAT-LOCAL-REMOTE') !== -1, 'NAT bypass section must be present: ' + natLines);
    assert(result.rollback.routerA.indexOf('WG-S2S-wireguard1-IFACE') !== -1, 'Router A rollback must target its unique interface tag');
    assert(result.rollback.routerA.indexOf('WG-S2S-wireguard1-ROUTE') !== -1, 'Router A rollback must remove tagged routes');
    assert(result.rollback.routerB.indexOf('WG-S2S-wireguard1-IFACE') !== -1, 'Router B rollback must be generated independently');
    assert(result.finalize.routerA.indexOf('WG-S2S-wireguard1-INPUT-DROP') !== -1, 'Site-to-Site must block router management through the tunnel');
    assert(result.finalize.routerA.indexOf('WG-S2S-wireguard1-NAT-ANCHOR') !== -1, 'NAT chain must support an initially empty table');
    assert(result.finalize.routerA.indexOf('place-before=0') === -1, 'WireGuard Site-to-Site must not assume existing firewall rules');
    assert(result.finalize.routerA.indexOf('-FWD-IN') < result.finalize.routerA.indexOf('-FWD-DROP-IN'), 'allowed forward traffic must precede tunnel isolation drop');
    assert(result.rollback.routerA.indexOf('WG-S2S-wireguard1-FORWARD-ANCHOR') !== -1, 'rollback must remove any stale firewall anchor');
  });

  test('Phase 5.2 WireGuard Site-to-Site: NAT بالادست بدون Port Forward و CGNAT مسدود می‌شوند', function () {
    var pairCfg = roadPairForNetworkTests();
    pairCfg.a.vpn.behindNat = true;
    pairCfg.a.vpn.portForwardConfirmed = false;
    var result = G.generateWireGuardSiteToSitePair(pairCfg.a, pairCfg.b, { now: FIXED_NOW });
    assert(!result.ok && result.error.indexOf('هدایت') !== -1, 'upstream NAT without port forward must fail closed');
    pairCfg.a.vpn.portForwardConfirmed = true;
    result = G.generateWireGuardSiteToSitePair(pairCfg.a, pairCfg.b, { now: FIXED_NOW });
    assert(result.ok && result.bootstrap.routerA.indexOf('NAT بالادست') !== -1, 'NAT forward instructions should be included');
    pairCfg.b.vpn.cgnat = true;
    result = G.generateWireGuardSiteToSitePair(pairCfg.a, pairCfg.b, { now: FIXED_NOW });
    assert(!result.ok && result.error.indexOf('CGNAT') !== -1, 'CGNAT must fail closed');
  });

  test('Phase 5.2 WireGuard Site-to-Site: نام Interface با WAN یا LAN تداخل ندارد', function () {
    var pairCfg = roadPairForNetworkTests();
    pairCfg.a.vpn.interfaceName = 'ether1';
    var result = G.generateWireGuardSiteToSitePair(pairCfg.a, pairCfg.b, { now: FIXED_NOW });
    assert(!result.ok && result.error.indexOf('نام Interface') !== -1, 'WAN interface collision must be rejected');
  });

  test('Phase 5.2 WireGuard Site-to-Site: IP خصوصی به‌عنوان Public Endpoint پذیرفته نمی‌شود', function () {
    var pairCfg = roadPairForNetworkTests();
    pairCfg.a.vpn.publicEndpointAddress = '192.168.1.20';
    var result = G.generateWireGuardSiteToSitePair(pairCfg.a, pairCfg.b, { now: FIXED_NOW });
    assert(!result.ok && result.error.indexOf('IP عمومی') !== -1, 'private endpoint must be rejected');
  });


  function ipsecPairForTests() {
    var a = {
      routerosVersion: '6', multiWan: { enabled: false },
      vpn: { protocol: 'ipsec-ikev2', mode: 'site-to-site', ipsecName: 'branch-tunnel',
        publicEndpointAddress: '8.8.8.8', wanInterface: 'ether1',
        localNetworks: ['192.168.10.0/24'], remoteNetworks: ['192.168.20.0/24'],
        behindNat: false, portForwardConfirmed: false, cgnat: false, listenPort: 500 }
    };
    var b = {
      routerosVersion: '7', multiWan: { enabled: false },
      vpn: { protocol: 'ipsec-ikev2', mode: 'site-to-site', ipsecName: 'branch-tunnel',
        publicEndpointAddress: '9.9.9.9', wanInterface: 'pppoe-out1',
        localNetworks: ['192.168.20.0/24'], remoteNetworks: ['192.168.10.0/24'],
        behindNat: false, portForwardConfirmed: false, cgnat: false, listenPort: 500 }
    };
    return { a: a, b: b };
  }

  test('Phase 5.3 IPsec/IKEv2: RouterOS v6 و v7 خروجی هماهنگ دوطرفه می‌گیرند', function () {
    var pair = ipsecPairForTests();
    var result = LegacyVPN.generateIpsecSiteToSitePair(pair.a, pair.b);
    assert(result.ok, result.error || 'IKEv2 pair expected');
    assert(result.routerA.indexOf('exchange-mode=ike2') !== -1, 'Router A must use IKEv2');
    assert(result.routerB.indexOf('exchange-mode=ike2') !== -1, 'Router B must use IKEv2');
    assert(result.routerA.indexOf('192.168.10.0/24 dst-address=192.168.20.0/24') !== -1, 'Router A policy must encrypt LAN-to-LAN traffic');
    assert(result.routerB.indexOf('192.168.20.0/24 dst-address=192.168.10.0/24') !== -1, 'Router B policy must mirror Router A');
    assert(result.routerA.indexOf('dst-port=500,4500 src-address=9.9.9.9') !== -1 && result.routerA.indexOf('protocol=ipsec-esp src-address=9.9.9.9') !== -1, 'IKE/NAT-T and ESP input rules must be scoped to the peer');
    assert(result.routerA.indexOf('chain=input src-address=192.168.20.0/24 action=drop') !== -1, 'remote LAN must not access router management by default');
    assert(result.routerA.indexOf('IPSEC-branch-tunnel-A-INPUT-ANCHOR') !== -1 && result.routerA.indexOf('IPSEC-branch-tunnel-A-NAT-ANCHOR') !== -1, 'IPsec must support initially empty chains');
    assert(result.routerA.indexOf('place-before=0') === -1, 'IPsec Site-to-Site must not assume existing firewall rules');
    assert(result.routerA.indexOf('ipsec-policy=in,ipsec') !== -1 && result.routerA.indexOf('ipsec-policy=out,ipsec') !== -1, 'IPsec traffic must bypass FastTrack');
    assert(result.routerA.indexOf('REPLACE_LOCALLY_WITH_A_LONG_RANDOM_PSK') !== -1, 'PSK placeholder must be explicit');
    assert(!/secret="(?!REPLACE_LOCALLY)[^"]+"/.test(result.routerA), 'no actual PSK may be embedded');
    assert(result.rollbackA.indexOf('IPSEC-branch-tunnel-A-POLICY-') !== -1, 'rollback must target only tagged policies');
  });

  test('Phase 5.3 IPsec: CGNAT، NAT بدون Port Forward و شبکه‌های نامتقارن مسدود می‌شوند', function () {
    var pair = ipsecPairForTests();
    pair.a.vpn.cgnat = true;
    assert(!LegacyVPN.generateIpsecSiteToSitePair(pair.a, pair.b).ok, 'CGNAT must fail closed');
    pair.a.vpn.cgnat = false; pair.a.vpn.behindNat = true;
    assert(!LegacyVPN.generateIpsecSiteToSitePair(pair.a, pair.b).ok, 'unconfirmed NAT forwarding must fail closed');
    pair.a.vpn.behindNat = false; pair.b.vpn.remoteNetworks = ['192.168.30.0/24'];
    assert(!LegacyVPN.generateIpsecSiteToSitePair(pair.a, pair.b).ok, 'network mismatch must fail closed');
  });


  test('Phase 5.3 IPsec Road Warrior: گواهی مستقل، Pool و Split Tunnel ساخته می‌شوند', function () {
    var p = { routerosVersion: '6', name: 'ike2-rw', publicEndpointAddress: 'vpn.example.com',
      wanInterface: 'ether1', poolCidr: '10.77.0.0/24', poolStart: '10.77.0.10', poolEnd: '10.77.0.50',
      allowedNetworks: ['192.168.10.0/24', '192.168.20.0/24'], clients: ['laptop-01', 'phone-01'],
      dns: '192.168.10.1', behindNat: false, portForwardConfirmed: false, cgnat: false };
    var result = LegacyVPN.generateIpsecRoadWarriorServer(p);
    assert(result.ok, result.error || 'IKEv2 Road Warrior expected');
    assert(result.server.indexOf('auth-method=digital-signature') !== -1, 'certificate authentication must be used');
    assert(result.server.indexOf('split-include=192.168.10.0/24,192.168.20.0/24') !== -1, 'only explicit networks should be split-included');
    assert(result.server.indexOf('src-address=10.77.0.0/24 action=drop') !== -1, 'firewall must isolate clients from unapproved destinations');
    assert(result.server.indexOf('IKE2-RW-ike2-rw-INPUT-ANCHOR') !== -1 && result.server.indexOf('IKE2-RW-ike2-rw-FORWARD-ANCHOR') !== -1, 'IKEv2 Road Warrior must anchor empty chains');
    assert(result.server.indexOf('place-before=0') === -1, 'IKEv2 Road Warrior must not assume existing firewall rules');
    assert(result.server.indexOf('key-usage=tls-client') !== -1, 'each client must receive a client certificate');
    assert(result.clientExports.indexOf('REPLACE_LOCALLY_WITH_UNIQUE_P12_PASSPHRASE') !== -1, 'PKCS12 passphrase must remain a local placeholder');
    assert(result.rollback.indexOf('/certificate revoke') !== -1, 'rollback must revoke individual client certificates');
    assert(result.server.indexOf('-ALLOW-1') < result.server.indexOf('-RETURN') && result.server.indexOf('-RETURN') < result.server.indexOf('-ISOLATE'), 'anchored forward rules must be ALLOW -> RETURN -> ISOLATE');
  });

  test('Phase 5.3 IPsec Road Warrior: Pool هم‌پوشان یا NAT/CGNAT ناامن مسدود می‌شوند', function () {
    var p = { routerosVersion: '7', name: 'ike2-rw', publicEndpointAddress: '8.8.4.4',
      wanInterface: 'ether1', poolCidr: '192.168.10.0/24', poolStart: '192.168.10.10', poolEnd: '192.168.10.30',
      allowedNetworks: ['192.168.10.0/24'], clients: ['laptop-01'] };
    assert(!LegacyVPN.generateIpsecRoadWarriorServer(p).ok, 'overlapping client pool must fail closed');
    p.poolCidr = '10.77.0.0/24'; p.poolStart = '10.77.0.10'; p.poolEnd = '10.77.0.30';
    p.dns = '8.8.8.8';
    assert(!LegacyVPN.generateIpsecRoadWarriorServer(p).ok, 'DNS outside Split Tunnel must be rejected');
    p.dns = '192.168.10.1';
    p.allowedNetworks = ['192.168.10.0/24', '192.168.10.128/25'];
    assert(!LegacyVPN.generateIpsecRoadWarriorServer(p).ok, 'overlapping Split Tunnel networks must be rejected');
    p.allowedNetworks = ['192.168.10.0/24'];
    p.behindNat = true; p.portForwardConfirmed = false;
    assert(!LegacyVPN.generateIpsecRoadWarriorServer(p).ok, 'unconfirmed NAT must fail closed');
    p.behindNat = false; p.cgnat = true;
    assert(!LegacyVPN.generateIpsecRoadWarriorServer(p).ok, 'CGNAT must fail closed');
  });

  test('Phase 5.3 PPTP: بدون تأیید هشدار امنیتی هیچ خروجی تولید نمی‌شود', function () {
    var p = { enabled: true, acknowledgeInsecure: false, routerosVersion: '7', wanInterface: 'ether1',
      username: 'legacy-user', localAddress: '10.99.0.1', remoteAddress: '10.99.0.2',
      allowedNetworks: ['192.168.10.0/24'] };
    assert(!LegacyVPN.generatePptpLegacyServer(p).ok, 'PPTP must require explicit insecure acknowledgement');
  });

  test('Phase 5.3 PPTP: خروجی Legacy محدود، رمز placeholder و Rollback دارد', function () {
    var p = { enabled: true, acknowledgeInsecure: true, routerosVersion: '6', wanInterface: 'ether1',
      username: 'legacy-user', localAddress: '10.99.0.1', remoteAddress: '10.99.0.2',
      allowedNetworks: ['192.168.10.0/24'] };
    var result = LegacyVPN.generatePptpLegacyServer(p);
    assert(result.ok, result.error || 'PPTP legacy output expected');
    assert(result.server.indexOf('authentication=mschap2') !== -1, 'PPTP must restrict authentication to MSCHAPv2');
    assert(result.server.indexOf('use-encryption=yes') !== -1 && result.server.indexOf('address-list="PPTP-LEGACY-legacy-user"') !== -1, 'PPP profile must require MPPE and tag client addresses');
    assert(result.server.indexOf('/ppp secret add') !== -1 && result.server.slice(result.server.indexOf('/ppp secret add'), result.server.indexOf('/ppp secret add') + 240).indexOf('address-list=') === -1, 'address-list belongs on PPP profile, not secret');
    assert(result.server.indexOf('protocol=gre') !== -1 && result.server.indexOf('dst-port=1723') !== -1, 'PPTP TCP/GRE firewall rules must exist');
    assert(result.server.indexOf('REPLACE_LOCALLY_WITH_A_UNIQUE_PASSWORD') !== -1, 'password placeholder must be explicit');
    assert(result.server.indexOf('192.168.10.0/24') !== -1, 'forwarding must be limited to selected LAN');
    assert(result.server.indexOf('chain=input src-address-list=') !== -1, 'PPTP clients must not access router management');
    assert(result.server.indexOf('PPTP-LEGACY-legacy-user-INPUT-ANCHOR') !== -1 && result.server.indexOf('PPTP-LEGACY-legacy-user-FORWARD-ANCHOR') !== -1, 'PPTP must support initially empty firewall chains');
    assert(result.server.indexOf('place-before=0') === -1, 'PPTP must not assume existing firewall rules');
    assert(result.server.indexOf('-FWD-1') < result.server.indexOf('-RETURN') && result.server.indexOf('-RETURN') < result.server.indexOf('-ISOLATE'), 'PPTP forward rules must be ALLOW -> RETURN -> ISOLATE');
    assert(result.rollback.indexOf('PPTP-LEGACY-legacy-user-USER') !== -1, 'rollback must remove only generated user');
  });


  test('VPN Wizard: میزبان فرم‌ها در صورت نبودن به‌صورت امن ساخته می‌شود', function () {
    var appended = [];
    var shell = {
      querySelector: function (selector) {
        return selector === '#vpn-wizard-panel-host' ? appended.filter(function (el) { return el.id === 'vpn-wizard-panel-host'; })[0] || null : null;
      },
      appendChild: function (element) { appended.push(element); return element; }
    };
    var host = VPNWizard.ensurePanelHost(shell, {
      createElement: function (tag) { return { tagName: tag.toUpperCase(), className: '', id: '' }; }
    });
    assert(!!host, 'panel host should be created');
    assertEq(host.id, 'vpn-wizard-panel-host');
    assertEq(host.className, 'vpn-wizard-panel-host');
    assertEq(appended.length, 1, 'host should be appended exactly once');
    assertEq(VPNWizard.ensurePanelHost(shell, { createElement: function () { throw new Error('must reuse existing host'); } }), host,
      'existing host should be reused');
  });

  test('VPN Wizard: نسخه انتخاب‌شده IPsec و PPTP در مسیر حفظ می‌شود', function () {
    assertEq(VPNWizard.resolve('branch', 'ipsec', '6').version, '6');
    assertEq(VPNWizard.resolve('remote', 'ipsec', '7').version, '7');
    assertEq(VPNWizard.resolve('legacy', 'pptp', '6').version, '6');
  });

  test('VPN Wizard: مسیرهای اصلی هر پروتکل به فرم درست هدایت می‌شوند', function () {
    assertEq(VPNWizard.resolve('branch', 'wireguard', '7').panel, 'wireguard-pair-tool');
    assertEq(VPNWizard.resolve('remote', 'wireguard', '7').panel, 'wireguard-roadwarrior-tool');
    assertEq(VPNWizard.resolve('branch', 'ipsec', '6').panel, 'ipsec-ikev2-tool');
    assertEq(VPNWizard.resolve('remote', 'ipsec', '7').panel, 'ipsec-roadwarrior-tool');
    assertEq(VPNWizard.resolve('legacy', 'pptp', '6').panel, 'pptp-legacy-tool');
  });

  test('VPN Wizard: WireGuard روی RouterOS v6 و ترکیب‌های نامعتبر مسدود می‌شوند', function () {
    assertEq(VPNWizard.resolve('branch', 'wireguard', '6').ok, false);
    assertEq(VPNWizard.resolve('remote', 'wireguard', '6').ok, false);
    assertEq(VPNWizard.resolve('branch', 'pptp', '7').ok, false);
    assertEq(VPNWizard.resolve('legacy', 'ipsec', '7').ok, false);
  });


  test('مرکز عملیات: هر کارت به مرحله واقعی موجود نگاشت می‌شود', function () {
    assertEq(OperationCenter.resolve('setup').step, 'start');
    assertEq(OperationCenter.resolve('internet').step, 'wan');
    assertEq(OperationCenter.resolve('network').step, 'lan');
    assertEq(OperationCenter.resolve('dhcp').step, 'lan');
    assertEq(OperationCenter.resolve('vlan').profile, 'enterprise');
    assertEq(OperationCenter.resolve('hotspot').step, 'hotspot');
    assertEq(OperationCenter.resolve('hotspot').features.join(','), 'hotspot');
    assertEq(OperationCenter.resolve('vpn').kind, 'vpn');
    assertEq(OperationCenter.resolve('security').features.join(','), 'security');
    assertEq(OperationCenter.resolve('portforward').features.join(','), 'portforward');
    assertEq(OperationCenter.resolve('traffic').features.join(','), 'bandwidth');
    assertEq(OperationCenter.resolve('tools').kind, 'tools');
    assertEq(OperationCenter.resolve('wifi'), null, 'unsupported Wi-Fi radio setup must not be presented as an available wizard');
  });

  test('مرکز عملیات: کلیک کارت و بازگشت به‌صورت تعاملی bind می‌شوند', function () {
    function control(attribute, value) {
      return {
        handlers: {},
        getAttribute: function (name) { return name === attribute ? value : null; },
        addEventListener: function (name, handler) { this.handlers[name] = handler; }
      };
    }
    var setup = control('data-operation', 'internet');
    var unknown = control('data-operation', 'not-a-route');
    var back = control('data-operation-back', '');
    var root = {
      querySelectorAll: function (selector) {
        if (selector === '[data-operation]') return [setup, unknown];
        if (selector === '[data-operation-back]') return [back];
        return [];
      }
    };
    var selected = [];
    var backCount = 0;
    var bound = OperationCenter.bind(root, {
      onSelect: function (id, route) { selected.push(id + ':' + route.step); },
      onBack: function () { backCount++; }
    });
    assertEq(bound, 3, 'two operation buttons and one back button should be bound');
    setup.handlers.click();
    unknown.handlers.click();
    back.handlers.click();
    assertEq(selected.join(','), 'internet:wan', 'only a supported operation should dispatch');
    assertEq(backCount, 1, 'back interaction should dispatch exactly once');
  });


  test('Hardware profile: مدل‌های آماده تعداد و نوع اینترفیس واقعی متفاوت دارند', function () {
    var hex = HardwareProfile.getModel('hex-rb750gr3');
    var hexS = HardwareProfile.getModel('hex-s-rb760igs');
    var hap = HardwareProfile.getModel('hap-ac2');
    var rb4011 = HardwareProfile.getModel('rb4011');
    var ccr = HardwareProfile.getModel('ccr2004-16g-2splus');
    assertEq(hex.interfaces.length, 5, 'hEX must expose five Ethernet ports');
    assertEq(hexS.interfaces.filter(function (p) { return p.type === 'sfp'; }).length, 1, 'hEX S must expose one SFP port');
    assertEq(hap.interfaces.filter(function (p) { return p.type === 'wireless'; }).length, 2, 'hAP ac2 must expose two editable wireless interfaces');
    assertEq(rb4011.interfaces.filter(function (p) { return p.type === 'ethernet'; }).length, 10, 'RB4011 must expose ten Ethernet ports');
    assertEq(ccr.interfaces.length, 18, 'CCR2004-16G-2S+ must expose 16 Ethernet and two SFP+ ports');
  });

  test('Hardware profile: نام‌های SFP متفاوت و نوع LTE در پروفایل دستی حفظ می‌شوند', function () {
    var profile = HardwareProfile.createProfile('custom');
    profile.interfaces = [
      { name: 'sfp1', type: 'sfp', enabled: true },
      { name: 'sfp-sfpplus1', type: 'sfp', enabled: true },
      { name: 'lte1', type: 'lte', enabled: true }
    ];
    profile.confirmed = true;
    assertEq(HardwareProfile.available(profile).join(','), 'sfp1,sfp-sfpplus1,lte1');
    assertEq(HardwareProfile.inferType('sfp1'), 'sfp');
    assertEq(HardwareProfile.inferType('sfp-sfpplus1'), 'sfp');
    assertEq(HardwareProfile.inferType('lte1'), 'lte');
    assertEq(HardwareProfile.validateProfile(profile).length, 0, 'custom inventory should validate');
  });

  test('Hardware profile: duplicate and invalid interface names are rejected', function () {
    var profile = HardwareProfile.createProfile('custom');
    profile.confirmed = true;
    profile.interfaces = [
      { name: 'ether1', type: 'ethernet', enabled: true },
      { name: 'ETHER1', type: 'ethernet', enabled: true },
      { name: 'bad/name', type: 'ethernet', enabled: true }
    ];
    var issues = HardwareProfile.validateProfile(profile);
    assert(issues.some(function (item) { return item.field.indexOf('hardware.interfaces') === 0 && item.message.indexOf('تکراری') !== -1; }),
      'case-insensitive duplicate names should be rejected');
    assert(issues.some(function (item) { return item.message.indexOf('نام اینترفیس نامعتبر') !== -1; }),
      'invalid RouterOS interface names should be rejected');
  });

  test('Hardware profile: generation inventory requires explicit confirmation', function () {
    var profile = HardwareProfile.createProfile('hex-rb750gr3');
    assert(HardwareProfile.validateProfile(profile).some(function (item) { return item.field === 'hardware.confirmed'; }),
      'unconfirmed model list must not pass');
    profile.confirmed = true;
    assert(!HardwareProfile.validateProfile(profile).some(function (item) { return item.field === 'hardware.confirmed'; }),
      'confirmed model list must pass confirmation gate');
  });

  test('Hardware profile: dormant default Hotspot interface is not imported as a real physical port', function () {
    var cfg = {
      scenario: 'basic',
      features: { hotspot: false },
      wan: { interface: 'ether1' },
      lan: { ports: ['ether2'] },
      hotspot: { interface: 'ether5' }
    };
    var profile = HardwareProfile.inferFromConfig(cfg);
    assertEq(HardwareProfile.available(profile).join(','), 'ether1,ether2');
    assertEq(profile.confirmed, false);
  });

  test('Hardware profile: manual profile starts without assumed physical interfaces', function () {
    var profile = HardwareProfile.createProfile('custom');
    assertEq(profile.interfaces.length, 0, 'custom inventory must start empty');
    assertEq(profile.confirmed, false, 'custom inventory requires verification');
  });

  test('Hardware profile: LTE is valid for WAN but invalid for LAN, VLAN and physical Hotspot roles', function () {
    var profile = HardwareProfile.createProfile('custom');
    profile.interfaces = [
      { name: 'lte1', type: 'lte', enabled: true },
      { name: 'ether1', type: 'ethernet', enabled: true }
    ];
    profile.confirmed = true;
    var cfg = {
      scenario: 'basic',
      hardware: profile,
      wan: { interface: 'lte1', name: 'wan' },
      lan: { ports: ['lte1'] },
      ports: [],
      hotspot: { interface: 'lte1' },
      features: { hotspot: true }
    };
    var issues = HardwareProfile.validateConfig(cfg);
    assert(!hasIssue(issues, 'error', 'wan.interface', 'پروفایل سخت‌افزار'), 'LTE should remain a valid WAN interface');
    assert(hasIssue(issues, 'error', 'lan.ports.0', 'پروفایل سخت‌افزار'), 'LTE must not be assigned to LAN bridge ports');
    assert(hasIssue(issues, 'error', 'hotspot.interface', 'پروفایل سخت‌افزار'), 'LTE must not be used as a physical Hotspot port');
    assertEq(HardwareProfile.available(profile, { types: ['ethernet', 'sfp', 'wireless'] }).join(','), 'ether1');
  });

  test('Hardware profile: WAN, LAN, VLAN and Multi-WAN cannot reference absent or disabled ports', function () {
    var profile = HardwareProfile.createProfile('custom');
    profile.interfaces = [
      { name: 'ether1', type: 'ethernet', enabled: true },
      { name: 'sfp1', type: 'sfp', enabled: false }
    ];
    profile.confirmed = true;
    var cfg = {
      hardware: profile,
      wan: { interface: 'ether1', name: 'wan' },
      lan: { ports: ['sfp1'] },
      ports: [{ interface: 'missing-port' }],
      multiWan: { enabled: true, connections: [{ interface: 'sfp1' }] },
      hotspot: { interface: 'bridge1' }
    };
    var issues = HardwareProfile.validateConfig(cfg);
    assert(hasIssue(issues, 'error', 'lan.ports.0', 'پروفایل سخت‌افزار'), 'disabled LAN port must be rejected');
    assert(hasIssue(issues, 'error', 'ports.0.interface', 'پروفایل سخت‌افزار'), 'missing VLAN port must be rejected');
    assert(hasIssue(issues, 'error', 'multiWan.connections.0.interface', 'پروفایل سخت‌افزار'), 'disabled Multi-WAN port must be rejected');
    assert(!hasIssue(issues, 'error', 'hotspot.interface', 'پروفایل سخت‌افزار'), 'logical bridge interface must not be treated as a physical port');
  });

  test('Hardware profile: secondary Multi-WAN interfaces cannot also be assigned to LAN or VLAN', function () {
    var profile = HardwareProfile.createProfile('custom');
    profile.interfaces = [
      { name: 'ether1', type: 'ethernet', enabled: true },
      { name: 'sfp1', type: 'sfp', enabled: true },
      { name: 'ether8', type: 'ethernet', enabled: true }
    ];
    profile.confirmed = true;
    var cfg = {
      scenario: 'basic',
      hardware: profile,
      wan: { interface: 'ether1', name: 'wan1' },
      lan: { ports: ['ether8'] },
      multiWan: { enabled: true, connections: [
        { interface: 'ether1' },
        { interface: 'ether8' }
      ] }
    };
    var issues = HardwareProfile.validateConfig(cfg);
    assert(hasIssue(issues, 'error', 'lan.ports.0', 'هم‌زمان'), 'secondary WAN must be reserved against LAN role');
  });

  test('Hardware profile: imported configurations are inferred but remain unconfirmed until checked', function () {
    var cfg = {
      wan: { interface: 'sfp1' },
      lan: { ports: ['ether2'] },
      ports: [{ interface: 'sfp-sfpplus1' }],
      hotspot: { interface: 'bridge1' }
    };
    var profile = HardwareProfile.inferFromConfig(cfg);
    assertEq(profile.confirmed, false, 'inferred hardware must require user verification');
    assertEq(HardwareProfile.available(profile).join(','), 'sfp1,ether2,sfp-sfpplus1');
  });

  test('Hardware-aware assistant: LAN normalization never invents WAN or LAN roles', function () {
    var cfg = T.defaultConfig('basic');
    cfg.hardware = HardwareProfile.createProfile('custom');
    cfg.hardware.interfaces = [
      { name: 'sfp1', type: 'sfp', enabled: true },
      { name: 'ether9', type: 'ethernet', enabled: true }
    ];
    cfg.hardware.confirmed = true;
    cfg.wan.interface = 'sfp1';
    cfg.lan.ports = [];
    A.normalizeLanPorts(cfg);
    assertEq(cfg.lan.ports.length, 0, 'no LAN port should be selected automatically');
    assertEq(A.availableHardwarePorts(cfg).join(','), 'sfp1,ether9', 'assistant must read the shared hardware inventory');
  });

  test('Hardware-aware assistant: segmented network requires explicitly selected physical ports', function () {
    var cfg = T.defaultConfig('basic');
    cfg.hardware = HardwareProfile.createProfile('custom');
    cfg.hardware.interfaces = [
      { name: 'ether1', type: 'ethernet', enabled: true },
      { name: 'sfp1', type: 'sfp', enabled: true }
    ];
    cfg.hardware.confirmed = true;
    cfg.wan.interface = 'ether1';
    var missing = A.configureLanPlan(cfg, { layout: 'segmented', guest: true, cameras: false, managedSwitch: true });
    assertEq(missing.ok, false, 'profile inventory alone must not silently assign a trunk port');
    var explicit = A.configureLanPlan(cfg, { layout: 'segmented', guest: true, cameras: false, managedSwitch: true, availablePorts: ['sfp1'] });
    assertEq(explicit.ok, true, 'explicitly selected SFP port should be accepted');
    assertEq(cfg.ports[0].interface, 'sfp1', 'user-selected SFP port must be used');
  });


  test('Hardware profile validation is integrated into project generation checks', function () {
    var cfg = T.defaultConfig('basic');
    cfg.hardware = HardwareProfile.createProfile('hex-rb750gr3');
    var issues = V.validateProject(cfg);
    assert(issues.some(function (item) { return item.field === 'hardware.confirmed' && item.level === 'error'; }),
      'unconfirmed hardware profile must block project generation');
    cfg.hardware.confirmed = true;
    var activeIssues = HardwareProfile.validateConfig(cfg);
    assert(!activeIssues.some(function (item) { return item.field === 'hotspot.interface'; }),
      'disabled Hotspot must not require its dormant interface field');
  });

  test('Hardware-aware assistant: Guest VLAN does not auto-assign a physical access port', function () {
    var cfg = T.defaultConfig('vlan');
    cfg.hardware = HardwareProfile.createProfile('hex-rb750gr3');
    cfg.hardware.confirmed = true;
    cfg.wan.interface = 'ether1';
    cfg.ports = [];
    A.ensureGuestNetwork(cfg, T.defaultConfig);
    assertEq(cfg.ports.length, 0, 'hardware-aware flow must leave VLAN physical roles unassigned until user selection');
  });

  test('Multi-WAN defaults do not assume ether1 or ether6', function () {
    var plan = MultiWan.defaultPlan();
    assertEq(plan.connections[0].interface, '');
    assertEq(plan.connections[1].interface, '');
  });

  /* ========================= Phase 6 — WAN Wizard ========================= */

  test('WAN topology switch preserves PPPoE data when moving Router and Bridge', function () {
    var cfg = T.defaultConfig('basic');
    cfg.wan.connectionMode = 'bridge';
    cfg.wan.type = 'pppoe';
    cfg.wan.pppoeUser = 'isp-user';
    cfg.wan.pppoeService = 'internet';
    A.applyWanTopology(cfg, 'router', '192.168.1.1', 24);
    assertEq(cfg.wan.type, 'dhcp');
    assertEq(cfg.wan.lastBridgeType, 'pppoe');
    assertEq(cfg.wan.pppoeUser, 'isp-user');
    A.applyWanTopology(cfg, 'bridge', '192.168.1.1', 24);
    assertEq(cfg.wan.type, 'pppoe');
    assertEq(cfg.wan.pppoeService, 'internet');
  });

  test('WAN Wizard blocks unknown modem topology and unknown service type', function () {
    var cfg = T.defaultConfig('basic');
    cfg.wan.connectionMode = 'unknown';
    assert(hasIssue(V.validateProject(cfg), 'error', 'wan.connectionMode', 'مشخص'), 'unknown topology must block generation');
    cfg.wan.connectionMode = 'bridge';
    cfg.wan.type = 'unknown';
    assert(hasIssue(V.validateProject(cfg), 'error', 'wan.type', 'مشخص'), 'unknown service type must block generation');
  });

  test('WAN media is inferred from the selected hardware profile', function () {
    var cfg = T.defaultConfig('basic');
    cfg.wan.connectionMode = 'bridge';
    cfg.wan.interface = 'lte1';
    cfg.wan.name = 'lte1';
    cfg.wan.type = 'dhcp';
    cfg.wan.medium = 'lte';
    cfg.wan.lte = { apn: 'internet', allowRoaming: false, useNetworkApn: false };
    cfg.lan.ports = ['ether1'];
    cfg.hardware = HardwareProfile.createProfile('custom');
    cfg.hardware.interfaces = [
      { name: 'lte1', type: 'lte', enabled: true },
      { name: 'ether1', type: 'ethernet', enabled: true }
    ];
    cfg.hardware.confirmed = true;
    assertEq(Wan.inferMedium(cfg.wan, cfg.hardware), 'lte');
    noErrors(V.validateProject(cfg), 'LTE medium inferred from hardware');
    cfg.wan.medium = 'wireless';
    assert(hasIssue(V.validateProject(cfg), 'error', 'wan.medium', 'پروفایل'), 'medium mismatch must be blocked');
  });

  test('WAN LTE generation applies APN route settings and does not create an Ethernet DHCP client', function () {
    var cfg = T.defaultConfig('basic');
    cfg.routerosVersion = '7';
    cfg.wan.connectionMode = 'bridge';
    cfg.wan.interface = 'lte1'; cfg.wan.name = 'lte1';
    cfg.wan.medium = 'lte'; cfg.wan.type = 'dhcp';
    cfg.wan.lte = { apn: 'internet', allowRoaming: true, useNetworkApn: false };
    var out = G.generateProject(cfg).rsc;
    assert(out.indexOf('/interface lte apn add name=wan-apn-profile apn="internet"') !== -1);
    assert(out.indexOf('default-route-distance=1 use-peer-dns=yes') !== -1);
    assert(out.indexOf('/ip dhcp-client add interface=lte1') === -1);
    assert(out.indexOf('out-interface=lte1') !== -1, 'NAT must use LTE as the egress interface');
  });

  test('WAN LTE requires a manual APN on RouterOS v6 and rejects Static addressing', function () {
    var cfg = T.defaultConfig('basic');
    cfg.routerosVersion = '6'; cfg.wan.connectionMode = 'bridge';
    cfg.wan.interface = 'lte1'; cfg.wan.name = 'lte1'; cfg.wan.medium = 'lte'; cfg.wan.type = 'dhcp';
    cfg.wan.lte = { apn: '', allowRoaming: false, useNetworkApn: true };
    assert(hasIssue(V.validateProject(cfg), 'error', 'wan.lte.apn', 'APN'), 'v6 LTE must require a manual APN');
    cfg.wan.lte = { apn: 'mcinet', allowRoaming: false, useNetworkApn: false };
    cfg.wan.type = 'static';
    assert(hasIssue(V.validateProject(cfg), 'error', 'wan.type', 'LTE'), 'static IP over LTE is not supported in this workflow');
  });

  test('WAN VLAN creates a separate L3 interface used by DHCP and NAT', function () {
    var cfg = T.defaultConfig('basic');
    cfg.wan.connectionMode = 'bridge'; cfg.wan.interface = 'ether1'; cfg.wan.name = 'wan';
    cfg.wan.vlan = { enabled: true, id: 35, name: 'wan-vlan' };
    cfg.wan.type = 'dhcp';
    var out = G.generateProject(cfg).rsc;
    assert(out.indexOf('/interface vlan add name=wan-vlan vlan-id=35 interface=wan') !== -1);
    assert(out.indexOf('/ip dhcp-client add interface=wan-vlan') !== -1);
    assert(out.indexOf('out-interface=wan-vlan') !== -1, 'NAT must use the WAN VLAN interface');
    cfg.wan.vlan.id = 4095;
    assert(hasIssue(V.validateProject(cfg), 'error', 'wan.vlan.id', '2 تا 4094'), 'invalid WAN VLAN must block generation');
  });

  test('WAN PPPoE over VLAN uses the VLAN L3 interface and never writes a password', function () {
    var cfg = T.defaultConfig('basic');
    cfg.wan.connectionMode = 'bridge'; cfg.wan.interface = 'ether1'; cfg.wan.name = 'wan';
    cfg.wan.vlan = { enabled: true, id: 10, name: 'wan-vlan' };
    cfg.wan.type = 'pppoe'; cfg.wan.pppoeUser = 'isp-user';
    var out = G.generateProject(cfg).rsc;
    assert(out.indexOf('pppoe-out1 interface=wan-vlan user="isp-user"') !== -1);
    assert(out.indexOf('password=') === -1, 'password must never be embedded');
    assert(out.indexOf('out-interface=pppoe-out1') !== -1, 'NAT must use PPPoE rather than its parent VLAN');
  });

  test('WAN Wireless Station supports legacy and v7 wifi stacks without collecting secrets', function () {
    var cfg = T.defaultConfig('basic');
    cfg.wan.connectionMode = 'bridge'; cfg.wan.interface = 'wlan1'; cfg.wan.name = 'wan-wifi';
    cfg.wan.medium = 'wireless'; cfg.wan.type = 'dhcp';
    cfg.wan.wireless = { driver: 'legacy', ssid: 'ISP-WiFi', security: 'wpa2-psk' };
    var legacy = G.generateProject(cfg).rsc;
    assert(legacy.indexOf('/interface wireless set [find name=wlan1] name=wan-wifi') !== -1);
    assert(legacy.indexOf('mode=station ssid="ISP-WiFi"') !== -1);
    assert(legacy.indexOf('REPLACE_WIFI_PASSPHRASE') !== -1);
    assert(legacy.indexOf('password=') === -1);
    cfg.routerosVersion = '7'; cfg.wan.wireless.driver = 'wifi';
    var modern = G.generateProject(cfg).rsc;
    assert(modern.indexOf('/interface wifi set [find name=wan-wifi] configuration.mode=station') !== -1);
    cfg.routerosVersion = '6';
    assert(hasIssue(V.validateProject(cfg), 'error', 'wan.wireless.driver', 'v7'), 'wifi stack must be blocked on RouterOS v6');
  });

  test('WAN route distance is applied to DHCP, PPPoE and Static default routes', function () {
    var cfg = T.defaultConfig('basic');
    cfg.wan.connectionMode = 'bridge'; cfg.wan.routeDistance = 7; cfg.wan.type = 'dhcp';
    assert(G.generateProject(cfg).rsc.indexOf('default-route-distance=7') !== -1);
    cfg.wan.type = 'pppoe'; cfg.wan.pppoeUser = 'isp-user';
    assert(G.generateProject(cfg).rsc.indexOf('default-route-distance=7') !== -1);
    cfg.wan.type = 'static'; cfg.wan.ip = '203.0.113.10/24'; cfg.wan.gateway = '203.0.113.1';
    assert(G.generateProject(cfg).rsc.indexOf('gateway=203.0.113.1 distance=7') !== -1);
  });

  test('WAN rollback and connection diagnostics are included separately from full setup', function () {
    var cfg = T.defaultConfig('basic');
    cfg.wan.connectionMode = 'bridge'; cfg.wan.type = 'pppoe'; cfg.wan.pppoeUser = 'isp-user';
    var result = G.generateProject(cfg);
    assert(result.wanRollback.indexOf('/interface pppoe-client remove') !== -1);
    assert(result.wanTroubleshooting.indexOf('/ip route print detail') !== -1);
    assert(result.wanTroubleshooting.indexOf('/ping 1.1.1.1 count=4') !== -1);
  });

  test('WAN preview and summary report modem, medium, VLAN, and Layer-3 service details', function () {
    var cfg = T.defaultConfig('basic');
    cfg.wan.connectionMode = 'bridge'; cfg.wan.type = 'pppoe';
    cfg.wan.vlan = { enabled: true, id: 35, name: 'wan-vlan' };
    cfg.wan.pppoeUser = 'isp-user';
    var effects = G.buildEffects(cfg);
    assert(effects.some(function (item) { return item.choice.indexOf('WAN VLAN 35') !== -1; }));
    assert(effects.some(function (item) { return item.choice.indexOf('Bridge') !== -1; }));
    var summary = G.summarize(cfg);
    var wanGroup = summary.filter(function (group) { return group.group === 'اینترنت (WAN)'; })[0];
    assert(wanGroup.items.some(function (item) { return item.label === 'WAN VLAN' && item.value.indexOf('35') !== -1; }));
    assert(wanGroup.items.some(function (item) { return item.label === 'نوع اتصال' && item.value === 'PPPoE'; }));
  });

  /* ------------------------------ جمع‌بندی ------------------------------- */

  var summary = 'نتیجه‌ی تست‌ها: ' + passed + ' موفق، ' + failed + ' ناموفق (مجموع ' + (passed + failed) + ')';
  log('');
  log(summary);
  if (failed > 0) {
    log('موارد ناموفق:');
    failures.forEach(function (f) { log('  ✗ ' + f.name + ' :: ' + f.error.message); });
  }

  if (typeof document !== 'undefined') {
    var el = document.getElementById('summary');
    if (el) {
      el.textContent = summary;
      el.className = failed > 0 ? 'fail' : 'pass';
    }
  }

  if (isNode) {
    process.exit(failed > 0 ? 1 : 0);
  }
})();
