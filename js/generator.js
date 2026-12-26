/*
 * generator.js — منطق خالص تولید دستورهای RouterOS (بدون DOM)
 * Pure RouterOS command generation for mikrotik-config. Runs in browser AND node.
 *
 * اصل امنیتی: این ماژول «فقط متن» تولید می‌کند. هیچ اتصالی به روتر وجود ندارد
 * و هیچ دستوری اجرا نمی‌شود؛ اعمال خروجی کاملاً به عهده‌ی کاربر است.
 */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory();
  } else {
    root.MikroTikGenerator = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var SCENARIO_TITLES = {
    'basic': 'راه‌اندازی پایه',
    'vlan': 'راه‌اندازی پایه + VLAN',
    'vlan-guest': 'راه‌اندازی پایه + VLAN + شبکه‌ی مهمان',
    'beginner': 'راه‌اندازی اولیه برای مبتدیان',
    'hotspot': 'تنظیمات کاربران هات‌اسپات',
  };

  var SEP = '# ' + new Array(69).join('=');

  function q(name) {
    // RouterOS quoted strings: escape backslash, quote and variable marker; strip line breaks.
    var s = String(name === undefined || name === null ? '' : name);
    s = s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\$/g, '\\$').replace(/[\r\n]/g, ' ');
    return '"' + s + '"';
  }

  function verNote(v, fa6, fa7) {
    return '# [تفاوت نسخه] ' + (v === '6' ? fa6 : fa7);
  }

  /** اینترفیس خروجی به اینترنت — برای PPPoE اینترفیس pppoe است نه پورت فیزیکی */
  function outIface(cfg) {
    return cfg.wan && cfg.wan.type === 'pppoe' ? 'pppoe-out1' : cfg.wan.name;
  }

  function wanOutputInterfaces(cfg) {
    if (cfg.multiWan && cfg.multiWan.enabled === true) {
      return (cfg.multiWan.connections || []).map(function (wan) {
        return wan.type === 'pppoe' ? 'pppoe-' + wan.name : wan.name;
      });
    }
    return [outIface(cfg)];
  }

  function wanOutputMatch(cfg) {
    return cfg.multiWan && cfg.multiWan.enabled === true
      ? 'out-interface-list=WAN'
      : 'out-interface=' + outIface(cfg);
  }

  function wanInputMatch(cfg) {
    return cfg.multiWan && cfg.multiWan.enabled === true
      ? 'in-interface-list=WAN'
      : 'in-interface=' + outIface(cfg);
  }

  function multiWanSection(cfg) {
    var plan = cfg.multiWan;
    var list = plan.connections || [];
    var out = [];
    out.push('# --- Multi-WAN Failover: مسیر‌یابی بازگشتی با بررسی دسترسی اینترنت ---');
    out.push('# هر مقصد بررسی فقط از WAN خودش قابل دسترسی است؛ Default Route با distance اولویت را تعیین می‌کند.');
    out.push('# مسیرهای probe دارای scope=10 و مسیرهای پیش‌فرض دارای target-scope=11 هستند.');
    list.slice().sort(function (a, b) { return Number(a.priority) - Number(b.priority); }).forEach(function (wan) {
      var physical = wan.interface;
      var logical = wan.name;
      var pppoe = 'pppoe-' + logical;
      var probeComment = 'mw-probe-' + logical;
      var defaultComment = 'mw-default-' + logical;
      var targetRoute = '/ip route add dst-address=' + wan.checkTarget + '/32 ';
      out.push('');
      out.push('# WAN ' + wan.priority + ': ' + logical + ' (' + wan.type.toUpperCase() + ') — مقصد سلامت ' + wan.checkTarget);
      if (physical !== logical) out.push('/interface set [find name=' + physical + '] name=' + logical);
      if (wan.type === 'dhcp') {
        var peerDns = wan.usePeerDns === false ? 'no' : 'yes';
        var script = ':local r [/ip route find where comment="' + probeComment + '"]; ' +
          ':if ($bound = 1) do={ :if ([:len $r] = 0) do={ /ip route add dst-address=' + wan.checkTarget + '/32 gateway=$"gateway-address" scope=10 comment="' + probeComment + '"; } else={ /ip route set $r gateway=$"gateway-address"; } } else={ :if ([:len $r] > 0) do={ /ip route remove $r; } };';
        out.push('/ip dhcp-client add interface=' + logical + ' add-default-route=no use-peer-dns=' + peerDns +
          ' disabled=no script={' + script + '} comment=' + q('Multi-WAN DHCP ' + logical));
        out.push('# با هر Lease یا تغییر Gateway، مسیر probe به‌روز می‌شود؛ هنگام قطع Lease حذف خواهد شد.');
      } else if (wan.type === 'static') {
        out.push('/ip address add address=' + wan.ip + ' interface=' + logical + ' comment=' + q('Multi-WAN Static ' + logical));
        out.push(targetRoute + 'gateway=' + wan.gateway + ' scope=10 comment=' + q(probeComment));
      } else if (wan.type === 'pppoe') {
        var svc = wan.pppoeService ? ' service-name=' + q(wan.pppoeService) : '';
        out.push('/interface pppoe-client add name=' + pppoe + ' interface=' + logical + ' user=' + q(wan.pppoeUser) +
          svc + ' add-default-route=no disabled=no comment=' + q('Multi-WAN PPPoE ' + logical));
        out.push('# رمز PPPoE را پس از ساخت، فقط در خود روتر و از طریق WinBox تنظیم کنید؛ این ابزار رمز دریافت نمی‌کند.');
        out.push(targetRoute + 'gateway=' + pppoe + ' scope=10 comment=' + q(probeComment));
      }
      out.push('/ip route add dst-address=0.0.0.0/0 gateway=' + wan.checkTarget +
        ' target-scope=11 check-gateway=ping distance=' + wan.priority + ' comment=' + q(defaultComment));
    });
    if (cfg.routerosVersion === '7') {
      var hc = plan.healthCheck || {};
      out.push('');
      out.push('# تنظیم سراسری زمان‌بندی بررسی Ping برای مسیرها (بر RouterOS v7).');
      out.push('/routing/settings set check-gateway-ping-interval=' + hc.interval + ' check-gateway-ping-timeout=' + hc.timeout);
    } else {
      out.push('');
      out.push('# RouterOS v6: زمان‌بندی check-gateway=ping با مقادیر داخلی خود RouterOS انجام می‌شود؛');
      out.push('# مقادیر interval/timeout فرم در v6 اعمال نمی‌شوند.');
    }
    out.push('# با بازگشت پاسخ مقصد WAN اصلی، route با distance کمتر دوباره Active و ترجیح داده می‌شود.');
    out.push('# Failover مسیرهای جدید را جابه‌جا می‌کند؛ نشست‌های فعال ممکن است هنگام تغییر WAN قطع شوند.');
    return out;
  }

  function wanSetupLines(cfg) {
    return cfg.multiWan && cfg.multiWan.enabled === true ? multiWanSection(cfg) : wanSection(cfg);
  }

  function identCmd(cfg) {
    var out = [];
    out.push('# --- هویت روتر ---');
    out.push('# نام روتر در WinBox/هدر ترمینال نمایش داده می‌شود. (در هر دو نسخه یکسان)');
    if (cfg.identity && String(cfg.identity).trim() !== '') {
      out.push('/system identity set name=' + q(cfg.identity));
    } else {
      out.push('# (نام روتر خالی است؛ هویت تغییر داده نمی‌شود)');
    }
    return out;
  }

  function wanSection(cfg) {
    var v = cfg.routerosVersion;
    var wan = cfg.wan;
    var out = [];
    out.push('# --- اینترفیس WAN (اینترنت) ---');
    out.push('# پورت فیزیکی ' + wan.interface + ' به‌عنوان درگاه اینترنت انتخاب شده و به «' + wan.name + '» تغییر نام می‌یابد.');
    if (wan.interface !== wan.name) {
      out.push('/interface set [find name=' + wan.interface + '] name=' + wan.name);
    } else {
      out.push('# (نام اینترفیس WAN با نام فعلی یکی است؛ نیازی به تغییر نام نیست)');
    }
    out.push('');
    if (wan.type === 'dhcp') {
      out.push('# دریافت خودکار IP اینترنت از مودم/اپراتور (DHCP Client).');
      out.push('# این دستور در هر دو نسخه‌ی v6 و v7 یکسان است.');
      var peerDns = wan.usePeerDns === false ? 'no' : 'yes';
      out.push('/ip dhcp-client add interface=' + wan.name + ' disabled=no use-peer-dns=' + peerDns + ' comment=' + q('دریافت خودکار IP اینترنت'));
      if (v === '7') {
        out.push(verNote(v,
          '',
          'در RouterOS v7 می‌توانید فاصله‌ی مسیر پیش‌فرض را با default-route-distance کنترل کنید (پیش‌فرض: 1).'));
      } else {
        out.push(verNote(v,
          'در RouterOS v6 نیز همین دستور کار می‌کند؛ اگر نسخه‌ی شما قدیمی‌تر از 6.41 است، بخش VLAN بریج متفاوت خواهد بود.',
          ''));
      }
    } else if (wan.type === 'pppoe') {
      out.push('# اتصال PPPoE — رایج‌ترین نوع اتصال در اکثر ISPهای ایران.');
      out.push('# این دستور در هر دو نسخه‌ی v6 و v7 یکسان است.');
      var svc = wan.pppoeService ? ' service-name=' + q(wan.pppoeService) : '';
      out.push('/interface pppoe-client add name=pppoe-out1 interface=' + wan.name + ' user=' + q(wan.pppoeUser) + svc + ' add-default-route=yes disabled=no comment=' + q('PPPoE - پیش از اتصال، رمز را تنظیم کنید'));
      out.push('# ⚠️ امنیت: این ابزار هیچ رمز عبوری دریافت یا تولید نمی‌کند.');
      out.push('#    پیش از اتصال، رمز اپراتور را وارد کنید:');
      out.push('#    در WinBox: منوی PPP > تب Interfaces > pppoe-out1 > فیلد Password');
      out.push('#    یا در خط فرمان، همین اینترفیس را با دستور set و پارامتر password تنظیم کنید.');
    } else {
      out.push('# آدرس IP اینترنت به‌صورت ایستا (Static).');
      out.push('/ip address add address=' + wan.ip + ' interface=' + wan.name + ' comment=' + q('آدرس IP اینترنت (ایستا)'));
      out.push('# مسیر پیش‌فرض اینترنت (در هر دو نسخه یکسان).');
      out.push('/ip route add dst-address=0.0.0.0/0 gateway=' + wan.gateway + ' comment=' + q('مسیر پیش‌فرض اینترنت'));
    }
    return out;
  }

  function lanBridgeSection(cfg, opts) {
    // opts: { bridgeName, ports, vlanFiltering (bool|null), comments }
    var out = [];
    out.push('# --- بریج شبکه‌ی داخلی ---');
    if (opts.vlanFiltering === true) {
      out.push('# vlan-filtering در ابتدا خاموش می‌ماند و در «انتهای» پیکربندی روشن می‌شود تا دسترسی قطع نشود.');
      out.push('/interface bridge add name=' + opts.bridgeName + ' vlan-filtering=no protocol-mode=rstp comment=' + q('بریج شبکه داخلی'));
    } else {
      out.push('/interface bridge add name=' + opts.bridgeName + ' comment=' + q('بریج شبکه داخلی'));
    }
    opts.ports.forEach(function (p) {
      out.push('/interface bridge port add bridge=' + opts.bridgeName + ' interface=' + p + ' comment=' + q('عضو بریج شبکه داخلی'));
    });
    return out;
  }

  function ipDhcpBlock(cfg, out, o) {
    // o: { iface, ipCidr, poolName, dhcpName, dhcpEnabled, start, end, lease, label, networkComment }
    var c = cfg;
    out.push('# آدرس IP روتر روی ' + o.label + ': ' + o.ipCidr);
    out.push('/ip address add address=' + o.ipCidr + ' interface=' + o.iface + ' comment=' + q('دروازه‌ی ' + o.label));
    out.push('');
    if (o.dhcpEnabled === false) {
      out.push('# DHCP برای ' + o.label + ' غیرفعال است؛ آدرس‌دهی باید دستی انجام شود.');
      return;
    }
    out.push('# استخر آدرس DHCP برای ' + o.label + ' (' + o.start + ' تا ' + o.end + ')');
    out.push('/ip pool add name=' + o.poolName + ' ranges=' + o.start + '-' + o.end);
    out.push('# سرور DHCP ' + o.label + ' — مدت اجاره: ' + (o.lease || '1d') + ' (در هر دو نسخه یکسان)');
    out.push('/ip dhcp-server add name=' + o.dhcpName + ' address-pool=' + o.poolName + ' interface=' + o.iface + ' lease-time=' + (o.lease || '1d') + ' disabled=no');
    var gw = o.ipCidr.split('/')[0];
    var cidr = c.dns && c.dns.servers ? String(c.dns.servers).trim() : '';
    out.push('/ip dhcp-server network add address=' + o.networkCidr + ' gateway=' + gw + (cidr ? ' dns-server=' + cidr.replace(/\s+/g, '') : ''));
  }

  function dnsSection(cfg) {
    var out = [];
    out.push('# --- سرور DNS ---');
    out.push('# درخواست DNS کلاینت‌ها به روتر هدایت می‌شود (allow-remote-requests).');
    out.push('# این دستور در هر دو نسخه‌ی v6 و v7 یکسان است؛ در v7 امکان DoH هم موجود است (اختیاری).');
    var servers = String((cfg.dns && cfg.dns.servers) || '').trim().replace(/[;\s]+/g, ',').replace(/^,|,$/g, '');
    var allow = cfg.dns && cfg.dns.allowRemote === true ? 'yes' : 'no';
    if (servers) {
      out.push('/ip dns set servers=' + servers + ' allow-remote-requests=' + allow);
    } else {
      out.push('/ip dns set allow-remote-requests=' + allow + ' comment=' + q('DNS از WAN دریافت می‌شود'));
    }
    return out;
  }

  function vpnLocalNetworks(cfg) {
    var p = cfg.vpn || {}, list = Array.isArray(p.localNetworks) ? p.localNetworks.slice() : [];
    function add(value) {
      if (!value) return;
      var parsed = require_cidr(value);
      var normalized = parsed ? parsed.network + '/' + parsed.prefix : value;
      if (list.indexOf(normalized) === -1) list.push(normalized);
    }
    if ((cfg.scenario === 'basic' || cfg.scenario === 'beginner') && cfg.lan) add(cfg.lan.ip);
    if (cfg.scenario === 'vlan' || cfg.scenario === 'vlan-guest') (cfg.vlans || []).forEach(function (item) { if (item) add(item.subnet); });
    if ((cfg.scenario === 'hotspot' || (cfg.features && cfg.features.hotspot)) && cfg.hotspot) add(cfg.hotspot.network);
    return list;
  }

  function firewallAnchorCommands(menu, chain, comment, variable) {
    return [
      ':local ' + variable + ' [' + menu + ' find where chain=' + chain + '] # ' + comment,
      ':if ([:len 
    var out = [];
    out.push('# --- NAT (دسترسی به اینترنت) ---');
    if (cfg.vpn && cfg.vpn.enabled === true && cfg.vpn.protocol === 'wireguard' && cfg.vpn.mode === 'site-to-site') {
      var vp = cfg.vpn, natAnchor = 'WG-S2S-' + vp.interfaceName + '-NAT-ANCHOR';
      out.push.apply(out, firewallAnchorCommands('/ip firewall nat', 'srcnat', natAnchor, 'wgS2sNatRules'));
      ((vp.access && vp.access.allowedNetworks) || []).forEach(function (local) { (vp.remoteNetworks || []).forEach(function (remote) {
        out.push('/ip firewall nat add chain=srcnat src-address=' + local + ' dst-address=' + remote + ' action=accept' + firewallAnchorPlace(natAnchor) + ' comment=' + q('WG-S2S-' + vp.interfaceName + '-NAT-LOCAL-REMOTE'));
        out.push('/ip firewall nat add chain=srcnat src-address=' + remote + ' dst-address=' + local + ' action=accept' + firewallAnchorPlace(natAnchor) + ' comment=' + q('WG-S2S-' + vp.interfaceName + '-NAT-REMOTE-LOCAL'));
      }); });
      out.push(firewallAnchorRemove('/ip firewall nat', natAnchor));
    }
    out.push('# masquerade آدرس شبکه‌ی داخلی را برای خروج به اینترنت ترجمه می‌کند (در هر دو نسخه یکسان).');
    if (cfg.nat && cfg.nat.masquerade === false) {
      out.push('# NAT غیرفعال شده است؛ بدون NAT دسترسی به اینترنت ممکن نیست مگر مسیریابی دستی.');
    } else if (extraSrc) {
      out.push('/ip firewall nat add chain=srcnat src-address=' + extraSrc + ' action=masquerade comment=' + q('NAT شبکه داخلی'));
    } else if (cfg.multiWan && cfg.multiWan.enabled === true) {
      wanOutputInterfaces(cfg).forEach(function (iface) {
        out.push('/ip firewall nat add chain=srcnat out-interface=' + iface + ' action=masquerade comment=' + q('NAT Multi-WAN: ' + iface));
      });
    } else {
      out.push('/ip firewall nat add chain=srcnat out-interface=' + outIface(cfg) + ' action=masquerade comment=' + q('NAT: اینترنت برای شبکه داخلی'));
    }
    return out;
  }

  function ifaceListSection(cfg, lanIfaces, guestIfaces, cameraIfaces) {
    var out = [];
    out.push('# --- فهرست اینترفیس‌ها ---');
    out.push('# اگر فهرست WAN یا LAN از قبل وجود داشته باشد، خطای تکراری‌بودن ممکن است نمایش داده شود؛ اعضا را بررسی کنید.');
    out.push('/interface list add name=WAN');
    out.push('/interface list add name=LAN');
    if (guestIfaces && guestIfaces.length) out.push('/interface list add name=GUEST');
    if (cameraIfaces && cameraIfaces.length) out.push('/interface list add name=CAMERAS');
    wanOutputInterfaces(cfg).forEach(function (iface) {
      out.push('/interface list member add list=WAN interface=' + iface);
    });
    lanIfaces.forEach(function (i) {
      out.push('/interface list member add list=LAN interface=' + i);
    });
    (guestIfaces || []).forEach(function (i) {
      out.push('/interface list member add list=GUEST interface=' + i);
    });
    (cameraIfaces || []).forEach(function (i) {
      out.push('/interface list member add list=CAMERAS interface=' + i);
    });
    return out;
  }

  function safetyTail(cfg) {
    var out = [];
    out.push('# --- یادآوری‌های ایمنی (دستور نیست) ---');
    out.push('# 1) پیش از اعمال، این فایل را خط‌به‌خط بخوانید و در محیط آزمایشی تست کنید.');
    out.push('# 2) اشتباه در تنظیم WAN یا پورت trunk می‌تواند دسترسی WinBox/SSH را قطع کند؛');
    out.push('#    حتماً دسترسی فیزیکی/کنسول در دسترس داشته باشید.');
    out.push('# 3) پیش از تغییرات، از پیکربندی فعلی Backup بگیرید:');
    out.push('#    /system backup save name=before-mikrotik-config');
    out.push('# 4) بسته امنیت پایه در صورت فعال‌سازی، فایروال ورودی IPv4 را می‌سازد؛ IPv6 را جداگانه بررسی کنید.');
    out.push('# 5) در سناریوی VLAN، RouterOS v6 باید نسخه 6.41 یا جدیدتر باشد؛ نسخه‌های قدیمی‌تر پشتیبانی نمی‌شوند.');
    return out;
  }

  /* ------------------------------ سناریوها ------------------------------ */

  function buildBasic(cfg) {
    var out = [];
    var lan = cfg.lan;
    var lanCidr = require_cidr(lan.ip);
    var sections = [];

    sections.push({ title: 'هویت روتر', lines: identCmd(cfg) });
    sections.push({ title: 'اینترفیس WAN', lines: wanSetupLines(cfg) });

    var bridge = lanBridgeSection(cfg, { bridgeName: lan.name, ports: lan.ports, vlanFiltering: null });
    bridge.push('');
    ipDhcpBlock(cfg, bridge, {
      iface: lan.name,
      ipCidr: lan.ip,
      networkCidr: lanCidr ? (lanCidr.network + '/' + lanCidr.prefix) : lan.ip,
      poolName: 'pool-lan',
      dhcpName: 'dhcp-lan',
      dhcpEnabled: lan.dhcpEnabled,
      start: lan.dhcpStart,
      end: lan.dhcpEnd,
      lease: lan.lease,
      label: 'شبکه‌ی داخلی (LAN)',
    });
    sections.push({ title: 'شبکه‌ی داخلی (بریج، IP و DHCP)', lines: bridge });

    sections.push({ title: 'DNS', lines: dnsSection(cfg) });
    sections.push({ title: 'NAT', lines: natSection(cfg) });
    sections.push({ title: 'فهرست اینترفیس‌ها', lines: ifaceListSection(cfg, [lan.name]) });
    sections.push({ title: 'یادآوری ایمنی', lines: safetyTail(cfg) });
    return sections;
  }

  function buildVlan(cfg, withGuest) {
    var v = cfg.routerosVersion;
    var bridgeName = cfg.bridge.name;
    var vlans = cfg.vlans;
    var ports = cfg.ports;
    var sections = [];

    sections.push({ title: 'هویت روتر', lines: identCmd(cfg) });
    sections.push({ title: 'اینترفیس WAN', lines: wanSetupLines(cfg) });

    // بریج و پورت‌ها
    var b = [];
    b.push('# --- بریج و پورت‌ها (VLAN Filtering) ---');
    b.push('# vlan-filtering ابتدا خاموش است و فقط در انتهای این بخش روشن می‌شود تا ارتباط شما قطع نشود.');
    b.push('/interface bridge add name=' + bridgeName + ' vlan-filtering=no protocol-mode=rstp comment=' + q('بریج VLAN آگاه'));
    ports.forEach(function (p) {
      if (!p.isTrunk && !p.isAccess && (!p.tagged || p.tagged.length === 0) && (p.untagged === null || p.untagged === undefined)) return;
      if (p.isTrunk) {
        var trunkNative = p.untagged !== null && p.untagged !== undefined && p.untagged !== '';
        b.push('/interface bridge port add bridge=' + bridgeName + ' interface=' + p.interface +
          (trunkNative ? ' pvid=' + p.untagged + ' frame-types=admit-all' : ' frame-types=admit-only-vlan-tagged') +
          ' ingress-filtering=yes comment=' + q(trunkNative ? 'ترانک با Native VLAN ' + p.untagged : 'ترانک (فقط تگ‌دار)'));
      } else if (p.isAccess) {
        var isHybrid = p.tagged && p.tagged.length > 0;
        b.push('/interface bridge port add bridge=' + bridgeName + ' interface=' + p.interface +
          ' pvid=' + p.untagged + (isHybrid ? ' frame-types=admit-all' : ' frame-types=admit-only-vlan-untagged-and-priority-tagged') +
          ' ingress-filtering=yes comment=' +
          q(isHybrid ? 'پورت ترکیبی با Native VLAN ' + p.untagged : 'دسترسی (untagged) به VLAN ' + p.untagged));
      } else if (p.tagged && p.tagged.length > 0) {
        b.push('/interface bridge port add bridge=' + bridgeName + ' interface=' + p.interface +
          ' ingress-filtering=yes comment=' + q('عضو بریج (ترکیبی)'));
      }
    });
    b.push('');
    b.push('# جدول VLAN بریج: بریج خودش عضو tagged همه‌ی VLANهاست (چون درگاه روتر روی آن است).');
    vlans.forEach(function (vn) {
      var tagged = [bridgeName];
      var untagged = [];
      ports.forEach(function (p) {
        if ((p.tagged || []).map(Number).indexOf(Number(vn.id)) !== -1 && tagged.indexOf(p.interface) === -1) {
          tagged.push(p.interface);
        }
        if (p.untagged !== null && p.untagged !== undefined && Number(p.untagged) === Number(vn.id)) {
          if (untagged.indexOf(p.interface) === -1) untagged.push(p.interface);
        }
      });
      var line = '/interface bridge vlan add bridge=' + bridgeName + ' vlan-ids=' + vn.id + ' tagged=' + tagged.join(',');
      if (untagged.length) line += ' untagged=' + untagged.join(',');
      b.push(line);
    });
    b.push('');
    b.push('# ⚠️ فقط پس از بررسی جدول بالا، VLAN Filtering را روشن کنید.');
    b.push('# اگر پورت trunk یا دسترسی را اشتباه ببندید، ارتباط شما با روتر قطع می‌شود.');
    if (v === '6') {
      b.push('');
      b.push(verNote(v,
        'در RouterOS v6 قدیمی‌تر از 6.41 مدل VLAN بریج متفاوت است و دستورهای frame-types/ingress-filtering معتبر نیستند؛',
        ''));
      b.push(verNote(v,
        'همچنین در برخی دستگاه‌های v6 با سوییچ‌چیپ، برای offload سخت‌افزاری باید /interface ethernet switch را جداگانه پیکربندی کنید (خارج از محدوده‌ی این ابزار).',
        ''));
    } else {
      b.push('');
      b.push(verNote(v,
        '',
        'در RouterOS v7 در دستگاه‌های پشتیبانی‌کننده (مثلاً CRS3xx)، offload سخت‌افزاری VLAN به‌صورت خودکار روی بریج فعال می‌شود؛'));
      b.push(verNote(v,
        '',
        'در دستگاه‌های قدیمی‌تر مبتنی بر v6، پیکربندی سوییچ‌چیپ (/interface ethernet switch) لازم است که با v7 متفاوت است.'));
    }
    sections.push({ title: 'بریج، پورت‌ها و VLAN Filtering', lines: b });

    // VLAN interface ها + IP + DHCP
    var vi = [];
    vi.push('# --- اینترفیس‌های VLAN، آدرس IP و DHCP هر شبکه ---');
    vlans.forEach(function (vn) {
      var ifName = 'vlan' + vn.id + '-' + vn.name;
      var cidr = require_cidr(vn.subnet);
      vi.push('');
      vi.push('# ===== VLAN ' + vn.id + ' «' + vn.name + '» =====');
      vi.push('/interface vlan add name=' + ifName + ' vlan-id=' + vn.id + ' interface=' + bridgeName + ' comment=' + q('VLAN ' + vn.id + ' - ' + vn.name));
      ipDhcpBlock(cfg, vi, {
        iface: ifName,
        ipCidr: vn.subnet && vn.gateway ? (vn.gateway + '/' + (cidr ? cidr.prefix : 24)) : vn.subnet,
        networkCidr: cidr ? (cidr.network + '/' + cidr.prefix) : vn.subnet,
        poolName: 'pool-vlan' + vn.id,
        dhcpName: 'dhcp-vlan' + vn.id,
        dhcpEnabled: vn.dhcpEnabled,
        start: vn.dhcpStart,
        end: vn.dhcpEnd,
        lease: vn.lease,
        label: 'VLAN ' + vn.id + ' «' + vn.name + '»',
      });
    });
    sections.push({ title: 'شبکه‌های VLAN', lines: vi });

    // فهرست‌ها باید پیش از قواعد فایروال ساخته شوند تا ارجاع به LAN/GUEST معتبر باشد.
    var guestIfaces = [];
    var cameraIfaces = [];
    var lanIfaces = vlans.filter(function (vn) {
      var ifaceName = 'vlan' + vn.id + '-' + vn.name;
      if (withGuest && Number(vn.id) === Number(cfg.guest && cfg.guest.vlanId)) {
        guestIfaces.push(ifaceName);
        return false;
      }
      if (vn.name === 'cameras' || (cfg.lan && cfg.lan.networkPlan && cfg.lan.networkPlan.cameras && vn.name === 'cameras')) {
        cameraIfaces.push(ifaceName);
        return false;
      }
      return true;
    }).map(function (vn) { return 'vlan' + vn.id + '-' + vn.name; });
    sections.push({ title: 'فهرست اینترفیس‌ها', lines: ifaceListSection(cfg, lanIfaces, guestIfaces, cameraIfaces) });

    // مهمان
    if (withGuest) {
      var g = cfg.guest;
      var guestVlan = vlans.filter(function (x) { return Number(x.id) === Number(g.vlanId); })[0];
      var guestIf = guestVlan ? ('vlan' + guestVlan.id + '-' + guestVlan.name) : ('vlan' + g.vlanId);
      var fr = [];
      fr.push('# --- جداسازی شبکه‌ی مهمان ---');
      fr.push('# مهمان فقط به اینترنت دسترسی دارد و نمی‌تواند به دیگر شبکه‌های داخلی سر بزند.');
      fr.push('# ترتیب قواعد مهم است؛ این دستورها در هر دو نسخه یکسان‌اند.');
      fr.push('# برای کارکرد روی زنجیره خالی یا دارای قواعد قبلی، ابتدا یک لنگر موقت در ابتدای زنجیره می‌سازیم.');
      fr.push(':local guestForwardRules [/ip firewall filter find where chain=forward]');
      fr.push(':if ([:len $guestForwardRules] > 0) do={ /ip firewall filter add chain=forward action=accept disabled=yes comment="mikrotik-config:guest-forward-anchor" place-before=[:pick $guestForwardRules 0] } else={ /ip firewall filter add chain=forward action=accept disabled=yes comment="mikrotik-config:guest-forward-anchor" }');
      fr.push('/ip firewall filter add chain=forward in-interface=' + guestIf + ' out-interface-list=LAN action=drop place-before=[find where comment="mikrotik-config:guest-forward-anchor"] comment=' + q('مهمان: ممنوعیت دسترسی به شبکه داخلی'));
      fr.push('/ip firewall filter add chain=forward in-interface=' + guestIf + ' ' + wanOutputMatch(cfg) + ' action=accept place-before=[find where comment="mikrotik-config:guest-forward-anchor"] comment=' + q('مهمان: اجازه‌ی دسترسی به اینترنت'));
      // مهمان به هیچ شبکه داخلی دسترسی ندارد؛ شبکه کارکنان نیز به‌صورت پیش‌فرض به مهمان دسترسی نمی‌گیرد.
      fr.push('/ip firewall filter add chain=forward in-interface-list=LAN out-interface=' + guestIf + ' action=drop place-before=[find where comment="mikrotik-config:guest-forward-anchor"] comment=' + q('کارکنان: جلوگیری از دسترسی مستقیم به شبکه مهمان'));
      fr.push('/ip firewall filter add chain=forward in-interface=' + guestIf + ' action=drop place-before=[find where comment="mikrotik-config:guest-forward-anchor"] comment=' + q('مهمان: مسدودسازی سایر مقصدها'));
      fr.push('/ip firewall filter remove [find where comment="mikrotik-config:guest-forward-anchor"]');
      fr.push('# شبکه مهمان از فهرست LAN جداست؛ در بسته امنیتی فقط DHCP و DNS (در صورت فعال بودن DNS روتر) مجاز می‌شوند.');
      sections.push({ title: 'شبکه‌ی مهمان', lines: fr });
    }

    // جداسازی شبکه دوربین‌ها؛ فقط NVR مشخص‌شده از شبکه کارکنان می‌تواند به دوربین‌ها متصل شود.
    if (cameraIfaces.length) {
      var cameraIf = cameraIfaces[0];
      var staffVlan = vlans.filter(function (vn) { return vn.name === 'staff'; })[0] ||
        vlans.filter(function (vn) { return vn.name !== 'guest' && vn.name !== 'cameras'; })[0];
      var nvrIp = String(cfg.lan && cfg.lan.networkPlan && cfg.lan.networkPlan.nvrIp || '').trim();
      var cameraRules = [];
      cameraRules.push('# --- جداسازی شبکه دوربین‌ها ---');
      cameraRules.push('# دسترسی دوربین‌ها به شبکه کارکنان، مهمان و سایر شبکه‌های داخلی مسدود است.');
      cameraRules.push('# فقط NVR با IP مشخص‌شده می‌تواند از شبکه کارکنان به VLAN دوربین‌ها متصل شود.');
      cameraRules.push('# قواعد با لنگر در ابتدای زنجیره forward قرار می‌گیرند تا پیش از قواعد عمومی بررسی شوند.');
      cameraRules.push(':local cameraForwardRules [/ip firewall filter find where chain=forward]');
      cameraRules.push(':if ([:len $cameraForwardRules] > 0) do={ /ip firewall filter add chain=forward action=accept disabled=yes comment="mikrotik-config:camera-forward-anchor" place-before=[:pick $cameraForwardRules 0] } else={ /ip firewall filter add chain=forward action=accept disabled=yes comment="mikrotik-config:camera-forward-anchor" }');
      if (nvrIp && staffVlan) {
        var staffIf = 'vlan' + staffVlan.id + '-' + staffVlan.name;
        var nvrPlan = cfg.lan && cfg.lan.networkPlan || {};
        if (nvrPlan.nvrRestrictPorts === true) {
          String(nvrPlan.nvrTcpPorts || '').split(',').map(function (p) { return p.trim(); }).filter(Boolean).forEach(function (port) {
            cameraRules.push('/ip firewall filter add chain=forward in-interface=' + staffIf + ' out-interface=' + cameraIf + ' src-address=' + nvrIp + ' protocol=tcp dst-port=' + port + ' connection-state=new action=accept place-before=[find where comment="mikrotik-config:camera-forward-anchor"] comment=' + q('اجازه NVR به دوربین‌ها TCP/' + port));
          });
          String(nvrPlan.nvrUdpPorts || '').split(',').map(function (p) { return p.trim(); }).filter(Boolean).forEach(function (port) {
            cameraRules.push('/ip firewall filter add chain=forward in-interface=' + staffIf + ' out-interface=' + cameraIf + ' src-address=' + nvrIp + ' protocol=udp dst-port=' + port + ' connection-state=new action=accept place-before=[find where comment="mikrotik-config:camera-forward-anchor"] comment=' + q('اجازه NVR به دوربین‌ها UDP/' + port));
          });
        } else {
          cameraRules.push('/ip firewall filter add chain=forward in-interface=' + staffIf + ' out-interface=' + cameraIf + ' src-address=' + nvrIp + ' action=accept place-before=[find where comment="mikrotik-config:camera-forward-anchor"] comment=' + q('اجازه NVR مشخص‌شده به شبکه دوربین‌ها'));
        }
        cameraRules.push('/ip firewall filter add chain=forward in-interface=' + cameraIf + ' out-interface=' + staffIf + ' dst-address=' + nvrIp + ' connection-state=established,related action=accept place-before=[find where comment="mikrotik-config:camera-forward-anchor"] comment=' + q('اجازه پاسخ دوربین‌ها به ارتباط آغازشده توسط NVR'));
      }
      var cameraInternet = !(cfg.lan && cfg.lan.networkPlan && cfg.lan.networkPlan.cameraInternet === false);
      if (cameraInternet) {
        cameraRules.push('/ip firewall filter add chain=forward in-interface=' + cameraIf + ' out-interface-list=WAN action=accept place-before=[find where comment="mikrotik-config:camera-forward-anchor"] comment=' + q('دوربین‌ها: اجازه دسترسی به اینترنت'));
      } else {
        // پاسخ سرویس‌هایی که کاربر صریحاً با Port Forward از WAN منتشر کرده، مجاز می‌ماند؛
        // اما اتصال جدیدی که خود دوربین به اینترنت آغاز کند مسدود می‌شود.
        cameraRules.push('/ip firewall filter add chain=forward in-interface=' + cameraIf + ' out-interface-list=WAN connection-state=established,related connection-nat-state=dstnat action=accept place-before=[find where comment="mikrotik-config:camera-forward-anchor"] comment=' + q('دوربین‌ها: اجازه پاسخ به اتصال Port Forward شده'));
        cameraRules.push('/ip firewall filter add chain=forward in-interface=' + cameraIf + ' out-interface-list=WAN action=drop place-before=[find where comment="mikrotik-config:camera-forward-anchor"] comment=' + q('دوربین‌ها: مسدودسازی سایر دسترسی‌ها به اینترنت'));
      }
      cameraRules.push('/ip firewall filter add chain=forward out-interface=' + cameraIf + ' in-interface-list=LAN action=drop place-before=[find where comment="mikrotik-config:camera-forward-anchor"] comment=' + q('ممنوعیت دسترسی سایر دستگاه‌های شبکه کارکنان به دوربین‌ها'));
      cameraRules.push('/ip firewall filter add chain=forward in-interface=' + cameraIf + ' out-interface-list=!WAN action=drop place-before=[find where comment="mikrotik-config:camera-forward-anchor"] comment=' + q('دوربین‌ها: ممنوعیت دسترسی به شبکه‌های داخلی'));
      cameraRules.push('/ip firewall filter remove [find where comment="mikrotik-config:camera-forward-anchor"]');
      cameraRules.push(nvrIp ? '# NVR مجاز: ' + nvrIp + ' — سایر دستگاه‌های شبکه کارکنان به دوربین‌ها دسترسی ندارند.' : '# آدرس NVR تعریف نشده است؛ دسترسی بین شبکه کارکنان و دوربین‌ها به‌صورت پیش‌فرض مسدود می‌ماند.');
      sections.push({ title: 'جداسازی شبکه دوربین‌ها', lines: cameraRules });
    }

    // جداسازی شبکه‌های مهمان/دوربین باید مستقل از بسته امنیت پایه و در هر دو پشته IPv4/IPv6 برقرار باشد.
    var securityOptions = cfg.extras && cfg.extras.security || {};
    var ipv4SecurityEnabled = securityOptions.enabled === true;
    var ipv6SecurityEnabled = ipv4SecurityEnabled && securityOptions.ipv6Enabled === true;
    var segmentSecurity = [];

    // اگر بسته امنیت IPv4 خاموش است، حداقل دسترسی این VLANها به سرویس‌های خود روتر را محدود کن.
    if (!ipv4SecurityEnabled && (guestIfaces.length || cameraIfaces.length)) {
      segmentSecurity.push('# --- محدودسازی دسترسی VLANهای مهمان/دوربین به خود روتر (IPv4) ---');
      segmentSecurity.push(':local segmentInputRules [/ip firewall filter find where chain=input]');
      segmentSecurity.push(':if ([:len $segmentInputRules] > 0) do={ /ip firewall filter add chain=input action=accept disabled=yes comment="mikrotik-config:segment-input-anchor" place-before=[:pick $segmentInputRules 0] } else={ /ip firewall filter add chain=input action=accept disabled=yes comment="mikrotik-config:segment-input-anchor" }');
      if (guestIfaces.length) {
        segmentSecurity.push('/ip firewall filter add chain=input in-interface-list=GUEST protocol=udp dst-port=67 action=accept place-before=[find where comment="mikrotik-config:segment-input-anchor"] comment=' + q('مهمان: اجازه DHCP'));
        if (cfg.dns && cfg.dns.allowRemote !== false) {
          segmentSecurity.push('/ip firewall filter add chain=input in-interface-list=GUEST protocol=udp dst-port=53 action=accept place-before=[find where comment="mikrotik-config:segment-input-anchor"] comment=' + q('مهمان: اجازه DNS UDP'));
          segmentSecurity.push('/ip firewall filter add chain=input in-interface-list=GUEST protocol=tcp dst-port=53 action=accept place-before=[find where comment="mikrotik-config:segment-input-anchor"] comment=' + q('مهمان: اجازه DNS TCP'));
        }
        segmentSecurity.push('/ip firewall filter add chain=input in-interface-list=GUEST action=drop place-before=[find where comment="mikrotik-config:segment-input-anchor"] comment=' + q('مهمان: مسدودسازی سایر دسترسی‌ها به روتر'));
      }
      if (cameraIfaces.length) {
        segmentSecurity.push('/ip firewall filter add chain=input in-interface-list=CAMERAS protocol=udp dst-port=67 action=accept place-before=[find where comment="mikrotik-config:segment-input-anchor"] comment=' + q('دوربین‌ها: اجازه DHCP'));
        if (cfg.dns && cfg.dns.allowRemote !== false) {
          segmentSecurity.push('/ip firewall filter add chain=input in-interface-list=CAMERAS protocol=udp dst-port=53 action=accept place-before=[find where comment="mikrotik-config:segment-input-anchor"] comment=' + q('دوربین‌ها: اجازه DNS UDP'));
          segmentSecurity.push('/ip firewall filter add chain=input in-interface-list=CAMERAS protocol=tcp dst-port=53 action=accept place-before=[find where comment="mikrotik-config:segment-input-anchor"] comment=' + q('دوربین‌ها: اجازه DNS TCP'));
        }
        segmentSecurity.push('/ip firewall filter add chain=input in-interface-list=CAMERAS action=drop place-before=[find where comment="mikrotik-config:segment-input-anchor"] comment=' + q('دوربین‌ها: مسدودسازی سایر دسترسی‌ها به روتر'));
      }
      segmentSecurity.push('/ip firewall filter remove [find where comment="mikrotik-config:segment-input-anchor"]');
    }

    // IPv6 مستقل از بسته امنیت کامل، برای جلوگیری از دور زدن جداسازی VLAN از طریق IPv6 فیلتر می‌شود.
    var ipv6SegmentationSupported = cfg.routerosVersion !== '6' || ipv6SecurityEnabled;
    if (!ipv6SecurityEnabled && ipv6SegmentationSupported && (guestIfaces.length || cameraIfaces.length)) {
      segmentSecurity.push('# --- جداسازی دوپشته‌ای VLANهای مهمان/دوربین (IPv6) ---');
      segmentSecurity.push('# ICMPv6 برای Neighbor Discovery و عملکرد پایه IPv6 مجاز می‌ماند؛ سایر دسترسی‌های روتر محدود می‌شوند.');
      segmentSecurity.push(':local segmentInput6Rules [/ipv6 firewall filter find where chain=input]');
      segmentSecurity.push(':if ([:len $segmentInput6Rules] > 0) do={ /ipv6 firewall filter add chain=input action=accept disabled=yes comment="mikrotik-config:segment-input6-anchor" place-before=[:pick $segmentInput6Rules 0] } else={ /ipv6 firewall filter add chain=input action=accept disabled=yes comment="mikrotik-config:segment-input6-anchor" }');
      if (guestIfaces.length) {
        segmentSecurity.push('/ipv6 firewall filter add chain=input in-interface-list=GUEST protocol=icmpv6 action=accept place-before=[find where comment="mikrotik-config:segment-input6-anchor"] comment=' + q('مهمان: اجازه ICMPv6 ضروری'));
        if (cfg.dns && cfg.dns.allowRemote !== false) {
          segmentSecurity.push('/ipv6 firewall filter add chain=input in-interface-list=GUEST protocol=udp dst-port=53 action=accept place-before=[find where comment="mikrotik-config:segment-input6-anchor"] comment=' + q('مهمان: اجازه DNS IPv6 UDP'));
          segmentSecurity.push('/ipv6 firewall filter add chain=input in-interface-list=GUEST protocol=tcp dst-port=53 action=accept place-before=[find where comment="mikrotik-config:segment-input6-anchor"] comment=' + q('مهمان: اجازه DNS IPv6 TCP'));
        }
        segmentSecurity.push('/ipv6 firewall filter add chain=input in-interface-list=GUEST action=drop place-before=[find where comment="mikrotik-config:segment-input6-anchor"] comment=' + q('مهمان: مسدودسازی سایر دسترسی‌های IPv6 به روتر'));
      }
      if (cameraIfaces.length) {
        segmentSecurity.push('/ipv6 firewall filter add chain=input in-interface-list=CAMERAS protocol=icmpv6 action=accept place-before=[find where comment="mikrotik-config:segment-input6-anchor"] comment=' + q('دوربین‌ها: اجازه ICMPv6 ضروری'));
        if (cfg.dns && cfg.dns.allowRemote !== false) {
          segmentSecurity.push('/ipv6 firewall filter add chain=input in-interface-list=CAMERAS protocol=udp dst-port=53 action=accept place-before=[find where comment="mikrotik-config:segment-input6-anchor"] comment=' + q('دوربین‌ها: اجازه DNS IPv6 UDP'));
          segmentSecurity.push('/ipv6 firewall filter add chain=input in-interface-list=CAMERAS protocol=tcp dst-port=53 action=accept place-before=[find where comment="mikrotik-config:segment-input6-anchor"] comment=' + q('دوربین‌ها: اجازه DNS IPv6 TCP'));
        }
        segmentSecurity.push('/ipv6 firewall filter add chain=input in-interface-list=CAMERAS action=drop place-before=[find where comment="mikrotik-config:segment-input6-anchor"] comment=' + q('دوربین‌ها: مسدودسازی سایر دسترسی‌های IPv6 به روتر'));
      }
      segmentSecurity.push('/ipv6 firewall filter remove [find where comment="mikrotik-config:segment-input6-anchor"]');

      segmentSecurity.push(':local segmentForward6Rules [/ipv6 firewall filter find where chain=forward]');
      segmentSecurity.push(':if ([:len $segmentForward6Rules] > 0) do={ /ipv6 firewall filter add chain=forward action=accept disabled=yes comment="mikrotik-config:segment-forward6-anchor" place-before=[:pick $segmentForward6Rules 0] } else={ /ipv6 firewall filter add chain=forward action=accept disabled=yes comment="mikrotik-config:segment-forward6-anchor" }');
      if (guestIfaces.length) {
        segmentSecurity.push('/ipv6 firewall filter add chain=forward in-interface-list=GUEST out-interface-list=!WAN action=drop place-before=[find where comment="mikrotik-config:segment-forward6-anchor"] comment=' + q('IPv6 مهمان: مسدودسازی دسترسی به شبکه‌های داخلی'));
        segmentSecurity.push('/ipv6 firewall filter add chain=forward in-interface-list=!WAN out-interface-list=GUEST action=drop place-before=[find where comment="mikrotik-config:segment-forward6-anchor"] comment=' + q('IPv6: مسدودسازی دسترسی شبکه‌های داخلی به مهمان'));
        segmentSecurity.push('/ipv6 firewall filter add chain=forward in-interface-list=WAN out-interface-list=GUEST connection-state=new action=drop place-before=[find where comment="mikrotik-config:segment-forward6-anchor"] comment=' + q('IPv6: جلوگیری از اتصال جدید WAN به مهمان'));
      }
      if (cameraIfaces.length) {
        segmentSecurity.push('/ipv6 firewall filter add chain=forward in-interface-list=CAMERAS out-interface-list=!WAN action=drop place-before=[find where comment="mikrotik-config:segment-forward6-anchor"] comment=' + q('IPv6 دوربین‌ها: مسدودسازی دسترسی به شبکه‌های داخلی'));
        segmentSecurity.push('/ipv6 firewall filter add chain=forward in-interface-list=!WAN out-interface-list=CAMERAS action=drop place-before=[find where comment="mikrotik-config:segment-forward6-anchor"] comment=' + q('IPv6: مسدودسازی دسترسی شبکه‌های داخلی به دوربین‌ها'));
        segmentSecurity.push('/ipv6 firewall filter add chain=forward in-interface-list=WAN out-interface-list=CAMERAS connection-state=new action=drop place-before=[find where comment="mikrotik-config:segment-forward6-anchor"] comment=' + q('IPv6: جلوگیری از اتصال جدید WAN به دوربین‌ها'));
      }
      if (guestIfaces.length) {
        segmentSecurity.push('/ipv6 firewall filter add chain=forward in-interface-list=WAN out-interface-list=GUEST connection-state=established,related action=accept place-before=[find where comment="mikrotik-config:segment-forward6-anchor"] comment=' + q('IPv6 مهمان: اجازه پاسخ اتصالات اینترنت'));
      }
      if (cameraIfaces.length) {
        segmentSecurity.push('/ipv6 firewall filter add chain=forward in-interface-list=WAN out-interface-list=CAMERAS connection-state=established,related action=accept place-before=[find where comment="mikrotik-config:segment-forward6-anchor"] comment=' + q('IPv6 دوربین‌ها: اجازه پاسخ اتصالات اینترنت'));
      }
      if (guestIfaces.length) {
        segmentSecurity.push('/ipv6 firewall filter add chain=forward in-interface-list=GUEST out-interface-list=WAN action=accept place-before=[find where comment="mikrotik-config:segment-forward6-anchor"] comment=' + q('IPv6 مهمان: اجازه اینترنت'));
        segmentSecurity.push('/ipv6 firewall filter add chain=forward in-interface-list=GUEST action=drop place-before=[find where comment="mikrotik-config:segment-forward6-anchor"] comment=' + q('IPv6 مهمان: مسدودسازی سایر مسیرها'));
      }
      if (cameraIfaces.length) {
        if (cfg.lan && cfg.lan.networkPlan && cfg.lan.networkPlan.cameraInternet === false) {
          segmentSecurity.push('/ipv6 firewall filter add chain=forward in-interface-list=CAMERAS out-interface-list=WAN action=drop place-before=[find where comment="mikrotik-config:segment-forward6-anchor"] comment=' + q('IPv6 دوربین‌ها: مسدودسازی اینترنت'));
        } else {
          segmentSecurity.push('/ipv6 firewall filter add chain=forward in-interface-list=CAMERAS out-interface-list=WAN action=accept place-before=[find where comment="mikrotik-config:segment-forward6-anchor"] comment=' + q('IPv6 دوربین‌ها: اجازه اینترنت'));
        }
        segmentSecurity.push('/ipv6 firewall filter add chain=forward in-interface-list=CAMERAS action=drop place-before=[find where comment="mikrotik-config:segment-forward6-anchor"] comment=' + q('IPv6 دوربین‌ها: مسدودسازی سایر مسیرها'));
      }
      segmentSecurity.push('/ipv6 firewall filter remove [find where comment="mikrotik-config:segment-forward6-anchor"]');
    }
    if (segmentSecurity.length) sections.push({ title: 'امنیت مستقل شبکه‌های تفکیک‌شده', lines: segmentSecurity });

    sections.push({ title: 'DNS', lines: dnsSection(cfg) });
    sections.push({ title: 'NAT', lines: natSection(cfg) });


    sections.push({ title: 'یادآوری ایمنی', lines: safetyTail(cfg) });
    return sections;
  }

  function buildHotspot(cfg) {
    var h = cfg.hotspot;
    var v = cfg.routerosVersion;
    var sections = [];
    var netCidr = require_cidr(h.network);

    sections.push({ title: 'هویت روتر', lines: identCmd(cfg) });
    sections.push({ title: 'اینترفیس WAN', lines: wanSetupLines(cfg) });

    var core = [];
    var existingVlan = (cfg.scenario === 'vlan' || cfg.scenario === 'vlan-guest')
      ? (cfg.vlans || []).filter(function (vn) { return h.interface === 'vlan' + vn.id + '-' + vn.name; })[0] : null;
    var hotspotPool = existingVlan ? ('pool-vlan' + existingVlan.id) : 'hs-pool';
    core.push('# --- زیرساخت هات‌اسپات (بر اساس خروجی /ip hotspot setup) ---');
    core.push('# این بخش معادل دستی «Setup Wizard» هات‌اسپات است؛ در هر دو نسخه یکسان.');
    if (existingVlan) {
      core.push('# IP و DHCP از قبل روی این VLAN ساخته شده‌اند؛ از ساخت IP/DHCP تکراری خودداری شد.');
    } else {
      core.push('/ip address add address=' + h.gateway + '/' + (netCidr ? netCidr.prefix : 24) + ' interface=' + h.interface + ' comment=' + q('دروازه‌ی هات‌اسپات'));
      core.push('/ip pool add name=hs-pool ranges=' + h.poolStart + '-' + h.poolEnd);
      core.push('/ip dhcp-server network add address=' + (netCidr ? netCidr.network + '/' + netCidr.prefix : h.network) + ' gateway=' + h.gateway + ' dns-server=' + h.gateway);
      core.push('/ip dhcp-server add name=hs-dhcp address-pool=hs-pool interface=' + h.interface + ' lease-time=' + (h.lease || '1h') + ' disabled=no');
    }
    sections.push({ title: 'آدرس IP، استخر و DHCP هات‌اسپات', lines: core });

    var prof = [];
    prof.push('# --- پروفایل و سرور هات‌اسپات ---');
    prof.push('# dns-name آدرس صفحه‌ی ورود (captive portal) است.');
    prof.push('/ip hotspot profile add name=' + h.profileName + ' hotspot-address=' + h.gateway + ' dns-name=' + q(h.dnsName || 'login.local') + ' html-directory=hotspot login-by=http-chap,cookie http-cookie-lifetime=3d');
    prof.push('/ip hotspot add name=' + h.serverName + ' interface=' + h.interface + ' address-pool=' + hotspotPool + ' profile=' + h.profileName + ' idle-timeout=' + (h.idleTimeout || '5m') + ' addresses-per-mac=' + (h.addressesPerMac || 2) + ' disabled=no');
    prof.push('# برای فعال‌سازی HTTPS ورود، گواهی SSL تعیین کنید (پیشرفته — خارج از محدوده‌ی MVP).');
    sections.push({ title: 'پروفایل و سرور هات‌اسپات', lines: prof });

    var ups = [];
    ups.push('# --- پروفایل(های) کاربران هات‌اسپات (محدودیت سرعت) ---');
    (h.userProfiles || []).forEach(function (p) {
      var line = '/ip hotspot user profile add name=' + p.name;
      if (p.rateLimit) line += ' rate-limit=' + p.rateLimit;
      if (p.sharedUsers) line += ' shared-users=' + p.sharedUsers;
      line += ' comment=' + q('پروفایل کاربران هات‌اسپات');
      ups.push(line);
    });
    sections.push({ title: 'پروفایل کاربران', lines: ups });

    var us = [];
    us.push('# --- کاربران هات‌اسپات ---');
    us.push('# ⚠️ امنیت: این ابزار هیچ رمز عبوری دریافت یا تولید نمی‌کند.');
    us.push('#    پیش از استفاده، برای هر کاربر رمز مستقل تعیین کنید:');
    us.push('#    در WinBox: منوی IP > Hotspot > تب Users > کاربر > فیلد Password');
    us.push('#    یا در خط فرمان، دستور set همین بخش را با پارامتر password اجرا کنید.');
    (h.users || []).forEach(function (u) {
      var line = '/ip hotspot user add name=' + q(u.name);
      if (u.profile) line += ' profile=' + u.profile;
      if (u.rateLimit) line += ' rate-limit=' + u.rateLimit;
      if (u.comment) line += ' comment=' + q(u.comment);
      else line += ' comment=' + q('پیش از استفاده، رمز تعیین کنید');
      us.push(line);
    });
    sections.push({ title: 'کاربران هات‌اسپات', lines: us });

    if (h.walledGarden && h.walledGarden.length) {
      var wg = [];
      wg.push('# --- Walled Garden (دسترسی بدون ورود) ---');
      wg.push('# دامنه‌های مجاز پیش از لاگین؛ در هر دو نسخه یکسان.');
      h.walledGarden.forEach(function (host) {
        wg.push('/ip hotspot walled-garden add dst-host=' + q(host) + ' action=allow comment=' + q('دسترسی آزاد'));
      });
      sections.push({ title: 'Walled Garden', lines: wg });
    }

    sections.push({ title: 'DNS', lines: dnsSection(cfg) });
    // NAT مطابق خروجی رسمی setup: با src-address برای شبکه‌ی هات‌اسپات
    var nat = [];
    nat.push('# --- NAT شبکه‌ی هات‌اسپات ---');
    nat.push('# مطابق خروجی رسمی /ip hotspot setup؛ در هر دو نسخه یکسان.');
    if (cfg.nat && cfg.nat.masquerade === false) {
      nat.push('# NAT غیرفعال شده است.');
    } else {
      nat.push('/ip firewall nat add chain=srcnat src-address=' + (netCidr ? netCidr.network + '/' + netCidr.prefix : h.network) + ' action=masquerade comment=' + q('masquerade hotspot network'));
    }
    sections.push({ title: 'NAT', lines: nat });

    // فهرست اینترفیس‌ها — برای قواعد امنیتی/فایروال (اگر از قبل ساخته‌اند، این بخش را حذف کنید)
    var hsLans = [h.interface];
    sections.push({ title: 'فهرست اینترفیس‌ها', lines: ifaceListSection(cfg, hsLans) });

    sections.push({ title: 'یادآوری ایمنی', lines: safetyTail(cfg) });

    if (v === '6') {
      sections[1].lines.push('');
      sections[1].lines.push(verNote(v,
        'دستورهای هات‌اسپات در v6 و v7 یکسان‌اند؛ فقط در نسخه‌های بسیار قدیمی v6 گزینه‌های پروفایل محدودتر است.',
        ''));
    } else {
      sections[1].lines.push('');
      sections[1].lines.push(verNote(v,
        '',
        'دستورهای هات‌اسپات در v6 و v7 یکسان‌اند؛ در v7 گزینه‌های بیشتری مثل use-radius در پروفایل موجود است.'));
    }
    return sections;
  }

  function require_cidr(cidr) {
    // نسخه‌ی محلی کوچک parseCIDR (بدون وابستگی به validation.js تا ماژول‌ها مستقل بمانند)
    if (typeof cidr !== 'string') return null;
    var m = cidr.trim().match(/^(\d{1,3}(?:\.\d{1,3}){3})\/(\d{1,2})$/);
    if (!m) return null;
    var p = m[1].split('.').map(Number);
    if (p.some(function (n) { return n > 255; })) return null;
    var prefix = Number(m[2]);
    if (prefix > 32) return null;
    var ipInt = (((p[0] << 24) >>> 0) + (p[1] << 16) + (p[2] << 8) + p[3]) >>> 0;
    var mask = prefix === 0 ? 0 : (0xFFFFFFFF << (32 - prefix)) >>> 0;
    var network = (ipInt & mask) >>> 0;
    var broadcast = (network | (~mask >>> 0)) >>> 0;
    var toIp = function (n) { return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.'); };
    return { prefix: prefix, network: toIp(network), broadcast: toIp(broadcast), ip: m[1] };
  }

  /* --------------------- امکانات افزوده (اختیاری) ------------------------- */

  /** شبکه‌های هدف برای Queueها بر اساس سناریو */
  function bandwidthTargets(cfg) {
    var targets = [];
    if (cfg.scenario === 'basic' || cfg.scenario === 'beginner') {
      var c = require_cidr(cfg.lan.ip);
      if (c) targets.push({ name: 'lan', cidr: c.network + '/' + c.prefix, label: 'شبکه‌ی داخلی' });
    } else if (cfg.scenario === 'vlan' || cfg.scenario === 'vlan-guest') {
      (cfg.vlans || []).forEach(function (v) {
        var cv = require_cidr(v.subnet);
        if (cv) targets.push({ name: 'vlan' + v.id, cidr: cv.network + '/' + cv.prefix, label: 'VLAN ' + v.id + ' «' + v.name + '»' });
      });
    } else if (cfg.scenario === 'hotspot' || (cfg.features && cfg.features.hotspot)) {
      var ch = require_cidr(cfg.hotspot.network);
      if (ch) targets.push({ name: 'hotspot', cidr: ch.network + '/' + ch.prefix, label: 'هات‌اسپات' });
    }
    if (cfg.features && cfg.features.hotspot) {
      var hc = require_cidr(cfg.hotspot && cfg.hotspot.network);
      if (hc && !targets.some(function (t) { return t.cidr === hc.network + '/' + hc.prefix; })) targets.push({ name: 'hotspot', cidr: hc.network + '/' + hc.prefix, label: 'هات‌اسپات' });
    }
    return targets;
  }

  function wireguardSiteToSiteSection(cfg) {
    var p = cfg.vpn, peer = p.peers[0], out = [];
    var allowed = [peer.tunnelAddress].concat(p.remoteNetworks || []).join(',');
    out.push('# --- WireGuard Site-to-Site (RouterOS v7) ---');
    out.push('# این بخش فقط روی همین روتر اجرا می‌شود؛ برای سمت مقابل، مقادیر محلی/راه‌دور را معکوس کنید.');
    out.push('# ابتدا Interface را بسازید؛ Private Key توسط خود RouterOS تولید می‌شود و هرگز در این فایل قرار نمی‌گیرد.');
    if (p.bootstrapComplete === true) {
      out.push('# Interface و آدرس تونل قبلاً با فایل Bootstrap ساخته شده‌اند؛ در این مرحله دوباره ساخته نمی‌شوند.');
    } else {
      out.push('/interface wireguard add name=' + p.interfaceName + ' listen-port=' + Number(p.listenPort) + ' mtu=1420 comment=' + q('WG-S2S-' + p.interfaceName + '-IFACE'));
      out.push('/ip address add address=' + p.tunnelAddress + ' interface=' + p.interfaceName + ' comment=' + q('WG-S2S-' + p.interfaceName + '-ADDR'));
      out.push('# پس از ساخت Interface، Public Key محلی را با دستور زیر مشاهده کنید:');
      out.push('# /interface wireguard print detail where name=' + p.interfaceName);
    }
    out.push('/interface wireguard peers add interface=' + p.interfaceName + ' public-key=' + q(peer.publicKey) + ' endpoint-address=' + p.endpointAddress + ' endpoint-port=' + Number(p.endpointPort) + ' allowed-address=' + allowed + ' persistent-keepalive=25s comment=' + q('WG-S2S-' + p.interfaceName + '-PEER'));
    (p.remoteNetworks || []).forEach(function (network) { out.push('/ip route add dst-address=' + network + ' gateway=' + p.interfaceName + ' comment=' + q('WG-S2S-' + p.interfaceName + '-ROUTE')); });
    var inputAnchor = 'WG-S2S-' + p.interfaceName + '-INPUT-ANCHOR';
    var forwardAnchor = 'WG-S2S-' + p.interfaceName + '-FORWARD-ANCHOR';
    out.push.apply(out, firewallAnchorCommands('/ip firewall filter', 'input', inputAnchor, 'wgS2sInputRules'));
    out.push.apply(out, firewallAnchorCommands('/ip firewall filter', 'forward', forwardAnchor, 'wgS2sForwardRules'));
    if (!(cfg.extras && cfg.extras.security && cfg.extras.security.enabled)) {
      out.push('/ip firewall filter add chain=input in-interface-list=WAN protocol=udp dst-port=' + Number(p.listenPort) + ' action=accept' + firewallAnchorPlace(inputAnchor) + ' comment=' + q('WG-S2S-' + p.interfaceName + '-INPUT'));
    }
    out.push('/ip firewall filter add chain=input in-interface=' + p.interfaceName + ' action=drop' + firewallAnchorPlace(inputAnchor) + ' comment=' + q('WG-S2S-' + p.interfaceName + '-INPUT-DROP'));
    var forwardRules = [];
    ((p.access && p.access.allowedNetworks) || []).forEach(function (local) { (p.remoteNetworks || []).forEach(function (remote) {
      forwardRules.push('/ip firewall filter add chain=forward in-interface=' + p.interfaceName + ' src-address=' + remote + ' dst-address=' + local + ' action=accept' + firewallAnchorPlace(forwardAnchor) + ' comment=' + q('WG-S2S-' + p.interfaceName + '-FWD-IN'));
      forwardRules.push('/ip firewall filter add chain=forward out-interface=' + p.interfaceName + ' src-address=' + local + ' dst-address=' + remote + ' action=accept' + firewallAnchorPlace(forwardAnchor) + ' comment=' + q('WG-S2S-' + p.interfaceName + '-FWD-OUT'));
    }); });
    forwardRules.push('/ip firewall filter add chain=forward in-interface=' + p.interfaceName + ' action=drop' + firewallAnchorPlace(forwardAnchor) + ' comment=' + q('WG-S2S-' + p.interfaceName + '-FWD-DROP-IN'));
    forwardRules.push('/ip firewall filter add chain=forward out-interface=' + p.interfaceName + ' action=drop' + firewallAnchorPlace(forwardAnchor) + ' comment=' + q('WG-S2S-' + p.interfaceName + '-FWD-DROP-OUT'));
    forwardRules.forEach(function (rule) { out.push(rule); });
    out.push(firewallAnchorRemove('/ip firewall filter', inputAnchor));
    out.push(firewallAnchorRemove('/ip firewall filter', forwardAnchor));
    out.push('# اینترفیس WireGuard عضو LAN یا Interface List مدیریت نمی‌شود؛ دسترسی مدیریتی از تونل باز نیست.');
    out.push('# سمت مقابل باید به‌صورت معکوس تنظیم شود و Public Key این روتر را به‌عنوان Peer ثبت کند.');
    return [{ title: 'WireGuard Site-to-Site', lines: out }];
  }

  function buildExtras(cfg) {
    var out = [];
    var ex = cfg.extras || {};

    // ۱) پورت فوروارد
    var pf = ex.portForward;
    if (pf && pf.enabled && pf.rules && pf.rules.length) {
      var l = [];
      l.push('# --- پورت فوروارد: دسترسی از اینترنت به سرویس‌های داخلی (DVR، دوربین، سرور…) ---');
      l.push('# ⚠️ هشدارها:');
      l.push('#  * برای دسترسی پایدار معمولاً به IP عمومی ثابت نیاز دارید؛ با تغییر IP اینترنت، دسترسی قطع می‌شود.');
      l.push('#  * هر سرویس منتشرشده در معرض اینترنت است: پورت‌های غیرپیش‌فرض و رمز قوی انتخاب کنید.');
      if (pf.hairpin === true) {
        l.push('# Hairpin NAT فعال است؛ فقط برای کلاینت‌های LAN و زمانی که IP عمومی روی خود MikroTik باشد.');
      } else {
        l.push('# Hairpin NAT غیرفعال است؛ کاربران LAN از IP خصوصی یا VPN استفاده کنند.');
      }
      l.push('# این دستورها در هر دو نسخه‌ی v6 و v7 یکسان‌اند.');
      pf.rules.forEach(function (r) {
        var protos = (r.protocol === 'tcp,udp' || r.protocol === 'both') ? ['tcp', 'udp'] : [r.protocol];
        protos.forEach(function (pr) {
          l.push('/ip firewall nat add chain=dstnat protocol=' + pr + ' dst-address-type=local dst-port=' + r.dstPort +
            ' ' + wanInputMatch(cfg) + ' action=dst-nat to-addresses=' + r.toIp +
            ' to-ports=' + (r.toPort || r.dstPort) + ' comment=' + q('فوروارد ' + (r.name || 'سرویس داخلی')));
          if (pf.hairpin === true) {
            l.push('/ip firewall nat add chain=dstnat protocol=' + pr + ' dst-address-type=local dst-port=' + r.dstPort +
              ' in-interface-list=LAN action=dst-nat to-addresses=' + r.toIp + ' to-ports=' + (r.toPort || r.dstPort) +
              ' comment=' + q('Hairpin فوروارد ' + (r.name || 'سرویس داخلی')));
            l.push('/ip firewall nat add chain=srcnat in-interface-list=LAN out-interface-list=LAN connection-nat-state=dstnat dst-address=' + r.toIp +
              ' action=masquerade comment=' + q('Hairpin NAT بازگشت ' + (r.name || 'سرویس داخلی')));
          }
        });
      });
      out.push({ title: 'پورت فوروارد', lines: l });
    }

    // ۲) بسته‌ی امنیت پایه
    var sec = ex.security;
    if (sec && sec.enabled) {
      var s = [];
      s.push('# --- بسته‌ی امنیت پایه IPv4 (محافظت از خود روتر) ---');
      s.push('# پیش از اجرا از Safe Mode (Ctrl+X) یا دسترسی فیزیکی/کنسول استفاده کنید.');
      s.push('# قواعد به ابتدای زنجیره درج می‌شوند؛ ابتدا لنگر موقت ساخته و در پایان حذف می‌شود.');
      s.push('# ترتیب نهایی: سرویس‌های ضروری مهمان، drop مهمان، established/related/untracked، invalid، LAN، ICMP اختیاری، drop نهایی.');
      s.push('# بسته IPv4؛ فایروال IPv6 فقط در صورت انتخاب صریح کاربر در همین بخش ساخته می‌شود.');
      s.push(':local inputRules [/ip firewall filter find where chain=input]');
      s.push(':if ([:len $inputRules] > 0) do={ /ip firewall filter add chain=input action=accept disabled=yes comment="mikrotik-config:input-anchor" place-before=[:pick $inputRules 0] } else={ /ip firewall filter add chain=input action=accept disabled=yes comment="mikrotik-config:input-anchor" }');
      if ((cfg.scenario === 'vlan-guest' || (cfg.features && cfg.features.guest)) && cfg.guest) {
        var guestVlanForSecurity = (cfg.vlans || []).filter(function (x) { return Number(x.id) === Number(cfg.guest.vlanId); })[0];
        if (guestVlanForSecurity) {
          s.push('/ip firewall filter add chain=input in-interface-list=GUEST protocol=udp dst-port=67 action=accept place-before=[find where comment="mikrotik-config:input-anchor"] comment=' + q('مهمان: اجازه DHCP'));
          if (cfg.dns && cfg.dns.allowRemote !== false) {
            s.push('/ip firewall filter add chain=input in-interface-list=GUEST protocol=udp dst-port=53 action=accept place-before=[find where comment="mikrotik-config:input-anchor"] comment=' + q('مهمان: اجازه DNS روی UDP'));
            s.push('/ip firewall filter add chain=input in-interface-list=GUEST protocol=tcp dst-port=53 action=accept place-before=[find where comment="mikrotik-config:input-anchor"] comment=' + q('مهمان: اجازه DNS روی TCP'));
          }
          // این قاعده عمداً قبل از established قرار می‌گیرد تا نشست مدیریتی قدیمی مهمان هم عبور نکند.
          s.push('/ip firewall filter add chain=input in-interface-list=GUEST action=drop place-before=[find where comment="mikrotik-config:input-anchor"] comment=' + q('امنیت: مسدودسازی دسترسی مهمان به روتر'));
        }
      }
      var cameraPlanForSecurity = (cfg.lan && cfg.lan.networkPlan && cfg.lan.networkPlan.cameras) || (cfg.vlans || []).some(function (vn) { return vn && vn.name === 'cameras'; });
      if (cameraPlanForSecurity) {
        // VLAN دوربین از LAN جداست؛ فقط سرویس‌های ضروری روتر برای DHCP و DNS مجاز می‌شوند.
        s.push('/ip firewall filter add chain=input in-interface-list=CAMERAS protocol=udp dst-port=67 action=accept place-before=[find where comment="mikrotik-config:input-anchor"] comment=' + q('دوربین‌ها: اجازه دریافت IP از DHCP'));
        if (cfg.dns && cfg.dns.allowRemote !== false) {
          s.push('/ip firewall filter add chain=input in-interface-list=CAMERAS protocol=udp dst-port=53 action=accept place-before=[find where comment="mikrotik-config:input-anchor"] comment=' + q('دوربین‌ها: اجازه DNS روی UDP'));
          s.push('/ip firewall filter add chain=input in-interface-list=CAMERAS protocol=tcp dst-port=53 action=accept place-before=[find where comment="mikrotik-config:input-anchor"] comment=' + q('دوربین‌ها: اجازه DNS روی TCP'));
        }
        s.push('/ip firewall filter add chain=input in-interface-list=CAMERAS action=drop place-before=[find where comment="mikrotik-config:input-anchor"] comment=' + q('دوربین‌ها: مسدودسازی دسترسی مدیریتی به روتر'));
      }
      if (cfg.vpn && cfg.vpn.enabled === true && cfg.vpn.protocol === 'wireguard' && cfg.vpn.mode === 'site-to-site') s.push('/ip firewall filter add chain=input in-interface-list=WAN protocol=udp dst-port=' + Number(cfg.vpn.listenPort) + ' action=accept place-before=[find where comment="mikrotik-config:input-anchor"] comment=' + q('WG-S2S-' + cfg.vpn.interfaceName + '-INPUT'));
      s.push('/ip firewall filter add chain=input connection-state=established,related,untracked action=accept place-before=[find where comment="mikrotik-config:input-anchor"] comment=' + q('امنیت: اجازه اتصالات برقرار و مرتبط'));
      s.push('/ip firewall filter add chain=input connection-state=invalid action=drop place-before=[find where comment="mikrotik-config:input-anchor"] comment=' + q('امنیت: حذف بسته‌های نامعتبر'));
      s.push('/ip firewall filter add chain=input in-interface-list=LAN action=accept place-before=[find where comment="mikrotik-config:input-anchor"] comment=' + q('امنیت: اجازه دسترسی از شبکه داخلی'));
      if (sec.allowIcmp !== false) {
        s.push('/ip firewall filter add chain=input in-interface-list=WAN protocol=icmp action=accept place-before=[find where comment="mikrotik-config:input-anchor"] comment=' + q('امنیت: اجازه پینگ IPv4 از اینترنت'));
      }
      s.push('/ip firewall filter add chain=input action=drop place-before=[find where comment="mikrotik-config:input-anchor"] comment=' + q('امنیت: مسدودسازی سایر دسترسی‌ها به روتر'));
      s.push('/ip firewall filter remove [find where comment="mikrotik-config:input-anchor"]');
      out.push({ title: 'بسته‌ی امنیت پایه IPv4', lines: s });

      if (sec.ipv6Enabled === true) {
        var v6 = [];
        var guestPlanForIpv6 = (cfg.scenario === 'vlan-guest' || (cfg.features && cfg.features.guest)) && cfg.guest &&
          (cfg.vlans || []).some(function (vn) { return Number(vn.id) === Number(cfg.guest.vlanId); });
        var cameraPlanForIpv6 = (cfg.lan && cfg.lan.networkPlan && cfg.lan.networkPlan.cameras) || (cfg.vlans || []).some(function (vn) { return vn && vn.name === 'cameras'; });
        v6.push('# --- فایروال پایه IPv6 ---');
        v6.push('# مدیریت روتر فقط از LAN؛ اتصال خروجی LAN به WAN مجاز؛ اتصال جدید ورودی WAN به LAN مسدود.');
        v6.push('# ICMPv6 در input برای عملکرد IPv6 پذیرفته می‌شود. در forward فقط ترافیک LAN به WAN مجاز است؛ پاسخ‌ها و خطاهای مرتبط از مسیر connection-state=related عبور می‌کنند.');
        v6.push(':local input6Rules [/ipv6 firewall filter find where chain=input]');
        v6.push(':if ([:len $input6Rules] > 0) do={ /ipv6 firewall filter add chain=input action=accept disabled=yes comment="mikrotik-config:ipv6-input-anchor" place-before=[:pick $input6Rules 0] } else={ /ipv6 firewall filter add chain=input action=accept disabled=yes comment="mikrotik-config:ipv6-input-anchor" }');
        v6.push('/ipv6 firewall filter add chain=input connection-state=established,related,untracked action=accept place-before=[find where comment="mikrotik-config:ipv6-input-anchor"] comment=' + q('IPv6: اجازه اتصالات برقرار و مرتبط'));
        v6.push('/ipv6 firewall filter add chain=input connection-state=invalid action=drop place-before=[find where comment="mikrotik-config:ipv6-input-anchor"] comment=' + q('IPv6: حذف بسته‌های نامعتبر ورودی'));
        v6.push('/ipv6 firewall filter add chain=input protocol=icmpv6 action=accept place-before=[find where comment="mikrotik-config:ipv6-input-anchor"] comment=' + q('IPv6: اجازه ICMPv6 ضروری'));
        if (cfg.dns && cfg.dns.allowRemote !== false && guestPlanForIpv6) {
          v6.push('/ipv6 firewall filter add chain=input in-interface-list=GUEST protocol=udp dst-port=53 action=accept place-before=[find where comment="mikrotik-config:ipv6-input-anchor"] comment=' + q('IPv6 مهمان: اجازه DNS روی UDP'));
          v6.push('/ipv6 firewall filter add chain=input in-interface-list=GUEST protocol=tcp dst-port=53 action=accept place-before=[find where comment="mikrotik-config:ipv6-input-anchor"] comment=' + q('IPv6 مهمان: اجازه DNS روی TCP'));
        }
        if (cfg.dns && cfg.dns.allowRemote !== false && cameraPlanForIpv6) {
          v6.push('/ipv6 firewall filter add chain=input in-interface-list=CAMERAS protocol=udp dst-port=53 action=accept place-before=[find where comment="mikrotik-config:ipv6-input-anchor"] comment=' + q('IPv6 دوربین‌ها: اجازه DNS روی UDP'));
          v6.push('/ipv6 firewall filter add chain=input in-interface-list=CAMERAS protocol=tcp dst-port=53 action=accept place-before=[find where comment="mikrotik-config:ipv6-input-anchor"] comment=' + q('IPv6 دوربین‌ها: اجازه DNS روی TCP'));
        }
        v6.push('/ipv6 firewall filter add chain=input in-interface-list=WAN protocol=udp src-port=547 dst-port=546 action=accept place-before=[find where comment="mikrotik-config:ipv6-input-anchor"] comment=' + q('IPv6: اجازه پاسخ DHCPv6 Client'));
        v6.push('/ipv6 firewall filter add chain=input in-interface-list=LAN action=accept place-before=[find where comment="mikrotik-config:ipv6-input-anchor"] comment=' + q('IPv6: اجازه مدیریت و سرویس‌ها از LAN'));
        v6.push('/ipv6 firewall filter add chain=input action=drop place-before=[find where comment="mikrotik-config:ipv6-input-anchor"] comment=' + q('IPv6: مسدودسازی سایر دسترسی‌ها به روتر'));
        v6.push('/ipv6 firewall filter remove [find where comment="mikrotik-config:ipv6-input-anchor"]');
        v6.push(':local forward6Rules [/ipv6 firewall filter find where chain=forward]');
        v6.push(':if ([:len $forward6Rules] > 0) do={ /ipv6 firewall filter add chain=forward action=accept disabled=yes comment="mikrotik-config:ipv6-forward-anchor" place-before=[:pick $forward6Rules 0] } else={ /ipv6 firewall filter add chain=forward action=accept disabled=yes comment="mikrotik-config:ipv6-forward-anchor" }');
        v6.push('/ipv6 firewall filter add chain=forward connection-state=established,related,untracked action=accept place-before=[find where comment="mikrotik-config:ipv6-forward-anchor"] comment=' + q('IPv6: اجازه ترافیک برقرار و مرتبط'));
        v6.push('/ipv6 firewall filter add chain=forward connection-state=invalid action=drop place-before=[find where comment="mikrotik-config:ipv6-forward-anchor"] comment=' + q('IPv6: حذف بسته‌های نامعتبر عبوری'));
        v6.push('/ipv6 firewall filter add chain=forward in-interface-list=LAN out-interface-list=WAN protocol=icmpv6 action=accept place-before=[find where comment="mikrotik-config:ipv6-forward-anchor"] comment=' + q('IPv6: اجازه ICMPv6 ضروری از LAN به WAN'));

        v6.push('/ipv6 firewall filter add chain=forward in-interface-list=LAN out-interface-list=WAN action=accept place-before=[find where comment="mikrotik-config:ipv6-forward-anchor"] comment=' + q('IPv6: اجازه اتصال LAN به اینترنت'));
        if (guestPlanForIpv6) {
          v6.push('/ipv6 firewall filter add chain=forward in-interface-list=GUEST out-interface-list=WAN action=accept place-before=[find where comment="mikrotik-config:ipv6-forward-anchor"] comment=' + q('IPv6: اجازه اینترنت برای شبکه مهمان'));
        }
        if (cameraPlanForIpv6) {
          var cameraInternetForIpv6 = cfg.lan && cfg.lan.networkPlan && cfg.lan.networkPlan.cameraInternet === false;
          if (cameraInternetForIpv6) {
            v6.push('/ipv6 firewall filter add chain=forward in-interface-list=CAMERAS out-interface-list=WAN action=drop place-before=[find where comment="mikrotik-config:ipv6-forward-anchor"] comment=' + q('IPv6: مسدودسازی اینترنت شبکه دوربین‌ها'));
          } else {
            v6.push('/ipv6 firewall filter add chain=forward in-interface-list=CAMERAS out-interface-list=WAN action=accept place-before=[find where comment="mikrotik-config:ipv6-forward-anchor"] comment=' + q('IPv6: اجازه اینترنت برای شبکه دوربین‌ها'));
          }
        }
        v6.push('/ipv6 firewall filter add chain=forward in-interface-list=WAN out-interface-list=LAN connection-state=new action=drop place-before=[find where comment="mikrotik-config:ipv6-forward-anchor"] comment=' + q('IPv6: جلوگیری از اتصال جدید اینترنت به LAN'));
        v6.push('/ipv6 firewall filter add chain=forward action=drop place-before=[find where comment="mikrotik-config:ipv6-forward-anchor"] comment=' + q('IPv6: مسدودسازی سایر مسیرهای عبوری'));
        v6.push('/ipv6 firewall filter remove [find where comment="mikrotik-config:ipv6-forward-anchor"]');
        out.push({ title: 'فایروال پایه IPv6', lines: v6 });
      }
    }

    // ۳) محدودسازی سرعت
    var bw = ex.bandwidth;
    if (bw && bw.enabled) {
      var b = [];
      b.push('# --- محدودسازی سرعت (Queue) ---');
      b.push('# ⚠️ اگر قاعده‌ی fasttrack-connection در فایروال دارید، ترافیک fasttrack از Queue عبور می‌کند');
      b.push('#    و محدودیت اعمال نمی‌شود؛ آن قاعده را حذف یا محدود کنید (این ابزار fasttrack نمی‌سازد).');
      b.push('#    ترتیب سقف‌ها: max-limit=آپلود/دانلود — نمونه: 5M/20M یعنی آپلود 5 و دانلود 20.');
      b.push('# این دستورها در هر دو نسخه‌ی v6 و v7 یکسان‌اند.');
      var targets = bandwidthTargets(cfg);
      if (bw.mode === 'pcq') {
        b.push('# حالت عادلانه (PCQ): هر کاربر تا سقف مشخص‌شده استفاده می‌کند و ظرفیت آزاد بین کاربران فعال تقسیم می‌شود.');
        b.push('/queue type add name=pcq-download kind=pcq pcq-rate=' + bw.perUserDown + ' pcq-classifier=dst-address comment=' + q('سقف دانلود هر کاربر'));
        b.push('/queue type add name=pcq-upload kind=pcq pcq-rate=' + bw.perUserUp + ' pcq-classifier=src-address comment=' + q('سقف آپلود هر کاربر'));
        targets.forEach(function (t) {
          b.push('/queue simple add name=limit-' + t.name + ' target=' + t.cidr +
            ' max-limit=' + bw.upRate + '/' + bw.downRate + ' queue=pcq-upload/pcq-download comment=' + q('سرعت ' + t.label));
        });
      } else {
        b.push('# حالت ساده: فقط سقف کلی برای هر شبکه (بدون تقسیم خودکار بین کاربران).');
        targets.forEach(function (t) {
          b.push('/queue simple add name=limit-' + t.name + ' target=' + t.cidr +
            ' max-limit=' + bw.upRate + '/' + bw.downRate + ' comment=' + q('سرعت ' + t.label));
        });
      }
      out.push({ title: 'محدودسازی سرعت', lines: b });
    }

    return out;
  }

  /* ------------------------------- خروجی کل ------------------------------ */

  function buildSystemSections(cfg) {
    var out = [], sys = cfg.system || {};
    if (sys.ntp && sys.ntp.enabled) {
      var n = ['# --- همگام‌سازی ساعت با NTP ---'];
      if (cfg.routerosVersion === '6') n.push('/system ntp client set enabled=yes primary-ntp=' + (sys.ntp.primary || '162.159.200.1') + ' secondary-ntp=' + (sys.ntp.secondary || '162.159.200.123'));
      else { n.push('/system ntp client set enabled=yes'); n.push('/system ntp client servers add address=' + (sys.ntp.primary || 'time.cloudflare.com')); if (sys.ntp.secondary) n.push('/system ntp client servers add address=' + sys.ntp.secondary); }
      out.push({ title: 'همگام‌سازی ساعت (NTP)', lines: n });
    }
    if (sys.adminUser && sys.adminUser.enabled) out.push({ title: 'کاربر مدیریتی جدید', lines: [
      '# حساب جدید ابتدا غیرفعال ساخته می‌شود تا بدون رمز فعال نشود.',
      '# پس از اعمال، برای حساب رمز قوی تعیین کنید و سپس disabled=no کنید.',
      '/user add name=' + q(sys.adminUser.name) + ' group=full disabled=yes comment=' + q('پس از تعیین رمز فعال شود')
    ]});
    return out;
  }

  function buildSections(cfg) {
    var sections;
    switch (cfg.scenario) {
      case 'basic':
      case 'beginner':
        sections = buildBasic(cfg);
        break;
      case 'vlan':
        sections = buildVlan(cfg, !!(cfg.features && cfg.features.guest));
        break;
      case 'vlan-guest':
        sections = buildVlan(cfg, true);
        break;
      case 'hotspot':
        sections = buildHotspot(cfg);
        break;
      default:
        return [{ title: 'خطا', lines: ['# سناریوی نامعتبر'] }];
    }
    if (cfg.scenario !== 'hotspot' && cfg.features && cfg.features.hotspot) {
      var hs = buildHotspot(cfg).filter(function (s) {
        return ['آدرس IP، استخر و DHCP هات‌اسپات','پروفایل و سرور هات‌اسپات','پروفایل کاربران','کاربران هات‌اسپات','Walled Garden'].indexOf(s.title) !== -1;
      });
      sections.splice(sections.length - 1, 0, ...hs);
    }
    var extras = buildExtras(cfg).concat(buildSystemSections(cfg));
    if (cfg.vpn && cfg.vpn.enabled === true && cfg.vpn.protocol === 'wireguard' && cfg.vpn.mode === 'site-to-site') extras = extras.concat(wireguardSiteToSiteSection(cfg));
    if (extras.length) sections.splice(sections.length - 1, 0, ...extras);
    if (cfg.scenario === 'vlan' || cfg.scenario === 'vlan-guest') {
      sections.push({ title: 'فعال‌سازی نهایی VLAN Filtering', lines: [
        '# این مرحله عمداً آخرین مرحله است: ابتدا VLAN interface، IP، DHCP و قواعد امنیتی ساخته می‌شوند.',
        '# پیش از اعمال، مطمئن شوید پورت مدیریت در VLAN صحیح قرار دارد و مسیر دسترسی به CPU/Bridge در جدول VLAN مجاز است.',
        '/interface bridge set ' + cfg.bridge.name + ' vlan-filtering=yes'
      ] });
    }
    return sections;
  }

  function headerLines(cfg, now) {
    var dateStr = (now instanceof Date ? now : new Date(now || Date.now())).toISOString();
    var out = [];
    out.push(SEP);
    out.push('#  RouterOS configuration generated by mikrotik-config');
    out.push('#  کانفیگ MikroTik ساخته‌شده با ابزار استاتیک mikrotik-config');
    out.push('#  --------------------------------------------------------------------');
    out.push('#  تاریخ تولید (UTC): ' + dateStr);
    out.push('#  نسخه‌ی هدف: RouterOS v' + cfg.routerosVersion + (cfg.routerosVersion === '6' ? ' (هدف: 6.41 یا جدیدتر)' : ''));
    out.push('#  سناریو: ' + (SCENARIO_TITLES[cfg.scenario] || cfg.scenario));
    out.push('#  --------------------------------------------------------------------');
    out.push('#  ⚠️ هشدار مهم — پیش از اعمال حتماً بخوانید:');
    out.push('#  1) این فایل را خط‌به‌خط بررسی کنید؛ ابزار هیچ دستوری را اجرا نمی‌کند و');
    out.push('#     هیچ اتصالی به روتر ندارد. اعمال تغییرات کاملاً به عهده‌ی شماست.');
    out.push('#  2) اشتباه در تنظیم اینترفیس WAN یا پورت trunk می‌تواند دسترسی راه دور');
    out.push('#     (WinBox/SSH) را قطع کند؛ حتماً در محیط آزمایشی یا با دسترسی فیزیکی/کنسول');
    out.push('#     بررسی و آزمایش کنید.');
    out.push('#  3) پیش از اعمال، از پیکربندی فعلی Backup بگیرید.');
    out.push(SEP);
    out.push('');
    return out;
  }

  function footerLines() {
    return ['', SEP, '#  پایان کانفیگ — پس از اعمال، حتماً دسترسی WinBox/SSH خود را آزمایش کنید.', SEP, ''];
  }

  /**
   * تولید خروجی کامل پروژه.
   * @param cfg پیکربندی (مدل داده‌ی ابزار)
   * @param opts { now: Date|string } برای تست‌پذیری قطعی
   * @returns { sections, rsc, text, version, scenarioTitle }
   */
  function generateProject(cfg, opts) {
    opts = opts || {};
    var sections = buildSections(cfg);
    var lines = headerLines(cfg, opts.now);
    sections.forEach(function (s) {
      lines.push(SEP);
      lines.push('# بخش: ' + s.title);
      lines.push(SEP);
      s.lines.forEach(function (l) { lines.push(l); });
      lines.push('');
    });
    footerLines().forEach(function (l) { lines.push(l); });
    var text = lines.join('\n');
    return {
      sections: sections,
      rsc: text,
      text: text,
      version: cfg.routerosVersion,
      scenarioTitle: SCENARIO_TITLES[cfg.scenario] || cfg.scenario,
    };
  }


  /*
   * Coordinated two-router WireGuard workflow.
   * Bootstrap never transfers or creates private keys. RouterOS creates each keypair;
   * the operator copies only the public keys into localPublicKey before finalization.
   */
  function generateWireGuardSiteToSitePair(configA, configB, opts) {
    opts = opts || {};
    function clone(value) { return JSON.parse(JSON.stringify(value)); }
    function fail(message) { return { ok: false, error: message, bootstrap: null, finalize: null }; }
    if (!configA || !configB) return fail('پیکربندی هر دو روتر لازم است.');
    var a = clone(configA), b = clone(configB);
    var pa = a.vpn || {}, pb = b.vpn || {};
    if (a.routerosVersion !== '7' || b.routerosVersion !== '7') return fail('WireGuard Site-to-Site در این ابزار فقط برای RouterOS v7 تولید می‌شود.');
    if ((a.multiWan && a.multiWan.enabled) || (b.multiWan && b.multiWan.enabled)) return fail('ترکیب Multi-WAN و VPN تا پیاده‌سازی Policy Routing مسدود است.');
    if (pa.protocol !== 'wireguard' || pb.protocol !== 'wireguard' ||
        pa.mode !== 'site-to-site' || pb.mode !== 'site-to-site') return fail('هر دو سمت باید روی WireGuard و Site-to-Site تنظیم شده باشند.');
    function validInterfaceName(plan, cfg) {
      var name = String(plan.interfaceName || '');
      if (!/^[A-Za-z0-9_.-]{1,31}$/.test(name)) return false;
      var reserved = [cfg.wan && cfg.wan.interface, cfg.wan && cfg.wan.name, cfg.lan && cfg.lan.name,
        cfg.bridge && cfg.bridge.name].concat((cfg.lan && Array.isArray(cfg.lan.ports) ? cfg.lan.ports : []).map(function (p) {
          return typeof p === 'string' ? p : p && p.interface;
        }));
      return reserved.filter(Boolean).indexOf(name) === -1;
    }
    if (!validInterfaceName(pa, a) || !validInterfaceName(pb, b)) return fail('نام Interface WireGuard باید معتبر و با WAN، LAN، Bridge و پورت‌های فیزیکی موجود متفاوت باشد. از نام اختصاصی و آزاد استفاده کنید.');
    function validHost(value) {
      var s = String(value || '').trim();
      if (!s || s.length > 253 || /[\s/:]/.test(s)) return false;
      if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(s)) return s.split('.').every(function (x) { return Number(x) <= 255; });
      return /^[A-Za-z0-9.-]+$/.test(s) && s.split('.').every(function (label) {
        return label.length > 0 && label.length <= 63 && /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/.test(label);
      });
    }
    function publicIPv4(value) {
      var text = String(value || ''), parts = text.split('.');
      var allNumeric = parts.length > 0 && parts.every(function (part) {
        return part.length > 0 && part.split('').every(function (ch) { return ch >= '0' && ch <= '9'; });
      });
      if (!allNumeric) return true;
      if (parts.length !== 4) return false;
      var octets = parts.map(Number);
      if (octets.some(function (n) { return n < 0 || n > 255; })) return false;
      var a = octets[0], b = octets[1];
      if (a === 10 || a === 127 || a === 0 || a >= 224) return false;
      if (a === 172 && b >= 16 && b <= 31) return false;
      if (a === 192 && b === 168) return false;
      if (a === 169 && b === 254) return false;
      if (a === 100 && b >= 64 && b <= 127) return false;
      if (a === 192 && b === 0 && octets[2] === 2) return false;
      if (a === 198 && (b === 18 || b === 19 || (b === 51 && octets[2] === 100))) return false;
      if (a === 203 && b === 0 && octets[2] === 113) return false;
      return true;
    }
    if (!validHost(pa.publicEndpointAddress) || !validHost(pb.publicEndpointAddress) ||
        !publicIPv4(pa.publicEndpointAddress) || !publicIPv4(pb.publicEndpointAddress)) {
      return fail('Endpoint باید IP عمومی قابل مسیریابی یا DDNS عمومی باشد؛ IP خصوصی، CGNAT و آدرس‌های رزروشده قابل استفاده نیستند.');
    }
    if (pa.cgnat === true || pb.cgnat === true) return fail('CGNAT اتصال مستقیم ورودی WireGuard را مسدود می‌کند؛ از ISP یک IPv4 عمومی بگیرید یا طراحی را با یک سرور واسط جداگانه انجام دهید.');
    if (pa.behindNat === true && pa.portForwardConfirmed !== true) return fail('روتر A پشت NAT است؛ ابتدا UDP port را از مودم/فایروال بالادست به IP داخلی MikroTik هدایت و تأیید کنید.');
    if (pb.behindNat === true && pb.portForwardConfirmed !== true) return fail('روتر B پشت NAT است؛ ابتدا UDP port را از مودم/فایروال بالادست به IP داخلی MikroTik هدایت و تأیید کنید.');
    function validPort(value) { var n = Number(value); return Number.isInteger(n) && n >= 1 && n <= 65535; }
    if (!validPort(pa.listenPort) || !validPort(pb.listenPort)) return fail('پورت UDP هر دو روتر باید بین 1 تا 65535 باشد.');
    var ta = require_cidr(pa.tunnelAddress), tb = require_cidr(pb.tunnelAddress);
    if (!ta || !tb || ta.prefix < 16 || ta.prefix > 30 || tb.prefix < 16 || tb.prefix > 30) {
      return fail('آدرس تونل هر دو روتر باید IPv4 CIDR معتبر با Prefix بین /16 و /30 باشد.');
    }
    if (ta.network !== tb.network || ta.prefix !== tb.prefix || ta.ip === tb.ip ||
        ta.ip === ta.network || ta.ip === ta.broadcast || tb.ip === tb.network || tb.ip === tb.broadcast) {
      return fail('آدرس‌های تونل باید دو IP میزبان متفاوت در یک subnet مشترک باشند؛ Network و Broadcast قابل استفاده نیستند.');
    }
    var localA = vpnLocalNetworks(a), localB = vpnLocalNetworks(b);
    if (!localA.length || !localB.length) return fail('شبکه LAN هر دو روتر باید مشخص باشد.');
    function ipNumber(value) {
      return String(value).split('.').reduce(function (n, part) { return n * 256 + Number(part); }, 0);
    }
    function rangeOf(value) {
      var parsed = require_cidr(value);
      return parsed ? { start: ipNumber(parsed.network), end: ipNumber(parsed.broadcast), parsed: parsed } : null;
    }
    function overlapsRange(x, y) { return x.start <= y.end && y.start <= x.end; }
    var networkRanges = [], networkError = '';
    [[localA, 'A'], [localB, 'B']].forEach(function (group) {
      group[0].forEach(function (network) {
        var range = rangeOf(network);
        if (!range) { networkError = 'CIDR شبکه محلی نامعتبر است: ' + network; return; }
        networkRanges.forEach(function (previous) {
          if (overlapsRange(range, previous.range)) networkError = 'شبکه‌های LAN دو سمت یا شبکه‌های داخلی با یکدیگر هم‌پوشانی دارند: ' + network + ' / ' + previous.network;
        });
        networkRanges.push({ range: range, network: network, side: group[1] });
      });
    });
    if (networkError) return fail(networkError);
    var tunnelRange = rangeOf(pa.tunnelAddress), tunnelOverlap = false;
    networkRanges.forEach(function (entry) {
      if (tunnelRange && overlapsRange(tunnelRange, entry.range)) tunnelOverlap = true;
    });
    if (!tunnelRange || tunnelOverlap) return fail('Subnet تونل نامعتبر است یا با یکی از شبکه‌های LAN هم‌پوشانی دارد.');
    function allowedWithin(plan, localNetworks) {
      var allowed = plan.access && Array.isArray(plan.access.allowedNetworks) ? plan.access.allowedNetworks : [];
      if (!allowed.length) return false;
      return allowed.every(function (network) {
        var range = rangeOf(network);
        return range && localNetworks.some(function (local) {
          var parent = rangeOf(local);
          return parent && range.start >= parent.start && range.end <= parent.end;
        });
      });
    }
    if (!allowedWithin(pa, localA) || !allowedWithin(pb, localB)) {
      return fail('شبکه‌های مجاز هر سمت باید مشخص و کاملاً زیرمجموعه LAN همان روتر باشند.');
    }
    function keyValid(value) { return /^[A-Za-z0-9+/]{43}=$/.test(String(value || '').trim()); }
    var bootstrapA = clone(a), bootstrapB = clone(b);
    bootstrapA.vpn = clone(pa); bootstrapB.vpn = clone(pb);
    bootstrapA.vpn.enabled = false; bootstrapB.vpn.enabled = false;
    function bootstrapText(cfg, plan, side) {
      var base = generateProject(cfg, opts).rsc;
      var lines = [
        '',
        '# ===== WireGuard bootstrap — Router ' + side + ' =====',
        '# فقط روی RouterOS v7 اجرا شود. Private Key داخل RouterOS ساخته می‌شود و از روتر خارج نمی‌شود.',
        '/interface wireguard add name=' + plan.interfaceName + ' listen-port=' + Number(plan.listenPort) + ' mtu=1420 comment=' + q('WG-S2S-' + plan.interfaceName + '-IFACE'),
        '/ip address add address=' + plan.tunnelAddress + ' interface=' + plan.interfaceName + ' comment=' + q('WG-S2S-' + plan.interfaceName + '-ADDR'),
        '# پس از اجرا، فقط Public Key را با دستور زیر بخوانید و در فیلد localPublicKey همین سمت وارد کنید:',
        '# /interface wireguard print detail where name=' + plan.interfaceName,
        '# هنوز Peer یا Route ساخته نشده است؛ پس از ثبت Public Key هر دو سمت، Finalize را تولید کنید.'
      ];
      if (plan.behindNat === true) {
        lines.push('# NAT بالادست: UDP/' + Number(plan.listenPort) + ' را به IP داخلی همین MikroTik روی WAN هدایت کنید؛ External UDP port باید با Listen Port هماهنگ باشد.');
        lines.push('# IP داخلی MikroTik را از DHCP/Address در مودم بالادست بررسی و برای آن DHCP reservation یا IP ثابت تنظیم کنید.');
      }
      return base + lines.join('\\n') + '\\n';
    }
    var bootstrap = { routerA: bootstrapText(bootstrapA, pa, 'A'), routerB: bootstrapText(bootstrapB, pb, 'B') };
    function rollbackText(plan) {
      var tag = 'WG-S2S-' + plan.interfaceName;
      return [
        '# Rollback WireGuard Site-to-Site — فقط روی همین روتر اجرا شود.',
        '/ip firewall filter remove [find where comment=' + q(tag + '-INPUT') + ']',
        '/ip firewall filter remove [find where comment=' + q(tag + '-INPUT-DROP') + ']',
        '/ip firewall filter remove [find where comment=' + q(tag + '-FWD-IN') + ']',
        '/ip firewall filter remove [find where comment=' + q(tag + '-FWD-OUT') + ']',
        '/ip firewall filter remove [find where comment=' + q(tag + '-FWD-DROP-IN') + ']',
        '/ip firewall filter remove [find where comment=' + q(tag + '-FWD-DROP-OUT') + ']',
        firewallAnchorRemove('/ip firewall filter', tag + '-INPUT-ANCHOR'),
        firewallAnchorRemove('/ip firewall filter', tag + '-FORWARD-ANCHOR'),
        firewallAnchorRemove('/ip firewall nat', tag + '-NAT-ANCHOR'),
        '/ip firewall nat remove [find where comment=' + q(tag + '-NAT-LOCAL-REMOTE') + ']',
        '/ip firewall nat remove [find where comment=' + q(tag + '-NAT-REMOTE-LOCAL') + ']',
        '/ip route remove [find where comment=' + q(tag + '-ROUTE') + ']',
        '/interface wireguard peers remove [find where comment=' + q(tag + '-PEER') + ']',
        '/ip address remove [find where comment=' + q(tag + '-ADDR') + ']',
        '/interface wireguard remove [find where comment=' + q(tag + '-IFACE') + ']'
      ].join('\\n') + '\\n';
    }
    var rollback = { routerA: rollbackText(pa), routerB: rollbackText(pb) };
    var hasAKey = String(pa.localPublicKey || '').trim().length > 0;
    var hasBKey = String(pb.localPublicKey || '').trim().length > 0;
    if ((hasAKey && !keyValid(pa.localPublicKey)) || (hasBKey && !keyValid(pb.localPublicKey))) {
      return fail('Public Key واردشده معتبر نیست؛ کلید عمومی WireGuard باید ۴۴ نویسه Base64 باشد.');
    }
    var hasKeys = hasAKey && hasBKey;
    if (!hasKeys) return { ok: true, complete: false, stage: 'bootstrap', bootstrap: bootstrap, finalize: null, rollback: rollback,
      message: 'Bootstrap آماده است؛ پس از ساخت Interface روی هر دو روتر، Public Key هر کدام را در localPublicKey همان سمت وارد کنید.' };

    function finalizeSide(base, own, remote, ownLocal, remoteLocal, side) {
      var cfg = clone(base), p = clone(own);
      p.enabled = true;
      p.protocol = 'wireguard';
      p.mode = 'site-to-site';
      p.bootstrapComplete = true;
      p.localNetworks = ownLocal.slice();
      p.remoteNetworks = remoteLocal.slice();
      p.endpointAddress = remote.publicEndpointAddress;
      p.endpointPort = Number(remote.listenPort);
      p.peers = [{
        name: side === 'A' ? 'router-b' : 'router-a',
        tunnelAddress: remote.tunnelAddress.split('/')[0] + '/32',
        publicKey: remote.localPublicKey
      }];
      cfg.vpn = p;
      return cfg;
    }
    var finalA = finalizeSide(a, pa, pb, localA, localB, 'A');
    var finalB = finalizeSide(b, pb, pa, localB, localA, 'B');
    var checkA = generateProject(finalA, opts), checkB = generateProject(finalB, opts);
    if (checkA.rsc.indexOf('private-key=') !== -1 || checkB.rsc.indexOf('private-key=') !== -1) {
      return fail('خطای امنیتی: خروجی نباید شامل Private Key باشد.');
    }
    function finalizeText(cfg) {
      var p = cfg.vpn, tag = 'WG-S2S-' + p.interfaceName;
      var lines = [
        '# ===== WireGuard Site-to-Site Finalize — RouterOS v7 =====',
        '# فقط بخش VPN اضافه می‌شود؛ Bootstrap قبلاً Interface و IP تونل را ساخته است.',
        '# این فایل را روی روتر متناظر اجرا کنید؛ کانفیگ پایه، Bridge، DHCP و WAN دوباره ساخته نمی‌شوند.'
      ];
      if (cfg.extras && cfg.extras.security && cfg.extras.security.enabled) {
        var inputAnchor = tag + '-INPUT-ANCHOR';
        lines.push.apply(lines, firewallAnchorCommands('/ip firewall filter', 'input', inputAnchor, 'wgFinalizeInputRules'));
        lines.push('/ip firewall filter add chain=input in-interface-list=WAN protocol=udp dst-port=' + Number(p.listenPort) + ' action=accept' + firewallAnchorPlace(inputAnchor) + ' comment=' + q(tag + '-INPUT'));
        lines.push(firewallAnchorRemove('/ip firewall filter', inputAnchor));
      }
      natSection(cfg).forEach(function (line) {
        if (line.indexOf(tag + '-NAT-') !== -1) lines.push(line);
      });
      var section = wireguardSiteToSiteSection(cfg);
      if (section[0] && Array.isArray(section[0].lines)) lines = lines.concat(section[0].lines);
      return lines.join('\n') + '\n';
    }
    var finalRouterA = finalizeText(finalA), finalRouterB = finalizeText(finalB);
    if (/private-key\s*=|preshared-key\s*=/i.test(finalRouterA + finalRouterB)) return fail('خطای امنیتی: فایل Finalize نباید شامل Private Key یا PSK باشد.');
    return {
      ok: true, complete: true, stage: 'finalize', bootstrap: bootstrap, rollback: rollback,
      finalize: { routerA: finalRouterA, routerB: finalRouterB },
      message: 'فایل‌های Finalize فقط تغییرات VPN را اضافه می‌کنند؛ کانفیگ پایه دوباره اجرا نمی‌شود.'
    };
  }


  /*
   * Road Warrior WireGuard workflow (RouterOS v7).
   * RouterOS creates the server keypair. Client private keys are never collected.
   */
  function generateWireGuardRoadWarrior(config, opts) {
    opts = opts || {};
    function fail(message) { return { ok: false, error: message, stage: null, bootstrap: null, server: null, clients: [] }; }
    function validKey(value) { return /^[A-Za-z0-9+/]{43}=$/.test(String(value || '').trim()); }
    function validHost(value) {
      var s = String(value || '').trim();
      if (!s || s.length > 253 || /[\s/:;]/.test(s)) return false;
      if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(s)) return s.split('.').every(function (x) { return Number(x) <= 255; });
      return /^[A-Za-z0-9.-]+$/.test(s) && s.split('.').every(function (label) {
        return label.length > 0 && label.length <= 63 && /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/.test(label);
      });
    }
    function publicIPv4(value) {
      var text = String(value || ''), parts = text.split('.');
      var allNumeric = parts.length > 0 && parts.every(function (part) {
        return part.length > 0 && part.split('').every(function (ch) { return ch >= '0' && ch <= '9'; });
      });
      if (!allNumeric) return true;
      if (parts.length !== 4) return false;
      var octets = parts.map(Number);
      if (octets.some(function (n) { return n < 0 || n > 255; })) return false;
      var a = octets[0], b = octets[1];
      if (a === 10 || a === 127 || a === 0 || a >= 224) return false;
      if (a === 172 && b >= 16 && b <= 31) return false;
      if (a === 192 && b === 168) return false;
      if (a === 169 && b === 254) return false;
      if (a === 100 && b >= 64 && b <= 127) return false;
      if (a === 192 && b === 0 && octets[2] === 2) return false;
      if (a === 198 && (b === 18 || b === 19 || (b === 51 && octets[2] === 100))) return false;
      if (a === 203 && b === 0 && octets[2] === 113) return false;
      return true;
    }
    function validIPv4(value) {
      var parts = String(value || '').split('.');
      return parts.length === 4 && parts.every(function (x) {
        var n = Number(x);
        return x !== '' && n >= 0 && n <= 255 && String(n) === x;
      });
    }
    function validPort(value) { var n = Number(value); return Number.isInteger(n) && n >= 1 && n <= 65535; }
    function safeName(value) { return /^[A-Za-z0-9_.-]{1,32}$/.test(String(value || '')); }
    if (!config || typeof config !== 'object') return fail('پیکربندی روتر لازم است.');
    var cfg = JSON.parse(JSON.stringify(config)), p = cfg.vpn || {};
    if (cfg.routerosVersion !== '7') return fail('WireGuard فقط روی RouterOS v7 پشتیبانی می‌شود.');
    if (cfg.multiWan && cfg.multiWan.enabled) return fail('ترکیب Multi-WAN و WireGuard تا پیاده‌سازی Policy Routing مسدود است.');
    if (p.protocol !== 'wireguard' || p.mode !== 'road-warrior' || p.enabled !== true) return fail('حالت VPN باید WireGuard Road Warrior و فعال باشد.');
    if (!/^[A-Za-z0-9_.-]{1,31}$/.test(String(p.interfaceName || ''))) return fail('نام Interface وایرگارد نامعتبر است.');
    var reservedInterfaces = [cfg.wan && cfg.wan.name, cfg.wan && cfg.wan.interface, cfg.lan && cfg.lan.name,
      cfg.bridge && cfg.bridge.name].concat((cfg.lan && Array.isArray(cfg.lan.ports) ? cfg.lan.ports : []).map(function (item) {
        return typeof item === 'string' ? item : item && item.interface;
      }));
    if (reservedInterfaces.filter(Boolean).indexOf(p.interfaceName) !== -1) return fail('نام Interface WireGuard باید با WAN، LAN، Bridge و پورت‌های فیزیکی متفاوت باشد.');
    if (!validPort(p.listenPort)) return fail('پورت UDP باید بین 1 تا 65535 باشد.');
    if (!validHost(p.publicEndpointAddress) || !publicIPv4(p.publicEndpointAddress)) return fail('Endpoint باید IP عمومی قابل مسیریابی یا DDNS عمومی باشد؛ IP خصوصی، CGNAT و آدرس رزروشده مجاز نیست.');
    if (p.cgnat === true) return fail('CGNAT اتصال ورودی مستقیم WireGuard را مسدود می‌کند؛ از ISP یک IPv4 عمومی بگیرید یا از معماری واسط استفاده کنید.');
    if (p.behindNat === true && p.portForwardConfirmed !== true) return fail('روتر پشت NAT است؛ ابتدا UDP port را از مودم/فایروال بالادست به IP داخلی MikroTik هدایت و تأیید کنید.');
    var wan = String(p.wanInterface || (cfg.wan && (cfg.wan.name || cfg.wan.interface)) || '').trim();
    if (!/^[A-Za-z0-9_.-]{1,31}$/.test(wan)) return fail('نام Interface سمت WAN معتبر نیست؛ در PPPoE نام Interface PPPoE را وارد کنید.');
    var tunnel = require_cidr(p.tunnelAddress);
    if (!tunnel || tunnel.prefix < 16 || tunnel.prefix > 30 || tunnel.ip === tunnel.network || tunnel.ip === tunnel.broadcast) {
      return fail('آدرس Interface تونل باید یک IPv4 میزبان معتبر با Prefix بین /16 و /30 باشد.');
    }
    var localNetworks = vpnLocalNetworks(cfg);
    if (!localNetworks.length) return fail('حداقل یک شبکه محلی فعال روی روتر لازم است.');
    function ipNum(value) { return String(value).split('.').reduce(function (n, part) { return n * 256 + Number(part); }, 0); }
    function range(value) {
      var c = require_cidr(value);
      return c ? { start: ipNum(c.network), end: ipNum(c.broadcast), ip: ipNum(c.ip), prefix: c.prefix } : null;
    }
    var tunnelRange = range(p.tunnelAddress);
    var localRanges = [];
    for (var li = 0; li < localNetworks.length; li++) {
      var lr = range(localNetworks[li]);
      if (!lr) return fail('شبکه محلی نامعتبر است: ' + localNetworks[li]);
      if (tunnelRange.start <= lr.end && lr.start <= tunnelRange.end) return fail('Subnet تونل با شبکه محلی هم‌پوشانی دارد.');
      for (var lj = 0; lj < li; lj++) {
        if (lr.start <= localRanges[lj].end && localRanges[lj].start <= lr.end) return fail('شبکه‌های محلی انتخاب‌شده با هم هم‌پوشانی دارند.');
      }
      localRanges.push(lr);
    }
    var allowed = p.access && Array.isArray(p.access.allowedNetworks) ? p.access.allowedNetworks.slice() : [];
    if (!allowed.length) return fail('برای Split Tunnel حداقل یک شبکه داخلی مجاز را صریحاً انتخاب کنید.');
    var allowedRanges = [];
    for (var ai = 0; ai < allowed.length; ai++) {
      var ar = range(allowed[ai]);
      if (!ar || !localRanges.some(function (lr) { return ar.start >= lr.start && ar.end <= lr.end; })) {
        return fail('هر شبکه مجاز باید CIDR معتبر و کاملاً داخل یکی از شبکه‌های محلی همین روتر باشد: ' + allowed[ai]);
      }
      if (allowedRanges.some(function (prev) { return ar.start <= prev.end && prev.start <= ar.end; })) return fail('شبکه‌های مجاز تکراری یا هم‌پوشان هستند.');
      allowedRanges.push(ar);
    }
    // Never let remote users bypass existing guest/camera isolation by selecting those VLANs.
    var protectedNetworks = [];
    if (cfg.guest && cfg.guest.enabled && cfg.vlans) {
      cfg.vlans.forEach(function (v) { if (Number(v.id) === Number(cfg.guest.vlanId)) protectedNetworks.push(v.subnet); });
    }
    (cfg.vlans || []).forEach(function (v) {
      if (/guest|camera|cctv|دوربین|مهمان/i.test(String(v.name || ''))) protectedNetworks.push(v.subnet);
    });
    if (allowed.some(function (network) { return protectedNetworks.some(function (blocked) {
      var a = range(network), b = range(blocked);
      return a && b && a.start <= b.end && b.start <= a.end;
    }); })) return fail('دسترسی VPN به VLAN مهمان یا دوربین در این مسیر مجاز نیست؛ جداسازی موجود حفظ می‌شود.');
    if (!Array.isArray(p.peers) || !p.peers.length) return fail('حداقل یک دستگاه/Peer تعریف کنید.');
    var names = {}, addresses = {}, keys = {}, peers = [];
    for (var pi = 0; pi < p.peers.length; pi++) {
      var peer = p.peers[pi] || {}, name = String(peer.name || '').trim();
      if (!safeName(name) || names[name]) return fail('نام هر دستگاه باید یکتا و فقط شامل حروف انگلیسی، عدد، نقطه، خط تیره و زیرخط باشد.');
      names[name] = true;
      var addr = String(peer.tunnelAddress || '').trim(), pr = require_cidr(addr);
      if (!pr || pr.prefix !== 32) return fail('آدرس هر دستگاه باید IPv4 با Prefix /32 باشد: ' + name);
      var pn = ipNum(pr.ip);
      if (pn <= tunnelRange.start || pn >= tunnelRange.end || pn === tunnelRange.ip) return fail('آدرس Peer باید یک IP میزبان آزاد داخل subnet تونل باشد: ' + name);
      if (addresses[pr.ip]) return fail('آدرس تونل دستگاه‌ها تکراری است: ' + pr.ip);
      addresses[pr.ip] = true;
      if (!validKey(peer.publicKey)) return fail('Public Key دستگاه نامعتبر یا خالی است: ' + name);
      if (keys[peer.publicKey]) return fail('Public Key بین دستگاه‌ها تکراری است.');
      keys[peer.publicKey] = true;
      peers.push({ name: name, address: pr.ip + '/32', publicKey: String(peer.publicKey).trim() });
    }
    if (p.clientDns && !validIPv4(p.clientDns)) return fail('DNS کلاینت باید یک آدرس IPv4 معتبر باشد.');
    if (p.clientDns) {
      var clientDnsNumber = ipNum(p.clientDns);
      if (!allowedRanges.some(function (network) { return clientDnsNumber >= network.start && clientDnsNumber <= network.end; })) {
        return fail('DNS کلاینت باید داخل یکی از شبکه‌های مجاز Split Tunnel باشد تا دستگاه از طریق VPN به آن دسترسی داشته باشد.');
      }
    }
    var serverPublicKey = String(p.localPublicKey || '').trim();
    if (serverPublicKey && !validKey(serverPublicKey)) return fail('Public Key سرور نامعتبر است.');
    var base = JSON.parse(JSON.stringify(cfg));
    base.vpn.enabled = false;
    var baseText = generateProject(base, opts).rsc;
    var bootstrapLines = [
      '',
      '# ===== WireGuard Road Warrior bootstrap — RouterOS v7 =====',
      '# Private Key توسط RouterOS ساخته می‌شود؛ آن را Export یا در ابزار وارد نکنید.',
      '/interface wireguard add name=' + p.interfaceName + ' listen-port=' + Number(p.listenPort) + ' mtu=1420 comment=' + q('WG-RW-' + p.interfaceName + '-IFACE'),
      '/ip address add address=' + p.tunnelAddress + ' interface=' + p.interfaceName + ' comment=' + q('WG-RW-' + p.interfaceName + '-ADDR'),
      '# Public Key سرور را پس از اجرا با دستور زیر بخوانید:',
      '# /interface wireguard print detail where name=' + p.interfaceName,
      '# سپس Public Key را در فیلد localPublicKey وارد و دوباره تولید کنید.'
    ];
    if (p.behindNat === true) {
      bootstrapLines.push('# NAT بالادست: UDP/' + Number(p.listenPort) + ' را به IP داخلی همین MikroTik هدایت کنید؛ External UDP port باید با Listen Port هماهنگ باشد.');
      bootstrapLines.push('# برای IP داخلی MikroTik، DHCP reservation یا IP ثابت در مودم بالادست تنظیم کنید.');
    }
    var bootstrap = baseText + bootstrapLines.join('\n') + '\n';
    var rwTag = 'WG-RW-' + p.interfaceName;
    var rollbackLines = [
      '# Rollback WireGuard Road Warrior — فقط روی همین روتر اجرا شود.',
      '/ip firewall filter remove [find where comment=' + q(rwTag + '-INPUT') + ']',
      '/ip firewall filter remove [find where comment=' + q(rwTag + '-INPUT-DROP') + ']',
      '/ip firewall filter remove [find where comment=' + q(rwTag + '-FWD-DROP-IN') + ']',
      '/ip firewall filter remove [find where comment=' + q(rwTag + '-FWD-DROP-OUT') + ']',
      firewallAnchorRemove('/ip firewall filter', rwTag + '-INPUT-ANCHOR'),
      firewallAnchorRemove('/ip firewall filter', rwTag + '-FORWARD-ANCHOR'),
      firewallAnchorRemove('/ip firewall nat', rwTag + '-NAT-ANCHOR')
    ];
    peers.forEach(function (peer) {
      rollbackLines.push('/ip firewall filter remove [find where comment=' + q(rwTag + '-FWD-IN-' + peer.name) + ']');
      rollbackLines.push('/ip firewall filter remove [find where comment=' + q(rwTag + '-FWD-OUT-' + peer.name) + ']');
      rollbackLines.push('/ip firewall filter remove [find where comment=' + q(rwTag + '-DNS-UDP-' + peer.name) + ']');
      rollbackLines.push('/ip firewall filter remove [find where comment=' + q(rwTag + '-DNS-TCP-' + peer.name) + ']');
      allowed.forEach(function () {
        rollbackLines.push('/ip firewall nat remove [find where comment=' + q(rwTag + '-NAT-LOCAL-' + peer.name) + ']');
        rollbackLines.push('/ip firewall nat remove [find where comment=' + q(rwTag + '-NAT-REMOTE-' + peer.name) + ']');
      });
      rollbackLines.push('/interface wireguard peers remove [find where comment=' + q(rwTag + '-PEER-' + peer.name) + ']');
    });
    rollbackLines.push('/ip address remove [find where comment=' + q(rwTag + '-ADDR') + ']');
    rollbackLines.push('/interface wireguard remove [find where comment=' + q(rwTag + '-IFACE') + ']');
    var rollback = rollbackLines.join('\n') + '\n';
    if (!serverPublicKey) return { ok: true, stage: 'bootstrap', bootstrap: bootstrap, server: null, clients: [], rollback: rollback, message: 'Bootstrap آماده است؛ پس از ساخت Interface، Public Key سرور را از RouterOS بردارید و برای تولید نهایی وارد کنید.' };
    var lines = [
      '',
      '# ===== WireGuard Road Warrior Finalize — RouterOS v7 =====',
      '# Bootstrap قبلاً Interface و IP تونل را ساخته است؛ این فایل فقط Peer و قواعد دسترسی را اضافه می‌کند.',
      '# فقط Public Key کلاینت‌ها در این فایل است؛ هیچ Private Key یا PSK تولید/ذخیره نمی‌شود.'
    ];
    var inputAnchor = rwTag + '-INPUT-ANCHOR', forwardAnchor = rwTag + '-FORWARD-ANCHOR', natAnchor = rwTag + '-NAT-ANCHOR';
    lines.push.apply(lines, firewallAnchorCommands('/ip firewall filter', 'input', inputAnchor, 'wgRwInputRules'));
    lines.push.apply(lines, firewallAnchorCommands('/ip firewall filter', 'forward', forwardAnchor, 'wgRwForwardRules'));
    lines.push.apply(lines, firewallAnchorCommands('/ip firewall nat', 'srcnat', natAnchor, 'wgRwNatRules'));
    lines.push('/ip firewall filter add chain=input in-interface=' + wan + ' protocol=udp dst-port=' + Number(p.listenPort) + ' action=accept' + firewallAnchorPlace(inputAnchor) + ' comment=' + q('WG-RW-' + p.interfaceName + '-INPUT'));
    peers.forEach(function (peer) {
      lines.push('/interface wireguard peers add interface=' + p.interfaceName + ' public-key=' + q(peer.publicKey) + ' allowed-address=' + peer.address + ' comment=' + q('WG-RW-' + p.interfaceName + '-PEER-' + peer.name));
    });
    if (p.clientDns) {
      peers.forEach(function (peer) {
        lines.push('/ip firewall filter add chain=input in-interface=' + p.interfaceName + ' src-address=' + peer.address + ' dst-address=' + p.clientDns + ' protocol=udp dst-port=53 action=accept' + firewallAnchorPlace(inputAnchor) + ' comment=' + q(rwTag + '-DNS-UDP-' + peer.name));
        lines.push('/ip firewall filter add chain=input in-interface=' + p.interfaceName + ' src-address=' + peer.address + ' dst-address=' + p.clientDns + ' protocol=tcp dst-port=53 action=accept' + firewallAnchorPlace(inputAnchor) + ' comment=' + q(rwTag + '-DNS-TCP-' + peer.name));
      });
    }
    lines.push('/ip firewall filter add chain=input in-interface=' + p.interfaceName + ' action=drop' + firewallAnchorPlace(inputAnchor) + ' comment=' + q(rwTag + '-INPUT-DROP'));
    var rwForwardRules = [];
    peers.forEach(function (peer) {
      allowed.forEach(function (network) {
        lines.push('/ip firewall nat add chain=srcnat src-address=' + network + ' dst-address=' + peer.address + ' action=accept' + firewallAnchorPlace(natAnchor) + ' comment=' + q('WG-RW-' + p.interfaceName + '-NAT-LOCAL-' + peer.name));
        lines.push('/ip firewall nat add chain=srcnat src-address=' + peer.address + ' dst-address=' + network + ' action=accept' + firewallAnchorPlace(natAnchor) + ' comment=' + q('WG-RW-' + p.interfaceName + '-NAT-REMOTE-' + peer.name));
        rwForwardRules.push('/ip firewall filter add chain=forward in-interface=' + p.interfaceName + ' src-address=' + peer.address + ' dst-address=' + network + ' action=accept' + firewallAnchorPlace(forwardAnchor) + ' comment=' + q('WG-RW-' + p.interfaceName + '-FWD-IN-' + peer.name));
        rwForwardRules.push('/ip firewall filter add chain=forward out-interface=' + p.interfaceName + ' src-address=' + network + ' dst-address=' + peer.address + ' action=accept' + firewallAnchorPlace(forwardAnchor) + ' comment=' + q('WG-RW-' + p.interfaceName + '-FWD-OUT-' + peer.name));
      });
    });
    rwForwardRules.push('/ip firewall filter add chain=forward in-interface=' + p.interfaceName + ' action=drop' + firewallAnchorPlace(forwardAnchor) + ' comment=' + q(rwTag + '-FWD-DROP-IN'));
    rwForwardRules.push('/ip firewall filter add chain=forward out-interface=' + p.interfaceName + ' action=drop' + firewallAnchorPlace(forwardAnchor) + ' comment=' + q(rwTag + '-FWD-DROP-OUT'));
    rwForwardRules.forEach(function (rule) { lines.push(rule); });
    lines.push(firewallAnchorRemove('/ip firewall filter', inputAnchor));
    lines.push(firewallAnchorRemove('/ip firewall filter', forwardAnchor));
    lines.push(firewallAnchorRemove('/ip firewall nat', natAnchor));
    lines.push('# WireGuard به Interface List LAN اضافه نشده است؛ دسترسی مدیریتی روتر از VPN مجاز نیست.');
    lines.push('# برای لغو دسترسی هر دستگاه، فقط همان Peer را با Public Key خودش حذف کنید.');
    var clients = peers.map(function (peer) {
      var conf = [
        '[Interface]',
        '# در برنامه WireGuard دستگاه، ابتدا Generate keypair را بزنید؛ PrivateKey را فقط همان‌جا نگه دارید.',
        '# مقدار زیر را با Private Key تولیدشده در همان دستگاه جایگزین کنید؛ هرگز آن را در این ابزار وارد نکنید.',
        'PrivateKey = REPLACE_LOCALLY_WITH_DEVICE_PRIVATE_KEY',
        'Address = ' + peer.address,
        '',
        '[Peer]',
        'PublicKey = ' + serverPublicKey,
        'AllowedIPs = ' + allowed.join(', '),
        'Endpoint = ' + p.publicEndpointAddress + ':' + Number(p.listenPort),
        'PersistentKeepalive = 25'
      ];
      if (p.clientDns && validIPv4(p.clientDns)) conf.splice(5, 0, 'DNS = ' + p.clientDns);
      return {
        name: peer.name,
        address: peer.address,
        config: conf.join('\n') + '\n',
        revoke: '/interface wireguard peers remove [find where public-key=' + q(peer.publicKey) + ']'
      };
    });
    var server = lines.join('\n') + '\n';
    if (/private-key\s*=|preshared-key\s*=/i.test(server)) return fail('خروجی سرور نباید حاوی Private Key یا PSK باشد.');
    return { ok: true, stage: 'finalize', bootstrap: bootstrap, server: server, clients: clients, rollback: rollback, message: 'خروجی Split Tunnel آماده است؛ کلید خصوصی هر کلاینت باید فقط داخل همان برنامه WireGuard تولید و نگهداری شود.' };
  }

  /* ------------------------ خلاصه و اثر انتخاب‌ها ------------------------- */

  /**
   * خلاصه‌ی تنظیمات انتخاب‌شده — برای نمایش در پیش‌نمایش و خروجی.
   * خروجی: [{ group, items: [{label, value}] }]
   */
  function summarize(cfg) {
    var groups = [];
    function g(title) {
      var grp = { group: title, items: [] };
      groups.push(grp);
      return grp.items;
    }
    var items;

    items = g('پایه');
    items.push({ label: 'نسخه‌ی RouterOS', value: 'v' + cfg.routerosVersion });
    items.push({ label: 'سناریو', value: SCENARIO_TITLES[cfg.scenario] || cfg.scenario });
    if (cfg.identity) items.push({ label: 'نام روتر', value: cfg.identity });

    if (cfg.multiWan && cfg.multiWan.enabled === true) {
      items = g('اینترنت (Multi-WAN Failover)');
      (cfg.multiWan.connections || []).slice().sort(function (a, b) { return Number(a.priority) - Number(b.priority); }).forEach(function (wan) {
        items.push({ label: 'WAN ' + wan.priority + ' — ' + wan.name, value: wan.type.toUpperCase() + ' / ' + wan.interface + ' / Probe: ' + wan.checkTarget });
      });
      items.push({ label: 'بازگشت به خط اصلی', value: 'خودکار پس از بازیابی مسیر با اولویت بالاتر' });
    } else if (cfg.wan) {
      items = g('اینترنت (WAN)');
      items.push({ label: 'پورت فیزیکی', value: cfg.wan.interface });
      items.push({ label: 'نام اینترفیس', value: cfg.wan.name });
      items.push({ label: 'نوع اتصال', value: cfg.wan.type === 'dhcp' ? 'دریافت خودکار (DHCP)' : cfg.wan.type === 'pppoe' ? 'PPPoE' : 'ایستا (Static)' });
      if (cfg.wan.type === 'pppoe') {
        items.push({ label: 'نام کاربری PPPoE', value: cfg.wan.pppoeUser || '—' });
        items.push({ label: 'رمز PPPoE', value: 'وارد نشده — خودتان در روتر تنظیم می‌کنید' });
      }
      if (cfg.wan.type === 'static') {
        items.push({ label: 'آدرس IP اینترنت', value: cfg.wan.ip });
        items.push({ label: 'دروازه‌ی اینترنت', value: cfg.wan.gateway });
      }
    }

    if (cfg.scenario === 'basic' || cfg.scenario === 'beginner') {
      var lan = cfg.lan || {};
      items = g('شبکه‌ی داخلی (LAN)');
      items.push({ label: 'نام بریج', value: lan.name });
      items.push({ label: 'پورت‌های داخلی', value: (lan.ports || []).join('، ') });
      items.push({ label: 'آدرس IP روتر', value: lan.ip });
      items.push({ label: 'DHCP', value: lan.dhcpEnabled ? ('فعال — رنج ' + lan.dhcpStart + ' تا ' + lan.dhcpEnd + '، اجاره ' + (lan.lease || '1d')) : 'غیرفعال' });
    }

    if (cfg.scenario === 'vlan' || cfg.scenario === 'vlan-guest') {
      items = g('VLAN و پورت‌ها');
      items.push({ label: 'نام بریج', value: cfg.bridge && cfg.bridge.name });
      (cfg.vlans || []).forEach(function (v) {
        items.push({
          label: 'VLAN ' + v.id + ' «' + v.name + '»',
          value: v.subnet + ' — رنج DHCP: ' + (v.dhcpEnabled ? (v.dhcpStart + ' تا ' + v.dhcpEnd) : 'غیرفعال'),
        });
      });
      (cfg.ports || []).forEach(function (p) {
        var role = p.isTrunk ? 'ترانک' : (p.isAccess ? 'دسترسی' : '—');
        var det = [];
        if (p.tagged && p.tagged.length) det.push('tagged: ' + p.tagged.join(','));
        if (p.untagged !== null && p.untagged !== undefined) det.push('untagged: ' + p.untagged);
        items.push({ label: 'پورت ' + p.interface, value: role + (det.length ? ' (' + det.join(' / ') + ')' : '') });
      });
      items.push({ label: 'VLAN Filtering', value: 'فعال (در انتهای پیکربندی)' });
    }

    var cameraNetwork = (cfg.vlans || []).filter(function (v) { return v && v.name === 'cameras'; })[0];
    if (cameraNetwork) {
      items = g('شبکه دوربین‌ها');
      items.push({ label: 'دسترسی شبکه', value: 'از شبکه کارکنان و مهمان جدا؛ ارتباط به سایر شبکه‌های داخلی مسدود است.' });
      var nvr = String(cfg.lan && cfg.lan.networkPlan && cfg.lan.networkPlan.nvrIp || '').trim();
      items.push({ label: 'دستگاه ضبط (NVR)', value: nvr ? ('فقط این IP از شبکه کارکنان مجاز است: ' + nvr) : 'IP مشخص نشده؛ دسترسی کارکنان به دوربین‌ها مسدود است.' });
    }

    if ((cfg.scenario === 'vlan-guest' || (cfg.features && cfg.features.guest)) && cfg.guest) {
      items = g('شبکه‌ی مهمان');
      items.push({ label: 'VLAN مهمان', value: String(cfg.guest.vlanId) });
      items.push({ label: 'دسترسی', value: 'فقط اینترنت (عدم دسترسی به شبکه‌ی داخلی)' });
    }

    if ((cfg.scenario === 'hotspot' || (cfg.features && cfg.features.hotspot)) && cfg.hotspot) {
      var h = cfg.hotspot;
      items = g('هات‌اسپات');
      items.push({ label: 'اینترفیس', value: h.interface });
      items.push({ label: 'شبکه', value: h.network + ' — دروازه: ' + h.gateway });
      items.push({ label: 'استخر آدرس', value: h.poolStart + ' تا ' + h.poolEnd });
      items.push({ label: 'نام ورود (DNS)', value: h.dnsName });
      items.push({ label: 'کاربران', value: (h.users || []).map(function (u) { return u.name + (u.rateLimit ? ' (' + u.rateLimit + ')' : ''); }).join('، ') || '—' });
    }

    var ex = cfg.extras || {};
    if (ex.portForward && ex.portForward.enabled) {
      items = g('پورت فوروارد');
      (ex.portForward.rules || []).forEach(function (r) {
        items.push({
          label: r.name || 'قاعده',
          value: (r.protocol === 'tcp,udp' ? 'tcp+udp' : r.protocol) + ' :' + r.dstPort + ' ← ' + r.toIp + ':' + (r.toPort || r.dstPort),
        });
      });
    }
    if (ex.security && ex.security.enabled) {
      items = g('امنیت');
      items.push({ label: 'بسته‌ی امنیت پایه', value: 'فعال — دسترسی مدیریتی فقط از LAN' + (ex.security.allowIcmp !== false ? ' + پینگ از اینترنت' : '') });
    }
    if (ex.bandwidth && ex.bandwidth.enabled) {
      items = g('محدودسازی سرعت');
      items.push({ label: 'حالت', value: ex.bandwidth.mode === 'pcq' ? 'عادلانه (PCQ)' : 'ساده' });
      items.push({ label: 'سقف کل (آپلود/دانلود)', value: ex.bandwidth.upRate + ' / ' + ex.bandwidth.downRate });
      if (ex.bandwidth.mode === 'pcq') {
        items.push({ label: 'سقف هر کاربر (آپلود/دانلود)', value: ex.bandwidth.perUserUp + ' / ' + ex.bandwidth.perUserDown });
      }
    }

    items = g('خدمات مشترک');
    items.push({ label: 'DNS', value: (cfg.dns && cfg.dns.servers) || 'از WAN دریافت می‌شود' });
    items.push({ label: 'NAT (masquerade)', value: (cfg.nat && cfg.nat.masquerade === false) ? 'غیرفعال' : 'فعال' });

    return groups;
  }

  /**
   * فهرست «هر انتخاب چه تغییری ایجاد می‌کند» برای پیش‌نمایش.
   * خروجی: [{ choice, effect }]
   */
  function buildEffects(cfg) {
    var eff = [];
    eff.push({ choice: 'نسخه‌ی RouterOS v' + cfg.routerosVersion, effect: 'توضیحات و هشدارهای نسخه‌محور به خروجی اضافه می‌شود؛ دستورهای اصلی برای هر دو نسخه یکسان‌اند.' });
    if (cfg.identity) eff.push({ choice: 'نام روتر: ' + cfg.identity, effect: 'دستور /system identity set name=... اضافه می‌شود.' });
    if (cfg.multiWan && cfg.multiWan.enabled === true) {
      eff.push({ choice: 'Multi-WAN Failover با ' + cfg.multiWan.connections.length + ' اتصال', effect: 'برای هر خط مسیر بررسی مستقل ساخته می‌شود؛ مسیر با اولویت کمتر فعال می‌ماند و پس از بازیابی دوباره ترجیح داده می‌شود.' });
    } else if (cfg.wan) {
      eff.push({ choice: 'WAN روی ' + cfg.wan.interface + ' با نام ' + cfg.wan.name, effect: 'تغییر نام اینترفیس و راه‌اندازی درگاه اینترنت اضافه می‌شود.' });
      eff.push({
        choice: 'نوع اتصال اینترنت: ' + (cfg.wan.type === 'dhcp' ? 'خودکار (DHCP)' : cfg.wan.type === 'pppoe' ? 'PPPoE' : 'ایستا'),
        effect: cfg.wan.type === 'dhcp'
          ? 'دستور /ip dhcp-client برای دریافت IP از اپراتور اضافه می‌شود.'
          : cfg.wan.type === 'pppoe'
            ? 'اینترفیس pppoe-out1 با نام کاربری شما ساخته می‌شود؛ رمز را خودتان در WinBox تنظیم می‌کنید (این ابزار رمز نمی‌گیرد).'
            : 'آدرس IP ایستا و مسیر پیش‌فرض (0.0.0.0/0) اضافه می‌شود.',
      });
    }
    if (cfg.scenario === 'basic' || cfg.scenario === 'beginner') {
      eff.push({ choice: 'بریج داخلی ' + cfg.lan.name + ' با پورت‌های ' + (cfg.lan.ports || []).join('، '), effect: 'اینترفیس بریج ساخته شده و پورت‌های انتخابی عضو آن می‌شوند.' });
      eff.push({ choice: 'آدرس داخلی ' + cfg.lan.ip, effect: 'روی بریج تنظیم می‌شود و درگاه (gateway) کلاینت‌ها خواهد بود.' });
      if (cfg.lan.dhcpEnabled) {
        eff.push({ choice: 'DHCP: ' + cfg.lan.dhcpStart + ' تا ' + cfg.lan.dhcpEnd, effect: 'استخر آدرس، سرور DHCP و شبکه‌ی DHCP ساخته می‌شود؛ IP روتر داخل رنج نیست.' });
      } else {
        eff.push({ choice: 'DHCP غیرفعال', effect: 'فقط آدرس IP ساخته می‌شود؛ کلاینت‌ها باید دستی تنظیم شوند.' });
      }
    }
    if (cfg.scenario === 'vlan' || cfg.scenario === 'vlan-guest') {
      (cfg.vlans || []).forEach(function (v) {
        eff.push({ choice: 'VLAN ' + v.id + ' «' + v.name + '» روی ' + v.subnet, effect: 'اینترفیس VLAN، آدرس IP، استخر و سرور DHCP آن ساخته می‌شود.' });
      });
      (cfg.ports || []).forEach(function (p) {
        if (p.isTrunk) eff.push({ choice: 'پورت ' + p.interface + ' به‌عنوان Trunk', effect: 'فقط فریم‌های تگ‌دار VLANهای ' + (p.tagged || []).join('، ') + ' از آن رد می‌شود.' });
        if (p.isAccess) eff.push({ choice: 'پورت ' + p.interface + ' به‌عنوان دسترسی VLAN ' + p.untagged, effect: 'ترافیک بدون تگ این پورت به VLAN ' + p.untagged + ' می‌رود (PVID).' });
      });
      eff.push({ choice: 'VLAN Filtering روی بریج ' + cfg.bridge.name, effect: 'جدول VLAN بریج ساخته شده و در انتها vlan-filtering=yes می‌شود تا ارتباط قطع نشود.' });
    }
    if (cfg.scenario === 'vlan-guest' || (cfg.features && cfg.features.guest)) {
      eff.push({ choice: 'شبکه‌ی مهمان روی VLAN ' + cfg.guest.vlanId, effect: 'قواعد فایروال جداسازی اضافه می‌شود: مهمان فقط اینترنت دارد و به LAN دسترسی ندارد.' });
    }
    if (cfg.scenario === 'hotspot' || (cfg.features && cfg.features.hotspot)) {
      eff.push({ choice: 'هات‌اسپات روی ' + cfg.hotspot.interface + ' (' + cfg.hotspot.network + ')', effect: 'پروفایل، سرور هات‌اسپات، استخر IP، DHCP و کاربران ساخته می‌شوند.' });
      eff.push({ choice: 'کاربران بدون رمز عبور', effect: 'طبق سیاست امنیتی، ابزار رمز تولید نمی‌کند؛ پیش از استفاده باید رمز تعیین کنید.' });
    }
    var ex = cfg.extras || {};
    if (ex.portForward && ex.portForward.enabled && ex.portForward.rules && ex.portForward.rules.length) {
      eff.push({
        choice: 'پورت فوروارد: ' + ex.portForward.rules.length + ' قاعده',
        effect: 'قاعده‌های dstnat برای دسترسی از اینترنت به سرویس‌های داخلی ساخته می‌شود (معمولاً نیازمند IP عمومی ثابت و رعایت امنیت).',
      });
    }
    if (ex.security && ex.security.enabled) {
      eff.push({
        choice: 'بسته‌ی امنیت پایه',
        effect: 'فایروال ورودی: اتصالات برقرار پذیرفته، دسترسی مدیریتی فقط از LAN مجاز و دسترسی از WAN بسته می‌شود — اگر از سمت مودم وصل می‌شوید، هشدار قفل‌شدگی را جدی بگیرید.',
      });
    }
    if (ex.bandwidth && ex.bandwidth.enabled) {
      eff.push({
        choice: 'محدودسازی سرعت (' + (ex.bandwidth.mode === 'pcq' ? 'عادلانه PCQ' : 'ساده') + ') — سقف ' + ex.bandwidth.upRate + '/' + ex.bandwidth.downRate,
        effect: ex.bandwidth.mode === 'pcq'
          ? 'Queue با تقسیم عادلانه ساخته می‌شود؛ هر کاربر تا سقف خودش استفاده می‌کند. توجه: fasttrack مانع اعمال Queue می‌شود.'
          : 'یک سقف کلی برای هر شبکه ساخته می‌شود. توجه: fasttrack مانع اعمال Queue می‌شود.',
      });
    }
    eff.push({ choice: 'DNS: ' + ((cfg.dns && cfg.dns.servers) || 'خودکار از WAN'), effect: 'تنظیم /ip dns اضافه می‌شود و در صورت فعال بودن، روتر DNS کلاینت‌ها را پاسخ می‌دهد.' });
    if (cfg.system && cfg.system.ntp && cfg.system.ntp.enabled) eff.push({ choice: 'همگام‌سازی ساعت NTP', effect: 'کلاینت NTP متناسب با نسخه RouterOS فعال می‌شود.' });
    if (cfg.system && cfg.system.adminUser && cfg.system.adminUser.enabled) eff.push({ choice: 'کاربر مدیریتی ' + cfg.system.adminUser.name, effect: 'حساب با دسترسی کامل اما غیرفعال ساخته می‌شود؛ پس از تعیین رمز قوی فعالش کنید.' });
    eff.push({ choice: 'NAT masquerade: ' + ((cfg.nat && cfg.nat.masquerade === false) ? 'غیرفعال' : 'فعال'), effect: (cfg.nat && cfg.nat.masquerade === false) ? 'قاعده‌ی NAT ساخته نمی‌شود.' : 'قاعده‌ی srcnat/masquerade برای خروج به اینترنت اضافه می‌شود.' });
    return eff;
  }

  return {
    SCENARIO_TITLES: SCENARIO_TITLES,
    generateProject: generateProject,
    generateWireGuardSiteToSitePair: generateWireGuardSiteToSitePair,
    generateWireGuardRoadWarrior: generateWireGuardRoadWarrior,
    buildSections: buildSections,
    summarize: summarize,
    buildEffects: buildEffects,
  };
});
 + variable + '] > 0) do={ ' + menu + ' add chain=' + chain + ' action=accept disabled=yes comment=' + q(comment) + ' place-before=[:pick 
    var out = [];
    out.push('# --- NAT (دسترسی به اینترنت) ---');
    if (cfg.vpn && cfg.vpn.enabled === true && cfg.vpn.protocol === 'wireguard' && cfg.vpn.mode === 'site-to-site') {
      var vp = cfg.vpn;
      ((vp.access && vp.access.allowedNetworks) || []).forEach(function (local) { (vp.remoteNetworks || []).forEach(function (remote) {
        out.push('/ip firewall nat add chain=srcnat src-address=' + local + ' dst-address=' + remote + ' action=accept place-before=0 comment=' + q('WG-S2S-' + vp.interfaceName + '-NAT-LOCAL-REMOTE'));
        out.push('/ip firewall nat add chain=srcnat src-address=' + remote + ' dst-address=' + local + ' action=accept place-before=0 comment=' + q('WG-S2S-' + vp.interfaceName + '-NAT-REMOTE-LOCAL'));
      }); });
    }
    out.push('# masquerade آدرس شبکه‌ی داخلی را برای خروج به اینترنت ترجمه می‌کند (در هر دو نسخه یکسان).');
    if (cfg.nat && cfg.nat.masquerade === false) {
      out.push('# NAT غیرفعال شده است؛ بدون NAT دسترسی به اینترنت ممکن نیست مگر مسیریابی دستی.');
    } else if (extraSrc) {
      out.push('/ip firewall nat add chain=srcnat src-address=' + extraSrc + ' action=masquerade comment=' + q('NAT شبکه داخلی'));
    } else if (cfg.multiWan && cfg.multiWan.enabled === true) {
      wanOutputInterfaces(cfg).forEach(function (iface) {
        out.push('/ip firewall nat add chain=srcnat out-interface=' + iface + ' action=masquerade comment=' + q('NAT Multi-WAN: ' + iface));
      });
    } else {
      out.push('/ip firewall nat add chain=srcnat out-interface=' + outIface(cfg) + ' action=masquerade comment=' + q('NAT: اینترنت برای شبکه داخلی'));
    }
    return out;
  }

  function ifaceListSection(cfg, lanIfaces, guestIfaces, cameraIfaces) {
    var out = [];
    out.push('# --- فهرست اینترفیس‌ها ---');
    out.push('# اگر فهرست WAN یا LAN از قبل وجود داشته باشد، خطای تکراری‌بودن ممکن است نمایش داده شود؛ اعضا را بررسی کنید.');
    out.push('/interface list add name=WAN');
    out.push('/interface list add name=LAN');
    if (guestIfaces && guestIfaces.length) out.push('/interface list add name=GUEST');
    if (cameraIfaces && cameraIfaces.length) out.push('/interface list add name=CAMERAS');
    wanOutputInterfaces(cfg).forEach(function (iface) {
      out.push('/interface list member add list=WAN interface=' + iface);
    });
    lanIfaces.forEach(function (i) {
      out.push('/interface list member add list=LAN interface=' + i);
    });
    (guestIfaces || []).forEach(function (i) {
      out.push('/interface list member add list=GUEST interface=' + i);
    });
    (cameraIfaces || []).forEach(function (i) {
      out.push('/interface list member add list=CAMERAS interface=' + i);
    });
    return out;
  }

  function safetyTail(cfg) {
    var out = [];
    out.push('# --- یادآوری‌های ایمنی (دستور نیست) ---');
    out.push('# 1) پیش از اعمال، این فایل را خط‌به‌خط بخوانید و در محیط آزمایشی تست کنید.');
    out.push('# 2) اشتباه در تنظیم WAN یا پورت trunk می‌تواند دسترسی WinBox/SSH را قطع کند؛');
    out.push('#    حتماً دسترسی فیزیکی/کنسول در دسترس داشته باشید.');
    out.push('# 3) پیش از تغییرات، از پیکربندی فعلی Backup بگیرید:');
    out.push('#    /system backup save name=before-mikrotik-config');
    out.push('# 4) بسته امنیت پایه در صورت فعال‌سازی، فایروال ورودی IPv4 را می‌سازد؛ IPv6 را جداگانه بررسی کنید.');
    out.push('# 5) در سناریوی VLAN، RouterOS v6 باید نسخه 6.41 یا جدیدتر باشد؛ نسخه‌های قدیمی‌تر پشتیبانی نمی‌شوند.');
    return out;
  }

  /* ------------------------------ سناریوها ------------------------------ */

  function buildBasic(cfg) {
    var out = [];
    var lan = cfg.lan;
    var lanCidr = require_cidr(lan.ip);
    var sections = [];

    sections.push({ title: 'هویت روتر', lines: identCmd(cfg) });
    sections.push({ title: 'اینترفیس WAN', lines: wanSetupLines(cfg) });

    var bridge = lanBridgeSection(cfg, { bridgeName: lan.name, ports: lan.ports, vlanFiltering: null });
    bridge.push('');
    ipDhcpBlock(cfg, bridge, {
      iface: lan.name,
      ipCidr: lan.ip,
      networkCidr: lanCidr ? (lanCidr.network + '/' + lanCidr.prefix) : lan.ip,
      poolName: 'pool-lan',
      dhcpName: 'dhcp-lan',
      dhcpEnabled: lan.dhcpEnabled,
      start: lan.dhcpStart,
      end: lan.dhcpEnd,
      lease: lan.lease,
      label: 'شبکه‌ی داخلی (LAN)',
    });
    sections.push({ title: 'شبکه‌ی داخلی (بریج، IP و DHCP)', lines: bridge });

    sections.push({ title: 'DNS', lines: dnsSection(cfg) });
    sections.push({ title: 'NAT', lines: natSection(cfg) });
    sections.push({ title: 'فهرست اینترفیس‌ها', lines: ifaceListSection(cfg, [lan.name]) });
    sections.push({ title: 'یادآوری ایمنی', lines: safetyTail(cfg) });
    return sections;
  }

  function buildVlan(cfg, withGuest) {
    var v = cfg.routerosVersion;
    var bridgeName = cfg.bridge.name;
    var vlans = cfg.vlans;
    var ports = cfg.ports;
    var sections = [];

    sections.push({ title: 'هویت روتر', lines: identCmd(cfg) });
    sections.push({ title: 'اینترفیس WAN', lines: wanSetupLines(cfg) });

    // بریج و پورت‌ها
    var b = [];
    b.push('# --- بریج و پورت‌ها (VLAN Filtering) ---');
    b.push('# vlan-filtering ابتدا خاموش است و فقط در انتهای این بخش روشن می‌شود تا ارتباط شما قطع نشود.');
    b.push('/interface bridge add name=' + bridgeName + ' vlan-filtering=no protocol-mode=rstp comment=' + q('بریج VLAN آگاه'));
    ports.forEach(function (p) {
      if (!p.isTrunk && !p.isAccess && (!p.tagged || p.tagged.length === 0) && (p.untagged === null || p.untagged === undefined)) return;
      if (p.isTrunk) {
        var trunkNative = p.untagged !== null && p.untagged !== undefined && p.untagged !== '';
        b.push('/interface bridge port add bridge=' + bridgeName + ' interface=' + p.interface +
          (trunkNative ? ' pvid=' + p.untagged + ' frame-types=admit-all' : ' frame-types=admit-only-vlan-tagged') +
          ' ingress-filtering=yes comment=' + q(trunkNative ? 'ترانک با Native VLAN ' + p.untagged : 'ترانک (فقط تگ‌دار)'));
      } else if (p.isAccess) {
        var isHybrid = p.tagged && p.tagged.length > 0;
        b.push('/interface bridge port add bridge=' + bridgeName + ' interface=' + p.interface +
          ' pvid=' + p.untagged + (isHybrid ? ' frame-types=admit-all' : ' frame-types=admit-only-vlan-untagged-and-priority-tagged') +
          ' ingress-filtering=yes comment=' +
          q(isHybrid ? 'پورت ترکیبی با Native VLAN ' + p.untagged : 'دسترسی (untagged) به VLAN ' + p.untagged));
      } else if (p.tagged && p.tagged.length > 0) {
        b.push('/interface bridge port add bridge=' + bridgeName + ' interface=' + p.interface +
          ' ingress-filtering=yes comment=' + q('عضو بریج (ترکیبی)'));
      }
    });
    b.push('');
    b.push('# جدول VLAN بریج: بریج خودش عضو tagged همه‌ی VLANهاست (چون درگاه روتر روی آن است).');
    vlans.forEach(function (vn) {
      var tagged = [bridgeName];
      var untagged = [];
      ports.forEach(function (p) {
        if ((p.tagged || []).map(Number).indexOf(Number(vn.id)) !== -1 && tagged.indexOf(p.interface) === -1) {
          tagged.push(p.interface);
        }
        if (p.untagged !== null && p.untagged !== undefined && Number(p.untagged) === Number(vn.id)) {
          if (untagged.indexOf(p.interface) === -1) untagged.push(p.interface);
        }
      });
      var line = '/interface bridge vlan add bridge=' + bridgeName + ' vlan-ids=' + vn.id + ' tagged=' + tagged.join(',');
      if (untagged.length) line += ' untagged=' + untagged.join(',');
      b.push(line);
    });
    b.push('');
    b.push('# ⚠️ فقط پس از بررسی جدول بالا، VLAN Filtering را روشن کنید.');
    b.push('# اگر پورت trunk یا دسترسی را اشتباه ببندید، ارتباط شما با روتر قطع می‌شود.');
    if (v === '6') {
      b.push('');
      b.push(verNote(v,
        'در RouterOS v6 قدیمی‌تر از 6.41 مدل VLAN بریج متفاوت است و دستورهای frame-types/ingress-filtering معتبر نیستند؛',
        ''));
      b.push(verNote(v,
        'همچنین در برخی دستگاه‌های v6 با سوییچ‌چیپ، برای offload سخت‌افزاری باید /interface ethernet switch را جداگانه پیکربندی کنید (خارج از محدوده‌ی این ابزار).',
        ''));
    } else {
      b.push('');
      b.push(verNote(v,
        '',
        'در RouterOS v7 در دستگاه‌های پشتیبانی‌کننده (مثلاً CRS3xx)، offload سخت‌افزاری VLAN به‌صورت خودکار روی بریج فعال می‌شود؛'));
      b.push(verNote(v,
        '',
        'در دستگاه‌های قدیمی‌تر مبتنی بر v6، پیکربندی سوییچ‌چیپ (/interface ethernet switch) لازم است که با v7 متفاوت است.'));
    }
    sections.push({ title: 'بریج، پورت‌ها و VLAN Filtering', lines: b });

    // VLAN interface ها + IP + DHCP
    var vi = [];
    vi.push('# --- اینترفیس‌های VLAN، آدرس IP و DHCP هر شبکه ---');
    vlans.forEach(function (vn) {
      var ifName = 'vlan' + vn.id + '-' + vn.name;
      var cidr = require_cidr(vn.subnet);
      vi.push('');
      vi.push('# ===== VLAN ' + vn.id + ' «' + vn.name + '» =====');
      vi.push('/interface vlan add name=' + ifName + ' vlan-id=' + vn.id + ' interface=' + bridgeName + ' comment=' + q('VLAN ' + vn.id + ' - ' + vn.name));
      ipDhcpBlock(cfg, vi, {
        iface: ifName,
        ipCidr: vn.subnet && vn.gateway ? (vn.gateway + '/' + (cidr ? cidr.prefix : 24)) : vn.subnet,
        networkCidr: cidr ? (cidr.network + '/' + cidr.prefix) : vn.subnet,
        poolName: 'pool-vlan' + vn.id,
        dhcpName: 'dhcp-vlan' + vn.id,
        dhcpEnabled: vn.dhcpEnabled,
        start: vn.dhcpStart,
        end: vn.dhcpEnd,
        lease: vn.lease,
        label: 'VLAN ' + vn.id + ' «' + vn.name + '»',
      });
    });
    sections.push({ title: 'شبکه‌های VLAN', lines: vi });

    // فهرست‌ها باید پیش از قواعد فایروال ساخته شوند تا ارجاع به LAN/GUEST معتبر باشد.
    var guestIfaces = [];
    var cameraIfaces = [];
    var lanIfaces = vlans.filter(function (vn) {
      var ifaceName = 'vlan' + vn.id + '-' + vn.name;
      if (withGuest && Number(vn.id) === Number(cfg.guest && cfg.guest.vlanId)) {
        guestIfaces.push(ifaceName);
        return false;
      }
      if (vn.name === 'cameras' || (cfg.lan && cfg.lan.networkPlan && cfg.lan.networkPlan.cameras && vn.name === 'cameras')) {
        cameraIfaces.push(ifaceName);
        return false;
      }
      return true;
    }).map(function (vn) { return 'vlan' + vn.id + '-' + vn.name; });
    sections.push({ title: 'فهرست اینترفیس‌ها', lines: ifaceListSection(cfg, lanIfaces, guestIfaces, cameraIfaces) });

    // مهمان
    if (withGuest) {
      var g = cfg.guest;
      var guestVlan = vlans.filter(function (x) { return Number(x.id) === Number(g.vlanId); })[0];
      var guestIf = guestVlan ? ('vlan' + guestVlan.id + '-' + guestVlan.name) : ('vlan' + g.vlanId);
      var fr = [];
      fr.push('# --- جداسازی شبکه‌ی مهمان ---');
      fr.push('# مهمان فقط به اینترنت دسترسی دارد و نمی‌تواند به دیگر شبکه‌های داخلی سر بزند.');
      fr.push('# ترتیب قواعد مهم است؛ این دستورها در هر دو نسخه یکسان‌اند.');
      fr.push('# برای کارکرد روی زنجیره خالی یا دارای قواعد قبلی، ابتدا یک لنگر موقت در ابتدای زنجیره می‌سازیم.');
      fr.push(':local guestForwardRules [/ip firewall filter find where chain=forward]');
      fr.push(':if ([:len $guestForwardRules] > 0) do={ /ip firewall filter add chain=forward action=accept disabled=yes comment="mikrotik-config:guest-forward-anchor" place-before=[:pick $guestForwardRules 0] } else={ /ip firewall filter add chain=forward action=accept disabled=yes comment="mikrotik-config:guest-forward-anchor" }');
      fr.push('/ip firewall filter add chain=forward in-interface=' + guestIf + ' out-interface-list=LAN action=drop place-before=[find where comment="mikrotik-config:guest-forward-anchor"] comment=' + q('مهمان: ممنوعیت دسترسی به شبکه داخلی'));
      fr.push('/ip firewall filter add chain=forward in-interface=' + guestIf + ' ' + wanOutputMatch(cfg) + ' action=accept place-before=[find where comment="mikrotik-config:guest-forward-anchor"] comment=' + q('مهمان: اجازه‌ی دسترسی به اینترنت'));
      // مهمان به هیچ شبکه داخلی دسترسی ندارد؛ شبکه کارکنان نیز به‌صورت پیش‌فرض به مهمان دسترسی نمی‌گیرد.
      fr.push('/ip firewall filter add chain=forward in-interface-list=LAN out-interface=' + guestIf + ' action=drop place-before=[find where comment="mikrotik-config:guest-forward-anchor"] comment=' + q('کارکنان: جلوگیری از دسترسی مستقیم به شبکه مهمان'));
      fr.push('/ip firewall filter add chain=forward in-interface=' + guestIf + ' action=drop place-before=[find where comment="mikrotik-config:guest-forward-anchor"] comment=' + q('مهمان: مسدودسازی سایر مقصدها'));
      fr.push('/ip firewall filter remove [find where comment="mikrotik-config:guest-forward-anchor"]');
      fr.push('# شبکه مهمان از فهرست LAN جداست؛ در بسته امنیتی فقط DHCP و DNS (در صورت فعال بودن DNS روتر) مجاز می‌شوند.');
      sections.push({ title: 'شبکه‌ی مهمان', lines: fr });
    }

    // جداسازی شبکه دوربین‌ها؛ فقط NVR مشخص‌شده از شبکه کارکنان می‌تواند به دوربین‌ها متصل شود.
    if (cameraIfaces.length) {
      var cameraIf = cameraIfaces[0];
      var staffVlan = vlans.filter(function (vn) { return vn.name === 'staff'; })[0] ||
        vlans.filter(function (vn) { return vn.name !== 'guest' && vn.name !== 'cameras'; })[0];
      var nvrIp = String(cfg.lan && cfg.lan.networkPlan && cfg.lan.networkPlan.nvrIp || '').trim();
      var cameraRules = [];
      cameraRules.push('# --- جداسازی شبکه دوربین‌ها ---');
      cameraRules.push('# دسترسی دوربین‌ها به شبکه کارکنان، مهمان و سایر شبکه‌های داخلی مسدود است.');
      cameraRules.push('# فقط NVR با IP مشخص‌شده می‌تواند از شبکه کارکنان به VLAN دوربین‌ها متصل شود.');
      cameraRules.push('# قواعد با لنگر در ابتدای زنجیره forward قرار می‌گیرند تا پیش از قواعد عمومی بررسی شوند.');
      cameraRules.push(':local cameraForwardRules [/ip firewall filter find where chain=forward]');
      cameraRules.push(':if ([:len $cameraForwardRules] > 0) do={ /ip firewall filter add chain=forward action=accept disabled=yes comment="mikrotik-config:camera-forward-anchor" place-before=[:pick $cameraForwardRules 0] } else={ /ip firewall filter add chain=forward action=accept disabled=yes comment="mikrotik-config:camera-forward-anchor" }');
      if (nvrIp && staffVlan) {
        var staffIf = 'vlan' + staffVlan.id + '-' + staffVlan.name;
        var nvrPlan = cfg.lan && cfg.lan.networkPlan || {};
        if (nvrPlan.nvrRestrictPorts === true) {
          String(nvrPlan.nvrTcpPorts || '').split(',').map(function (p) { return p.trim(); }).filter(Boolean).forEach(function (port) {
            cameraRules.push('/ip firewall filter add chain=forward in-interface=' + staffIf + ' out-interface=' + cameraIf + ' src-address=' + nvrIp + ' protocol=tcp dst-port=' + port + ' connection-state=new action=accept place-before=[find where comment="mikrotik-config:camera-forward-anchor"] comment=' + q('اجازه NVR به دوربین‌ها TCP/' + port));
          });
          String(nvrPlan.nvrUdpPorts || '').split(',').map(function (p) { return p.trim(); }).filter(Boolean).forEach(function (port) {
            cameraRules.push('/ip firewall filter add chain=forward in-interface=' + staffIf + ' out-interface=' + cameraIf + ' src-address=' + nvrIp + ' protocol=udp dst-port=' + port + ' connection-state=new action=accept place-before=[find where comment="mikrotik-config:camera-forward-anchor"] comment=' + q('اجازه NVR به دوربین‌ها UDP/' + port));
          });
        } else {
          cameraRules.push('/ip firewall filter add chain=forward in-interface=' + staffIf + ' out-interface=' + cameraIf + ' src-address=' + nvrIp + ' action=accept place-before=[find where comment="mikrotik-config:camera-forward-anchor"] comment=' + q('اجازه NVR مشخص‌شده به شبکه دوربین‌ها'));
        }
        cameraRules.push('/ip firewall filter add chain=forward in-interface=' + cameraIf + ' out-interface=' + staffIf + ' dst-address=' + nvrIp + ' connection-state=established,related action=accept place-before=[find where comment="mikrotik-config:camera-forward-anchor"] comment=' + q('اجازه پاسخ دوربین‌ها به ارتباط آغازشده توسط NVR'));
      }
      var cameraInternet = !(cfg.lan && cfg.lan.networkPlan && cfg.lan.networkPlan.cameraInternet === false);
      if (cameraInternet) {
        cameraRules.push('/ip firewall filter add chain=forward in-interface=' + cameraIf + ' out-interface-list=WAN action=accept place-before=[find where comment="mikrotik-config:camera-forward-anchor"] comment=' + q('دوربین‌ها: اجازه دسترسی به اینترنت'));
      } else {
        // پاسخ سرویس‌هایی که کاربر صریحاً با Port Forward از WAN منتشر کرده، مجاز می‌ماند؛
        // اما اتصال جدیدی که خود دوربین به اینترنت آغاز کند مسدود می‌شود.
        cameraRules.push('/ip firewall filter add chain=forward in-interface=' + cameraIf + ' out-interface-list=WAN connection-state=established,related connection-nat-state=dstnat action=accept place-before=[find where comment="mikrotik-config:camera-forward-anchor"] comment=' + q('دوربین‌ها: اجازه پاسخ به اتصال Port Forward شده'));
        cameraRules.push('/ip firewall filter add chain=forward in-interface=' + cameraIf + ' out-interface-list=WAN action=drop place-before=[find where comment="mikrotik-config:camera-forward-anchor"] comment=' + q('دوربین‌ها: مسدودسازی سایر دسترسی‌ها به اینترنت'));
      }
      cameraRules.push('/ip firewall filter add chain=forward out-interface=' + cameraIf + ' in-interface-list=LAN action=drop place-before=[find where comment="mikrotik-config:camera-forward-anchor"] comment=' + q('ممنوعیت دسترسی سایر دستگاه‌های شبکه کارکنان به دوربین‌ها'));
      cameraRules.push('/ip firewall filter add chain=forward in-interface=' + cameraIf + ' out-interface-list=!WAN action=drop place-before=[find where comment="mikrotik-config:camera-forward-anchor"] comment=' + q('دوربین‌ها: ممنوعیت دسترسی به شبکه‌های داخلی'));
      cameraRules.push('/ip firewall filter remove [find where comment="mikrotik-config:camera-forward-anchor"]');
      cameraRules.push(nvrIp ? '# NVR مجاز: ' + nvrIp + ' — سایر دستگاه‌های شبکه کارکنان به دوربین‌ها دسترسی ندارند.' : '# آدرس NVR تعریف نشده است؛ دسترسی بین شبکه کارکنان و دوربین‌ها به‌صورت پیش‌فرض مسدود می‌ماند.');
      sections.push({ title: 'جداسازی شبکه دوربین‌ها', lines: cameraRules });
    }

    // جداسازی شبکه‌های مهمان/دوربین باید مستقل از بسته امنیت پایه و در هر دو پشته IPv4/IPv6 برقرار باشد.
    var securityOptions = cfg.extras && cfg.extras.security || {};
    var ipv4SecurityEnabled = securityOptions.enabled === true;
    var ipv6SecurityEnabled = ipv4SecurityEnabled && securityOptions.ipv6Enabled === true;
    var segmentSecurity = [];

    // اگر بسته امنیت IPv4 خاموش است، حداقل دسترسی این VLANها به سرویس‌های خود روتر را محدود کن.
    if (!ipv4SecurityEnabled && (guestIfaces.length || cameraIfaces.length)) {
      segmentSecurity.push('# --- محدودسازی دسترسی VLANهای مهمان/دوربین به خود روتر (IPv4) ---');
      segmentSecurity.push(':local segmentInputRules [/ip firewall filter find where chain=input]');
      segmentSecurity.push(':if ([:len $segmentInputRules] > 0) do={ /ip firewall filter add chain=input action=accept disabled=yes comment="mikrotik-config:segment-input-anchor" place-before=[:pick $segmentInputRules 0] } else={ /ip firewall filter add chain=input action=accept disabled=yes comment="mikrotik-config:segment-input-anchor" }');
      if (guestIfaces.length) {
        segmentSecurity.push('/ip firewall filter add chain=input in-interface-list=GUEST protocol=udp dst-port=67 action=accept place-before=[find where comment="mikrotik-config:segment-input-anchor"] comment=' + q('مهمان: اجازه DHCP'));
        if (cfg.dns && cfg.dns.allowRemote !== false) {
          segmentSecurity.push('/ip firewall filter add chain=input in-interface-list=GUEST protocol=udp dst-port=53 action=accept place-before=[find where comment="mikrotik-config:segment-input-anchor"] comment=' + q('مهمان: اجازه DNS UDP'));
          segmentSecurity.push('/ip firewall filter add chain=input in-interface-list=GUEST protocol=tcp dst-port=53 action=accept place-before=[find where comment="mikrotik-config:segment-input-anchor"] comment=' + q('مهمان: اجازه DNS TCP'));
        }
        segmentSecurity.push('/ip firewall filter add chain=input in-interface-list=GUEST action=drop place-before=[find where comment="mikrotik-config:segment-input-anchor"] comment=' + q('مهمان: مسدودسازی سایر دسترسی‌ها به روتر'));
      }
      if (cameraIfaces.length) {
        segmentSecurity.push('/ip firewall filter add chain=input in-interface-list=CAMERAS protocol=udp dst-port=67 action=accept place-before=[find where comment="mikrotik-config:segment-input-anchor"] comment=' + q('دوربین‌ها: اجازه DHCP'));
        if (cfg.dns && cfg.dns.allowRemote !== false) {
          segmentSecurity.push('/ip firewall filter add chain=input in-interface-list=CAMERAS protocol=udp dst-port=53 action=accept place-before=[find where comment="mikrotik-config:segment-input-anchor"] comment=' + q('دوربین‌ها: اجازه DNS UDP'));
          segmentSecurity.push('/ip firewall filter add chain=input in-interface-list=CAMERAS protocol=tcp dst-port=53 action=accept place-before=[find where comment="mikrotik-config:segment-input-anchor"] comment=' + q('دوربین‌ها: اجازه DNS TCP'));
        }
        segmentSecurity.push('/ip firewall filter add chain=input in-interface-list=CAMERAS action=drop place-before=[find where comment="mikrotik-config:segment-input-anchor"] comment=' + q('دوربین‌ها: مسدودسازی سایر دسترسی‌ها به روتر'));
      }
      segmentSecurity.push('/ip firewall filter remove [find where comment="mikrotik-config:segment-input-anchor"]');
    }

    // IPv6 مستقل از بسته امنیت کامل، برای جلوگیری از دور زدن جداسازی VLAN از طریق IPv6 فیلتر می‌شود.
    var ipv6SegmentationSupported = cfg.routerosVersion !== '6' || ipv6SecurityEnabled;
    if (!ipv6SecurityEnabled && ipv6SegmentationSupported && (guestIfaces.length || cameraIfaces.length)) {
      segmentSecurity.push('# --- جداسازی دوپشته‌ای VLANهای مهمان/دوربین (IPv6) ---');
      segmentSecurity.push('# ICMPv6 برای Neighbor Discovery و عملکرد پایه IPv6 مجاز می‌ماند؛ سایر دسترسی‌های روتر محدود می‌شوند.');
      segmentSecurity.push(':local segmentInput6Rules [/ipv6 firewall filter find where chain=input]');
      segmentSecurity.push(':if ([:len $segmentInput6Rules] > 0) do={ /ipv6 firewall filter add chain=input action=accept disabled=yes comment="mikrotik-config:segment-input6-anchor" place-before=[:pick $segmentInput6Rules 0] } else={ /ipv6 firewall filter add chain=input action=accept disabled=yes comment="mikrotik-config:segment-input6-anchor" }');
      if (guestIfaces.length) {
        segmentSecurity.push('/ipv6 firewall filter add chain=input in-interface-list=GUEST protocol=icmpv6 action=accept place-before=[find where comment="mikrotik-config:segment-input6-anchor"] comment=' + q('مهمان: اجازه ICMPv6 ضروری'));
        if (cfg.dns && cfg.dns.allowRemote !== false) {
          segmentSecurity.push('/ipv6 firewall filter add chain=input in-interface-list=GUEST protocol=udp dst-port=53 action=accept place-before=[find where comment="mikrotik-config:segment-input6-anchor"] comment=' + q('مهمان: اجازه DNS IPv6 UDP'));
          segmentSecurity.push('/ipv6 firewall filter add chain=input in-interface-list=GUEST protocol=tcp dst-port=53 action=accept place-before=[find where comment="mikrotik-config:segment-input6-anchor"] comment=' + q('مهمان: اجازه DNS IPv6 TCP'));
        }
        segmentSecurity.push('/ipv6 firewall filter add chain=input in-interface-list=GUEST action=drop place-before=[find where comment="mikrotik-config:segment-input6-anchor"] comment=' + q('مهمان: مسدودسازی سایر دسترسی‌های IPv6 به روتر'));
      }
      if (cameraIfaces.length) {
        segmentSecurity.push('/ipv6 firewall filter add chain=input in-interface-list=CAMERAS protocol=icmpv6 action=accept place-before=[find where comment="mikrotik-config:segment-input6-anchor"] comment=' + q('دوربین‌ها: اجازه ICMPv6 ضروری'));
        if (cfg.dns && cfg.dns.allowRemote !== false) {
          segmentSecurity.push('/ipv6 firewall filter add chain=input in-interface-list=CAMERAS protocol=udp dst-port=53 action=accept place-before=[find where comment="mikrotik-config:segment-input6-anchor"] comment=' + q('دوربین‌ها: اجازه DNS IPv6 UDP'));
          segmentSecurity.push('/ipv6 firewall filter add chain=input in-interface-list=CAMERAS protocol=tcp dst-port=53 action=accept place-before=[find where comment="mikrotik-config:segment-input6-anchor"] comment=' + q('دوربین‌ها: اجازه DNS IPv6 TCP'));
        }
        segmentSecurity.push('/ipv6 firewall filter add chain=input in-interface-list=CAMERAS action=drop place-before=[find where comment="mikrotik-config:segment-input6-anchor"] comment=' + q('دوربین‌ها: مسدودسازی سایر دسترسی‌های IPv6 به روتر'));
      }
      segmentSecurity.push('/ipv6 firewall filter remove [find where comment="mikrotik-config:segment-input6-anchor"]');

      segmentSecurity.push(':local segmentForward6Rules [/ipv6 firewall filter find where chain=forward]');
      segmentSecurity.push(':if ([:len $segmentForward6Rules] > 0) do={ /ipv6 firewall filter add chain=forward action=accept disabled=yes comment="mikrotik-config:segment-forward6-anchor" place-before=[:pick $segmentForward6Rules 0] } else={ /ipv6 firewall filter add chain=forward action=accept disabled=yes comment="mikrotik-config:segment-forward6-anchor" }');
      if (guestIfaces.length) {
        segmentSecurity.push('/ipv6 firewall filter add chain=forward in-interface-list=GUEST out-interface-list=!WAN action=drop place-before=[find where comment="mikrotik-config:segment-forward6-anchor"] comment=' + q('IPv6 مهمان: مسدودسازی دسترسی به شبکه‌های داخلی'));
        segmentSecurity.push('/ipv6 firewall filter add chain=forward in-interface-list=!WAN out-interface-list=GUEST action=drop place-before=[find where comment="mikrotik-config:segment-forward6-anchor"] comment=' + q('IPv6: مسدودسازی دسترسی شبکه‌های داخلی به مهمان'));
        segmentSecurity.push('/ipv6 firewall filter add chain=forward in-interface-list=WAN out-interface-list=GUEST connection-state=new action=drop place-before=[find where comment="mikrotik-config:segment-forward6-anchor"] comment=' + q('IPv6: جلوگیری از اتصال جدید WAN به مهمان'));
      }
      if (cameraIfaces.length) {
        segmentSecurity.push('/ipv6 firewall filter add chain=forward in-interface-list=CAMERAS out-interface-list=!WAN action=drop place-before=[find where comment="mikrotik-config:segment-forward6-anchor"] comment=' + q('IPv6 دوربین‌ها: مسدودسازی دسترسی به شبکه‌های داخلی'));
        segmentSecurity.push('/ipv6 firewall filter add chain=forward in-interface-list=!WAN out-interface-list=CAMERAS action=drop place-before=[find where comment="mikrotik-config:segment-forward6-anchor"] comment=' + q('IPv6: مسدودسازی دسترسی شبکه‌های داخلی به دوربین‌ها'));
        segmentSecurity.push('/ipv6 firewall filter add chain=forward in-interface-list=WAN out-interface-list=CAMERAS connection-state=new action=drop place-before=[find where comment="mikrotik-config:segment-forward6-anchor"] comment=' + q('IPv6: جلوگیری از اتصال جدید WAN به دوربین‌ها'));
      }
      if (guestIfaces.length) {
        segmentSecurity.push('/ipv6 firewall filter add chain=forward in-interface-list=WAN out-interface-list=GUEST connection-state=established,related action=accept place-before=[find where comment="mikrotik-config:segment-forward6-anchor"] comment=' + q('IPv6 مهمان: اجازه پاسخ اتصالات اینترنت'));
      }
      if (cameraIfaces.length) {
        segmentSecurity.push('/ipv6 firewall filter add chain=forward in-interface-list=WAN out-interface-list=CAMERAS connection-state=established,related action=accept place-before=[find where comment="mikrotik-config:segment-forward6-anchor"] comment=' + q('IPv6 دوربین‌ها: اجازه پاسخ اتصالات اینترنت'));
      }
      if (guestIfaces.length) {
        segmentSecurity.push('/ipv6 firewall filter add chain=forward in-interface-list=GUEST out-interface-list=WAN action=accept place-before=[find where comment="mikrotik-config:segment-forward6-anchor"] comment=' + q('IPv6 مهمان: اجازه اینترنت'));
        segmentSecurity.push('/ipv6 firewall filter add chain=forward in-interface-list=GUEST action=drop place-before=[find where comment="mikrotik-config:segment-forward6-anchor"] comment=' + q('IPv6 مهمان: مسدودسازی سایر مسیرها'));
      }
      if (cameraIfaces.length) {
        if (cfg.lan && cfg.lan.networkPlan && cfg.lan.networkPlan.cameraInternet === false) {
          segmentSecurity.push('/ipv6 firewall filter add chain=forward in-interface-list=CAMERAS out-interface-list=WAN action=drop place-before=[find where comment="mikrotik-config:segment-forward6-anchor"] comment=' + q('IPv6 دوربین‌ها: مسدودسازی اینترنت'));
        } else {
          segmentSecurity.push('/ipv6 firewall filter add chain=forward in-interface-list=CAMERAS out-interface-list=WAN action=accept place-before=[find where comment="mikrotik-config:segment-forward6-anchor"] comment=' + q('IPv6 دوربین‌ها: اجازه اینترنت'));
        }
        segmentSecurity.push('/ipv6 firewall filter add chain=forward in-interface-list=CAMERAS action=drop place-before=[find where comment="mikrotik-config:segment-forward6-anchor"] comment=' + q('IPv6 دوربین‌ها: مسدودسازی سایر مسیرها'));
      }
      segmentSecurity.push('/ipv6 firewall filter remove [find where comment="mikrotik-config:segment-forward6-anchor"]');
    }
    if (segmentSecurity.length) sections.push({ title: 'امنیت مستقل شبکه‌های تفکیک‌شده', lines: segmentSecurity });

    sections.push({ title: 'DNS', lines: dnsSection(cfg) });
    sections.push({ title: 'NAT', lines: natSection(cfg) });


    sections.push({ title: 'یادآوری ایمنی', lines: safetyTail(cfg) });
    return sections;
  }

  function buildHotspot(cfg) {
    var h = cfg.hotspot;
    var v = cfg.routerosVersion;
    var sections = [];
    var netCidr = require_cidr(h.network);

    sections.push({ title: 'هویت روتر', lines: identCmd(cfg) });
    sections.push({ title: 'اینترفیس WAN', lines: wanSetupLines(cfg) });

    var core = [];
    var existingVlan = (cfg.scenario === 'vlan' || cfg.scenario === 'vlan-guest')
      ? (cfg.vlans || []).filter(function (vn) { return h.interface === 'vlan' + vn.id + '-' + vn.name; })[0] : null;
    var hotspotPool = existingVlan ? ('pool-vlan' + existingVlan.id) : 'hs-pool';
    core.push('# --- زیرساخت هات‌اسپات (بر اساس خروجی /ip hotspot setup) ---');
    core.push('# این بخش معادل دستی «Setup Wizard» هات‌اسپات است؛ در هر دو نسخه یکسان.');
    if (existingVlan) {
      core.push('# IP و DHCP از قبل روی این VLAN ساخته شده‌اند؛ از ساخت IP/DHCP تکراری خودداری شد.');
    } else {
      core.push('/ip address add address=' + h.gateway + '/' + (netCidr ? netCidr.prefix : 24) + ' interface=' + h.interface + ' comment=' + q('دروازه‌ی هات‌اسپات'));
      core.push('/ip pool add name=hs-pool ranges=' + h.poolStart + '-' + h.poolEnd);
      core.push('/ip dhcp-server network add address=' + (netCidr ? netCidr.network + '/' + netCidr.prefix : h.network) + ' gateway=' + h.gateway + ' dns-server=' + h.gateway);
      core.push('/ip dhcp-server add name=hs-dhcp address-pool=hs-pool interface=' + h.interface + ' lease-time=' + (h.lease || '1h') + ' disabled=no');
    }
    sections.push({ title: 'آدرس IP، استخر و DHCP هات‌اسپات', lines: core });

    var prof = [];
    prof.push('# --- پروفایل و سرور هات‌اسپات ---');
    prof.push('# dns-name آدرس صفحه‌ی ورود (captive portal) است.');
    prof.push('/ip hotspot profile add name=' + h.profileName + ' hotspot-address=' + h.gateway + ' dns-name=' + q(h.dnsName || 'login.local') + ' html-directory=hotspot login-by=http-chap,cookie http-cookie-lifetime=3d');
    prof.push('/ip hotspot add name=' + h.serverName + ' interface=' + h.interface + ' address-pool=' + hotspotPool + ' profile=' + h.profileName + ' idle-timeout=' + (h.idleTimeout || '5m') + ' addresses-per-mac=' + (h.addressesPerMac || 2) + ' disabled=no');
    prof.push('# برای فعال‌سازی HTTPS ورود، گواهی SSL تعیین کنید (پیشرفته — خارج از محدوده‌ی MVP).');
    sections.push({ title: 'پروفایل و سرور هات‌اسپات', lines: prof });

    var ups = [];
    ups.push('# --- پروفایل(های) کاربران هات‌اسپات (محدودیت سرعت) ---');
    (h.userProfiles || []).forEach(function (p) {
      var line = '/ip hotspot user profile add name=' + p.name;
      if (p.rateLimit) line += ' rate-limit=' + p.rateLimit;
      if (p.sharedUsers) line += ' shared-users=' + p.sharedUsers;
      line += ' comment=' + q('پروفایل کاربران هات‌اسپات');
      ups.push(line);
    });
    sections.push({ title: 'پروفایل کاربران', lines: ups });

    var us = [];
    us.push('# --- کاربران هات‌اسپات ---');
    us.push('# ⚠️ امنیت: این ابزار هیچ رمز عبوری دریافت یا تولید نمی‌کند.');
    us.push('#    پیش از استفاده، برای هر کاربر رمز مستقل تعیین کنید:');
    us.push('#    در WinBox: منوی IP > Hotspot > تب Users > کاربر > فیلد Password');
    us.push('#    یا در خط فرمان، دستور set همین بخش را با پارامتر password اجرا کنید.');
    (h.users || []).forEach(function (u) {
      var line = '/ip hotspot user add name=' + q(u.name);
      if (u.profile) line += ' profile=' + u.profile;
      if (u.rateLimit) line += ' rate-limit=' + u.rateLimit;
      if (u.comment) line += ' comment=' + q(u.comment);
      else line += ' comment=' + q('پیش از استفاده، رمز تعیین کنید');
      us.push(line);
    });
    sections.push({ title: 'کاربران هات‌اسپات', lines: us });

    if (h.walledGarden && h.walledGarden.length) {
      var wg = [];
      wg.push('# --- Walled Garden (دسترسی بدون ورود) ---');
      wg.push('# دامنه‌های مجاز پیش از لاگین؛ در هر دو نسخه یکسان.');
      h.walledGarden.forEach(function (host) {
        wg.push('/ip hotspot walled-garden add dst-host=' + q(host) + ' action=allow comment=' + q('دسترسی آزاد'));
      });
      sections.push({ title: 'Walled Garden', lines: wg });
    }

    sections.push({ title: 'DNS', lines: dnsSection(cfg) });
    // NAT مطابق خروجی رسمی setup: با src-address برای شبکه‌ی هات‌اسپات
    var nat = [];
    nat.push('# --- NAT شبکه‌ی هات‌اسپات ---');
    nat.push('# مطابق خروجی رسمی /ip hotspot setup؛ در هر دو نسخه یکسان.');
    if (cfg.nat && cfg.nat.masquerade === false) {
      nat.push('# NAT غیرفعال شده است.');
    } else {
      nat.push('/ip firewall nat add chain=srcnat src-address=' + (netCidr ? netCidr.network + '/' + netCidr.prefix : h.network) + ' action=masquerade comment=' + q('masquerade hotspot network'));
    }
    sections.push({ title: 'NAT', lines: nat });

    // فهرست اینترفیس‌ها — برای قواعد امنیتی/فایروال (اگر از قبل ساخته‌اند، این بخش را حذف کنید)
    var hsLans = [h.interface];
    sections.push({ title: 'فهرست اینترفیس‌ها', lines: ifaceListSection(cfg, hsLans) });

    sections.push({ title: 'یادآوری ایمنی', lines: safetyTail(cfg) });

    if (v === '6') {
      sections[1].lines.push('');
      sections[1].lines.push(verNote(v,
        'دستورهای هات‌اسپات در v6 و v7 یکسان‌اند؛ فقط در نسخه‌های بسیار قدیمی v6 گزینه‌های پروفایل محدودتر است.',
        ''));
    } else {
      sections[1].lines.push('');
      sections[1].lines.push(verNote(v,
        '',
        'دستورهای هات‌اسپات در v6 و v7 یکسان‌اند؛ در v7 گزینه‌های بیشتری مثل use-radius در پروفایل موجود است.'));
    }
    return sections;
  }

  function require_cidr(cidr) {
    // نسخه‌ی محلی کوچک parseCIDR (بدون وابستگی به validation.js تا ماژول‌ها مستقل بمانند)
    if (typeof cidr !== 'string') return null;
    var m = cidr.trim().match(/^(\d{1,3}(?:\.\d{1,3}){3})\/(\d{1,2})$/);
    if (!m) return null;
    var p = m[1].split('.').map(Number);
    if (p.some(function (n) { return n > 255; })) return null;
    var prefix = Number(m[2]);
    if (prefix > 32) return null;
    var ipInt = (((p[0] << 24) >>> 0) + (p[1] << 16) + (p[2] << 8) + p[3]) >>> 0;
    var mask = prefix === 0 ? 0 : (0xFFFFFFFF << (32 - prefix)) >>> 0;
    var network = (ipInt & mask) >>> 0;
    var broadcast = (network | (~mask >>> 0)) >>> 0;
    var toIp = function (n) { return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.'); };
    return { prefix: prefix, network: toIp(network), broadcast: toIp(broadcast), ip: m[1] };
  }

  /* --------------------- امکانات افزوده (اختیاری) ------------------------- */

  /** شبکه‌های هدف برای Queueها بر اساس سناریو */
  function bandwidthTargets(cfg) {
    var targets = [];
    if (cfg.scenario === 'basic' || cfg.scenario === 'beginner') {
      var c = require_cidr(cfg.lan.ip);
      if (c) targets.push({ name: 'lan', cidr: c.network + '/' + c.prefix, label: 'شبکه‌ی داخلی' });
    } else if (cfg.scenario === 'vlan' || cfg.scenario === 'vlan-guest') {
      (cfg.vlans || []).forEach(function (v) {
        var cv = require_cidr(v.subnet);
        if (cv) targets.push({ name: 'vlan' + v.id, cidr: cv.network + '/' + cv.prefix, label: 'VLAN ' + v.id + ' «' + v.name + '»' });
      });
    } else if (cfg.scenario === 'hotspot' || (cfg.features && cfg.features.hotspot)) {
      var ch = require_cidr(cfg.hotspot.network);
      if (ch) targets.push({ name: 'hotspot', cidr: ch.network + '/' + ch.prefix, label: 'هات‌اسپات' });
    }
    if (cfg.features && cfg.features.hotspot) {
      var hc = require_cidr(cfg.hotspot && cfg.hotspot.network);
      if (hc && !targets.some(function (t) { return t.cidr === hc.network + '/' + hc.prefix; })) targets.push({ name: 'hotspot', cidr: hc.network + '/' + hc.prefix, label: 'هات‌اسپات' });
    }
    return targets;
  }

  function wireguardSiteToSiteSection(cfg) {
    var p = cfg.vpn, peer = p.peers[0], out = [];
    var allowed = [peer.tunnelAddress].concat(p.remoteNetworks || []).join(',');
    out.push('# --- WireGuard Site-to-Site (RouterOS v7) ---');
    out.push('# این بخش فقط روی همین روتر اجرا می‌شود؛ برای سمت مقابل، مقادیر محلی/راه‌دور را معکوس کنید.');
    out.push('# ابتدا Interface را بسازید؛ Private Key توسط خود RouterOS تولید می‌شود و هرگز در این فایل قرار نمی‌گیرد.');
    if (p.bootstrapComplete === true) {
      out.push('# Interface و آدرس تونل قبلاً با فایل Bootstrap ساخته شده‌اند؛ در این مرحله دوباره ساخته نمی‌شوند.');
    } else {
      out.push('/interface wireguard add name=' + p.interfaceName + ' listen-port=' + Number(p.listenPort) + ' mtu=1420 comment=' + q('WG-S2S-' + p.interfaceName + '-IFACE'));
      out.push('/ip address add address=' + p.tunnelAddress + ' interface=' + p.interfaceName + ' comment=' + q('WG-S2S-' + p.interfaceName + '-ADDR'));
      out.push('# پس از ساخت Interface، Public Key محلی را با دستور زیر مشاهده کنید:');
      out.push('# /interface wireguard print detail where name=' + p.interfaceName);
    }
    out.push('/interface wireguard peers add interface=' + p.interfaceName + ' public-key=' + q(peer.publicKey) + ' endpoint-address=' + p.endpointAddress + ' endpoint-port=' + Number(p.endpointPort) + ' allowed-address=' + allowed + ' persistent-keepalive=25s comment=' + q('WG-S2S-' + p.interfaceName + '-PEER'));
    (p.remoteNetworks || []).forEach(function (network) { out.push('/ip route add dst-address=' + network + ' gateway=' + p.interfaceName + ' comment=' + q('WG-S2S-' + p.interfaceName + '-ROUTE')); });
    if (!(cfg.extras && cfg.extras.security && cfg.extras.security.enabled)) out.push('/ip firewall filter add chain=input in-interface-list=WAN protocol=udp dst-port=' + Number(p.listenPort) + ' action=accept place-before=0 comment=' + q('WG-S2S-' + p.interfaceName + '-INPUT'));
    out.push('/ip firewall filter add chain=input in-interface=' + p.interfaceName + ' action=drop place-before=0 comment=' + q('WG-S2S-' + p.interfaceName + '-INPUT-DROP'));
    // RouterOS place-before=0 inserts at the top. Add drops first so final order is allow rules, then isolation drops.
    var forwardRules = [
      '/ip firewall filter add chain=forward in-interface=' + p.interfaceName + ' action=drop place-before=0 comment=' + q('WG-S2S-' + p.interfaceName + '-FWD-DROP-IN'),
      '/ip firewall filter add chain=forward out-interface=' + p.interfaceName + ' action=drop place-before=0 comment=' + q('WG-S2S-' + p.interfaceName + '-FWD-DROP-OUT')
    ];
    ((p.access && p.access.allowedNetworks) || []).forEach(function (local) { (p.remoteNetworks || []).forEach(function (remote) {
      forwardRules.push('/ip firewall filter add chain=forward in-interface=' + p.interfaceName + ' src-address=' + remote + ' dst-address=' + local + ' action=accept place-before=0 comment=' + q('WG-S2S-' + p.interfaceName + '-FWD-IN'));
      forwardRules.push('/ip firewall filter add chain=forward out-interface=' + p.interfaceName + ' src-address=' + local + ' dst-address=' + remote + ' action=accept place-before=0 comment=' + q('WG-S2S-' + p.interfaceName + '-FWD-OUT'));
    }); });
    forwardRules.forEach(function (rule) { out.push(rule); });
    out.push('# اینترفیس WireGuard عضو LAN یا Interface List مدیریت نمی‌شود؛ دسترسی مدیریتی از تونل باز نیست.');
    out.push('# سمت مقابل باید به‌صورت معکوس تنظیم شود و Public Key این روتر را به‌عنوان Peer ثبت کند.');
    return [{ title: 'WireGuard Site-to-Site', lines: out }];
  }

  function buildExtras(cfg) {
    var out = [];
    var ex = cfg.extras || {};

    // ۱) پورت فوروارد
    var pf = ex.portForward;
    if (pf && pf.enabled && pf.rules && pf.rules.length) {
      var l = [];
      l.push('# --- پورت فوروارد: دسترسی از اینترنت به سرویس‌های داخلی (DVR، دوربین، سرور…) ---');
      l.push('# ⚠️ هشدارها:');
      l.push('#  * برای دسترسی پایدار معمولاً به IP عمومی ثابت نیاز دارید؛ با تغییر IP اینترنت، دسترسی قطع می‌شود.');
      l.push('#  * هر سرویس منتشرشده در معرض اینترنت است: پورت‌های غیرپیش‌فرض و رمز قوی انتخاب کنید.');
      if (pf.hairpin === true) {
        l.push('# Hairpin NAT فعال است؛ فقط برای کلاینت‌های LAN و زمانی که IP عمومی روی خود MikroTik باشد.');
      } else {
        l.push('# Hairpin NAT غیرفعال است؛ کاربران LAN از IP خصوصی یا VPN استفاده کنند.');
      }
      l.push('# این دستورها در هر دو نسخه‌ی v6 و v7 یکسان‌اند.');
      pf.rules.forEach(function (r) {
        var protos = (r.protocol === 'tcp,udp' || r.protocol === 'both') ? ['tcp', 'udp'] : [r.protocol];
        protos.forEach(function (pr) {
          l.push('/ip firewall nat add chain=dstnat protocol=' + pr + ' dst-address-type=local dst-port=' + r.dstPort +
            ' ' + wanInputMatch(cfg) + ' action=dst-nat to-addresses=' + r.toIp +
            ' to-ports=' + (r.toPort || r.dstPort) + ' comment=' + q('فوروارد ' + (r.name || 'سرویس داخلی')));
          if (pf.hairpin === true) {
            l.push('/ip firewall nat add chain=dstnat protocol=' + pr + ' dst-address-type=local dst-port=' + r.dstPort +
              ' in-interface-list=LAN action=dst-nat to-addresses=' + r.toIp + ' to-ports=' + (r.toPort || r.dstPort) +
              ' comment=' + q('Hairpin فوروارد ' + (r.name || 'سرویس داخلی')));
            l.push('/ip firewall nat add chain=srcnat in-interface-list=LAN out-interface-list=LAN connection-nat-state=dstnat dst-address=' + r.toIp +
              ' action=masquerade comment=' + q('Hairpin NAT بازگشت ' + (r.name || 'سرویس داخلی')));
          }
        });
      });
      out.push({ title: 'پورت فوروارد', lines: l });
    }

    // ۲) بسته‌ی امنیت پایه
    var sec = ex.security;
    if (sec && sec.enabled) {
      var s = [];
      s.push('# --- بسته‌ی امنیت پایه IPv4 (محافظت از خود روتر) ---');
      s.push('# پیش از اجرا از Safe Mode (Ctrl+X) یا دسترسی فیزیکی/کنسول استفاده کنید.');
      s.push('# قواعد به ابتدای زنجیره درج می‌شوند؛ ابتدا لنگر موقت ساخته و در پایان حذف می‌شود.');
      s.push('# ترتیب نهایی: سرویس‌های ضروری مهمان، drop مهمان، established/related/untracked، invalid، LAN، ICMP اختیاری، drop نهایی.');
      s.push('# بسته IPv4؛ فایروال IPv6 فقط در صورت انتخاب صریح کاربر در همین بخش ساخته می‌شود.');
      s.push(':local inputRules [/ip firewall filter find where chain=input]');
      s.push(':if ([:len $inputRules] > 0) do={ /ip firewall filter add chain=input action=accept disabled=yes comment="mikrotik-config:input-anchor" place-before=[:pick $inputRules 0] } else={ /ip firewall filter add chain=input action=accept disabled=yes comment="mikrotik-config:input-anchor" }');
      if ((cfg.scenario === 'vlan-guest' || (cfg.features && cfg.features.guest)) && cfg.guest) {
        var guestVlanForSecurity = (cfg.vlans || []).filter(function (x) { return Number(x.id) === Number(cfg.guest.vlanId); })[0];
        if (guestVlanForSecurity) {
          s.push('/ip firewall filter add chain=input in-interface-list=GUEST protocol=udp dst-port=67 action=accept place-before=[find where comment="mikrotik-config:input-anchor"] comment=' + q('مهمان: اجازه DHCP'));
          if (cfg.dns && cfg.dns.allowRemote !== false) {
            s.push('/ip firewall filter add chain=input in-interface-list=GUEST protocol=udp dst-port=53 action=accept place-before=[find where comment="mikrotik-config:input-anchor"] comment=' + q('مهمان: اجازه DNS روی UDP'));
            s.push('/ip firewall filter add chain=input in-interface-list=GUEST protocol=tcp dst-port=53 action=accept place-before=[find where comment="mikrotik-config:input-anchor"] comment=' + q('مهمان: اجازه DNS روی TCP'));
          }
          // این قاعده عمداً قبل از established قرار می‌گیرد تا نشست مدیریتی قدیمی مهمان هم عبور نکند.
          s.push('/ip firewall filter add chain=input in-interface-list=GUEST action=drop place-before=[find where comment="mikrotik-config:input-anchor"] comment=' + q('امنیت: مسدودسازی دسترسی مهمان به روتر'));
        }
      }
      var cameraPlanForSecurity = (cfg.lan && cfg.lan.networkPlan && cfg.lan.networkPlan.cameras) || (cfg.vlans || []).some(function (vn) { return vn && vn.name === 'cameras'; });
      if (cameraPlanForSecurity) {
        // VLAN دوربین از LAN جداست؛ فقط سرویس‌های ضروری روتر برای DHCP و DNS مجاز می‌شوند.
        s.push('/ip firewall filter add chain=input in-interface-list=CAMERAS protocol=udp dst-port=67 action=accept place-before=[find where comment="mikrotik-config:input-anchor"] comment=' + q('دوربین‌ها: اجازه دریافت IP از DHCP'));
        if (cfg.dns && cfg.dns.allowRemote !== false) {
          s.push('/ip firewall filter add chain=input in-interface-list=CAMERAS protocol=udp dst-port=53 action=accept place-before=[find where comment="mikrotik-config:input-anchor"] comment=' + q('دوربین‌ها: اجازه DNS روی UDP'));
          s.push('/ip firewall filter add chain=input in-interface-list=CAMERAS protocol=tcp dst-port=53 action=accept place-before=[find where comment="mikrotik-config:input-anchor"] comment=' + q('دوربین‌ها: اجازه DNS روی TCP'));
        }
        s.push('/ip firewall filter add chain=input in-interface-list=CAMERAS action=drop place-before=[find where comment="mikrotik-config:input-anchor"] comment=' + q('دوربین‌ها: مسدودسازی دسترسی مدیریتی به روتر'));
      }
      if (cfg.vpn && cfg.vpn.enabled === true && cfg.vpn.protocol === 'wireguard' && cfg.vpn.mode === 'site-to-site') s.push('/ip firewall filter add chain=input in-interface-list=WAN protocol=udp dst-port=' + Number(cfg.vpn.listenPort) + ' action=accept place-before=[find where comment="mikrotik-config:input-anchor"] comment=' + q('WG-S2S-' + cfg.vpn.interfaceName + '-INPUT'));
      s.push('/ip firewall filter add chain=input connection-state=established,related,untracked action=accept place-before=[find where comment="mikrotik-config:input-anchor"] comment=' + q('امنیت: اجازه اتصالات برقرار و مرتبط'));
      s.push('/ip firewall filter add chain=input connection-state=invalid action=drop place-before=[find where comment="mikrotik-config:input-anchor"] comment=' + q('امنیت: حذف بسته‌های نامعتبر'));
      s.push('/ip firewall filter add chain=input in-interface-list=LAN action=accept place-before=[find where comment="mikrotik-config:input-anchor"] comment=' + q('امنیت: اجازه دسترسی از شبکه داخلی'));
      if (sec.allowIcmp !== false) {
        s.push('/ip firewall filter add chain=input in-interface-list=WAN protocol=icmp action=accept place-before=[find where comment="mikrotik-config:input-anchor"] comment=' + q('امنیت: اجازه پینگ IPv4 از اینترنت'));
      }
      s.push('/ip firewall filter add chain=input action=drop place-before=[find where comment="mikrotik-config:input-anchor"] comment=' + q('امنیت: مسدودسازی سایر دسترسی‌ها به روتر'));
      s.push('/ip firewall filter remove [find where comment="mikrotik-config:input-anchor"]');
      out.push({ title: 'بسته‌ی امنیت پایه IPv4', lines: s });

      if (sec.ipv6Enabled === true) {
        var v6 = [];
        var guestPlanForIpv6 = (cfg.scenario === 'vlan-guest' || (cfg.features && cfg.features.guest)) && cfg.guest &&
          (cfg.vlans || []).some(function (vn) { return Number(vn.id) === Number(cfg.guest.vlanId); });
        var cameraPlanForIpv6 = (cfg.lan && cfg.lan.networkPlan && cfg.lan.networkPlan.cameras) || (cfg.vlans || []).some(function (vn) { return vn && vn.name === 'cameras'; });
        v6.push('# --- فایروال پایه IPv6 ---');
        v6.push('# مدیریت روتر فقط از LAN؛ اتصال خروجی LAN به WAN مجاز؛ اتصال جدید ورودی WAN به LAN مسدود.');
        v6.push('# ICMPv6 در input برای عملکرد IPv6 پذیرفته می‌شود. در forward فقط ترافیک LAN به WAN مجاز است؛ پاسخ‌ها و خطاهای مرتبط از مسیر connection-state=related عبور می‌کنند.');
        v6.push(':local input6Rules [/ipv6 firewall filter find where chain=input]');
        v6.push(':if ([:len $input6Rules] > 0) do={ /ipv6 firewall filter add chain=input action=accept disabled=yes comment="mikrotik-config:ipv6-input-anchor" place-before=[:pick $input6Rules 0] } else={ /ipv6 firewall filter add chain=input action=accept disabled=yes comment="mikrotik-config:ipv6-input-anchor" }');
        v6.push('/ipv6 firewall filter add chain=input connection-state=established,related,untracked action=accept place-before=[find where comment="mikrotik-config:ipv6-input-anchor"] comment=' + q('IPv6: اجازه اتصالات برقرار و مرتبط'));
        v6.push('/ipv6 firewall filter add chain=input connection-state=invalid action=drop place-before=[find where comment="mikrotik-config:ipv6-input-anchor"] comment=' + q('IPv6: حذف بسته‌های نامعتبر ورودی'));
        v6.push('/ipv6 firewall filter add chain=input protocol=icmpv6 action=accept place-before=[find where comment="mikrotik-config:ipv6-input-anchor"] comment=' + q('IPv6: اجازه ICMPv6 ضروری'));
        if (cfg.dns && cfg.dns.allowRemote !== false && guestPlanForIpv6) {
          v6.push('/ipv6 firewall filter add chain=input in-interface-list=GUEST protocol=udp dst-port=53 action=accept place-before=[find where comment="mikrotik-config:ipv6-input-anchor"] comment=' + q('IPv6 مهمان: اجازه DNS روی UDP'));
          v6.push('/ipv6 firewall filter add chain=input in-interface-list=GUEST protocol=tcp dst-port=53 action=accept place-before=[find where comment="mikrotik-config:ipv6-input-anchor"] comment=' + q('IPv6 مهمان: اجازه DNS روی TCP'));
        }
        if (cfg.dns && cfg.dns.allowRemote !== false && cameraPlanForIpv6) {
          v6.push('/ipv6 firewall filter add chain=input in-interface-list=CAMERAS protocol=udp dst-port=53 action=accept place-before=[find where comment="mikrotik-config:ipv6-input-anchor"] comment=' + q('IPv6 دوربین‌ها: اجازه DNS روی UDP'));
          v6.push('/ipv6 firewall filter add chain=input in-interface-list=CAMERAS protocol=tcp dst-port=53 action=accept place-before=[find where comment="mikrotik-config:ipv6-input-anchor"] comment=' + q('IPv6 دوربین‌ها: اجازه DNS روی TCP'));
        }
        v6.push('/ipv6 firewall filter add chain=input in-interface-list=WAN protocol=udp src-port=547 dst-port=546 action=accept place-before=[find where comment="mikrotik-config:ipv6-input-anchor"] comment=' + q('IPv6: اجازه پاسخ DHCPv6 Client'));
        v6.push('/ipv6 firewall filter add chain=input in-interface-list=LAN action=accept place-before=[find where comment="mikrotik-config:ipv6-input-anchor"] comment=' + q('IPv6: اجازه مدیریت و سرویس‌ها از LAN'));
        v6.push('/ipv6 firewall filter add chain=input action=drop place-before=[find where comment="mikrotik-config:ipv6-input-anchor"] comment=' + q('IPv6: مسدودسازی سایر دسترسی‌ها به روتر'));
        v6.push('/ipv6 firewall filter remove [find where comment="mikrotik-config:ipv6-input-anchor"]');
        v6.push(':local forward6Rules [/ipv6 firewall filter find where chain=forward]');
        v6.push(':if ([:len $forward6Rules] > 0) do={ /ipv6 firewall filter add chain=forward action=accept disabled=yes comment="mikrotik-config:ipv6-forward-anchor" place-before=[:pick $forward6Rules 0] } else={ /ipv6 firewall filter add chain=forward action=accept disabled=yes comment="mikrotik-config:ipv6-forward-anchor" }');
        v6.push('/ipv6 firewall filter add chain=forward connection-state=established,related,untracked action=accept place-before=[find where comment="mikrotik-config:ipv6-forward-anchor"] comment=' + q('IPv6: اجازه ترافیک برقرار و مرتبط'));
        v6.push('/ipv6 firewall filter add chain=forward connection-state=invalid action=drop place-before=[find where comment="mikrotik-config:ipv6-forward-anchor"] comment=' + q('IPv6: حذف بسته‌های نامعتبر عبوری'));
        v6.push('/ipv6 firewall filter add chain=forward in-interface-list=LAN out-interface-list=WAN protocol=icmpv6 action=accept place-before=[find where comment="mikrotik-config:ipv6-forward-anchor"] comment=' + q('IPv6: اجازه ICMPv6 ضروری از LAN به WAN'));

        v6.push('/ipv6 firewall filter add chain=forward in-interface-list=LAN out-interface-list=WAN action=accept place-before=[find where comment="mikrotik-config:ipv6-forward-anchor"] comment=' + q('IPv6: اجازه اتصال LAN به اینترنت'));
        if (guestPlanForIpv6) {
          v6.push('/ipv6 firewall filter add chain=forward in-interface-list=GUEST out-interface-list=WAN action=accept place-before=[find where comment="mikrotik-config:ipv6-forward-anchor"] comment=' + q('IPv6: اجازه اینترنت برای شبکه مهمان'));
        }
        if (cameraPlanForIpv6) {
          var cameraInternetForIpv6 = cfg.lan && cfg.lan.networkPlan && cfg.lan.networkPlan.cameraInternet === false;
          if (cameraInternetForIpv6) {
            v6.push('/ipv6 firewall filter add chain=forward in-interface-list=CAMERAS out-interface-list=WAN action=drop place-before=[find where comment="mikrotik-config:ipv6-forward-anchor"] comment=' + q('IPv6: مسدودسازی اینترنت شبکه دوربین‌ها'));
          } else {
            v6.push('/ipv6 firewall filter add chain=forward in-interface-list=CAMERAS out-interface-list=WAN action=accept place-before=[find where comment="mikrotik-config:ipv6-forward-anchor"] comment=' + q('IPv6: اجازه اینترنت برای شبکه دوربین‌ها'));
          }
        }
        v6.push('/ipv6 firewall filter add chain=forward in-interface-list=WAN out-interface-list=LAN connection-state=new action=drop place-before=[find where comment="mikrotik-config:ipv6-forward-anchor"] comment=' + q('IPv6: جلوگیری از اتصال جدید اینترنت به LAN'));
        v6.push('/ipv6 firewall filter add chain=forward action=drop place-before=[find where comment="mikrotik-config:ipv6-forward-anchor"] comment=' + q('IPv6: مسدودسازی سایر مسیرهای عبوری'));
        v6.push('/ipv6 firewall filter remove [find where comment="mikrotik-config:ipv6-forward-anchor"]');
        out.push({ title: 'فایروال پایه IPv6', lines: v6 });
      }
    }

    // ۳) محدودسازی سرعت
    var bw = ex.bandwidth;
    if (bw && bw.enabled) {
      var b = [];
      b.push('# --- محدودسازی سرعت (Queue) ---');
      b.push('# ⚠️ اگر قاعده‌ی fasttrack-connection در فایروال دارید، ترافیک fasttrack از Queue عبور می‌کند');
      b.push('#    و محدودیت اعمال نمی‌شود؛ آن قاعده را حذف یا محدود کنید (این ابزار fasttrack نمی‌سازد).');
      b.push('#    ترتیب سقف‌ها: max-limit=آپلود/دانلود — نمونه: 5M/20M یعنی آپلود 5 و دانلود 20.');
      b.push('# این دستورها در هر دو نسخه‌ی v6 و v7 یکسان‌اند.');
      var targets = bandwidthTargets(cfg);
      if (bw.mode === 'pcq') {
        b.push('# حالت عادلانه (PCQ): هر کاربر تا سقف مشخص‌شده استفاده می‌کند و ظرفیت آزاد بین کاربران فعال تقسیم می‌شود.');
        b.push('/queue type add name=pcq-download kind=pcq pcq-rate=' + bw.perUserDown + ' pcq-classifier=dst-address comment=' + q('سقف دانلود هر کاربر'));
        b.push('/queue type add name=pcq-upload kind=pcq pcq-rate=' + bw.perUserUp + ' pcq-classifier=src-address comment=' + q('سقف آپلود هر کاربر'));
        targets.forEach(function (t) {
          b.push('/queue simple add name=limit-' + t.name + ' target=' + t.cidr +
            ' max-limit=' + bw.upRate + '/' + bw.downRate + ' queue=pcq-upload/pcq-download comment=' + q('سرعت ' + t.label));
        });
      } else {
        b.push('# حالت ساده: فقط سقف کلی برای هر شبکه (بدون تقسیم خودکار بین کاربران).');
        targets.forEach(function (t) {
          b.push('/queue simple add name=limit-' + t.name + ' target=' + t.cidr +
            ' max-limit=' + bw.upRate + '/' + bw.downRate + ' comment=' + q('سرعت ' + t.label));
        });
      }
      out.push({ title: 'محدودسازی سرعت', lines: b });
    }

    return out;
  }

  /* ------------------------------- خروجی کل ------------------------------ */

  function buildSystemSections(cfg) {
    var out = [], sys = cfg.system || {};
    if (sys.ntp && sys.ntp.enabled) {
      var n = ['# --- همگام‌سازی ساعت با NTP ---'];
      if (cfg.routerosVersion === '6') n.push('/system ntp client set enabled=yes primary-ntp=' + (sys.ntp.primary || '162.159.200.1') + ' secondary-ntp=' + (sys.ntp.secondary || '162.159.200.123'));
      else { n.push('/system ntp client set enabled=yes'); n.push('/system ntp client servers add address=' + (sys.ntp.primary || 'time.cloudflare.com')); if (sys.ntp.secondary) n.push('/system ntp client servers add address=' + sys.ntp.secondary); }
      out.push({ title: 'همگام‌سازی ساعت (NTP)', lines: n });
    }
    if (sys.adminUser && sys.adminUser.enabled) out.push({ title: 'کاربر مدیریتی جدید', lines: [
      '# حساب جدید ابتدا غیرفعال ساخته می‌شود تا بدون رمز فعال نشود.',
      '# پس از اعمال، برای حساب رمز قوی تعیین کنید و سپس disabled=no کنید.',
      '/user add name=' + q(sys.adminUser.name) + ' group=full disabled=yes comment=' + q('پس از تعیین رمز فعال شود')
    ]});
    return out;
  }

  function buildSections(cfg) {
    var sections;
    switch (cfg.scenario) {
      case 'basic':
      case 'beginner':
        sections = buildBasic(cfg);
        break;
      case 'vlan':
        sections = buildVlan(cfg, !!(cfg.features && cfg.features.guest));
        break;
      case 'vlan-guest':
        sections = buildVlan(cfg, true);
        break;
      case 'hotspot':
        sections = buildHotspot(cfg);
        break;
      default:
        return [{ title: 'خطا', lines: ['# سناریوی نامعتبر'] }];
    }
    if (cfg.scenario !== 'hotspot' && cfg.features && cfg.features.hotspot) {
      var hs = buildHotspot(cfg).filter(function (s) {
        return ['آدرس IP، استخر و DHCP هات‌اسپات','پروفایل و سرور هات‌اسپات','پروفایل کاربران','کاربران هات‌اسپات','Walled Garden'].indexOf(s.title) !== -1;
      });
      sections.splice(sections.length - 1, 0, ...hs);
    }
    var extras = buildExtras(cfg).concat(buildSystemSections(cfg));
    if (cfg.vpn && cfg.vpn.enabled === true && cfg.vpn.protocol === 'wireguard' && cfg.vpn.mode === 'site-to-site') extras = extras.concat(wireguardSiteToSiteSection(cfg));
    if (extras.length) sections.splice(sections.length - 1, 0, ...extras);
    if (cfg.scenario === 'vlan' || cfg.scenario === 'vlan-guest') {
      sections.push({ title: 'فعال‌سازی نهایی VLAN Filtering', lines: [
        '# این مرحله عمداً آخرین مرحله است: ابتدا VLAN interface، IP، DHCP و قواعد امنیتی ساخته می‌شوند.',
        '# پیش از اعمال، مطمئن شوید پورت مدیریت در VLAN صحیح قرار دارد و مسیر دسترسی به CPU/Bridge در جدول VLAN مجاز است.',
        '/interface bridge set ' + cfg.bridge.name + ' vlan-filtering=yes'
      ] });
    }
    return sections;
  }

  function headerLines(cfg, now) {
    var dateStr = (now instanceof Date ? now : new Date(now || Date.now())).toISOString();
    var out = [];
    out.push(SEP);
    out.push('#  RouterOS configuration generated by mikrotik-config');
    out.push('#  کانفیگ MikroTik ساخته‌شده با ابزار استاتیک mikrotik-config');
    out.push('#  --------------------------------------------------------------------');
    out.push('#  تاریخ تولید (UTC): ' + dateStr);
    out.push('#  نسخه‌ی هدف: RouterOS v' + cfg.routerosVersion + (cfg.routerosVersion === '6' ? ' (هدف: 6.41 یا جدیدتر)' : ''));
    out.push('#  سناریو: ' + (SCENARIO_TITLES[cfg.scenario] || cfg.scenario));
    out.push('#  --------------------------------------------------------------------');
    out.push('#  ⚠️ هشدار مهم — پیش از اعمال حتماً بخوانید:');
    out.push('#  1) این فایل را خط‌به‌خط بررسی کنید؛ ابزار هیچ دستوری را اجرا نمی‌کند و');
    out.push('#     هیچ اتصالی به روتر ندارد. اعمال تغییرات کاملاً به عهده‌ی شماست.');
    out.push('#  2) اشتباه در تنظیم اینترفیس WAN یا پورت trunk می‌تواند دسترسی راه دور');
    out.push('#     (WinBox/SSH) را قطع کند؛ حتماً در محیط آزمایشی یا با دسترسی فیزیکی/کنسول');
    out.push('#     بررسی و آزمایش کنید.');
    out.push('#  3) پیش از اعمال، از پیکربندی فعلی Backup بگیرید.');
    out.push(SEP);
    out.push('');
    return out;
  }

  function footerLines() {
    return ['', SEP, '#  پایان کانفیگ — پس از اعمال، حتماً دسترسی WinBox/SSH خود را آزمایش کنید.', SEP, ''];
  }

  /**
   * تولید خروجی کامل پروژه.
   * @param cfg پیکربندی (مدل داده‌ی ابزار)
   * @param opts { now: Date|string } برای تست‌پذیری قطعی
   * @returns { sections, rsc, text, version, scenarioTitle }
   */
  function generateProject(cfg, opts) {
    opts = opts || {};
    var sections = buildSections(cfg);
    var lines = headerLines(cfg, opts.now);
    sections.forEach(function (s) {
      lines.push(SEP);
      lines.push('# بخش: ' + s.title);
      lines.push(SEP);
      s.lines.forEach(function (l) { lines.push(l); });
      lines.push('');
    });
    footerLines().forEach(function (l) { lines.push(l); });
    var text = lines.join('\n');
    return {
      sections: sections,
      rsc: text,
      text: text,
      version: cfg.routerosVersion,
      scenarioTitle: SCENARIO_TITLES[cfg.scenario] || cfg.scenario,
    };
  }


  /*
   * Coordinated two-router WireGuard workflow.
   * Bootstrap never transfers or creates private keys. RouterOS creates each keypair;
   * the operator copies only the public keys into localPublicKey before finalization.
   */
  function generateWireGuardSiteToSitePair(configA, configB, opts) {
    opts = opts || {};
    function clone(value) { return JSON.parse(JSON.stringify(value)); }
    function fail(message) { return { ok: false, error: message, bootstrap: null, finalize: null }; }
    if (!configA || !configB) return fail('پیکربندی هر دو روتر لازم است.');
    var a = clone(configA), b = clone(configB);
    var pa = a.vpn || {}, pb = b.vpn || {};
    if (a.routerosVersion !== '7' || b.routerosVersion !== '7') return fail('WireGuard Site-to-Site در این ابزار فقط برای RouterOS v7 تولید می‌شود.');
    if ((a.multiWan && a.multiWan.enabled) || (b.multiWan && b.multiWan.enabled)) return fail('ترکیب Multi-WAN و VPN تا پیاده‌سازی Policy Routing مسدود است.');
    if (pa.protocol !== 'wireguard' || pb.protocol !== 'wireguard' ||
        pa.mode !== 'site-to-site' || pb.mode !== 'site-to-site') return fail('هر دو سمت باید روی WireGuard و Site-to-Site تنظیم شده باشند.');
    function validInterfaceName(plan, cfg) {
      var name = String(plan.interfaceName || '');
      if (!/^[A-Za-z0-9_.-]{1,31}$/.test(name)) return false;
      var reserved = [cfg.wan && cfg.wan.interface, cfg.wan && cfg.wan.name, cfg.lan && cfg.lan.name,
        cfg.bridge && cfg.bridge.name].concat((cfg.lan && Array.isArray(cfg.lan.ports) ? cfg.lan.ports : []).map(function (p) {
          return typeof p === 'string' ? p : p && p.interface;
        }));
      return reserved.filter(Boolean).indexOf(name) === -1;
    }
    if (!validInterfaceName(pa, a) || !validInterfaceName(pb, b)) return fail('نام Interface WireGuard باید معتبر و با WAN، LAN، Bridge و پورت‌های فیزیکی موجود متفاوت باشد. از نام اختصاصی و آزاد استفاده کنید.');
    function validHost(value) {
      var s = String(value || '').trim();
      if (!s || s.length > 253 || /[\s/:]/.test(s)) return false;
      if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(s)) return s.split('.').every(function (x) { return Number(x) <= 255; });
      return /^[A-Za-z0-9.-]+$/.test(s) && s.split('.').every(function (label) {
        return label.length > 0 && label.length <= 63 && /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/.test(label);
      });
    }
    function publicIPv4(value) {
      var text = String(value || ''), parts = text.split('.');
      var allNumeric = parts.length > 0 && parts.every(function (part) {
        return part.length > 0 && part.split('').every(function (ch) { return ch >= '0' && ch <= '9'; });
      });
      if (!allNumeric) return true;
      if (parts.length !== 4) return false;
      var octets = parts.map(Number);
      if (octets.some(function (n) { return n < 0 || n > 255; })) return false;
      var a = octets[0], b = octets[1];
      if (a === 10 || a === 127 || a === 0 || a >= 224) return false;
      if (a === 172 && b >= 16 && b <= 31) return false;
      if (a === 192 && b === 168) return false;
      if (a === 169 && b === 254) return false;
      if (a === 100 && b >= 64 && b <= 127) return false;
      if (a === 192 && b === 0 && octets[2] === 2) return false;
      if (a === 198 && (b === 18 || b === 19 || (b === 51 && octets[2] === 100))) return false;
      if (a === 203 && b === 0 && octets[2] === 113) return false;
      return true;
    }
    if (!validHost(pa.publicEndpointAddress) || !validHost(pb.publicEndpointAddress) ||
        !publicIPv4(pa.publicEndpointAddress) || !publicIPv4(pb.publicEndpointAddress)) {
      return fail('Endpoint باید IP عمومی قابل مسیریابی یا DDNS عمومی باشد؛ IP خصوصی، CGNAT و آدرس‌های رزروشده قابل استفاده نیستند.');
    }
    if (pa.cgnat === true || pb.cgnat === true) return fail('CGNAT اتصال مستقیم ورودی WireGuard را مسدود می‌کند؛ از ISP یک IPv4 عمومی بگیرید یا طراحی را با یک سرور واسط جداگانه انجام دهید.');
    if (pa.behindNat === true && pa.portForwardConfirmed !== true) return fail('روتر A پشت NAT است؛ ابتدا UDP port را از مودم/فایروال بالادست به IP داخلی MikroTik هدایت و تأیید کنید.');
    if (pb.behindNat === true && pb.portForwardConfirmed !== true) return fail('روتر B پشت NAT است؛ ابتدا UDP port را از مودم/فایروال بالادست به IP داخلی MikroTik هدایت و تأیید کنید.');
    function validPort(value) { var n = Number(value); return Number.isInteger(n) && n >= 1 && n <= 65535; }
    if (!validPort(pa.listenPort) || !validPort(pb.listenPort)) return fail('پورت UDP هر دو روتر باید بین 1 تا 65535 باشد.');
    var ta = require_cidr(pa.tunnelAddress), tb = require_cidr(pb.tunnelAddress);
    if (!ta || !tb || ta.prefix < 16 || ta.prefix > 30 || tb.prefix < 16 || tb.prefix > 30) {
      return fail('آدرس تونل هر دو روتر باید IPv4 CIDR معتبر با Prefix بین /16 و /30 باشد.');
    }
    if (ta.network !== tb.network || ta.prefix !== tb.prefix || ta.ip === tb.ip ||
        ta.ip === ta.network || ta.ip === ta.broadcast || tb.ip === tb.network || tb.ip === tb.broadcast) {
      return fail('آدرس‌های تونل باید دو IP میزبان متفاوت در یک subnet مشترک باشند؛ Network و Broadcast قابل استفاده نیستند.');
    }
    var localA = vpnLocalNetworks(a), localB = vpnLocalNetworks(b);
    if (!localA.length || !localB.length) return fail('شبکه LAN هر دو روتر باید مشخص باشد.');
    function ipNumber(value) {
      return String(value).split('.').reduce(function (n, part) { return n * 256 + Number(part); }, 0);
    }
    function rangeOf(value) {
      var parsed = require_cidr(value);
      return parsed ? { start: ipNumber(parsed.network), end: ipNumber(parsed.broadcast), parsed: parsed } : null;
    }
    function overlapsRange(x, y) { return x.start <= y.end && y.start <= x.end; }
    var networkRanges = [], networkError = '';
    [[localA, 'A'], [localB, 'B']].forEach(function (group) {
      group[0].forEach(function (network) {
        var range = rangeOf(network);
        if (!range) { networkError = 'CIDR شبکه محلی نامعتبر است: ' + network; return; }
        networkRanges.forEach(function (previous) {
          if (overlapsRange(range, previous.range)) networkError = 'شبکه‌های LAN دو سمت یا شبکه‌های داخلی با یکدیگر هم‌پوشانی دارند: ' + network + ' / ' + previous.network;
        });
        networkRanges.push({ range: range, network: network, side: group[1] });
      });
    });
    if (networkError) return fail(networkError);
    var tunnelRange = rangeOf(pa.tunnelAddress), tunnelOverlap = false;
    networkRanges.forEach(function (entry) {
      if (tunnelRange && overlapsRange(tunnelRange, entry.range)) tunnelOverlap = true;
    });
    if (!tunnelRange || tunnelOverlap) return fail('Subnet تونل نامعتبر است یا با یکی از شبکه‌های LAN هم‌پوشانی دارد.');
    function allowedWithin(plan, localNetworks) {
      var allowed = plan.access && Array.isArray(plan.access.allowedNetworks) ? plan.access.allowedNetworks : [];
      if (!allowed.length) return false;
      return allowed.every(function (network) {
        var range = rangeOf(network);
        return range && localNetworks.some(function (local) {
          var parent = rangeOf(local);
          return parent && range.start >= parent.start && range.end <= parent.end;
        });
      });
    }
    if (!allowedWithin(pa, localA) || !allowedWithin(pb, localB)) {
      return fail('شبکه‌های مجاز هر سمت باید مشخص و کاملاً زیرمجموعه LAN همان روتر باشند.');
    }
    function keyValid(value) { return /^[A-Za-z0-9+/]{43}=$/.test(String(value || '').trim()); }
    var bootstrapA = clone(a), bootstrapB = clone(b);
    bootstrapA.vpn = clone(pa); bootstrapB.vpn = clone(pb);
    bootstrapA.vpn.enabled = false; bootstrapB.vpn.enabled = false;
    function bootstrapText(cfg, plan, side) {
      var base = generateProject(cfg, opts).rsc;
      var lines = [
        '',
        '# ===== WireGuard bootstrap — Router ' + side + ' =====',
        '# فقط روی RouterOS v7 اجرا شود. Private Key داخل RouterOS ساخته می‌شود و از روتر خارج نمی‌شود.',
        '/interface wireguard add name=' + plan.interfaceName + ' listen-port=' + Number(plan.listenPort) + ' mtu=1420 comment=' + q('WG-S2S-' + plan.interfaceName + '-IFACE'),
        '/ip address add address=' + plan.tunnelAddress + ' interface=' + plan.interfaceName + ' comment=' + q('WG-S2S-' + plan.interfaceName + '-ADDR'),
        '# پس از اجرا، فقط Public Key را با دستور زیر بخوانید و در فیلد localPublicKey همین سمت وارد کنید:',
        '# /interface wireguard print detail where name=' + plan.interfaceName,
        '# هنوز Peer یا Route ساخته نشده است؛ پس از ثبت Public Key هر دو سمت، Finalize را تولید کنید.'
      ];
      if (plan.behindNat === true) {
        lines.push('# NAT بالادست: UDP/' + Number(plan.listenPort) + ' را به IP داخلی همین MikroTik روی WAN هدایت کنید؛ External UDP port باید با Listen Port هماهنگ باشد.');
        lines.push('# IP داخلی MikroTik را از DHCP/Address در مودم بالادست بررسی و برای آن DHCP reservation یا IP ثابت تنظیم کنید.');
      }
      return base + lines.join('\\n') + '\\n';
    }
    var bootstrap = { routerA: bootstrapText(bootstrapA, pa, 'A'), routerB: bootstrapText(bootstrapB, pb, 'B') };
    function rollbackText(plan) {
      var tag = 'WG-S2S-' + plan.interfaceName;
      return [
        '# Rollback WireGuard Site-to-Site — فقط روی همین روتر اجرا شود.',
        '/ip firewall filter remove [find where comment=' + q(tag + '-INPUT') + ']',
        '/ip firewall filter remove [find where comment=' + q(tag + '-INPUT-DROP') + ']',
        '/ip firewall filter remove [find where comment=' + q(tag + '-FWD-IN') + ']',
        '/ip firewall filter remove [find where comment=' + q(tag + '-FWD-OUT') + ']',
        '/ip firewall filter remove [find where comment=' + q(tag + '-FWD-DROP-IN') + ']',
        '/ip firewall filter remove [find where comment=' + q(tag + '-FWD-DROP-OUT') + ']',
        '/ip firewall nat remove [find where comment=' + q(tag + '-NAT-LOCAL-REMOTE') + ']',
        '/ip firewall nat remove [find where comment=' + q(tag + '-NAT-REMOTE-LOCAL') + ']',
        '/ip route remove [find where comment=' + q(tag + '-ROUTE') + ']',
        '/interface wireguard peers remove [find where comment=' + q(tag + '-PEER') + ']',
        '/ip address remove [find where comment=' + q(tag + '-ADDR') + ']',
        '/interface wireguard remove [find where comment=' + q(tag + '-IFACE') + ']'
      ].join('\\n') + '\\n';
    }
    var rollback = { routerA: rollbackText(pa), routerB: rollbackText(pb) };
    var hasAKey = String(pa.localPublicKey || '').trim().length > 0;
    var hasBKey = String(pb.localPublicKey || '').trim().length > 0;
    if ((hasAKey && !keyValid(pa.localPublicKey)) || (hasBKey && !keyValid(pb.localPublicKey))) {
      return fail('Public Key واردشده معتبر نیست؛ کلید عمومی WireGuard باید ۴۴ نویسه Base64 باشد.');
    }
    var hasKeys = hasAKey && hasBKey;
    if (!hasKeys) return { ok: true, complete: false, stage: 'bootstrap', bootstrap: bootstrap, finalize: null, rollback: rollback,
      message: 'Bootstrap آماده است؛ پس از ساخت Interface روی هر دو روتر، Public Key هر کدام را در localPublicKey همان سمت وارد کنید.' };

    function finalizeSide(base, own, remote, ownLocal, remoteLocal, side) {
      var cfg = clone(base), p = clone(own);
      p.enabled = true;
      p.protocol = 'wireguard';
      p.mode = 'site-to-site';
      p.bootstrapComplete = true;
      p.localNetworks = ownLocal.slice();
      p.remoteNetworks = remoteLocal.slice();
      p.endpointAddress = remote.publicEndpointAddress;
      p.endpointPort = Number(remote.listenPort);
      p.peers = [{
        name: side === 'A' ? 'router-b' : 'router-a',
        tunnelAddress: remote.tunnelAddress.split('/')[0] + '/32',
        publicKey: remote.localPublicKey
      }];
      cfg.vpn = p;
      return cfg;
    }
    var finalA = finalizeSide(a, pa, pb, localA, localB, 'A');
    var finalB = finalizeSide(b, pb, pa, localB, localA, 'B');
    var checkA = generateProject(finalA, opts), checkB = generateProject(finalB, opts);
    if (checkA.rsc.indexOf('private-key=') !== -1 || checkB.rsc.indexOf('private-key=') !== -1) {
      return fail('خطای امنیتی: خروجی نباید شامل Private Key باشد.');
    }
    function finalizeText(cfg) {
      var p = cfg.vpn, tag = 'WG-S2S-' + p.interfaceName;
      var lines = [
        '# ===== WireGuard Site-to-Site Finalize — RouterOS v7 =====',
        '# فقط بخش VPN اضافه می‌شود؛ Bootstrap قبلاً Interface و IP تونل را ساخته است.',
        '# این فایل را روی روتر متناظر اجرا کنید؛ کانفیگ پایه، Bridge، DHCP و WAN دوباره ساخته نمی‌شوند.'
      ];
      if (cfg.extras && cfg.extras.security && cfg.extras.security.enabled) {
        lines.push('/ip firewall filter add chain=input in-interface-list=WAN protocol=udp dst-port=' + Number(p.listenPort) + ' action=accept place-before=0 comment=' + q(tag + '-INPUT'));
      }
      natSection(cfg).forEach(function (line) {
        if (line.indexOf(tag + '-NAT-') !== -1) lines.push(line);
      });
      var section = wireguardSiteToSiteSection(cfg);
      if (section[0] && Array.isArray(section[0].lines)) lines = lines.concat(section[0].lines);
      return lines.join('\n') + '\n';
    }
    var finalRouterA = finalizeText(finalA), finalRouterB = finalizeText(finalB);
    if (/private-key\s*=|preshared-key\s*=/i.test(finalRouterA + finalRouterB)) return fail('خطای امنیتی: فایل Finalize نباید شامل Private Key یا PSK باشد.');
    return {
      ok: true, complete: true, stage: 'finalize', bootstrap: bootstrap, rollback: rollback,
      finalize: { routerA: finalRouterA, routerB: finalRouterB },
      message: 'فایل‌های Finalize فقط تغییرات VPN را اضافه می‌کنند؛ کانفیگ پایه دوباره اجرا نمی‌شود.'
    };
  }


  /*
   * Road Warrior WireGuard workflow (RouterOS v7).
   * RouterOS creates the server keypair. Client private keys are never collected.
   */
  function generateWireGuardRoadWarrior(config, opts) {
    opts = opts || {};
    function fail(message) { return { ok: false, error: message, stage: null, bootstrap: null, server: null, clients: [] }; }
    function validKey(value) { return /^[A-Za-z0-9+/]{43}=$/.test(String(value || '').trim()); }
    function validHost(value) {
      var s = String(value || '').trim();
      if (!s || s.length > 253 || /[\s/:;]/.test(s)) return false;
      if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(s)) return s.split('.').every(function (x) { return Number(x) <= 255; });
      return /^[A-Za-z0-9.-]+$/.test(s) && s.split('.').every(function (label) {
        return label.length > 0 && label.length <= 63 && /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/.test(label);
      });
    }
    function publicIPv4(value) {
      var text = String(value || ''), parts = text.split('.');
      var allNumeric = parts.length > 0 && parts.every(function (part) {
        return part.length > 0 && part.split('').every(function (ch) { return ch >= '0' && ch <= '9'; });
      });
      if (!allNumeric) return true;
      if (parts.length !== 4) return false;
      var octets = parts.map(Number);
      if (octets.some(function (n) { return n < 0 || n > 255; })) return false;
      var a = octets[0], b = octets[1];
      if (a === 10 || a === 127 || a === 0 || a >= 224) return false;
      if (a === 172 && b >= 16 && b <= 31) return false;
      if (a === 192 && b === 168) return false;
      if (a === 169 && b === 254) return false;
      if (a === 100 && b >= 64 && b <= 127) return false;
      if (a === 192 && b === 0 && octets[2] === 2) return false;
      if (a === 198 && (b === 18 || b === 19 || (b === 51 && octets[2] === 100))) return false;
      if (a === 203 && b === 0 && octets[2] === 113) return false;
      return true;
    }
    function validIPv4(value) {
      var parts = String(value || '').split('.');
      return parts.length === 4 && parts.every(function (x) {
        var n = Number(x);
        return x !== '' && n >= 0 && n <= 255 && String(n) === x;
      });
    }
    function validPort(value) { var n = Number(value); return Number.isInteger(n) && n >= 1 && n <= 65535; }
    function safeName(value) { return /^[A-Za-z0-9_.-]{1,32}$/.test(String(value || '')); }
    if (!config || typeof config !== 'object') return fail('پیکربندی روتر لازم است.');
    var cfg = JSON.parse(JSON.stringify(config)), p = cfg.vpn || {};
    if (cfg.routerosVersion !== '7') return fail('WireGuard فقط روی RouterOS v7 پشتیبانی می‌شود.');
    if (cfg.multiWan && cfg.multiWan.enabled) return fail('ترکیب Multi-WAN و WireGuard تا پیاده‌سازی Policy Routing مسدود است.');
    if (p.protocol !== 'wireguard' || p.mode !== 'road-warrior' || p.enabled !== true) return fail('حالت VPN باید WireGuard Road Warrior و فعال باشد.');
    if (!/^[A-Za-z0-9_.-]{1,31}$/.test(String(p.interfaceName || ''))) return fail('نام Interface وایرگارد نامعتبر است.');
    var reservedInterfaces = [cfg.wan && cfg.wan.name, cfg.wan && cfg.wan.interface, cfg.lan && cfg.lan.name,
      cfg.bridge && cfg.bridge.name].concat((cfg.lan && Array.isArray(cfg.lan.ports) ? cfg.lan.ports : []).map(function (item) {
        return typeof item === 'string' ? item : item && item.interface;
      }));
    if (reservedInterfaces.filter(Boolean).indexOf(p.interfaceName) !== -1) return fail('نام Interface WireGuard باید با WAN، LAN، Bridge و پورت‌های فیزیکی متفاوت باشد.');
    if (!validPort(p.listenPort)) return fail('پورت UDP باید بین 1 تا 65535 باشد.');
    if (!validHost(p.publicEndpointAddress) || !publicIPv4(p.publicEndpointAddress)) return fail('Endpoint باید IP عمومی قابل مسیریابی یا DDNS عمومی باشد؛ IP خصوصی، CGNAT و آدرس رزروشده مجاز نیست.');
    if (p.cgnat === true) return fail('CGNAT اتصال ورودی مستقیم WireGuard را مسدود می‌کند؛ از ISP یک IPv4 عمومی بگیرید یا از معماری واسط استفاده کنید.');
    if (p.behindNat === true && p.portForwardConfirmed !== true) return fail('روتر پشت NAT است؛ ابتدا UDP port را از مودم/فایروال بالادست به IP داخلی MikroTik هدایت و تأیید کنید.');
    var wan = String(p.wanInterface || (cfg.wan && (cfg.wan.name || cfg.wan.interface)) || '').trim();
    if (!/^[A-Za-z0-9_.-]{1,31}$/.test(wan)) return fail('نام Interface سمت WAN معتبر نیست؛ در PPPoE نام Interface PPPoE را وارد کنید.');
    var tunnel = require_cidr(p.tunnelAddress);
    if (!tunnel || tunnel.prefix < 16 || tunnel.prefix > 30 || tunnel.ip === tunnel.network || tunnel.ip === tunnel.broadcast) {
      return fail('آدرس Interface تونل باید یک IPv4 میزبان معتبر با Prefix بین /16 و /30 باشد.');
    }
    var localNetworks = vpnLocalNetworks(cfg);
    if (!localNetworks.length) return fail('حداقل یک شبکه محلی فعال روی روتر لازم است.');
    function ipNum(value) { return String(value).split('.').reduce(function (n, part) { return n * 256 + Number(part); }, 0); }
    function range(value) {
      var c = require_cidr(value);
      return c ? { start: ipNum(c.network), end: ipNum(c.broadcast), ip: ipNum(c.ip), prefix: c.prefix } : null;
    }
    var tunnelRange = range(p.tunnelAddress);
    var localRanges = [];
    for (var li = 0; li < localNetworks.length; li++) {
      var lr = range(localNetworks[li]);
      if (!lr) return fail('شبکه محلی نامعتبر است: ' + localNetworks[li]);
      if (tunnelRange.start <= lr.end && lr.start <= tunnelRange.end) return fail('Subnet تونل با شبکه محلی هم‌پوشانی دارد.');
      for (var lj = 0; lj < li; lj++) {
        if (lr.start <= localRanges[lj].end && localRanges[lj].start <= lr.end) return fail('شبکه‌های محلی انتخاب‌شده با هم هم‌پوشانی دارند.');
      }
      localRanges.push(lr);
    }
    var allowed = p.access && Array.isArray(p.access.allowedNetworks) ? p.access.allowedNetworks.slice() : [];
    if (!allowed.length) return fail('برای Split Tunnel حداقل یک شبکه داخلی مجاز را صریحاً انتخاب کنید.');
    var allowedRanges = [];
    for (var ai = 0; ai < allowed.length; ai++) {
      var ar = range(allowed[ai]);
      if (!ar || !localRanges.some(function (lr) { return ar.start >= lr.start && ar.end <= lr.end; })) {
        return fail('هر شبکه مجاز باید CIDR معتبر و کاملاً داخل یکی از شبکه‌های محلی همین روتر باشد: ' + allowed[ai]);
      }
      if (allowedRanges.some(function (prev) { return ar.start <= prev.end && prev.start <= ar.end; })) return fail('شبکه‌های مجاز تکراری یا هم‌پوشان هستند.');
      allowedRanges.push(ar);
    }
    // Never let remote users bypass existing guest/camera isolation by selecting those VLANs.
    var protectedNetworks = [];
    if (cfg.guest && cfg.guest.enabled && cfg.vlans) {
      cfg.vlans.forEach(function (v) { if (Number(v.id) === Number(cfg.guest.vlanId)) protectedNetworks.push(v.subnet); });
    }
    (cfg.vlans || []).forEach(function (v) {
      if (/guest|camera|cctv|دوربین|مهمان/i.test(String(v.name || ''))) protectedNetworks.push(v.subnet);
    });
    if (allowed.some(function (network) { return protectedNetworks.some(function (blocked) {
      var a = range(network), b = range(blocked);
      return a && b && a.start <= b.end && b.start <= a.end;
    }); })) return fail('دسترسی VPN به VLAN مهمان یا دوربین در این مسیر مجاز نیست؛ جداسازی موجود حفظ می‌شود.');
    if (!Array.isArray(p.peers) || !p.peers.length) return fail('حداقل یک دستگاه/Peer تعریف کنید.');
    var names = {}, addresses = {}, keys = {}, peers = [];
    for (var pi = 0; pi < p.peers.length; pi++) {
      var peer = p.peers[pi] || {}, name = String(peer.name || '').trim();
      if (!safeName(name) || names[name]) return fail('نام هر دستگاه باید یکتا و فقط شامل حروف انگلیسی، عدد، نقطه، خط تیره و زیرخط باشد.');
      names[name] = true;
      var addr = String(peer.tunnelAddress || '').trim(), pr = require_cidr(addr);
      if (!pr || pr.prefix !== 32) return fail('آدرس هر دستگاه باید IPv4 با Prefix /32 باشد: ' + name);
      var pn = ipNum(pr.ip);
      if (pn <= tunnelRange.start || pn >= tunnelRange.end || pn === tunnelRange.ip) return fail('آدرس Peer باید یک IP میزبان آزاد داخل subnet تونل باشد: ' + name);
      if (addresses[pr.ip]) return fail('آدرس تونل دستگاه‌ها تکراری است: ' + pr.ip);
      addresses[pr.ip] = true;
      if (!validKey(peer.publicKey)) return fail('Public Key دستگاه نامعتبر یا خالی است: ' + name);
      if (keys[peer.publicKey]) return fail('Public Key بین دستگاه‌ها تکراری است.');
      keys[peer.publicKey] = true;
      peers.push({ name: name, address: pr.ip + '/32', publicKey: String(peer.publicKey).trim() });
    }
    if (p.clientDns && !validIPv4(p.clientDns)) return fail('DNS کلاینت باید یک آدرس IPv4 معتبر باشد.');
    var serverPublicKey = String(p.localPublicKey || '').trim();
    if (serverPublicKey && !validKey(serverPublicKey)) return fail('Public Key سرور نامعتبر است.');
    var base = JSON.parse(JSON.stringify(cfg));
    base.vpn.enabled = false;
    var baseText = generateProject(base, opts).rsc;
    var bootstrapLines = [
      '',
      '# ===== WireGuard Road Warrior bootstrap — RouterOS v7 =====',
      '# Private Key توسط RouterOS ساخته می‌شود؛ آن را Export یا در ابزار وارد نکنید.',
      '/interface wireguard add name=' + p.interfaceName + ' listen-port=' + Number(p.listenPort) + ' mtu=1420 comment=' + q('WG-RW-' + p.interfaceName + '-IFACE'),
      '/ip address add address=' + p.tunnelAddress + ' interface=' + p.interfaceName + ' comment=' + q('WG-RW-' + p.interfaceName + '-ADDR'),
      '# Public Key سرور را پس از اجرا با دستور زیر بخوانید:',
      '# /interface wireguard print detail where name=' + p.interfaceName,
      '# سپس Public Key را در فیلد localPublicKey وارد و دوباره تولید کنید.'
    ];
    if (p.behindNat === true) {
      bootstrapLines.push('# NAT بالادست: UDP/' + Number(p.listenPort) + ' را به IP داخلی همین MikroTik هدایت کنید؛ External UDP port باید با Listen Port هماهنگ باشد.');
      bootstrapLines.push('# برای IP داخلی MikroTik، DHCP reservation یا IP ثابت در مودم بالادست تنظیم کنید.');
    }
    var bootstrap = baseText + bootstrapLines.join('\n') + '\n';
    var rwTag = 'WG-RW-' + p.interfaceName;
    var rollbackLines = [
      '# Rollback WireGuard Road Warrior — فقط روی همین روتر اجرا شود.',
      '/ip firewall filter remove [find where comment=' + q(rwTag + '-INPUT') + ']',
      '/ip firewall filter remove [find where comment=' + q(rwTag + '-INPUT-DROP') + ']',
      '/ip firewall filter remove [find where comment=' + q(rwTag + '-FWD-DROP-IN') + ']',
      '/ip firewall filter remove [find where comment=' + q(rwTag + '-FWD-DROP-OUT') + ']'
    ];
    peers.forEach(function (peer) {
      rollbackLines.push('/ip firewall filter remove [find where comment=' + q(rwTag + '-FWD-IN-' + peer.name) + ']');
      rollbackLines.push('/ip firewall filter remove [find where comment=' + q(rwTag + '-FWD-OUT-' + peer.name) + ']');
      allowed.forEach(function () {
        rollbackLines.push('/ip firewall nat remove [find where comment=' + q(rwTag + '-NAT-LOCAL-' + peer.name) + ']');
        rollbackLines.push('/ip firewall nat remove [find where comment=' + q(rwTag + '-NAT-REMOTE-' + peer.name) + ']');
      });
      rollbackLines.push('/interface wireguard peers remove [find where comment=' + q(rwTag + '-PEER-' + peer.name) + ']');
    });
    rollbackLines.push('/ip address remove [find where comment=' + q(rwTag + '-ADDR') + ']');
    rollbackLines.push('/interface wireguard remove [find where comment=' + q(rwTag + '-IFACE') + ']');
    var rollback = rollbackLines.join('\n') + '\n';
    if (!serverPublicKey) return { ok: true, stage: 'bootstrap', bootstrap: bootstrap, server: null, clients: [], rollback: rollback, message: 'Bootstrap آماده است؛ پس از ساخت Interface، Public Key سرور را از RouterOS بردارید و برای تولید نهایی وارد کنید.' };
    var lines = [
      '',
      '# ===== WireGuard Road Warrior Finalize — RouterOS v7 =====',
      '# Bootstrap قبلاً Interface و IP تونل را ساخته است؛ این فایل فقط Peer و قواعد دسترسی را اضافه می‌کند.',
      '# فقط Public Key کلاینت‌ها در این فایل است؛ هیچ Private Key یا PSK تولید/ذخیره نمی‌شود.',
      '/ip firewall filter add chain=input in-interface=' + wan + ' protocol=udp dst-port=' + Number(p.listenPort) + ' action=accept place-before=0 comment=' + q('WG-RW-' + p.interfaceName + '-INPUT')
    ];
    peers.forEach(function (peer) {
      lines.push('/interface wireguard peers add interface=' + p.interfaceName + ' public-key=' + q(peer.publicKey) + ' allowed-address=' + peer.address + ' comment=' + q('WG-RW-' + p.interfaceName + '-PEER-' + peer.name));
    });
    lines.push('/ip firewall filter add chain=input in-interface=' + p.interfaceName + ' action=drop place-before=0 comment=' + q(rwTag + '-INPUT-DROP'));
    // Because place-before=0 prepends rules, emit isolation drops before per-network allows.
    var rwForwardRules = [
      '/ip firewall filter add chain=forward in-interface=' + p.interfaceName + ' action=drop place-before=0 comment=' + q(rwTag + '-FWD-DROP-IN'),
      '/ip firewall filter add chain=forward out-interface=' + p.interfaceName + ' action=drop place-before=0 comment=' + q(rwTag + '-FWD-DROP-OUT')
    ];
    peers.forEach(function (peer) {
      allowed.forEach(function (network) {
        lines.push('/ip firewall nat add chain=srcnat src-address=' + network + ' dst-address=' + peer.address + ' action=accept place-before=0 comment=' + q('WG-RW-' + p.interfaceName + '-NAT-LOCAL-' + peer.name));
        lines.push('/ip firewall nat add chain=srcnat src-address=' + peer.address + ' dst-address=' + network + ' action=accept place-before=0 comment=' + q('WG-RW-' + p.interfaceName + '-NAT-REMOTE-' + peer.name));
        rwForwardRules.push('/ip firewall filter add chain=forward in-interface=' + p.interfaceName + ' src-address=' + peer.address + ' dst-address=' + network + ' action=accept place-before=0 comment=' + q('WG-RW-' + p.interfaceName + '-FWD-IN-' + peer.name));
        rwForwardRules.push('/ip firewall filter add chain=forward out-interface=' + p.interfaceName + ' src-address=' + network + ' dst-address=' + peer.address + ' action=accept place-before=0 comment=' + q('WG-RW-' + p.interfaceName + '-FWD-OUT-' + peer.name));
      });
    });
    rwForwardRules.forEach(function (rule) { lines.push(rule); });
    lines.push('# WireGuard به Interface List LAN اضافه نشده است؛ دسترسی مدیریتی روتر از VPN مجاز نیست.');
    lines.push('# برای لغو دسترسی هر دستگاه، فقط همان Peer را با Public Key خودش حذف کنید.');
    var clients = peers.map(function (peer) {
      var conf = [
        '[Interface]',
        '# در برنامه WireGuard دستگاه، ابتدا Generate keypair را بزنید؛ PrivateKey را فقط همان‌جا نگه دارید.',
        '# مقدار زیر را با Private Key تولیدشده در همان دستگاه جایگزین کنید؛ هرگز آن را در این ابزار وارد نکنید.',
        'PrivateKey = REPLACE_LOCALLY_WITH_DEVICE_PRIVATE_KEY',
        'Address = ' + peer.address,
        '',
        '[Peer]',
        'PublicKey = ' + serverPublicKey,
        'AllowedIPs = ' + allowed.join(', '),
        'Endpoint = ' + p.publicEndpointAddress + ':' + Number(p.listenPort),
        'PersistentKeepalive = 25'
      ];
      if (p.clientDns && validIPv4(p.clientDns)) conf.splice(5, 0, 'DNS = ' + p.clientDns);
      return {
        name: peer.name,
        address: peer.address,
        config: conf.join('\n') + '\n',
        revoke: '/interface wireguard peers remove [find where public-key=' + q(peer.publicKey) + ']'
      };
    });
    var server = lines.join('\n') + '\n';
    if (/private-key\s*=|preshared-key\s*=/i.test(server)) return fail('خروجی سرور نباید حاوی Private Key یا PSK باشد.');
    return { ok: true, stage: 'finalize', bootstrap: bootstrap, server: server, clients: clients, rollback: rollback, message: 'خروجی Split Tunnel آماده است؛ کلید خصوصی هر کلاینت باید فقط داخل همان برنامه WireGuard تولید و نگهداری شود.' };
  }

  /* ------------------------ خلاصه و اثر انتخاب‌ها ------------------------- */

  /**
   * خلاصه‌ی تنظیمات انتخاب‌شده — برای نمایش در پیش‌نمایش و خروجی.
   * خروجی: [{ group, items: [{label, value}] }]
   */
  function summarize(cfg) {
    var groups = [];
    function g(title) {
      var grp = { group: title, items: [] };
      groups.push(grp);
      return grp.items;
    }
    var items;

    items = g('پایه');
    items.push({ label: 'نسخه‌ی RouterOS', value: 'v' + cfg.routerosVersion });
    items.push({ label: 'سناریو', value: SCENARIO_TITLES[cfg.scenario] || cfg.scenario });
    if (cfg.identity) items.push({ label: 'نام روتر', value: cfg.identity });

    if (cfg.multiWan && cfg.multiWan.enabled === true) {
      items = g('اینترنت (Multi-WAN Failover)');
      (cfg.multiWan.connections || []).slice().sort(function (a, b) { return Number(a.priority) - Number(b.priority); }).forEach(function (wan) {
        items.push({ label: 'WAN ' + wan.priority + ' — ' + wan.name, value: wan.type.toUpperCase() + ' / ' + wan.interface + ' / Probe: ' + wan.checkTarget });
      });
      items.push({ label: 'بازگشت به خط اصلی', value: 'خودکار پس از بازیابی مسیر با اولویت بالاتر' });
    } else if (cfg.wan) {
      items = g('اینترنت (WAN)');
      items.push({ label: 'پورت فیزیکی', value: cfg.wan.interface });
      items.push({ label: 'نام اینترفیس', value: cfg.wan.name });
      items.push({ label: 'نوع اتصال', value: cfg.wan.type === 'dhcp' ? 'دریافت خودکار (DHCP)' : cfg.wan.type === 'pppoe' ? 'PPPoE' : 'ایستا (Static)' });
      if (cfg.wan.type === 'pppoe') {
        items.push({ label: 'نام کاربری PPPoE', value: cfg.wan.pppoeUser || '—' });
        items.push({ label: 'رمز PPPoE', value: 'وارد نشده — خودتان در روتر تنظیم می‌کنید' });
      }
      if (cfg.wan.type === 'static') {
        items.push({ label: 'آدرس IP اینترنت', value: cfg.wan.ip });
        items.push({ label: 'دروازه‌ی اینترنت', value: cfg.wan.gateway });
      }
    }

    if (cfg.scenario === 'basic' || cfg.scenario === 'beginner') {
      var lan = cfg.lan || {};
      items = g('شبکه‌ی داخلی (LAN)');
      items.push({ label: 'نام بریج', value: lan.name });
      items.push({ label: 'پورت‌های داخلی', value: (lan.ports || []).join('، ') });
      items.push({ label: 'آدرس IP روتر', value: lan.ip });
      items.push({ label: 'DHCP', value: lan.dhcpEnabled ? ('فعال — رنج ' + lan.dhcpStart + ' تا ' + lan.dhcpEnd + '، اجاره ' + (lan.lease || '1d')) : 'غیرفعال' });
    }

    if (cfg.scenario === 'vlan' || cfg.scenario === 'vlan-guest') {
      items = g('VLAN و پورت‌ها');
      items.push({ label: 'نام بریج', value: cfg.bridge && cfg.bridge.name });
      (cfg.vlans || []).forEach(function (v) {
        items.push({
          label: 'VLAN ' + v.id + ' «' + v.name + '»',
          value: v.subnet + ' — رنج DHCP: ' + (v.dhcpEnabled ? (v.dhcpStart + ' تا ' + v.dhcpEnd) : 'غیرفعال'),
        });
      });
      (cfg.ports || []).forEach(function (p) {
        var role = p.isTrunk ? 'ترانک' : (p.isAccess ? 'دسترسی' : '—');
        var det = [];
        if (p.tagged && p.tagged.length) det.push('tagged: ' + p.tagged.join(','));
        if (p.untagged !== null && p.untagged !== undefined) det.push('untagged: ' + p.untagged);
        items.push({ label: 'پورت ' + p.interface, value: role + (det.length ? ' (' + det.join(' / ') + ')' : '') });
      });
      items.push({ label: 'VLAN Filtering', value: 'فعال (در انتهای پیکربندی)' });
    }

    var cameraNetwork = (cfg.vlans || []).filter(function (v) { return v && v.name === 'cameras'; })[0];
    if (cameraNetwork) {
      items = g('شبکه دوربین‌ها');
      items.push({ label: 'دسترسی شبکه', value: 'از شبکه کارکنان و مهمان جدا؛ ارتباط به سایر شبکه‌های داخلی مسدود است.' });
      var nvr = String(cfg.lan && cfg.lan.networkPlan && cfg.lan.networkPlan.nvrIp || '').trim();
      items.push({ label: 'دستگاه ضبط (NVR)', value: nvr ? ('فقط این IP از شبکه کارکنان مجاز است: ' + nvr) : 'IP مشخص نشده؛ دسترسی کارکنان به دوربین‌ها مسدود است.' });
    }

    if ((cfg.scenario === 'vlan-guest' || (cfg.features && cfg.features.guest)) && cfg.guest) {
      items = g('شبکه‌ی مهمان');
      items.push({ label: 'VLAN مهمان', value: String(cfg.guest.vlanId) });
      items.push({ label: 'دسترسی', value: 'فقط اینترنت (عدم دسترسی به شبکه‌ی داخلی)' });
    }

    if ((cfg.scenario === 'hotspot' || (cfg.features && cfg.features.hotspot)) && cfg.hotspot) {
      var h = cfg.hotspot;
      items = g('هات‌اسپات');
      items.push({ label: 'اینترفیس', value: h.interface });
      items.push({ label: 'شبکه', value: h.network + ' — دروازه: ' + h.gateway });
      items.push({ label: 'استخر آدرس', value: h.poolStart + ' تا ' + h.poolEnd });
      items.push({ label: 'نام ورود (DNS)', value: h.dnsName });
      items.push({ label: 'کاربران', value: (h.users || []).map(function (u) { return u.name + (u.rateLimit ? ' (' + u.rateLimit + ')' : ''); }).join('، ') || '—' });
    }

    var ex = cfg.extras || {};
    if (ex.portForward && ex.portForward.enabled) {
      items = g('پورت فوروارد');
      (ex.portForward.rules || []).forEach(function (r) {
        items.push({
          label: r.name || 'قاعده',
          value: (r.protocol === 'tcp,udp' ? 'tcp+udp' : r.protocol) + ' :' + r.dstPort + ' ← ' + r.toIp + ':' + (r.toPort || r.dstPort),
        });
      });
    }
    if (ex.security && ex.security.enabled) {
      items = g('امنیت');
      items.push({ label: 'بسته‌ی امنیت پایه', value: 'فعال — دسترسی مدیریتی فقط از LAN' + (ex.security.allowIcmp !== false ? ' + پینگ از اینترنت' : '') });
    }
    if (ex.bandwidth && ex.bandwidth.enabled) {
      items = g('محدودسازی سرعت');
      items.push({ label: 'حالت', value: ex.bandwidth.mode === 'pcq' ? 'عادلانه (PCQ)' : 'ساده' });
      items.push({ label: 'سقف کل (آپلود/دانلود)', value: ex.bandwidth.upRate + ' / ' + ex.bandwidth.downRate });
      if (ex.bandwidth.mode === 'pcq') {
        items.push({ label: 'سقف هر کاربر (آپلود/دانلود)', value: ex.bandwidth.perUserUp + ' / ' + ex.bandwidth.perUserDown });
      }
    }

    items = g('خدمات مشترک');
    items.push({ label: 'DNS', value: (cfg.dns && cfg.dns.servers) || 'از WAN دریافت می‌شود' });
    items.push({ label: 'NAT (masquerade)', value: (cfg.nat && cfg.nat.masquerade === false) ? 'غیرفعال' : 'فعال' });

    return groups;
  }

  /**
   * فهرست «هر انتخاب چه تغییری ایجاد می‌کند» برای پیش‌نمایش.
   * خروجی: [{ choice, effect }]
   */
  function buildEffects(cfg) {
    var eff = [];
    eff.push({ choice: 'نسخه‌ی RouterOS v' + cfg.routerosVersion, effect: 'توضیحات و هشدارهای نسخه‌محور به خروجی اضافه می‌شود؛ دستورهای اصلی برای هر دو نسخه یکسان‌اند.' });
    if (cfg.identity) eff.push({ choice: 'نام روتر: ' + cfg.identity, effect: 'دستور /system identity set name=... اضافه می‌شود.' });
    if (cfg.multiWan && cfg.multiWan.enabled === true) {
      eff.push({ choice: 'Multi-WAN Failover با ' + cfg.multiWan.connections.length + ' اتصال', effect: 'برای هر خط مسیر بررسی مستقل ساخته می‌شود؛ مسیر با اولویت کمتر فعال می‌ماند و پس از بازیابی دوباره ترجیح داده می‌شود.' });
    } else if (cfg.wan) {
      eff.push({ choice: 'WAN روی ' + cfg.wan.interface + ' با نام ' + cfg.wan.name, effect: 'تغییر نام اینترفیس و راه‌اندازی درگاه اینترنت اضافه می‌شود.' });
      eff.push({
        choice: 'نوع اتصال اینترنت: ' + (cfg.wan.type === 'dhcp' ? 'خودکار (DHCP)' : cfg.wan.type === 'pppoe' ? 'PPPoE' : 'ایستا'),
        effect: cfg.wan.type === 'dhcp'
          ? 'دستور /ip dhcp-client برای دریافت IP از اپراتور اضافه می‌شود.'
          : cfg.wan.type === 'pppoe'
            ? 'اینترفیس pppoe-out1 با نام کاربری شما ساخته می‌شود؛ رمز را خودتان در WinBox تنظیم می‌کنید (این ابزار رمز نمی‌گیرد).'
            : 'آدرس IP ایستا و مسیر پیش‌فرض (0.0.0.0/0) اضافه می‌شود.',
      });
    }
    if (cfg.scenario === 'basic' || cfg.scenario === 'beginner') {
      eff.push({ choice: 'بریج داخلی ' + cfg.lan.name + ' با پورت‌های ' + (cfg.lan.ports || []).join('، '), effect: 'اینترفیس بریج ساخته شده و پورت‌های انتخابی عضو آن می‌شوند.' });
      eff.push({ choice: 'آدرس داخلی ' + cfg.lan.ip, effect: 'روی بریج تنظیم می‌شود و درگاه (gateway) کلاینت‌ها خواهد بود.' });
      if (cfg.lan.dhcpEnabled) {
        eff.push({ choice: 'DHCP: ' + cfg.lan.dhcpStart + ' تا ' + cfg.lan.dhcpEnd, effect: 'استخر آدرس، سرور DHCP و شبکه‌ی DHCP ساخته می‌شود؛ IP روتر داخل رنج نیست.' });
      } else {
        eff.push({ choice: 'DHCP غیرفعال', effect: 'فقط آدرس IP ساخته می‌شود؛ کلاینت‌ها باید دستی تنظیم شوند.' });
      }
    }
    if (cfg.scenario === 'vlan' || cfg.scenario === 'vlan-guest') {
      (cfg.vlans || []).forEach(function (v) {
        eff.push({ choice: 'VLAN ' + v.id + ' «' + v.name + '» روی ' + v.subnet, effect: 'اینترفیس VLAN، آدرس IP، استخر و سرور DHCP آن ساخته می‌شود.' });
      });
      (cfg.ports || []).forEach(function (p) {
        if (p.isTrunk) eff.push({ choice: 'پورت ' + p.interface + ' به‌عنوان Trunk', effect: 'فقط فریم‌های تگ‌دار VLANهای ' + (p.tagged || []).join('، ') + ' از آن رد می‌شود.' });
        if (p.isAccess) eff.push({ choice: 'پورت ' + p.interface + ' به‌عنوان دسترسی VLAN ' + p.untagged, effect: 'ترافیک بدون تگ این پورت به VLAN ' + p.untagged + ' می‌رود (PVID).' });
      });
      eff.push({ choice: 'VLAN Filtering روی بریج ' + cfg.bridge.name, effect: 'جدول VLAN بریج ساخته شده و در انتها vlan-filtering=yes می‌شود تا ارتباط قطع نشود.' });
    }
    if (cfg.scenario === 'vlan-guest' || (cfg.features && cfg.features.guest)) {
      eff.push({ choice: 'شبکه‌ی مهمان روی VLAN ' + cfg.guest.vlanId, effect: 'قواعد فایروال جداسازی اضافه می‌شود: مهمان فقط اینترنت دارد و به LAN دسترسی ندارد.' });
    }
    if (cfg.scenario === 'hotspot' || (cfg.features && cfg.features.hotspot)) {
      eff.push({ choice: 'هات‌اسپات روی ' + cfg.hotspot.interface + ' (' + cfg.hotspot.network + ')', effect: 'پروفایل، سرور هات‌اسپات، استخر IP، DHCP و کاربران ساخته می‌شوند.' });
      eff.push({ choice: 'کاربران بدون رمز عبور', effect: 'طبق سیاست امنیتی، ابزار رمز تولید نمی‌کند؛ پیش از استفاده باید رمز تعیین کنید.' });
    }
    var ex = cfg.extras || {};
    if (ex.portForward && ex.portForward.enabled && ex.portForward.rules && ex.portForward.rules.length) {
      eff.push({
        choice: 'پورت فوروارد: ' + ex.portForward.rules.length + ' قاعده',
        effect: 'قاعده‌های dstnat برای دسترسی از اینترنت به سرویس‌های داخلی ساخته می‌شود (معمولاً نیازمند IP عمومی ثابت و رعایت امنیت).',
      });
    }
    if (ex.security && ex.security.enabled) {
      eff.push({
        choice: 'بسته‌ی امنیت پایه',
        effect: 'فایروال ورودی: اتصالات برقرار پذیرفته، دسترسی مدیریتی فقط از LAN مجاز و دسترسی از WAN بسته می‌شود — اگر از سمت مودم وصل می‌شوید، هشدار قفل‌شدگی را جدی بگیرید.',
      });
    }
    if (ex.bandwidth && ex.bandwidth.enabled) {
      eff.push({
        choice: 'محدودسازی سرعت (' + (ex.bandwidth.mode === 'pcq' ? 'عادلانه PCQ' : 'ساده') + ') — سقف ' + ex.bandwidth.upRate + '/' + ex.bandwidth.downRate,
        effect: ex.bandwidth.mode === 'pcq'
          ? 'Queue با تقسیم عادلانه ساخته می‌شود؛ هر کاربر تا سقف خودش استفاده می‌کند. توجه: fasttrack مانع اعمال Queue می‌شود.'
          : 'یک سقف کلی برای هر شبکه ساخته می‌شود. توجه: fasttrack مانع اعمال Queue می‌شود.',
      });
    }
    eff.push({ choice: 'DNS: ' + ((cfg.dns && cfg.dns.servers) || 'خودکار از WAN'), effect: 'تنظیم /ip dns اضافه می‌شود و در صورت فعال بودن، روتر DNS کلاینت‌ها را پاسخ می‌دهد.' });
    if (cfg.system && cfg.system.ntp && cfg.system.ntp.enabled) eff.push({ choice: 'همگام‌سازی ساعت NTP', effect: 'کلاینت NTP متناسب با نسخه RouterOS فعال می‌شود.' });
    if (cfg.system && cfg.system.adminUser && cfg.system.adminUser.enabled) eff.push({ choice: 'کاربر مدیریتی ' + cfg.system.adminUser.name, effect: 'حساب با دسترسی کامل اما غیرفعال ساخته می‌شود؛ پس از تعیین رمز قوی فعالش کنید.' });
    eff.push({ choice: 'NAT masquerade: ' + ((cfg.nat && cfg.nat.masquerade === false) ? 'غیرفعال' : 'فعال'), effect: (cfg.nat && cfg.nat.masquerade === false) ? 'قاعده‌ی NAT ساخته نمی‌شود.' : 'قاعده‌ی srcnat/masquerade برای خروج به اینترنت اضافه می‌شود.' });
    return eff;
  }

  return {
    SCENARIO_TITLES: SCENARIO_TITLES,
    generateProject: generateProject,
    generateWireGuardSiteToSitePair: generateWireGuardSiteToSitePair,
    generateWireGuardRoadWarrior: generateWireGuardRoadWarrior,
    buildSections: buildSections,
    summarize: summarize,
    buildEffects: buildEffects,
  };
});
 + variable + ' 0] } else={ ' + menu + ' add chain=' + chain + ' action=accept disabled=yes comment=' + q(comment) + ' }'
    ];
  }
  function firewallAnchorPlace(comment) { return ' place-before=[find where comment=' + q(comment) + ']'; }
  function firewallAnchorRemove(menu, comment) { return menu + ' remove [find where comment=' + q(comment) + ']'; }

  function natSection(cfg, extraSrc) {
    var out = [];
    out.push('# --- NAT (دسترسی به اینترنت) ---');
    if (cfg.vpn && cfg.vpn.enabled === true && cfg.vpn.protocol === 'wireguard' && cfg.vpn.mode === 'site-to-site') {
      var vp = cfg.vpn;
      ((vp.access && vp.access.allowedNetworks) || []).forEach(function (local) { (vp.remoteNetworks || []).forEach(function (remote) {
        out.push('/ip firewall nat add chain=srcnat src-address=' + local + ' dst-address=' + remote + ' action=accept place-before=0 comment=' + q('WG-S2S-' + vp.interfaceName + '-NAT-LOCAL-REMOTE'));
        out.push('/ip firewall nat add chain=srcnat src-address=' + remote + ' dst-address=' + local + ' action=accept place-before=0 comment=' + q('WG-S2S-' + vp.interfaceName + '-NAT-REMOTE-LOCAL'));
      }); });
    }
    out.push('# masquerade آدرس شبکه‌ی داخلی را برای خروج به اینترنت ترجمه می‌کند (در هر دو نسخه یکسان).');
    if (cfg.nat && cfg.nat.masquerade === false) {
      out.push('# NAT غیرفعال شده است؛ بدون NAT دسترسی به اینترنت ممکن نیست مگر مسیریابی دستی.');
    } else if (extraSrc) {
      out.push('/ip firewall nat add chain=srcnat src-address=' + extraSrc + ' action=masquerade comment=' + q('NAT شبکه داخلی'));
    } else if (cfg.multiWan && cfg.multiWan.enabled === true) {
      wanOutputInterfaces(cfg).forEach(function (iface) {
        out.push('/ip firewall nat add chain=srcnat out-interface=' + iface + ' action=masquerade comment=' + q('NAT Multi-WAN: ' + iface));
      });
    } else {
      out.push('/ip firewall nat add chain=srcnat out-interface=' + outIface(cfg) + ' action=masquerade comment=' + q('NAT: اینترنت برای شبکه داخلی'));
    }
    return out;
  }

  function ifaceListSection(cfg, lanIfaces, guestIfaces, cameraIfaces) {
    var out = [];
    out.push('# --- فهرست اینترفیس‌ها ---');
    out.push('# اگر فهرست WAN یا LAN از قبل وجود داشته باشد، خطای تکراری‌بودن ممکن است نمایش داده شود؛ اعضا را بررسی کنید.');
    out.push('/interface list add name=WAN');
    out.push('/interface list add name=LAN');
    if (guestIfaces && guestIfaces.length) out.push('/interface list add name=GUEST');
    if (cameraIfaces && cameraIfaces.length) out.push('/interface list add name=CAMERAS');
    wanOutputInterfaces(cfg).forEach(function (iface) {
      out.push('/interface list member add list=WAN interface=' + iface);
    });
    lanIfaces.forEach(function (i) {
      out.push('/interface list member add list=LAN interface=' + i);
    });
    (guestIfaces || []).forEach(function (i) {
      out.push('/interface list member add list=GUEST interface=' + i);
    });
    (cameraIfaces || []).forEach(function (i) {
      out.push('/interface list member add list=CAMERAS interface=' + i);
    });
    return out;
  }

  function safetyTail(cfg) {
    var out = [];
    out.push('# --- یادآوری‌های ایمنی (دستور نیست) ---');
    out.push('# 1) پیش از اعمال، این فایل را خط‌به‌خط بخوانید و در محیط آزمایشی تست کنید.');
    out.push('# 2) اشتباه در تنظیم WAN یا پورت trunk می‌تواند دسترسی WinBox/SSH را قطع کند؛');
    out.push('#    حتماً دسترسی فیزیکی/کنسول در دسترس داشته باشید.');
    out.push('# 3) پیش از تغییرات، از پیکربندی فعلی Backup بگیرید:');
    out.push('#    /system backup save name=before-mikrotik-config');
    out.push('# 4) بسته امنیت پایه در صورت فعال‌سازی، فایروال ورودی IPv4 را می‌سازد؛ IPv6 را جداگانه بررسی کنید.');
    out.push('# 5) در سناریوی VLAN، RouterOS v6 باید نسخه 6.41 یا جدیدتر باشد؛ نسخه‌های قدیمی‌تر پشتیبانی نمی‌شوند.');
    return out;
  }

  /* ------------------------------ سناریوها ------------------------------ */

  function buildBasic(cfg) {
    var out = [];
    var lan = cfg.lan;
    var lanCidr = require_cidr(lan.ip);
    var sections = [];

    sections.push({ title: 'هویت روتر', lines: identCmd(cfg) });
    sections.push({ title: 'اینترفیس WAN', lines: wanSetupLines(cfg) });

    var bridge = lanBridgeSection(cfg, { bridgeName: lan.name, ports: lan.ports, vlanFiltering: null });
    bridge.push('');
    ipDhcpBlock(cfg, bridge, {
      iface: lan.name,
      ipCidr: lan.ip,
      networkCidr: lanCidr ? (lanCidr.network + '/' + lanCidr.prefix) : lan.ip,
      poolName: 'pool-lan',
      dhcpName: 'dhcp-lan',
      dhcpEnabled: lan.dhcpEnabled,
      start: lan.dhcpStart,
      end: lan.dhcpEnd,
      lease: lan.lease,
      label: 'شبکه‌ی داخلی (LAN)',
    });
    sections.push({ title: 'شبکه‌ی داخلی (بریج، IP و DHCP)', lines: bridge });

    sections.push({ title: 'DNS', lines: dnsSection(cfg) });
    sections.push({ title: 'NAT', lines: natSection(cfg) });
    sections.push({ title: 'فهرست اینترفیس‌ها', lines: ifaceListSection(cfg, [lan.name]) });
    sections.push({ title: 'یادآوری ایمنی', lines: safetyTail(cfg) });
    return sections;
  }

  function buildVlan(cfg, withGuest) {
    var v = cfg.routerosVersion;
    var bridgeName = cfg.bridge.name;
    var vlans = cfg.vlans;
    var ports = cfg.ports;
    var sections = [];

    sections.push({ title: 'هویت روتر', lines: identCmd(cfg) });
    sections.push({ title: 'اینترفیس WAN', lines: wanSetupLines(cfg) });

    // بریج و پورت‌ها
    var b = [];
    b.push('# --- بریج و پورت‌ها (VLAN Filtering) ---');
    b.push('# vlan-filtering ابتدا خاموش است و فقط در انتهای این بخش روشن می‌شود تا ارتباط شما قطع نشود.');
    b.push('/interface bridge add name=' + bridgeName + ' vlan-filtering=no protocol-mode=rstp comment=' + q('بریج VLAN آگاه'));
    ports.forEach(function (p) {
      if (!p.isTrunk && !p.isAccess && (!p.tagged || p.tagged.length === 0) && (p.untagged === null || p.untagged === undefined)) return;
      if (p.isTrunk) {
        var trunkNative = p.untagged !== null && p.untagged !== undefined && p.untagged !== '';
        b.push('/interface bridge port add bridge=' + bridgeName + ' interface=' + p.interface +
          (trunkNative ? ' pvid=' + p.untagged + ' frame-types=admit-all' : ' frame-types=admit-only-vlan-tagged') +
          ' ingress-filtering=yes comment=' + q(trunkNative ? 'ترانک با Native VLAN ' + p.untagged : 'ترانک (فقط تگ‌دار)'));
      } else if (p.isAccess) {
        var isHybrid = p.tagged && p.tagged.length > 0;
        b.push('/interface bridge port add bridge=' + bridgeName + ' interface=' + p.interface +
          ' pvid=' + p.untagged + (isHybrid ? ' frame-types=admit-all' : ' frame-types=admit-only-vlan-untagged-and-priority-tagged') +
          ' ingress-filtering=yes comment=' +
          q(isHybrid ? 'پورت ترکیبی با Native VLAN ' + p.untagged : 'دسترسی (untagged) به VLAN ' + p.untagged));
      } else if (p.tagged && p.tagged.length > 0) {
        b.push('/interface bridge port add bridge=' + bridgeName + ' interface=' + p.interface +
          ' ingress-filtering=yes comment=' + q('عضو بریج (ترکیبی)'));
      }
    });
    b.push('');
    b.push('# جدول VLAN بریج: بریج خودش عضو tagged همه‌ی VLANهاست (چون درگاه روتر روی آن است).');
    vlans.forEach(function (vn) {
      var tagged = [bridgeName];
      var untagged = [];
      ports.forEach(function (p) {
        if ((p.tagged || []).map(Number).indexOf(Number(vn.id)) !== -1 && tagged.indexOf(p.interface) === -1) {
          tagged.push(p.interface);
        }
        if (p.untagged !== null && p.untagged !== undefined && Number(p.untagged) === Number(vn.id)) {
          if (untagged.indexOf(p.interface) === -1) untagged.push(p.interface);
        }
      });
      var line = '/interface bridge vlan add bridge=' + bridgeName + ' vlan-ids=' + vn.id + ' tagged=' + tagged.join(',');
      if (untagged.length) line += ' untagged=' + untagged.join(',');
      b.push(line);
    });
    b.push('');
    b.push('# ⚠️ فقط پس از بررسی جدول بالا، VLAN Filtering را روشن کنید.');
    b.push('# اگر پورت trunk یا دسترسی را اشتباه ببندید، ارتباط شما با روتر قطع می‌شود.');
    if (v === '6') {
      b.push('');
      b.push(verNote(v,
        'در RouterOS v6 قدیمی‌تر از 6.41 مدل VLAN بریج متفاوت است و دستورهای frame-types/ingress-filtering معتبر نیستند؛',
        ''));
      b.push(verNote(v,
        'همچنین در برخی دستگاه‌های v6 با سوییچ‌چیپ، برای offload سخت‌افزاری باید /interface ethernet switch را جداگانه پیکربندی کنید (خارج از محدوده‌ی این ابزار).',
        ''));
    } else {
      b.push('');
      b.push(verNote(v,
        '',
        'در RouterOS v7 در دستگاه‌های پشتیبانی‌کننده (مثلاً CRS3xx)، offload سخت‌افزاری VLAN به‌صورت خودکار روی بریج فعال می‌شود؛'));
      b.push(verNote(v,
        '',
        'در دستگاه‌های قدیمی‌تر مبتنی بر v6، پیکربندی سوییچ‌چیپ (/interface ethernet switch) لازم است که با v7 متفاوت است.'));
    }
    sections.push({ title: 'بریج، پورت‌ها و VLAN Filtering', lines: b });

    // VLAN interface ها + IP + DHCP
    var vi = [];
    vi.push('# --- اینترفیس‌های VLAN، آدرس IP و DHCP هر شبکه ---');
    vlans.forEach(function (vn) {
      var ifName = 'vlan' + vn.id + '-' + vn.name;
      var cidr = require_cidr(vn.subnet);
      vi.push('');
      vi.push('# ===== VLAN ' + vn.id + ' «' + vn.name + '» =====');
      vi.push('/interface vlan add name=' + ifName + ' vlan-id=' + vn.id + ' interface=' + bridgeName + ' comment=' + q('VLAN ' + vn.id + ' - ' + vn.name));
      ipDhcpBlock(cfg, vi, {
        iface: ifName,
        ipCidr: vn.subnet && vn.gateway ? (vn.gateway + '/' + (cidr ? cidr.prefix : 24)) : vn.subnet,
        networkCidr: cidr ? (cidr.network + '/' + cidr.prefix) : vn.subnet,
        poolName: 'pool-vlan' + vn.id,
        dhcpName: 'dhcp-vlan' + vn.id,
        dhcpEnabled: vn.dhcpEnabled,
        start: vn.dhcpStart,
        end: vn.dhcpEnd,
        lease: vn.lease,
        label: 'VLAN ' + vn.id + ' «' + vn.name + '»',
      });
    });
    sections.push({ title: 'شبکه‌های VLAN', lines: vi });

    // فهرست‌ها باید پیش از قواعد فایروال ساخته شوند تا ارجاع به LAN/GUEST معتبر باشد.
    var guestIfaces = [];
    var cameraIfaces = [];
    var lanIfaces = vlans.filter(function (vn) {
      var ifaceName = 'vlan' + vn.id + '-' + vn.name;
      if (withGuest && Number(vn.id) === Number(cfg.guest && cfg.guest.vlanId)) {
        guestIfaces.push(ifaceName);
        return false;
      }
      if (vn.name === 'cameras' || (cfg.lan && cfg.lan.networkPlan && cfg.lan.networkPlan.cameras && vn.name === 'cameras')) {
        cameraIfaces.push(ifaceName);
        return false;
      }
      return true;
    }).map(function (vn) { return 'vlan' + vn.id + '-' + vn.name; });
    sections.push({ title: 'فهرست اینترفیس‌ها', lines: ifaceListSection(cfg, lanIfaces, guestIfaces, cameraIfaces) });

    // مهمان
    if (withGuest) {
      var g = cfg.guest;
      var guestVlan = vlans.filter(function (x) { return Number(x.id) === Number(g.vlanId); })[0];
      var guestIf = guestVlan ? ('vlan' + guestVlan.id + '-' + guestVlan.name) : ('vlan' + g.vlanId);
      var fr = [];
      fr.push('# --- جداسازی شبکه‌ی مهمان ---');
      fr.push('# مهمان فقط به اینترنت دسترسی دارد و نمی‌تواند به دیگر شبکه‌های داخلی سر بزند.');
      fr.push('# ترتیب قواعد مهم است؛ این دستورها در هر دو نسخه یکسان‌اند.');
      fr.push('# برای کارکرد روی زنجیره خالی یا دارای قواعد قبلی، ابتدا یک لنگر موقت در ابتدای زنجیره می‌سازیم.');
      fr.push(':local guestForwardRules [/ip firewall filter find where chain=forward]');
      fr.push(':if ([:len $guestForwardRules] > 0) do={ /ip firewall filter add chain=forward action=accept disabled=yes comment="mikrotik-config:guest-forward-anchor" place-before=[:pick $guestForwardRules 0] } else={ /ip firewall filter add chain=forward action=accept disabled=yes comment="mikrotik-config:guest-forward-anchor" }');
      fr.push('/ip firewall filter add chain=forward in-interface=' + guestIf + ' out-interface-list=LAN action=drop place-before=[find where comment="mikrotik-config:guest-forward-anchor"] comment=' + q('مهمان: ممنوعیت دسترسی به شبکه داخلی'));
      fr.push('/ip firewall filter add chain=forward in-interface=' + guestIf + ' ' + wanOutputMatch(cfg) + ' action=accept place-before=[find where comment="mikrotik-config:guest-forward-anchor"] comment=' + q('مهمان: اجازه‌ی دسترسی به اینترنت'));
      // مهمان به هیچ شبکه داخلی دسترسی ندارد؛ شبکه کارکنان نیز به‌صورت پیش‌فرض به مهمان دسترسی نمی‌گیرد.
      fr.push('/ip firewall filter add chain=forward in-interface-list=LAN out-interface=' + guestIf + ' action=drop place-before=[find where comment="mikrotik-config:guest-forward-anchor"] comment=' + q('کارکنان: جلوگیری از دسترسی مستقیم به شبکه مهمان'));
      fr.push('/ip firewall filter add chain=forward in-interface=' + guestIf + ' action=drop place-before=[find where comment="mikrotik-config:guest-forward-anchor"] comment=' + q('مهمان: مسدودسازی سایر مقصدها'));
      fr.push('/ip firewall filter remove [find where comment="mikrotik-config:guest-forward-anchor"]');
      fr.push('# شبکه مهمان از فهرست LAN جداست؛ در بسته امنیتی فقط DHCP و DNS (در صورت فعال بودن DNS روتر) مجاز می‌شوند.');
      sections.push({ title: 'شبکه‌ی مهمان', lines: fr });
    }

    // جداسازی شبکه دوربین‌ها؛ فقط NVR مشخص‌شده از شبکه کارکنان می‌تواند به دوربین‌ها متصل شود.
    if (cameraIfaces.length) {
      var cameraIf = cameraIfaces[0];
      var staffVlan = vlans.filter(function (vn) { return vn.name === 'staff'; })[0] ||
        vlans.filter(function (vn) { return vn.name !== 'guest' && vn.name !== 'cameras'; })[0];
      var nvrIp = String(cfg.lan && cfg.lan.networkPlan && cfg.lan.networkPlan.nvrIp || '').trim();
      var cameraRules = [];
      cameraRules.push('# --- جداسازی شبکه دوربین‌ها ---');
      cameraRules.push('# دسترسی دوربین‌ها به شبکه کارکنان، مهمان و سایر شبکه‌های داخلی مسدود است.');
      cameraRules.push('# فقط NVR با IP مشخص‌شده می‌تواند از شبکه کارکنان به VLAN دوربین‌ها متصل شود.');
      cameraRules.push('# قواعد با لنگر در ابتدای زنجیره forward قرار می‌گیرند تا پیش از قواعد عمومی بررسی شوند.');
      cameraRules.push(':local cameraForwardRules [/ip firewall filter find where chain=forward]');
      cameraRules.push(':if ([:len $cameraForwardRules] > 0) do={ /ip firewall filter add chain=forward action=accept disabled=yes comment="mikrotik-config:camera-forward-anchor" place-before=[:pick $cameraForwardRules 0] } else={ /ip firewall filter add chain=forward action=accept disabled=yes comment="mikrotik-config:camera-forward-anchor" }');
      if (nvrIp && staffVlan) {
        var staffIf = 'vlan' + staffVlan.id + '-' + staffVlan.name;
        var nvrPlan = cfg.lan && cfg.lan.networkPlan || {};
        if (nvrPlan.nvrRestrictPorts === true) {
          String(nvrPlan.nvrTcpPorts || '').split(',').map(function (p) { return p.trim(); }).filter(Boolean).forEach(function (port) {
            cameraRules.push('/ip firewall filter add chain=forward in-interface=' + staffIf + ' out-interface=' + cameraIf + ' src-address=' + nvrIp + ' protocol=tcp dst-port=' + port + ' connection-state=new action=accept place-before=[find where comment="mikrotik-config:camera-forward-anchor"] comment=' + q('اجازه NVR به دوربین‌ها TCP/' + port));
          });
          String(nvrPlan.nvrUdpPorts || '').split(',').map(function (p) { return p.trim(); }).filter(Boolean).forEach(function (port) {
            cameraRules.push('/ip firewall filter add chain=forward in-interface=' + staffIf + ' out-interface=' + cameraIf + ' src-address=' + nvrIp + ' protocol=udp dst-port=' + port + ' connection-state=new action=accept place-before=[find where comment="mikrotik-config:camera-forward-anchor"] comment=' + q('اجازه NVR به دوربین‌ها UDP/' + port));
          });
        } else {
          cameraRules.push('/ip firewall filter add chain=forward in-interface=' + staffIf + ' out-interface=' + cameraIf + ' src-address=' + nvrIp + ' action=accept place-before=[find where comment="mikrotik-config:camera-forward-anchor"] comment=' + q('اجازه NVR مشخص‌شده به شبکه دوربین‌ها'));
        }
        cameraRules.push('/ip firewall filter add chain=forward in-interface=' + cameraIf + ' out-interface=' + staffIf + ' dst-address=' + nvrIp + ' connection-state=established,related action=accept place-before=[find where comment="mikrotik-config:camera-forward-anchor"] comment=' + q('اجازه پاسخ دوربین‌ها به ارتباط آغازشده توسط NVR'));
      }
      var cameraInternet = !(cfg.lan && cfg.lan.networkPlan && cfg.lan.networkPlan.cameraInternet === false);
      if (cameraInternet) {
        cameraRules.push('/ip firewall filter add chain=forward in-interface=' + cameraIf + ' out-interface-list=WAN action=accept place-before=[find where comment="mikrotik-config:camera-forward-anchor"] comment=' + q('دوربین‌ها: اجازه دسترسی به اینترنت'));
      } else {
        // پاسخ سرویس‌هایی که کاربر صریحاً با Port Forward از WAN منتشر کرده، مجاز می‌ماند؛
        // اما اتصال جدیدی که خود دوربین به اینترنت آغاز کند مسدود می‌شود.
        cameraRules.push('/ip firewall filter add chain=forward in-interface=' + cameraIf + ' out-interface-list=WAN connection-state=established,related connection-nat-state=dstnat action=accept place-before=[find where comment="mikrotik-config:camera-forward-anchor"] comment=' + q('دوربین‌ها: اجازه پاسخ به اتصال Port Forward شده'));
        cameraRules.push('/ip firewall filter add chain=forward in-interface=' + cameraIf + ' out-interface-list=WAN action=drop place-before=[find where comment="mikrotik-config:camera-forward-anchor"] comment=' + q('دوربین‌ها: مسدودسازی سایر دسترسی‌ها به اینترنت'));
      }
      cameraRules.push('/ip firewall filter add chain=forward out-interface=' + cameraIf + ' in-interface-list=LAN action=drop place-before=[find where comment="mikrotik-config:camera-forward-anchor"] comment=' + q('ممنوعیت دسترسی سایر دستگاه‌های شبکه کارکنان به دوربین‌ها'));
      cameraRules.push('/ip firewall filter add chain=forward in-interface=' + cameraIf + ' out-interface-list=!WAN action=drop place-before=[find where comment="mikrotik-config:camera-forward-anchor"] comment=' + q('دوربین‌ها: ممنوعیت دسترسی به شبکه‌های داخلی'));
      cameraRules.push('/ip firewall filter remove [find where comment="mikrotik-config:camera-forward-anchor"]');
      cameraRules.push(nvrIp ? '# NVR مجاز: ' + nvrIp + ' — سایر دستگاه‌های شبکه کارکنان به دوربین‌ها دسترسی ندارند.' : '# آدرس NVR تعریف نشده است؛ دسترسی بین شبکه کارکنان و دوربین‌ها به‌صورت پیش‌فرض مسدود می‌ماند.');
      sections.push({ title: 'جداسازی شبکه دوربین‌ها', lines: cameraRules });
    }

    // جداسازی شبکه‌های مهمان/دوربین باید مستقل از بسته امنیت پایه و در هر دو پشته IPv4/IPv6 برقرار باشد.
    var securityOptions = cfg.extras && cfg.extras.security || {};
    var ipv4SecurityEnabled = securityOptions.enabled === true;
    var ipv6SecurityEnabled = ipv4SecurityEnabled && securityOptions.ipv6Enabled === true;
    var segmentSecurity = [];

    // اگر بسته امنیت IPv4 خاموش است، حداقل دسترسی این VLANها به سرویس‌های خود روتر را محدود کن.
    if (!ipv4SecurityEnabled && (guestIfaces.length || cameraIfaces.length)) {
      segmentSecurity.push('# --- محدودسازی دسترسی VLANهای مهمان/دوربین به خود روتر (IPv4) ---');
      segmentSecurity.push(':local segmentInputRules [/ip firewall filter find where chain=input]');
      segmentSecurity.push(':if ([:len $segmentInputRules] > 0) do={ /ip firewall filter add chain=input action=accept disabled=yes comment="mikrotik-config:segment-input-anchor" place-before=[:pick $segmentInputRules 0] } else={ /ip firewall filter add chain=input action=accept disabled=yes comment="mikrotik-config:segment-input-anchor" }');
      if (guestIfaces.length) {
        segmentSecurity.push('/ip firewall filter add chain=input in-interface-list=GUEST protocol=udp dst-port=67 action=accept place-before=[find where comment="mikrotik-config:segment-input-anchor"] comment=' + q('مهمان: اجازه DHCP'));
        if (cfg.dns && cfg.dns.allowRemote !== false) {
          segmentSecurity.push('/ip firewall filter add chain=input in-interface-list=GUEST protocol=udp dst-port=53 action=accept place-before=[find where comment="mikrotik-config:segment-input-anchor"] comment=' + q('مهمان: اجازه DNS UDP'));
          segmentSecurity.push('/ip firewall filter add chain=input in-interface-list=GUEST protocol=tcp dst-port=53 action=accept place-before=[find where comment="mikrotik-config:segment-input-anchor"] comment=' + q('مهمان: اجازه DNS TCP'));
        }
        segmentSecurity.push('/ip firewall filter add chain=input in-interface-list=GUEST action=drop place-before=[find where comment="mikrotik-config:segment-input-anchor"] comment=' + q('مهمان: مسدودسازی سایر دسترسی‌ها به روتر'));
      }
      if (cameraIfaces.length) {
        segmentSecurity.push('/ip firewall filter add chain=input in-interface-list=CAMERAS protocol=udp dst-port=67 action=accept place-before=[find where comment="mikrotik-config:segment-input-anchor"] comment=' + q('دوربین‌ها: اجازه DHCP'));
        if (cfg.dns && cfg.dns.allowRemote !== false) {
          segmentSecurity.push('/ip firewall filter add chain=input in-interface-list=CAMERAS protocol=udp dst-port=53 action=accept place-before=[find where comment="mikrotik-config:segment-input-anchor"] comment=' + q('دوربین‌ها: اجازه DNS UDP'));
          segmentSecurity.push('/ip firewall filter add chain=input in-interface-list=CAMERAS protocol=tcp dst-port=53 action=accept place-before=[find where comment="mikrotik-config:segment-input-anchor"] comment=' + q('دوربین‌ها: اجازه DNS TCP'));
        }
        segmentSecurity.push('/ip firewall filter add chain=input in-interface-list=CAMERAS action=drop place-before=[find where comment="mikrotik-config:segment-input-anchor"] comment=' + q('دوربین‌ها: مسدودسازی سایر دسترسی‌ها به روتر'));
      }
      segmentSecurity.push('/ip firewall filter remove [find where comment="mikrotik-config:segment-input-anchor"]');
    }

    // IPv6 مستقل از بسته امنیت کامل، برای جلوگیری از دور زدن جداسازی VLAN از طریق IPv6 فیلتر می‌شود.
    var ipv6SegmentationSupported = cfg.routerosVersion !== '6' || ipv6SecurityEnabled;
    if (!ipv6SecurityEnabled && ipv6SegmentationSupported && (guestIfaces.length || cameraIfaces.length)) {
      segmentSecurity.push('# --- جداسازی دوپشته‌ای VLANهای مهمان/دوربین (IPv6) ---');
      segmentSecurity.push('# ICMPv6 برای Neighbor Discovery و عملکرد پایه IPv6 مجاز می‌ماند؛ سایر دسترسی‌های روتر محدود می‌شوند.');
      segmentSecurity.push(':local segmentInput6Rules [/ipv6 firewall filter find where chain=input]');
      segmentSecurity.push(':if ([:len $segmentInput6Rules] > 0) do={ /ipv6 firewall filter add chain=input action=accept disabled=yes comment="mikrotik-config:segment-input6-anchor" place-before=[:pick $segmentInput6Rules 0] } else={ /ipv6 firewall filter add chain=input action=accept disabled=yes comment="mikrotik-config:segment-input6-anchor" }');
      if (guestIfaces.length) {
        segmentSecurity.push('/ipv6 firewall filter add chain=input in-interface-list=GUEST protocol=icmpv6 action=accept place-before=[find where comment="mikrotik-config:segment-input6-anchor"] comment=' + q('مهمان: اجازه ICMPv6 ضروری'));
        if (cfg.dns && cfg.dns.allowRemote !== false) {
          segmentSecurity.push('/ipv6 firewall filter add chain=input in-interface-list=GUEST protocol=udp dst-port=53 action=accept place-before=[find where comment="mikrotik-config:segment-input6-anchor"] comment=' + q('مهمان: اجازه DNS IPv6 UDP'));
          segmentSecurity.push('/ipv6 firewall filter add chain=input in-interface-list=GUEST protocol=tcp dst-port=53 action=accept place-before=[find where comment="mikrotik-config:segment-input6-anchor"] comment=' + q('مهمان: اجازه DNS IPv6 TCP'));
        }
        segmentSecurity.push('/ipv6 firewall filter add chain=input in-interface-list=GUEST action=drop place-before=[find where comment="mikrotik-config:segment-input6-anchor"] comment=' + q('مهمان: مسدودسازی سایر دسترسی‌های IPv6 به روتر'));
      }
      if (cameraIfaces.length) {
        segmentSecurity.push('/ipv6 firewall filter add chain=input in-interface-list=CAMERAS protocol=icmpv6 action=accept place-before=[find where comment="mikrotik-config:segment-input6-anchor"] comment=' + q('دوربین‌ها: اجازه ICMPv6 ضروری'));
        if (cfg.dns && cfg.dns.allowRemote !== false) {
          segmentSecurity.push('/ipv6 firewall filter add chain=input in-interface-list=CAMERAS protocol=udp dst-port=53 action=accept place-before=[find where comment="mikrotik-config:segment-input6-anchor"] comment=' + q('دوربین‌ها: اجازه DNS IPv6 UDP'));
          segmentSecurity.push('/ipv6 firewall filter add chain=input in-interface-list=CAMERAS protocol=tcp dst-port=53 action=accept place-before=[find where comment="mikrotik-config:segment-input6-anchor"] comment=' + q('دوربین‌ها: اجازه DNS IPv6 TCP'));
        }
        segmentSecurity.push('/ipv6 firewall filter add chain=input in-interface-list=CAMERAS action=drop place-before=[find where comment="mikrotik-config:segment-input6-anchor"] comment=' + q('دوربین‌ها: مسدودسازی سایر دسترسی‌های IPv6 به روتر'));
      }
      segmentSecurity.push('/ipv6 firewall filter remove [find where comment="mikrotik-config:segment-input6-anchor"]');

      segmentSecurity.push(':local segmentForward6Rules [/ipv6 firewall filter find where chain=forward]');
      segmentSecurity.push(':if ([:len $segmentForward6Rules] > 0) do={ /ipv6 firewall filter add chain=forward action=accept disabled=yes comment="mikrotik-config:segment-forward6-anchor" place-before=[:pick $segmentForward6Rules 0] } else={ /ipv6 firewall filter add chain=forward action=accept disabled=yes comment="mikrotik-config:segment-forward6-anchor" }');
      if (guestIfaces.length) {
        segmentSecurity.push('/ipv6 firewall filter add chain=forward in-interface-list=GUEST out-interface-list=!WAN action=drop place-before=[find where comment="mikrotik-config:segment-forward6-anchor"] comment=' + q('IPv6 مهمان: مسدودسازی دسترسی به شبکه‌های داخلی'));
        segmentSecurity.push('/ipv6 firewall filter add chain=forward in-interface-list=!WAN out-interface-list=GUEST action=drop place-before=[find where comment="mikrotik-config:segment-forward6-anchor"] comment=' + q('IPv6: مسدودسازی دسترسی شبکه‌های داخلی به مهمان'));
        segmentSecurity.push('/ipv6 firewall filter add chain=forward in-interface-list=WAN out-interface-list=GUEST connection-state=new action=drop place-before=[find where comment="mikrotik-config:segment-forward6-anchor"] comment=' + q('IPv6: جلوگیری از اتصال جدید WAN به مهمان'));
      }
      if (cameraIfaces.length) {
        segmentSecurity.push('/ipv6 firewall filter add chain=forward in-interface-list=CAMERAS out-interface-list=!WAN action=drop place-before=[find where comment="mikrotik-config:segment-forward6-anchor"] comment=' + q('IPv6 دوربین‌ها: مسدودسازی دسترسی به شبکه‌های داخلی'));
        segmentSecurity.push('/ipv6 firewall filter add chain=forward in-interface-list=!WAN out-interface-list=CAMERAS action=drop place-before=[find where comment="mikrotik-config:segment-forward6-anchor"] comment=' + q('IPv6: مسدودسازی دسترسی شبکه‌های داخلی به دوربین‌ها'));
        segmentSecurity.push('/ipv6 firewall filter add chain=forward in-interface-list=WAN out-interface-list=CAMERAS connection-state=new action=drop place-before=[find where comment="mikrotik-config:segment-forward6-anchor"] comment=' + q('IPv6: جلوگیری از اتصال جدید WAN به دوربین‌ها'));
      }
      if (guestIfaces.length) {
        segmentSecurity.push('/ipv6 firewall filter add chain=forward in-interface-list=WAN out-interface-list=GUEST connection-state=established,related action=accept place-before=[find where comment="mikrotik-config:segment-forward6-anchor"] comment=' + q('IPv6 مهمان: اجازه پاسخ اتصالات اینترنت'));
      }
      if (cameraIfaces.length) {
        segmentSecurity.push('/ipv6 firewall filter add chain=forward in-interface-list=WAN out-interface-list=CAMERAS connection-state=established,related action=accept place-before=[find where comment="mikrotik-config:segment-forward6-anchor"] comment=' + q('IPv6 دوربین‌ها: اجازه پاسخ اتصالات اینترنت'));
      }
      if (guestIfaces.length) {
        segmentSecurity.push('/ipv6 firewall filter add chain=forward in-interface-list=GUEST out-interface-list=WAN action=accept place-before=[find where comment="mikrotik-config:segment-forward6-anchor"] comment=' + q('IPv6 مهمان: اجازه اینترنت'));
        segmentSecurity.push('/ipv6 firewall filter add chain=forward in-interface-list=GUEST action=drop place-before=[find where comment="mikrotik-config:segment-forward6-anchor"] comment=' + q('IPv6 مهمان: مسدودسازی سایر مسیرها'));
      }
      if (cameraIfaces.length) {
        if (cfg.lan && cfg.lan.networkPlan && cfg.lan.networkPlan.cameraInternet === false) {
          segmentSecurity.push('/ipv6 firewall filter add chain=forward in-interface-list=CAMERAS out-interface-list=WAN action=drop place-before=[find where comment="mikrotik-config:segment-forward6-anchor"] comment=' + q('IPv6 دوربین‌ها: مسدودسازی اینترنت'));
        } else {
          segmentSecurity.push('/ipv6 firewall filter add chain=forward in-interface-list=CAMERAS out-interface-list=WAN action=accept place-before=[find where comment="mikrotik-config:segment-forward6-anchor"] comment=' + q('IPv6 دوربین‌ها: اجازه اینترنت'));
        }
        segmentSecurity.push('/ipv6 firewall filter add chain=forward in-interface-list=CAMERAS action=drop place-before=[find where comment="mikrotik-config:segment-forward6-anchor"] comment=' + q('IPv6 دوربین‌ها: مسدودسازی سایر مسیرها'));
      }
      segmentSecurity.push('/ipv6 firewall filter remove [find where comment="mikrotik-config:segment-forward6-anchor"]');
    }
    if (segmentSecurity.length) sections.push({ title: 'امنیت مستقل شبکه‌های تفکیک‌شده', lines: segmentSecurity });

    sections.push({ title: 'DNS', lines: dnsSection(cfg) });
    sections.push({ title: 'NAT', lines: natSection(cfg) });


    sections.push({ title: 'یادآوری ایمنی', lines: safetyTail(cfg) });
    return sections;
  }

  function buildHotspot(cfg) {
    var h = cfg.hotspot;
    var v = cfg.routerosVersion;
    var sections = [];
    var netCidr = require_cidr(h.network);

    sections.push({ title: 'هویت روتر', lines: identCmd(cfg) });
    sections.push({ title: 'اینترفیس WAN', lines: wanSetupLines(cfg) });

    var core = [];
    var existingVlan = (cfg.scenario === 'vlan' || cfg.scenario === 'vlan-guest')
      ? (cfg.vlans || []).filter(function (vn) { return h.interface === 'vlan' + vn.id + '-' + vn.name; })[0] : null;
    var hotspotPool = existingVlan ? ('pool-vlan' + existingVlan.id) : 'hs-pool';
    core.push('# --- زیرساخت هات‌اسپات (بر اساس خروجی /ip hotspot setup) ---');
    core.push('# این بخش معادل دستی «Setup Wizard» هات‌اسپات است؛ در هر دو نسخه یکسان.');
    if (existingVlan) {
      core.push('# IP و DHCP از قبل روی این VLAN ساخته شده‌اند؛ از ساخت IP/DHCP تکراری خودداری شد.');
    } else {
      core.push('/ip address add address=' + h.gateway + '/' + (netCidr ? netCidr.prefix : 24) + ' interface=' + h.interface + ' comment=' + q('دروازه‌ی هات‌اسپات'));
      core.push('/ip pool add name=hs-pool ranges=' + h.poolStart + '-' + h.poolEnd);
      core.push('/ip dhcp-server network add address=' + (netCidr ? netCidr.network + '/' + netCidr.prefix : h.network) + ' gateway=' + h.gateway + ' dns-server=' + h.gateway);
      core.push('/ip dhcp-server add name=hs-dhcp address-pool=hs-pool interface=' + h.interface + ' lease-time=' + (h.lease || '1h') + ' disabled=no');
    }
    sections.push({ title: 'آدرس IP، استخر و DHCP هات‌اسپات', lines: core });

    var prof = [];
    prof.push('# --- پروفایل و سرور هات‌اسپات ---');
    prof.push('# dns-name آدرس صفحه‌ی ورود (captive portal) است.');
    prof.push('/ip hotspot profile add name=' + h.profileName + ' hotspot-address=' + h.gateway + ' dns-name=' + q(h.dnsName || 'login.local') + ' html-directory=hotspot login-by=http-chap,cookie http-cookie-lifetime=3d');
    prof.push('/ip hotspot add name=' + h.serverName + ' interface=' + h.interface + ' address-pool=' + hotspotPool + ' profile=' + h.profileName + ' idle-timeout=' + (h.idleTimeout || '5m') + ' addresses-per-mac=' + (h.addressesPerMac || 2) + ' disabled=no');
    prof.push('# برای فعال‌سازی HTTPS ورود، گواهی SSL تعیین کنید (پیشرفته — خارج از محدوده‌ی MVP).');
    sections.push({ title: 'پروفایل و سرور هات‌اسپات', lines: prof });

    var ups = [];
    ups.push('# --- پروفایل(های) کاربران هات‌اسپات (محدودیت سرعت) ---');
    (h.userProfiles || []).forEach(function (p) {
      var line = '/ip hotspot user profile add name=' + p.name;
      if (p.rateLimit) line += ' rate-limit=' + p.rateLimit;
      if (p.sharedUsers) line += ' shared-users=' + p.sharedUsers;
      line += ' comment=' + q('پروفایل کاربران هات‌اسپات');
      ups.push(line);
    });
    sections.push({ title: 'پروفایل کاربران', lines: ups });

    var us = [];
    us.push('# --- کاربران هات‌اسپات ---');
    us.push('# ⚠️ امنیت: این ابزار هیچ رمز عبوری دریافت یا تولید نمی‌کند.');
    us.push('#    پیش از استفاده، برای هر کاربر رمز مستقل تعیین کنید:');
    us.push('#    در WinBox: منوی IP > Hotspot > تب Users > کاربر > فیلد Password');
    us.push('#    یا در خط فرمان، دستور set همین بخش را با پارامتر password اجرا کنید.');
    (h.users || []).forEach(function (u) {
      var line = '/ip hotspot user add name=' + q(u.name);
      if (u.profile) line += ' profile=' + u.profile;
      if (u.rateLimit) line += ' rate-limit=' + u.rateLimit;
      if (u.comment) line += ' comment=' + q(u.comment);
      else line += ' comment=' + q('پیش از استفاده، رمز تعیین کنید');
      us.push(line);
    });
    sections.push({ title: 'کاربران هات‌اسپات', lines: us });

    if (h.walledGarden && h.walledGarden.length) {
      var wg = [];
      wg.push('# --- Walled Garden (دسترسی بدون ورود) ---');
      wg.push('# دامنه‌های مجاز پیش از لاگین؛ در هر دو نسخه یکسان.');
      h.walledGarden.forEach(function (host) {
        wg.push('/ip hotspot walled-garden add dst-host=' + q(host) + ' action=allow comment=' + q('دسترسی آزاد'));
      });
      sections.push({ title: 'Walled Garden', lines: wg });
    }

    sections.push({ title: 'DNS', lines: dnsSection(cfg) });
    // NAT مطابق خروجی رسمی setup: با src-address برای شبکه‌ی هات‌اسپات
    var nat = [];
    nat.push('# --- NAT شبکه‌ی هات‌اسپات ---');
    nat.push('# مطابق خروجی رسمی /ip hotspot setup؛ در هر دو نسخه یکسان.');
    if (cfg.nat && cfg.nat.masquerade === false) {
      nat.push('# NAT غیرفعال شده است.');
    } else {
      nat.push('/ip firewall nat add chain=srcnat src-address=' + (netCidr ? netCidr.network + '/' + netCidr.prefix : h.network) + ' action=masquerade comment=' + q('masquerade hotspot network'));
    }
    sections.push({ title: 'NAT', lines: nat });

    // فهرست اینترفیس‌ها — برای قواعد امنیتی/فایروال (اگر از قبل ساخته‌اند، این بخش را حذف کنید)
    var hsLans = [h.interface];
    sections.push({ title: 'فهرست اینترفیس‌ها', lines: ifaceListSection(cfg, hsLans) });

    sections.push({ title: 'یادآوری ایمنی', lines: safetyTail(cfg) });

    if (v === '6') {
      sections[1].lines.push('');
      sections[1].lines.push(verNote(v,
        'دستورهای هات‌اسپات در v6 و v7 یکسان‌اند؛ فقط در نسخه‌های بسیار قدیمی v6 گزینه‌های پروفایل محدودتر است.',
        ''));
    } else {
      sections[1].lines.push('');
      sections[1].lines.push(verNote(v,
        '',
        'دستورهای هات‌اسپات در v6 و v7 یکسان‌اند؛ در v7 گزینه‌های بیشتری مثل use-radius در پروفایل موجود است.'));
    }
    return sections;
  }

  function require_cidr(cidr) {
    // نسخه‌ی محلی کوچک parseCIDR (بدون وابستگی به validation.js تا ماژول‌ها مستقل بمانند)
    if (typeof cidr !== 'string') return null;
    var m = cidr.trim().match(/^(\d{1,3}(?:\.\d{1,3}){3})\/(\d{1,2})$/);
    if (!m) return null;
    var p = m[1].split('.').map(Number);
    if (p.some(function (n) { return n > 255; })) return null;
    var prefix = Number(m[2]);
    if (prefix > 32) return null;
    var ipInt = (((p[0] << 24) >>> 0) + (p[1] << 16) + (p[2] << 8) + p[3]) >>> 0;
    var mask = prefix === 0 ? 0 : (0xFFFFFFFF << (32 - prefix)) >>> 0;
    var network = (ipInt & mask) >>> 0;
    var broadcast = (network | (~mask >>> 0)) >>> 0;
    var toIp = function (n) { return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.'); };
    return { prefix: prefix, network: toIp(network), broadcast: toIp(broadcast), ip: m[1] };
  }

  /* --------------------- امکانات افزوده (اختیاری) ------------------------- */

  /** شبکه‌های هدف برای Queueها بر اساس سناریو */
  function bandwidthTargets(cfg) {
    var targets = [];
    if (cfg.scenario === 'basic' || cfg.scenario === 'beginner') {
      var c = require_cidr(cfg.lan.ip);
      if (c) targets.push({ name: 'lan', cidr: c.network + '/' + c.prefix, label: 'شبکه‌ی داخلی' });
    } else if (cfg.scenario === 'vlan' || cfg.scenario === 'vlan-guest') {
      (cfg.vlans || []).forEach(function (v) {
        var cv = require_cidr(v.subnet);
        if (cv) targets.push({ name: 'vlan' + v.id, cidr: cv.network + '/' + cv.prefix, label: 'VLAN ' + v.id + ' «' + v.name + '»' });
      });
    } else if (cfg.scenario === 'hotspot' || (cfg.features && cfg.features.hotspot)) {
      var ch = require_cidr(cfg.hotspot.network);
      if (ch) targets.push({ name: 'hotspot', cidr: ch.network + '/' + ch.prefix, label: 'هات‌اسپات' });
    }
    if (cfg.features && cfg.features.hotspot) {
      var hc = require_cidr(cfg.hotspot && cfg.hotspot.network);
      if (hc && !targets.some(function (t) { return t.cidr === hc.network + '/' + hc.prefix; })) targets.push({ name: 'hotspot', cidr: hc.network + '/' + hc.prefix, label: 'هات‌اسپات' });
    }
    return targets;
  }

  function wireguardSiteToSiteSection(cfg) {
    var p = cfg.vpn, peer = p.peers[0], out = [];
    var allowed = [peer.tunnelAddress].concat(p.remoteNetworks || []).join(',');
    out.push('# --- WireGuard Site-to-Site (RouterOS v7) ---');
    out.push('# این بخش فقط روی همین روتر اجرا می‌شود؛ برای سمت مقابل، مقادیر محلی/راه‌دور را معکوس کنید.');
    out.push('# ابتدا Interface را بسازید؛ Private Key توسط خود RouterOS تولید می‌شود و هرگز در این فایل قرار نمی‌گیرد.');
    if (p.bootstrapComplete === true) {
      out.push('# Interface و آدرس تونل قبلاً با فایل Bootstrap ساخته شده‌اند؛ در این مرحله دوباره ساخته نمی‌شوند.');
    } else {
      out.push('/interface wireguard add name=' + p.interfaceName + ' listen-port=' + Number(p.listenPort) + ' mtu=1420 comment=' + q('WG-S2S-' + p.interfaceName + '-IFACE'));
      out.push('/ip address add address=' + p.tunnelAddress + ' interface=' + p.interfaceName + ' comment=' + q('WG-S2S-' + p.interfaceName + '-ADDR'));
      out.push('# پس از ساخت Interface، Public Key محلی را با دستور زیر مشاهده کنید:');
      out.push('# /interface wireguard print detail where name=' + p.interfaceName);
    }
    out.push('/interface wireguard peers add interface=' + p.interfaceName + ' public-key=' + q(peer.publicKey) + ' endpoint-address=' + p.endpointAddress + ' endpoint-port=' + Number(p.endpointPort) + ' allowed-address=' + allowed + ' persistent-keepalive=25s comment=' + q('WG-S2S-' + p.interfaceName + '-PEER'));
    (p.remoteNetworks || []).forEach(function (network) { out.push('/ip route add dst-address=' + network + ' gateway=' + p.interfaceName + ' comment=' + q('WG-S2S-' + p.interfaceName + '-ROUTE')); });
    if (!(cfg.extras && cfg.extras.security && cfg.extras.security.enabled)) out.push('/ip firewall filter add chain=input in-interface-list=WAN protocol=udp dst-port=' + Number(p.listenPort) + ' action=accept place-before=0 comment=' + q('WG-S2S-' + p.interfaceName + '-INPUT'));
    out.push('/ip firewall filter add chain=input in-interface=' + p.interfaceName + ' action=drop place-before=0 comment=' + q('WG-S2S-' + p.interfaceName + '-INPUT-DROP'));
    // RouterOS place-before=0 inserts at the top. Add drops first so final order is allow rules, then isolation drops.
    var forwardRules = [
      '/ip firewall filter add chain=forward in-interface=' + p.interfaceName + ' action=drop place-before=0 comment=' + q('WG-S2S-' + p.interfaceName + '-FWD-DROP-IN'),
      '/ip firewall filter add chain=forward out-interface=' + p.interfaceName + ' action=drop place-before=0 comment=' + q('WG-S2S-' + p.interfaceName + '-FWD-DROP-OUT')
    ];
    ((p.access && p.access.allowedNetworks) || []).forEach(function (local) { (p.remoteNetworks || []).forEach(function (remote) {
      forwardRules.push('/ip firewall filter add chain=forward in-interface=' + p.interfaceName + ' src-address=' + remote + ' dst-address=' + local + ' action=accept place-before=0 comment=' + q('WG-S2S-' + p.interfaceName + '-FWD-IN'));
      forwardRules.push('/ip firewall filter add chain=forward out-interface=' + p.interfaceName + ' src-address=' + local + ' dst-address=' + remote + ' action=accept place-before=0 comment=' + q('WG-S2S-' + p.interfaceName + '-FWD-OUT'));
    }); });
    forwardRules.forEach(function (rule) { out.push(rule); });
    out.push('# اینترفیس WireGuard عضو LAN یا Interface List مدیریت نمی‌شود؛ دسترسی مدیریتی از تونل باز نیست.');
    out.push('# سمت مقابل باید به‌صورت معکوس تنظیم شود و Public Key این روتر را به‌عنوان Peer ثبت کند.');
    return [{ title: 'WireGuard Site-to-Site', lines: out }];
  }

  function buildExtras(cfg) {
    var out = [];
    var ex = cfg.extras || {};

    // ۱) پورت فوروارد
    var pf = ex.portForward;
    if (pf && pf.enabled && pf.rules && pf.rules.length) {
      var l = [];
      l.push('# --- پورت فوروارد: دسترسی از اینترنت به سرویس‌های داخلی (DVR، دوربین، سرور…) ---');
      l.push('# ⚠️ هشدارها:');
      l.push('#  * برای دسترسی پایدار معمولاً به IP عمومی ثابت نیاز دارید؛ با تغییر IP اینترنت، دسترسی قطع می‌شود.');
      l.push('#  * هر سرویس منتشرشده در معرض اینترنت است: پورت‌های غیرپیش‌فرض و رمز قوی انتخاب کنید.');
      if (pf.hairpin === true) {
        l.push('# Hairpin NAT فعال است؛ فقط برای کلاینت‌های LAN و زمانی که IP عمومی روی خود MikroTik باشد.');
      } else {
        l.push('# Hairpin NAT غیرفعال است؛ کاربران LAN از IP خصوصی یا VPN استفاده کنند.');
      }
      l.push('# این دستورها در هر دو نسخه‌ی v6 و v7 یکسان‌اند.');
      pf.rules.forEach(function (r) {
        var protos = (r.protocol === 'tcp,udp' || r.protocol === 'both') ? ['tcp', 'udp'] : [r.protocol];
        protos.forEach(function (pr) {
          l.push('/ip firewall nat add chain=dstnat protocol=' + pr + ' dst-address-type=local dst-port=' + r.dstPort +
            ' ' + wanInputMatch(cfg) + ' action=dst-nat to-addresses=' + r.toIp +
            ' to-ports=' + (r.toPort || r.dstPort) + ' comment=' + q('فوروارد ' + (r.name || 'سرویس داخلی')));
          if (pf.hairpin === true) {
            l.push('/ip firewall nat add chain=dstnat protocol=' + pr + ' dst-address-type=local dst-port=' + r.dstPort +
              ' in-interface-list=LAN action=dst-nat to-addresses=' + r.toIp + ' to-ports=' + (r.toPort || r.dstPort) +
              ' comment=' + q('Hairpin فوروارد ' + (r.name || 'سرویس داخلی')));
            l.push('/ip firewall nat add chain=srcnat in-interface-list=LAN out-interface-list=LAN connection-nat-state=dstnat dst-address=' + r.toIp +
              ' action=masquerade comment=' + q('Hairpin NAT بازگشت ' + (r.name || 'سرویس داخلی')));
          }
        });
      });
      out.push({ title: 'پورت فوروارد', lines: l });
    }

    // ۲) بسته‌ی امنیت پایه
    var sec = ex.security;
    if (sec && sec.enabled) {
      var s = [];
      s.push('# --- بسته‌ی امنیت پایه IPv4 (محافظت از خود روتر) ---');
      s.push('# پیش از اجرا از Safe Mode (Ctrl+X) یا دسترسی فیزیکی/کنسول استفاده کنید.');
      s.push('# قواعد به ابتدای زنجیره درج می‌شوند؛ ابتدا لنگر موقت ساخته و در پایان حذف می‌شود.');
      s.push('# ترتیب نهایی: سرویس‌های ضروری مهمان، drop مهمان، established/related/untracked، invalid، LAN، ICMP اختیاری، drop نهایی.');
      s.push('# بسته IPv4؛ فایروال IPv6 فقط در صورت انتخاب صریح کاربر در همین بخش ساخته می‌شود.');
      s.push(':local inputRules [/ip firewall filter find where chain=input]');
      s.push(':if ([:len $inputRules] > 0) do={ /ip firewall filter add chain=input action=accept disabled=yes comment="mikrotik-config:input-anchor" place-before=[:pick $inputRules 0] } else={ /ip firewall filter add chain=input action=accept disabled=yes comment="mikrotik-config:input-anchor" }');
      if ((cfg.scenario === 'vlan-guest' || (cfg.features && cfg.features.guest)) && cfg.guest) {
        var guestVlanForSecurity = (cfg.vlans || []).filter(function (x) { return Number(x.id) === Number(cfg.guest.vlanId); })[0];
        if (guestVlanForSecurity) {
          s.push('/ip firewall filter add chain=input in-interface-list=GUEST protocol=udp dst-port=67 action=accept place-before=[find where comment="mikrotik-config:input-anchor"] comment=' + q('مهمان: اجازه DHCP'));
          if (cfg.dns && cfg.dns.allowRemote !== false) {
            s.push('/ip firewall filter add chain=input in-interface-list=GUEST protocol=udp dst-port=53 action=accept place-before=[find where comment="mikrotik-config:input-anchor"] comment=' + q('مهمان: اجازه DNS روی UDP'));
            s.push('/ip firewall filter add chain=input in-interface-list=GUEST protocol=tcp dst-port=53 action=accept place-before=[find where comment="mikrotik-config:input-anchor"] comment=' + q('مهمان: اجازه DNS روی TCP'));
          }
          // این قاعده عمداً قبل از established قرار می‌گیرد تا نشست مدیریتی قدیمی مهمان هم عبور نکند.
          s.push('/ip firewall filter add chain=input in-interface-list=GUEST action=drop place-before=[find where comment="mikrotik-config:input-anchor"] comment=' + q('امنیت: مسدودسازی دسترسی مهمان به روتر'));
        }
      }
      var cameraPlanForSecurity = (cfg.lan && cfg.lan.networkPlan && cfg.lan.networkPlan.cameras) || (cfg.vlans || []).some(function (vn) { return vn && vn.name === 'cameras'; });
      if (cameraPlanForSecurity) {
        // VLAN دوربین از LAN جداست؛ فقط سرویس‌های ضروری روتر برای DHCP و DNS مجاز می‌شوند.
        s.push('/ip firewall filter add chain=input in-interface-list=CAMERAS protocol=udp dst-port=67 action=accept place-before=[find where comment="mikrotik-config:input-anchor"] comment=' + q('دوربین‌ها: اجازه دریافت IP از DHCP'));
        if (cfg.dns && cfg.dns.allowRemote !== false) {
          s.push('/ip firewall filter add chain=input in-interface-list=CAMERAS protocol=udp dst-port=53 action=accept place-before=[find where comment="mikrotik-config:input-anchor"] comment=' + q('دوربین‌ها: اجازه DNS روی UDP'));
          s.push('/ip firewall filter add chain=input in-interface-list=CAMERAS protocol=tcp dst-port=53 action=accept place-before=[find where comment="mikrotik-config:input-anchor"] comment=' + q('دوربین‌ها: اجازه DNS روی TCP'));
        }
        s.push('/ip firewall filter add chain=input in-interface-list=CAMERAS action=drop place-before=[find where comment="mikrotik-config:input-anchor"] comment=' + q('دوربین‌ها: مسدودسازی دسترسی مدیریتی به روتر'));
      }
      if (cfg.vpn && cfg.vpn.enabled === true && cfg.vpn.protocol === 'wireguard' && cfg.vpn.mode === 'site-to-site') s.push('/ip firewall filter add chain=input in-interface-list=WAN protocol=udp dst-port=' + Number(cfg.vpn.listenPort) + ' action=accept place-before=[find where comment="mikrotik-config:input-anchor"] comment=' + q('WG-S2S-' + cfg.vpn.interfaceName + '-INPUT'));
      s.push('/ip firewall filter add chain=input connection-state=established,related,untracked action=accept place-before=[find where comment="mikrotik-config:input-anchor"] comment=' + q('امنیت: اجازه اتصالات برقرار و مرتبط'));
      s.push('/ip firewall filter add chain=input connection-state=invalid action=drop place-before=[find where comment="mikrotik-config:input-anchor"] comment=' + q('امنیت: حذف بسته‌های نامعتبر'));
      s.push('/ip firewall filter add chain=input in-interface-list=LAN action=accept place-before=[find where comment="mikrotik-config:input-anchor"] comment=' + q('امنیت: اجازه دسترسی از شبکه داخلی'));
      if (sec.allowIcmp !== false) {
        s.push('/ip firewall filter add chain=input in-interface-list=WAN protocol=icmp action=accept place-before=[find where comment="mikrotik-config:input-anchor"] comment=' + q('امنیت: اجازه پینگ IPv4 از اینترنت'));
      }
      s.push('/ip firewall filter add chain=input action=drop place-before=[find where comment="mikrotik-config:input-anchor"] comment=' + q('امنیت: مسدودسازی سایر دسترسی‌ها به روتر'));
      s.push('/ip firewall filter remove [find where comment="mikrotik-config:input-anchor"]');
      out.push({ title: 'بسته‌ی امنیت پایه IPv4', lines: s });

      if (sec.ipv6Enabled === true) {
        var v6 = [];
        var guestPlanForIpv6 = (cfg.scenario === 'vlan-guest' || (cfg.features && cfg.features.guest)) && cfg.guest &&
          (cfg.vlans || []).some(function (vn) { return Number(vn.id) === Number(cfg.guest.vlanId); });
        var cameraPlanForIpv6 = (cfg.lan && cfg.lan.networkPlan && cfg.lan.networkPlan.cameras) || (cfg.vlans || []).some(function (vn) { return vn && vn.name === 'cameras'; });
        v6.push('# --- فایروال پایه IPv6 ---');
        v6.push('# مدیریت روتر فقط از LAN؛ اتصال خروجی LAN به WAN مجاز؛ اتصال جدید ورودی WAN به LAN مسدود.');
        v6.push('# ICMPv6 در input برای عملکرد IPv6 پذیرفته می‌شود. در forward فقط ترافیک LAN به WAN مجاز است؛ پاسخ‌ها و خطاهای مرتبط از مسیر connection-state=related عبور می‌کنند.');
        v6.push(':local input6Rules [/ipv6 firewall filter find where chain=input]');
        v6.push(':if ([:len $input6Rules] > 0) do={ /ipv6 firewall filter add chain=input action=accept disabled=yes comment="mikrotik-config:ipv6-input-anchor" place-before=[:pick $input6Rules 0] } else={ /ipv6 firewall filter add chain=input action=accept disabled=yes comment="mikrotik-config:ipv6-input-anchor" }');
        v6.push('/ipv6 firewall filter add chain=input connection-state=established,related,untracked action=accept place-before=[find where comment="mikrotik-config:ipv6-input-anchor"] comment=' + q('IPv6: اجازه اتصالات برقرار و مرتبط'));
        v6.push('/ipv6 firewall filter add chain=input connection-state=invalid action=drop place-before=[find where comment="mikrotik-config:ipv6-input-anchor"] comment=' + q('IPv6: حذف بسته‌های نامعتبر ورودی'));
        v6.push('/ipv6 firewall filter add chain=input protocol=icmpv6 action=accept place-before=[find where comment="mikrotik-config:ipv6-input-anchor"] comment=' + q('IPv6: اجازه ICMPv6 ضروری'));
        if (cfg.dns && cfg.dns.allowRemote !== false && guestPlanForIpv6) {
          v6.push('/ipv6 firewall filter add chain=input in-interface-list=GUEST protocol=udp dst-port=53 action=accept place-before=[find where comment="mikrotik-config:ipv6-input-anchor"] comment=' + q('IPv6 مهمان: اجازه DNS روی UDP'));
          v6.push('/ipv6 firewall filter add chain=input in-interface-list=GUEST protocol=tcp dst-port=53 action=accept place-before=[find where comment="mikrotik-config:ipv6-input-anchor"] comment=' + q('IPv6 مهمان: اجازه DNS روی TCP'));
        }
        if (cfg.dns && cfg.dns.allowRemote !== false && cameraPlanForIpv6) {
          v6.push('/ipv6 firewall filter add chain=input in-interface-list=CAMERAS protocol=udp dst-port=53 action=accept place-before=[find where comment="mikrotik-config:ipv6-input-anchor"] comment=' + q('IPv6 دوربین‌ها: اجازه DNS روی UDP'));
          v6.push('/ipv6 firewall filter add chain=input in-interface-list=CAMERAS protocol=tcp dst-port=53 action=accept place-before=[find where comment="mikrotik-config:ipv6-input-anchor"] comment=' + q('IPv6 دوربین‌ها: اجازه DNS روی TCP'));
        }
        v6.push('/ipv6 firewall filter add chain=input in-interface-list=WAN protocol=udp src-port=547 dst-port=546 action=accept place-before=[find where comment="mikrotik-config:ipv6-input-anchor"] comment=' + q('IPv6: اجازه پاسخ DHCPv6 Client'));
        v6.push('/ipv6 firewall filter add chain=input in-interface-list=LAN action=accept place-before=[find where comment="mikrotik-config:ipv6-input-anchor"] comment=' + q('IPv6: اجازه مدیریت و سرویس‌ها از LAN'));
        v6.push('/ipv6 firewall filter add chain=input action=drop place-before=[find where comment="mikrotik-config:ipv6-input-anchor"] comment=' + q('IPv6: مسدودسازی سایر دسترسی‌ها به روتر'));
        v6.push('/ipv6 firewall filter remove [find where comment="mikrotik-config:ipv6-input-anchor"]');
        v6.push(':local forward6Rules [/ipv6 firewall filter find where chain=forward]');
        v6.push(':if ([:len $forward6Rules] > 0) do={ /ipv6 firewall filter add chain=forward action=accept disabled=yes comment="mikrotik-config:ipv6-forward-anchor" place-before=[:pick $forward6Rules 0] } else={ /ipv6 firewall filter add chain=forward action=accept disabled=yes comment="mikrotik-config:ipv6-forward-anchor" }');
        v6.push('/ipv6 firewall filter add chain=forward connection-state=established,related,untracked action=accept place-before=[find where comment="mikrotik-config:ipv6-forward-anchor"] comment=' + q('IPv6: اجازه ترافیک برقرار و مرتبط'));
        v6.push('/ipv6 firewall filter add chain=forward connection-state=invalid action=drop place-before=[find where comment="mikrotik-config:ipv6-forward-anchor"] comment=' + q('IPv6: حذف بسته‌های نامعتبر عبوری'));
        v6.push('/ipv6 firewall filter add chain=forward in-interface-list=LAN out-interface-list=WAN protocol=icmpv6 action=accept place-before=[find where comment="mikrotik-config:ipv6-forward-anchor"] comment=' + q('IPv6: اجازه ICMPv6 ضروری از LAN به WAN'));

        v6.push('/ipv6 firewall filter add chain=forward in-interface-list=LAN out-interface-list=WAN action=accept place-before=[find where comment="mikrotik-config:ipv6-forward-anchor"] comment=' + q('IPv6: اجازه اتصال LAN به اینترنت'));
        if (guestPlanForIpv6) {
          v6.push('/ipv6 firewall filter add chain=forward in-interface-list=GUEST out-interface-list=WAN action=accept place-before=[find where comment="mikrotik-config:ipv6-forward-anchor"] comment=' + q('IPv6: اجازه اینترنت برای شبکه مهمان'));
        }
        if (cameraPlanForIpv6) {
          var cameraInternetForIpv6 = cfg.lan && cfg.lan.networkPlan && cfg.lan.networkPlan.cameraInternet === false;
          if (cameraInternetForIpv6) {
            v6.push('/ipv6 firewall filter add chain=forward in-interface-list=CAMERAS out-interface-list=WAN action=drop place-before=[find where comment="mikrotik-config:ipv6-forward-anchor"] comment=' + q('IPv6: مسدودسازی اینترنت شبکه دوربین‌ها'));
          } else {
            v6.push('/ipv6 firewall filter add chain=forward in-interface-list=CAMERAS out-interface-list=WAN action=accept place-before=[find where comment="mikrotik-config:ipv6-forward-anchor"] comment=' + q('IPv6: اجازه اینترنت برای شبکه دوربین‌ها'));
          }
        }
        v6.push('/ipv6 firewall filter add chain=forward in-interface-list=WAN out-interface-list=LAN connection-state=new action=drop place-before=[find where comment="mikrotik-config:ipv6-forward-anchor"] comment=' + q('IPv6: جلوگیری از اتصال جدید اینترنت به LAN'));
        v6.push('/ipv6 firewall filter add chain=forward action=drop place-before=[find where comment="mikrotik-config:ipv6-forward-anchor"] comment=' + q('IPv6: مسدودسازی سایر مسیرهای عبوری'));
        v6.push('/ipv6 firewall filter remove [find where comment="mikrotik-config:ipv6-forward-anchor"]');
        out.push({ title: 'فایروال پایه IPv6', lines: v6 });
      }
    }

    // ۳) محدودسازی سرعت
    var bw = ex.bandwidth;
    if (bw && bw.enabled) {
      var b = [];
      b.push('# --- محدودسازی سرعت (Queue) ---');
      b.push('# ⚠️ اگر قاعده‌ی fasttrack-connection در فایروال دارید، ترافیک fasttrack از Queue عبور می‌کند');
      b.push('#    و محدودیت اعمال نمی‌شود؛ آن قاعده را حذف یا محدود کنید (این ابزار fasttrack نمی‌سازد).');
      b.push('#    ترتیب سقف‌ها: max-limit=آپلود/دانلود — نمونه: 5M/20M یعنی آپلود 5 و دانلود 20.');
      b.push('# این دستورها در هر دو نسخه‌ی v6 و v7 یکسان‌اند.');
      var targets = bandwidthTargets(cfg);
      if (bw.mode === 'pcq') {
        b.push('# حالت عادلانه (PCQ): هر کاربر تا سقف مشخص‌شده استفاده می‌کند و ظرفیت آزاد بین کاربران فعال تقسیم می‌شود.');
        b.push('/queue type add name=pcq-download kind=pcq pcq-rate=' + bw.perUserDown + ' pcq-classifier=dst-address comment=' + q('سقف دانلود هر کاربر'));
        b.push('/queue type add name=pcq-upload kind=pcq pcq-rate=' + bw.perUserUp + ' pcq-classifier=src-address comment=' + q('سقف آپلود هر کاربر'));
        targets.forEach(function (t) {
          b.push('/queue simple add name=limit-' + t.name + ' target=' + t.cidr +
            ' max-limit=' + bw.upRate + '/' + bw.downRate + ' queue=pcq-upload/pcq-download comment=' + q('سرعت ' + t.label));
        });
      } else {
        b.push('# حالت ساده: فقط سقف کلی برای هر شبکه (بدون تقسیم خودکار بین کاربران).');
        targets.forEach(function (t) {
          b.push('/queue simple add name=limit-' + t.name + ' target=' + t.cidr +
            ' max-limit=' + bw.upRate + '/' + bw.downRate + ' comment=' + q('سرعت ' + t.label));
        });
      }
      out.push({ title: 'محدودسازی سرعت', lines: b });
    }

    return out;
  }

  /* ------------------------------- خروجی کل ------------------------------ */

  function buildSystemSections(cfg) {
    var out = [], sys = cfg.system || {};
    if (sys.ntp && sys.ntp.enabled) {
      var n = ['# --- همگام‌سازی ساعت با NTP ---'];
      if (cfg.routerosVersion === '6') n.push('/system ntp client set enabled=yes primary-ntp=' + (sys.ntp.primary || '162.159.200.1') + ' secondary-ntp=' + (sys.ntp.secondary || '162.159.200.123'));
      else { n.push('/system ntp client set enabled=yes'); n.push('/system ntp client servers add address=' + (sys.ntp.primary || 'time.cloudflare.com')); if (sys.ntp.secondary) n.push('/system ntp client servers add address=' + sys.ntp.secondary); }
      out.push({ title: 'همگام‌سازی ساعت (NTP)', lines: n });
    }
    if (sys.adminUser && sys.adminUser.enabled) out.push({ title: 'کاربر مدیریتی جدید', lines: [
      '# حساب جدید ابتدا غیرفعال ساخته می‌شود تا بدون رمز فعال نشود.',
      '# پس از اعمال، برای حساب رمز قوی تعیین کنید و سپس disabled=no کنید.',
      '/user add name=' + q(sys.adminUser.name) + ' group=full disabled=yes comment=' + q('پس از تعیین رمز فعال شود')
    ]});
    return out;
  }

  function buildSections(cfg) {
    var sections;
    switch (cfg.scenario) {
      case 'basic':
      case 'beginner':
        sections = buildBasic(cfg);
        break;
      case 'vlan':
        sections = buildVlan(cfg, !!(cfg.features && cfg.features.guest));
        break;
      case 'vlan-guest':
        sections = buildVlan(cfg, true);
        break;
      case 'hotspot':
        sections = buildHotspot(cfg);
        break;
      default:
        return [{ title: 'خطا', lines: ['# سناریوی نامعتبر'] }];
    }
    if (cfg.scenario !== 'hotspot' && cfg.features && cfg.features.hotspot) {
      var hs = buildHotspot(cfg).filter(function (s) {
        return ['آدرس IP، استخر و DHCP هات‌اسپات','پروفایل و سرور هات‌اسپات','پروفایل کاربران','کاربران هات‌اسپات','Walled Garden'].indexOf(s.title) !== -1;
      });
      sections.splice(sections.length - 1, 0, ...hs);
    }
    var extras = buildExtras(cfg).concat(buildSystemSections(cfg));
    if (cfg.vpn && cfg.vpn.enabled === true && cfg.vpn.protocol === 'wireguard' && cfg.vpn.mode === 'site-to-site') extras = extras.concat(wireguardSiteToSiteSection(cfg));
    if (extras.length) sections.splice(sections.length - 1, 0, ...extras);
    if (cfg.scenario === 'vlan' || cfg.scenario === 'vlan-guest') {
      sections.push({ title: 'فعال‌سازی نهایی VLAN Filtering', lines: [
        '# این مرحله عمداً آخرین مرحله است: ابتدا VLAN interface، IP، DHCP و قواعد امنیتی ساخته می‌شوند.',
        '# پیش از اعمال، مطمئن شوید پورت مدیریت در VLAN صحیح قرار دارد و مسیر دسترسی به CPU/Bridge در جدول VLAN مجاز است.',
        '/interface bridge set ' + cfg.bridge.name + ' vlan-filtering=yes'
      ] });
    }
    return sections;
  }

  function headerLines(cfg, now) {
    var dateStr = (now instanceof Date ? now : new Date(now || Date.now())).toISOString();
    var out = [];
    out.push(SEP);
    out.push('#  RouterOS configuration generated by mikrotik-config');
    out.push('#  کانفیگ MikroTik ساخته‌شده با ابزار استاتیک mikrotik-config');
    out.push('#  --------------------------------------------------------------------');
    out.push('#  تاریخ تولید (UTC): ' + dateStr);
    out.push('#  نسخه‌ی هدف: RouterOS v' + cfg.routerosVersion + (cfg.routerosVersion === '6' ? ' (هدف: 6.41 یا جدیدتر)' : ''));
    out.push('#  سناریو: ' + (SCENARIO_TITLES[cfg.scenario] || cfg.scenario));
    out.push('#  --------------------------------------------------------------------');
    out.push('#  ⚠️ هشدار مهم — پیش از اعمال حتماً بخوانید:');
    out.push('#  1) این فایل را خط‌به‌خط بررسی کنید؛ ابزار هیچ دستوری را اجرا نمی‌کند و');
    out.push('#     هیچ اتصالی به روتر ندارد. اعمال تغییرات کاملاً به عهده‌ی شماست.');
    out.push('#  2) اشتباه در تنظیم اینترفیس WAN یا پورت trunk می‌تواند دسترسی راه دور');
    out.push('#     (WinBox/SSH) را قطع کند؛ حتماً در محیط آزمایشی یا با دسترسی فیزیکی/کنسول');
    out.push('#     بررسی و آزمایش کنید.');
    out.push('#  3) پیش از اعمال، از پیکربندی فعلی Backup بگیرید.');
    out.push(SEP);
    out.push('');
    return out;
  }

  function footerLines() {
    return ['', SEP, '#  پایان کانفیگ — پس از اعمال، حتماً دسترسی WinBox/SSH خود را آزمایش کنید.', SEP, ''];
  }

  /**
   * تولید خروجی کامل پروژه.
   * @param cfg پیکربندی (مدل داده‌ی ابزار)
   * @param opts { now: Date|string } برای تست‌پذیری قطعی
   * @returns { sections, rsc, text, version, scenarioTitle }
   */
  function generateProject(cfg, opts) {
    opts = opts || {};
    var sections = buildSections(cfg);
    var lines = headerLines(cfg, opts.now);
    sections.forEach(function (s) {
      lines.push(SEP);
      lines.push('# بخش: ' + s.title);
      lines.push(SEP);
      s.lines.forEach(function (l) { lines.push(l); });
      lines.push('');
    });
    footerLines().forEach(function (l) { lines.push(l); });
    var text = lines.join('\n');
    return {
      sections: sections,
      rsc: text,
      text: text,
      version: cfg.routerosVersion,
      scenarioTitle: SCENARIO_TITLES[cfg.scenario] || cfg.scenario,
    };
  }


  /*
   * Coordinated two-router WireGuard workflow.
   * Bootstrap never transfers or creates private keys. RouterOS creates each keypair;
   * the operator copies only the public keys into localPublicKey before finalization.
   */
  function generateWireGuardSiteToSitePair(configA, configB, opts) {
    opts = opts || {};
    function clone(value) { return JSON.parse(JSON.stringify(value)); }
    function fail(message) { return { ok: false, error: message, bootstrap: null, finalize: null }; }
    if (!configA || !configB) return fail('پیکربندی هر دو روتر لازم است.');
    var a = clone(configA), b = clone(configB);
    var pa = a.vpn || {}, pb = b.vpn || {};
    if (a.routerosVersion !== '7' || b.routerosVersion !== '7') return fail('WireGuard Site-to-Site در این ابزار فقط برای RouterOS v7 تولید می‌شود.');
    if ((a.multiWan && a.multiWan.enabled) || (b.multiWan && b.multiWan.enabled)) return fail('ترکیب Multi-WAN و VPN تا پیاده‌سازی Policy Routing مسدود است.');
    if (pa.protocol !== 'wireguard' || pb.protocol !== 'wireguard' ||
        pa.mode !== 'site-to-site' || pb.mode !== 'site-to-site') return fail('هر دو سمت باید روی WireGuard و Site-to-Site تنظیم شده باشند.');
    function validInterfaceName(plan, cfg) {
      var name = String(plan.interfaceName || '');
      if (!/^[A-Za-z0-9_.-]{1,31}$/.test(name)) return false;
      var reserved = [cfg.wan && cfg.wan.interface, cfg.wan && cfg.wan.name, cfg.lan && cfg.lan.name,
        cfg.bridge && cfg.bridge.name].concat((cfg.lan && Array.isArray(cfg.lan.ports) ? cfg.lan.ports : []).map(function (p) {
          return typeof p === 'string' ? p : p && p.interface;
        }));
      return reserved.filter(Boolean).indexOf(name) === -1;
    }
    if (!validInterfaceName(pa, a) || !validInterfaceName(pb, b)) return fail('نام Interface WireGuard باید معتبر و با WAN، LAN، Bridge و پورت‌های فیزیکی موجود متفاوت باشد. از نام اختصاصی و آزاد استفاده کنید.');
    function validHost(value) {
      var s = String(value || '').trim();
      if (!s || s.length > 253 || /[\s/:]/.test(s)) return false;
      if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(s)) return s.split('.').every(function (x) { return Number(x) <= 255; });
      return /^[A-Za-z0-9.-]+$/.test(s) && s.split('.').every(function (label) {
        return label.length > 0 && label.length <= 63 && /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/.test(label);
      });
    }
    function publicIPv4(value) {
      var text = String(value || ''), parts = text.split('.');
      var allNumeric = parts.length > 0 && parts.every(function (part) {
        return part.length > 0 && part.split('').every(function (ch) { return ch >= '0' && ch <= '9'; });
      });
      if (!allNumeric) return true;
      if (parts.length !== 4) return false;
      var octets = parts.map(Number);
      if (octets.some(function (n) { return n < 0 || n > 255; })) return false;
      var a = octets[0], b = octets[1];
      if (a === 10 || a === 127 || a === 0 || a >= 224) return false;
      if (a === 172 && b >= 16 && b <= 31) return false;
      if (a === 192 && b === 168) return false;
      if (a === 169 && b === 254) return false;
      if (a === 100 && b >= 64 && b <= 127) return false;
      if (a === 192 && b === 0 && octets[2] === 2) return false;
      if (a === 198 && (b === 18 || b === 19 || (b === 51 && octets[2] === 100))) return false;
      if (a === 203 && b === 0 && octets[2] === 113) return false;
      return true;
    }
    if (!validHost(pa.publicEndpointAddress) || !validHost(pb.publicEndpointAddress) ||
        !publicIPv4(pa.publicEndpointAddress) || !publicIPv4(pb.publicEndpointAddress)) {
      return fail('Endpoint باید IP عمومی قابل مسیریابی یا DDNS عمومی باشد؛ IP خصوصی، CGNAT و آدرس‌های رزروشده قابل استفاده نیستند.');
    }
    if (pa.cgnat === true || pb.cgnat === true) return fail('CGNAT اتصال مستقیم ورودی WireGuard را مسدود می‌کند؛ از ISP یک IPv4 عمومی بگیرید یا طراحی را با یک سرور واسط جداگانه انجام دهید.');
    if (pa.behindNat === true && pa.portForwardConfirmed !== true) return fail('روتر A پشت NAT است؛ ابتدا UDP port را از مودم/فایروال بالادست به IP داخلی MikroTik هدایت و تأیید کنید.');
    if (pb.behindNat === true && pb.portForwardConfirmed !== true) return fail('روتر B پشت NAT است؛ ابتدا UDP port را از مودم/فایروال بالادست به IP داخلی MikroTik هدایت و تأیید کنید.');
    function validPort(value) { var n = Number(value); return Number.isInteger(n) && n >= 1 && n <= 65535; }
    if (!validPort(pa.listenPort) || !validPort(pb.listenPort)) return fail('پورت UDP هر دو روتر باید بین 1 تا 65535 باشد.');
    var ta = require_cidr(pa.tunnelAddress), tb = require_cidr(pb.tunnelAddress);
    if (!ta || !tb || ta.prefix < 16 || ta.prefix > 30 || tb.prefix < 16 || tb.prefix > 30) {
      return fail('آدرس تونل هر دو روتر باید IPv4 CIDR معتبر با Prefix بین /16 و /30 باشد.');
    }
    if (ta.network !== tb.network || ta.prefix !== tb.prefix || ta.ip === tb.ip ||
        ta.ip === ta.network || ta.ip === ta.broadcast || tb.ip === tb.network || tb.ip === tb.broadcast) {
      return fail('آدرس‌های تونل باید دو IP میزبان متفاوت در یک subnet مشترک باشند؛ Network و Broadcast قابل استفاده نیستند.');
    }
    var localA = vpnLocalNetworks(a), localB = vpnLocalNetworks(b);
    if (!localA.length || !localB.length) return fail('شبکه LAN هر دو روتر باید مشخص باشد.');
    function ipNumber(value) {
      return String(value).split('.').reduce(function (n, part) { return n * 256 + Number(part); }, 0);
    }
    function rangeOf(value) {
      var parsed = require_cidr(value);
      return parsed ? { start: ipNumber(parsed.network), end: ipNumber(parsed.broadcast), parsed: parsed } : null;
    }
    function overlapsRange(x, y) { return x.start <= y.end && y.start <= x.end; }
    var networkRanges = [], networkError = '';
    [[localA, 'A'], [localB, 'B']].forEach(function (group) {
      group[0].forEach(function (network) {
        var range = rangeOf(network);
        if (!range) { networkError = 'CIDR شبکه محلی نامعتبر است: ' + network; return; }
        networkRanges.forEach(function (previous) {
          if (overlapsRange(range, previous.range)) networkError = 'شبکه‌های LAN دو سمت یا شبکه‌های داخلی با یکدیگر هم‌پوشانی دارند: ' + network + ' / ' + previous.network;
        });
        networkRanges.push({ range: range, network: network, side: group[1] });
      });
    });
    if (networkError) return fail(networkError);
    var tunnelRange = rangeOf(pa.tunnelAddress), tunnelOverlap = false;
    networkRanges.forEach(function (entry) {
      if (tunnelRange && overlapsRange(tunnelRange, entry.range)) tunnelOverlap = true;
    });
    if (!tunnelRange || tunnelOverlap) return fail('Subnet تونل نامعتبر است یا با یکی از شبکه‌های LAN هم‌پوشانی دارد.');
    function allowedWithin(plan, localNetworks) {
      var allowed = plan.access && Array.isArray(plan.access.allowedNetworks) ? plan.access.allowedNetworks : [];
      if (!allowed.length) return false;
      return allowed.every(function (network) {
        var range = rangeOf(network);
        return range && localNetworks.some(function (local) {
          var parent = rangeOf(local);
          return parent && range.start >= parent.start && range.end <= parent.end;
        });
      });
    }
    if (!allowedWithin(pa, localA) || !allowedWithin(pb, localB)) {
      return fail('شبکه‌های مجاز هر سمت باید مشخص و کاملاً زیرمجموعه LAN همان روتر باشند.');
    }
    function keyValid(value) { return /^[A-Za-z0-9+/]{43}=$/.test(String(value || '').trim()); }
    var bootstrapA = clone(a), bootstrapB = clone(b);
    bootstrapA.vpn = clone(pa); bootstrapB.vpn = clone(pb);
    bootstrapA.vpn.enabled = false; bootstrapB.vpn.enabled = false;
    function bootstrapText(cfg, plan, side) {
      var base = generateProject(cfg, opts).rsc;
      var lines = [
        '',
        '# ===== WireGuard bootstrap — Router ' + side + ' =====',
        '# فقط روی RouterOS v7 اجرا شود. Private Key داخل RouterOS ساخته می‌شود و از روتر خارج نمی‌شود.',
        '/interface wireguard add name=' + plan.interfaceName + ' listen-port=' + Number(plan.listenPort) + ' mtu=1420 comment=' + q('WG-S2S-' + plan.interfaceName + '-IFACE'),
        '/ip address add address=' + plan.tunnelAddress + ' interface=' + plan.interfaceName + ' comment=' + q('WG-S2S-' + plan.interfaceName + '-ADDR'),
        '# پس از اجرا، فقط Public Key را با دستور زیر بخوانید و در فیلد localPublicKey همین سمت وارد کنید:',
        '# /interface wireguard print detail where name=' + plan.interfaceName,
        '# هنوز Peer یا Route ساخته نشده است؛ پس از ثبت Public Key هر دو سمت، Finalize را تولید کنید.'
      ];
      if (plan.behindNat === true) {
        lines.push('# NAT بالادست: UDP/' + Number(plan.listenPort) + ' را به IP داخلی همین MikroTik روی WAN هدایت کنید؛ External UDP port باید با Listen Port هماهنگ باشد.');
        lines.push('# IP داخلی MikroTik را از DHCP/Address در مودم بالادست بررسی و برای آن DHCP reservation یا IP ثابت تنظیم کنید.');
      }
      return base + lines.join('\\n') + '\\n';
    }
    var bootstrap = { routerA: bootstrapText(bootstrapA, pa, 'A'), routerB: bootstrapText(bootstrapB, pb, 'B') };
    function rollbackText(plan) {
      var tag = 'WG-S2S-' + plan.interfaceName;
      return [
        '# Rollback WireGuard Site-to-Site — فقط روی همین روتر اجرا شود.',
        '/ip firewall filter remove [find where comment=' + q(tag + '-INPUT') + ']',
        '/ip firewall filter remove [find where comment=' + q(tag + '-INPUT-DROP') + ']',
        '/ip firewall filter remove [find where comment=' + q(tag + '-FWD-IN') + ']',
        '/ip firewall filter remove [find where comment=' + q(tag + '-FWD-OUT') + ']',
        '/ip firewall filter remove [find where comment=' + q(tag + '-FWD-DROP-IN') + ']',
        '/ip firewall filter remove [find where comment=' + q(tag + '-FWD-DROP-OUT') + ']',
        '/ip firewall nat remove [find where comment=' + q(tag + '-NAT-LOCAL-REMOTE') + ']',
        '/ip firewall nat remove [find where comment=' + q(tag + '-NAT-REMOTE-LOCAL') + ']',
        '/ip route remove [find where comment=' + q(tag + '-ROUTE') + ']',
        '/interface wireguard peers remove [find where comment=' + q(tag + '-PEER') + ']',
        '/ip address remove [find where comment=' + q(tag + '-ADDR') + ']',
        '/interface wireguard remove [find where comment=' + q(tag + '-IFACE') + ']'
      ].join('\\n') + '\\n';
    }
    var rollback = { routerA: rollbackText(pa), routerB: rollbackText(pb) };
    var hasAKey = String(pa.localPublicKey || '').trim().length > 0;
    var hasBKey = String(pb.localPublicKey || '').trim().length > 0;
    if ((hasAKey && !keyValid(pa.localPublicKey)) || (hasBKey && !keyValid(pb.localPublicKey))) {
      return fail('Public Key واردشده معتبر نیست؛ کلید عمومی WireGuard باید ۴۴ نویسه Base64 باشد.');
    }
    var hasKeys = hasAKey && hasBKey;
    if (!hasKeys) return { ok: true, complete: false, stage: 'bootstrap', bootstrap: bootstrap, finalize: null, rollback: rollback,
      message: 'Bootstrap آماده است؛ پس از ساخت Interface روی هر دو روتر، Public Key هر کدام را در localPublicKey همان سمت وارد کنید.' };

    function finalizeSide(base, own, remote, ownLocal, remoteLocal, side) {
      var cfg = clone(base), p = clone(own);
      p.enabled = true;
      p.protocol = 'wireguard';
      p.mode = 'site-to-site';
      p.bootstrapComplete = true;
      p.localNetworks = ownLocal.slice();
      p.remoteNetworks = remoteLocal.slice();
      p.endpointAddress = remote.publicEndpointAddress;
      p.endpointPort = Number(remote.listenPort);
      p.peers = [{
        name: side === 'A' ? 'router-b' : 'router-a',
        tunnelAddress: remote.tunnelAddress.split('/')[0] + '/32',
        publicKey: remote.localPublicKey
      }];
      cfg.vpn = p;
      return cfg;
    }
    var finalA = finalizeSide(a, pa, pb, localA, localB, 'A');
    var finalB = finalizeSide(b, pb, pa, localB, localA, 'B');
    var checkA = generateProject(finalA, opts), checkB = generateProject(finalB, opts);
    if (checkA.rsc.indexOf('private-key=') !== -1 || checkB.rsc.indexOf('private-key=') !== -1) {
      return fail('خطای امنیتی: خروجی نباید شامل Private Key باشد.');
    }
    function finalizeText(cfg) {
      var p = cfg.vpn, tag = 'WG-S2S-' + p.interfaceName;
      var lines = [
        '# ===== WireGuard Site-to-Site Finalize — RouterOS v7 =====',
        '# فقط بخش VPN اضافه می‌شود؛ Bootstrap قبلاً Interface و IP تونل را ساخته است.',
        '# این فایل را روی روتر متناظر اجرا کنید؛ کانفیگ پایه، Bridge، DHCP و WAN دوباره ساخته نمی‌شوند.'
      ];
      if (cfg.extras && cfg.extras.security && cfg.extras.security.enabled) {
        lines.push('/ip firewall filter add chain=input in-interface-list=WAN protocol=udp dst-port=' + Number(p.listenPort) + ' action=accept place-before=0 comment=' + q(tag + '-INPUT'));
      }
      natSection(cfg).forEach(function (line) {
        if (line.indexOf(tag + '-NAT-') !== -1) lines.push(line);
      });
      var section = wireguardSiteToSiteSection(cfg);
      if (section[0] && Array.isArray(section[0].lines)) lines = lines.concat(section[0].lines);
      return lines.join('\n') + '\n';
    }
    var finalRouterA = finalizeText(finalA), finalRouterB = finalizeText(finalB);
    if (/private-key\s*=|preshared-key\s*=/i.test(finalRouterA + finalRouterB)) return fail('خطای امنیتی: فایل Finalize نباید شامل Private Key یا PSK باشد.');
    return {
      ok: true, complete: true, stage: 'finalize', bootstrap: bootstrap, rollback: rollback,
      finalize: { routerA: finalRouterA, routerB: finalRouterB },
      message: 'فایل‌های Finalize فقط تغییرات VPN را اضافه می‌کنند؛ کانفیگ پایه دوباره اجرا نمی‌شود.'
    };
  }


  /*
   * Road Warrior WireGuard workflow (RouterOS v7).
   * RouterOS creates the server keypair. Client private keys are never collected.
   */
  function generateWireGuardRoadWarrior(config, opts) {
    opts = opts || {};
    function fail(message) { return { ok: false, error: message, stage: null, bootstrap: null, server: null, clients: [] }; }
    function validKey(value) { return /^[A-Za-z0-9+/]{43}=$/.test(String(value || '').trim()); }
    function validHost(value) {
      var s = String(value || '').trim();
      if (!s || s.length > 253 || /[\s/:;]/.test(s)) return false;
      if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(s)) return s.split('.').every(function (x) { return Number(x) <= 255; });
      return /^[A-Za-z0-9.-]+$/.test(s) && s.split('.').every(function (label) {
        return label.length > 0 && label.length <= 63 && /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/.test(label);
      });
    }
    function publicIPv4(value) {
      var text = String(value || ''), parts = text.split('.');
      var allNumeric = parts.length > 0 && parts.every(function (part) {
        return part.length > 0 && part.split('').every(function (ch) { return ch >= '0' && ch <= '9'; });
      });
      if (!allNumeric) return true;
      if (parts.length !== 4) return false;
      var octets = parts.map(Number);
      if (octets.some(function (n) { return n < 0 || n > 255; })) return false;
      var a = octets[0], b = octets[1];
      if (a === 10 || a === 127 || a === 0 || a >= 224) return false;
      if (a === 172 && b >= 16 && b <= 31) return false;
      if (a === 192 && b === 168) return false;
      if (a === 169 && b === 254) return false;
      if (a === 100 && b >= 64 && b <= 127) return false;
      if (a === 192 && b === 0 && octets[2] === 2) return false;
      if (a === 198 && (b === 18 || b === 19 || (b === 51 && octets[2] === 100))) return false;
      if (a === 203 && b === 0 && octets[2] === 113) return false;
      return true;
    }
    function validIPv4(value) {
      var parts = String(value || '').split('.');
      return parts.length === 4 && parts.every(function (x) {
        var n = Number(x);
        return x !== '' && n >= 0 && n <= 255 && String(n) === x;
      });
    }
    function validPort(value) { var n = Number(value); return Number.isInteger(n) && n >= 1 && n <= 65535; }
    function safeName(value) { return /^[A-Za-z0-9_.-]{1,32}$/.test(String(value || '')); }
    if (!config || typeof config !== 'object') return fail('پیکربندی روتر لازم است.');
    var cfg = JSON.parse(JSON.stringify(config)), p = cfg.vpn || {};
    if (cfg.routerosVersion !== '7') return fail('WireGuard فقط روی RouterOS v7 پشتیبانی می‌شود.');
    if (cfg.multiWan && cfg.multiWan.enabled) return fail('ترکیب Multi-WAN و WireGuard تا پیاده‌سازی Policy Routing مسدود است.');
    if (p.protocol !== 'wireguard' || p.mode !== 'road-warrior' || p.enabled !== true) return fail('حالت VPN باید WireGuard Road Warrior و فعال باشد.');
    if (!/^[A-Za-z0-9_.-]{1,31}$/.test(String(p.interfaceName || ''))) return fail('نام Interface وایرگارد نامعتبر است.');
    var reservedInterfaces = [cfg.wan && cfg.wan.name, cfg.wan && cfg.wan.interface, cfg.lan && cfg.lan.name,
      cfg.bridge && cfg.bridge.name].concat((cfg.lan && Array.isArray(cfg.lan.ports) ? cfg.lan.ports : []).map(function (item) {
        return typeof item === 'string' ? item : item && item.interface;
      }));
    if (reservedInterfaces.filter(Boolean).indexOf(p.interfaceName) !== -1) return fail('نام Interface WireGuard باید با WAN، LAN، Bridge و پورت‌های فیزیکی متفاوت باشد.');
    if (!validPort(p.listenPort)) return fail('پورت UDP باید بین 1 تا 65535 باشد.');
    if (!validHost(p.publicEndpointAddress) || !publicIPv4(p.publicEndpointAddress)) return fail('Endpoint باید IP عمومی قابل مسیریابی یا DDNS عمومی باشد؛ IP خصوصی، CGNAT و آدرس رزروشده مجاز نیست.');
    if (p.cgnat === true) return fail('CGNAT اتصال ورودی مستقیم WireGuard را مسدود می‌کند؛ از ISP یک IPv4 عمومی بگیرید یا از معماری واسط استفاده کنید.');
    if (p.behindNat === true && p.portForwardConfirmed !== true) return fail('روتر پشت NAT است؛ ابتدا UDP port را از مودم/فایروال بالادست به IP داخلی MikroTik هدایت و تأیید کنید.');
    var wan = String(p.wanInterface || (cfg.wan && (cfg.wan.name || cfg.wan.interface)) || '').trim();
    if (!/^[A-Za-z0-9_.-]{1,31}$/.test(wan)) return fail('نام Interface سمت WAN معتبر نیست؛ در PPPoE نام Interface PPPoE را وارد کنید.');
    var tunnel = require_cidr(p.tunnelAddress);
    if (!tunnel || tunnel.prefix < 16 || tunnel.prefix > 30 || tunnel.ip === tunnel.network || tunnel.ip === tunnel.broadcast) {
      return fail('آدرس Interface تونل باید یک IPv4 میزبان معتبر با Prefix بین /16 و /30 باشد.');
    }
    var localNetworks = vpnLocalNetworks(cfg);
    if (!localNetworks.length) return fail('حداقل یک شبکه محلی فعال روی روتر لازم است.');
    function ipNum(value) { return String(value).split('.').reduce(function (n, part) { return n * 256 + Number(part); }, 0); }
    function range(value) {
      var c = require_cidr(value);
      return c ? { start: ipNum(c.network), end: ipNum(c.broadcast), ip: ipNum(c.ip), prefix: c.prefix } : null;
    }
    var tunnelRange = range(p.tunnelAddress);
    var localRanges = [];
    for (var li = 0; li < localNetworks.length; li++) {
      var lr = range(localNetworks[li]);
      if (!lr) return fail('شبکه محلی نامعتبر است: ' + localNetworks[li]);
      if (tunnelRange.start <= lr.end && lr.start <= tunnelRange.end) return fail('Subnet تونل با شبکه محلی هم‌پوشانی دارد.');
      for (var lj = 0; lj < li; lj++) {
        if (lr.start <= localRanges[lj].end && localRanges[lj].start <= lr.end) return fail('شبکه‌های محلی انتخاب‌شده با هم هم‌پوشانی دارند.');
      }
      localRanges.push(lr);
    }
    var allowed = p.access && Array.isArray(p.access.allowedNetworks) ? p.access.allowedNetworks.slice() : [];
    if (!allowed.length) return fail('برای Split Tunnel حداقل یک شبکه داخلی مجاز را صریحاً انتخاب کنید.');
    var allowedRanges = [];
    for (var ai = 0; ai < allowed.length; ai++) {
      var ar = range(allowed[ai]);
      if (!ar || !localRanges.some(function (lr) { return ar.start >= lr.start && ar.end <= lr.end; })) {
        return fail('هر شبکه مجاز باید CIDR معتبر و کاملاً داخل یکی از شبکه‌های محلی همین روتر باشد: ' + allowed[ai]);
      }
      if (allowedRanges.some(function (prev) { return ar.start <= prev.end && prev.start <= ar.end; })) return fail('شبکه‌های مجاز تکراری یا هم‌پوشان هستند.');
      allowedRanges.push(ar);
    }
    // Never let remote users bypass existing guest/camera isolation by selecting those VLANs.
    var protectedNetworks = [];
    if (cfg.guest && cfg.guest.enabled && cfg.vlans) {
      cfg.vlans.forEach(function (v) { if (Number(v.id) === Number(cfg.guest.vlanId)) protectedNetworks.push(v.subnet); });
    }
    (cfg.vlans || []).forEach(function (v) {
      if (/guest|camera|cctv|دوربین|مهمان/i.test(String(v.name || ''))) protectedNetworks.push(v.subnet);
    });
    if (allowed.some(function (network) { return protectedNetworks.some(function (blocked) {
      var a = range(network), b = range(blocked);
      return a && b && a.start <= b.end && b.start <= a.end;
    }); })) return fail('دسترسی VPN به VLAN مهمان یا دوربین در این مسیر مجاز نیست؛ جداسازی موجود حفظ می‌شود.');
    if (!Array.isArray(p.peers) || !p.peers.length) return fail('حداقل یک دستگاه/Peer تعریف کنید.');
    var names = {}, addresses = {}, keys = {}, peers = [];
    for (var pi = 0; pi < p.peers.length; pi++) {
      var peer = p.peers[pi] || {}, name = String(peer.name || '').trim();
      if (!safeName(name) || names[name]) return fail('نام هر دستگاه باید یکتا و فقط شامل حروف انگلیسی، عدد، نقطه، خط تیره و زیرخط باشد.');
      names[name] = true;
      var addr = String(peer.tunnelAddress || '').trim(), pr = require_cidr(addr);
      if (!pr || pr.prefix !== 32) return fail('آدرس هر دستگاه باید IPv4 با Prefix /32 باشد: ' + name);
      var pn = ipNum(pr.ip);
      if (pn <= tunnelRange.start || pn >= tunnelRange.end || pn === tunnelRange.ip) return fail('آدرس Peer باید یک IP میزبان آزاد داخل subnet تونل باشد: ' + name);
      if (addresses[pr.ip]) return fail('آدرس تونل دستگاه‌ها تکراری است: ' + pr.ip);
      addresses[pr.ip] = true;
      if (!validKey(peer.publicKey)) return fail('Public Key دستگاه نامعتبر یا خالی است: ' + name);
      if (keys[peer.publicKey]) return fail('Public Key بین دستگاه‌ها تکراری است.');
      keys[peer.publicKey] = true;
      peers.push({ name: name, address: pr.ip + '/32', publicKey: String(peer.publicKey).trim() });
    }
    if (p.clientDns && !validIPv4(p.clientDns)) return fail('DNS کلاینت باید یک آدرس IPv4 معتبر باشد.');
    var serverPublicKey = String(p.localPublicKey || '').trim();
    if (serverPublicKey && !validKey(serverPublicKey)) return fail('Public Key سرور نامعتبر است.');
    var base = JSON.parse(JSON.stringify(cfg));
    base.vpn.enabled = false;
    var baseText = generateProject(base, opts).rsc;
    var bootstrapLines = [
      '',
      '# ===== WireGuard Road Warrior bootstrap — RouterOS v7 =====',
      '# Private Key توسط RouterOS ساخته می‌شود؛ آن را Export یا در ابزار وارد نکنید.',
      '/interface wireguard add name=' + p.interfaceName + ' listen-port=' + Number(p.listenPort) + ' mtu=1420 comment=' + q('WG-RW-' + p.interfaceName + '-IFACE'),
      '/ip address add address=' + p.tunnelAddress + ' interface=' + p.interfaceName + ' comment=' + q('WG-RW-' + p.interfaceName + '-ADDR'),
      '# Public Key سرور را پس از اجرا با دستور زیر بخوانید:',
      '# /interface wireguard print detail where name=' + p.interfaceName,
      '# سپس Public Key را در فیلد localPublicKey وارد و دوباره تولید کنید.'
    ];
    if (p.behindNat === true) {
      bootstrapLines.push('# NAT بالادست: UDP/' + Number(p.listenPort) + ' را به IP داخلی همین MikroTik هدایت کنید؛ External UDP port باید با Listen Port هماهنگ باشد.');
      bootstrapLines.push('# برای IP داخلی MikroTik، DHCP reservation یا IP ثابت در مودم بالادست تنظیم کنید.');
    }
    var bootstrap = baseText + bootstrapLines.join('\n') + '\n';
    var rwTag = 'WG-RW-' + p.interfaceName;
    var rollbackLines = [
      '# Rollback WireGuard Road Warrior — فقط روی همین روتر اجرا شود.',
      '/ip firewall filter remove [find where comment=' + q(rwTag + '-INPUT') + ']',
      '/ip firewall filter remove [find where comment=' + q(rwTag + '-INPUT-DROP') + ']',
      '/ip firewall filter remove [find where comment=' + q(rwTag + '-FWD-DROP-IN') + ']',
      '/ip firewall filter remove [find where comment=' + q(rwTag + '-FWD-DROP-OUT') + ']'
    ];
    peers.forEach(function (peer) {
      rollbackLines.push('/ip firewall filter remove [find where comment=' + q(rwTag + '-FWD-IN-' + peer.name) + ']');
      rollbackLines.push('/ip firewall filter remove [find where comment=' + q(rwTag + '-FWD-OUT-' + peer.name) + ']');
      allowed.forEach(function () {
        rollbackLines.push('/ip firewall nat remove [find where comment=' + q(rwTag + '-NAT-LOCAL-' + peer.name) + ']');
        rollbackLines.push('/ip firewall nat remove [find where comment=' + q(rwTag + '-NAT-REMOTE-' + peer.name) + ']');
      });
      rollbackLines.push('/interface wireguard peers remove [find where comment=' + q(rwTag + '-PEER-' + peer.name) + ']');
    });
    rollbackLines.push('/ip address remove [find where comment=' + q(rwTag + '-ADDR') + ']');
    rollbackLines.push('/interface wireguard remove [find where comment=' + q(rwTag + '-IFACE') + ']');
    var rollback = rollbackLines.join('\n') + '\n';
    if (!serverPublicKey) return { ok: true, stage: 'bootstrap', bootstrap: bootstrap, server: null, clients: [], rollback: rollback, message: 'Bootstrap آماده است؛ پس از ساخت Interface، Public Key سرور را از RouterOS بردارید و برای تولید نهایی وارد کنید.' };
    var lines = [
      '',
      '# ===== WireGuard Road Warrior Finalize — RouterOS v7 =====',
      '# Bootstrap قبلاً Interface و IP تونل را ساخته است؛ این فایل فقط Peer و قواعد دسترسی را اضافه می‌کند.',
      '# فقط Public Key کلاینت‌ها در این فایل است؛ هیچ Private Key یا PSK تولید/ذخیره نمی‌شود.',
      '/ip firewall filter add chain=input in-interface=' + wan + ' protocol=udp dst-port=' + Number(p.listenPort) + ' action=accept place-before=0 comment=' + q('WG-RW-' + p.interfaceName + '-INPUT')
    ];
    peers.forEach(function (peer) {
      lines.push('/interface wireguard peers add interface=' + p.interfaceName + ' public-key=' + q(peer.publicKey) + ' allowed-address=' + peer.address + ' comment=' + q('WG-RW-' + p.interfaceName + '-PEER-' + peer.name));
    });
    lines.push('/ip firewall filter add chain=input in-interface=' + p.interfaceName + ' action=drop place-before=0 comment=' + q(rwTag + '-INPUT-DROP'));
    // Because place-before=0 prepends rules, emit isolation drops before per-network allows.
    var rwForwardRules = [
      '/ip firewall filter add chain=forward in-interface=' + p.interfaceName + ' action=drop place-before=0 comment=' + q(rwTag + '-FWD-DROP-IN'),
      '/ip firewall filter add chain=forward out-interface=' + p.interfaceName + ' action=drop place-before=0 comment=' + q(rwTag + '-FWD-DROP-OUT')
    ];
    peers.forEach(function (peer) {
      allowed.forEach(function (network) {
        lines.push('/ip firewall nat add chain=srcnat src-address=' + network + ' dst-address=' + peer.address + ' action=accept place-before=0 comment=' + q('WG-RW-' + p.interfaceName + '-NAT-LOCAL-' + peer.name));
        lines.push('/ip firewall nat add chain=srcnat src-address=' + peer.address + ' dst-address=' + network + ' action=accept place-before=0 comment=' + q('WG-RW-' + p.interfaceName + '-NAT-REMOTE-' + peer.name));
        rwForwardRules.push('/ip firewall filter add chain=forward in-interface=' + p.interfaceName + ' src-address=' + peer.address + ' dst-address=' + network + ' action=accept place-before=0 comment=' + q('WG-RW-' + p.interfaceName + '-FWD-IN-' + peer.name));
        rwForwardRules.push('/ip firewall filter add chain=forward out-interface=' + p.interfaceName + ' src-address=' + network + ' dst-address=' + peer.address + ' action=accept place-before=0 comment=' + q('WG-RW-' + p.interfaceName + '-FWD-OUT-' + peer.name));
      });
    });
    rwForwardRules.forEach(function (rule) { lines.push(rule); });
    lines.push('# WireGuard به Interface List LAN اضافه نشده است؛ دسترسی مدیریتی روتر از VPN مجاز نیست.');
    lines.push('# برای لغو دسترسی هر دستگاه، فقط همان Peer را با Public Key خودش حذف کنید.');
    var clients = peers.map(function (peer) {
      var conf = [
        '[Interface]',
        '# در برنامه WireGuard دستگاه، ابتدا Generate keypair را بزنید؛ PrivateKey را فقط همان‌جا نگه دارید.',
        '# مقدار زیر را با Private Key تولیدشده در همان دستگاه جایگزین کنید؛ هرگز آن را در این ابزار وارد نکنید.',
        'PrivateKey = REPLACE_LOCALLY_WITH_DEVICE_PRIVATE_KEY',
        'Address = ' + peer.address,
        '',
        '[Peer]',
        'PublicKey = ' + serverPublicKey,
        'AllowedIPs = ' + allowed.join(', '),
        'Endpoint = ' + p.publicEndpointAddress + ':' + Number(p.listenPort),
        'PersistentKeepalive = 25'
      ];
      if (p.clientDns && validIPv4(p.clientDns)) conf.splice(5, 0, 'DNS = ' + p.clientDns);
      return {
        name: peer.name,
        address: peer.address,
        config: conf.join('\n') + '\n',
        revoke: '/interface wireguard peers remove [find where public-key=' + q(peer.publicKey) + ']'
      };
    });
    var server = lines.join('\n') + '\n';
    if (/private-key\s*=|preshared-key\s*=/i.test(server)) return fail('خروجی سرور نباید حاوی Private Key یا PSK باشد.');
    return { ok: true, stage: 'finalize', bootstrap: bootstrap, server: server, clients: clients, rollback: rollback, message: 'خروجی Split Tunnel آماده است؛ کلید خصوصی هر کلاینت باید فقط داخل همان برنامه WireGuard تولید و نگهداری شود.' };
  }

  /* ------------------------ خلاصه و اثر انتخاب‌ها ------------------------- */

  /**
   * خلاصه‌ی تنظیمات انتخاب‌شده — برای نمایش در پیش‌نمایش و خروجی.
   * خروجی: [{ group, items: [{label, value}] }]
   */
  function summarize(cfg) {
    var groups = [];
    function g(title) {
      var grp = { group: title, items: [] };
      groups.push(grp);
      return grp.items;
    }
    var items;

    items = g('پایه');
    items.push({ label: 'نسخه‌ی RouterOS', value: 'v' + cfg.routerosVersion });
    items.push({ label: 'سناریو', value: SCENARIO_TITLES[cfg.scenario] || cfg.scenario });
    if (cfg.identity) items.push({ label: 'نام روتر', value: cfg.identity });

    if (cfg.multiWan && cfg.multiWan.enabled === true) {
      items = g('اینترنت (Multi-WAN Failover)');
      (cfg.multiWan.connections || []).slice().sort(function (a, b) { return Number(a.priority) - Number(b.priority); }).forEach(function (wan) {
        items.push({ label: 'WAN ' + wan.priority + ' — ' + wan.name, value: wan.type.toUpperCase() + ' / ' + wan.interface + ' / Probe: ' + wan.checkTarget });
      });
      items.push({ label: 'بازگشت به خط اصلی', value: 'خودکار پس از بازیابی مسیر با اولویت بالاتر' });
    } else if (cfg.wan) {
      items = g('اینترنت (WAN)');
      items.push({ label: 'پورت فیزیکی', value: cfg.wan.interface });
      items.push({ label: 'نام اینترفیس', value: cfg.wan.name });
      items.push({ label: 'نوع اتصال', value: cfg.wan.type === 'dhcp' ? 'دریافت خودکار (DHCP)' : cfg.wan.type === 'pppoe' ? 'PPPoE' : 'ایستا (Static)' });
      if (cfg.wan.type === 'pppoe') {
        items.push({ label: 'نام کاربری PPPoE', value: cfg.wan.pppoeUser || '—' });
        items.push({ label: 'رمز PPPoE', value: 'وارد نشده — خودتان در روتر تنظیم می‌کنید' });
      }
      if (cfg.wan.type === 'static') {
        items.push({ label: 'آدرس IP اینترنت', value: cfg.wan.ip });
        items.push({ label: 'دروازه‌ی اینترنت', value: cfg.wan.gateway });
      }
    }

    if (cfg.scenario === 'basic' || cfg.scenario === 'beginner') {
      var lan = cfg.lan || {};
      items = g('شبکه‌ی داخلی (LAN)');
      items.push({ label: 'نام بریج', value: lan.name });
      items.push({ label: 'پورت‌های داخلی', value: (lan.ports || []).join('، ') });
      items.push({ label: 'آدرس IP روتر', value: lan.ip });
      items.push({ label: 'DHCP', value: lan.dhcpEnabled ? ('فعال — رنج ' + lan.dhcpStart + ' تا ' + lan.dhcpEnd + '، اجاره ' + (lan.lease || '1d')) : 'غیرفعال' });
    }

    if (cfg.scenario === 'vlan' || cfg.scenario === 'vlan-guest') {
      items = g('VLAN و پورت‌ها');
      items.push({ label: 'نام بریج', value: cfg.bridge && cfg.bridge.name });
      (cfg.vlans || []).forEach(function (v) {
        items.push({
          label: 'VLAN ' + v.id + ' «' + v.name + '»',
          value: v.subnet + ' — رنج DHCP: ' + (v.dhcpEnabled ? (v.dhcpStart + ' تا ' + v.dhcpEnd) : 'غیرفعال'),
        });
      });
      (cfg.ports || []).forEach(function (p) {
        var role = p.isTrunk ? 'ترانک' : (p.isAccess ? 'دسترسی' : '—');
        var det = [];
        if (p.tagged && p.tagged.length) det.push('tagged: ' + p.tagged.join(','));
        if (p.untagged !== null && p.untagged !== undefined) det.push('untagged: ' + p.untagged);
        items.push({ label: 'پورت ' + p.interface, value: role + (det.length ? ' (' + det.join(' / ') + ')' : '') });
      });
      items.push({ label: 'VLAN Filtering', value: 'فعال (در انتهای پیکربندی)' });
    }

    var cameraNetwork = (cfg.vlans || []).filter(function (v) { return v && v.name === 'cameras'; })[0];
    if (cameraNetwork) {
      items = g('شبکه دوربین‌ها');
      items.push({ label: 'دسترسی شبکه', value: 'از شبکه کارکنان و مهمان جدا؛ ارتباط به سایر شبکه‌های داخلی مسدود است.' });
      var nvr = String(cfg.lan && cfg.lan.networkPlan && cfg.lan.networkPlan.nvrIp || '').trim();
      items.push({ label: 'دستگاه ضبط (NVR)', value: nvr ? ('فقط این IP از شبکه کارکنان مجاز است: ' + nvr) : 'IP مشخص نشده؛ دسترسی کارکنان به دوربین‌ها مسدود است.' });
    }

    if ((cfg.scenario === 'vlan-guest' || (cfg.features && cfg.features.guest)) && cfg.guest) {
      items = g('شبکه‌ی مهمان');
      items.push({ label: 'VLAN مهمان', value: String(cfg.guest.vlanId) });
      items.push({ label: 'دسترسی', value: 'فقط اینترنت (عدم دسترسی به شبکه‌ی داخلی)' });
    }

    if ((cfg.scenario === 'hotspot' || (cfg.features && cfg.features.hotspot)) && cfg.hotspot) {
      var h = cfg.hotspot;
      items = g('هات‌اسپات');
      items.push({ label: 'اینترفیس', value: h.interface });
      items.push({ label: 'شبکه', value: h.network + ' — دروازه: ' + h.gateway });
      items.push({ label: 'استخر آدرس', value: h.poolStart + ' تا ' + h.poolEnd });
      items.push({ label: 'نام ورود (DNS)', value: h.dnsName });
      items.push({ label: 'کاربران', value: (h.users || []).map(function (u) { return u.name + (u.rateLimit ? ' (' + u.rateLimit + ')' : ''); }).join('، ') || '—' });
    }

    var ex = cfg.extras || {};
    if (ex.portForward && ex.portForward.enabled) {
      items = g('پورت فوروارد');
      (ex.portForward.rules || []).forEach(function (r) {
        items.push({
          label: r.name || 'قاعده',
          value: (r.protocol === 'tcp,udp' ? 'tcp+udp' : r.protocol) + ' :' + r.dstPort + ' ← ' + r.toIp + ':' + (r.toPort || r.dstPort),
        });
      });
    }
    if (ex.security && ex.security.enabled) {
      items = g('امنیت');
      items.push({ label: 'بسته‌ی امنیت پایه', value: 'فعال — دسترسی مدیریتی فقط از LAN' + (ex.security.allowIcmp !== false ? ' + پینگ از اینترنت' : '') });
    }
    if (ex.bandwidth && ex.bandwidth.enabled) {
      items = g('محدودسازی سرعت');
      items.push({ label: 'حالت', value: ex.bandwidth.mode === 'pcq' ? 'عادلانه (PCQ)' : 'ساده' });
      items.push({ label: 'سقف کل (آپلود/دانلود)', value: ex.bandwidth.upRate + ' / ' + ex.bandwidth.downRate });
      if (ex.bandwidth.mode === 'pcq') {
        items.push({ label: 'سقف هر کاربر (آپلود/دانلود)', value: ex.bandwidth.perUserUp + ' / ' + ex.bandwidth.perUserDown });
      }
    }

    items = g('خدمات مشترک');
    items.push({ label: 'DNS', value: (cfg.dns && cfg.dns.servers) || 'از WAN دریافت می‌شود' });
    items.push({ label: 'NAT (masquerade)', value: (cfg.nat && cfg.nat.masquerade === false) ? 'غیرفعال' : 'فعال' });

    return groups;
  }

  /**
   * فهرست «هر انتخاب چه تغییری ایجاد می‌کند» برای پیش‌نمایش.
   * خروجی: [{ choice, effect }]
   */
  function buildEffects(cfg) {
    var eff = [];
    eff.push({ choice: 'نسخه‌ی RouterOS v' + cfg.routerosVersion, effect: 'توضیحات و هشدارهای نسخه‌محور به خروجی اضافه می‌شود؛ دستورهای اصلی برای هر دو نسخه یکسان‌اند.' });
    if (cfg.identity) eff.push({ choice: 'نام روتر: ' + cfg.identity, effect: 'دستور /system identity set name=... اضافه می‌شود.' });
    if (cfg.multiWan && cfg.multiWan.enabled === true) {
      eff.push({ choice: 'Multi-WAN Failover با ' + cfg.multiWan.connections.length + ' اتصال', effect: 'برای هر خط مسیر بررسی مستقل ساخته می‌شود؛ مسیر با اولویت کمتر فعال می‌ماند و پس از بازیابی دوباره ترجیح داده می‌شود.' });
    } else if (cfg.wan) {
      eff.push({ choice: 'WAN روی ' + cfg.wan.interface + ' با نام ' + cfg.wan.name, effect: 'تغییر نام اینترفیس و راه‌اندازی درگاه اینترنت اضافه می‌شود.' });
      eff.push({
        choice: 'نوع اتصال اینترنت: ' + (cfg.wan.type === 'dhcp' ? 'خودکار (DHCP)' : cfg.wan.type === 'pppoe' ? 'PPPoE' : 'ایستا'),
        effect: cfg.wan.type === 'dhcp'
          ? 'دستور /ip dhcp-client برای دریافت IP از اپراتور اضافه می‌شود.'
          : cfg.wan.type === 'pppoe'
            ? 'اینترفیس pppoe-out1 با نام کاربری شما ساخته می‌شود؛ رمز را خودتان در WinBox تنظیم می‌کنید (این ابزار رمز نمی‌گیرد).'
            : 'آدرس IP ایستا و مسیر پیش‌فرض (0.0.0.0/0) اضافه می‌شود.',
      });
    }
    if (cfg.scenario === 'basic' || cfg.scenario === 'beginner') {
      eff.push({ choice: 'بریج داخلی ' + cfg.lan.name + ' با پورت‌های ' + (cfg.lan.ports || []).join('، '), effect: 'اینترفیس بریج ساخته شده و پورت‌های انتخابی عضو آن می‌شوند.' });
      eff.push({ choice: 'آدرس داخلی ' + cfg.lan.ip, effect: 'روی بریج تنظیم می‌شود و درگاه (gateway) کلاینت‌ها خواهد بود.' });
      if (cfg.lan.dhcpEnabled) {
        eff.push({ choice: 'DHCP: ' + cfg.lan.dhcpStart + ' تا ' + cfg.lan.dhcpEnd, effect: 'استخر آدرس، سرور DHCP و شبکه‌ی DHCP ساخته می‌شود؛ IP روتر داخل رنج نیست.' });
      } else {
        eff.push({ choice: 'DHCP غیرفعال', effect: 'فقط آدرس IP ساخته می‌شود؛ کلاینت‌ها باید دستی تنظیم شوند.' });
      }
    }
    if (cfg.scenario === 'vlan' || cfg.scenario === 'vlan-guest') {
      (cfg.vlans || []).forEach(function (v) {
        eff.push({ choice: 'VLAN ' + v.id + ' «' + v.name + '» روی ' + v.subnet, effect: 'اینترفیس VLAN، آدرس IP، استخر و سرور DHCP آن ساخته می‌شود.' });
      });
      (cfg.ports || []).forEach(function (p) {
        if (p.isTrunk) eff.push({ choice: 'پورت ' + p.interface + ' به‌عنوان Trunk', effect: 'فقط فریم‌های تگ‌دار VLANهای ' + (p.tagged || []).join('، ') + ' از آن رد می‌شود.' });
        if (p.isAccess) eff.push({ choice: 'پورت ' + p.interface + ' به‌عنوان دسترسی VLAN ' + p.untagged, effect: 'ترافیک بدون تگ این پورت به VLAN ' + p.untagged + ' می‌رود (PVID).' });
      });
      eff.push({ choice: 'VLAN Filtering روی بریج ' + cfg.bridge.name, effect: 'جدول VLAN بریج ساخته شده و در انتها vlan-filtering=yes می‌شود تا ارتباط قطع نشود.' });
    }
    if (cfg.scenario === 'vlan-guest' || (cfg.features && cfg.features.guest)) {
      eff.push({ choice: 'شبکه‌ی مهمان روی VLAN ' + cfg.guest.vlanId, effect: 'قواعد فایروال جداسازی اضافه می‌شود: مهمان فقط اینترنت دارد و به LAN دسترسی ندارد.' });
    }
    if (cfg.scenario === 'hotspot' || (cfg.features && cfg.features.hotspot)) {
      eff.push({ choice: 'هات‌اسپات روی ' + cfg.hotspot.interface + ' (' + cfg.hotspot.network + ')', effect: 'پروفایل، سرور هات‌اسپات، استخر IP، DHCP و کاربران ساخته می‌شوند.' });
      eff.push({ choice: 'کاربران بدون رمز عبور', effect: 'طبق سیاست امنیتی، ابزار رمز تولید نمی‌کند؛ پیش از استفاده باید رمز تعیین کنید.' });
    }
    var ex = cfg.extras || {};
    if (ex.portForward && ex.portForward.enabled && ex.portForward.rules && ex.portForward.rules.length) {
      eff.push({
        choice: 'پورت فوروارد: ' + ex.portForward.rules.length + ' قاعده',
        effect: 'قاعده‌های dstnat برای دسترسی از اینترنت به سرویس‌های داخلی ساخته می‌شود (معمولاً نیازمند IP عمومی ثابت و رعایت امنیت).',
      });
    }
    if (ex.security && ex.security.enabled) {
      eff.push({
        choice: 'بسته‌ی امنیت پایه',
        effect: 'فایروال ورودی: اتصالات برقرار پذیرفته، دسترسی مدیریتی فقط از LAN مجاز و دسترسی از WAN بسته می‌شود — اگر از سمت مودم وصل می‌شوید، هشدار قفل‌شدگی را جدی بگیرید.',
      });
    }
    if (ex.bandwidth && ex.bandwidth.enabled) {
      eff.push({
        choice: 'محدودسازی سرعت (' + (ex.bandwidth.mode === 'pcq' ? 'عادلانه PCQ' : 'ساده') + ') — سقف ' + ex.bandwidth.upRate + '/' + ex.bandwidth.downRate,
        effect: ex.bandwidth.mode === 'pcq'
          ? 'Queue با تقسیم عادلانه ساخته می‌شود؛ هر کاربر تا سقف خودش استفاده می‌کند. توجه: fasttrack مانع اعمال Queue می‌شود.'
          : 'یک سقف کلی برای هر شبکه ساخته می‌شود. توجه: fasttrack مانع اعمال Queue می‌شود.',
      });
    }
    eff.push({ choice: 'DNS: ' + ((cfg.dns && cfg.dns.servers) || 'خودکار از WAN'), effect: 'تنظیم /ip dns اضافه می‌شود و در صورت فعال بودن، روتر DNS کلاینت‌ها را پاسخ می‌دهد.' });
    if (cfg.system && cfg.system.ntp && cfg.system.ntp.enabled) eff.push({ choice: 'همگام‌سازی ساعت NTP', effect: 'کلاینت NTP متناسب با نسخه RouterOS فعال می‌شود.' });
    if (cfg.system && cfg.system.adminUser && cfg.system.adminUser.enabled) eff.push({ choice: 'کاربر مدیریتی ' + cfg.system.adminUser.name, effect: 'حساب با دسترسی کامل اما غیرفعال ساخته می‌شود؛ پس از تعیین رمز قوی فعالش کنید.' });
    eff.push({ choice: 'NAT masquerade: ' + ((cfg.nat && cfg.nat.masquerade === false) ? 'غیرفعال' : 'فعال'), effect: (cfg.nat && cfg.nat.masquerade === false) ? 'قاعده‌ی NAT ساخته نمی‌شود.' : 'قاعده‌ی srcnat/masquerade برای خروج به اینترنت اضافه می‌شود.' });
    return eff;
  }

  return {
    SCENARIO_TITLES: SCENARIO_TITLES,
    generateProject: generateProject,
    generateWireGuardSiteToSitePair: generateWireGuardSiteToSitePair,
    generateWireGuardRoadWarrior: generateWireGuardRoadWarrior,
    buildSections: buildSections,
    summarize: summarize,
    buildEffects: buildEffects,
  };
});
