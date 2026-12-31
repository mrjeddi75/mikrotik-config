/* hardware-profile.js — shared, editable RouterOS hardware inventory */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory();
  } else {
    root.MikroTikHardwareProfile = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var TYPES = ['ethernet', 'sfp', 'wireless', 'lte'];
  var MODELS = [
    { id: 'custom', name: 'سخت‌افزار دیگر / تعریف دستی', interfaces: [] },
    { id: 'hex-rb750gr3', name: 'MikroTik hEX (RB750Gr3)', interfaces: [
      'ether1','ether2','ether3','ether4','ether5'
    ].map(function (name) { return { name: name, type: 'ethernet' }; }) },
    { id: 'hex-s-rb760igs', name: 'MikroTik hEX S (RB760iGS)', interfaces: [
      'ether1','ether2','ether3','ether4','ether5'
    ].map(function (name) { return { name: name, type: 'ethernet' }; }).concat([
      { name: 'sfp1', type: 'sfp' }
    ]) },
    { id: 'hap-ac2', name: 'MikroTik hAP ac² (RBD52G)', interfaces: [
      'ether1','ether2','ether3','ether4','ether5'
    ].map(function (name) { return { name: name, type: 'ethernet' }; }).concat([
      { name: 'wlan1', type: 'wireless' },
      { name: 'wlan2', type: 'wireless' }
    ]) },
    { id: 'rb4011', name: 'MikroTik RB4011iGS+RM', interfaces: Array.from({ length: 10 }, function (_, i) {
      return { name: 'ether' + (i + 1), type: 'ethernet' };
    }).concat([{ name: 'sfp-sfpplus1', type: 'sfp' }]) },
    { id: 'ccr2004-16g-2splus', name: 'MikroTik CCR2004-16G-2S+', interfaces: Array.from({ length: 16 }, function (_, i) {
      return { name: 'ether' + (i + 1), type: 'ethernet' };
    }).concat([
      { name: 'sfp-sfpplus1', type: 'sfp' },
      { name: 'sfp-sfpplus2', type: 'sfp' }
    ]) }
  ];

  function clone(value) { return JSON.parse(JSON.stringify(value)); }
  function isValidName(name) {
    return typeof name === 'string' && /^[A-Za-z0-9_.-]{1,32}$/.test(name.trim());
  }
  function inferType(name) {
    var value = String(name || '').toLowerCase();
    if (/^(sfp|sfp-sfpplus)/.test(value)) return 'sfp';
    if (/^(wlan|wifi|wifi[0-9])/.test(value)) return 'wireless';
    if (/^(lte|cellular)/.test(value)) return 'lte';
    return 'ethernet';
  }
  function getModels() {
    return MODELS.map(function (model) {
      return { id: model.id, name: model.name, interfaceCount: model.interfaces.length };
    });
  }
  function getModel(id) {
    return MODELS.filter(function (model) { return model.id === id; })[0] || MODELS[0];
  }
  function createProfile(modelId) {
    var model = getModel(modelId || 'custom');
    return {
      modelId: model.id,
      modelName: model.name,
      source: model.id === 'custom' ? 'manual' : 'model',
      confirmed: false,
      interfaces: clone(model.interfaces).map(function (item) {
        return { name: item.name, type: item.type, enabled: true };
      })
    };
  }
  function available(profile, options) {
    var opts = options || {};
    var allowed = Array.isArray(opts.types) ? opts.types : TYPES;
    return (profile && Array.isArray(profile.interfaces) ? profile.interfaces : [])
      .filter(function (item) {
        return item && item.enabled !== false && allowed.indexOf(item.type) !== -1 && isValidName(item.name);
      })
      .map(function (item) { return item.name.trim(); });
  }
  function inferFromConfig(cfg) {
    var names = [];
    function add(name) {
      var value = String(name || '').trim();
      if (!value || !isValidName(value) || /^bridge[0-9]*$/i.test(value) ||
          /^(pppoe|wireguard|vlan|eoip|gre|ipip|ovpn|pptp|l2tp)/i.test(value)) return;
      if (names.indexOf(value) === -1) names.push(value);
    }
    var c = cfg || {};
    add(c.wan && c.wan.interface);
    (c.lan && Array.isArray(c.lan.ports) ? c.lan.ports : []).forEach(add);
    (Array.isArray(c.ports) ? c.ports : []).forEach(function (item) { add(item && item.interface); });
    if (c.scenario === 'hotspot' || (c.features && c.features.hotspot === true)) {
      add(c.hotspot && c.hotspot.interface);
    }
    (c.multiWan && c.multiWan.enabled === true && Array.isArray(c.multiWan.connections) ? c.multiWan.connections : []).forEach(function (wan) {
      add(wan && wan.interface);
    });
    return {
      modelId: 'imported',
      modelName: names.length ? 'اینترفیس‌های استخراج‌شده از پروژه (نیازمند تأیید)' : 'پروفایل دستی (نیازمند تعریف)',
      source: 'imported',
      confirmed: false,
      interfaces: names.map(function (name) {
        return { name: name, type: inferType(name), enabled: true };
      })
    };
  }
  function validateProfile(profile) {
    var issues = [];
    function error(field, message) { issues.push({ level: 'error', field: field, message: message }); }
    if (!profile || typeof profile !== 'object') {
      error('hardware', 'پروفایل سخت‌افزار روتر تعریف نشده است.');
      return issues;
    }
    if (profile.confirmed !== true) {
      error('hardware.confirmed', 'فهرست اینترفیس‌ها هنوز توسط شما با سخت‌افزار واقعی تطبیق و تأیید نشده است.');
    }
    if (!Array.isArray(profile.interfaces) || profile.interfaces.length === 0) {
      error('hardware.interfaces', 'حداقل یک اینترفیس واقعی به پروفایل سخت‌افزار اضافه کنید.');
      return issues;
    }
    var seen = Object.create(null);
    profile.interfaces.forEach(function (item, index) {
      var name = String(item && item.name || '').trim();
      var type = item && item.type;
      if (!isValidName(name)) {
        error('hardware.interfaces.' + index + '.name', 'نام اینترفیس نامعتبر است؛ فقط حروف لاتین، عدد، نقطه، خط تیره و زیرخط تا ۳۲ نویسه مجاز است.');
      } else {
        var key = name.toLowerCase();
        if (seen[key]) error('hardware.interfaces.' + index + '.name', 'نام اینترفیس تکراری است: ' + name);
        seen[key] = true;
      }
      if (TYPES.indexOf(type) === -1) {
        error('hardware.interfaces.' + index + '.type', 'نوع اینترفیس باید Ethernet، SFP/SFP+، Wireless یا LTE باشد.');
      }
    });
    if (available(profile).length === 0) {
      error('hardware.interfaces', 'هیچ اینترفیس فعال و قابل استفاده‌ای در پروفایل وجود ندارد.');
    }
    return issues;
  }
  function validateConfig(cfg) {
    var c = cfg || {};
    var profile = c.hardware;
    var issues = validateProfile(profile);
    if (!profile || !Array.isArray(profile.interfaces)) return issues;
    var enabled = available(profile);
    var multiConnections = c.multiWan && c.multiWan.enabled === true && Array.isArray(c.multiWan.connections)
      ? c.multiWan.connections : [];
    var wanInterfaces = [];
    function addWan(name) {
      var value = String(name || '').trim();
      if (value && wanInterfaces.indexOf(value) === -1) wanInterfaces.push(value);
    }
    addWan(c.wan && c.wan.interface);
    multiConnections.forEach(function (wan) { addWan(wan && wan.interface); });
    function check(name, field, optional, allowedTypes) {
      var value = String(name || '').trim();
      var validNames = allowedTypes ? available(profile, { types: allowedTypes }) : enabled;
      if (!value && optional) return;
      if (!value || validNames.indexOf(value) === -1) {
        issues.push({
          level: 'error',
          field: field,
          message: 'اینترفیس «' + (value || 'انتخاب‌نشده') + '» در پروفایل سخت‌افزار فعال نیست؛ نام یا وضعیت پورت را اصلاح کنید.'
        });
      }
    }
    function checkLanRole(name, field) {
      var value = String(name || '').trim();
      check(value, field, false, ['ethernet', 'sfp', 'wireless']);
      if (value && wanInterfaces.indexOf(value) !== -1) {
        issues.push({
          level: 'error',
          field: field,
          message: 'اینترفیس «' + value + '» هم‌زمان به‌عنوان WAN و LAN/VLAN انتخاب شده است؛ هر پورت فیزیکی فقط یک نقش داشته باشد.'
        });
      }
    }
    check(c.wan && c.wan.interface, 'wan.interface', false);
    var basicScenario = !c.scenario || c.scenario === 'basic' || c.scenario === 'beginner';
    if (basicScenario && !(c.bridgePlan && c.bridgePlan.enabled === true)) {
      (c.lan && Array.isArray(c.lan.ports) ? c.lan.ports : []).forEach(function (name, index) {
        checkLanRole(name, 'lan.ports.' + index);
      });
    }
    if (c.scenario === 'vlan' || c.scenario === 'vlan-guest' || !c.scenario) {
      (Array.isArray(c.ports) ? c.ports : []).forEach(function (item, index) {
        checkLanRole(item && item.interface, 'ports.' + index + '.interface');
      });
    }
    multiConnections.forEach(function (wan, index) {
      check(wan && wan.interface, 'multiWan.connections.' + index + '.interface', false);
    });
    var hotspotEnabled = c.scenario === 'hotspot' || !!(c.features && c.features.hotspot);
    var hotspotInterface = hotspotEnabled ? String(c.hotspot && c.hotspot.interface || '').trim() : '';
    if (hotspotInterface && !/^(bridge|vlan|pppoe|wireguard|eoip|gre|ipip|ovpn|pptp|l2tp)[A-Za-z0-9_.-]*$/i.test(hotspotInterface)) {
      check(hotspotInterface, 'hotspot.interface', true, ['ethernet', 'sfp', 'wireless']);
      if (wanInterfaces.indexOf(hotspotInterface) !== -1) {
        issues.push({ level: 'error', field: 'hotspot.interface', message: 'اینترفیس Hotspot نمی‌تواند همان پورت فیزیکی WAN باشد.' });
      }
    }
    return issues;
  }

  return {
    TYPES: TYPES.slice(),
    getModels: getModels,
    getModel: function (id) { return clone(getModel(id)); },
    createProfile: createProfile,
    available: available,
    inferFromConfig: inferFromConfig,
    inferType: inferType,
    isValidName: isValidName,
    validateProfile: validateProfile,
    validateConfig: validateConfig,
    clone: clone
  };
});
