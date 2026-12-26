/* IPsec/IKEv2 Site-to-Site and explicitly legacy PPTP helpers.
 * No secrets are collected or persisted. PSK/password placeholders must be replaced
 * locally by the operator after downloading the generated scripts.
 */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.MikroTikLegacyVpn = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function clone(x) { return JSON.parse(JSON.stringify(x)); }
  function q(x) { return '"' + String(x).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"'; }
  function safeName(x) { return /^[A-Za-z0-9_.-]{1,28}$/.test(String(x || '')); }
  function validIPv4(x) {
    var p = String(x || '').split('.');
    return p.length === 4 && p.every(function (v) {
      return /^\d{1,3}$/.test(v) && Number(v) >= 0 && Number(v) <= 255 &&
        !(v.length > 1 && v[0] === '0');
    });
  }
  function ipNumber(ip) {
    return ip.split('.').reduce(function (n, v) { return n * 256 + Number(v); }, 0);
  }
  function cidr(x) {
    var p = String(x || '').split('/');
    if (p.length !== 2 || !validIPv4(p[0]) || !/^\d{1,2}$/.test(p[1])) return null;
    var prefix = Number(p[1]);
    if (prefix < 1 || prefix > 32) return null;
    var size = Math.pow(2, 32 - prefix), ip = ipNumber(p[0]), start = Math.floor(ip / size) * size;
    return { start: start, end: start + size - 1, prefix: prefix, ip: ip };
  }
  function overlap(a, b) { return a.start <= b.end && b.start <= a.end; }
  function publicIp(x) {
    if (!validIPv4(x)) return false;
    var p = x.split('.').map(Number), a = p[0], b = p[1];
    if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
    if (a === 169 && b === 254) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;
    if (a === 192 && b === 0 && p[2] === 2) return false;
    if (a === 198 && (b === 18 || b === 19 || (b === 51 && p[2] === 100))) return false;
    if (a === 203 && b === 0 && p[2] === 113) return false;
    return true;
  }
  function fail(error) { return { ok: false, error: error }; }

  function anchorCommands(menu, chain, comment, variable) {
    return [
      ':local ' + variable + ' [' + menu + ' find where chain=' + chain + ']',
      ':if ([:len (a, b) {
    if (!a || !b) return ['هر دو پیکربندی روتر لازم است.'];
    var errors = [];
    [a, b].forEach(function (c, i) {
      var label = i === 0 ? 'Router A' : 'Router B', p = c.vpn || {};
      if (['6', '7'].indexOf(String(c.routerosVersion)) === -1) errors.push(label + ': نسخه RouterOS باید 6 یا 7 باشد.');
      if (c.multiWan && c.multiWan.enabled) errors.push(label + ': ترکیب Multi-WAN و IPsec تا پیاده‌سازی Policy Routing مسدود است.');
      if (p.protocol !== 'ipsec-ikev2' || p.mode !== 'site-to-site') errors.push(label + ': پروتکل باید IPsec/IKEv2 و حالت Site-to-Site باشد.');
      if (!safeName(p.ipsecName || 'ipsec-s2s')) errors.push(label + ': نام IPsec نامعتبر است.');
      if (!publicIp(p.publicEndpointAddress)) errors.push(label + ': برای Endpoint فقط IPv4 عمومی مستقیم وارد کنید؛ DDNS باید پیش از تولید به IP عمومی resolve شود.');
      if (p.cgnat === true) errors.push(label + ': CGNAT برای اتصال ورودی مستقیم مناسب نیست.');
      if (p.behindNat === true && p.portForwardConfirmed !== true) errors.push(label + ': NAT بالادست است؛ UDP 500/4500 و ESP باید به MikroTik هدایت شوند.');
      if (!/^[A-Za-z0-9_.-]{1,31}$/.test(String(p.wanInterface || ''))) errors.push(label + ': نام Interface سمت WAN نامعتبر است.');
      var locals = Array.isArray(p.localNetworks) ? p.localNetworks : [];
      var remotes = Array.isArray(p.remoteNetworks) ? p.remoteNetworks : [];
      if (!locals.length || locals.some(function (n) { return !cidr(n); })) errors.push(label + ': شبکه‌های محلی باید IPv4 CIDR معتبر باشند.');
      if (!remotes.length || remotes.some(function (n) { return !cidr(n); })) errors.push(label + ': شبکه‌های سمت مقابل باید IPv4 CIDR معتبر باشند.');
      var all = locals.concat(remotes).map(cidr).filter(Boolean);
      for (var x = 0; x < all.length; x++) for (var y = x + 1; y < all.length; y++) {
        if (overlap(all[x], all[y])) errors.push(label + ': شبکه‌های محلی و راه‌دور نباید هم‌پوشانی داشته باشند.');
      }
    });
    if (a && b && a.vpn && b.vpn) {
      if (a.vpn.publicEndpointAddress === b.vpn.publicEndpointAddress) errors.push('Endpoint دو روتر نباید یکسان باشد.');
      var an = a.vpn.localNetworks || [], ar = a.vpn.remoteNetworks || [];
      var bn = b.vpn.localNetworks || [], br = b.vpn.remoteNetworks || [];
      if (JSON.stringify(an.slice().sort()) !== JSON.stringify(br.slice().sort()) ||
          JSON.stringify(ar.slice().sort()) !== JSON.stringify(bn.slice().sort())) {
        errors.push('شبکه‌های Local/Remote دو روتر باید دقیقاً معکوس یکدیگر باشند.');
      }
      if (a.vpn.listenPort && Number(a.vpn.listenPort) !== 500) errors.push('IKEv2 در این مولد از پورت استاندارد UDP/500 و NAT-T UDP/4500 استفاده می‌کند.');
      if (b.vpn.listenPort && Number(b.vpn.listenPort) !== 500) errors.push('IKEv2 در این مولد از پورت استاندارد UDP/500 و NAT-T UDP/4500 استفاده می‌کند.');
    }
    return errors;
  }

  function generateIpsecSiteToSitePair(configA, configB) {
    var errors = validateIpsecPair(configA, configB);
    if (errors.length) return fail(errors.join('\n'));
    var a = clone(configA), b = clone(configB), pa = a.vpn, pb = b.vpn;
    function build(local, remote, side) {
      var p = local.vpn, other = remote.vpn, version = String(local.routerosVersion);
      var name = p.ipsecName || 'ipsec-s2s', tag = 'IPSEC-' + name + '-' + side;
      var peer = name + '-peer', profile = name + '-profile', proposal = name + '-proposal';
      var identity = name + '-identity';
      var inputAnchor = tag + '-INPUT-ANCHOR', forwardAnchor = tag + '-FORWARD-ANCHOR', natAnchor = tag + '-NAT-ANCHOR';
      var lines = [
        '# IPsec/IKEv2 Site-to-Site — RouterOS v' + version + ' — ' + side,
        '# PSK را فقط در همین فایل محلی، پیش از Import، با یک Secret تصادفی قوی جایگزین کنید.',
        '# مقدار placeholder محرمانه نیست و نباید در JSON یا چت ذخیره شود.',
        '/ip ipsec profile add name=' + q(profile) + ' hash-algorithm=sha256 enc-algorithm=aes-256 dh-group=modp2048 nat-traversal=yes dpd-interval=30s dpd-maximum-failures=5 comment=' + q(tag + '-PROFILE'),
        '/ip ipsec proposal add name=' + q(proposal) + ' auth-algorithms=sha256 enc-algorithms=aes-256-cbc pfs-group=modp2048 lifetime=1h comment=' + q(tag + '-PROPOSAL'),
        '/ip ipsec peer add name=' + q(peer) + ' address=' + other.publicEndpointAddress + '/32 exchange-mode=ike2 profile=' + q(profile) + ' send-initial-contact=yes comment=' + q(tag + '-PEER'),
        '/ip ipsec identity add peer=' + q(peer) + ' auth-method=pre-shared-key secret="REPLACE_LOCALLY_WITH_A_LONG_RANDOM_PSK" generate-policy=no comment=' + q(tag + '-IDENTITY')
      ];
      lines.push.apply(lines, anchorCommands('/ip firewall filter', 'input', inputAnchor, 'ipsecInputRules'));
      lines.push.apply(lines, anchorCommands('/ip firewall filter', 'forward', forwardAnchor, 'ipsecForwardRules'));
      lines.push.apply(lines, anchorCommands('/ip firewall nat', 'srcnat', natAnchor, 'ipsecNatRules'));
      p.localNetworks.forEach(function (src, i) {
        p.remoteNetworks.forEach(function (dst, j) {
          lines.push('/ip ipsec policy add peer=' + q(peer) + ' src-address=' + src + ' dst-address=' + dst +
            ' tunnel=yes action=encrypt level=require ipsec-protocols=esp proposal=' + q(proposal) +
            ' comment=' + q(tag + '-POLICY-' + (i + 1) + '-' + (j + 1)));
          lines.push('/ip firewall nat add chain=srcnat src-address=' + src + ' dst-address=' + dst +
            ' action=accept' + anchorPlace(natAnchor) + ' comment=' + q(tag + '-NAT-' + (i + 1) + '-' + (j + 1)));
        });
      });
      lines.push('/ip firewall filter add chain=input in-interface=' + p.wanInterface + ' protocol=udp dst-port=500,4500 src-address=' + other.publicEndpointAddress + ' action=accept' + anchorPlace(inputAnchor) + ' comment=' + q(tag + '-IKE'));
      lines.push('/ip firewall filter add chain=input in-interface=' + p.wanInterface + ' protocol=ipsec-esp src-address=' + other.publicEndpointAddress + ' action=accept' + anchorPlace(inputAnchor) + ' comment=' + q(tag + '-ESP'));
      // Decrypted remote LAN traffic must not reach router services by default.
      p.remoteNetworks.forEach(function (network, index) {
        lines.push('/ip firewall filter add chain=input src-address=' + network + ' action=drop' + anchorPlace(inputAnchor) + ' comment=' + q(tag + '-MGMT-DROP-' + (index + 1)));
      });
      lines.push('/ip firewall filter add chain=forward ipsec-policy=in,ipsec action=accept' + anchorPlace(forwardAnchor) + ' comment=' + q(tag + '-FASTTRACK-IN'));
      lines.push('/ip firewall filter add chain=forward ipsec-policy=out,ipsec action=accept' + anchorPlace(forwardAnchor) + ' comment=' + q(tag + '-FASTTRACK-OUT'));
      lines.push('# دسترسی مدیریتی روتر از تونل باز نمی‌شود؛ فقط شبکه‌های policy شده رمزنگاری می‌شوند.');
      lines.push('# NTP روی هر دو روتر فعال و ساعت‌ها همگام باشند.');
      lines.push(removeAnchor('/ip firewall filter', inputAnchor));
      lines.push(removeAnchor('/ip firewall filter', forwardAnchor));
      lines.push(removeAnchor('/ip firewall nat', natAnchor));
      return lines.join('\n') + '\n';
    }
    function rollback(local, side) {
      var p = local.vpn, tag = 'IPSEC-' + (p.ipsecName || 'ipsec-s2s') + '-' + side;
      return [
        '# Rollback فقط برای اشیای دارای Comment tag همین تونل',
        '/ip firewall filter remove [find where comment~' + q(tag + '-IKE') + ']',
        '/ip firewall filter remove [find where comment~' + q(tag + '-ESP') + ']',
        '/ip firewall filter remove [find where comment~' + q(tag + '-MGMT-DROP-') + ']',
        removeAnchor('/ip firewall filter', tag + '-INPUT-ANCHOR'),
        removeAnchor('/ip firewall filter', tag + '-FORWARD-ANCHOR'),
        removeAnchor('/ip firewall nat', tag + '-NAT-ANCHOR'),
        '/ip firewall nat remove [find where comment~' + q(tag + '-NAT-') + ']',
        '/ip ipsec policy remove [find where comment~' + q(tag + '-POLICY-') + ']',
        '/ip ipsec identity remove [find where comment=' + q(tag + '-IDENTITY') + ']',
        '/ip ipsec peer remove [find where comment=' + q(tag + '-PEER') + ']',
        '/ip ipsec proposal remove [find where comment=' + q(tag + '-PROPOSAL') + ']',
        '/ip ipsec profile remove [find where comment=' + q(tag + '-PROFILE') + ']'
      ].join('\n') + '\n';
    }
    return {
      ok: true,
      routerA: build(a, b, 'A'),
      routerB: build(b, a, 'B'),
      rollbackA: rollback(a, 'A'),
      rollbackB: rollback(b, 'B'),
      warning: 'قبل از Import، placeholder مربوط به PSK را در دو فایل محلی با دقیقاً یک Secret تصادفی قوی جایگزین کنید. هرگز Secret را در ابزار یا JSON وارد نکنید.'
    };
  }

  function validatePptpServer(p) {
    var errors = [];
    p = p || {};
    if (p.enabled !== true) errors.push('برای تولید PPTP باید گزینه فعال‌سازی را تأیید کنید.');
    if (p.acknowledgeInsecure !== true) errors.push('PPTP ناامن و منسوخ است؛ برای تولید باید هشدار Legacy را صریحاً تأیید کنید.');
    if (!safeName(p.username)) errors.push('نام کاربر PPTP نامعتبر است؛ فقط حروف انگلیسی، عدد، نقطه، خط تیره و زیرخط.');
    if (!validIPv4(p.localAddress) || !validIPv4(p.remoteAddress) || p.localAddress === p.remoteAddress) errors.push('Local Address و Remote Address باید دو IPv4 معتبر و متفاوت باشند.');
    if (!Array.isArray(p.allowedNetworks) || !p.allowedNetworks.length || p.allowedNetworks.some(function (x) { return !cidr(x); })) errors.push('حداقل یک شبکه مجاز IPv4 CIDR لازم است.');
    if (!/^[A-Za-z0-9_.-]{1,31}$/.test(String(p.wanInterface || ''))) errors.push('نام Interface سمت WAN نامعتبر است.');
    if (['6', '7'].indexOf(String(p.routerosVersion)) === -1) errors.push('نسخه RouterOS باید 6 یا 7 باشد.');
    return errors;
  }

  function generatePptpLegacyServer(p) {
    var errors = validatePptpServer(p);
    if (errors.length) return fail(errors.join('\n'));
    var name = p.username, profile = 'pptp-legacy-' + name, tag = 'PPTP-LEGACY-' + name;
    var lines = [
      '# هشدار امنیتی: PPTP/MPPE قدیمی و ضعیف است؛ فقط برای سازگاری موقت با دستگاه قدیمی.',
      '# از این تونل برای شبکه حساس، دسترسی مدیریتی یا عبور اطلاعات محرمانه استفاده نکنید.',
      '# قبل از Import، REPLACE... را در همین فایل محلی با رمز قوی و یکتا جایگزین کنید.',
      '/ppp profile add name=' + q(profile) + ' local-address=' + p.localAddress + ' remote-address=' + p.remoteAddress + ' use-encryption=yes only-one=yes address-list=' + q('PPTP-LEGACY-' + name) + ' comment=' + q(tag + '-PROFILE'),
      '/ppp secret add name=' + q(name) + ' password="REPLACE_LOCALLY_WITH_A_UNIQUE_PASSWORD" service=pptp profile=' + q(profile) + ' comment=' + q(tag + '-USER'),
      '/interface pptp-server server set enabled=yes authentication=mschap2 default-profile=' + q(profile) + ' max-mtu=1460 max-mru=1460'
    ];
    var inputAnchor = tag + '-INPUT-ANCHOR', forwardAnchor = tag + '-FORWARD-ANCHOR';
    lines.push.apply(lines, anchorCommands('/ip firewall filter', 'input', inputAnchor, 'pptpInputRules'));
    lines.push.apply(lines, anchorCommands('/ip firewall filter', 'forward', forwardAnchor, 'pptpForwardRules'));
    lines.push('/ip firewall filter add chain=input in-interface=' + p.wanInterface + ' protocol=tcp dst-port=1723 action=accept' + anchorPlace(inputAnchor) + ' comment=' + q(tag + '-TCP'));
    lines.push('/ip firewall filter add chain=input in-interface=' + p.wanInterface + ' protocol=gre action=accept' + anchorPlace(inputAnchor) + ' comment=' + q(tag + '-GRE'));
    lines.push('/ip firewall filter add chain=input src-address-list=' + q('PPTP-LEGACY-' + name) + ' action=drop' + anchorPlace(inputAnchor) + ' comment=' + q(tag + '-MGMT-DROP'));
    var pptpForwardRules = [];
    p.allowedNetworks.forEach(function (network, i) {
      pptpForwardRules.push('/ip firewall filter add chain=forward src-address-list=' + q('PPTP-LEGACY-' + name) +
        ' dst-address=' + network + ' action=accept' + anchorPlace(forwardAnchor) + ' comment=' + q(tag + '-FWD-' + (i + 1)));
    });
    pptpForwardRules.push('/ip firewall filter add chain=forward dst-address-list=' + q('PPTP-LEGACY-' + name) + ' connection-state=established,related action=accept' + anchorPlace(forwardAnchor) + ' comment=' + q(tag + '-RETURN'));
    pptpForwardRules.push('/ip firewall filter add chain=forward src-address-list=' + q('PPTP-LEGACY-' + name) + ' action=drop' + anchorPlace(forwardAnchor) + ' comment=' + q(tag + '-ISOLATE'));
    pptpForwardRules.forEach(function (rule) { lines.push(rule); });
    lines.push(removeAnchor('/ip firewall filter', inputAnchor));
    lines.push(removeAnchor('/ip firewall filter', forwardAnchor));
    lines.push('# فقط دسترسی به شبکه‌های بالا مجاز شده؛ دسترسی مدیریتی به خود روتر عمداً باز نشده است.');
    lines.push('# PPTP از TCP/1723 و GRE (IP protocol 47) استفاده می‌کند؛ هر دو باید از NAT/Firewall بالادست عبور کنند.');
    return {
      ok: true,
      server: lines.join('\n') + '\n',
      rollback: [
        '# Rollback فقط کاربر و قواعد ساخته‌شده با همین نام را حذف می‌کند.',
        '/ip firewall filter remove [find where comment~' + q(tag + '-') + ']',
        removeAnchor('/ip firewall filter', tag + '-INPUT-ANCHOR'),
        removeAnchor('/ip firewall filter', tag + '-FORWARD-ANCHOR'),
        '/ppp secret remove [find where comment=' + q(tag + '-USER') + ']',
        '/ppp profile remove [find where comment=' + q(tag + '-PROFILE') + ']',
        '# برای غیرفعال‌کردن PPTP Server، ابتدا مطمئن شوید هیچ کاربر Legacy دیگری به آن وابسته نیست؛ سپس دستی اجرا کنید:',
        '# /interface pptp-server server set enabled=no'
      ].join('\n') + '\n',
      warning: 'PPTP ناامن است؛ برای استفاده موقت و محدود به شبکه غیرحساس. پس از مهاجرت به IKEv2 یا WireGuard، حساب و سرویس را حذف/غیرفعال کنید.'
    };
  }


  function generateIpsecRoadWarriorServer(p) {
    p = p || {};
    var errors = [];
    if (['6', '7'].indexOf(String(p.routerosVersion)) === -1) errors.push('نسخه RouterOS باید 6 یا 7 باشد.');
    if (!safeName(p.name || 'ike2-rw')) errors.push('شناسه IKEv2 نامعتبر است.');
    if (!/^[A-Za-z0-9_.-]{1,31}$/.test(String(p.wanInterface || ''))) errors.push('نام Interface سمت WAN نامعتبر است.');
    var endpoint = String(p.publicEndpointAddress || '').trim();
    var endpointIsNumeric = /^(?:\\d{1,3}\\.){3}\\d{1,3}$/.test(endpoint);
    var endpointOk = endpointIsNumeric ? publicIp(endpoint) : /^[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$/.test(endpoint) &&
      endpoint.indexOf('..') === -1 && endpoint.split('.').every(function (label) {
        return label.length > 0 && label.length <= 63 && /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/.test(label);
      });
    if (!endpointOk) errors.push('Endpoint باید IPv4 عمومی یا نام DNS معتبر باشد.');
    if (p.cgnat === true) errors.push('CGNAT اتصال ورودی مستقیم IKEv2 را مسدود می‌کند.');
    if (p.behindNat === true && p.portForwardConfirmed !== true) errors.push('پشت NAT هستید؛ UDP 500/4500 و ESP باید به روتر هدایت شوند.');
    var locals = Array.isArray(p.allowedNetworks) ? p.allowedNetworks : [];
    if (!locals.length || locals.some(function (n) { return !cidr(n); })) errors.push('حداقل یک شبکه مجاز IPv4 CIDR لازم است.');
    var allowedRanges = locals.map(cidr).filter(Boolean);
    for (var ai = 0; ai < allowedRanges.length; ai++) {
      for (var aj = ai + 1; aj < allowedRanges.length; aj++) {
        if (overlap(allowedRanges[ai], allowedRanges[aj])) errors.push('شبکه‌های مجاز نباید تکراری یا هم‌پوشان باشند.');
      }
    }
    if (p.dns && !validIPv4(p.dns)) errors.push('DNS داخلی باید IPv4 معتبر باشد.');
    else if (p.dns && validIPv4(p.dns)) {
      var dnsNumber = ipNumber(p.dns);
      if (!allowedRanges.some(function (network) { return dnsNumber >= network.start && dnsNumber <= network.end; })) {
        errors.push('DNS داخلی باید داخل یکی از شبکه‌های مجاز Split Tunnel باشد تا کلاینت به آن دسترسی داشته باشد.');
      }
    }
    var start = validIPv4(p.poolStart) ? ipNumber(p.poolStart) : null;
    var end = validIPv4(p.poolEnd) ? ipNumber(p.poolEnd) : null;
    if (start === null || end === null || start > end) errors.push('بازه IP کلاینت‌ها معتبر نیست.');
    if (start !== null && end !== null) {
      var pool = { start: start, end: end };
      locals.forEach(function (n) { var c = cidr(n); if (c && overlap(pool, c)) errors.push('بازه IP کلاینت‌ها با شبکه مجاز ' + n + ' هم‌پوشانی دارد.'); });
    }
    var clients = Array.isArray(p.clients) ? p.clients : [];
    if (!clients.length) errors.push('حداقل یک نام گواهی/دستگاه لازم است.');
    var seen = {};
    clients.forEach(function (n) {
      if (!safeName(n)) errors.push('نام هر دستگاه فقط باید شامل حروف انگلیسی، عدد، نقطه، خط تیره و زیرخط باشد.');
      if (seen[n]) errors.push('نام دستگاه تکراری است: ' + n);
      seen[n] = true;
    });
    if (errors.length) return fail(errors.join('\n'));

    var name = p.name || 'ike2-rw', tag = 'IKE2-RW-' + name;
    var poolName = name + '-pool', modeName = name + '-mode', groupName = name + '-group';
    var profile = name + '-profile', proposal = name + '-proposal', peer = name + '-peer';
    var poolCidr = p.poolCidr || '192.168.77.0/24';
    var poolParsed = cidr(poolCidr);
    if (!poolParsed || start <= poolParsed.start || end >= poolParsed.end || start < poolParsed.start || end > poolParsed.end) return fail('بازه IP کلاینت باید داخل Pool CIDR باشد و Network/Broadcast را شامل نشود.');
    if (locals.some(function (n) { return overlap(poolParsed, cidr(n)); })) return fail('Pool کلاینت‌ها با شبکه‌های داخلی مجاز هم‌پوشانی دارد.');
    var san = validIPv4(endpoint) ? 'IP:' + endpoint : 'DNS:' + endpoint;
    var lines = [
      '# IKEv2 Road Warrior — certificate authentication — RouterOS v' + p.routerosVersion,
      '# هر دستگاه گواهی و کلید خصوصی مستقل دارد؛ کلیدها روی خود روتر ساخته می‌شوند.',
      '# فایل PKCS12 حاوی کلید خصوصی است؛ پس از Export با رمز قوی محافظت و فقط از مسیر امن منتقل شود.',
      '/certificate add name=' + q(name + '-ca') + ' common-name=' + q(name + '-ca') + ' key-usage=key-cert-sign,crl-sign',
      '/certificate sign [find name=' + q(name + '-ca') + '] ca-crl-host=' + endpoint,
      '/certificate add name=' + q(name + '-server') + ' common-name=' + q(endpoint) + ' subject-alt-name=' + q(san) + ' key-usage=tls-server',
      '/certificate sign [find name=' + q(name + '-server') + '] ca=' + q(name + '-ca'),
      '/ip pool add name=' + q(poolName) + ' ranges=' + p.poolStart + '-' + p.poolEnd,
      '/ip ipsec profile add name=' + q(profile) + ' hash-algorithm=sha256 enc-algorithm=aes-256 dh-group=modp2048 nat-traversal=yes dpd-interval=30s dpd-maximum-failures=5',
      '/ip ipsec proposal add name=' + q(proposal) + ' auth-algorithms=sha256 enc-algorithms=aes-256-cbc pfs-group=none',
      '/ip ipsec mode-config add name=' + q(modeName) + ' address-pool=' + q(poolName) + ' address-prefix-length=32 split-include=' + locals.join(',') + ' system-dns=no' + (p.dns && validIPv4(p.dns) ? ' static-dns=' + p.dns : ''),
      '/ip ipsec policy group add name=' + q(groupName),
      '/ip ipsec policy add template=yes group=' + q(groupName) + ' proposal=' + q(proposal) + ' src-address=0.0.0.0/0 dst-address=' + poolCidr,
      '/ip ipsec peer add name=' + q(peer) + ' exchange-mode=ike2 passive=yes profile=' + q(profile),
      '/ip ipsec identity add peer=' + q(peer) + ' auth-method=digital-signature certificate=' + q(name + '-server') + ' generate-policy=port-strict mode-config=' + q(modeName) + ' policy-template-group=' + q(groupName)
    ];
    var inputAnchor = tag + '-INPUT-ANCHOR', forwardAnchor = tag + '-FORWARD-ANCHOR', natAnchor = tag + '-NAT-ANCHOR';
    lines.push.apply(lines, anchorCommands('/ip firewall filter', 'input', inputAnchor, 'ikeInputRules'));
    lines.push.apply(lines, anchorCommands('/ip firewall filter', 'forward', forwardAnchor, 'ikeForwardRules'));
    lines.push.apply(lines, anchorCommands('/ip firewall nat', 'srcnat', natAnchor, 'ikeNatRules'));
    lines.push('/ip firewall filter add chain=input in-interface=' + p.wanInterface + ' protocol=udp dst-port=500,4500 action=accept' + anchorPlace(inputAnchor) + ' comment=' + q(tag + '-IKE'));
    lines.push('/ip firewall filter add chain=input in-interface=' + p.wanInterface + ' protocol=ipsec-esp action=accept' + anchorPlace(inputAnchor) + ' comment=' + q(tag + '-ESP'));
    if (p.dns && validIPv4(p.dns)) {
      lines.push('/ip firewall filter add chain=input src-address=' + poolCidr + ' dst-address=' + p.dns + ' protocol=udp dst-port=53 action=accept' + anchorPlace(inputAnchor) + ' comment=' + q(tag + '-DNS-UDP'));
      lines.push('/ip firewall filter add chain=input src-address=' + poolCidr + ' dst-address=' + p.dns + ' protocol=tcp dst-port=53 action=accept' + anchorPlace(inputAnchor) + ' comment=' + q(tag + '-DNS-TCP'));
    }
    lines.push('/ip firewall filter add chain=input src-address=' + poolCidr + ' action=drop' + anchorPlace(inputAnchor) + ' comment=' + q(tag + '-MGMT-DROP'));
    var forwardRules = [];
    locals.forEach(function (network, i) {
      lines.push('/ip firewall nat add chain=srcnat src-address=' + poolCidr + ' dst-address=' + network + ' action=accept' + anchorPlace(natAnchor) + ' comment=' + q(tag + '-NAT-' + (i + 1)));
      forwardRules.push('/ip firewall filter add chain=forward src-address=' + poolCidr + ' dst-address=' + network + ' action=accept' + anchorPlace(forwardAnchor) + ' comment=' + q(tag + '-ALLOW-' + (i + 1)));
    });
    forwardRules.push('/ip firewall filter add chain=forward dst-address=' + poolCidr + ' connection-state=established,related action=accept' + anchorPlace(forwardAnchor) + ' comment=' + q(tag + '-RETURN'));
    forwardRules.push('/ip firewall filter add chain=forward src-address=' + poolCidr + ' action=drop' + anchorPlace(forwardAnchor) + ' comment=' + q(tag + '-ISOLATE'));
    forwardRules.forEach(function (rule) { lines.push(rule); });
    lines.push(removeAnchor('/ip firewall filter', inputAnchor));
    lines.push(removeAnchor('/ip firewall filter', forwardAnchor));
    lines.push(removeAnchor('/ip firewall nat', natAnchor));
    var exports = [
      '# Export CA certificate separately for Windows/iOS/Android trust installation.',
      '/certificate export-certificate [find name=' + q(name + '-ca') + '] file-name=' + q(name + '-ca') + ' type=pem'
    ];
    clients.forEach(function (client) {
      lines.push('/certificate add name=' + q(name + '-' + client) + ' common-name=' + q(client) + ' key-usage=tls-client');
      lines.push('/certificate sign [find name=' + q(name + '-' + client) + '] ca=' + q(name + '-ca') + ' name=' + q(name + '-' + client));
      exports.push('# Client ' + client + ': replace export passphrase locally with a unique strong value.');
      exports.push('/certificate export-certificate [find name=' + q(name + '-' + client) + '] type=pkcs12 export-passphrase="REPLACE_LOCALLY_WITH_UNIQUE_P12_PASSPHRASE" file-name=' + q(name + '-' + client));
    });
    var rollback = [
      '# Rollback IKEv2 Road Warrior — verify active sessions before removing certificates.',
      '/ip firewall filter remove [find where comment~' + q(tag + '-') + ']',
      removeAnchor('/ip firewall filter', tag + '-INPUT-ANCHOR'),
      removeAnchor('/ip firewall filter', tag + '-FORWARD-ANCHOR'),
      removeAnchor('/ip firewall nat', tag + '-NAT-ANCHOR'),
      '/ip firewall nat remove [find where comment~' + q(tag + '-') + ']',
      '/ip ipsec identity remove [find where peer=' + q(peer) + ']',
      '/ip ipsec peer remove [find where name=' + q(peer) + ']',
      '/ip ipsec policy remove [find where group=' + q(groupName) + ']',
      '/ip ipsec policy group remove [find where name=' + q(groupName) + ']',
      '/ip ipsec mode-config remove [find where name=' + q(modeName) + ']',
      '/ip pool remove [find where name=' + q(poolName) + ']',
      '/ip ipsec proposal remove [find where name=' + q(proposal) + ']',
      '/ip ipsec profile remove [find where name=' + q(profile) + ']'
    ];
    clients.forEach(function (client) {
      rollback.push('/certificate revoke [find name=' + q(name + '-' + client) + ']');
      rollback.push('/certificate remove [find name=' + q(name + '-' + client) + ']');
    });
    rollback.push('/certificate remove [find name=' + q(name + '-server') + ']');
    rollback.push('/certificate remove [find name=' + q(name + '-ca') + ']');
    return {
      ok: true, server: lines.join('\n') + '\n', clientExports: exports.join('\n') + '\n',
      rollback: rollback.join('\n') + '\n',
      warning: 'کلیدهای خصوصی روی RouterOS ساخته می‌شوند و فایل‌های PKCS12 شامل کلید خصوصی‌اند. Passphrase را فقط در فایل محلی جایگزین و فایل‌ها را امن منتقل کنید. ابتدا CA را روی کلاینت‌ها Trusted کنید.'
    };
  }

  return {
    validateIpsecPair: validateIpsecPair,
    generateIpsecSiteToSitePair: generateIpsecSiteToSitePair,
    generateIpsecRoadWarriorServer: generateIpsecRoadWarriorServer,
    validatePptpServer: validatePptpServer,
    generatePptpLegacyServer: generatePptpLegacyServer
  };
});
 + variable + '] > 0) do={ ' + menu + ' add chain=' + chain + ' action=accept disabled=yes comment=' + q(comment) + ' place-before=[:pick (a, b) {
    if (!a || !b) return ['هر دو پیکربندی روتر لازم است.'];
    var errors = [];
    [a, b].forEach(function (c, i) {
      var label = i === 0 ? 'Router A' : 'Router B', p = c.vpn || {};
      if (['6', '7'].indexOf(String(c.routerosVersion)) === -1) errors.push(label + ': نسخه RouterOS باید 6 یا 7 باشد.');
      if (c.multiWan && c.multiWan.enabled) errors.push(label + ': ترکیب Multi-WAN و IPsec تا پیاده‌سازی Policy Routing مسدود است.');
      if (p.protocol !== 'ipsec-ikev2' || p.mode !== 'site-to-site') errors.push(label + ': پروتکل باید IPsec/IKEv2 و حالت Site-to-Site باشد.');
      if (!safeName(p.ipsecName || 'ipsec-s2s')) errors.push(label + ': نام IPsec نامعتبر است.');
      if (!publicIp(p.publicEndpointAddress)) errors.push(label + ': برای Endpoint فقط IPv4 عمومی مستقیم وارد کنید؛ DDNS باید پیش از تولید به IP عمومی resolve شود.');
      if (p.cgnat === true) errors.push(label + ': CGNAT برای اتصال ورودی مستقیم مناسب نیست.');
      if (p.behindNat === true && p.portForwardConfirmed !== true) errors.push(label + ': NAT بالادست است؛ UDP 500/4500 و ESP باید به MikroTik هدایت شوند.');
      if (!/^[A-Za-z0-9_.-]{1,31}$/.test(String(p.wanInterface || ''))) errors.push(label + ': نام Interface سمت WAN نامعتبر است.');
      var locals = Array.isArray(p.localNetworks) ? p.localNetworks : [];
      var remotes = Array.isArray(p.remoteNetworks) ? p.remoteNetworks : [];
      if (!locals.length || locals.some(function (n) { return !cidr(n); })) errors.push(label + ': شبکه‌های محلی باید IPv4 CIDR معتبر باشند.');
      if (!remotes.length || remotes.some(function (n) { return !cidr(n); })) errors.push(label + ': شبکه‌های سمت مقابل باید IPv4 CIDR معتبر باشند.');
      var all = locals.concat(remotes).map(cidr).filter(Boolean);
      for (var x = 0; x < all.length; x++) for (var y = x + 1; y < all.length; y++) {
        if (overlap(all[x], all[y])) errors.push(label + ': شبکه‌های محلی و راه‌دور نباید هم‌پوشانی داشته باشند.');
      }
    });
    if (a && b && a.vpn && b.vpn) {
      if (a.vpn.publicEndpointAddress === b.vpn.publicEndpointAddress) errors.push('Endpoint دو روتر نباید یکسان باشد.');
      var an = a.vpn.localNetworks || [], ar = a.vpn.remoteNetworks || [];
      var bn = b.vpn.localNetworks || [], br = b.vpn.remoteNetworks || [];
      if (JSON.stringify(an.slice().sort()) !== JSON.stringify(br.slice().sort()) ||
          JSON.stringify(ar.slice().sort()) !== JSON.stringify(bn.slice().sort())) {
        errors.push('شبکه‌های Local/Remote دو روتر باید دقیقاً معکوس یکدیگر باشند.');
      }
      if (a.vpn.listenPort && Number(a.vpn.listenPort) !== 500) errors.push('IKEv2 در این مولد از پورت استاندارد UDP/500 و NAT-T UDP/4500 استفاده می‌کند.');
      if (b.vpn.listenPort && Number(b.vpn.listenPort) !== 500) errors.push('IKEv2 در این مولد از پورت استاندارد UDP/500 و NAT-T UDP/4500 استفاده می‌کند.');
    }
    return errors;
  }

  function generateIpsecSiteToSitePair(configA, configB) {
    var errors = validateIpsecPair(configA, configB);
    if (errors.length) return fail(errors.join('\n'));
    var a = clone(configA), b = clone(configB), pa = a.vpn, pb = b.vpn;
    function build(local, remote, side) {
      var p = local.vpn, other = remote.vpn, version = String(local.routerosVersion);
      var name = p.ipsecName || 'ipsec-s2s', tag = 'IPSEC-' + name + '-' + side;
      var peer = name + '-peer', profile = name + '-profile', proposal = name + '-proposal';
      var identity = name + '-identity';
      var lines = [
        '# IPsec/IKEv2 Site-to-Site — RouterOS v' + version + ' — ' + side,
        '# PSK را فقط در همین فایل محلی، پیش از Import، با یک Secret تصادفی قوی جایگزین کنید.',
        '# مقدار placeholder محرمانه نیست و نباید در JSON یا چت ذخیره شود.',
        '/ip ipsec profile add name=' + q(profile) + ' hash-algorithm=sha256 enc-algorithm=aes-256 dh-group=modp2048 nat-traversal=yes dpd-interval=30s dpd-maximum-failures=5 comment=' + q(tag + '-PROFILE'),
        '/ip ipsec proposal add name=' + q(proposal) + ' auth-algorithms=sha256 enc-algorithms=aes-256-cbc pfs-group=modp2048 lifetime=1h comment=' + q(tag + '-PROPOSAL'),
        '/ip ipsec peer add name=' + q(peer) + ' address=' + other.publicEndpointAddress + '/32 exchange-mode=ike2 profile=' + q(profile) + ' send-initial-contact=yes comment=' + q(tag + '-PEER'),
        '/ip ipsec identity add peer=' + q(peer) + ' auth-method=pre-shared-key secret="REPLACE_LOCALLY_WITH_A_LONG_RANDOM_PSK" generate-policy=no comment=' + q(tag + '-IDENTITY')
      ];
      p.localNetworks.forEach(function (src, i) {
        p.remoteNetworks.forEach(function (dst, j) {
          lines.push('/ip ipsec policy add peer=' + q(peer) + ' src-address=' + src + ' dst-address=' + dst +
            ' tunnel=yes action=encrypt level=require ipsec-protocols=esp proposal=' + q(proposal) +
            ' comment=' + q(tag + '-POLICY-' + (i + 1) + '-' + (j + 1)));
          lines.push('/ip firewall nat add chain=srcnat src-address=' + src + ' dst-address=' + dst +
            ' action=accept place-before=0 comment=' + q(tag + '-NAT-' + (i + 1) + '-' + (j + 1)));
        });
      });
      lines.push('/ip firewall filter add chain=input in-interface=' + p.wanInterface + ' protocol=udp dst-port=500,4500 src-address=' + other.publicEndpointAddress + ' action=accept place-before=0 comment=' + q(tag + '-IKE'));
      lines.push('/ip firewall filter add chain=input in-interface=' + p.wanInterface + ' protocol=ipsec-esp src-address=' + other.publicEndpointAddress + ' action=accept place-before=0 comment=' + q(tag + '-ESP'));
      // Decrypted remote LAN traffic must not reach router services by default.
      p.remoteNetworks.forEach(function (network, index) {
        lines.push('/ip firewall filter add chain=input src-address=' + network + ' action=drop place-before=0 comment=' + q(tag + '-MGMT-DROP-' + (index + 1)));
      });
      lines.push('/ip firewall filter add chain=forward ipsec-policy=in,ipsec action=accept place-before=0 comment=' + q(tag + '-FASTTRACK-IN'));
      lines.push('/ip firewall filter add chain=forward ipsec-policy=out,ipsec action=accept place-before=0 comment=' + q(tag + '-FASTTRACK-OUT'));
      lines.push('# دسترسی مدیریتی روتر از تونل باز نمی‌شود؛ فقط شبکه‌های policy شده رمزنگاری می‌شوند.');
      lines.push('# NTP روی هر دو روتر فعال و ساعت‌ها همگام باشند.');
      return lines.join('\n') + '\n';
    }
    function rollback(local, side) {
      var p = local.vpn, tag = 'IPSEC-' + (p.ipsecName || 'ipsec-s2s') + '-' + side;
      return [
        '# Rollback فقط برای اشیای دارای Comment tag همین تونل',
        '/ip firewall filter remove [find where comment~' + q(tag + '-IKE') + ']',
        '/ip firewall filter remove [find where comment~' + q(tag + '-ESP') + ']',
        '/ip firewall filter remove [find where comment~' + q(tag + '-MGMT-DROP-') + ']',
        '/ip firewall nat remove [find where comment~' + q(tag + '-NAT-') + ']',
        '/ip ipsec policy remove [find where comment~' + q(tag + '-POLICY-') + ']',
        '/ip ipsec identity remove [find where comment=' + q(tag + '-IDENTITY') + ']',
        '/ip ipsec peer remove [find where comment=' + q(tag + '-PEER') + ']',
        '/ip ipsec proposal remove [find where comment=' + q(tag + '-PROPOSAL') + ']',
        '/ip ipsec profile remove [find where comment=' + q(tag + '-PROFILE') + ']'
      ].join('\n') + '\n';
    }
    return {
      ok: true,
      routerA: build(a, b, 'A'),
      routerB: build(b, a, 'B'),
      rollbackA: rollback(a, 'A'),
      rollbackB: rollback(b, 'B'),
      warning: 'قبل از Import، placeholder مربوط به PSK را در دو فایل محلی با دقیقاً یک Secret تصادفی قوی جایگزین کنید. هرگز Secret را در ابزار یا JSON وارد نکنید.'
    };
  }

  function validatePptpServer(p) {
    var errors = [];
    p = p || {};
    if (p.enabled !== true) errors.push('برای تولید PPTP باید گزینه فعال‌سازی را تأیید کنید.');
    if (p.acknowledgeInsecure !== true) errors.push('PPTP ناامن و منسوخ است؛ برای تولید باید هشدار Legacy را صریحاً تأیید کنید.');
    if (!safeName(p.username)) errors.push('نام کاربر PPTP نامعتبر است؛ فقط حروف انگلیسی، عدد، نقطه، خط تیره و زیرخط.');
    if (!validIPv4(p.localAddress) || !validIPv4(p.remoteAddress) || p.localAddress === p.remoteAddress) errors.push('Local Address و Remote Address باید دو IPv4 معتبر و متفاوت باشند.');
    if (!Array.isArray(p.allowedNetworks) || !p.allowedNetworks.length || p.allowedNetworks.some(function (x) { return !cidr(x); })) errors.push('حداقل یک شبکه مجاز IPv4 CIDR لازم است.');
    if (!/^[A-Za-z0-9_.-]{1,31}$/.test(String(p.wanInterface || ''))) errors.push('نام Interface سمت WAN نامعتبر است.');
    if (['6', '7'].indexOf(String(p.routerosVersion)) === -1) errors.push('نسخه RouterOS باید 6 یا 7 باشد.');
    return errors;
  }

  function generatePptpLegacyServer(p) {
    var errors = validatePptpServer(p);
    if (errors.length) return fail(errors.join('\n'));
    var name = p.username, profile = 'pptp-legacy-' + name, tag = 'PPTP-LEGACY-' + name;
    var lines = [
      '# هشدار امنیتی: PPTP/MPPE قدیمی و ضعیف است؛ فقط برای سازگاری موقت با دستگاه قدیمی.',
      '# از این تونل برای شبکه حساس، دسترسی مدیریتی یا عبور اطلاعات محرمانه استفاده نکنید.',
      '# قبل از Import، REPLACE... را در همین فایل محلی با رمز قوی و یکتا جایگزین کنید.',
      '/ppp profile add name=' + q(profile) + ' local-address=' + p.localAddress + ' remote-address=' + p.remoteAddress + ' use-encryption=yes only-one=yes address-list=' + q('PPTP-LEGACY-' + name) + ' comment=' + q(tag + '-PROFILE'),
      '/ppp secret add name=' + q(name) + ' password="REPLACE_LOCALLY_WITH_A_UNIQUE_PASSWORD" service=pptp profile=' + q(profile) + ' comment=' + q(tag + '-USER'),
      '/interface pptp-server server set enabled=yes authentication=mschap2 default-profile=' + q(profile) + ' max-mtu=1460 max-mru=1460',
      '/ip firewall filter add chain=input in-interface=' + p.wanInterface + ' protocol=tcp dst-port=1723 action=accept place-before=0 comment=' + q(tag + '-TCP'),
      '/ip firewall filter add chain=input in-interface=' + p.wanInterface + ' protocol=gre action=accept place-before=0 comment=' + q(tag + '-GRE')
    ];
    lines.push('/ip firewall filter add chain=input src-address-list=' + q('PPTP-LEGACY-' + name) + ' action=drop place-before=0 comment=' + q(tag + '-MGMT-DROP'));
    // place-before=0 reverses insertion order; build the final chain as allow -> return -> isolate.
    var pptpForwardRules = [
      '/ip firewall filter add chain=forward src-address-list=' + q('PPTP-LEGACY-' + name) + ' action=drop place-before=0 comment=' + q(tag + '-ISOLATE'),
      '/ip firewall filter add chain=forward dst-address-list=' + q('PPTP-LEGACY-' + name) + ' connection-state=established,related action=accept place-before=0 comment=' + q(tag + '-RETURN')
    ];
    p.allowedNetworks.forEach(function (network, i) {
      pptpForwardRules.push('/ip firewall filter add chain=forward src-address-list=' + q('PPTP-LEGACY-' + name) +
        ' dst-address=' + network + ' action=accept place-before=0 comment=' + q(tag + '-FWD-' + (i + 1)));
    });
    pptpForwardRules.forEach(function (rule) { lines.push(rule); });
    lines.push('# فقط دسترسی به شبکه‌های بالا مجاز شده؛ دسترسی مدیریتی به خود روتر عمداً باز نشده است.');
    lines.push('# PPTP از TCP/1723 و GRE (IP protocol 47) استفاده می‌کند؛ هر دو باید از NAT/Firewall بالادست عبور کنند.');
    return {
      ok: true,
      server: lines.join('\n') + '\n',
      rollback: [
        '# Rollback فقط کاربر و قواعد ساخته‌شده با همین نام را حذف می‌کند.',
        '/ip firewall filter remove [find where comment~' + q(tag + '-') + ']',
        '/ppp secret remove [find where comment=' + q(tag + '-USER') + ']',
        '/ppp profile remove [find where comment=' + q(tag + '-PROFILE') + ']',
        '# برای غیرفعال‌کردن PPTP Server، ابتدا مطمئن شوید هیچ کاربر Legacy دیگری به آن وابسته نیست؛ سپس دستی اجرا کنید:',
        '# /interface pptp-server server set enabled=no'
      ].join('\n') + '\n',
      warning: 'PPTP ناامن است؛ برای استفاده موقت و محدود به شبکه غیرحساس. پس از مهاجرت به IKEv2 یا WireGuard، حساب و سرویس را حذف/غیرفعال کنید.'
    };
  }


  function generateIpsecRoadWarriorServer(p) {
    p = p || {};
    var errors = [];
    if (['6', '7'].indexOf(String(p.routerosVersion)) === -1) errors.push('نسخه RouterOS باید 6 یا 7 باشد.');
    if (!safeName(p.name || 'ike2-rw')) errors.push('شناسه IKEv2 نامعتبر است.');
    if (!/^[A-Za-z0-9_.-]{1,31}$/.test(String(p.wanInterface || ''))) errors.push('نام Interface سمت WAN نامعتبر است.');
    var endpoint = String(p.publicEndpointAddress || '').trim();
    var endpointIsNumeric = /^(?:\\d{1,3}\\.){3}\\d{1,3}$/.test(endpoint);
    var endpointOk = endpointIsNumeric ? publicIp(endpoint) : /^[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$/.test(endpoint) &&
      endpoint.indexOf('..') === -1 && endpoint.split('.').every(function (label) {
        return label.length > 0 && label.length <= 63 && /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/.test(label);
      });
    if (!endpointOk) errors.push('Endpoint باید IPv4 عمومی یا نام DNS معتبر باشد.');
    if (p.cgnat === true) errors.push('CGNAT اتصال ورودی مستقیم IKEv2 را مسدود می‌کند.');
    if (p.behindNat === true && p.portForwardConfirmed !== true) errors.push('پشت NAT هستید؛ UDP 500/4500 و ESP باید به روتر هدایت شوند.');
    var locals = Array.isArray(p.allowedNetworks) ? p.allowedNetworks : [];
    if (!locals.length || locals.some(function (n) { return !cidr(n); })) errors.push('حداقل یک شبکه مجاز IPv4 CIDR لازم است.');
    var allowedRanges = locals.map(cidr).filter(Boolean);
    for (var ai = 0; ai < allowedRanges.length; ai++) {
      for (var aj = ai + 1; aj < allowedRanges.length; aj++) {
        if (overlap(allowedRanges[ai], allowedRanges[aj])) errors.push('شبکه‌های مجاز نباید تکراری یا هم‌پوشان باشند.');
      }
    }
    if (p.dns && !validIPv4(p.dns)) errors.push('DNS داخلی باید IPv4 معتبر باشد.');
    else if (p.dns && validIPv4(p.dns)) {
      var dnsNumber = ipNumber(p.dns);
      if (!allowedRanges.some(function (network) { return dnsNumber >= network.start && dnsNumber <= network.end; })) {
        errors.push('DNS داخلی باید داخل یکی از شبکه‌های مجاز Split Tunnel باشد تا کلاینت به آن دسترسی داشته باشد.');
      }
    }
    var start = validIPv4(p.poolStart) ? ipNumber(p.poolStart) : null;
    var end = validIPv4(p.poolEnd) ? ipNumber(p.poolEnd) : null;
    if (start === null || end === null || start > end) errors.push('بازه IP کلاینت‌ها معتبر نیست.');
    if (start !== null && end !== null) {
      var pool = { start: start, end: end };
      locals.forEach(function (n) { var c = cidr(n); if (c && overlap(pool, c)) errors.push('بازه IP کلاینت‌ها با شبکه مجاز ' + n + ' هم‌پوشانی دارد.'); });
    }
    var clients = Array.isArray(p.clients) ? p.clients : [];
    if (!clients.length) errors.push('حداقل یک نام گواهی/دستگاه لازم است.');
    var seen = {};
    clients.forEach(function (n) {
      if (!safeName(n)) errors.push('نام هر دستگاه فقط باید شامل حروف انگلیسی، عدد، نقطه، خط تیره و زیرخط باشد.');
      if (seen[n]) errors.push('نام دستگاه تکراری است: ' + n);
      seen[n] = true;
    });
    if (errors.length) return fail(errors.join('\n'));

    var name = p.name || 'ike2-rw', tag = 'IKE2-RW-' + name;
    var poolName = name + '-pool', modeName = name + '-mode', groupName = name + '-group';
    var profile = name + '-profile', proposal = name + '-proposal', peer = name + '-peer';
    var poolCidr = p.poolCidr || '192.168.77.0/24';
    var poolParsed = cidr(poolCidr);
    if (!poolParsed || start <= poolParsed.start || end >= poolParsed.end || start < poolParsed.start || end > poolParsed.end) return fail('بازه IP کلاینت باید داخل Pool CIDR باشد و Network/Broadcast را شامل نشود.');
    if (locals.some(function (n) { return overlap(poolParsed, cidr(n)); })) return fail('Pool کلاینت‌ها با شبکه‌های داخلی مجاز هم‌پوشانی دارد.');
    var san = validIPv4(endpoint) ? 'IP:' + endpoint : 'DNS:' + endpoint;
    var lines = [
      '# IKEv2 Road Warrior — certificate authentication — RouterOS v' + p.routerosVersion,
      '# هر دستگاه گواهی و کلید خصوصی مستقل دارد؛ کلیدها روی خود روتر ساخته می‌شوند.',
      '# فایل PKCS12 حاوی کلید خصوصی است؛ پس از Export با رمز قوی محافظت و فقط از مسیر امن منتقل شود.',
      '/certificate add name=' + q(name + '-ca') + ' common-name=' + q(name + '-ca') + ' key-usage=key-cert-sign,crl-sign',
      '/certificate sign [find name=' + q(name + '-ca') + '] ca-crl-host=' + endpoint,
      '/certificate add name=' + q(name + '-server') + ' common-name=' + q(endpoint) + ' subject-alt-name=' + q(san) + ' key-usage=tls-server',
      '/certificate sign [find name=' + q(name + '-server') + '] ca=' + q(name + '-ca'),
      '/ip pool add name=' + q(poolName) + ' ranges=' + p.poolStart + '-' + p.poolEnd,
      '/ip ipsec profile add name=' + q(profile) + ' hash-algorithm=sha256 enc-algorithm=aes-256 dh-group=modp2048 nat-traversal=yes dpd-interval=30s dpd-maximum-failures=5',
      '/ip ipsec proposal add name=' + q(proposal) + ' auth-algorithms=sha256 enc-algorithms=aes-256-cbc pfs-group=none',
      '/ip ipsec mode-config add name=' + q(modeName) + ' address-pool=' + q(poolName) + ' address-prefix-length=32 split-include=' + locals.join(',') + ' system-dns=no' + (p.dns && validIPv4(p.dns) ? ' static-dns=' + p.dns : ''),
      '/ip ipsec policy group add name=' + q(groupName),
      '/ip ipsec policy add template=yes group=' + q(groupName) + ' proposal=' + q(proposal) + ' src-address=0.0.0.0/0 dst-address=' + poolCidr,
      '/ip ipsec peer add name=' + q(peer) + ' exchange-mode=ike2 passive=yes profile=' + q(profile),
      '/ip ipsec identity add peer=' + q(peer) + ' auth-method=digital-signature certificate=' + q(name + '-server') + ' generate-policy=port-strict mode-config=' + q(modeName) + ' policy-template-group=' + q(groupName),
      '/ip firewall filter add chain=input src-address=' + poolCidr + ' action=drop place-before=0 comment=' + q(tag + '-MGMT-DROP'),
      '/ip firewall filter add chain=input in-interface=' + p.wanInterface + ' protocol=udp dst-port=500,4500 action=accept place-before=0 comment=' + q(tag + '-IKE'),
      '/ip firewall filter add chain=input in-interface=' + p.wanInterface + ' protocol=ipsec-esp action=accept place-before=0 comment=' + q(tag + '-ESP')
    ];
    // RouterOS place-before=0 inserts each new rule at the top. Emit forward rules
    // in reverse desired order so the final chain is ALLOW -> RETURN -> ISOLATE.
    var forwardRules = [
      '/ip firewall filter add chain=forward src-address=' + poolCidr + ' action=drop place-before=0 comment=' + q(tag + '-ISOLATE'),
      '/ip firewall filter add chain=forward dst-address=' + poolCidr + ' connection-state=established,related action=accept place-before=0 comment=' + q(tag + '-RETURN')
    ];
    locals.forEach(function (network, i) {
      lines.push('/ip firewall nat add chain=srcnat src-address=' + poolCidr + ' dst-address=' + network + ' action=accept place-before=0 comment=' + q(tag + '-NAT-' + (i + 1)));
      forwardRules.push('/ip firewall filter add chain=forward src-address=' + poolCidr + ' dst-address=' + network + ' action=accept place-before=0 comment=' + q(tag + '-ALLOW-' + (i + 1)));
    });
    forwardRules.forEach(function (rule) { lines.push(rule); });
    var exports = [
      '# Export CA certificate separately for Windows/iOS/Android trust installation.',
      '/certificate export-certificate [find name=' + q(name + '-ca') + '] file-name=' + q(name + '-ca') + ' type=pem'
    ];
    clients.forEach(function (client) {
      lines.push('/certificate add name=' + q(name + '-' + client) + ' common-name=' + q(client) + ' key-usage=tls-client');
      lines.push('/certificate sign [find name=' + q(name + '-' + client) + '] ca=' + q(name + '-ca') + ' name=' + q(name + '-' + client));
      exports.push('# Client ' + client + ': replace export passphrase locally with a unique strong value.');
      exports.push('/certificate export-certificate [find name=' + q(name + '-' + client) + '] type=pkcs12 export-passphrase="REPLACE_LOCALLY_WITH_UNIQUE_P12_PASSPHRASE" file-name=' + q(name + '-' + client));
    });
    var rollback = [
      '# Rollback IKEv2 Road Warrior — verify active sessions before removing certificates.',
      '/ip firewall filter remove [find where comment~' + q(tag + '-') + ']',
      '/ip firewall nat remove [find where comment~' + q(tag + '-') + ']',
      '/ip ipsec identity remove [find where peer=' + q(peer) + ']',
      '/ip ipsec peer remove [find where name=' + q(peer) + ']',
      '/ip ipsec policy remove [find where group=' + q(groupName) + ']',
      '/ip ipsec policy group remove [find where name=' + q(groupName) + ']',
      '/ip ipsec mode-config remove [find where name=' + q(modeName) + ']',
      '/ip pool remove [find where name=' + q(poolName) + ']',
      '/ip ipsec proposal remove [find where name=' + q(proposal) + ']',
      '/ip ipsec profile remove [find where name=' + q(profile) + ']'
    ];
    clients.forEach(function (client) {
      rollback.push('/certificate revoke [find name=' + q(name + '-' + client) + ']');
      rollback.push('/certificate remove [find name=' + q(name + '-' + client) + ']');
    });
    rollback.push('/certificate remove [find name=' + q(name + '-server') + ']');
    rollback.push('/certificate remove [find name=' + q(name + '-ca') + ']');
    return {
      ok: true, server: lines.join('\n') + '\n', clientExports: exports.join('\n') + '\n',
      rollback: rollback.join('\n') + '\n',
      warning: 'کلیدهای خصوصی روی RouterOS ساخته می‌شوند و فایل‌های PKCS12 شامل کلید خصوصی‌اند. Passphrase را فقط در فایل محلی جایگزین و فایل‌ها را امن منتقل کنید. ابتدا CA را روی کلاینت‌ها Trusted کنید.'
    };
  }

  return {
    validateIpsecPair: validateIpsecPair,
    generateIpsecSiteToSitePair: generateIpsecSiteToSitePair,
    generateIpsecRoadWarriorServer: generateIpsecRoadWarriorServer,
    validatePptpServer: validatePptpServer,
    generatePptpLegacyServer: generatePptpLegacyServer
  };
});
 + variable + ' 0] } else={ ' + menu + ' add chain=' + chain + ' action=accept disabled=yes comment=' + q(comment) + ' }'
    ];
  }

  function anchorPlace(comment) { return ' place-before=[find where comment=' + q(comment) + ']'; }
  function removeAnchor(menu, comment) { return menu + ' remove [find where comment=' + q(comment) + ']'; }

  function validateIpsecPair(a, b) {
    if (!a || !b) return ['هر دو پیکربندی روتر لازم است.'];
    var errors = [];
    [a, b].forEach(function (c, i) {
      var label = i === 0 ? 'Router A' : 'Router B', p = c.vpn || {};
      if (['6', '7'].indexOf(String(c.routerosVersion)) === -1) errors.push(label + ': نسخه RouterOS باید 6 یا 7 باشد.');
      if (c.multiWan && c.multiWan.enabled) errors.push(label + ': ترکیب Multi-WAN و IPsec تا پیاده‌سازی Policy Routing مسدود است.');
      if (p.protocol !== 'ipsec-ikev2' || p.mode !== 'site-to-site') errors.push(label + ': پروتکل باید IPsec/IKEv2 و حالت Site-to-Site باشد.');
      if (!safeName(p.ipsecName || 'ipsec-s2s')) errors.push(label + ': نام IPsec نامعتبر است.');
      if (!publicIp(p.publicEndpointAddress)) errors.push(label + ': برای Endpoint فقط IPv4 عمومی مستقیم وارد کنید؛ DDNS باید پیش از تولید به IP عمومی resolve شود.');
      if (p.cgnat === true) errors.push(label + ': CGNAT برای اتصال ورودی مستقیم مناسب نیست.');
      if (p.behindNat === true && p.portForwardConfirmed !== true) errors.push(label + ': NAT بالادست است؛ UDP 500/4500 و ESP باید به MikroTik هدایت شوند.');
      if (!/^[A-Za-z0-9_.-]{1,31}$/.test(String(p.wanInterface || ''))) errors.push(label + ': نام Interface سمت WAN نامعتبر است.');
      var locals = Array.isArray(p.localNetworks) ? p.localNetworks : [];
      var remotes = Array.isArray(p.remoteNetworks) ? p.remoteNetworks : [];
      if (!locals.length || locals.some(function (n) { return !cidr(n); })) errors.push(label + ': شبکه‌های محلی باید IPv4 CIDR معتبر باشند.');
      if (!remotes.length || remotes.some(function (n) { return !cidr(n); })) errors.push(label + ': شبکه‌های سمت مقابل باید IPv4 CIDR معتبر باشند.');
      var all = locals.concat(remotes).map(cidr).filter(Boolean);
      for (var x = 0; x < all.length; x++) for (var y = x + 1; y < all.length; y++) {
        if (overlap(all[x], all[y])) errors.push(label + ': شبکه‌های محلی و راه‌دور نباید هم‌پوشانی داشته باشند.');
      }
    });
    if (a && b && a.vpn && b.vpn) {
      if (a.vpn.publicEndpointAddress === b.vpn.publicEndpointAddress) errors.push('Endpoint دو روتر نباید یکسان باشد.');
      var an = a.vpn.localNetworks || [], ar = a.vpn.remoteNetworks || [];
      var bn = b.vpn.localNetworks || [], br = b.vpn.remoteNetworks || [];
      if (JSON.stringify(an.slice().sort()) !== JSON.stringify(br.slice().sort()) ||
          JSON.stringify(ar.slice().sort()) !== JSON.stringify(bn.slice().sort())) {
        errors.push('شبکه‌های Local/Remote دو روتر باید دقیقاً معکوس یکدیگر باشند.');
      }
      if (a.vpn.listenPort && Number(a.vpn.listenPort) !== 500) errors.push('IKEv2 در این مولد از پورت استاندارد UDP/500 و NAT-T UDP/4500 استفاده می‌کند.');
      if (b.vpn.listenPort && Number(b.vpn.listenPort) !== 500) errors.push('IKEv2 در این مولد از پورت استاندارد UDP/500 و NAT-T UDP/4500 استفاده می‌کند.');
    }
    return errors;
  }

  function generateIpsecSiteToSitePair(configA, configB) {
    var errors = validateIpsecPair(configA, configB);
    if (errors.length) return fail(errors.join('\n'));
    var a = clone(configA), b = clone(configB), pa = a.vpn, pb = b.vpn;
    function build(local, remote, side) {
      var p = local.vpn, other = remote.vpn, version = String(local.routerosVersion);
      var name = p.ipsecName || 'ipsec-s2s', tag = 'IPSEC-' + name + '-' + side;
      var peer = name + '-peer', profile = name + '-profile', proposal = name + '-proposal';
      var identity = name + '-identity';
      var lines = [
        '# IPsec/IKEv2 Site-to-Site — RouterOS v' + version + ' — ' + side,
        '# PSK را فقط در همین فایل محلی، پیش از Import، با یک Secret تصادفی قوی جایگزین کنید.',
        '# مقدار placeholder محرمانه نیست و نباید در JSON یا چت ذخیره شود.',
        '/ip ipsec profile add name=' + q(profile) + ' hash-algorithm=sha256 enc-algorithm=aes-256 dh-group=modp2048 nat-traversal=yes dpd-interval=30s dpd-maximum-failures=5 comment=' + q(tag + '-PROFILE'),
        '/ip ipsec proposal add name=' + q(proposal) + ' auth-algorithms=sha256 enc-algorithms=aes-256-cbc pfs-group=modp2048 lifetime=1h comment=' + q(tag + '-PROPOSAL'),
        '/ip ipsec peer add name=' + q(peer) + ' address=' + other.publicEndpointAddress + '/32 exchange-mode=ike2 profile=' + q(profile) + ' send-initial-contact=yes comment=' + q(tag + '-PEER'),
        '/ip ipsec identity add peer=' + q(peer) + ' auth-method=pre-shared-key secret="REPLACE_LOCALLY_WITH_A_LONG_RANDOM_PSK" generate-policy=no comment=' + q(tag + '-IDENTITY')
      ];
      p.localNetworks.forEach(function (src, i) {
        p.remoteNetworks.forEach(function (dst, j) {
          lines.push('/ip ipsec policy add peer=' + q(peer) + ' src-address=' + src + ' dst-address=' + dst +
            ' tunnel=yes action=encrypt level=require ipsec-protocols=esp proposal=' + q(proposal) +
            ' comment=' + q(tag + '-POLICY-' + (i + 1) + '-' + (j + 1)));
          lines.push('/ip firewall nat add chain=srcnat src-address=' + src + ' dst-address=' + dst +
            ' action=accept place-before=0 comment=' + q(tag + '-NAT-' + (i + 1) + '-' + (j + 1)));
        });
      });
      lines.push('/ip firewall filter add chain=input in-interface=' + p.wanInterface + ' protocol=udp dst-port=500,4500 src-address=' + other.publicEndpointAddress + ' action=accept place-before=0 comment=' + q(tag + '-IKE'));
      lines.push('/ip firewall filter add chain=input in-interface=' + p.wanInterface + ' protocol=ipsec-esp src-address=' + other.publicEndpointAddress + ' action=accept place-before=0 comment=' + q(tag + '-ESP'));
      // Decrypted remote LAN traffic must not reach router services by default.
      p.remoteNetworks.forEach(function (network, index) {
        lines.push('/ip firewall filter add chain=input src-address=' + network + ' action=drop place-before=0 comment=' + q(tag + '-MGMT-DROP-' + (index + 1)));
      });
      lines.push('/ip firewall filter add chain=forward ipsec-policy=in,ipsec action=accept place-before=0 comment=' + q(tag + '-FASTTRACK-IN'));
      lines.push('/ip firewall filter add chain=forward ipsec-policy=out,ipsec action=accept place-before=0 comment=' + q(tag + '-FASTTRACK-OUT'));
      lines.push('# دسترسی مدیریتی روتر از تونل باز نمی‌شود؛ فقط شبکه‌های policy شده رمزنگاری می‌شوند.');
      lines.push('# NTP روی هر دو روتر فعال و ساعت‌ها همگام باشند.');
      return lines.join('\n') + '\n';
    }
    function rollback(local, side) {
      var p = local.vpn, tag = 'IPSEC-' + (p.ipsecName || 'ipsec-s2s') + '-' + side;
      return [
        '# Rollback فقط برای اشیای دارای Comment tag همین تونل',
        '/ip firewall filter remove [find where comment~' + q(tag + '-IKE') + ']',
        '/ip firewall filter remove [find where comment~' + q(tag + '-ESP') + ']',
        '/ip firewall filter remove [find where comment~' + q(tag + '-MGMT-DROP-') + ']',
        '/ip firewall nat remove [find where comment~' + q(tag + '-NAT-') + ']',
        '/ip ipsec policy remove [find where comment~' + q(tag + '-POLICY-') + ']',
        '/ip ipsec identity remove [find where comment=' + q(tag + '-IDENTITY') + ']',
        '/ip ipsec peer remove [find where comment=' + q(tag + '-PEER') + ']',
        '/ip ipsec proposal remove [find where comment=' + q(tag + '-PROPOSAL') + ']',
        '/ip ipsec profile remove [find where comment=' + q(tag + '-PROFILE') + ']'
      ].join('\n') + '\n';
    }
    return {
      ok: true,
      routerA: build(a, b, 'A'),
      routerB: build(b, a, 'B'),
      rollbackA: rollback(a, 'A'),
      rollbackB: rollback(b, 'B'),
      warning: 'قبل از Import، placeholder مربوط به PSK را در دو فایل محلی با دقیقاً یک Secret تصادفی قوی جایگزین کنید. هرگز Secret را در ابزار یا JSON وارد نکنید.'
    };
  }

  function validatePptpServer(p) {
    var errors = [];
    p = p || {};
    if (p.enabled !== true) errors.push('برای تولید PPTP باید گزینه فعال‌سازی را تأیید کنید.');
    if (p.acknowledgeInsecure !== true) errors.push('PPTP ناامن و منسوخ است؛ برای تولید باید هشدار Legacy را صریحاً تأیید کنید.');
    if (!safeName(p.username)) errors.push('نام کاربر PPTP نامعتبر است؛ فقط حروف انگلیسی، عدد، نقطه، خط تیره و زیرخط.');
    if (!validIPv4(p.localAddress) || !validIPv4(p.remoteAddress) || p.localAddress === p.remoteAddress) errors.push('Local Address و Remote Address باید دو IPv4 معتبر و متفاوت باشند.');
    if (!Array.isArray(p.allowedNetworks) || !p.allowedNetworks.length || p.allowedNetworks.some(function (x) { return !cidr(x); })) errors.push('حداقل یک شبکه مجاز IPv4 CIDR لازم است.');
    if (!/^[A-Za-z0-9_.-]{1,31}$/.test(String(p.wanInterface || ''))) errors.push('نام Interface سمت WAN نامعتبر است.');
    if (['6', '7'].indexOf(String(p.routerosVersion)) === -1) errors.push('نسخه RouterOS باید 6 یا 7 باشد.');
    return errors;
  }

  function generatePptpLegacyServer(p) {
    var errors = validatePptpServer(p);
    if (errors.length) return fail(errors.join('\n'));
    var name = p.username, profile = 'pptp-legacy-' + name, tag = 'PPTP-LEGACY-' + name;
    var lines = [
      '# هشدار امنیتی: PPTP/MPPE قدیمی و ضعیف است؛ فقط برای سازگاری موقت با دستگاه قدیمی.',
      '# از این تونل برای شبکه حساس، دسترسی مدیریتی یا عبور اطلاعات محرمانه استفاده نکنید.',
      '# قبل از Import، REPLACE... را در همین فایل محلی با رمز قوی و یکتا جایگزین کنید.',
      '/ppp profile add name=' + q(profile) + ' local-address=' + p.localAddress + ' remote-address=' + p.remoteAddress + ' use-encryption=yes only-one=yes address-list=' + q('PPTP-LEGACY-' + name) + ' comment=' + q(tag + '-PROFILE'),
      '/ppp secret add name=' + q(name) + ' password="REPLACE_LOCALLY_WITH_A_UNIQUE_PASSWORD" service=pptp profile=' + q(profile) + ' comment=' + q(tag + '-USER'),
      '/interface pptp-server server set enabled=yes authentication=mschap2 default-profile=' + q(profile) + ' max-mtu=1460 max-mru=1460',
      '/ip firewall filter add chain=input in-interface=' + p.wanInterface + ' protocol=tcp dst-port=1723 action=accept place-before=0 comment=' + q(tag + '-TCP'),
      '/ip firewall filter add chain=input in-interface=' + p.wanInterface + ' protocol=gre action=accept place-before=0 comment=' + q(tag + '-GRE')
    ];
    lines.push('/ip firewall filter add chain=input src-address-list=' + q('PPTP-LEGACY-' + name) + ' action=drop place-before=0 comment=' + q(tag + '-MGMT-DROP'));
    // place-before=0 reverses insertion order; build the final chain as allow -> return -> isolate.
    var pptpForwardRules = [
      '/ip firewall filter add chain=forward src-address-list=' + q('PPTP-LEGACY-' + name) + ' action=drop place-before=0 comment=' + q(tag + '-ISOLATE'),
      '/ip firewall filter add chain=forward dst-address-list=' + q('PPTP-LEGACY-' + name) + ' connection-state=established,related action=accept place-before=0 comment=' + q(tag + '-RETURN')
    ];
    p.allowedNetworks.forEach(function (network, i) {
      pptpForwardRules.push('/ip firewall filter add chain=forward src-address-list=' + q('PPTP-LEGACY-' + name) +
        ' dst-address=' + network + ' action=accept place-before=0 comment=' + q(tag + '-FWD-' + (i + 1)));
    });
    pptpForwardRules.forEach(function (rule) { lines.push(rule); });
    lines.push('# فقط دسترسی به شبکه‌های بالا مجاز شده؛ دسترسی مدیریتی به خود روتر عمداً باز نشده است.');
    lines.push('# PPTP از TCP/1723 و GRE (IP protocol 47) استفاده می‌کند؛ هر دو باید از NAT/Firewall بالادست عبور کنند.');
    return {
      ok: true,
      server: lines.join('\n') + '\n',
      rollback: [
        '# Rollback فقط کاربر و قواعد ساخته‌شده با همین نام را حذف می‌کند.',
        '/ip firewall filter remove [find where comment~' + q(tag + '-') + ']',
        '/ppp secret remove [find where comment=' + q(tag + '-USER') + ']',
        '/ppp profile remove [find where comment=' + q(tag + '-PROFILE') + ']',
        '# برای غیرفعال‌کردن PPTP Server، ابتدا مطمئن شوید هیچ کاربر Legacy دیگری به آن وابسته نیست؛ سپس دستی اجرا کنید:',
        '# /interface pptp-server server set enabled=no'
      ].join('\n') + '\n',
      warning: 'PPTP ناامن است؛ برای استفاده موقت و محدود به شبکه غیرحساس. پس از مهاجرت به IKEv2 یا WireGuard، حساب و سرویس را حذف/غیرفعال کنید.'
    };
  }


  function generateIpsecRoadWarriorServer(p) {
    p = p || {};
    var errors = [];
    if (['6', '7'].indexOf(String(p.routerosVersion)) === -1) errors.push('نسخه RouterOS باید 6 یا 7 باشد.');
    if (!safeName(p.name || 'ike2-rw')) errors.push('شناسه IKEv2 نامعتبر است.');
    if (!/^[A-Za-z0-9_.-]{1,31}$/.test(String(p.wanInterface || ''))) errors.push('نام Interface سمت WAN نامعتبر است.');
    var endpoint = String(p.publicEndpointAddress || '').trim();
    var endpointIsNumeric = /^(?:\\d{1,3}\\.){3}\\d{1,3}$/.test(endpoint);
    var endpointOk = endpointIsNumeric ? publicIp(endpoint) : /^[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$/.test(endpoint) &&
      endpoint.indexOf('..') === -1 && endpoint.split('.').every(function (label) {
        return label.length > 0 && label.length <= 63 && /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/.test(label);
      });
    if (!endpointOk) errors.push('Endpoint باید IPv4 عمومی یا نام DNS معتبر باشد.');
    if (p.cgnat === true) errors.push('CGNAT اتصال ورودی مستقیم IKEv2 را مسدود می‌کند.');
    if (p.behindNat === true && p.portForwardConfirmed !== true) errors.push('پشت NAT هستید؛ UDP 500/4500 و ESP باید به روتر هدایت شوند.');
    var locals = Array.isArray(p.allowedNetworks) ? p.allowedNetworks : [];
    if (!locals.length || locals.some(function (n) { return !cidr(n); })) errors.push('حداقل یک شبکه مجاز IPv4 CIDR لازم است.');
    var allowedRanges = locals.map(cidr).filter(Boolean);
    for (var ai = 0; ai < allowedRanges.length; ai++) {
      for (var aj = ai + 1; aj < allowedRanges.length; aj++) {
        if (overlap(allowedRanges[ai], allowedRanges[aj])) errors.push('شبکه‌های مجاز نباید تکراری یا هم‌پوشان باشند.');
      }
    }
    if (p.dns && !validIPv4(p.dns)) errors.push('DNS داخلی باید IPv4 معتبر باشد.');
    else if (p.dns && validIPv4(p.dns)) {
      var dnsNumber = ipNumber(p.dns);
      if (!allowedRanges.some(function (network) { return dnsNumber >= network.start && dnsNumber <= network.end; })) {
        errors.push('DNS داخلی باید داخل یکی از شبکه‌های مجاز Split Tunnel باشد تا کلاینت به آن دسترسی داشته باشد.');
      }
    }
    var start = validIPv4(p.poolStart) ? ipNumber(p.poolStart) : null;
    var end = validIPv4(p.poolEnd) ? ipNumber(p.poolEnd) : null;
    if (start === null || end === null || start > end) errors.push('بازه IP کلاینت‌ها معتبر نیست.');
    if (start !== null && end !== null) {
      var pool = { start: start, end: end };
      locals.forEach(function (n) { var c = cidr(n); if (c && overlap(pool, c)) errors.push('بازه IP کلاینت‌ها با شبکه مجاز ' + n + ' هم‌پوشانی دارد.'); });
    }
    var clients = Array.isArray(p.clients) ? p.clients : [];
    if (!clients.length) errors.push('حداقل یک نام گواهی/دستگاه لازم است.');
    var seen = {};
    clients.forEach(function (n) {
      if (!safeName(n)) errors.push('نام هر دستگاه فقط باید شامل حروف انگلیسی، عدد، نقطه، خط تیره و زیرخط باشد.');
      if (seen[n]) errors.push('نام دستگاه تکراری است: ' + n);
      seen[n] = true;
    });
    if (errors.length) return fail(errors.join('\n'));

    var name = p.name || 'ike2-rw', tag = 'IKE2-RW-' + name;
    var poolName = name + '-pool', modeName = name + '-mode', groupName = name + '-group';
    var profile = name + '-profile', proposal = name + '-proposal', peer = name + '-peer';
    var poolCidr = p.poolCidr || '192.168.77.0/24';
    var poolParsed = cidr(poolCidr);
    if (!poolParsed || start <= poolParsed.start || end >= poolParsed.end || start < poolParsed.start || end > poolParsed.end) return fail('بازه IP کلاینت باید داخل Pool CIDR باشد و Network/Broadcast را شامل نشود.');
    if (locals.some(function (n) { return overlap(poolParsed, cidr(n)); })) return fail('Pool کلاینت‌ها با شبکه‌های داخلی مجاز هم‌پوشانی دارد.');
    var san = validIPv4(endpoint) ? 'IP:' + endpoint : 'DNS:' + endpoint;
    var lines = [
      '# IKEv2 Road Warrior — certificate authentication — RouterOS v' + p.routerosVersion,
      '# هر دستگاه گواهی و کلید خصوصی مستقل دارد؛ کلیدها روی خود روتر ساخته می‌شوند.',
      '# فایل PKCS12 حاوی کلید خصوصی است؛ پس از Export با رمز قوی محافظت و فقط از مسیر امن منتقل شود.',
      '/certificate add name=' + q(name + '-ca') + ' common-name=' + q(name + '-ca') + ' key-usage=key-cert-sign,crl-sign',
      '/certificate sign [find name=' + q(name + '-ca') + '] ca-crl-host=' + endpoint,
      '/certificate add name=' + q(name + '-server') + ' common-name=' + q(endpoint) + ' subject-alt-name=' + q(san) + ' key-usage=tls-server',
      '/certificate sign [find name=' + q(name + '-server') + '] ca=' + q(name + '-ca'),
      '/ip pool add name=' + q(poolName) + ' ranges=' + p.poolStart + '-' + p.poolEnd,
      '/ip ipsec profile add name=' + q(profile) + ' hash-algorithm=sha256 enc-algorithm=aes-256 dh-group=modp2048 nat-traversal=yes dpd-interval=30s dpd-maximum-failures=5',
      '/ip ipsec proposal add name=' + q(proposal) + ' auth-algorithms=sha256 enc-algorithms=aes-256-cbc pfs-group=none',
      '/ip ipsec mode-config add name=' + q(modeName) + ' address-pool=' + q(poolName) + ' address-prefix-length=32 split-include=' + locals.join(',') + ' system-dns=no' + (p.dns && validIPv4(p.dns) ? ' static-dns=' + p.dns : ''),
      '/ip ipsec policy group add name=' + q(groupName),
      '/ip ipsec policy add template=yes group=' + q(groupName) + ' proposal=' + q(proposal) + ' src-address=0.0.0.0/0 dst-address=' + poolCidr,
      '/ip ipsec peer add name=' + q(peer) + ' exchange-mode=ike2 passive=yes profile=' + q(profile),
      '/ip ipsec identity add peer=' + q(peer) + ' auth-method=digital-signature certificate=' + q(name + '-server') + ' generate-policy=port-strict mode-config=' + q(modeName) + ' policy-template-group=' + q(groupName),
      '/ip firewall filter add chain=input src-address=' + poolCidr + ' action=drop place-before=0 comment=' + q(tag + '-MGMT-DROP'),
      '/ip firewall filter add chain=input in-interface=' + p.wanInterface + ' protocol=udp dst-port=500,4500 action=accept place-before=0 comment=' + q(tag + '-IKE'),
      '/ip firewall filter add chain=input in-interface=' + p.wanInterface + ' protocol=ipsec-esp action=accept place-before=0 comment=' + q(tag + '-ESP')
    ];
    // RouterOS place-before=0 inserts each new rule at the top. Emit forward rules
    // in reverse desired order so the final chain is ALLOW -> RETURN -> ISOLATE.
    var forwardRules = [
      '/ip firewall filter add chain=forward src-address=' + poolCidr + ' action=drop place-before=0 comment=' + q(tag + '-ISOLATE'),
      '/ip firewall filter add chain=forward dst-address=' + poolCidr + ' connection-state=established,related action=accept place-before=0 comment=' + q(tag + '-RETURN')
    ];
    locals.forEach(function (network, i) {
      lines.push('/ip firewall nat add chain=srcnat src-address=' + poolCidr + ' dst-address=' + network + ' action=accept place-before=0 comment=' + q(tag + '-NAT-' + (i + 1)));
      forwardRules.push('/ip firewall filter add chain=forward src-address=' + poolCidr + ' dst-address=' + network + ' action=accept place-before=0 comment=' + q(tag + '-ALLOW-' + (i + 1)));
    });
    forwardRules.forEach(function (rule) { lines.push(rule); });
    var exports = [
      '# Export CA certificate separately for Windows/iOS/Android trust installation.',
      '/certificate export-certificate [find name=' + q(name + '-ca') + '] file-name=' + q(name + '-ca') + ' type=pem'
    ];
    clients.forEach(function (client) {
      lines.push('/certificate add name=' + q(name + '-' + client) + ' common-name=' + q(client) + ' key-usage=tls-client');
      lines.push('/certificate sign [find name=' + q(name + '-' + client) + '] ca=' + q(name + '-ca') + ' name=' + q(name + '-' + client));
      exports.push('# Client ' + client + ': replace export passphrase locally with a unique strong value.');
      exports.push('/certificate export-certificate [find name=' + q(name + '-' + client) + '] type=pkcs12 export-passphrase="REPLACE_LOCALLY_WITH_UNIQUE_P12_PASSPHRASE" file-name=' + q(name + '-' + client));
    });
    var rollback = [
      '# Rollback IKEv2 Road Warrior — verify active sessions before removing certificates.',
      '/ip firewall filter remove [find where comment~' + q(tag + '-') + ']',
      '/ip firewall nat remove [find where comment~' + q(tag + '-') + ']',
      '/ip ipsec identity remove [find where peer=' + q(peer) + ']',
      '/ip ipsec peer remove [find where name=' + q(peer) + ']',
      '/ip ipsec policy remove [find where group=' + q(groupName) + ']',
      '/ip ipsec policy group remove [find where name=' + q(groupName) + ']',
      '/ip ipsec mode-config remove [find where name=' + q(modeName) + ']',
      '/ip pool remove [find where name=' + q(poolName) + ']',
      '/ip ipsec proposal remove [find where name=' + q(proposal) + ']',
      '/ip ipsec profile remove [find where name=' + q(profile) + ']'
    ];
    clients.forEach(function (client) {
      rollback.push('/certificate revoke [find name=' + q(name + '-' + client) + ']');
      rollback.push('/certificate remove [find name=' + q(name + '-' + client) + ']');
    });
    rollback.push('/certificate remove [find name=' + q(name + '-server') + ']');
    rollback.push('/certificate remove [find name=' + q(name + '-ca') + ']');
    return {
      ok: true, server: lines.join('\n') + '\n', clientExports: exports.join('\n') + '\n',
      rollback: rollback.join('\n') + '\n',
      warning: 'کلیدهای خصوصی روی RouterOS ساخته می‌شوند و فایل‌های PKCS12 شامل کلید خصوصی‌اند. Passphrase را فقط در فایل محلی جایگزین و فایل‌ها را امن منتقل کنید. ابتدا CA را روی کلاینت‌ها Trusted کنید.'
    };
  }

  return {
    validateIpsecPair: validateIpsecPair,
    generateIpsecSiteToSitePair: generateIpsecSiteToSitePair,
    generateIpsecRoadWarriorServer: generateIpsecRoadWarriorServer,
    validatePptpServer: validatePptpServer,
    generatePptpLegacyServer: generatePptpLegacyServer
  };
});
