/*
 * validation.js — منطق خالص اعتبارسنجی (بدون وابستگی به DOM)
 * Pure validation logic for mikrotik-config. Runs in browser AND node.
 * هیچ وابستگی به رابط کاربری ندارد تا قابل تست واحد باشد.
 */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory(require('./hardware-profile.js'), require('./project-model.js'), require('./wan.js'), require('./bridge.js'));
  } else {
    root.MikroTikValidation = factory(root.MikroTikHardwareProfile, root.MikroTikProjectModel, root.MikroTikWan, root.MikroTikBridge);
  }
})(typeof self !== 'undefined' ? self : this, function (HardwareProfile, ProjectModel, Wan, Bridge) {
  'use strict';

  /* ----------------------------- IPv4 / CIDR ----------------------------- */

  function isValidIPv4(ip) {
    if (typeof ip !== 'string') return false;
    var s = ip.trim();
    if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(s)) return false;
    var parts = s.split('.');
    for (var i = 0; i < 4; i++) {
      var n = Number(parts[i]);
      if (!Number.isInteger(n) || n < 0 || n > 255) return false;
      // جلوگیری از اشکال‌هایی مثل 01.02.03.04 نسبت به تفسیرهای متفاوت
      if (parts[i].length > 1 && parts[i][0] === '0') return false;
    }
    return true;
  }

  function ipToInt(ip) {
    if (!isValidIPv4(ip)) return null;
    var p = ip.trim().split('.').map(Number);
    return (((p[0] << 24) >>> 0) + (p[1] << 16) + (p[2] << 8) + p[3]) >>> 0;
  }

  function intToIp(n) {
    if (typeof n !== 'number' || !Number.isFinite(n)) return null;
    n = n >>> 0;
    return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
  }

  function isValidPrefix(p) {
    var n = typeof p === 'string' && /^\d{1,2}$/.test(p.trim()) ? Number(p.trim()) : p;
    return Number.isInteger(n) && n >= 0 && n <= 32;
  }

  function prefixToMask(prefix) {
    if (!isValidPrefix(prefix)) return null;
    var p = Number(prefix);
    var mask = p === 0 ? 0 : (0xFFFFFFFF << (32 - p)) >>> 0;
    return intToIp(mask);
  }

  /**
   * parseCIDR('192.168.1.0/24') ->
   *   { input, ip, prefix, mask, network, broadcast, firstHost, lastHost }
   * آدرس‌هایی مثل 192.168.1.7/24 هم پذیرفته و به شبکه نرمال می‌شوند.
   */
  function parseCIDR(cidr) {
    if (typeof cidr !== 'string') return null;
    var s = cidr.trim();
    var m = s.match(/^(\d{1,3}(?:\.\d{1,3}){3})\/(\d{1,2})$/);
    if (!m) return null;
    if (!isValidIPv4(m[1]) || !isValidPrefix(m[2])) return null;
    var prefix = Number(m[2]);
    var ipInt = ipToInt(m[1]);
    var mask = prefix === 0 ? 0 : (0xFFFFFFFF << (32 - prefix)) >>> 0;
    var network = (ipInt & mask) >>> 0;
    var broadcast = (network | (~mask >>> 0)) >>> 0;
    return {
      input: s,
      ip: m[1],
      prefix: prefix,
      mask: prefixToMask(prefix),
      network: intToIp(network),
      broadcast: intToIp(broadcast),
      networkInt: network,
      broadcastInt: broadcast,
      firstHost: intToIp(network + 1),
      lastHost: intToIp(broadcast - 1),
    };
  }

  function isValidCIDR(cidr) {
    return parseCIDR(cidr) !== null;
  }

  function cidrContainsIp(cidr, ip) {
    var c = parseCIDR(cidr);
    var n = ipToInt(ip);
    if (!c || n === null) return false;
    return n >= c.networkInt && n <= c.broadcastInt;
  }

  function isNetworkOrBroadcast(cidr, ip) {
    var c = parseCIDR(cidr);
    var n = ipToInt(ip);
    if (!c || n === null) return false;
    return n === c.networkInt || n === c.broadcastInt;
  }

  function isValidVlanId(id) {
    var n = typeof id === 'string' && /^\d{1,4}$/.test(id.trim()) ? Number(id.trim()) : id;
    return Number.isInteger(n) && n >= 1 && n <= 4094;
  }

  var IFACE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,30}$/;

  function isValidInterfaceName(name) {
    return typeof name === 'string' && IFACE_RE.test(name.trim());
  }

  var LEASE_RE = /^\d+([smhdw])?$/i;

  function isValidLeaseTime(lease) {
    return typeof lease === 'string' && LEASE_RE.test(lease.trim());
  }

  var RATE_RE = /^\d+([kKmMgG])?(\/\d+([kKmMgG])?)?$/;

  function isValidRateLimit(rl) {
    if (rl === '' || rl === null || rl === undefined) return true; // خالی = بدون محدودیت
    return typeof rl === 'string' && RATE_RE.test(rl.trim());
  }

  /* --------------------------- همپوشانی رنج‌ها ---------------------------- */

  /** رنج {startIp, endIp} با رنج دیگر همپوشانی دارد؟ */
  function rangesOverlap(a, b) {
    var s1 = ipToInt(a.startIp), e1 = ipToInt(a.endIp);
    var s2 = ipToInt(b.startIp), e2 = ipToInt(b.endIp);
    if (s1 === null || e1 === null || s2 === null || e2 === null) return false;
    if (s1 > e1) { var t = s1; s1 = e1; e1 = t; }
    if (s2 > e2) { var t2 = s2; s2 = e2; e2 = t2; }
    return s1 <= e2 && s2 <= e1;
  }

  /** آیا ip داخل رنج [startIp, endIp] است؟ */
  function ipInRange(startIp, endIp, ip) {
    var s = ipToInt(startIp), e = ipToInt(endIp), n = ipToInt(ip);
    if (s === null || e === null || n === null) return false;
    if (s > e) { var t = s; s = e; e = t; }
    return n >= s && n <= e;
  }

  /** آیا رنج کاملاً داخل زیرشبکه است؟ */
  function rangeInsideCIDR(range, cidr) {
    var c = parseCIDR(cidr);
    if (!c) return false;
    var s = ipToInt(range.startIp), e = ipToInt(range.endIp);
    if (s === null || e === null) return false;
    if (s > e) { var t = s; s = e; e = t; }
    return s >= c.networkInt && e <= c.broadcastInt;
  }

  /** آیا دو زیرشبکه CIDR همپوشانی دارند (شامل یکسان بودن)؟ */
  function cidrsOverlap(cidrA, cidrB) {
    var a = parseCIDR(cidrA), b = parseCIDR(cidrB);
    if (!a || !b) return false;
    return a.networkInt <= b.broadcastInt && b.networkInt <= a.broadcastInt;
  }

  /* ------------------------------ سازنده‌ی خطا ---------------------------- */

  function issue(level, field, message) {
    return { level: level, field: field, message: message };
  }

  function err(field, message) { return issue('error', field, message); }
  function warn(field, message) { return issue('warning', field, message); }

  /* ------------------------- بررسی تناقض پورت‌ها -------------------------- */

  /**
   * ports: [{ interface, isTrunk, isAccess, tagged: [vlanId], untagged: vlanId|null }]
   * vlans: [{ id, name, ... }]
   * خطاها/هشدارهای: نقش دوگانه، tagged+untagged در یک VLAN، VLAN ناموجود، ...
   */
  function checkPortConflicts(ports, vlans) {
    var out = [];
    var vl = Array.isArray(vlans) ? vlans : [];
    var ids = {};
    vl.forEach(function (v) {
      if (v && isValidVlanId(v.id)) ids[Number(v.id)] = true;
    });

    if (!Array.isArray(ports) || ports.length === 0) {
      out.push(err('ports', 'هیچ پورتی انتخاب نشده است؛ دست‌کم یک پورت لازم است.'));
      return out;
    }

    var seen = {};
    ports.forEach(function (p, idx) {
      var name = (p && p.interface ? String(p.interface).trim() : '');
      var label = name || ('پورت #' + (idx + 1));

      if (!isValidInterfaceName(name)) {
        out.push(err('ports', 'نام اینترفیس «' + label + '» نامعتبر است (حروف لاتین، عدد، نقطه، خط‌تیره/زیرخط؛ بدون فاصله).'));
      }
      if (name) {
        if (seen[name]) {
          out.push(err('ports', 'اینترفیس «' + name + '» چند بار تعریف شده است؛ هر پورت فقط یک ردیف باید داشته باشد.'));
        }
        seen[name] = true;
      }

      var tagged = Array.isArray(p && p.tagged) ? p.tagged.map(Number) : [];
      var untagged = (p && p.untagged !== null && p.untagged !== undefined && p.untagged !== '') ? Number(p.untagged) : null;

      // نقش دوگانه: هم trunk و هم دسترسی
      if (p && p.isTrunk && p.isAccess) {
        out.push(err('ports', 'پورت «' + label + '» هم‌زمان به‌عنوان Trunk و پورت دسترسی انتخاب شده است؛ فقط یک نقش مجاز است.'));
      }

      if (p && p.isTrunk && tagged.length === 0) {
        out.push(err('ports', 'پورت Trunk «' + label + '» باید دست‌کم یک VLAN در فهرست Tagged داشته باشد.'));
      }
      if (p && p.isAccess && untagged === null) {
        out.push(err('ports', 'پورت Access «' + label + '» باید یک VLAN بومی (PVID/untagged) داشته باشد.'));
      }
      if (p && !p.isTrunk && !p.isAccess && (tagged.length > 0 || untagged !== null)) {
        out.push(err('ports', 'برای پورت «' + label + '» نقش Trunk یا Access را مشخص کنید؛ پورت بدون نقش قابل تولید نیست.'));
      }
      var taggedSeen = {};
      tagged.forEach(function (vid) {
        if (taggedSeen[vid]) out.push(err('ports', 'VLAN ' + vid + ' در فهرست Tagged پورت «' + label + '» تکرار شده است.'));
        taggedSeen[vid] = true;
      });

      // هم tagged و هم untagged در یک VLAN
      tagged.forEach(function (vid) {
        if (untagged !== null && vid === untagged) {
          out.push(err('ports', 'پورت «' + label + '» در VLAN ' + vid + ' هم‌زمان tagged و untagged انتخاب شده است.'));
        }
        if (!ids[vid]) {
          out.push(err('ports', 'پورت «' + label + '» به VLAN ' + vid + ' اشاره دارد که تعریف نشده است.'));
        }
      });

      // untagged باید VLAN تعریف‌شده باشد
      if (untagged !== null) {
        if (!isValidVlanId(untagged)) {
          out.push(err('ports', 'VLAN untagged پورت «' + label + '» نامعتبر است.'));
        } else if (!ids[untagged]) {
          out.push(err('ports', 'پورت «' + label + '» به‌صورت untagged به VLAN ' + untagged + ' وصل است که تعریف نشده است.'));
        }
        if (p && p.isTrunk) {
          out.push(warn('ports', 'پورت Trunk «' + label + '» دارای Native VLAN است؛ PVID و عضویت untagged در جدول VLAN ساخته می‌شود.'));
        }
      }

      // پورت دسترسی با tagged اضافه (hybrid)
      if (p && p.isAccess && tagged.length > 0) {
        out.push(warn('ports', 'پورت دسترسی «' + label + '» علاوه بر VLAN بومی، VLAN تگ‌دار هم حمل می‌کند (حالت ترکیبی)؛ مطمئن شوید این قصد شماست.'));
      }

      // پورت بدون نقش مشخص
      if (p && !p.isTrunk && !p.isAccess && untagged === null && tagged.length === 0) {
        out.push(warn('ports', 'پورت «' + label + '» نقش مشخصی (Trunk/دسترسی) ندارد و در پیکربندی VLAN بریج استفاده نمی‌شود.'));
      }
    });

    // دست‌کم یک پورت باید عضو واقعی باشد
    var useful = ports.some(function (p) {
      return p && (p.isTrunk || p.isAccess || (Array.isArray(p.tagged) && p.tagged.length > 0) || (p.untagged !== null && p.untagged !== undefined && p.untagged !== ''));
    });
    if (!useful) {
      out.push(err('ports', 'هیچ پورتی نقش Trunk یا دسترسی ندارد؛ پیکربندی VLAN بدون پورت عضو ساخته نمی‌شود.'));
    }

    return out;
  }

  /* ----------------------- بررسی تکرار/همپوشانی subnet -------------------- */

  /**
   * subnets: [{ key, cidr, label }] — key برای شناسایی فیلد در خطاها
   */
  function checkSubnetConflicts(subnets) {
    var out = [];
    var list = Array.isArray(subnets) ? subnets : [];
    var parsed = [];
    list.forEach(function (s) {
      var p = parseCIDR(s.cidr);
      if (!p) {
        if (String(s.cidr || '').trim() !== '') {
          out.push(err(s.key, 'زیرشبکه‌ی «' + (s.label || s.key) + '» (' + s.cidr + ') نامعتبر است. نمونه‌ی معتبر: 192.168.10.0/24'));
        } else {
          out.push(err(s.key, 'زیرشبکه‌ی «' + (s.label || s.key) + '» خالی است.'));
        }
        return;
      }
      parsed.push({ key: s.key, label: s.label || s.key, p: p });
    });

    for (var i = 0; i < parsed.length; i++) {
      for (var j = i + 1; j < parsed.length; j++) {
        var a = parsed[i], b = parsed[j];
        if (cidrsOverlap(a.p.input, b.p.input)) {
          var same = a.p.networkInt === b.p.networkInt && a.p.prefix === b.p.prefix;
          out.push(err(
            b.key,
            same
              ? 'زیرشبکه‌ی «' + b.label + '» با «' + a.label + '» تکراری است (' + a.p.network + '/' + a.p.prefix + ').'
              : 'زیرشبکه‌ی «' + b.label + '» (' + b.p.network + '/' + b.p.prefix + ') با «' + a.label + '» (' + a.p.network + '/' + a.p.prefix + ') همپوشانی دارد.'
          ));
        }
      }
    }
    return out;
  }

  /* ------------------------- بررسی رنج DHCP با IP روتر -------------------- */

  /**
   * آیا رنج DHCP با IP روتر تداخل دارد (IP روتر داخل رنج است)؟
   * gatewayIp: آدرس روتر روی آن شبکه
   */
  function dhcpRangeConflictsWithGateway(dhcpStart, dhcpEnd, gatewayIp) {
    return ipInRange(dhcpStart, dhcpEnd, gatewayIp);
  }

  /* ------------------------------ اعتبارسنجی کل --------------------------- */

  function checkDhcpBlock(prefix, subnetCidr, gatewayIp, dhcp, out, dhcpLabel) {
    var tag = dhcpLabel || 'DHCP';
    if (!dhcp || !dhcp.enabled) return;
    var start = String(dhcp.start || '').trim();
    var end = String(dhcp.end || '').trim();
    if (!isValidIPv4(start) || !isValidIPv4(end)) {
      out.push(err(prefix + '.start', 'رنج ' + tag + ' نامعتبر است (' + (start || 'خالی') + ' تا ' + (end || 'خالی') + ').'));
      return;
    }
    if (ipToInt(start) > ipToInt(end)) {
      out.push(err(prefix + '.start', 'ابتداي رنج ' + tag + ' (' + start + ') باید کوچک‌تر یا مساوی انتهای رنج (' + end + ') باشد.'));
    }
    if (subnetCidr && !rangeInsideCIDR({ startIp: start, endIp: end }, subnetCidr)) {
      out.push(err(prefix + '.start', 'رنج ' + tag + ' (' + start + ' تا ' + end + ') خارج از زیرشبکه‌ی ' + subnetCidr + ' است.'));
    } else if (subnetCidr) {
      var c = parseCIDR(subnetCidr);
      if (c && (ipInRange(start, end, c.network) || ipInRange(start, end, c.broadcast))) {
        out.push(err(prefix + '.start', 'رنج ' + tag + ' نباید آدرس شبکه یا Broadcast را شامل شود.'));
      }
    }
    if (gatewayIp && isValidIPv4(gatewayIp) && dhcpRangeConflictsWithGateway(start, end, gatewayIp)) {
      out.push(err(prefix + '.start', 'IP روتر (' + gatewayIp + ') داخل رنج ' + tag + ' قرار دارد؛ رنج را طوری تنظیم کنید که IP روتر را دربرنگیرد.'));
    }
    if (dhcp.lease && !isValidLeaseTime(dhcp.lease)) {
      out.push(err(prefix + '.lease', 'مدت اجاره‌ی DHCP (' + dhcp.lease + ') نامعتبر است. نمونه: 1d ، 12h ، 30m'));
    }
  }

  /* ------------------------ امکانات افزوده (پورت فوروارد و…) ---------------- */

  function isValidPort(p) {
    if (typeof p === 'string') {
      if (!/^\d{1,5}$/.test(p.trim())) return false;
      p = Number(p.trim());
    }
    return Number.isInteger(p) && p >= 1 && p <= 65535;
  }

  /** سرعت با واحد — نمونه: 20M ، 512k ، 1G (برای Queueها) */
  function isValidRate(r) {
    if (typeof r !== 'string' || !/^\d+(?:\.\d+)?[kKmMgG]$/.test(r.trim())) return false;
    return parseRateBps(r) > 0;
  }

  function parseRateBps(rate) {
    if (typeof rate !== 'string') return NaN;
    var m = rate.trim().match(/^(\d+(?:\.\d+)?)([kKmMgG])$/);
    if (!m) return NaN;
    var multiplier = { k: 1000, m: 1000000, g: 1000000000 }[m[2].toLowerCase()];
    return Number(m[1]) * multiplier;
  }

  function checkPortForward(pf, knownSubnets, knownGateways, out, wan) {
    if (!pf || !pf.enabled) return;
    var rules = Array.isArray(pf.rules) ? pf.rules : [];
    if (!rules.length) {
      out.push(err('pf.rules', 'پورت فوروارد فعال است ولی هیچ قاعده‌ای تعریف نشده است.'));
      return;
    }
    out.push(warn('portForward', 'پورت فوروارد معمولاً به IP عمومی ثابت نیاز دارد و سرویس داخلی را در معرض اینترنت قرار می‌دهد؛ حتماً پورت‌ها را غیرپیش‌فرض و رمزها را قوی انتخاب کنید.'));
    out.push(warn('portForward.filter', 'این بخش فقط NAT را می‌سازد؛ اگر در chain=forward قاعده Drop دارید، باید ترافیک connection-nat-state=dstnat را از WAN به‌صورت محدود و آگاهانه مجاز کنید.'));
    if (pf.hairpin === true && (!wan || wan.connectionMode !== 'bridge')) out.push(err('pf.hairpin', 'Hairpin NAT فقط زمانی قابل استفاده است که مودم در حالت Bridge باشد و آدرس عمومی روی خود MikroTik قرار بگیرد.'));
    if (pf.hairpin === true) out.push(warn('pf.hairpin', 'Hairpin NAT فقط برای کلاینت‌های عضو فهرست LAN ساخته می‌شود؛ شبکه مهمان و دوربین‌ها شامل آن نیستند. قواعد Drop سفارشی در chain=forward را بررسی کنید.'));
    var used = {};
    rules.forEach(function (r, i) {
      if (!r || typeof r !== 'object') {
        out.push(err('pf.rules', 'ساختار قاعده‌ی پورت فوروارد #' + (i + 1) + ' نامعتبر است.'));
        return;
      }
      var lbl = (r.name && String(r.name).trim()) || ('قاعده #' + (i + 1));
      if (!r.name || String(r.name).trim() === '') {
        out.push(err('pf.rules', 'نام قاعده‌ی پورت فوروارد #' + (i + 1) + ' خالی است.'));
      }
      var protos;
      if (r.protocol === 'tcp,udp' || r.protocol === 'both') protos = ['tcp', 'udp'];
      else if (r.protocol === 'tcp' || r.protocol === 'udp') protos = [r.protocol];
      else {
        out.push(err('pf.rules', 'پروتکل قاعده‌ی «' + lbl + '» نامعتبر است (tcp، udp یا هر دو).'));
        protos = [];
      }
      if (!isValidPort(r.dstPort)) {
        out.push(err('pf.rules', 'پورت خارجی قاعده‌ی «' + lbl + '» (' + (r.dstPort || 'خالی') + ') نامعتبر است (1 تا 65535).'));
      }
      if (r.toPort !== '' && r.toPort !== null && r.toPort !== undefined && !isValidPort(r.toPort)) {
        out.push(err('pf.rules', 'پورت داخلی قاعده‌ی «' + lbl + '» (' + r.toPort + ') نامعتبر است (1 تا 65535).'));
      }
      if (!isValidIPv4(r.toIp)) {
        out.push(err('pf.rules', 'آدرس داخلی قاعده‌ی «' + lbl + '» (' + (r.toIp || 'خالی') + ') نامعتبر است.'));
      } else {
        if (knownGateways && knownGateways.indexOf(r.toIp) !== -1) {
          out.push(warn('pf.rules', 'آدرس داخلی قاعده‌ی «' + lbl + '» با IP روتر یکی است؛ معمولاً باید IP یک دستگاه داخلی (مثل DVR یا سرور) باشد.'));
        }
        if (knownSubnets && knownSubnets.some(function (s) { return isValidCIDR(s) && isNetworkOrBroadcast(s, r.toIp); })) {
          out.push(err('pf.rules', 'آدرس مقصد داخلی قاعده‌ی «' + lbl + '» نباید آدرس شبکه یا Broadcast باشد.'));
        }
        if (knownSubnets && knownSubnets.length) {
          var inside = knownSubnets.some(function (s) { return isValidCIDR(s) && cidrContainsIp(s, r.toIp); });
          if (!inside) {
            out.push(warn('pf.rules', 'آدرس داخلی قاعده‌ی «' + lbl + '» (' + r.toIp + ') خارج از زیرشبکه‌های تعریف‌شده‌ی این پروژه است؛ مطمئن شوید درست است.'));
          }
        }
      }
      protos.forEach(function (pr) {
        var key = pr + ':' + String(r.dstPort).trim();
        if (used[key] !== undefined) {
          out.push(err('pf.rules', 'پورت خارجی ' + r.dstPort + ' (' + pr + ') در قاعده‌ی «' + lbl + '» و «' + used[key] + '» تکراری است.'));
        } else {
          used[key] = lbl;
        }
      });
    });
  }

  function checkSecurity(sec, out) {
    if (!sec || !sec.enabled) return;
    out.push(warn('security', 'بسته‌ی امنیتی IPv4 دسترسی جدید به سرویس‌های روتر از WAN را می‌بندد و مدیریت را از LAN مجاز می‌کند. اگر از راه دور (مثلاً WinBox/SSH از WAN) متصل هستید، ممکن است ارتباط قطع شود؛ پیش از اجرا Safe Mode (Ctrl+X) یا دسترسی فیزیکی/کنسول داشته باشید.'));
    if (sec.ipv6Enabled === true) out.push(warn('security.ipv6Enabled', 'فایروال IPv6 فعال می‌شود: ورودی روتر فقط از LAN و ICMPv6 ضروری مجاز است؛ اتصال خروجی LAN به WAN مجاز و اتصال جدید ورودی WAN به LAN مسدود می‌شود. سرویس عمومی IPv6 یا مدیریت از راه دور را پیش از اجرا بررسی کنید.'));
  }

  function checkBandwidth(bw, out) {
    if (!bw || !bw.enabled) return;
    if (bw.mode !== 'simple' && bw.mode !== 'pcq') {
      out.push(err('bandwidth.mode', 'حالت محدودسازی سرعت باید «ساده» یا «عادلانه (PCQ)» باشد.'));
    }
    if (!isValidRate(bw.downRate)) {
      out.push(err('bandwidth.downRate', 'سقف کل دانلود (' + (bw.downRate || 'خالی') + ') نامعتبر است؛ نمونه: 20M یا 512k (واحد لازم است).'));
    }
    if (!isValidRate(bw.upRate)) {
      out.push(err('bandwidth.upRate', 'سقف کل آپلود (' + (bw.upRate || 'خالی') + ') نامعتبر است؛ نمونه: 5M یا 512k.'));
    }
    if (bw.mode === 'pcq') {
      if (!isValidRate(bw.perUserDown)) {
        out.push(err('bandwidth.perUserDown', 'سقف دانلود هر کاربر (' + (bw.perUserDown || 'خالی') + ') نامعتبر است؛ نمونه: 4M.'));
      }
      if (!isValidRate(bw.perUserUp)) {
        out.push(err('bandwidth.perUserUp', 'سقف آپلود هر کاربر (' + (bw.perUserUp || 'خالی') + ') نامعتبر است؛ نمونه: 1M.'));
      }
      if (isValidRate(bw.downRate) && isValidRate(bw.perUserDown) && parseRateBps(bw.perUserDown) > parseRateBps(bw.downRate)) {
        out.push(warn('bandwidth.perUserDown', 'سقف دانلود هر کاربر از سقف کل شبکه بیشتر است؛ مقدار PCQ را بازبینی کنید.'));
      }
      if (isValidRate(bw.upRate) && isValidRate(bw.perUserUp) && parseRateBps(bw.perUserUp) > parseRateBps(bw.upRate)) {
        out.push(warn('bandwidth.perUserUp', 'سقف آپلود هر کاربر از سقف کل شبکه بیشتر است؛ مقدار PCQ را بازبینی کنید.'));
      }
    }
  }

  /**
   * بازه‌ی 192.168.1.x اکنون بازه‌ی استاندارد و پیش‌فرض این ابزار است (همان بازه‌ی مودم‌های ایران).
   * تداخل واقعی با مودم فقط وقتی پیش می‌آید که WAN و LAN هم‌پوشانی داشته باشند؛
   * آن حالت با خطای هم‌پوشانی (cidrsOverlap) پوشش داده می‌شود و نیازی به هشدار جدا نیست.
   */

  function checkGatewayIp(fieldKey, subnetCidr, gatewayIp, out, label) {
    if (!gatewayIp || String(gatewayIp).trim() === '') {
      out.push(err(fieldKey, 'آدرس IP روتر برای «' + label + '» خالی است.'));
      return;
    }
    if (!isValidIPv4(gatewayIp)) {
      out.push(err(fieldKey, 'آدرس IP روتر «' + gatewayIp + '» برای «' + label + '» نامعتبر است.'));
      return;
    }
    if (subnetCidr && isValidCIDR(subnetCidr) && !cidrContainsIp(subnetCidr, gatewayIp)) {
      out.push(err(fieldKey, 'آدرس IP روتر (' + gatewayIp + ') خارج از زیرشبکه‌ی ' + subnetCidr + ' است.'));
    }
    if (subnetCidr && isNetworkOrBroadcast(subnetCidr, gatewayIp)) {
      out.push(err(fieldKey, 'آدرس IP روتر (' + gatewayIp + ') نباید آدرس شبکه یا broadcast زیرشبکه باشد.'));
    }
  }

  function checkDnsServers(servers, out) {
    var s = String(servers || '').trim();
    if (s === '') {
      out.push(warn('dns.servers', 'سرور DNS تنظیم نشده است؛ اگر WAN از نوع DHCP باشد، DNS از اپراتور دریافت می‌شود.'));
      return;
    }
    var parts = s.split(/[,;\s]+/).filter(Boolean);
    var bad = parts.filter(function (p) { return !isValidIPv4(p); });
    if (bad.length) {
      out.push(err('dns.servers', 'سرور(های) DNS نامعتبر: ' + bad.join('، ') + ' — نمونه‌ی معتبر: 8.8.8.8,1.1.1.1'));
    }
  }

  function checkWan(wan, out) {
    if (!wan) { out.push(err('wan', 'تنظیمات WAN ثبت نشده است.')); return; }
    if (!isValidInterfaceName(wan.interface)) {
      out.push(err('wan.interface', 'اینترفیس WAN (' + (wan.interface || 'خالی') + ') نامعتبر است.'));
    }
    if (!isValidInterfaceName(wan.name)) {
      out.push(err('wan.name', 'نام اینترفیس WAN (' + (wan.name || 'خالی') + ') نامعتبر است.'));
    }
    if (wan.connectionMode !== undefined && ['router', 'bridge', 'unknown'].indexOf(wan.connectionMode) === -1) {
      out.push(err('wan.connectionMode', 'حالت مودم باید Router، Bridge یا «نمی‌دانم» باشد.'));
    }
    if (wan.connectionMode === 'unknown') out.push(err('wan.connectionMode', 'حالت مودم نامشخص است؛ پیش از تولید خروجی آن را مشخص کنید.'));
    if (wan.connectionMode === 'router' && wan.type !== 'dhcp') {
      out.push(err('wan.type', 'وقتی مودم در حالت Router است، اتصال WAN این ابزار باید DHCP باشد.'));
    }
    if (wan.type !== 'dhcp' && wan.type !== 'static' && wan.type !== 'pppoe') {
      out.push(err('wan.type', 'نوع اتصال WAN باید «دریافت خودکار (DHCP)»، «ایستا (Static)» یا «PPPoE» باشد.'));
    }
    if (wan.type === 'pppoe') {
      if (!wan.pppoeUser || String(wan.pppoeUser).trim() === '') {
        out.push(err('wan.pppoeUser', 'نام کاربری PPPoE (که اپراتور به شما داده) خالی است. توجه: رمز عبور هرگز در این ابزار وارد نمی‌شود و باید خودتان در روتر تنظیمش کنید.'));
      } else if (!/^[A-Za-z0-9._@:+-]{1,128}$/.test(String(wan.pppoeUser).trim())) {
        out.push(err('wan.pppoeUser', 'نام کاربری PPPoE فقط می‌تواند شامل حروف لاتین، عدد و . _ @ : + - باشد.'));
      }
      if (wan.pppoeService && !/^[A-Za-z0-9._@:+-]{1,64}$/.test(String(wan.pppoeService).trim())) {
        out.push(err('wan.pppoeService', 'Service Name در PPPoE شامل نویسه‌های غیرمجاز است.'));
      }
    }
    if (wan.type === 'static') {
      var parsedWanCidr = isValidCIDR(wan.ip) ? parseCIDR(wan.ip) : null;
      if (!parsedWanCidr) {
        out.push(err('wan.ip', 'آدرس IP اینترفیس WAN (' + (wan.ip || 'خالی') + ') نامعتبر است. نمونه: 192.168.100.2/24'));
      } else {
        if (parsedWanCidr.prefix < 1 || parsedWanCidr.prefix > 30) {
          out.push(err('wan.ip', 'Prefix ثابت WAN باید بین /1 تا /30 باشد؛ /31 و /32 در این ابزار پشتیبانی نمی‌شوند.'));
        } else if (isNetworkOrBroadcast(wan.ip, parsedWanCidr.ip)) {
          out.push(err('wan.ip', 'آدرس WAN نباید آدرس Network یا Broadcast زیرشبکه باشد.'));
        }
      }
      if (!isValidIPv4(wan.gateway)) {
        out.push(err('wan.gateway', 'دروازه‌ی (Gateway) اینترنت (' + (wan.gateway || 'خالی') + ') نامعتبر است.'));
      } else if (parsedWanCidr) {
        if (wan.gateway === parsedWanCidr.ip) {
          out.push(err('wan.gateway', 'آدرس Gateway نباید با IP خود اینترفیس WAN یکسان باشد.'));
        } else if (parsedWanCidr.prefix >= 1 && parsedWanCidr.prefix <= 30 && isNetworkOrBroadcast(wan.ip, wan.gateway)) {
          out.push(err('wan.gateway', 'Gateway نباید آدرس Network یا Broadcast زیرشبکه WAN باشد.'));
        } else if (!cidrContainsIp(wan.ip, wan.gateway)) {
          out.push(err('wan.gateway', 'Gateway خارج از زیرشبکه WAN است. این ابزار مسیر On-link یا Recursive Gateway تولید نمی‌کند؛ آدرس Gateway داخل همان زیرشبکه را وارد کنید.'));
        }
      }
    }
  }

  function checkOptionalBoolean(object, property, field, out, label) {
    if (!object || object[property] === undefined) return;
    if (typeof object[property] !== 'boolean') out.push(err(field, (label || field) + ' باید مقدار بولی true یا false داشته باشد.'));
  }

  /**
   * اعتبارسنجی کامل پروژه بر اساس سناریو.
   * خروجی: آرایه‌ای از { level: 'error'|'warning', field, message }
   */
  function validateProject(cfg) {
    var out = [];
    if (!cfg || typeof cfg !== 'object') {
      return [err('project', 'ساختار پروژه نامعتبر است.')];
    }

    var scenario = cfg.scenario;
    var known = ['basic', 'vlan', 'vlan-guest', 'beginner', 'hotspot'];
    if (known.indexOf(scenario) === -1) {
      out.push(err('scenario', 'سناریوی انتخاب‌شده نامعتبر است.'));
      return out;
    }
    if (cfg.routerosVersion !== '6' && cfg.routerosVersion !== '7') {
      out.push(err('routerosVersion', 'نسخه‌ی RouterOS باید 6 یا 7 باشد.'));
    }
    // Hardware inventory is optional only for legacy/imported test fixtures.
    // The browser UI attaches a profile to every new project; once present it is
    // authoritative for all physical interface selections.
    if (cfg.hardware) {
      if (!HardwareProfile || typeof HardwareProfile.validateConfig !== 'function') {
        out.push(err('hardware', 'ماژول پروفایل سخت‌افزار بارگذاری نشده است.'));
      } else {
        HardwareProfile.validateConfig(cfg).forEach(function (issue) { out.push(issue); });
      }
    }

    checkOptionalBoolean(cfg.dns, 'allowRemote', 'dns.allowRemote', out, 'دسترسی DNS از راه دور');
    checkOptionalBoolean(cfg.nat, 'masquerade', 'nat.masquerade', out, 'Masquerade');
    checkOptionalBoolean(cfg.wan, 'usePeerDns', 'wan.usePeerDns', out, 'استفاده از DNS اپراتور');
    if (cfg.multiWan && cfg.multiWan.enabled === true) {
      var lanNetworks = [];
      if (cfg.scenario === 'basic' || cfg.scenario === 'beginner') {
        if (cfg.lan && cfg.lan.ip) lanNetworks.push({ field: 'lan.ip', cidr: cfg.lan.ip });
      }
      if (cfg.scenario === 'vlan' || cfg.scenario === 'vlan-guest') {
        (cfg.vlans || []).forEach(function (item, index) {
          if (item && item.subnet) lanNetworks.push({ field: 'vlans.' + index + '.subnet', cidr: item.subnet });
        });
      }
      if ((cfg.scenario === 'hotspot' || (cfg.features && cfg.features.hotspot)) && cfg.hotspot && cfg.hotspot.network) {
        lanNetworks.push({ field: 'hotspot.network', cidr: cfg.hotspot.network });
      }
      var staticWanNetworks = [];
      (cfg.multiWan.connections || []).forEach(function (wan, index) {
        if (!wan || wan.type !== 'static' || !isValidCIDR(wan.ip)) return;
        lanNetworks.forEach(function (network) {
          if (cidrsOverlap(wan.ip, network.cidr)) {
            out.push(err('multiWan.connections.' + index + '.ip',
              'زیرشبکه WAN ثابت با ' + network.field + ' هم‌پوشانی دارد؛ دو شبکه باید جدا باشند.'));
          }
        });
        staticWanNetworks.forEach(function (previous) {
          if (cidrsOverlap(wan.ip, previous.cidr)) {
            out.push(err('multiWan.connections.' + index + '.ip',
              'زیرشبکه این WAN ثابت با WAN شماره ' + (previous.index + 1) + ' هم‌پوشانی دارد.'));
          }
        });
        staticWanNetworks.push({ index: index, cidr: wan.ip });
      });
    }
    if (cfg.multiWan && cfg.multiWan.enabled === true) {
      var wanPorts = (cfg.scenario === 'vlan' || cfg.scenario === 'vlan-guest')
        ? (cfg.ports || []).map(function (p) { return p && p.interface; })
        : ((cfg.lan && cfg.lan.ports) || []);
      (cfg.multiWan.connections || []).forEach(function (wan, index) {
        if (wan && wanPorts.indexOf(wan.interface) !== -1) {
          out.push(err('multiWan.connections.' + index + '.interface',
            'این پورت هم‌زمان در شبکه LAN/VLAN استفاده شده است؛ برای WAN یک پورت فیزیکی جدا انتخاب کنید: ' + wan.interface));
        }
      });
    }
    if (cfg.multiWan && cfg.multiWan.enabled === true) {
      var multiWanApi = typeof module !== 'undefined' && module.exports
        ? require('./multiwan.js')
        : (typeof window !== 'undefined' ? window.MikroTikMultiWan : null);
      if (multiWanApi) multiWanApi.validate(cfg.multiWan, cfg.routerosVersion).forEach(function (issue) {
        out.push({ level: issue.level, field: issue.field, message: issue.message });
      });
    }
    if (cfg.vpn && cfg.vpn.enabled === true) {
      if (cfg.multiWan && cfg.multiWan.enabled === true) out.push(err('vpn', 'در این نسخه ترکیب WireGuard با Multi-WAN تا پیاده‌سازی و آزمون Policy Routing مسدود است؛ ابتدا Multi-WAN را غیرفعال کنید.'));
      var vpnApi = typeof module !== 'undefined' && module.exports
        ? require('./vpn.js')
        : (typeof window !== 'undefined' ? window.MikroTikVpn : null);
      if (vpnApi) {
        var vpnLocalNetworks = [];
        if (cfg.bridgePlan && cfg.bridgePlan.enabled === true && Bridge) {
          Bridge.getNetworks(cfg).forEach(function (network) { if (network.ip) vpnLocalNetworks.push(network.ip); });
        } else if ((scenario === 'basic' || scenario === 'beginner') && cfg.lan && cfg.lan.ip) {
          vpnLocalNetworks.push(cfg.lan.ip);
        }
        if (scenario === 'vlan' || scenario === 'vlan-guest') {
          (cfg.vlans || []).forEach(function (item) {
            if (item && item.subnet) vpnLocalNetworks.push(item.subnet);
          });
        }
        if (scenario === 'hotspot' && cfg.hotspot && cfg.hotspot.network) {
          vpnLocalNetworks.push(cfg.hotspot.network);
        }
        vpnApi.validate(cfg.vpn, cfg.routerosVersion, vpnLocalNetworks).forEach(function (issue) {
          out.push({ level: issue.level, field: issue.field, message: issue.message });
        });
        if (cfg.vpn.mode === 'site-to-site' && (scenario === 'vlan' || scenario === 'vlan-guest')) {
          var protectedVlans = (cfg.vlans || []).filter(function (item) { return item && (item.name === 'guest' || item.name === 'cameras'); });
          (cfg.vpn.access && cfg.vpn.access.allowedNetworks || []).forEach(function (allowed, index) {
            protectedVlans.forEach(function (item) {
              if (isValidCIDR(allowed) && isValidCIDR(item.subnet) && cidrsOverlap(allowed, item.subnet)) {
                out.push(err('vpn.access.allowedNetworks.' + index, 'دسترسی VPN به VLAN مهمان/دوربین در این مرحله مسدود است تا جداسازی شبکه‌ها دور زده نشود: ' + item.name));
              }
            });
          });
        }
      }
    }

    checkOptionalBoolean(cfg.lan, 'dhcpEnabled', 'lan.dhcpEnabled', out, 'DHCP شبکه LAN');
    checkOptionalBoolean(cfg.features, 'guest', 'features.guest', out, 'قابلیت شبکه مهمان');
    checkOptionalBoolean(cfg.features, 'hotspot', 'features.hotspot', out, 'قابلیت Hotspot');
    checkOptionalBoolean(cfg.guest, 'enabled', 'guest.enabled', out, 'شبکه مهمان');
    checkOptionalBoolean(cfg.lan && cfg.lan.networkPlan, 'cameraInternet', 'lan.networkPlan.cameraInternet', out, 'دسترسی اینترنت دوربین‌ها');
    checkOptionalBoolean(cfg.extras && cfg.extras.portForward, 'enabled', 'extras.portForward.enabled', out, 'فعال‌سازی Port Forward');
    checkOptionalBoolean(cfg.extras && cfg.extras.portForward, 'hairpin', 'extras.portForward.hairpin', out, 'Hairpin NAT');
    checkOptionalBoolean(cfg.extras && cfg.extras.security, 'enabled', 'extras.security.enabled', out, 'بسته امنیتی');
    checkOptionalBoolean(cfg.extras && cfg.extras.security, 'allowIcmp', 'extras.security.allowIcmp', out, 'اجازه ICMP');
    checkOptionalBoolean(cfg.extras && cfg.extras.security, 'ipv6Enabled', 'extras.security.ipv6Enabled', out, 'فایروال IPv6');
    checkOptionalBoolean(cfg.extras && cfg.extras.bandwidth, 'enabled', 'extras.bandwidth.enabled', out, 'محدودسازی سرعت');
    checkOptionalBoolean(cfg.system && cfg.system.ntp, 'enabled', 'system.ntp.enabled', out, 'NTP');
    checkOptionalBoolean(cfg.system && cfg.system.adminUser, 'enabled', 'system.adminUser.enabled', out, 'کاربر مدیریتی جدید');
    (Array.isArray(cfg.vlans) ? cfg.vlans : []).forEach(function (vn, index) {
      checkOptionalBoolean(vn, 'dhcpEnabled', 'vlans.' + index + '.dhcpEnabled', out, 'DHCP VLAN #' + (index + 1));
    });
    if (cfg.routerosVersion === '6' && (scenario === 'vlan' || scenario === 'vlan-guest')) {
      out.push(warn('routerosVersion', 'سناریوهای VLAN در RouterOS v6 فقط از نسخه 6.41 به بعد با روش bridge VLAN filtering این ابزار سازگارند؛ نسخه دقیق روتر را پیش از خروجی‌گرفتن بررسی کنید.'));
      var hasGuestOrCameraVlan = (cfg.vlans || []).some(function (vn) { return vn && (vn.name === 'guest' || vn.name === 'cameras'); });
      var ipv6FirewallSelected = cfg.extras && cfg.extras.security && cfg.extras.security.enabled === true && cfg.extras.security.ipv6Enabled === true;
      if (hasGuestOrCameraVlan && !ipv6FirewallSelected) {
        out.push(warn('routerosVersion', 'در RouterOS v6 بسته IPv6 اختیاری است. اگر از IPv6 استفاده می‌کنید، بسته IPv6 را نصب و فعال کنید و گزینه فایروال IPv6 را نیز روشن کنید؛ در غیر این صورت جداسازی این VLANها فقط در IPv4 اعمال می‌شود.'));
      }
    }
    if (cfg.routerosVersion === '6' && cfg.extras && cfg.extras.security &&
        cfg.extras.security.enabled === true && cfg.extras.security.ipv6Enabled === true) {
      out.push(warn('security.ipv6Enabled', 'پیش از اجرای دستورات IPv6 در RouterOS v6، نصب و فعال بودن بسته IPv6 را در System > Packages بررسی کنید؛ بدون این بسته دستورات /ipv6 اجرا نمی‌شوند.'));
    }

    checkWan(cfg.wan, out);
    if (Wan && typeof Wan.validate === 'function') Wan.validate(cfg).forEach(function (issue) { out.push(issue); });
    if (cfg.wan && cfg.wan.connectionMode === 'router') {
      if (!isValidIPv4(cfg.wan.modemIp)) {
        out.push(err('wan.modemIp', 'آدرس مودم معتبر نیست. نمونه: 192.168.1.1'));
      }
      var modemPrefix = cfg.wan.modemPrefix === undefined || cfg.wan.modemPrefix === null || cfg.wan.modemPrefix === '' ? 24 : Number(cfg.wan.modemPrefix);
      if (!Number.isInteger(modemPrefix) || modemPrefix < 1 || modemPrefix > 32) {
        out.push(err('wan.modemPrefix', 'Prefix شبکه مودم باید عددی بین 1 تا 32 باشد.'));
      }
    }
    checkDnsServers(cfg.dns && cfg.dns.servers, out);

    if ((scenario === 'basic' || scenario === 'beginner') && !(cfg.bridgePlan && cfg.bridgePlan.enabled === true)) {
      var lan = cfg.lan || {};
      if (!isValidInterfaceName(lan.name)) {
        out.push(err('lan.name', 'نام اینترفیس LAN (' + (lan.name || 'خالی') + ') نامعتبر است.'));
      }
      var lanPorts = Array.isArray(lan.ports) ? lan.ports : [];
      if (lanPorts.length === 0) {
        out.push(err('lan.ports', 'دست‌کم یک پورت برای شبکه‌ی داخلی انتخاب کنید.'));
      }
      var lanPortSeen = {};
      lanPorts.forEach(function (p) {
        if (lanPortSeen[p]) out.push(err('lan.ports', 'پورت LAN «' + p + '» تکراری است.'));
        lanPortSeen[p] = true;
        if (p === lan.name) out.push(err('lan.ports', 'نام Bridge نباید به‌عنوان پورت فیزیکی LAN انتخاب شود.'));
        if (!isValidInterfaceName(p)) out.push(err('lan.ports', 'نام پورت LAN «' + p + '» نامعتبر است.'));
        if (cfg.wan && p === cfg.wan.interface) {
          out.push(err('lan.ports', 'پورت «' + p + '» هم‌زمان برای WAN و LAN انتخاب شده است؛ یک پورت نمی‌تواند هر دو باشد.'));
        }
        if (cfg.wan && isValidInterfaceName(cfg.wan.name) && p === cfg.wan.name) {
          out.push(err('lan.ports', 'پورت «' + p + '» با نام اینترفیس WAN یکی است؛ نام متفاوت انتخاب کنید.'));
        }
      });
      if (!isValidCIDR(lan.ip)) {
        out.push(err('lan.ip', 'آدرس IP داخلی (' + (lan.ip || 'خالی') + ') نامعتبر است. نمونه: 192.168.1.1/24'));
      } else {
        checkGatewayIp('lan.ip', lan.ip, parseCIDR(lan.ip).ip, out, 'شبکه‌ی داخلی');
      }
      // همپوشانی LAN با WAN ایستا (تداخل واقعی با مودم/شبکه‌ی WAN)
      if (cfg.wan && cfg.wan.type === 'static' && isValidCIDR(cfg.wan.ip) && isValidCIDR(lan.ip)) {
        if (cidrsOverlap(cfg.wan.ip, lan.ip)) {
          out.push(err('lan.ip', 'زیرشبکه‌ی داخلی (' + lan.ip + ') با زیرشبکه‌ی WAN (' + cfg.wan.ip + ') همپوشانی دارد.'));
        }
      }
      if (!(cfg.dhcpPlan && cfg.dhcpPlan.enabled === true)) {
        checkDhcpBlock('lan.dhcp', lan.ip, parseCIDR(lan.ip) ? parseCIDR(lan.ip).ip : null,
          { enabled: lan.dhcpEnabled, start: lan.dhcpStart, end: lan.dhcpEnd, lease: lan.lease }, out, 'DHCP');
      }
    }

    if (scenario === 'vlan' || scenario === 'vlan-guest') {
      var vlans = Array.isArray(cfg.vlans) ? cfg.vlans : [];
      if (vlans.length === 0) {
        out.push(err('vlans', 'دست‌کم یک VLAN تعریف کنید.'));
      }
      var idSeen = {}, nameSeen = {};
      var subnetList = [];
      vlans.forEach(function (v, i) {
        if (!v || typeof v !== 'object') {
          out.push(err('vlans', 'ساختار VLAN شماره ' + (i + 1) + ' نامعتبر است.'));
          return;
        }
        var label = v.name || ('VLAN#' + (i + 1));
        if (!isValidVlanId(v.id)) {
          out.push(err('vlans', 'شناسه‌ی VLAN برای «' + label + '» (' + v.id + ') نامعتبر است (بین 1 تا 4094).'));
        } else {
          if (idSeen[Number(v.id)]) {
            out.push(err('vlans', 'شناسه‌ی VLAN ' + v.id + ' تکراری است.'));
          }
          idSeen[Number(v.id)] = true;
          if (Number(v.id) === 1) {
            out.push(warn('vlans', 'استفاده از VLAN 1 (پیش‌فرض) توصیه نمی‌شود؛ VLAN دیگری انتخاب کنید.'));
          }
        }
        if (!isValidInterfaceName(v.name)) {
          out.push(err('vlans', 'نام VLAN «' + (v.name || 'خالی') + '» نامعتبر است.'));
        } else if (nameSeen[v.name]) {
          out.push(err('vlans', 'نام VLAN «' + v.name + '» تکراری است.'));
        } else {
          nameSeen[v.name] = true;
        }
        subnetList.push({ key: 'vlans', cidr: v.subnet, label: label });
        if (isValidCIDR(v.subnet)) {
          checkGatewayIp('vlans', v.subnet, v.gateway, out, label);
          if (!(cfg.dhcpPlan && cfg.dhcpPlan.enabled === true)) {
            checkDhcpBlock('vlans', v.subnet, v.gateway,
              { enabled: v.dhcpEnabled, start: v.dhcpStart, end: v.dhcpEnd, lease: v.lease }, out, 'DHCP «' + label + '»');
          }
        }
        // جلوگیری از همپوشانی VLAN با شبکه‌ی مودم در حالت Router.
        var modemPrefixForVlan = cfg.wan && (cfg.wan.modemPrefix === undefined || cfg.wan.modemPrefix === null || cfg.wan.modemPrefix === '' ? 24 : Number(cfg.wan.modemPrefix));
        if (cfg.wan && cfg.wan.connectionMode === 'router' && isValidIPv4(cfg.wan.modemIp) &&
            Number.isInteger(modemPrefixForVlan) && modemPrefixForVlan >= 1 && modemPrefixForVlan <= 32 && isValidCIDR(v.subnet) &&
            cidrsOverlap(cfg.wan.modemIp + '/' + modemPrefixForVlan, v.subnet)) {
          out.push(err('vlans', 'زیرشبکه‌ی «' + label + '» با شبکه‌ی مودم (' + cfg.wan.modemIp + '/' + modemPrefixForVlan + ') همپوشانی دارد؛ رنج دیگری انتخاب کنید.'));
        }
        // همپوشانی VLAN با WAN ایستا
        if (cfg.wan && cfg.wan.type === 'static' && isValidCIDR(cfg.wan.ip) && isValidCIDR(v.subnet) && cidrsOverlap(cfg.wan.ip, v.subnet)) {
          out.push(err('vlans', 'زیرشبکه‌ی «' + label + '» (' + v.subnet + ') با زیرشبکه‌ی WAN همپوشانی دارد.'));
        }
      });
      out = out.concat(checkSubnetConflicts(subnetList));

      // آدرس NVR در صورت استفاده از شبکه دوربین‌ها باید در شبکه کارکنان باشد.
      var lanPlan = cfg.lan && cfg.lan.networkPlan;
      if (lanPlan && lanPlan.cameras) {
        var cameraVlan = vlans.filter(function (item) { return item && item.name === 'cameras'; })[0];
        var staffVlan = vlans.filter(function (item) { return item && item.name === 'staff'; })[0] ||
          vlans.filter(function (item) { return item && item.name !== 'guest' && item.name !== 'cameras'; })[0];
        var nvrIp = String(lanPlan.nvrIp || '').trim();
        if (nvrIp) {
          if (!isValidIPv4(nvrIp)) {
            out.push(err('lan.networkPlan.nvrIp', 'آدرس IP دستگاه ضبط (NVR) معتبر نیست.'));
          } else if (!staffVlan || !isValidCIDR(staffVlan.subnet) || !cidrContainsIp(staffVlan.subnet, nvrIp) ||
              isNetworkOrBroadcast(staffVlan.subnet, nvrIp) || nvrIp === staffVlan.gateway) {
            out.push(err('lan.networkPlan.nvrIp', 'آدرس NVR باید یک آدرس آزاد در شبکه کارکنان باشد؛ آدرس Gateway، Network یا Broadcast قابل استفاده نیست.'));
          }
        }
        if (lanPlan.nvrRestrictPorts === true) {
          if (!nvrIp) out.push(err('lan.networkPlan.nvrRestrictPorts', 'برای محدودسازی پورت‌ها، ابتدا IP دستگاه NVR را وارد کنید.'));
          var portLists = [
            { key: 'lan.networkPlan.nvrTcpPorts', value: String(lanPlan.nvrTcpPorts || '').trim(), label: 'TCP' },
            { key: 'lan.networkPlan.nvrUdpPorts', value: String(lanPlan.nvrUdpPorts || '').trim(), label: 'UDP' }
          ];
          var anyNvrPort = false;
          portLists.forEach(function (entry) {
            if (!entry.value) return;
            var seenPorts = {};
            entry.value.split(',').forEach(function (rawPort) {
              var port = rawPort.trim();
              if (!isValidPort(port)) {
                out.push(err(entry.key, 'فهرست پورت‌های ' + entry.label + ' NVR نامعتبر است؛ فقط شماره پورت‌های 1 تا 65535 را با کاما جدا کنید.'));
              } else if (seenPorts[port]) {
                out.push(err(entry.key, 'پورت ' + port + ' در فهرست ' + entry.label + ' NVR تکراری است.'));
              } else {
                seenPorts[port] = true;
                anyNvrPort = true;
              }
            });
          });
          if (!anyNvrPort) out.push(err('lan.networkPlan.nvrTcpPorts', 'برای محدودسازی، دست‌کم یک پورت TCP یا UDP وارد کنید.'));
        }
        if (!cameraVlan) out.push(err('lan.networkPlan.cameras', 'شبکه دوربین‌ها انتخاب شده اما VLAN مربوط به دوربین‌ها پیدا نشد.'));
      }

      if (!cfg.bridge || !isValidInterfaceName(cfg.bridge.name)) {
        out.push(err('bridge.name', 'نام Bridge نامعتبر است.'));
      }
      out = out.concat(checkPortConflicts(cfg.ports, vlans));
      var vlanIfNames = {};
      vlans.forEach(function (item) {
        if (!item || !isValidVlanId(item.id) || !isValidInterfaceName(item.name)) return;
        var generatedName = 'vlan' + item.id + '-' + item.name;
        if (generatedName.length > 31) {
          out.push(err('vlans', 'نام اینترفیس تولیدشده «' + generatedName + '» بیش از 31 نویسه است؛ نام VLAN را کوتاه‌تر کنید.'));
        }
        if (vlanIfNames[generatedName]) {
          out.push(err('vlans', 'نام اینترفیس تولیدشده «' + generatedName + '» تکراری است.'));
        }
        vlanIfNames[generatedName] = true;
        if (cfg.bridge && generatedName === cfg.bridge.name) {
          out.push(err('vlans', 'نام اینترفیس VLAN با نام Bridge یکی شده است.'));
        }
        if (cfg.wan && (generatedName === cfg.wan.interface || generatedName === cfg.wan.name)) {
          out.push(err('vlans', 'نام اینترفیس VLAN با اینترفیس WAN تداخل دارد.'));
        }
      });
      if (cfg.ports && Array.isArray(cfg.ports)) {
        cfg.ports.forEach(function (port) {
          if (!port || !port.interface) return;
          if (cfg.wan && (port.interface === cfg.wan.interface || port.interface === cfg.wan.name)) {
            out.push(err('ports', 'پورت «' + port.interface + '» هم‌زمان برای WAN و VLAN انتخاب شده است.'));
          }
          if (cfg.bridge && port.interface === cfg.bridge.name) {
            out.push(err('ports', 'نام پورت فیزیکی نمی‌تواند با نام Bridge یکی باشد.'));
          }
        });
      }
      if (cfg.bridge && cfg.wan && (cfg.bridge.name === cfg.wan.interface || cfg.bridge.name === cfg.wan.name)) {
        out.push(err('bridge.name', 'نام Bridge با نام اینترفیس WAN تداخل دارد.'));
      }
    }

    if (scenario === 'vlan-guest' || (cfg.features && cfg.features.guest)) {
      var g = cfg.guest || {};
      var vids = (cfg.vlans || []).map(function (v) { return v ? Number(v.id) : NaN; });
      if (!isValidVlanId(g.vlanId)) {
        out.push(err('guest.vlanId', 'VLAN شبکه‌ی مهمان نامعتبر است.'));
      } else if (vids.indexOf(Number(g.vlanId)) === -1) {
        out.push(err('guest.vlanId', 'VLAN مهمان (' + g.vlanId + ') در فهرست VLANها تعریف نشده است.'));
      } else {
        var selectedGuestVlan = (cfg.vlans || []).filter(function (vn) { return vn && Number(vn.id) === Number(g.vlanId); })[0];
        var staffVlanForGuest = (cfg.vlans || []).filter(function (vn) { return vn && vn.name === 'staff'; })[0] ||
          (cfg.vlans || []).filter(function (vn) { return vn && vn.name !== 'guest' && vn.name !== 'cameras'; })[0];
        if (selectedGuestVlan && staffVlanForGuest && Number(selectedGuestVlan.id) === Number(staffVlanForGuest.id)) {
          out.push(err('guest.vlanId', 'VLAN کارکنان را نمی‌توان به‌عنوان شبکه مهمان انتخاب کرد؛ VLAN جداگانه‌ای برای مهمان بسازید.'));
        }
        if (selectedGuestVlan && selectedGuestVlan.name === 'cameras') {
          out.push(err('guest.vlanId', 'VLAN دوربین‌ها نمی‌تواند هم‌زمان شبکه مهمان باشد؛ برای مهمان VLAN جداگانه‌ای بسازید.'));
        }
        var guestHasPort = (cfg.ports || []).some(function (p) {
          if (!p) return false;
          var tagged = Array.isArray(p.tagged) ? p.tagged.map(Number) : [];
          return tagged.indexOf(Number(g.vlanId)) !== -1 || Number(p.untagged) === Number(g.vlanId);
        });
        if (!guestHasPort) out.push(err('guest.vlanId', 'هیچ پورت Trunk یا Access به VLAN مهمان متصل نشده است.'));
      }
    }

    if (scenario === 'hotspot' || (cfg.features && cfg.features.hotspot)) {
      var h = cfg.hotspot || {};
      if (!isValidInterfaceName(h.interface)) {
        out.push(err('hs.interface', 'اینترفیس هات‌اسپات (' + (h.interface || 'خالی') + ') نامعتبر است.'));
      }
      if (!isValidCIDR(h.network)) {
        out.push(err('hs.network', 'شبکه‌ی هات‌اسپات (' + (h.network || 'خالی') + ') نامعتبر است. نمونه: 10.5.50.0/24'));
      } else {
        checkGatewayIp('hs.gateway', h.network, h.gateway, out, 'هات‌اسپات');
        checkDhcpBlock('hs.dhcp', h.network, h.gateway,
          { enabled: true, start: h.poolStart, end: h.poolEnd, lease: h.lease }, out, 'استخر آدرس هات‌اسپات');
      }
      if (!isValidInterfaceName(h.profileName)) {
        out.push(err('hs.profile', 'نام پروفایل هات‌اسپات نامعتبر است.'));
      }
      if (!isValidInterfaceName(h.serverName)) {
        out.push(err('hs.server', 'نام سرور هات‌اسپات نامعتبر است.'));
      }
      if (h.dnsName && !/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$/.test(String(h.dnsName).trim())) {
        out.push(err('hs.dnsName', 'نام DNS هات‌اسپات (' + h.dnsName + ') نامعتبر است. نمونه: login.local'));
      }
      if (cfg.wan && (h.interface === cfg.wan.interface || h.interface === cfg.wan.name)) {
        out.push(err('hs.interface', 'اینترفیس هات‌اسپات نباید همان اینترفیس WAN باشد.'));
      }
      if ((scenario === 'basic' || scenario === 'beginner') && cfg.lan && (h.interface === cfg.lan.name || (Array.isArray(cfg.lan.ports) && cfg.lan.ports.indexOf(h.interface) !== -1))) {
        out.push(err('hs.interface', 'Hotspot باید روی یک پورت مستقل از Bridge شبکه داخلی باشد؛ پورت انتخاب‌شده را از LAN خارج کنید.'));
      }
      if ((scenario === 'vlan' || scenario === 'vlan-guest') && (cfg.vlans || []).length) {
        var validVlanInterfaces = (cfg.vlans || []).map(function (item) { return 'vlan' + item.id + '-' + item.name; });
        if (validVlanInterfaces.indexOf(h.interface) === -1) out.push(err('hs.interface', 'در پروفایل VLAN، Hotspot را روی اینترفیس VLAN کاربران قرار دهید تا DHCP تکراری ساخته نشود.'));
        var hotspotVlan = (cfg.vlans || []).filter(function (item) { return h.interface === 'vlan' + item.id + '-' + item.name; })[0];
        if (hotspotVlan) {
          if (hotspotVlan.dhcpEnabled === false) out.push(err('hs.interface', 'برای Hotspot روی VLAN انتخاب‌شده، DHCP همان VLAN باید فعال باشد.'));
          if (h.network !== hotspotVlan.subnet) out.push(err('hs.network', 'شبکه Hotspot باید با subnet همان VLAN یکسان باشد.'));
          if (h.gateway !== hotspotVlan.gateway) out.push(err('hs.gateway', 'Gateway هات‌اسپات باید با Gateway همان VLAN یکسان باشد.'));
        }
      }
      if (h.idleTimeout && !isValidLeaseTime(h.idleTimeout)) {
        out.push(err('hs.idleTimeout', 'Idle Timeout هات‌اسپات نامعتبر است؛ نمونه: 5m یا 1h.'));
      }
      if (h.addressesPerMac !== undefined && (!Number.isInteger(Number(h.addressesPerMac)) || Number(h.addressesPerMac) < 1 || Number(h.addressesPerMac) > 255)) {
        out.push(err('hs.addressesPerMac', 'Addresses per MAC باید عدد صحیح بین 1 تا 255 باشد.'));
      }
      var garden = Array.isArray(h.walledGarden) ? h.walledGarden : [];
      garden.forEach(function (host, i) {
        var value = String(host || '').trim();
        var domain = value.indexOf('*.') === 0 ? value.slice(2) : value;
        var validDomain = domain.length <= 253 && domain.split('.').length >= 2 &&
          domain.split('.').every(function (part) { return /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/.test(part); });
        if (!validDomain) out.push(err('hs.walledGarden', 'دامنه‌ی Walled Garden #' + (i + 1) + ' نامعتبر است؛ نمونه: example.com یا *.example.com.'));
      });
      var profileNames = { 'default': true };
      (Array.isArray(h.userProfiles) ? h.userProfiles : []).forEach(function (p) {
        if (p && isValidInterfaceName(p.name)) profileNames[p.name] = true;
      });
      var users = Array.isArray(h.users) ? h.users : [];
      if (users.length === 0) {
        out.push(warn('hs.users', 'هیچ کاربر هات‌اسپاتی تعریف نشده است؛ دست‌کم یک کاربر بسازید.'));
      }
      var uSeen = {};
      users.forEach(function (u, i) {
        if (!u || typeof u !== 'object') {
          out.push(err('hs.users', 'ساختار کاربر هات‌اسپات #' + (i + 1) + ' نامعتبر است.'));
          return;
        }
        var lbl = u.name || ('کاربر#' + (i + 1));
        if (u.profile && (!isValidInterfaceName(u.profile) || !profileNames[u.profile])) {
          out.push(err('hs.users', 'پروفایل کاربر «' + u.name + '» معتبر نیست یا تعریف نشده است.'));
        }
        if (!u.name || String(u.name).trim() === '') {
          out.push(err('hs.users', 'نام کاربری کاربر #' + (i + 1) + ' خالی است.'));
        } else if (!/^[A-Za-z0-9._@+-]{1,64}$/.test(String(u.name))) {
          out.push(err('hs.users', 'نام کاربری هات‌اسپات فقط می‌تواند شامل حروف لاتین، عدد و . _ @ + - باشد.'));
        } else if (uSeen[u.name]) {
          out.push(err('hs.users', 'نام کاربری «' + u.name + '» تکراری است.'));
        } else {
          uSeen[u.name] = true;
        }
        if (u.rateLimit && !isValidRateLimit(u.rateLimit)) {
          out.push(err('hs.users', 'محدودیت سرعت کاربر «' + lbl + '» (' + u.rateLimit + ') نامعتبر است. نمونه: 2M/2M یا 256k/1M'));
        }
      });
      (Array.isArray(h.userProfiles) ? h.userProfiles : []).forEach(function (p, i) {
        if (!p || !isValidInterfaceName(p.name)) {
          out.push(err('hs.users', 'نام پروفایل هات‌اسپات #' + (i + 1) + ' نامعتبر است.'));
        }
        if (p && p.sharedUsers !== undefined && (!Number.isInteger(Number(p.sharedUsers)) || Number(p.sharedUsers) < 1)) {
          out.push(err('hs.users', 'Shared Users پروفایل باید عدد صحیح مثبت باشد.'));
        }
        if (p && p.rateLimit && !isValidRateLimit(p.rateLimit)) {
          out.push(err('hs.users', 'محدودیت سرعت پروفایل «' + (p.name || '#' + (i + 1)) + '» نامعتبر است.'));
        }
      });
      // همپوشانی شبکه‌ی هات‌اسپات با WAN ایستا
      if (cfg.wan && cfg.wan.type === 'static' && isValidCIDR(cfg.wan.ip) && isValidCIDR(h.network) && cidrsOverlap(cfg.wan.ip, h.network)) {
        out.push(err('hs.network', 'شبکه‌ی هات‌اسپات با زیرشبکه‌ی WAN همپوشانی دارد.'));
      }
    }

    /* ------------------- امکانات افزوده (اختیاری) ------------------- */
    var extras = cfg.extras || {};
    var knownSubnets = [];
    var knownGateways = [];
    if (scenario === 'basic' || scenario === 'beginner') {
      if (isValidCIDR(cfg.lan && cfg.lan.ip)) {
        knownSubnets.push(cfg.lan.ip);
        knownGateways.push(parseCIDR(cfg.lan.ip).ip);
      }
    }
    if (scenario === 'vlan' || scenario === 'vlan-guest') {
      (cfg.vlans || []).forEach(function (v) {
        if (v && isValidCIDR(v.subnet)) {
          knownSubnets.push(v.subnet);
          if (isValidIPv4(v.gateway)) knownGateways.push(v.gateway);
        }
      });
    }
    if (scenario === 'hotspot') {
      if (isValidCIDR(cfg.hotspot && cfg.hotspot.network)) {
        knownSubnets.push(cfg.hotspot.network);
        if (isValidIPv4(cfg.hotspot.gateway)) knownGateways.push(cfg.hotspot.gateway);
      }
    }
    if (cfg.features && cfg.features.hotspot && isValidCIDR(cfg.hotspot && cfg.hotspot.network)) { knownSubnets.push(cfg.hotspot.network); if (isValidIPv4(cfg.hotspot.gateway)) knownGateways.push(cfg.hotspot.gateway); }
    checkPortForward(extras.portForward, knownSubnets, knownGateways, out, cfg.wan);
    if (extras.portForward && extras.portForward.enabled && Array.isArray(extras.portForward.rules) &&
        (scenario === 'vlan' || scenario === 'vlan-guest')) {
      extras.portForward.rules.forEach(function (rule, index) {
        if (!rule || !isValidIPv4(rule.toIp)) return;
        var isolatedTarget = (cfg.vlans || []).filter(function (vn) {
          return vn && (vn.name === 'guest' || vn.name === 'cameras') &&
            isValidCIDR(vn.subnet) && cidrContainsIp(vn.subnet, rule.toIp);
        })[0];
        if (isolatedTarget) {
          var segmentLabel = isolatedTarget.name === 'guest' ? 'مهمان' : 'دوربین';
          out.push(warn('pf.rules', 'مقصد قاعده پورت فوروارد #' + (index + 1) + ' در VLAN ' + segmentLabel +
            ' قرار دارد. این قاعده سرویس دستگاه را از WAN منتشر می‌کند و برای همین سرویس، جداسازی معمول شبکه مهمان/دوربین را استثنا می‌کند؛ حتی اگر اینترنت خروجی دوربین‌ها مسدود باشد.'));
        }
      });
    }
    var system = cfg.system || {};
    if (system.ntp && system.ntp.enabled) {
      [system.ntp.primary, system.ntp.secondary].filter(Boolean).forEach(function (host) {
        var value = String(host).trim();
        var validHostname = value.length <= 253 && value.split('.').every(function (label) {
          return /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/.test(label);
        });
        if (String(cfg.routerosVersion) === '6' ? !isValidIPv4(value) : !(isValidIPv4(value) || validHostname)) {
          out.push(err('system.ntp', String(cfg.routerosVersion) === '6'
            ? 'RouterOS v6 فقط آدرس IPv4 برای NTP می‌پذیرد؛ به‌جای نام دامنه، IP سرور را وارد کنید: ' + host
            : 'نام یا آدرس سرور NTP نامعتبر است: ' + host));
        }
      });
      if (!system.ntp.primary) out.push(err('system.ntp', 'سرور اصلی NTP را وارد کنید.'));
    }
    if (system.adminUser && system.adminUser.enabled && !/^[A-Za-z0-9._-]{3,32}$/.test(String(system.adminUser.name || ''))) out.push(err('system.adminUser', 'نام کاربر مدیریتی باید ۳ تا ۳۲ نویسه معتبر باشد.'));

    checkSecurity(extras.security, out);
    checkBandwidth(extras.bandwidth, out);
    if (cfg.dns && cfg.dns.allowRemote === true && !(extras.security && extras.security.enabled)) {
      out.push(warn('dns.allowRemote', 'DNS Remote Requests فعال است اما بسته امنیتی فعال نیست؛ برای جلوگیری از تبدیل روتر به DNS Resolver عمومی، دسترسی DNS از WAN را با فایروال محدود کنید.'));
    }

    // هویت روتر
    if (cfg.identity !== undefined && cfg.identity !== null && String(cfg.identity).trim() === '') {
      out.push(warn('identity', 'نام روتر (Identity) خالی است؛ پیشنهاد می‌شود نامی مشخص انتخاب کنید.'));
    }

    if (ProjectModel && ProjectModel.validate) ProjectModel.validate(cfg).forEach(function (issue) { out.push(issue); });
    return out;
  }

  function errorsOf(issues) { return issues.filter(function (i) { return i.level === 'error'; }); }
  function warningsOf(issues) { return issues.filter(function (i) { return i.level === 'warning'; }); }

  return {
    isValidIPv4: isValidIPv4,
    ipToInt: ipToInt,
    intToIp: intToIp,
    isValidPrefix: isValidPrefix,
    prefixToMask: prefixToMask,
    parseCIDR: parseCIDR,
    isValidCIDR: isValidCIDR,
    cidrContainsIp: cidrContainsIp,
    isNetworkOrBroadcast: isNetworkOrBroadcast,
    isValidVlanId: isValidVlanId,
    isValidInterfaceName: isValidInterfaceName,
    isValidLeaseTime: isValidLeaseTime,
    isValidRateLimit: isValidRateLimit,
    rangesOverlap: rangesOverlap,
    ipInRange: ipInRange,
    rangeInsideCIDR: rangeInsideCIDR,
    cidrsOverlap: cidrsOverlap,
    checkPortConflicts: checkPortConflicts,
    checkSubnetConflicts: checkSubnetConflicts,
    dhcpRangeConflictsWithGateway: dhcpRangeConflictsWithGateway,
    isValidPort: isValidPort,
    isValidRate: isValidRate,
    checkPortForward: checkPortForward,
    checkSecurity: checkSecurity,
    checkBandwidth: checkBandwidth,
    validateProject: validateProject,
    errorsOf: errorsOf,
    warningsOf: warningsOf,
  };
});
