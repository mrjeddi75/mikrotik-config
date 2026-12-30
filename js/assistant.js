/* assistant.js — تصمیم‌گیری پایه و نرمال‌سازی انتخاب‌های Wizard */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory(require('./hardware-profile.js'));
  } else {
    root.MikroTikAssistant = factory(root.MikroTikHardwareProfile);
  }
})(typeof self !== 'undefined' ? self : this, function (HardwareProfile) {
  'use strict';

  var PROFILES = ['home', 'small', 'enterprise'];
  var LEVELS = ['simple', 'advanced'];

  function validProfile(value) { return PROFILES.indexOf(value) !== -1; }
  function validLevel(value) { return LEVELS.indexOf(value) !== -1; }

  // Enterprise uses segmented VLAN by default. Guest isolation also requires
  // VLAN, so the assistant selects that technical scenario regardless of profile.
  function resolveScenario(profile, features) {
    var f = features || {};
    return profile === 'enterprise' || f.guest === true ? 'vlan' : 'basic';
  }

  var LEGACY_PORTS = ['ether1','ether2','ether3','ether4','ether5','ether6','ether7','ether8'];

  function availableHardwarePorts(cfg) {
    if (!cfg || !cfg.hardware) return null;
    if (!HardwareProfile || typeof HardwareProfile.available !== 'function') return [];
    return HardwareProfile.available(cfg.hardware);
  }

  function freeHardwarePorts(cfg, used) {
    var ports = availableHardwarePorts(cfg);
    if (ports === null) ports = LEGACY_PORTS.slice();
    var blocked = (used || []).map(function (name) { return String(name || '').trim(); });
    var wan = cfg && cfg.wan ? [cfg.wan.interface, cfg.wan.name] : [];
    blocked = blocked.concat(wan);
    return ports.filter(function (name) { return name && blocked.indexOf(name) === -1; });
  }

  function ensureGuestNetwork(cfg, defaultConfig) {
    var c = cfg || {};
    c.vlans = Array.isArray(c.vlans) ? c.vlans : [];
    c.ports = Array.isArray(c.ports) ? c.ports : [];
    c.features = c.features || {};
    var guest = c.vlans.filter(function (v) {
      return v && String(v.name || '').toLowerCase() === 'guest';
    })[0];

    if (!guest) {
      var usedIds = c.vlans.map(function (v) { return Number(v && v.id); });
      var id = 20;
      while (usedIds.indexOf(id) !== -1 && id <= 4094) id += 10;
      var third = 50;
      var usedSubnets = c.vlans.map(function (v) { return String(v && v.subnet || ''); });
      while (usedSubnets.indexOf('192.168.' + third + '.0/24') !== -1 && third < 250) third++;
      guest = {
        id: id, name: 'guest',
        subnet: '192.168.' + third + '.0/24',
        gateway: '192.168.' + third + '.1',
        dhcpEnabled: true,
        dhcpStart: '192.168.' + third + '.100',
        dhcpEnd: '192.168.' + third + '.200',
        lease: '1d',
      };
      c.vlans.push(guest);
    }

    var trunk = c.ports.filter(function (p) { return p && p.isTrunk; })[0];
    if (trunk) {
      trunk.tagged = Array.isArray(trunk.tagged) ? trunk.tagged : [];
      if (trunk.tagged.map(Number).indexOf(Number(guest.id)) === -1) trunk.tagged.push(Number(guest.id));
    }

    var hasAccessMember = c.ports.some(function (p) {
      return p && p.isAccess && p.untagged !== null && p.untagged !== undefined &&
        Number(p.untagged) === Number(guest.id);
    });
    if (!hasAccessMember && !c.hardware) {
      var usedPorts = c.ports.map(function (p) { return p && p.interface; });
      var freePort = freeHardwarePorts(c, usedPorts)[0];
      if (freePort) c.ports.push({ interface: freePort, isTrunk: false, isAccess: true, tagged: [], untagged: Number(guest.id) });
    }

    c.guest = { enabled: true, vlanId: Number(guest.id) };
    c.features.guest = true;
    return c;
  }

  function ipv4Number(ip) {
    var p=String(ip||'').split('.'); if(p.length!==4)return null; var v=0;
    for(var i=0;i<4;i++){if(!/^\d+$/.test(p[i])||Number(p[i])>255)return null;v=v*256+Number(p[i]);}
    return v>>>0;
  }
  function networkRange(cidr,def){var p=String(cidr||'').split('/'),ip=ipv4Number(p[0]),n=p.length>1?Number(p[1]):def;if(ip===null||!Number.isInteger(n)||n<1||n>32)return null;var mask=(0xffffffff<<(32-n))>>>0,start=(ip&mask)>>>0;return{start:start,end:start+Math.pow(2,32-n)-1};}
  function overlaps(a,b){return !!(a&&b&&a.start<=b.end&&b.start<=a.end);}
  function chooseLanAddress(modemIp,currentLanIp,modemPrefix){
    var prefix = modemPrefix === undefined || modemPrefix === null || modemPrefix === '' ? 24 : Number(modemPrefix);
    var modem=networkRange(modemIp,prefix),current=networkRange(currentLanIp,24);
    if(current&&modem&&!overlaps(current,modem))return currentLanIp;
    if(!modem)return current?currentLanIp:'192.168.2.1/24';
    for(var n=1;n<=254;n++){var candidate='192.168.'+n+'.1/24';if(!overlaps(networkRange(candidate,24),modem))return candidate;}
    return '10.254.0.1/24';
  }
  function applyWanTopology(cfg,topology,modemIp,modemPrefix){
    var c=cfg||{};c.wan=c.wan||{};c.lan=c.lan||{};
    var w=c.wan, previous=w.connectionMode || 'router';
    if(topology==='unknown'){w.connectionMode='unknown';return c;}
    if(topology!=='router'&&topology!=='bridge')return c;
    if(topology==='router'&&previous!=='router'){
      if(w.type==='pppoe'||w.type==='static')w.lastBridgeType=w.type;
      w.type='dhcp';
    }else if(topology==='bridge'&&previous==='router'){
      if (['pppoe','static'].indexOf(w.lastBridgeType) !== -1) w.type = w.lastBridgeType;
      else if (['pppoe','static'].indexOf(w.type) === -1) w.type = 'dhcp';
    }
    w.connectionMode=topology;
    w.modemIp=String(modemIp||'192.168.1.1').trim();
    w.modemPrefix = modemPrefix === undefined || modemPrefix === null || modemPrefix === ''
      ? (w.modemPrefix || 24) : Number(modemPrefix);
    if(topology==='router'){
      c.lan.ip=chooseLanAddress(w.modemIp,c.lan.ip||'192.168.1.1/24',w.modemPrefix);
      var o=c.lan.ip.split('/')[0].split('.'),base=o[0]+'.'+o[1]+'.'+o[2]+'.';
      if(!c.lan.dhcpStart||String(c.lan.dhcpStart).indexOf(base)!==0)c.lan.dhcpStart=base+'100';
      if(!c.lan.dhcpEnd||String(c.lan.dhcpEnd).indexOf(base)!==0)c.lan.dhcpEnd=base+'200';
      c.lan.lease=c.lan.lease||'1d';w.usePeerDns=true;
    }
    return c;
  }

  function normalizeLanPorts(cfg) {
    var c = cfg || {};
    c.wan = c.wan || {};
    c.lan = c.lan || {};
    var wanPorts = [String(c.wan.interface || '').trim(), String(c.wan.name || '').trim()].filter(Boolean);
    var ports = Array.isArray(c.lan.ports) ? c.lan.ports : [];
    c.lan.ports = ports.filter(function (name, index) {
      return name && wanPorts.indexOf(String(name).trim()) === -1 &&
        ports.indexOf(name) === index;
    });
    if (c.hardware) {
      var inventory = availableHardwarePorts(c) || [];
      c.lan.ports = c.lan.ports.filter(function (name) { return inventory.indexOf(name) !== -1; });
      return c;
    }
    if (c.lan.ports.length === 0) {
      var fallback = LEGACY_PORTS.slice(1).filter(function (name) {
        return wanPorts.indexOf(name) === -1;
      })[0];
      if (fallback) c.lan.ports = [fallback];
    }
    return c;
  }

  function cidrRange(cidr, defaultPrefix) {
    var parts = String(cidr || '').trim().split('/');
    var ip = ipv4Number(parts[0]);
    var prefix = parts.length > 1 ? Number(parts[1]) : defaultPrefix;
    if (ip === null || !Number.isInteger(prefix) || prefix < 0 || prefix > 32) return null;
    var size = Math.pow(2, 32 - prefix);
    var start = Math.floor(ip / size) * size;
    return { start: start, end: start + size - 1 };
  }

  function subnetOverlaps(a, b) {
    return !!(a && b && a.start <= b.end && b.start <= a.end);
  }

  function chooseSegmentSubnets(cfg, groups) {
    var reserved = [];
    var wan = cfg.wan || {};
    if (wan.connectionMode === 'router' && ipv4Number(wan.modemIp) !== null) {
      reserved.push(cidrRange(wan.modemIp + '/' + (wan.modemPrefix || 24)));
    }
    if (wan.type === 'static' && wan.ip) reserved.push(cidrRange(wan.ip, 24));
    var chosen = [];
    var preferred = { staff: 10, guest: 20, cameras: 30 };
    function available(octet) {
      var candidate = cidrRange('192.168.' + octet + '.1/24');
      return !reserved.concat(chosen).some(function (r) { return subnetOverlaps(candidate, r); });
    }
    groups.forEach(function (group) {
      var preferredOctet = preferred[group.name] || 10;
      var octet = preferredOctet;
      if (!available(octet)) {
        for (octet = preferredOctet + 1; octet <= 254 && !available(octet); octet++) {}
        if (octet > 254) {
          for (octet = 1; octet < preferredOctet && !available(octet); octet++) {}
        }
      }
      if (octet > 254) {
        for (var third = 16; third <= 31 && octet > 254; third++) {
          for (var fourth = 1; fourth <= 254; fourth++) {
            var alt = cidrRange('172.' + third + '.' + fourth + '.1/24');
            if (!reserved.concat(chosen).some(function (r) { return subnetOverlaps(alt, r); })) {
              group.subnet = '172.' + third + '.' + fourth + '.0/24';
              group.gateway = '172.' + third + '.' + fourth + '.1';
              group.dhcpStart = '172.' + third + '.' + fourth + '.100';
              group.dhcpEnd = '172.' + third + '.' + fourth + '.200';
              chosen.push(alt);
              octet = null;
              break;
            }
          }
        }
      }
      if (octet !== null && octet <= 254) {
        group.subnet = '192.168.' + octet + '.0/24';
        group.gateway = '192.168.' + octet + '.1';
        group.dhcpStart = '192.168.' + octet + '.100';
        group.dhcpEnd = '192.168.' + octet + '.200';
        chosen.push(cidrRange('192.168.' + octet + '.1/24'));
      }
    });
    return groups.every(function (g) { return !!g.subnet; });
  }

  function configureLanPlan(cfg, options) {
    var c = cfg || {};
    var o = options || {};
    c.wan = c.wan || {};
    c.lan = c.lan || {};
    c.features = c.features || {};
    var layout = o.layout === 'segmented' ? 'segmented' : 'single';
    var includeGuest = layout === 'segmented' && o.guest === true;
    var includeCameras = layout === 'segmented' && o.cameras === true;
    var previousPlan = c.lan.networkPlan || {};
    var nvrIp = String(o.nvrIp !== undefined ? o.nvrIp : previousPlan.nvrIp || '').trim();
    var nvrRestrictPorts = o.nvrRestrictPorts !== undefined ? o.nvrRestrictPorts === true : previousPlan.nvrRestrictPorts === true;
    var nvrTcpPorts = String(o.nvrTcpPorts !== undefined ? o.nvrTcpPorts : previousPlan.nvrTcpPorts || '').trim();
    var nvrUdpPorts = String(o.nvrUdpPorts !== undefined ? o.nvrUdpPorts : previousPlan.nvrUdpPorts || '').trim();
    var cameraInternet = o.cameraInternet !== undefined
      ? o.cameraInternet !== false
      : !(previousPlan.cameraInternet === false);
    c.lan.networkPlan = {
      layout: layout,
      guest: includeGuest,
      cameras: includeCameras,
      managedSwitch: o.managedSwitch === true,
      nvrIp: includeCameras ? nvrIp : '',
      nvrRestrictPorts: includeCameras ? nvrRestrictPorts : false,
      nvrTcpPorts: includeCameras ? nvrTcpPorts : '',
      nvrUdpPorts: includeCameras ? nvrUdpPorts : '',
      cameraInternet: includeCameras ? cameraInternet : true
    };
    c.features.guest = includeGuest;
    if (layout === 'single' && !includeGuest) {
      c.scenario = 'basic';
      c.guest = { enabled: false, vlanId: null };
      return { ok: true, ports: [] };
    }

    if (!includeGuest && !includeCameras) {
      return { ok: false, message: 'برای ساخت چند شبکه، حداقل یک بخش دیگر مثل مهمان یا دوربین‌ها را هم انتخاب کنید.' };
    }
    var groups = [
      { id: 10, name: 'staff', subnet: '', gateway: '', dhcpEnabled: true, dhcpStart: '', dhcpEnd: '', lease: '1d' }
    ];
    if (includeGuest) groups.push({ id: 20, name: 'guest', subnet: '', gateway: '', dhcpEnabled: true, dhcpStart: '', dhcpEnd: '', lease: '1d' });
    if (includeCameras) groups.push({ id: 30, name: 'cameras', subnet: '', gateway: '', dhcpEnabled: true, dhcpStart: '', dhcpEnd: '', lease: '1d' });
    if (!chooseSegmentSubnets(c, groups)) {
      return { ok: false, message: 'رنج آزاد کافی برای شبکه‌ها پیدا نشد. آدرس مودم یا WAN را بررسی کنید.' };
    }

    var wanPorts = [String(c.wan.interface || '').trim(), String(c.wan.name || '').trim()];
    var hardwareInventory = availableHardwarePorts(c);
    var suppliedPorts = Array.isArray(o.availablePorts) ? o.availablePorts : null;
    if (hardwareInventory !== null) {
      if (!suppliedPorts) {
        return { ok: false, message: 'پروفایل سخت‌افزار موجود است؛ پورت یا پورت‌های آزاد LAN را صریحاً از بخش پورت‌های انتخاب‌شده مشخص کنید. هیچ نقشی خودکار به پورت‌ها داده نمی‌شود.' };
      }
      suppliedPorts = suppliedPorts.filter(function (p) { return hardwareInventory.indexOf(String(p || '').trim()) !== -1; });
    } else if (!suppliedPorts) {
      suppliedPorts = LEGACY_PORTS.slice(1);
    }
    if (suppliedPorts) {
      suppliedPorts = suppliedPorts.map(function (p) { return String(p || '').trim(); }).filter(function (p, i, all) {
        return /^[A-Za-z0-9_.-]{1,32}$/.test(p) && all.indexOf(p) === i && wanPorts.indexOf(p) === -1;
      });
    }
    var free = suppliedPorts || [];
    var required = o.managedSwitch === true ? 1 : groups.length;
    if (free.length < required) {
      return { ok: false, message: 'برای این چیدمان، تعداد پورت آزاد کافی نیست. پورت WAN را بررسی کنید یا تعداد شبکه‌ها را کاهش دهید.' };
    }
    var ports = [];
    if (o.managedSwitch === true) {
      ports.push({ interface: free[0], isTrunk: true, isAccess: false, tagged: groups.map(function (g) { return g.id; }), untagged: null });
    } else {
      groups.forEach(function (g, i) {
        ports.push({ interface: free[i], isTrunk: false, isAccess: true, tagged: [], untagged: g.id });
      });
    }
    c.scenario = 'vlan';
    c.vlans = groups;
    c.ports = ports;
    c.bridge = c.bridge || { name: 'bridge1', protocolMode: 'rstp' };
    c.guest = includeGuest ? { enabled: true, vlanId: 20 } : { enabled: false, vlanId: null };
    return { ok: true, ports: ports };
  }

  function resolveOnboarding(cfg, settings) {
    var c = cfg || {};
    var s = settings || {};
    var scenario = c.scenario || 'basic';
    var profile = validProfile(c.profile) ? c.profile :
      (scenario === 'vlan' || scenario === 'vlan-guest' ? 'enterprise' :
        (validProfile(s.profile) && s.profile !== 'enterprise' ? s.profile : 'home'));
    var level = validLevel(c.level) ? c.level :
      (validLevel(s.level) ? s.level : (s.mode === 'pro' ? 'advanced' : 'simple'));
    return { profile: profile, level: level };
  }

  // Phase 3: turn a high-level brief into a reviewable design without guessing unknowns.
  function designNetworkNeeds(needs) {
    var n = needs && typeof needs === 'object' ? needs : {};
    var errors = [], warnings = [], questions = [], unsupportedFeatures = [];
    var profile = validProfile(n.profile) ? n.profile : 'home';
    var devices = n.devices === undefined || n.devices === null || n.devices === '' ? null : Number(n.devices);
    if (devices !== null && (!Number.isInteger(devices) || devices < 1 || devices > 100000)) {
      errors.push('تعداد دستگاه‌ها باید عدد صحیحی بین ۱ تا ۱۰۰۰۰۰ باشد.');
    }

    var guest = n.guest === true, cameras = n.cameras === true;
    var segmentChoice = n.networkSegments;
    if (profile === 'enterprise') {
      if (['guest','cameras','both','none'].indexOf(segmentChoice) === -1) {
        questions.push({ key: 'networkSegments', question: 'برای سازمان، کدام بخش‌ها باید از شبکه کارکنان جدا باشند؟', choices: ['guest','cameras','both','none'] });
      } else {
        guest = segmentChoice === 'guest' || segmentChoice === 'both';
        cameras = segmentChoice === 'cameras' || segmentChoice === 'both';
      }
    }

    var segmented = guest || cameras;
    var switchKnown = typeof n.managedSwitch === 'boolean';
    if (segmented && !switchKnown) {
      questions.push({ key: 'managedSwitch', question: 'آیا سوییچ مدیریتی با پشتیبانی VLAN دارید؟', choices: ['yes','no'] });
    }
    var availablePorts = Array.isArray(n.availablePorts) ? n.availablePorts : [];
    if (segmented && availablePorts.length === 0) {
      questions.push({ key: 'availablePorts', question: 'نام دقیق پورت‌های فیزیکی آزاد LAN که در پروفایل سخت‌افزار ثبت شده‌اند چیست؟', choices: [] });
    }
    if (segmented && n.managedSwitch === false) warnings.push('برای شبکه‌های جدا، تعداد پورت فیزیکی آزاد MikroTik باید بررسی شود.');
    if (segmented && n.managedSwitch === true) warnings.push('سوییچ مدیریتی باید جداگانه با VLANهای تولیدشده هماهنگ شود؛ این ابزار فعلاً سوییچ را خودکار تنظیم نمی‌کند.');
    if (cameras && n.nvr === false) warnings.push('وجود NVR تأیید نشده است؛ مسیر دسترسی مدیریتی دوربین‌ها باید جداگانه بررسی شود.');
    var cameraInternet = cameras && n.cameraInternet === true;
    if (cameras && typeof n.cameraInternet !== 'boolean') {
      questions.push({ key: 'cameraInternet', question: 'آیا دوربین‌ها باید به اینترنت دسترسی داشته باشند؟', choices: ['yes','no'] });
    }
    if (cameras && !cameraInternet && typeof n.cameraInternet === 'boolean') warnings.push('دسترسی مستقیم دوربین‌ها به اینترنت غیرفعال می‌ماند؛ دسترسی NVR و سرویس‌های ضروری را جداگانه بررسی کنید.');
    if (devices === null) questions.push({ key: 'devices', question: 'تقریباً چند دستگاه به شبکه وصل می‌شوند؟', choices: ['1-10','11-50','51-200','200+'] });
    if (devices !== null && devices > 100) warnings.push('محدوده DHCP پیش‌فرض حدود ۱۰۱ آدرس دارد؛ برای این تعداد دستگاه باید اندازه Subnet و DHCP Pool متناسب تنظیم شود.');

    if (n.remoteManagement === true) {
      var remoteMethod = n.remoteAccessMethod;
      warnings.push('مدیریت راه دور باید فقط از طریق VPN امن و با محدودسازی مبدأ انجام شود؛ WinBox/SSH را مستقیماً روی WAN باز نکنید.');
      if (remoteMethod !== 'wireguard' && remoteMethod !== 'other-vpn') {
        questions.push({ key: 'remoteAccessMethod', question: 'برای مدیریت امن از راه دور از چه روشی استفاده می‌کنید؟', choices: ['wireguard','other-vpn'] });
      }
      unsupportedFeatures.push('remote-management-vpn');
      warnings.push('این نسخه روش VPN را در فایل RouterOS پیکربندی نمی‌کند؛ تنظیمات دسترسی راه دور به‌صورت خودکار تولید نخواهد شد.');
    }

    if (n.internetRedundancy === true) {
      if (n.wanCount !== '2' && n.wanCount !== '3-or-more') {
        questions.push({ key: 'wanCount', question: 'چند اتصال اینترنت (WAN) برای پشتیبان‌گیری دارید؟', choices: ['2','3-or-more'] });
      }
      unsupportedFeatures.push('multi-wan');
      warnings.push('پشتیبانی کامل چند WAN و Failover هنوز در Generator موجود نیست؛ هیچ مسیر پشتیبانی‌نشده‌ای تولید نمی‌شود.');
    }

    var groups = [{ name: 'staff', vlanId: 10 }];
    if (guest) groups.push({ name: 'guest', vlanId: 20 });
    if (cameras) groups.push({ name: 'cameras', vlanId: 30 });
    return {
      ok: errors.length === 0,
      errors: errors,
      warnings: warnings,
      questions: questions,
      generatorReady: errors.length === 0 && questions.length === 0 && unsupportedFeatures.length === 0,
      unsupportedFeatures: unsupportedFeatures,
      rationale: [
        segmented ? 'شبکه‌های انتخاب‌شده با VLAN از شبکه کارکنان جدا می‌شوند تا دامنه دسترسی و Broadcast محدود شود.' : 'همه دستگاه‌های LAN در یک شبکه مشترک قرار می‌گیرند؛ برای مهمان یا دوربین‌ها جداسازی مستقلی ساخته نمی‌شود.',
        segmented ? (n.managedSwitch === true ? 'یک پورت Trunk به سوییچ مدیریتی لازم است و VLANها باید روی سوییچ نیز تعریف شوند.' : 'برای هر بخش یک پورت Access مستقل از پورت‌های واقعی آزاد روتر لازم است.') : 'طرح تک‌شبکه‌ای به پورت فیزیکی جدا برای VLAN نیاز ندارد.',
        cameras ? (cameraInternet ? 'دسترسی اینترنت دوربین‌ها طبق انتخاب کاربر مجاز خواهد بود.' : 'دسترسی مستقیم دوربین‌ها به اینترنت مسدود می‌ماند.') : 'بخش دوربین در این طرح فعال نیست.'
      ],
      design: {
        profile: profile, deviceCount: devices, layout: segmented ? 'segmented' : 'single',
        groups: groups, managedSwitch: n.managedSwitch === true, availablePorts: availablePorts,
        needsManagedSwitchConfirmation: segmented && !switchKnown,
        guestIsolation: guest, cameraIsolation: cameras, cameraInternet: cameraInternet,
        remoteManagement: n.remoteManagement === true,
        remoteAccessMethod: n.remoteAccessMethod || null,
        internetRedundancy: n.internetRedundancy === true,
        wanCount: n.wanCount || null
      },
      generatorOptions: { layout: segmented ? 'segmented' : 'single', guest: guest, cameras: cameras, cameraInternet: cameraInternet, managedSwitch: n.managedSwitch === true, availablePorts: availablePorts }
    };
  }
  return { resolveScenario: resolveScenario, resolveOnboarding: resolveOnboarding, ensureGuestNetwork: ensureGuestNetwork, chooseLanAddress: chooseLanAddress, applyWanTopology: applyWanTopology, normalizeLanPorts: normalizeLanPorts, configureLanPlan: configureLanPlan, designNetworkNeeds: designNetworkNeeds, availableHardwarePorts: availableHardwarePorts };
});
