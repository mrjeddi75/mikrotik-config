/*
 * vpn.js — مدل داده و اعتبارسنجی مستقل VPN برای RouterOS
 * Pure validation; no DOM, network access, key generation or secret storage.
 */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory();
  } else {
    root.MikroTikVpn = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var IFACE_RE = /^[A-Za-z0-9_.-]{1,31}$/;
  var NAME_RE = /^[A-Za-z0-9_.-]{1,32}$/;
  var KEY_RE = /^[A-Za-z0-9+/]{43}=$/;

  function defaultPlan() {
    return {
      enabled: false,
      protocol: 'wireguard',
      mode: 'site-to-site',
      interfaceName: 'wireguard1',
      listenPort: 51820,
      tunnelAddress: '',
      localNetworks: [],
      remoteNetworks: [],
      endpointAddress: '',
      endpointPort: 51820,
      publicEndpointAddress: '',
      localPublicKey: '',
      peers: [],
      access: { allowRouterManagement: false, allowedNetworks: [] }
    };
  }

  function ipv4Number(ip) {
    var parts = String(ip || '').trim().split('.');
    if (parts.length !== 4) return null;
    var n = 0;
    for (var i = 0; i < 4; i++) {
      if (!/^\d{1,3}$/.test(parts[i]) || Number(parts[i]) > 255 ||
          (parts[i].length > 1 && parts[i][0] === '0')) return null;
      n = n * 256 + Number(parts[i]);
    }
    return n;
  }

  function parseCidr(value) {
    var parts = String(value || '').trim().split('/');
    if (parts.length !== 2) return null;
    var ip = ipv4Number(parts[0]), prefix = Number(parts[1]);
    if (ip === null || !/^\d{1,2}$/.test(parts[1]) || !Number.isInteger(prefix) || prefix < 0 || prefix > 32) return null;
    var size = Math.pow(2, 32 - prefix);
    var start = Math.floor(ip / size) * size;
    return { start: start, end: start + size - 1, prefix: prefix, ip: ip };
  }

  function overlaps(a, b) {
    return !!(a && b && a.start <= b.end && b.start <= a.end);
  }

  function validEndpoint(value) {
    var s = String(value || '').trim();
    if (!s || s.length > 253 || /[\s/:]/.test(s)) return false;
    if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(s)) return ipv4Number(s) !== null;
    if (ipv4Number(s) !== null) return true;
    if (!/^[A-Za-z0-9.-]+$/.test(s) || s.indexOf('..') !== -1) return false;
    return s.split('.').every(function (label) {
      return label.length >= 1 && label.length <= 63 &&
        /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/.test(label);
    });
  }

  function validate(plan, routerosVersion, localNetworks) {
    var p = plan || {}, issues = [];
    function error(field, message) { issues.push({ level: 'error', field: field, message: message }); }
    function warning(field, message) { issues.push({ level: 'warning', field: field, message: message }); }
    if (p.enabled !== true) return issues;

    // WireGuard Site-to-Site and Road Warrior are supported by the 5.2 workflow.
    if (p.protocol !== 'wireguard') error('vpn.protocol', 'در زیرمرحله ۵.۲ فقط WireGuard پشتیبانی می‌شود؛ IPsec/IKEv2 در زیرمرحله مستقل پیاده‌سازی خواهد شد.');
    if (p.access && p.access.allowRouterManagement === true) error('vpn.access.allowRouterManagement', 'دسترسی مدیریتی از VPN در این مرحله پشتیبانی نمی‌شود؛ آن را غیرفعال کنید.');

    if (['wireguard', 'ipsec-ikev2'].indexOf(p.protocol) === -1) {
      error('vpn.protocol', 'پروتکل VPN پشتیبانی‌نشده است.');
    }
    if (p.protocol === 'wireguard' && routerosVersion !== '7') {
      error('vpn.protocol', 'WireGuard فقط در RouterOS v7 پشتیبانی می‌شود؛ برای RouterOS v6 باید IPsec/IKEv2 انتخاب شود.');
    }
    if (['site-to-site', 'road-warrior'].indexOf(p.mode) === -1) {
      error('vpn.mode', 'نوع ارتباط باید Site-to-Site یا Remote Access باشد.');
    }
    if (!IFACE_RE.test(String(p.interfaceName || ''))) {
      error('vpn.interfaceName', 'نام اینترفیس VPN نامعتبر است.');
    }
    function validPort(value) {
      var n = Number(value);
      return Number.isInteger(n) && n >= 1 && n <= 65535;
    }
    if (!validPort(p.listenPort)) error('vpn.listenPort', 'پورت Listen باید عددی بین 1 تا 65535 باشد.');
    if (p.protocol === 'wireguard' && !validPort(p.endpointPort)) {
      error('vpn.endpointPort', 'پورت Endpoint باید عددی بین 1 تا 65535 باشد.');
    }

    var tunnel = parseCidr(p.tunnelAddress);
    if (!tunnel || tunnel.prefix < 16 || tunnel.prefix > 30) {
      error('vpn.tunnelAddress', 'آدرس تونل باید IPv4 CIDR معتبر با Prefix بین /16 و /30 باشد.');
    }

    var locals = Array.isArray(p.localNetworks) ? p.localNetworks.slice() : [];
    (Array.isArray(localNetworks) ? localNetworks : []).forEach(function (value) {
      var candidate = parseCidr(value);
      var alreadyPresent = locals.some(function (item) {
        var existing = parseCidr(item);
        return candidate && existing && candidate.start === existing.start && candidate.end === existing.end;
      });
      if (!alreadyPresent) locals.push(value);
    });
    if (locals.length === 0) error('vpn.localNetworks', 'حداقل یک شبکه محلی پشت روتر را مشخص کنید.');
    var remote = Array.isArray(p.remoteNetworks) ? p.remoteNetworks : [];
    var allowed = p.access && Array.isArray(p.access.allowedNetworks) ? p.access.allowedNetworks : [];
    var seen = [];
    function checkNetworkList(list, field, label, compareOverlap) {
      list.forEach(function (value, index) {
        var parsed = parseCidr(value);
        if (!parsed) {
          error(field + '.' + index, label + ' باید IPv4 CIDR معتبر باشد؛ نمونه: 192.168.20.0/24.');
          return;
        }
        if (compareOverlap !== false) {
          seen.forEach(function (previous) {
            if (overlaps(parsed, previous.parsed)) {
              error(field + '.' + index, 'این شبکه با ' + previous.field + ' هم‌پوشانی دارد؛ شبکه‌های تونل و دو سمت VPN باید مجزا باشند.');
            }
          });
          seen.push({ parsed: parsed, field: field + '.' + index });
        }
        return parsed;
      });
    }
    checkNetworkList(locals, 'vpn.localNetworks', 'شبکه محلی', true);
    checkNetworkList(remote, 'vpn.remoteNetworks', 'شبکه سمت مقابل', true);
    checkNetworkList(allowed, 'vpn.access.allowedNetworks', 'شبکه مجاز', false);
    if (allowed.length) {
      allowed.forEach(function (value, index) {
        var range = parseCidr(value);
        if (range && locals.length && !locals.some(function (local) {
          var localRange = parseCidr(local);
          return localRange && range.start >= localRange.start && range.end <= localRange.end;
        })) {
          error('vpn.access.allowedNetworks.' + index, 'شبکه مجاز باید داخل یکی از شبکه‌های محلی تعریف‌شده باشد.');
        }
      });
    }
    if (tunnel) {
      seen.forEach(function (entry) {
        if (overlaps(tunnel, entry.parsed)) {
          error('vpn.tunnelAddress', 'Subnet تونل با ' + entry.field + ' هم‌پوشانی دارد.');
        }
      });
    }

    if (p.mode === 'site-to-site') {
      if (!Array.isArray(p.peers) || p.peers.length !== 1) error('vpn.peers', 'برای Site-to-Site باید دقیقاً یک Peer سمت مقابل تعریف کنید.');
      if (!p.access || !Array.isArray(p.access.allowedNetworks) || p.access.allowedNetworks.length === 0) error('vpn.access.allowedNetworks', 'برای امنیت، حداقل یک شبکه محلی مجاز برای دسترسی از سمت مقابل را صریحاً انتخاب کنید.');
      if (p.peers && p.peers[0] && !String(p.peers[0].publicKey || '').trim()) error('vpn.peers.0.publicKey', 'Public Key سمت مقابل را پس از ساخت Interface در روتر مقابل وارد کنید.');
      if (!validEndpoint(p.endpointAddress)) error('vpn.endpointAddress', 'برای Site-to-Site آدرس IP یا نام دامنه معتبر سمت مقابل لازم است.');
      if (!Array.isArray(p.remoteNetworks) || p.remoteNetworks.length === 0) error('vpn.remoteNetworks', 'حداقل یک شبکه LAN/VLAN در سمت مقابل وارد کنید.');
    } else if (p.mode === 'road-warrior') {
      if (!validEndpoint(p.publicEndpointAddress)) error('vpn.publicEndpointAddress', 'برای Road Warrior آدرس عمومی IP یا DDNS سرور لازم است.');
      if (!Array.isArray(p.peers) || p.peers.length === 0) error('vpn.peers', 'برای Remote Access حداقل یک دستگاه/Peer تعریف کنید.');
      if (!allowed.length) error('vpn.access.allowedNetworks', 'برای Split Tunnel حداقل یک شبکه داخلی مجاز را صریحاً انتخاب کنید.');
      if (p.clientDns && ipv4Number(p.clientDns) === null) error('vpn.clientDns', 'DNS کلاینت باید یک آدرس IPv4 معتبر باشد.');
    }

    var peers = Array.isArray(p.peers) ? p.peers : [];
    var peerNames = {}, peerAddresses = {}, peerKeys = {};
    peers.forEach(function (peer, index) {
      var row = 'vpn.peers.' + index;
      if (!peer || typeof peer !== 'object') {
        error(row, 'اطلاعات Peer نامعتبر است.');
        return;
      }
      var name = String(peer.name || '').trim();
      if (!NAME_RE.test(name)) error(row + '.name', 'نام Peer فقط می‌تواند شامل حروف انگلیسی، عدد، نقطه، خط تیره و زیرخط باشد.');
      else if (peerNames[name]) error(row + '.name', 'نام Peer تکراری است.');
      peerNames[name] = true;

      var address = String(peer.tunnelAddress || '').trim();
      var parsedAddress = parseCidr(address);
      if (!parsedAddress || parsedAddress.prefix !== 32) {
        error(row + '.tunnelAddress', 'آدرس هر Peer باید یک IPv4 با Prefix /32 باشد.');
      } else {
        if (tunnel && (parsedAddress.ip < tunnel.start || parsedAddress.ip > tunnel.end)) {
          error(row + '.tunnelAddress', 'آدرس Peer باید داخل Subnet تونل باشد.');
        }
        if (p.mode === 'road-warrior' && tunnel && (parsedAddress.ip === tunnel.ip || parsedAddress.ip === tunnel.start || parsedAddress.ip === tunnel.end)) {
          error(row + '.tunnelAddress', 'آدرس هر دستگاه باید با IP روتر، Network و Broadcast تونل متفاوت باشد.');
        }
        if (peerAddresses[address]) error(row + '.tunnelAddress', 'آدرس تونل Peer تکراری است.');
        peerAddresses[address] = true;
      }

      if (p.protocol === 'wireguard' && peer.publicKey && !KEY_RE.test(String(peer.publicKey).trim())) {
        error(row + '.publicKey', 'Public Key واردشده قالب Base64 معتبر WireGuard ندارد.');
      }
      if (p.protocol === 'wireguard' && p.mode === 'road-warrior' && !String(peer.publicKey || '').trim()) {
        error(row + '.publicKey', 'برای هر دستگاه، Public Key تولیدشده در برنامه WireGuard آن دستگاه لازم است.');
      }
      if (peer.publicKey) {
        if (peerKeys[peer.publicKey]) error(row + '.publicKey', 'Public Key بین Peerها تکراری است.');
        peerKeys[peer.publicKey] = true;
      }
      if (peer.allowedAddresses !== undefined && !Array.isArray(peer.allowedAddresses)) {
        error(row + '.allowedAddresses', 'Allowed Addressها باید به شکل فهرست CIDR باشند.');
      } else {
        checkNetworkList(peer.allowedAddresses || [], row + '.allowedAddresses', 'Allowed Address', false);
      }
    });

    if (p.protocol === 'ipsec-ikev2') warning('vpn.ipsec', 'تولید IPsec/IKEv2 هنوز در زیرمرحله مستقل فعال نشده است.');
    if (p.mode === 'site-to-site' && p.peers && p.peers[0]) {
      var peerTunnel = parseCidr(p.peers[0].tunnelAddress);
      if (peerTunnel && tunnel && (peerTunnel.ip < tunnel.start || peerTunnel.ip > tunnel.end)) error('vpn.peers.0.tunnelAddress', 'آدرس تونل Peer باید داخل Subnet تونل محلی باشد.');
      if (peerTunnel && tunnel && peerTunnel.ip === tunnel.ip) error('vpn.peers.0.tunnelAddress', 'آدرس تونل محلی و Peer نباید یکسان باشد.');
      if (p.peers[0].publicKey && !KEY_RE.test(String(p.peers[0].publicKey).trim())) error('vpn.peers.0.publicKey', 'Public Key سمت مقابل باید ۴۴ نویسه Base64 معتبر WireGuard باشد.');
    }
    if (p.protocol === 'wireguard') {
      warning('vpn.keys', 'کلید خصوصی فقط باید داخل خود RouterOS یا برنامه WireGuard تولید شود؛ آن را در این ابزار، فایل JSON یا چت وارد نکنید.');
      warning('vpn.firewall', 'پورت UDP تونل باید پیش از قواعد Drop ورودی و فقط روی WAN مجاز شود؛ دسترسی مدیریتی از WAN باز نخواهد شد.');
      warning('vpn.runtime', 'این اعتبارسنجی آفلاین است و جایگزین آزمون Handshake، Route، Firewall و NAT روی RouterOS/CHR نیست.');
      warning('vpn.peer-bootstrap', 'ابتدا Interface هر دو روتر را بسازید، Public Key هر روتر را از RouterOS بردارید و در Peer سمت مقابل وارد کنید؛ سپس Peerها را اضافه کنید.');
    }
    return issues;
  }

  return {
    defaultPlan: defaultPlan,
    validate: validate,
    parseCidr: parseCidr,
    overlaps: overlaps,
    validEndpoint: validEndpoint
  };
});
