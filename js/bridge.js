/*
 * bridge.js — shared multi-Bridge and standalone Layer-3 network model.
 * Pure model/validation helpers; no DOM or router connection.
 */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory(require('./hardware-profile.js'));
  } else {
    root.MikroTikBridge = factory(root.MikroTikHardwareProfile);
  }
})(typeof self !== 'undefined' ? self : this, function (HardwareProfile) {
  'use strict';

  function clone(value) { return value === undefined ? undefined : JSON.parse(JSON.stringify(value)); }
  function isObject(value) { return !!value && typeof value === 'object' && !Array.isArray(value); }
  function validName(value) {
    return typeof value === 'string' && value === value.trim() && /^[A-Za-z0-9_.-]{1,32}$/.test(value);
  }
  function validId(value) {
    return typeof value === 'string' && value === value.trim() && /^[A-Za-z0-9_-]{1,24}$/.test(value);
  }
  function ipv4Number(value) {
    if (typeof value !== 'string' || !/^\d{1,3}(\.\d{1,3}){3}$/.test(value.trim())) return null;
    var parts = value.trim().split('.'), result = 0;
    for (var i = 0; i < 4; i++) {
      var n = Number(parts[i]);
      if (!Number.isInteger(n) || n < 0 || n > 255 || String(n) !== parts[i]) return null;
      result = result * 256 + n;
    }
    return result >>> 0;
  }
  function rangeFromCidr(value) {
    var parts = String(value || '').trim().split('/');
    if (parts.length !== 2) return null;
    var ip = ipv4Number(parts[0]), prefix = Number(parts[1]);
    if (ip === null || !Number.isInteger(prefix) || prefix < 1 || prefix > 30) return null;
    var size = Math.pow(2, 32 - prefix);
    var start = Math.floor(ip / size) * size;
    return { ip: ip, prefix: prefix, start: start, end: start + size - 1,
      network: start >>> 0, broadcast: (start + size - 1) >>> 0 };
  }
  function numberToIp(value) {
    var n = value >>> 0;
    return [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
  }
  function overlaps(a, b) { return !!(a && b && a.start <= b.end && b.start <= a.end); }
  function poolValid(l3) {
    var range = rangeFromCidr(l3.ip), start = ipv4Number(l3.dhcpStart), end = ipv4Number(l3.dhcpEnd);
    if (!range || start === null || end === null || start > end) return false;
    var gateway = range.ip;
    return start > range.network && end < range.broadcast &&
      !(start <= gateway && gateway <= end) &&
      Math.floor(start / Math.pow(2, 32 - range.prefix)) === Math.floor(range.ip / Math.pow(2, 32 - range.prefix)) &&
      Math.floor(end / Math.pow(2, 32 - range.prefix)) === Math.floor(range.ip / Math.pow(2, 32 - range.prefix));
  }
  function defaultL3(values) {
    var v = values || {};
    return {
      enabled: v.enabled === true,
      ip: String(v.ip || ''),
      dhcpEnabled: v.dhcpEnabled === true,
      dhcpStart: String(v.dhcpStart || ''),
      dhcpEnd: String(v.dhcpEnd || ''),
      lease: String(v.lease || '1d')
    };
  }
  function defaultPlan() {
    return { enabled: false, bridges: [], standalone: [], managementConfirmed: false };
  }
  function normalizePlan(input) {
    var plan = isObject(input) ? clone(input) : defaultPlan();
    plan.enabled = plan.enabled === true;
    plan.bridges = Array.isArray(plan.bridges) ? plan.bridges : [];
    plan.standalone = Array.isArray(plan.standalone) ? plan.standalone : [];
    plan.bridges = plan.bridges.map(function (item, index) {
      var b = isObject(item) ? item : {};
      return Object.assign({}, b, {
        id: String(b.id || ('bridge-' + (index + 1))),
        name: String(b.name || ''),
        protocolMode: String(b.protocolMode || 'rstp'),
        ports: Array.isArray(b.ports) ? b.ports.map(String) : [],
        l3: defaultL3(b.l3),
        management: b.management === true,
        managementConfirmed: b.managementConfirmed === true
      });
    });
    plan.standalone = plan.standalone.map(function (item, index) {
      var p = isObject(item) ? item : {};
      return Object.assign({}, p, {
        id: String(p.id || ('port-' + (index + 1))),
        interface: String(p.interface || ''),
        l3: defaultL3(Object.assign({ enabled: true }, p.l3 || {})),
        management: p.management === true,
        managementConfirmed: p.managementConfirmed === true
      });
    });
    return plan;
  }
  function fromLegacyConfig(cfg) {
    var c = cfg || {}, lan = c.lan || {}, oldBridge = c.bridge || {};
    return {
      enabled: true,
      bridges: [{
        id: 'bridge-1',
        name: String(lan.name || oldBridge.name || 'bridge-lan'),
        protocolMode: String(oldBridge.protocolMode || 'rstp'),
        ports: Array.isArray(lan.ports) ? lan.ports.slice() : [],
        l3: {
          enabled: true, ip: String(lan.ip || '192.168.1.1/24'),
          dhcpEnabled: lan.dhcpEnabled !== false,
          dhcpStart: String(lan.dhcpStart || '192.168.1.100'),
          dhcpEnd: String(lan.dhcpEnd || '192.168.1.200'),
          lease: String(lan.lease || '1d')
        },
        management: true,
        managementConfirmed: false
      }],
      standalone: [],
      managementConfirmed: false
    };
  }
  function getNetworks(input) {
    var plan = normalizePlan(input && input.bridgePlan);
    if (!plan.enabled) return [];
    var networks = [];
    plan.bridges.forEach(function (bridge) {
      if (bridge.l3.enabled) networks.push({
        id: bridge.id, type: 'bridge', name: bridge.name, interface: bridge.name,
        ip: bridge.l3.ip, dhcpEnabled: bridge.l3.dhcpEnabled,
        dhcpStart: bridge.l3.dhcpStart, dhcpEnd: bridge.l3.dhcpEnd,
        lease: bridge.l3.lease, management: bridge.management
      });
    });
    plan.standalone.forEach(function (port) {
      if (port.l3.enabled && port.interface) networks.push({
        id: port.id, type: 'standalone', name: port.interface, interface: port.interface,
        ip: port.l3.ip, dhcpEnabled: port.l3.dhcpEnabled,
        dhcpStart: port.l3.dhcpStart, dhcpEnd: port.l3.dhcpEnd,
        lease: port.l3.lease, management: port.management
      });
    });
    return networks;
  }
  function getLanInterfaces(input) {
    return getNetworks(input).map(function (network) { return network.interface; });
  }
  function validate(cfg) {
    var c = cfg || {}, plan = normalizePlan(c.bridgePlan), issues = [];
    function error(field, message) { issues.push({ level: 'error', field: field, message: message }); }
    function warning(field, message) { issues.push({ level: 'warning', field: field, message: message }); }
    if (!plan.enabled) return issues;
    if (['basic', 'beginner'].indexOf(c.scenario) === -1) {
      error('bridgePlan.enabled', 'Wizard چند Bridge مستقل در این نسخه فقط در سناریوی پایه/مبتدی قابل استفاده است؛ برای سناریوی VLAN از Wizard VLAN استفاده کنید.');
      return issues;
    }
    if ((c.vlans || []).length || (c.ports || []).length) error('bridgePlan.enabled', 'برای استفاده هم‌زمان از طرح چند Bridge، تنظیمات باقیمانده VLAN را حذف یا از Wizard VLAN استفاده کنید.');
    if (c.features && c.features.hotspot === true) error('bridgePlan.enabled', 'ترکیب این نسخه از Bridge Wizard با Hotspot هنوز یکپارچه نشده است؛ ابتدا Hotspot را غیرفعال کنید.');
    if (!plan.bridges.length) error('bridgePlan.bridges', 'حداقل یک Bridge تعریف کنید.');
    if (!c.hardware || !HardwareProfile || c.hardware.confirmed !== true) {
      error('bridgePlan.hardware', 'پیش از انتخاب پورت‌ها، پروفایل سخت‌افزار را با روتر واقعی تطبیق دهید و تأیید کنید.');
    }
    var physical = c.hardware && HardwareProfile
      ? HardwareProfile.available(c.hardware, { types: ['ethernet', 'sfp', 'wireless'] }) : [];
    var wan = Object.create(null), usedPorts = Object.create(null), bridgeNames = Object.create(null);
    function addWan(name) {
      var value = String(name || '').trim();
      if (value) wan[value] = true;
    }
    if (c.multiWan && c.multiWan.enabled === true) {
      (c.multiWan.connections || []).forEach(function (item) {
        if (item) { addWan(item.interface); addWan(item.name); if (item.vlan && item.vlan.enabled === true) addWan(item.vlan.name); }
      });
    } else if (c.wan) {
      addWan(c.wan.interface); addWan(c.wan.name);
      if (c.wan.vlan && c.wan.vlan.enabled === true) addWan(c.wan.vlan.name);
    }
    function checkPhysical(name, field) {
      var value = String(name || '').trim();
      if (!validName(value)) error(field, 'نام پورت فیزیکی نامعتبر است.');
      if (physical.indexOf(value) === -1) error(field, 'پورت «' + value + '» در پروفایل سخت‌افزار فعال و تأییدشده وجود ندارد.');
      if (wan[value]) error(field, 'پورت «' + value + '» نقش WAN دارد و نباید به Bridge/LAN اضافه شود.');
      if (usedPorts[value]) error(field, 'پورت «' + value + '» قبلاً به Bridge یا شبکه مستقل دیگری اختصاص یافته است.');
      if (value) usedPorts[value] = field;
    }
    var management = [];
    var bridgeIds = Object.create(null), standaloneIds = Object.create(null);
    var allNetworks = [];
    plan.bridges.forEach(function (bridge, index) {
      var base = 'bridgePlan.bridges.' + index;
      if (!validId(bridge.id)) error(base + '.id', 'شناسه داخلی Bridge نامعتبر است.');
      if (bridgeIds[bridge.id]) error(base + '.id', 'شناسه داخلی Bridge تکراری است.');
      bridgeIds[bridge.id] = true;
      if (!validName(bridge.name)) error(base + '.name', 'نام Bridge نامعتبر است؛ حداکثر ۳۲ نویسه و فقط حروف لاتین، عدد، نقطه، خط تیره و زیرخط مجاز است.');
      if (bridgeNames[bridge.name]) error(base + '.name', 'نام Bridge تکراری است: ' + bridge.name);
      if (wan[bridge.name]) error(base + '.name', 'نام Bridge با نام فیزیکی یا منطقی WAN تداخل دارد.');
      if (physical.indexOf(bridge.name) !== -1) error(base + '.name', 'نام Bridge نمی‌تواند با نام یک پورت فیزیکی یکی باشد.');
      bridgeNames[bridge.name] = true;
      if (['rstp', 'none'].indexOf(bridge.protocolMode) === -1) error(base + '.protocolMode', 'حالت پروتکل Bridge فقط RSTP یا None پشتیبانی می‌شود.');
      if (!bridge.ports.length) error(base + '.ports', 'برای Bridge «' + (bridge.name || index + 1) + '» دست‌کم یک پورت فیزیکی انتخاب کنید.');
      bridge.ports.forEach(function (port, portIndex) { checkPhysical(port, base + '.ports.' + portIndex); });
      if (bridge.management) management.push({ field: base + '.management', confirmed: bridge.managementConfirmed, interface: bridge.name, enabled: bridge.l3.enabled });
      if (bridge.l3.enabled) {
        var range = rangeFromCidr(bridge.l3.ip);
        if (!range) error(base + '.l3.ip', 'آدرس Bridge باید یک IPv4/CIDR معتبر با Prefix بین ۱ تا ۳۰ باشد.');
        else if (range.ip === range.network || range.ip === range.broadcast) error(base + '.l3.ip', 'آدرس Bridge نباید آدرس Network یا Broadcast باشد.');
        if (range) allNetworks.push({ field: base + '.l3.ip', range: range });
        if (bridge.l3.dhcpEnabled && !(c.dhcpPlan && c.dhcpPlan.enabled === true)) {
          if (!poolValid(bridge.l3)) error(base + '.l3.dhcpStart', 'محدوده DHCP باید داخل همان Subnet باشد، آدرس Network/Broadcast و IP خود روتر را شامل نشود و ابتدا از انتها بزرگ‌تر نباشد.');
          if (!/^(?:[1-9]\d*[smhdw])$/.test(bridge.l3.lease || '')) error(base + '.l3.lease', 'مدت اجاره DHCP معتبر نیست؛ نمونه: 1d یا 12h.');
        }
      }
    });
    plan.standalone.forEach(function (port, index) {
      var base = 'bridgePlan.standalone.' + index;
      if (!validId(port.id)) error(base + '.id', 'شناسه داخلی شبکه مستقل نامعتبر است.');
      if (standaloneIds[port.id]) error(base + '.id', 'شناسه شبکه مستقل تکراری است.');
      standaloneIds[port.id] = true;
      checkPhysical(port.interface, base + '.interface');
      if (port.management) management.push({ field: base + '.management', confirmed: port.managementConfirmed, interface: port.interface, enabled: port.l3.enabled });
      if (!port.l3.enabled) error(base + '.l3.enabled', 'شبکه مستقل روی پورت باید لایه L3 و آدرس IP داشته باشد.');
      var range = rangeFromCidr(port.l3.ip);
      if (!range) error(base + '.l3.ip', 'آدرس پورت مستقل باید یک IPv4/CIDR معتبر با Prefix بین ۱ تا ۳۰ باشد.');
      else if (range.ip === range.network || range.ip === range.broadcast) error(base + '.l3.ip', 'آدرس پورت نباید آدرس Network یا Broadcast باشد.');
      if (range) allNetworks.push({ field: base + '.l3.ip', range: range });
      if (port.l3.dhcpEnabled && !(c.dhcpPlan && c.dhcpPlan.enabled === true)) {
        if (!poolValid(port.l3)) error(base + '.l3.dhcpStart', 'محدوده DHCP باید داخل همان Subnet باشد، آدرس Network/Broadcast و IP روتر را شامل نشود و ابتدا از انتها بزرگ‌تر نباشد.');
        if (!/^(?:[1-9]\d*[smhdw])$/.test(port.l3.lease || '')) error(base + '.l3.lease', 'مدت اجاره DHCP معتبر نیست؛ نمونه: 1d یا 12h.');
      }
    });
    if (management.length !== 1) {
      error('bridgePlan.management', 'دقیقاً یک Bridge یا پورت باید به‌عنوان مسیر مدیریت روتر انتخاب شود.');
    } else {
      if (!management[0].enabled) error('bridgePlan.management', 'مسیر مدیریت باید روی یک شبکه دارای IP فعال قرار بگیرد.');
      if (management[0].confirmed !== true) warning('bridgePlan.managementConfirmed', 'مسیر مدیریت انتخاب‌شده را با اتصال واقعی WinBox/SSH تطبیق دهید و تأیید کنید؛ در غیر این صورت ممکن است پس از اعمال کانفیگ دسترسی قطع شود.');
    }
    if (plan.managementConfirmed !== true) warning('bridgePlan.managementSafety', 'پیش از اعمال، Backup بگیرید و در Safe Mode باشید؛ مسیر مدیریت واقعی ممکن است با طرح انتخابی یکسان نباشد.');
    for (var i = 0; i < allNetworks.length; i++) {
      for (var j = i + 1; j < allNetworks.length; j++) {
        if (overlaps(allNetworks[i].range, allNetworks[j].range)) {
          error(allNetworks[j].field, 'این Subnet با شبکه مستقل دیگری هم‌پوشانی دارد (' + allNetworks[i].field + ').');
        }
      }
    }
    if (c.wan && c.wan.connectionMode === 'router' && c.wan.modemIp) {
      var prefix = c.wan.modemPrefix === undefined || c.wan.modemPrefix === null ? 24 : Number(c.wan.modemPrefix);
      var modem = rangeFromCidr(String(c.wan.modemIp) + '/' + prefix);
      allNetworks.forEach(function (network) {
        if (overlaps(network.range, modem)) error(network.field, 'این Subnet با شبکه مودم در حالت Router تداخل دارد.');
      });
    }
    var staticWanCidrs = [];
    if (c.multiWan && c.multiWan.enabled === true) {
      (c.multiWan.connections || []).forEach(function (wan) {
        if (wan && wan.type === 'static' && wan.ip) staticWanCidrs.push(wan.ip);
      });
    } else if (c.wan && c.wan.type === 'static' && c.wan.ip) {
      staticWanCidrs.push(c.wan.ip);
    }
    staticWanCidrs.forEach(function (cidr) {
      var wanRange = rangeFromCidr(cidr);
      allNetworks.forEach(function (network) {
        if (overlaps(network.range, wanRange)) error(network.field, 'این Subnet با شبکه WAN ثابت هم‌پوشانی دارد.');
      });
    });
    warning('bridgePlan.management', 'IP شبکه مدیریت روی خود Bridge قرار می‌گیرد، نه روی پورت عضو آن. برای شبکه مستقل L3، پورت نباید عضو هیچ Bridge دیگری باشد.');
    warning('bridgePlan.apply', 'پیش از اعمال تغییر Bridge، از Backup استفاده کنید، Safe Mode را فعال کنید و دسترسی فیزیکی/کنسول یا مسیر مدیریتی پشتیبان داشته باشید.');
    return issues;
  }
  return {
    defaultPlan: defaultPlan,
    normalizePlan: normalizePlan,
    fromLegacyConfig: fromLegacyConfig,
    getNetworks: getNetworks,
    getLanInterfaces: getLanInterfaces,
    validate: validate,
    rangeFromCidr: rangeFromCidr
  };
});
