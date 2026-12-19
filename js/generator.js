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
    var allow = cfg.dns && cfg.dns.allowRemote === false ? 'no' : 'yes';
    if (servers) {
      out.push('/ip dns set servers=' + servers + ' allow-remote-requests=' + allow);
    } else {
      out.push('/ip dns set allow-remote-requests=' + allow + ' comment=' + q('DNS از WAN دریافت می‌شود'));
    }
    return out;
  }

  function natSection(cfg, extraSrc) {
    var out = [];
    out.push('# --- NAT (دسترسی به اینترنت) ---');
    out.push('# masquerade آدرس شبکه‌ی داخلی را برای خروج به اینترنت ترجمه می‌کند (در هر دو نسخه یکسان).');
    if (cfg.nat && cfg.nat.masquerade === false) {
      out.push('# NAT غیرفعال شده است؛ بدون NAT دسترسی به اینترنت ممکن نیست مگر مسیریابی دستی.');
    } else if (extraSrc) {
      out.push('/ip firewall nat add chain=srcnat src-address=' + extraSrc + ' action=masquerade comment=' + q('NAT شبکه داخلی'));
    } else {
      out.push('/ip firewall nat add chain=srcnat out-interface=' + outIface(cfg) + ' action=masquerade comment=' + q('NAT: اینترنت برای شبکه داخلی'));
    }
    return out;
  }

  function ifaceListSection(cfg, lanIfaces, guestIfaces) {
    var out = [];
    out.push('# --- فهرست اینترفیس‌ها ---');
    out.push('# اگر فهرست WAN یا LAN از قبل وجود داشته باشد، خطای تکراری‌بودن ممکن است نمایش داده شود؛ اعضا را بررسی کنید.');
    out.push('/interface list add name=WAN');
    out.push('/interface list add name=LAN');
    if (guestIfaces && guestIfaces.length) out.push('/interface list add name=GUEST');
    out.push('/interface list member add list=WAN interface=' + outIface(cfg));
    lanIfaces.forEach(function (i) {
      out.push('/interface list member add list=LAN interface=' + i);
    });
    (guestIfaces || []).forEach(function (i) {
      out.push('/interface list member add list=GUEST interface=' + i);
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
    sections.push({ title: 'اینترفیس WAN', lines: wanSection(cfg) });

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
    sections.push({ title: 'اینترفیس WAN', lines: wanSection(cfg) });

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
    b.push('/interface bridge set ' + bridgeName + ' vlan-filtering=yes');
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
    var lanIfaces = vlans.filter(function (vn) {
      if (withGuest && Number(vn.id) === Number(cfg.guest && cfg.guest.vlanId)) {
        guestIfaces.push('vlan' + vn.id + '-' + vn.name);
        return false;
      }
      return true;
    }).map(function (vn) { return 'vlan' + vn.id + '-' + vn.name; });
    sections.push({ title: 'فهرست اینترفیس‌ها', lines: ifaceListSection(cfg, lanIfaces, guestIfaces) });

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
      fr.push('/ip firewall filter add chain=forward in-interface=' + guestIf + ' out-interface=' + outIface(cfg) + ' action=accept place-before=[find where comment="mikrotik-config:guest-forward-anchor"] comment=' + q('مهمان: اجازه‌ی دسترسی به اینترنت'));
      fr.push('/ip firewall filter add chain=forward in-interface=' + guestIf + ' action=drop place-before=[find where comment="mikrotik-config:guest-forward-anchor"] comment=' + q('مهمان: مسدودسازی سایر مقصدها'));
      fr.push('/ip firewall filter remove [find where comment="mikrotik-config:guest-forward-anchor"]');
      fr.push('# شبکه مهمان از فهرست LAN جداست؛ در بسته امنیتی فقط DHCP و DNS (در صورت فعال بودن DNS روتر) مجاز می‌شوند.');
      sections.push({ title: 'شبکه‌ی مهمان', lines: fr });
    }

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
    sections.push({ title: 'اینترفیس WAN', lines: wanSection(cfg) });

    var core = [];
    core.push('# --- زیرساخت هات‌اسپات (بر اساس خروجی /ip hotspot setup) ---');
    core.push('# این بخش معادل دستی «Setup Wizard» هات‌اسپات است؛ در هر دو نسخه یکسان.');
    core.push('/ip address add address=' + h.gateway + '/' + (netCidr ? netCidr.prefix : 24) + ' interface=' + h.interface + ' comment=' + q('دروازه‌ی هات‌اسپات'));
    core.push('/ip pool add name=hs-pool ranges=' + h.poolStart + '-' + h.poolEnd);
    core.push('/ip dhcp-server network add address=' + (netCidr ? netCidr.network + '/' + netCidr.prefix : h.network) + ' gateway=' + h.gateway + ' dns-server=' + h.gateway);
    core.push('/ip dhcp-server add name=hs-dhcp address-pool=hs-pool interface=' + h.interface + ' lease-time=' + (h.lease || '1h') + ' disabled=no');
    sections.push({ title: 'آدرس IP، استخر و DHCP هات‌اسپات', lines: core });

    var prof = [];
    prof.push('# --- پروفایل و سرور هات‌اسپات ---');
    prof.push('# dns-name آدرس صفحه‌ی ورود (captive portal) است.');
    prof.push('/ip hotspot profile add name=' + h.profileName + ' hotspot-address=' + h.gateway + ' dns-name=' + q(h.dnsName || 'login.local') + ' html-directory=hotspot login-by=http-chap,cookie http-cookie-lifetime=3d');
    prof.push('/ip hotspot add name=' + h.serverName + ' interface=' + h.interface + ' address-pool=hs-pool profile=' + h.profileName + ' idle-timeout=' + (h.idleTimeout || '5m') + ' addresses-per-mac=' + (h.addressesPerMac || 2) + ' disabled=no');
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
    } else if (cfg.scenario === 'hotspot') {
      var ch = require_cidr(cfg.hotspot.network);
      if (ch) targets.push({ name: 'hotspot', cidr: ch.network + '/' + ch.prefix, label: 'هات‌اسپات' });
    }
    return targets;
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
      l.push('#  * Hairpin NAT (دسترسی از LAN به سرویس با IP عمومی) در این نسخه ساخته نمی‌شود؛ از IP داخلی یا VPN استفاده کنید.');
      l.push('# این دستورها در هر دو نسخه‌ی v6 و v7 یکسان‌اند.');
      pf.rules.forEach(function (r) {
        var protos = (r.protocol === 'tcp,udp' || r.protocol === 'both') ? ['tcp', 'udp'] : [r.protocol];
        protos.forEach(function (pr) {
          l.push('/ip firewall nat add chain=dstnat protocol=' + pr + ' dst-address-type=local dst-port=' + r.dstPort +
            ' in-interface=' + outIface(cfg) + ' action=dst-nat to-addresses=' + r.toIp +
            ' to-ports=' + (r.toPort || r.dstPort) + ' comment=' + q('فوروارد ' + (r.name || 'سرویس داخلی')));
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
      s.push('# این بسته فقط IPv4 را پوشش می‌دهد؛ در صورت فعال بودن IPv6، فایروال IPv6 را جداگانه تنظیم کنید.');
      s.push(':local inputRules [/ip firewall filter find where chain=input]');
      s.push(':if ([:len $inputRules] > 0) do={ /ip firewall filter add chain=input action=accept disabled=yes comment="mikrotik-config:input-anchor" place-before=[:pick $inputRules 0] } else={ /ip firewall filter add chain=input action=accept disabled=yes comment="mikrotik-config:input-anchor" }');
      if (cfg.scenario === 'vlan-guest' && cfg.guest) {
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
      s.push('/ip firewall filter add chain=input connection-state=established,related,untracked action=accept place-before=[find where comment="mikrotik-config:input-anchor"] comment=' + q('امنیت: اجازه اتصالات برقرار و مرتبط'));
      s.push('/ip firewall filter add chain=input connection-state=invalid action=drop place-before=[find where comment="mikrotik-config:input-anchor"] comment=' + q('امنیت: حذف بسته‌های نامعتبر'));
      s.push('/ip firewall filter add chain=input in-interface-list=LAN action=accept place-before=[find where comment="mikrotik-config:input-anchor"] comment=' + q('امنیت: اجازه دسترسی از شبکه داخلی'));
      if (sec.allowIcmp !== false) {
        s.push('/ip firewall filter add chain=input in-interface-list=WAN protocol=icmp action=accept place-before=[find where comment="mikrotik-config:input-anchor"] comment=' + q('امنیت: اجازه پینگ IPv4 از اینترنت'));
      }
      s.push('/ip firewall filter add chain=input action=drop place-before=[find where comment="mikrotik-config:input-anchor"] comment=' + q('امنیت: مسدودسازی سایر دسترسی‌ها به روتر'));
      s.push('/ip firewall filter remove [find where comment="mikrotik-config:input-anchor"]');
      out.push({ title: 'بسته‌ی امنیت پایه IPv4', lines: s });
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

  function buildSections(cfg) {
    var sections;
    switch (cfg.scenario) {
      case 'basic':
      case 'beginner':
        sections = buildBasic(cfg);
        break;
      case 'vlan':
        sections = buildVlan(cfg, false);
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
    // امکانات افزوده، پیش از «یادآوری ایمنی» (آخرین بخش) درج می‌شوند
    var extras = buildExtras(cfg);
    if (extras.length) {
      sections.splice(sections.length - 1, 0, ...extras);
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

    if (cfg.wan) {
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

    if (cfg.scenario === 'vlan-guest' && cfg.guest) {
      items = g('شبکه‌ی مهمان');
      items.push({ label: 'VLAN مهمان', value: String(cfg.guest.vlanId) });
      items.push({ label: 'دسترسی', value: 'فقط اینترنت (عدم دسترسی به شبکه‌ی داخلی)' });
    }

    if (cfg.scenario === 'hotspot' && cfg.hotspot) {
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
    if (cfg.wan) {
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
    if (cfg.scenario === 'vlan-guest') {
      eff.push({ choice: 'شبکه‌ی مهمان روی VLAN ' + cfg.guest.vlanId, effect: 'قواعد فایروال جداسازی اضافه می‌شود: مهمان فقط اینترنت دارد و به LAN دسترسی ندارد.' });
    }
    if (cfg.scenario === 'hotspot') {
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
    eff.push({ choice: 'NAT masquerade: ' + ((cfg.nat && cfg.nat.masquerade === false) ? 'غیرفعال' : 'فعال'), effect: (cfg.nat && cfg.nat.masquerade === false) ? 'قاعده‌ی NAT ساخته نمی‌شود.' : 'قاعده‌ی srcnat/masquerade برای خروج به اینترنت اضافه می‌شود.' });
    return eff;
  }

  return {
    SCENARIO_TITLES: SCENARIO_TITLES,
    generateProject: generateProject,
    buildSections: buildSections,
    summarize: summarize,
    buildEffects: buildEffects,
  };
});
).replace(/[\r\n]/g, ' ');
    return '"' + s + '"';
  }

  function verNote(v, fa6, fa7) {
    return '# [تفاوت نسخه] ' + (v === '6' ? fa6 : fa7);
  }

  /** اینترفیس خروجی به اینترنت — برای PPPoE اینترفیس pppoe است نه پورت فیزیکی */
  function outIface(cfg) {
    return cfg.wan && cfg.wan.type === 'pppoe' ? 'pppoe-out1' : cfg.wan.name;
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
    var servers = String((cfg.dns && cfg.dns.servers) || '').trim().replace(/\s+/g, '');
    var allow = cfg.dns && cfg.dns.allowRemote === false ? 'no' : 'yes';
    if (servers) {
      out.push('/ip dns set servers=' + servers + ' allow-remote-requests=' + allow);
    } else {
      out.push('/ip dns set allow-remote-requests=' + allow + ' comment=' + q('DNS از WAN دریافت می‌شود'));
    }
    return out;
  }

  function natSection(cfg, extraSrc) {
    var out = [];
    out.push('# --- NAT (دسترسی به اینترنت) ---');
    out.push('# masquerade آدرس شبکه‌ی داخلی را برای خروج به اینترنت ترجمه می‌کند (در هر دو نسخه یکسان).');
    if (cfg.nat && cfg.nat.masquerade === false) {
      out.push('# NAT غیرفعال شده است؛ بدون NAT دسترسی به اینترنت ممکن نیست مگر مسیریابی دستی.');
    } else if (extraSrc) {
      out.push('/ip firewall nat add chain=srcnat src-address=' + extraSrc + ' action=masquerade comment=' + q('NAT شبکه داخلی'));
    } else {
      out.push('/ip firewall nat add chain=srcnat out-interface=' + outIface(cfg) + ' action=masquerade comment=' + q('NAT: اینترنت برای شبکه داخلی'));
    }
    return out;
  }

  function ifaceListSection(cfg, lanIfaces, guestIfaces) {
    var out = [];
    out.push('# --- فهرست اینترفیس‌ها ---');
    out.push('# اگر فهرست WAN یا LAN از قبل وجود داشته باشد، خطای تکراری‌بودن ممکن است نمایش داده شود؛ اعضا را بررسی کنید.');
    out.push('/interface list add name=WAN');
    out.push('/interface list add name=LAN');
    if (guestIfaces && guestIfaces.length) out.push('/interface list add name=GUEST');
    out.push('/interface list member add list=WAN interface=' + outIface(cfg));
    lanIfaces.forEach(function (i) {
      out.push('/interface list member add list=LAN interface=' + i);
    });
    (guestIfaces || []).forEach(function (i) {
      out.push('/interface list member add list=GUEST interface=' + i);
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
    sections.push({ title: 'اینترفیس WAN', lines: wanSection(cfg) });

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
    sections.push({ title: 'اینترفیس WAN', lines: wanSection(cfg) });

    // بریج و پورت‌ها
    var b = [];
    b.push('# --- بریج و پورت‌ها (VLAN Filtering) ---');
    b.push('# vlan-filtering ابتدا خاموش است و فقط در انتهای این بخش روشن می‌شود تا ارتباط شما قطع نشود.');
    b.push('/interface bridge add name=' + bridgeName + ' vlan-filtering=no protocol-mode=rstp comment=' + q('بریج VLAN آگاه'));
    ports.forEach(function (p) {
      if (!p.isTrunk && !p.isAccess && (!p.tagged || p.tagged.length === 0) && (p.untagged === null || p.untagged === undefined)) return;
      if (p.isTrunk) {
        b.push('/interface bridge port add bridge=' + bridgeName + ' interface=' + p.interface +
          ' frame-types=admit-only-vlan-tagged ingress-filtering=yes comment=' + q('ترانک (فقط تگ‌دار)'));
      } else if (p.isAccess) {
        b.push('/interface bridge port add bridge=' + bridgeName + ' interface=' + p.interface +
          ' pvid=' + p.untagged + ' frame-types=admit-only-vlan-untagged-and-priority-tagged ingress-filtering=yes comment=' +
          q('دسترسی (untagged) به VLAN ' + p.untagged));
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
    b.push('/interface bridge set ' + bridgeName + ' vlan-filtering=yes');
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
    var lanIfaces = vlans.filter(function (vn) {
      if (withGuest && Number(vn.id) === Number(cfg.guest && cfg.guest.vlanId)) {
        guestIfaces.push('vlan' + vn.id + '-' + vn.name);
        return false;
      }
      return true;
    }).map(function (vn) { return 'vlan' + vn.id + '-' + vn.name; });
    sections.push({ title: 'فهرست اینترفیس‌ها', lines: ifaceListSection(cfg, lanIfaces, guestIfaces) });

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
      fr.push('/ip firewall filter add chain=forward in-interface=' + guestIf + ' out-interface=' + outIface(cfg) + ' action=accept place-before=[find where comment="mikrotik-config:guest-forward-anchor"] comment=' + q('مهمان: اجازه‌ی دسترسی به اینترنت'));
      fr.push('/ip firewall filter add chain=forward in-interface=' + guestIf + ' action=drop place-before=[find where comment="mikrotik-config:guest-forward-anchor"] comment=' + q('مهمان: مسدودسازی سایر مقصدها'));
      fr.push('/ip firewall filter remove [find where comment="mikrotik-config:guest-forward-anchor"]');
      fr.push('# شبکه مهمان از فهرست LAN جداست؛ در بسته امنیتی فقط DHCP و DNS (در صورت فعال بودن DNS روتر) مجاز می‌شوند.');
      sections.push({ title: 'شبکه‌ی مهمان', lines: fr });
    }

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
    sections.push({ title: 'اینترفیس WAN', lines: wanSection(cfg) });

    var core = [];
    core.push('# --- زیرساخت هات‌اسپات (بر اساس خروجی /ip hotspot setup) ---');
    core.push('# این بخش معادل دستی «Setup Wizard» هات‌اسپات است؛ در هر دو نسخه یکسان.');
    core.push('/ip address add address=' + h.gateway + '/' + (netCidr ? netCidr.prefix : 24) + ' interface=' + h.interface + ' comment=' + q('دروازه‌ی هات‌اسپات'));
    core.push('/ip pool add name=hs-pool ranges=' + h.poolStart + '-' + h.poolEnd);
    core.push('/ip dhcp-server network add address=' + (netCidr ? netCidr.network + '/' + netCidr.prefix : h.network) + ' gateway=' + h.gateway + ' dns-server=' + h.gateway);
    core.push('/ip dhcp-server add name=hs-dhcp address-pool=hs-pool interface=' + h.interface + ' lease-time=' + (h.lease || '1h') + ' disabled=no');
    sections.push({ title: 'آدرس IP، استخر و DHCP هات‌اسپات', lines: core });

    var prof = [];
    prof.push('# --- پروفایل و سرور هات‌اسپات ---');
    prof.push('# dns-name آدرس صفحه‌ی ورود (captive portal) است.');
    prof.push('/ip hotspot profile add name=' + h.profileName + ' hotspot-address=' + h.gateway + ' dns-name=' + q(h.dnsName || 'login.local') + ' html-directory=hotspot login-by=http-chap,cookie http-cookie-lifetime=3d');
    prof.push('/ip hotspot add name=' + h.serverName + ' interface=' + h.interface + ' address-pool=hs-pool profile=' + h.profileName + ' idle-timeout=' + (h.idleTimeout || '5m') + ' addresses-per-mac=' + (h.addressesPerMac || 2) + ' disabled=no');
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
    } else if (cfg.scenario === 'hotspot') {
      var ch = require_cidr(cfg.hotspot.network);
      if (ch) targets.push({ name: 'hotspot', cidr: ch.network + '/' + ch.prefix, label: 'هات‌اسپات' });
    }
    return targets;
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
      l.push('# این دستورها در هر دو نسخه‌ی v6 و v7 یکسان‌اند.');
      pf.rules.forEach(function (r) {
        var protos = (r.protocol === 'tcp,udp' || r.protocol === 'both') ? ['tcp', 'udp'] : [r.protocol];
        protos.forEach(function (pr) {
          l.push('/ip firewall nat add chain=dstnat protocol=' + pr + ' dst-port=' + r.dstPort +
            ' in-interface=' + outIface(cfg) + ' action=dst-nat to-addresses=' + r.toIp +
            ' to-ports=' + (r.toPort || r.dstPort) + ' comment=' + q('فوروارد ' + (r.name || 'سرویس داخلی')));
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
      s.push('# این بسته فقط IPv4 را پوشش می‌دهد؛ در صورت فعال بودن IPv6، فایروال IPv6 را جداگانه تنظیم کنید.');
      s.push(':local inputRules [/ip firewall filter find where chain=input]');
      s.push(':if ([:len $inputRules] > 0) do={ /ip firewall filter add chain=input action=accept disabled=yes comment="mikrotik-config:input-anchor" place-before=[:pick $inputRules 0] } else={ /ip firewall filter add chain=input action=accept disabled=yes comment="mikrotik-config:input-anchor" }');
      if (cfg.scenario === 'vlan-guest' && cfg.guest) {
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
      s.push('/ip firewall filter add chain=input connection-state=established,related,untracked action=accept place-before=[find where comment="mikrotik-config:input-anchor"] comment=' + q('امنیت: اجازه اتصالات برقرار و مرتبط'));
      s.push('/ip firewall filter add chain=input connection-state=invalid action=drop place-before=[find where comment="mikrotik-config:input-anchor"] comment=' + q('امنیت: حذف بسته‌های نامعتبر'));
      s.push('/ip firewall filter add chain=input in-interface-list=LAN action=accept place-before=[find where comment="mikrotik-config:input-anchor"] comment=' + q('امنیت: اجازه دسترسی از شبکه داخلی'));
      if (sec.allowIcmp !== false) {
        s.push('/ip firewall filter add chain=input in-interface-list=WAN protocol=icmp action=accept place-before=[find where comment="mikrotik-config:input-anchor"] comment=' + q('امنیت: اجازه پینگ IPv4 از اینترنت'));
      }
      s.push('/ip firewall filter add chain=input action=drop place-before=[find where comment="mikrotik-config:input-anchor"] comment=' + q('امنیت: مسدودسازی سایر دسترسی‌ها به روتر'));
      s.push('/ip firewall filter remove [find where comment="mikrotik-config:input-anchor"]');
      out.push({ title: 'بسته‌ی امنیت پایه IPv4', lines: s });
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

  function buildSections(cfg) {
    var sections;
    switch (cfg.scenario) {
      case 'basic':
      case 'beginner':
        sections = buildBasic(cfg);
        break;
      case 'vlan':
        sections = buildVlan(cfg, false);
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
    // امکانات افزوده، پیش از «یادآوری ایمنی» (آخرین بخش) درج می‌شوند
    var extras = buildExtras(cfg);
    if (extras.length) {
      sections.splice(sections.length - 1, 0, ...extras);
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

    if (cfg.wan) {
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

    if (cfg.scenario === 'vlan-guest' && cfg.guest) {
      items = g('شبکه‌ی مهمان');
      items.push({ label: 'VLAN مهمان', value: String(cfg.guest.vlanId) });
      items.push({ label: 'دسترسی', value: 'فقط اینترنت (عدم دسترسی به شبکه‌ی داخلی)' });
    }

    if (cfg.scenario === 'hotspot' && cfg.hotspot) {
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
    if (cfg.wan) {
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
    if (cfg.scenario === 'vlan-guest') {
      eff.push({ choice: 'شبکه‌ی مهمان روی VLAN ' + cfg.guest.vlanId, effect: 'قواعد فایروال جداسازی اضافه می‌شود: مهمان فقط اینترنت دارد و به LAN دسترسی ندارد.' });
    }
    if (cfg.scenario === 'hotspot') {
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
    eff.push({ choice: 'NAT masquerade: ' + ((cfg.nat && cfg.nat.masquerade === false) ? 'غیرفعال' : 'فعال'), effect: (cfg.nat && cfg.nat.masquerade === false) ? 'قاعده‌ی NAT ساخته نمی‌شود.' : 'قاعده‌ی srcnat/masquerade برای خروج به اینترنت اضافه می‌شود.' });
    return eff;
  }

  return {
    SCENARIO_TITLES: SCENARIO_TITLES,
    generateProject: generateProject,
    buildSections: buildSections,
    summarize: summarize,
    buildEffects: buildEffects,
  };
});
