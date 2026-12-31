/*
 * dhcp.js — independent DHCP Server, pool, reservation and relay model.
 * This module is offline and only validates/builds the DHCP plan.
 */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory(require('./bridge.js'));
  } else {
    root.MikroTikDhcp = factory(root.MikroTikBridge);
  }
})(typeof self !== 'undefined' ? self : this, function (Bridge) {
  'use strict';

  function clone(value) { return value === undefined ? undefined : JSON.parse(JSON.stringify(value)); }
  function isObject(value) { return !!value && typeof value === 'object' && !Array.isArray(value); }
  function ipv4Number(value) {
    if (typeof value !== 'string' || !/^\d{1,3}(\.\d{1,3}){3}$/.test(value.trim())) return null;
    var p = value.trim().split('.'), result = 0;
    for (var i = 0; i < 4; i++) {
      var n = Number(p[i]);
      if (!Number.isInteger(n) || n < 0 || n > 255 || String(n) !== p[i]) return null;
      result = result * 256 + n;
    }
    return result;
  }
  function ipString(value) {
    return [Math.floor(value / 16777216) & 255, Math.floor(value / 65536) & 255,
      Math.floor(value / 256) & 255, value & 255].join('.');
  }
  function cidrInfo(value) {
    if (typeof value !== 'string') return null;
    var parts = value.trim().split('/');
    if (parts.length !== 2) return null;
    var ip = ipv4Number(parts[0]), prefix = Number(parts[1]);
    if (ip === null || !Number.isInteger(prefix) || prefix < 1 || prefix > 30) return null;
    var size = Math.pow(2, 32 - prefix), network = Math.floor(ip / size) * size;
    return {
      ip: ipString(ip), ipNumber: ip, prefix: prefix,
      network: ipString(network), networkNumber: network,
      broadcast: ipString(network + size - 1), broadcastNumber: network + size - 1,
      firstHost: ipString(network + 1), firstHostNumber: network + 1,
      lastHost: ipString(network + size - 2), lastHostNumber: network + size - 2,
      cidr: ipString(network) + '/' + prefix
    };
  }
  function isHostAddress(info, ip) {
    var n = ipv4Number(ip);
    return !!info && n !== null && n > info.networkNumber && n < info.broadcastNumber;
  }
  function inRange(ip, start, end) {
    var n = ipv4Number(ip), a = ipv4Number(start), b = ipv4Number(end);
    return n !== null && a !== null && b !== null && n >= a && n <= b;
  }
  function validName(value) {
    return typeof value === 'string' && value === value.trim() &&
      /^[A-Za-z0-9][A-Za-z0-9_.-]{0,31}$/.test(value);
  }
  function validId(value) {
    return typeof value === 'string' && value === value.trim() && /^[A-Za-z0-9_-]{1,24}$/.test(value);
  }
  function validMac(value) {
    if (typeof value !== 'string' || !/^(?:[0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}$/.test(value.trim())) return false;
    var parts = value.trim().split(':').map(function (part) { return parseInt(part, 16); });
    if (parts.every(function (part) { return part === 0; }) ||
        parts.every(function (part) { return part === 255; })) return false;
    return (parts[0] & 1) === 0;
  }
  function validLease(value) {
    return typeof value === 'string' && /^(?:[1-9]\d*[smhdw])$/i.test(value.trim());
  }
  function validDomain(value) {
    if (typeof value !== 'string' || value.length > 253) return false;
    if (!value) return true;
    return value.split('.').every(function (part) {
      return part.length > 0 && part.length <= 63 &&
        /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/.test(part);
    });
  }
  function splitIps(value) {
    if (Array.isArray(value)) return value.map(function (item) { return String(item || '').trim(); }).filter(Boolean);
    return String(value || '').split(/[,;\s]+/).map(function (item) { return item.trim(); }).filter(Boolean);
  }
  function networkFrom(value) {
    var info = cidrInfo(value);
    if (!info) return null;
    return info;
  }
  function getNetworks(cfg) {
    var c = cfg || {}, networks = [];
    function add(item) {
      if (!item || !item.networkId || !item.interface) return;
      var info = networkFrom(item.subnet || '');
      networks.push(Object.assign({}, item, {
        subnet: info ? info.cidr : String(item.subnet || ''),
        gateway: String(item.gateway || (info ? info.ip : '')),
        networkInfo: info
      }));
    }
    if (c.scenario === 'basic' || c.scenario === 'beginner') {
      if (c.bridgePlan && c.bridgePlan.enabled === true && Bridge) {
        Bridge.getNetworks(c).forEach(function (network) {
          var info = cidrInfo(network.ip || '');
          var id = network.type === 'bridge' ? 'network:bridge:' + network.name : 'network:port:' + network.interface;
          add({
            networkId: id, type: network.type, label: network.type === 'bridge' ? 'Bridge ' + network.name : 'پورت مستقل ' + network.interface,
            name: network.name, interface: network.interface, subnet: info ? info.cidr : network.ip,
            gateway: info ? info.ip : '', legacyDhcpEnabled: network.dhcpEnabled === true,
            legacyServerName: 'dhcp-' + network.id, legacyPoolName: 'pool-' + network.id,
            legacyPoolStart: network.dhcpStart || '', legacyPoolEnd: network.dhcpEnd || '',
            legacyLease: network.lease || '1d'
          });
        });
      } else if (c.lan) {
        var lanInfo = cidrInfo(String(c.lan.ip || ''));
        add({
          networkId: 'network:lan', type: 'lan', label: 'شبکه LAN',
          name: c.lan.name || 'LAN', interface: c.lan.name || '',
          subnet: lanInfo ? lanInfo.cidr : String(c.lan.ip || ''),
          gateway: lanInfo ? lanInfo.ip : '',
          legacyDhcpEnabled: c.lan.dhcpEnabled !== false, legacyServerName: 'dhcp-lan', legacyPoolName: 'pool-lan',
          legacyPoolStart: c.lan.dhcpStart || '', legacyPoolEnd: c.lan.dhcpEnd || '',
          legacyLease: c.lan.lease || '1d'
        });
      }
    }
    if (c.scenario === 'vlan' || c.scenario === 'vlan-guest') {
      (Array.isArray(c.vlans) ? c.vlans : []).forEach(function (vlan) {
        if (!vlan || vlan.id === undefined || vlan.id === null || vlan.id === '') return;
        var id = Number(vlan.id), name = String(vlan.name || '');
        var subnetInfo = cidrInfo(String(vlan.subnet || ''));
        add({
          networkId: 'network:vlan:' + id, type: 'vlan',
          label: 'VLAN ' + id + (name ? ' — ' + name : ''),
          name: name, interface: 'vlan' + id + '-' + name,
          subnet: subnetInfo ? subnetInfo.cidr : String(vlan.subnet || ''),
          gateway: String(vlan.gateway || ''),
          legacyDhcpEnabled: vlan.dhcpEnabled !== false, legacyServerName: 'dhcp-vlan' + id, legacyPoolName: 'pool-vlan' + id,
          legacyPoolStart: vlan.dhcpStart || '', legacyPoolEnd: vlan.dhcpEnd || '',
          legacyLease: vlan.lease || '1d'
        });
      });
    }
    return networks;
  }
  function suggestedPool(network) {
    var info = network && network.networkInfo ? network.networkInfo : cidrInfo(network && network.subnet);
    if (!info) return { start: '', end: '' };
    var gateway = ipv4Number(network.gateway || info.ip);
    var start = info.firstHostNumber, end = info.lastHostNumber;
    if (gateway !== null && gateway >= start && gateway <= end) {
      var left = gateway - start, right = end - gateway;
      if (right >= left && gateway < end) start = gateway + 1;
      else if (gateway > start) end = gateway - 1;
    }
    if (end - start < 1) return { start: '', end: '' };
    if (info.prefix === 24) {
      var preferredStart = info.networkNumber + 100, preferredEnd = info.networkNumber + 200;
      if (preferredStart > info.networkNumber && preferredEnd < info.broadcastNumber &&
          !(gateway >= preferredStart && gateway <= preferredEnd)) {
        return { start: ipString(preferredStart), end: ipString(preferredEnd) };
      }
    }
    return { start: ipString(start), end: ipString(end) };
  }
  function defaultPlan() {
    return { enabled: false, servers: [], relays: [] };
  }
  function normalizePlan(input) {
    var plan = isObject(input) ? clone(input) : defaultPlan();
    plan.enabled = plan.enabled === true;
    plan.servers = Array.isArray(plan.servers) ? plan.servers : [];
    plan.relays = Array.isArray(plan.relays) ? plan.relays : [];
    plan.servers = plan.servers.map(function (entry, index) {
      var server = isObject(entry) ? entry : {};
      var pool = isObject(server.pool) ? server.pool : {};
      return Object.assign({}, server, {
        id: String(server.id || ('server-' + (index + 1))),
        networkId: String(server.networkId || ''),
        name: String(server.name || ''),
        poolName: String(server.poolName || ''),
        pool: {
          enabled: pool.enabled !== false,
          start: String(pool.start || ''),
          end: String(pool.end || '')
        },
        leaseTime: String(server.leaseTime || '1d'),
        gateway: String(server.gateway || ''),
        dnsServers: String(server.dnsServers || ''),
        domain: String(server.domain || ''),
        reservations: Array.isArray(server.reservations) ? server.reservations.map(function (item, reservationIndex) {
          var r = isObject(item) ? item : {};
          return {
            id: String(r.id || ('reservation-' + (reservationIndex + 1))),
            address: String(r.address || ''),
            macAddress: String(r.macAddress || r.mac || ''),
            hostName: String(r.hostName || ''),
            comment: String(r.comment || '')
          };
        }) : []
      });
    });
    plan.relays = plan.relays.map(function (entry, index) {
      var relay = isObject(entry) ? entry : {};
      return {
        id: String(relay.id || ('relay-' + (index + 1))),
        networkId: String(relay.networkId || ''),
        name: String(relay.name || ''),
        dhcpServers: splitIps(relay.dhcpServers),
        localAddress: String(relay.localAddress || '')
      };
    });
    return plan;
  }
  function safeToken(value) {
    return String(value || '').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 18) || 'net';
  }
  function createServer(network, index, cfg) {
    var suffix = safeToken(network && (network.name || network.networkId)) || ('net' + (index + 1));
    var pool = suggestedPool(network);
    var defaultDns = cfg && cfg.dns && cfg.dns.servers ? String(cfg.dns.servers) : '';
    return {
      id: 'server-' + (index + 1),
      networkId: network && network.networkId || '',
      name: network && network.legacyServerName || ('dhcp-' + suffix),
      poolName: network && network.legacyPoolName || ('pool-' + suffix),
      pool: { enabled: true, start: pool.start, end: pool.end },
      leaseTime: network && network.legacyLease || '1d',
      gateway: network && network.gateway || '',
      dnsServers: defaultDns,
      domain: '',
      reservations: []
    };
  }
  function createRelay(network, index) {
    var suffix = safeToken(network && (network.name || network.networkId)) || ('net' + (index + 1));
    return {
      id: 'relay-' + (index + 1),
      networkId: network && network.networkId || '',
      name: 'relay-' + suffix,
      dhcpServers: [],
      localAddress: network && network.gateway || ''
    };
  }
  function fromConfig(cfg) {
    var c = cfg || {}, servers = [];
    getNetworks(c).forEach(function (network) {
      if (!network.legacyDhcpEnabled) return;
      var server = createServer(network, servers.length, c);
      if (network.legacyPoolStart) server.pool.start = network.legacyPoolStart;
      if (network.legacyPoolEnd) server.pool.end = network.legacyPoolEnd;
      if (network.legacyLease) server.leaseTime = network.legacyLease;
      servers.push(server);
    });
    return { enabled: true, servers: servers, relays: [] };
  }

  function validate(cfg) {
    var c = cfg || {}, plan = normalizePlan(c.dhcpPlan), issues = [];
    function error(field, message) { issues.push({ level: 'error', field: field, message: message }); }
    function warning(field, message) { issues.push({ level: 'warning', field: field, message: message }); }
    if (!plan.enabled) return issues;
    if (c.scenario === 'hotspot') {
      error('dhcpPlan.enabled', 'برای سناریوی مستقل Hotspot، DHCP همان Wizard استفاده می‌شود و طرح DHCP عمومی قابل فعال‌سازی نیست.');
      return issues;
    }
    var catalog = getNetworks(c), byId = Object.create(null);
    catalog.forEach(function (network) { byId[network.networkId] = network; });
    if (!plan.servers.length && !plan.relays.length) error('dhcpPlan', 'برای طرح DHCP دست‌کم یک DHCP Server یا DHCP Relay تعریف کنید.');
    var names = Object.create(null), pools = Object.create(null), networkOwners = Object.create(null), interfaceOwners = Object.create(null);
    var serverIds = Object.create(null), relayIds = Object.create(null), reservationMacsGlobal = Object.create(null), relayInterfaces = Object.create(null);
    var hotspotInterface = (c.features && c.features.hotspot && c.hotspot) ? String(c.hotspot.interface || '') : '';
    var wanNames = Object.create(null);
    if (c.multiWan && c.multiWan.enabled === true) {
      (c.multiWan.connections || []).forEach(function (wan) {
        if (wan) { wanNames[String(wan.interface || '')] = true; wanNames[String(wan.name || '')] = true; }
      });
    } else if (c.wan) {
      wanNames[String(c.wan.interface || '')] = true;
      wanNames[String(c.wan.name || '')] = true;
      if (c.wan.vlan && c.wan.vlan.enabled === true) wanNames[String(c.wan.vlan.name || '')] = true;
    }
    function claimName(name, field, kind) {
      if (!validName(name)) error(field, 'نام ' + kind + ' نامعتبر است؛ فقط حروف لاتین، عدد، نقطه، خط تیره و زیرخط و حداکثر ۳۲ نویسه مجاز است.');
      if (names[name]) error(field, 'نام ' + kind + ' تکراری است: ' + name);
      names[name] = true;
    }
    plan.servers.forEach(function (server, index) {
      var base = 'dhcpPlan.servers.' + index;
      var network = byId[server.networkId];
      if (!validId(server.id)) error(base + '.id', 'شناسه داخلی DHCP Server نامعتبر است.');
      if (serverIds[server.id]) error(base + '.id', 'شناسه داخلی DHCP Server تکراری است.');
      serverIds[server.id] = true;
      if (!network) {
        error(base + '.networkId', 'DHCP Server به Bridge، VLAN یا شبکه موجودی ارجاع نمی‌دهد: ' + server.networkId);
        return;
      }
      if (wanNames[network.interface]) error(base + '.networkId', 'DHCP Server نباید روی رابط WAN اجرا شود.');
      var hotspotUsesThisNetwork = !!(c.features && c.features.hotspot && network.interface === hotspotInterface);
      if (hotspotInterface && network.interface === hotspotInterface && !hotspotUsesThisNetwork) {
        error(base + '.networkId', 'این Interface متعلق به Hotspot است؛ DHCP آن را در Wizard Hotspot مدیریت کنید.');
      }
      if (hotspotUsesThisNetwork && !server.pool.enabled) {
        error(base + '.pool.enabled', 'Hotspot به Pool پویای DHCP نیاز دارد؛ Static Only مناسب این سرویس نیست.');
      }
      if (networkOwners[server.networkId]) error(base + '.networkId', 'برای هر شبکه فقط یک DHCP Server می‌توان ساخت.');
      networkOwners[server.networkId] = base;
      if (interfaceOwners[network.interface]) error(base + '.networkId', 'روی این Interface از قبل DHCP Server یا Relay دیگری تعریف شده است.');
      interfaceOwners[network.interface] = base;
      claimName(server.name, base + '.name', 'DHCP Server');
      claimName(server.poolName, base + '.poolName', 'IP Pool');
      if (pools[server.poolName]) error(base + '.poolName', 'نام Pool تکراری است.');
      pools[server.poolName] = true;
      var info = cidrInfo(network.subnet);
      if (!info) error(base + '.networkId', 'زیرشبکه‌ی شبکه‌ی انتخاب‌شده معتبر نیست.');
      if (!info || !isHostAddress(info, server.gateway)) {
        error(base + '.gateway', 'Gateway باید یک IP میزبان معتبر داخل زیرشبکه‌ی انتخاب‌شده باشد؛ Network و Broadcast مجاز نیستند.');
      }
      if (network.gateway && server.gateway !== network.gateway) {
        error(base + '.gateway', 'Gateway DHCP باید با IP فعلی روتر روی Interface انتخاب‌شده یکسان باشد.');
      }
      if (!validLease(server.leaseTime)) error(base + '.leaseTime', 'Lease Time نامعتبر است؛ نمونه: 1d، 12h یا 30m.');
      var dns = splitIps(server.dnsServers);
      dns.forEach(function (ip, dnsIndex) {
        if (ipv4Number(ip) === null) error(base + '.dnsServers', 'DNS شماره ' + (dnsIndex + 1) + ' معتبر نیست: ' + ip);
      });
      if (!validDomain(server.domain)) error(base + '.domain', 'نام دامنه DHCP نامعتبر است.');
      if (info && server.pool.enabled) {
        var start = ipv4Number(server.pool.start), end = ipv4Number(server.pool.end), gateway = ipv4Number(server.gateway);
        if (start === null || end === null) {
          error(base + '.pool', 'برای Pool پویا، ابتدا و انتهای محدوده‌ی IP را وارد کنید.');
        } else {
          if (start > end) error(base + '.pool.start', 'ابتدای Pool نباید از انتهای آن بزرگ‌تر باشد.');
          if (start <= info.networkNumber || end >= info.broadcastNumber) error(base + '.pool', 'Pool نباید آدرس Network یا Broadcast را شامل شود.');
          if (gateway !== null && start <= gateway && gateway <= end) error(base + '.pool', 'Pool نباید IP مربوط به Gateway را دربر بگیرد.');
          if (Math.floor(start / Math.pow(2, 32 - info.prefix)) !== Math.floor(info.networkNumber / Math.pow(2, 32 - info.prefix)) ||
              Math.floor(end / Math.pow(2, 32 - info.prefix)) !== Math.floor(info.networkNumber / Math.pow(2, 32 - info.prefix))) {
            error(base + '.pool', 'ابتدا و انتهای Pool باید در همان Subnet شبکه باشند.');
          }
        }
      } else if (!server.reservations.length) {
        error(base + '.pool', 'DHCP با حالت Static Only دست‌کم به یک IP Reservation معتبر نیاز دارد.');
      }
      var reservationIps = Object.create(null), reservationMacs = Object.create(null);
      server.reservations.forEach(function (reservation, reservationIndex) {
        var field = base + '.reservations.' + reservationIndex;
        var address = ipv4Number(reservation.address), mac = String(reservation.macAddress || '').trim().toUpperCase();
        if (!info || !isHostAddress(info, reservation.address)) error(field + '.address', 'IP رزرو باید یک آدرس میزبان معتبر داخل همین Subnet باشد.');
        if (address !== null && server.gateway && address === ipv4Number(server.gateway)) error(field + '.address', 'IP رزرو نمی‌تواند با Gateway روتر یکی باشد.');
        if (reservationIps[reservation.address]) error(field + '.address', 'IP رزرو تکراری است.');
        reservationIps[reservation.address] = true;
        if (!validMac(mac)) error(field + '.macAddress', 'MAC Address باید یک MAC معتبر و Unicast با قالب AA:BB:CC:DD:EE:FF باشد.');
        if (reservationMacs[mac]) error(field + '.macAddress', 'MAC Address در این DHCP Server تکراری است.');
        if (reservationMacsGlobal[mac]) error(field + '.macAddress', 'این MAC Address در DHCP Server دیگری نیز رزرو شده است.');
        reservationMacs[mac] = true;
        reservationMacsGlobal[mac] = true;
        if (reservation.address && server.pool.enabled && inRange(reservation.address, server.pool.start, server.pool.end)) {
          error(field + '.address', 'IP رزرو داخل Pool پویا قرار دارد؛ آن را خارج از Pool انتخاب کنید.');
        }
        if (reservation.hostName && !/^[A-Za-z0-9][A-Za-z0-9.-]{0,62}$/.test(reservation.hostName)) {
          error(field + '.hostName', 'نام دستگاه فقط می‌تواند شامل حروف لاتین، عدد، نقطه و خط تیره باشد.');
        }
        if (String(reservation.comment || '').length > 80 || /[\r\n]/.test(String(reservation.comment || ''))) {
          error(field + '.comment', 'توضیح رزرو حداکثر ۸۰ نویسه و بدون خط جدید باشد.');
        }
      });
      if (info && server.pool.enabled && ipv4Number(server.pool.start) !== null && ipv4Number(server.pool.end) !== null) {
        for (var r = 0; r < server.reservations.length; r++) {
          if (inRange(server.reservations[r].address, server.pool.start, server.pool.end)) break;
        }
      }
    });
    if (c.features && c.features.hotspot && hotspotInterface) {
      var hotspotNetwork = catalog.filter(function (network) { return network.interface === hotspotInterface; })[0];
      if (hotspotNetwork && !plan.servers.some(function (server) { return server.networkId === hotspotNetwork.networkId && server.pool.enabled; })) {
        error('dhcpPlan', 'Hotspot روی شبکه‌ی موجود به DHCP Server و Pool پویای همان شبکه نیاز دارد.');
      }
    }
    var relayNetworks = Object.create(null);
    plan.relays.forEach(function (relay, index) {
      var base = 'dhcpPlan.relays.' + index;
      var network = byId[relay.networkId];
      if (!validId(relay.id)) error(base + '.id', 'شناسه داخلی DHCP Relay نامعتبر است.');
      if (relayIds[relay.id]) error(base + '.id', 'شناسه داخلی DHCP Relay تکراری است.');
      relayIds[relay.id] = true;
      if (!network) {
        error(base + '.networkId', 'DHCP Relay باید به یک Bridge، VLAN یا شبکه L3 موجود متصل شود.');
        return;
      }
      if (wanNames[network.interface]) error(base + '.networkId', 'DHCP Relay نباید روی رابط WAN اجرا شود.');
      if (hotspotInterface && network.interface === hotspotInterface) error(base + '.networkId', 'این Interface متعلق به Hotspot است و برای DHCP Relay قابل انتخاب نیست.');
      if (networkOwners[relay.networkId] || interfaceOwners[network.interface]) {
        error(base + '.networkId', 'روی یک Interface نمی‌توان DHCP Server و DHCP Relay را هم‌زمان فعال کرد.');
      }
      if (relayNetworks[relay.networkId] || relayInterfaces[network.interface]) error(base + '.networkId', 'روی هر Interface فقط یک DHCP Relay تعریف کنید.');
      relayNetworks[relay.networkId] = true;
      relayInterfaces[network.interface] = true;
      claimName(relay.name, base + '.name', 'DHCP Relay');
      var info = cidrInfo(network.subnet);
      var targets = splitIps(relay.dhcpServers);
      if (!targets.length) error(base + '.dhcpServers', 'حداقل یک آدرس IPv4 برای DHCP Server بالادست وارد کنید.');
      var targetSeen = Object.create(null);
      targets.forEach(function (target, targetIndex) {
        if (ipv4Number(target) === null) error(base + '.dhcpServers', 'آدرس DHCP Server شماره ' + (targetIndex + 1) + ' معتبر نیست: ' + target);
        else if (info && inRange(target, info.network, info.broadcast)) error(base + '.dhcpServers', 'DHCP Server بالادست باید خارج از Subnet کلاینت‌ها و از طریق Route قابل دسترس باشد.');
        if (targetSeen[target]) error(base + '.dhcpServers', 'آدرس DHCP Server تکراری است.');
        targetSeen[target] = true;
      });
      if (relay.localAddress && (!info || !isHostAddress(info, relay.localAddress))) {
        error(base + '.localAddress', 'Local Address باید IP میزبان همین شبکه باشد؛ در صورت خالی گذاشتن RouterOS آن را از Interface انتخاب می‌کند.');
      }
      if (relay.localAddress && network.gateway && relay.localAddress !== network.gateway) {
        error(base + '.localAddress', 'Local Address باید با IP فعلی روتر روی این Interface یکسان باشد.');
      }
    });
    if (plan.servers.length || plan.relays.length) {
      warning('dhcpPlan', 'پس از تغییر DHCP Server یا Relay، Leaseهای فعال و رزروهای موجود روتر را بررسی کنید؛ خروجی این Wizard تنظیمات Lease فعلی را از روتر دریافت نمی‌کند.');
    }
    return issues;
  }

  return {
    defaultPlan: defaultPlan,
    normalizePlan: normalizePlan,
    getNetworks: getNetworks,
    suggestedPool: suggestedPool,
    createServer: createServer,
    createRelay: createRelay,
    fromConfig: fromConfig,
    validate: validate,
    cidrInfo: cidrInfo,
    validMac: validMac
  };
});
