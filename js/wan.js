/*
 * wan.js — shared WAN decision, validation and RouterOS command primitives.
 * No DOM, network access, credential collection or router execution.
 */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory(require('./hardware-profile.js'));
  } else {
    root.MikroTikWan = factory(root.MikroTikHardwareProfile);
  }
})(typeof self !== 'undefined' ? self : this, function (HardwareProfile) {
  'use strict';
  var DEFAULTS = {
    medium: 'ethernet', routeDistance: 1, lastBridgeType: 'dhcp',
    vlan: { enabled: false, id: 100, name: 'wan-vlan' },
    lte: { apn: '', allowRoaming: false, useNetworkApn: true },
    wireless: { driver: 'legacy', ssid: '', security: 'wpa2-psk' }
  };
  function clone(value) { return JSON.parse(JSON.stringify(value)); }
  function isValidName(value) { return typeof value === 'string' && /^[A-Za-z0-9_.-]{1,32}$/.test(value); }
  function quote(value) {
    return '"' + String(value === undefined || value === null ? '' : value)
      .replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\$/g, '\\$').replace(/[\r\n]/g, ' ') + '"';
  }
  function normalized(wan) {
    var w = Object.assign({}, clone(wan || {}));
    w.vlan = Object.assign({}, clone(DEFAULTS.vlan), w.vlan || {});
    w.lte = Object.assign({}, clone(DEFAULTS.lte), w.lte || {});
    w.wireless = Object.assign({}, clone(DEFAULTS.wireless), w.wireless || {});
    w.medium = w.medium || 'ethernet';
    if (w.usePeerDns === undefined) w.usePeerDns = true;
    w.routeDistance = w.routeDistance === undefined || w.routeDistance === '' ? 1 : Number(w.routeDistance);
    return w;
  }
  function inferMedium(wan, hardware) {
    var w = wan || {}, iface = String(w.interface || '').trim();
    var found = hardware && Array.isArray(hardware.interfaces)
      ? hardware.interfaces.filter(function (item) { return item && String(item.name || '').trim() === iface; })[0] : null;
    if (found && found.type === 'lte') return 'lte';
    if (found && found.type === 'wireless') return 'wireless';
    if (found && (found.type === 'ethernet' || found.type === 'sfp')) return 'ethernet';
    return w.medium || 'ethernet';
  }
  function vlanEnabled(w) { return !!(w && w.vlan && w.vlan.enabled === true); }
  function interfaceName(cfg) {
    var w = normalized(cfg && cfg.wan);
    if (w.type === 'pppoe') return 'pppoe-out1';
    if (vlanEnabled(w)) return w.vlan.name;
    return w.name;
  }
  function validate(cfg) {
    var raw = cfg && cfg.wan, w = normalized(raw), issues = [];
    function error(field, message) { issues.push({ level: 'error', field: field, message: message }); }
    function warning(field, message) { issues.push({ level: 'warning', field: field, message: message }); }
    if (!raw) return [{ level: 'error', field: 'wan', message: 'تنظیمات WAN ثبت نشده است.' }];
    if (w.connectionMode === 'unknown') error('wan.connectionMode', 'حالت مودم مشخص نیست؛ پیش از تولید خروجی، Router یا Bridge را تعیین کنید.');
    if (['router', 'bridge'].indexOf(w.connectionMode || 'router') === -1) error('wan.connectionMode', 'حالت مودم باید Router یا Bridge باشد.');
    if (['dhcp', 'pppoe', 'static', 'unknown'].indexOf(w.type) === -1) error('wan.type', 'نوع اتصال WAN پشتیبانی نمی‌شود.');
    if (w.type === 'unknown') error('wan.type', 'روش دریافت IP هنوز مشخص نیست؛ DHCP، PPPoE یا Static را انتخاب کنید یا راهنمای تشخیص را دنبال کنید.');
    if (!isValidName(String(w.interface || ''))) error('wan.interface', 'اینترفیس فیزیکی WAN را از پروفایل سخت‌افزار انتخاب کنید.');
    if (!isValidName(String(w.name || ''))) error('wan.name', 'نام منطقی WAN باید ۱ تا ۳۲ نویسه لاتین معتبر داشته باشد.');
    if (!Number.isInteger(w.routeDistance) || w.routeDistance < 1 || w.routeDistance > 255) error('wan.routeDistance', 'فاصله مسیر پیش‌فرض باید عددی صحیح بین 1 تا 255 باشد.');
    var medium = inferMedium(w, cfg.hardware);
    if (['ethernet', 'lte', 'wireless'].indexOf(medium) === -1) error('wan.medium', 'نوع رابط WAN پشتیبانی نمی‌شود.');
    if (cfg.hardware && cfg.hardware.confirmed === true && Array.isArray(cfg.hardware.interfaces)) {
      var physical = cfg.hardware.interfaces.filter(function (item) {
        return item && String(item.name || '').trim() === String(w.interface || '').trim() && item.enabled !== false;
      })[0];
      if (!physical) error('wan.interface', 'اینترفیس انتخاب‌شده در پروفایل سخت‌افزار فعال وجود ندارد.');
      else {
        var detected = physical.type === 'lte' ? 'lte' : physical.type === 'wireless' ? 'wireless' : 'ethernet';
        if (raw.medium && raw.medium !== detected) error('wan.medium', 'نوع رابط WAN با نوع ثبت‌شده در پروفایل سخت‌افزار هماهنگ نیست.');
      }
    }
    if (medium !== 'ethernet' && w.connectionMode === 'router') error('wan.connectionMode', 'برای LTE یا Wireless، حالت مودم Router قابل استفاده نیست؛ حالت Bridge/اتصال مستقیم را انتخاب کنید.');
    if (w.connectionMode === 'router' && w.type !== 'dhcp') error('wan.type', 'وقتی مودم بالادست در حالت Router است، MikroTik باید IP را با DHCP دریافت کند.');
    if (vlanEnabled(w)) {
      if (medium !== 'ethernet') error('wan.vlan.enabled', 'WAN مبتنی بر VLAN فقط روی Ethernet یا SFP پشتیبانی می‌شود.');
      if (!Number.isInteger(Number(w.vlan.id)) || Number(w.vlan.id) < 2 || Number(w.vlan.id) > 4094) error('wan.vlan.id', 'شناسه VLAN برای WAN باید عددی بین 2 تا 4094 باشد.');
      if (!isValidName(String(w.vlan.name || ''))) error('wan.vlan.name', 'نام Interface مربوط به WAN VLAN نامعتبر است.');
      if (w.vlan.name === w.name || w.vlan.name === w.interface) error('wan.vlan.name', 'نام Interface مربوط به WAN VLAN باید با پورت پایه و نام منطقی WAN متفاوت باشد.');
    }
    if (medium === 'lte') {
      if (w.type !== 'dhcp') error('wan.type', 'رابط LTE آدرس و مسیر را از پروفایل APN می‌گیرد؛ نوع اتصال آن باید DHCP/خودکار باشد.');
      var apn = String(w.lte.apn || '').trim();
      if (apn && !/^[A-Za-z0-9._-]{1,100}$/.test(apn)) error('wan.lte.apn', 'APN فقط می‌تواند شامل حروف لاتین، عدد، نقطه، خط تیره و زیرخط باشد.');
      if (!apn && !(w.lte.useNetworkApn === true && String(cfg.routerosVersion) === '7')) error('wan.lte.apn', 'برای LTE، APN اپراتور را وارد کنید؛ در RouterOS v7 می‌توانید APN شبکه را خودکار دریافت کنید.');
      if (typeof w.lte.allowRoaming !== 'boolean') error('wan.lte.allowRoaming', 'وضعیت رومینگ LTE باید روشن یا خاموش باشد.');
      if (w.lte.useNetworkApn === true && String(cfg.routerosVersion) !== '7') error('wan.lte.useNetworkApn', 'دریافت خودکار APN شبکه در این Wizard فقط برای RouterOS v7 ارائه می‌شود؛ APN را دستی وارد کنید.');
    }
    if (medium === 'wireless') {
      var radio = w.wireless;
      if (!String(radio.ssid || '').trim() || String(radio.ssid).length > 32) error('wan.wireless.ssid', 'نام شبکه Wi‑Fi (SSID) را وارد کنید؛ حداکثر طول آن 32 نویسه است.');
      if (['legacy', 'wifi'].indexOf(radio.driver) === -1) error('wan.wireless.driver', 'نوع زیرسیستم Wireless نامعتبر است.');
      if (radio.driver === 'wifi' && String(cfg.routerosVersion) !== '7') error('wan.wireless.driver', 'زیرسیستم جدید /interface wifi فقط در RouterOS v7 پشتیبانی می‌شود.');
      if (radio.security !== 'wpa2-psk') error('wan.wireless.security', 'در این نسخه فقط WPA2-PSK پشتیبانی می‌شود؛ شبکه Open به تنظیمات امنیتی اختصاصی نیاز دارد.');
      warning('wan.wireless.security', 'رمز شبکه Wi‑Fi در ابزار دریافت یا ذخیره نمی‌شود؛ پیش از اجرا، جای‌نگهدار رمز را در فایل محلی جایگزین کنید.');
    }
    if (w.type === 'pppoe') {
      if (!w.pppoeUser || !/^[A-Za-z0-9._@:+-]{1,128}$/.test(String(w.pppoeUser).trim())) error('wan.pppoeUser', 'نام کاربری PPPoE خالی یا نامعتبر است؛ رمز عبور را در این ابزار وارد نکنید.');
      if (w.pppoeService && !/^[A-Za-z0-9._@:+-]{1,64}$/.test(String(w.pppoeService).trim())) error('wan.pppoeService', 'نام سرویس PPPoE دارای نویسه غیرمجاز است.');
    }
    if (w.type === 'static' && medium === 'lte') error('wan.type', 'Static IP در مسیر LTE این Wizard پیاده‌سازی نشده است؛ DHCP/APN را انتخاب کنید.');
    if (w.usePeerDns !== true && w.usePeerDns !== false) error('wan.usePeerDns', 'انتخاب دریافت DNS از اپراتور نامعتبر است.');
    return issues;
  }
  function setupLines(cfg) {
    var w = normalized(cfg.wan), version = String(cfg.routerosVersion || '7');
    var lines = [], medium = inferMedium(w, cfg.hardware), base = w.name, l3 = w.name;
    var peerDns = w.usePeerDns === false ? 'no' : 'yes', distance = w.routeDistance;
    lines.push('# --- WAN: لایه فیزیکی و دسترسی اینترنت ---');
    lines.push('# رابط فیزیکی انتخاب‌شده: ' + w.interface + ' (' + medium + ')');
    if (medium === 'ethernet') {
      if (w.interface !== w.name) lines.push('/interface set [find name=' + w.interface + '] name=' + w.name);
    } else if (medium === 'lte') {
      if (w.interface !== w.name) lines.push('/interface lte set [find name=' + w.interface + '] name=' + w.name);
    } else if (medium === 'wireless') {
      var radioMenu = w.wireless.driver === 'wifi' ? '/interface wifi' : '/interface wireless';
      if (w.interface !== w.name) lines.push(radioMenu + ' set [find name=' + w.interface + '] name=' + w.name);
      if (w.wireless.driver === 'legacy') {
        if (w.wireless.security === 'wpa2-psk') {
          lines.push('/interface wireless security-profiles add name=wan-upstream-sec mode=dynamic-keys authentication-types=wpa2-psk wpa2-pre-shared-key=' + quote('REPLACE_WIFI_PASSPHRASE'));
          lines.push('/interface wireless set [find name=' + w.name + '] mode=station ssid=' + quote(w.wireless.ssid) + ' security-profile=wan-upstream-sec disabled=no');
        } else {
          lines.push('/interface wireless set [find name=' + w.name + '] mode=station ssid=' + quote(w.wireless.ssid) + ' security-profile=default disabled=no');
        }
      } else {
        var wifiAuth = w.wireless.security === 'wpa2-psk' ? ' security.authentication-types=wpa2-psk .passphrase=' + quote('REPLACE_WIFI_PASSPHRASE') : '';
        lines.push('/interface wifi set [find name=' + w.name + '] configuration.mode=station .ssid=' + quote(w.wireless.ssid) + wifiAuth + ' disabled=no');
      }
      lines.push('# رمز Wi‑Fi در این ابزار ذخیره نشده است؛ پیش از اجرا، REPLACE_WIFI_PASSPHRASE را فقط در فایل محلی جایگزین کنید.');
    }
    if (medium === 'lte') {
      var apnProfile = 'wan-apn-profile';
      var apnParams = w.lte.apn ? ' apn=' + quote(w.lte.apn) : '';
      var networkApn = !w.lte.apn && w.lte.useNetworkApn === true && version === '7' ? ' use-network-apn=yes' : '';
      lines.push('/interface lte apn add name=' + apnProfile + apnParams + networkApn +
        ' add-default-route=yes default-route-distance=' + distance + ' use-peer-dns=' + peerDns);
      lines.push('/interface lte set [find name=' + w.name + '] apn-profiles=' + apnProfile + ' allow-roaming=' + (w.lte.allowRoaming ? 'yes' : 'no'));
      lines.push('# LTE از APN آدرس، DNS و مسیر پیش‌فرض را دریافت می‌کند؛ DHCP Client جداگانه اضافه نمی‌شود.');
      return lines;
    }
    if (vlanEnabled(w)) {
      l3 = w.vlan.name;
      lines.push('/interface vlan add name=' + l3 + ' vlan-id=' + Number(w.vlan.id) + ' interface=' + base + ' disabled=no comment=' + quote('WAN VLAN'));
    }
    if (w.type === 'dhcp') {
      lines.push('/ip dhcp-client add interface=' + l3 + ' disabled=no use-peer-dns=' + peerDns +
        ' add-default-route=yes default-route-distance=' + distance + ' comment=' + quote('WAN DHCP Client'));
    } else if (w.type === 'pppoe') {
      var service = w.pppoeService ? ' service-name=' + quote(w.pppoeService) : '';
      lines.push('/interface pppoe-client add name=pppoe-out1 interface=' + l3 + ' user=' + quote(w.pppoeUser) + service +
        ' add-default-route=yes default-route-distance=' + distance + ' use-peer-dns=' + peerDns +
        ' disabled=no comment=' + quote('WAN PPPoE Client'));
      lines.push('# رمز PPPoE را فقط پس از تولید، در WinBox وارد کنید؛ این ابزار رمز دریافت یا ذخیره نمی‌کند.');
    } else if (w.type === 'static') {
      lines.push('/ip address add address=' + w.ip + ' interface=' + l3 + ' comment=' + quote('WAN Static Address'));
      lines.push('/ip route add dst-address=0.0.0.0/0 gateway=' + w.gateway + ' distance=' + distance + ' comment=' + quote('WAN Default Route'));
    }
    return lines;
  }
  function rollbackLines(cfg) {
    var w = normalized(cfg.wan), medium = inferMedium(w, cfg.hardware);
    var lines = [
      '# Rollback فقط منابع ساخته‌شده در بخش WAN را هدف می‌گیرد.',
      '# پیش از اجرا از Backup استفاده کنید و این فایل را فقط روی همان روتر اجرا کنید.'
    ];
    if (medium === 'lte') {
      lines.push('/interface lte set [find name=' + w.name + '] apn-profiles=default');
      lines.push('# پروفایل wan-apn-profile را فقط پس از بررسی دستی حذف کنید؛ ممکن است پیش از این وجود داشته باشد.');
    } else {
      if (w.type === 'dhcp') lines.push('/ip dhcp-client remove [find where comment=' + quote('WAN DHCP Client') + ']');
      if (w.type === 'pppoe') lines.push('/interface pppoe-client remove [find where comment=' + quote('WAN PPPoE Client') + ']');
      if (w.type === 'static') {
        lines.push('/ip address remove [find where comment=' + quote('WAN Static Address') + ']');
        lines.push('/ip route remove [find where comment=' + quote('WAN Default Route') + ']');
      }
      if (vlanEnabled(w)) lines.push('/interface vlan remove [find where name=' + w.vlan.name + ']');
    }
    if (medium === 'wireless' && w.wireless.driver === 'legacy' && w.wireless.security === 'wpa2-psk') {
      lines.push('/interface wireless security-profiles remove [find where name=wan-upstream-sec]');
      lines.push('# تنظیمات قبلی رادیو را از Backup بازیابی کنید؛ Rollback نمی‌تواند SSID/امنیت قبلی ناشناخته را حدس بزند.');
    }
    if (w.interface !== w.name) {
      var menu = medium === 'lte' ? '/interface lte' : medium === 'wireless'
        ? (w.wireless.driver === 'wifi' ? '/interface wifi' : '/interface wireless') : '/interface';
      lines.push(menu + ' set [find name=' + w.name + '] name=' + w.interface);
    }
    return lines;
  }
  function troubleshootingLines(cfg) {
    var w = normalized(cfg.wan), medium = inferMedium(w, cfg.hardware), l3 = interfaceName(cfg);
    var lines = [
      '# 1) وضعیت فیزیکی و Interface را بررسی کنید:',
      '/interface print detail where name=' + w.name
    ];
    if (medium === 'lte') lines.push('/interface lte monitor [find name=' + w.name + '] once');
    if (medium === 'wireless') lines.push(w.wireless.driver === 'wifi' ? '/interface wifi registration-table print' : '/interface wireless registration-table print');
    if (w.type === 'dhcp' && medium !== 'lte') lines.push('/ip dhcp-client print detail where interface=' + (vlanEnabled(w) ? w.vlan.name : w.name));
    if (w.type === 'pppoe') lines.push('/interface pppoe-client monitor [find name=pppoe-out1] once');
    lines.push('/ip address print detail where interface=' + l3);
    lines.push('/ip route print detail where dst-address=0.0.0.0/0');
    lines.push('/ip dns print');
    lines.push('/ping 1.1.1.1 count=4');
    lines.push('/ping one.one.one.one count=4');
    lines.push('/log print where message~"lte|ppp|dhcp|wireless|wifi"');
    lines.push('# اگر Ping IP موفق و Ping دامنه ناموفق است، DNS و use-peer-dns را بررسی کنید.');
    return lines;
  }
  return {
    DEFAULTS: clone(DEFAULTS), clone: clone, normalize: normalized, inferMedium: inferMedium,
    interfaceName: interfaceName, outputInterface: interfaceName, validate: validate,
    setupLines: setupLines, rollbackLines: rollbackLines,
    troubleshootingLines: troubleshootingLines, isValidName: isValidName
  };
});
