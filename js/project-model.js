/*
 * project-model.js — shared resource model for every RouterOS Wizard.
 * The existing config remains the single source of truth; this module adds
 * resource indexing, ownership, cross-reference checks and change planning.
 */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory(require('./hardware-profile.js'), require('./bridge.js'), require('./dhcp.js'));
  } else {
    root.MikroTikProjectModel = factory(root.MikroTikHardwareProfile, root.MikroTikBridge, root.MikroTikDhcp);
  }
})(typeof self !== 'undefined' ? self : this, function (HardwareProfile, Bridge, Dhcp) {
  'use strict';

  var VERSION = 1;
  var OWNERS = {
    hardware: 'wizard.hardware', wan: 'wizard.internet', multiWan: 'wizard.internet', bridgePlan: 'wizard.network', dhcpPlan: 'wizard.dhcp',
    lan: 'wizard.network', bridge: 'wizard.network',
    vlans: 'wizard.vlan', ports: 'wizard.vlan', guest: 'wizard.vlan',
    hotspot: 'wizard.hotspot', vpn: 'wizard.vpn', vpnWorkspace: 'wizard.vpn',
    dns: 'wizard.services', nat: 'wizard.services', extras: 'wizard.services',
    system: 'wizard.services', features: 'wizard.services',
    identity: 'wizard.router', routerosVersion: 'wizard.router', scenario: 'wizard.router'
  };
  var IMPACT = {
    hardware: 'فهرست سخت‌افزار و اینترفیس‌های فیزیکی تغییر می‌کند.',
    wan: 'نقش WAN و مسیر اتصال اینترنت تغییر می‌کند؛ وابستگی LAN و NAT باید بازبینی شود.',
    multiWan: 'اتصال‌های اینترنت و اولویت‌های Failover تغییر می‌کنند.',
    lan: 'شبکه داخلی، آدرس‌دهی یا DHCP شبکه داخلی تغییر می‌کند.',
    bridge: 'Bridge و اتصال بخش‌های شبکه به آن تغییر می‌کند.', bridgePlan: 'ساختار چند Bridge، عضویت پورت‌ها و شبکه‌های مستقل L3 تغییر می‌کند.',
    dhcpPlan: 'DHCP Server، Pool، Lease، رزرو IP و DHCP Relay شبکه‌های موجود تغییر می‌کند.',
    vlans: 'شبکه‌های VLAN، DHCP و مراجع وابسته تغییر می‌کنند.',
    ports: 'عضویت پورت‌ها در Bridge/VLAN و نقش Trunk یا Access تغییر می‌کند.',
    guest: 'شبکه مهمان و ارجاع آن به VLAN تغییر می‌کند.',
    hotspot: 'سرویس Hotspot و شبکه‌ای که روی آن اجرا می‌شود تغییر می‌کند.',
    vpn: 'طرح VPN و مسیرهای دسترسی تغییر می‌کنند.',
    vpnWorkspace: 'اطلاعات و انتخاب‌های Wizard VPN تغییر می‌کنند.',
    dns: 'تنظیمات DNS روتر تغییر می‌کند.',
    nat: 'رفتار NAT تغییر می‌کند.',
    extras: 'قواعد فایروال، Port Forward یا محدودسازی ترافیک تغییر می‌کنند.',
    system: 'سرویس‌های سیستمی و حساب مدیریتی تغییر می‌کنند.',
    features: 'امکانات فعال پروژه تغییر می‌کنند.',
    identity: 'هویت روتر تغییر می‌کند.',
    routerosVersion: 'نسخه هدف RouterOS تغییر می‌کند.',
    scenario: 'سناریوی تولید کانفیگ تغییر می‌کند.'
  };

  function isObject(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
  function clone(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }
  function safeKey(v) { return v !== '__proto__' && v !== 'prototype' && v !== 'constructor'; }
  function ownerForPath(path) { return OWNERS[String(path || '').split('.')[0]] || 'project'; }
  function normalize(input) {
    var cfg = clone(isObject(input) ? input : {});
    var meta = isObject(cfg.projectModel) ? cfg.projectModel : {};
    var owners = clone(OWNERS);
    if (isObject(meta.owners)) Object.keys(meta.owners).forEach(function (key) {
      if (safeKey(key) && typeof meta.owners[key] === 'string') owners[key] = meta.owners[key];
    });
    cfg.projectModel = {
      version: VERSION,
      revision: Number.isInteger(meta.revision) && meta.revision >= 0 ? meta.revision : 0,
      owners: owners,
      lastChange: Array.isArray(meta.lastChange) ? clone(meta.lastChange).slice(0, 20) : []
    };
    return cfg;
  }
  function revision(cfg) {
    return cfg && cfg.projectModel && Number.isInteger(cfg.projectModel.revision)
      ? cfg.projectModel.revision : 0;
  }
  function workspaceField(input, id) {
    var fields = input && input.vpnWorkspace && input.vpnWorkspace.fields;
    if (!fields || !Object.prototype.hasOwnProperty.call(fields, id)) return undefined;
    return clone(fields[id]);
  }
  function toConfig(input) {
    return isObject(input) && isObject(input.config) && !input.scenario
      ? clone(input.config) : normalize(input);
  }

  function buildResources(input) {
    var cfg = normalize(input), resources = [];
    var interfaces = Object.create(null), vlans = Object.create(null);
    var networks = Object.create(null), bridgePlanActive = !!(cfg.bridgePlan && cfg.bridgePlan.enabled === true && Bridge),
      bridge = bridgePlanActive ? '' : (cfg.bridge && String(cfg.bridge.name || '').trim());
    var hardware = cfg.hardware || {};
    var physical = HardwareProfile && cfg.hardware ? HardwareProfile.available(hardware) : [];
    function add(resource) { resources.push(resource); }
    physical.forEach(function (name) {
      var item = (hardware.interfaces || []).filter(function (x) { return x && x.name === name; })[0] || {};
      interfaces[name] = true;
      add({ id: 'interface:' + name, kind: 'interface', source: 'hardware', interfaceType: item.type || 'unknown', owner: 'wizard.hardware' });
    });
    add({ id: 'router:main', kind: 'router', owner: 'wizard.router',
      routerosVersion: cfg.routerosVersion || '', scenario: cfg.scenario || '' });

    var wanItems = [];
    if (cfg.multiWan && cfg.multiWan.enabled === true) {
      (cfg.multiWan.connections || []).forEach(function (wan, i) {
        if (wan) wanItems.push({ id: wan.id || ('wan' + (i + 1)), physical: wan.interface || '',
          logical: wan.name || '', type: wan.type || '', priority: wan.priority });
      });
    } else if (cfg.wan && (cfg.wan.interface || cfg.wan.name)) {
      wanItems.push({ id: 'primary', physical: cfg.wan.interface || '', logical: cfg.wan.name || '',
        type: cfg.wan.type || '', medium: cfg.wan.medium || 'ethernet', vlan: cfg.wan.vlan || {}, priority: 1 });
    }
    wanItems.forEach(function (wan) {
      var refs = wan.physical ? ['interface:' + wan.physical] : [];
      var layer3 = wan.type === 'pppoe' ? 'pppoe-out1' : (wan.vlan && wan.vlan.enabled === true ? wan.vlan.name : wan.logical);
      if (wan.vlan && wan.vlan.enabled === true) {
        add({ id: 'wan-vlan:' + wan.id, kind: 'wan-vlan', owner: 'wizard.internet',
          vlanId: Number(wan.vlan.id), interface: wan.vlan.name,
          baseInterface: wan.logical, refs: wan.logical ? ['interface:' + wan.logical] : [] });
        refs.push('wan-vlan:' + wan.id);
        if (wan.vlan.name) interfaces[wan.vlan.name] = true;
      }
      add({ id: 'wan:' + wan.id, kind: 'wan', owner: 'wizard.internet',
        physicalInterface: wan.physical, logicalInterface: wan.logical, layer3Interface: layer3,
        type: wan.type, medium: wan.medium || 'ethernet', priority: Number(wan.priority) || null, refs: refs });
      if (wan.logical) interfaces[wan.logical] = true;
    });

    if (bridge) {
      interfaces[bridge] = true;
      add({ id: 'bridge:' + bridge, kind: 'bridge', owner: 'wizard.network',
        protocolMode: cfg.bridge.protocolMode || 'rstp' });
    }
    var lan = cfg.lan || {};
    if (!bridgePlanActive && (lan.ip || lan.name || lan.dhcpEnabled)) {
      networks.lan = true;
      add({ id: 'network:lan', kind: 'network', owner: 'wizard.network',
        subnet: lan.ip || '', gateway: lan.gateway || '', interface: bridge || lan.name || '',
        refs: bridge ? ['bridge:' + bridge] : [] });
    }
    (cfg.vlans || []).forEach(function (vlan) {
      if (!vlan || vlan.id === undefined || vlan.id === null) return;
      var id = Number(vlan.id), iface = 'vlan' + id + '-' + String(vlan.name || '');
      vlans[id] = vlan; networks['vlan:' + id] = true; interfaces[iface] = true;
      add({ id: 'vlan:' + id, kind: 'vlan', owner: 'wizard.vlan', vlanId: id,
        interface: iface, subnet: vlan.subnet || '', gateway: vlan.gateway || '',
        dhcpEnabled: vlan.dhcpEnabled !== false, refs: bridge ? ['bridge:' + bridge] : [] });
      add({ id: 'network:vlan:' + id, kind: 'network', owner: 'wizard.vlan',
        subnet: vlan.subnet || '', gateway: vlan.gateway || '', interface: iface, refs: ['vlan:' + id] });
    });
    (cfg.ports || []).forEach(function (port) {
      if (!port || !port.interface) return;
      var tagged = Array.isArray(port.tagged) ? port.tagged.map(Number) : [];
      var untagged = port.untagged === null || port.untagged === undefined || port.untagged === ''
        ? null : Number(port.untagged);
      add({ id: 'bridge-port:' + port.interface, kind: 'bridge-port', owner: 'wizard.vlan',
        interface: port.interface, mode: port.isTrunk ? 'trunk' : (port.isAccess ? 'access' : 'hybrid'),
        taggedVlans: tagged, untaggedVlan: untagged,
        refs: (bridge ? ['bridge:' + bridge] : []).concat(tagged.map(function (id) { return 'vlan:' + id; }),
          untagged === null ? [] : ['vlan:' + untagged]) });
    });
    (!bridgePlanActive ? (lan.ports || []) : []).forEach(function (name) {
      if (name) add({ id: 'lan-port:' + name, kind: 'lan-port', owner: 'wizard.network',
        interface: name, refs: (bridge ? ['bridge:' + bridge] : []).concat(['interface:' + name]) });
    });

    if (bridgePlanActive) {
      var bridgePlan = Bridge.normalizePlan(cfg.bridgePlan);
      bridgePlan.bridges.forEach(function (item) {
        interfaces[item.name] = true;
        add({ id: 'bridge:' + item.name, kind: 'bridge', owner: 'wizard.network', protocolMode: item.protocolMode });
        item.ports.forEach(function (port) {
          add({ id: 'bridge-port:' + port, kind: 'bridge-port', owner: 'wizard.network', interface: port,
            bridge: item.name, refs: ['bridge:' + item.name, 'interface:' + port] });
        });
        if (item.l3 && item.l3.enabled) {
          var networkId = 'network:bridge:' + item.name;
          networks[networkId] = true;
          add({ id: networkId, kind: 'network', owner: 'wizard.network', subnet: item.l3.ip || '',
            interface: item.name, refs: ['bridge:' + item.name] });
          if (item.l3.dhcpEnabled && !(cfg.dhcpPlan && cfg.dhcpPlan.enabled === true)) add({ id: 'dhcp:bridge:' + item.name, kind: 'dhcp',
            owner: 'wizard.network', network: networkId, interface: item.name });
        }
      });
      bridgePlan.standalone.forEach(function (item) {
        if (item.l3 && item.l3.enabled && item.interface) {
          interfaces[item.interface] = true;
          var networkId = 'network:port:' + item.interface;
          networks[networkId] = true;
          add({ id: networkId, kind: 'network', owner: 'wizard.network', subnet: item.l3.ip || '',
            interface: item.interface, refs: ['interface:' + item.interface] });
          if (item.l3.dhcpEnabled && !(cfg.dhcpPlan && cfg.dhcpPlan.enabled === true)) add({ id: 'dhcp:port:' + item.interface, kind: 'dhcp',
            owner: 'wizard.network', network: networkId, interface: item.interface });
        }
      });
    }
    if (!bridgePlanActive && !(cfg.dhcpPlan && cfg.dhcpPlan.enabled === true) && lan.dhcpEnabled === true && networks.lan) add({
      id: 'dhcp:lan', kind: 'dhcp', owner: 'wizard.network', network: 'network:lan',
      interface: bridge || lan.name || ''
    });
    Object.keys(vlans).forEach(function (id) {
      if (!(cfg.dhcpPlan && cfg.dhcpPlan.enabled === true) && vlans[id].dhcpEnabled !== false) add({ id: 'dhcp:vlan:' + id, kind: 'dhcp',
        owner: 'wizard.vlan', network: 'network:vlan:' + id,
        interface: 'vlan' + id + '-' + String(vlans[id].name || '') });
    });
    var scopes = cfg.dhcpPlan && cfg.dhcpPlan.enabled === true ? [] :
      (cfg.dhcp && Array.isArray(cfg.dhcp.scopes) ? cfg.dhcp.scopes :
      (Array.isArray(cfg.dhcpScopes) ? cfg.dhcpScopes : []));
    scopes.forEach(function (scope, i) {
      if (scope) add({ id: 'dhcp:custom:' + (scope.id || (i + 1)), kind: 'dhcp',
        owner: 'wizard.services', network: scope.networkId || '', interface: scope.interface || '' });
    });
    if (cfg.dhcpPlan && cfg.dhcpPlan.enabled === true) {
      var dhcpPlan = Dhcp ? Dhcp.normalizePlan(cfg.dhcpPlan) : cfg.dhcpPlan;
      var dhcpNetworkMap = Object.create(null);
      if (Dhcp) Dhcp.getNetworks(cfg).forEach(function (network) { dhcpNetworkMap[network.networkId] = network; });
      (dhcpPlan.servers || []).forEach(function (server) {
        var network = dhcpNetworkMap[server.networkId];
        add({ id: 'dhcp:server:' + server.id, kind: 'dhcp', owner: 'wizard.dhcp',
          network: server.networkId || '', interface: network ? network.interface : '',
          pool: server.poolName || '', refs: server.networkId ? [server.networkId] : [],
          reservationCount: (server.reservations || []).length });
      });
      (dhcpPlan.relays || []).forEach(function (relay) {
        var network = dhcpNetworkMap[relay.networkId];
        add({ id: 'dhcp:relay:' + relay.id, kind: 'dhcp-relay', owner: 'wizard.dhcp',
          network: relay.networkId || '', interface: network ? network.interface : '',
          upstreamServers: relay.dhcpServers || [], refs: relay.networkId ? [relay.networkId] : [] });
      });
    }
    if (cfg.guest && cfg.guest.enabled) add({ id: 'network:guest', kind: 'network-alias',
      owner: 'wizard.vlan', vlanId: Number(cfg.guest.vlanId), refs: ['vlan:' + Number(cfg.guest.vlanId)] });

    if (cfg.scenario === 'hotspot' || (cfg.features && cfg.features.hotspot)) {
      var hs = cfg.hotspot || {}, hsVlan = Object.keys(vlans).filter(function (id) {
        return hs.interface === 'vlan' + id + '-' + String(vlans[id].name || '');
      })[0];
      add({ id: 'service:hotspot', kind: 'service', service: 'hotspot', owner: 'wizard.hotspot',
        enabled: true, interface: hs.interface || '',
        network: hsVlan === undefined ? '' : 'network:vlan:' + hsVlan,
        refs: hsVlan === undefined ? (hs.interface === bridge && bridge ? ['bridge:' + bridge] : []) : ['network:vlan:' + hsVlan] });
    }
    if (cfg.vpn && cfg.vpn.enabled) add({ id: 'service:vpn:project', kind: 'service',
      service: 'vpn', owner: 'wizard.vpn', enabled: true, protocol: cfg.vpn.protocol || '',
      mode: cfg.vpn.mode || '', interface: cfg.vpn.interfaceName || '', wanInterface: cfg.vpn.wanInterface || '' });
    if (isObject(cfg.vpnWorkspace)) {
      var selection = cfg.vpnWorkspace.selection || {}, fields = cfg.vpnWorkspace.fields || {};
      var refs = [];
      if (selection.goal === 'remote' || selection.goal === 'legacy') {
        var wanField = selection.protocol === 'wireguard' ? 'wg-rw-wan' :
          (selection.protocol === 'ipsec' ? 'ipsec-rw-wan' : 'pptp-wan');
        if (fields[wanField]) refs.push(String(fields[wanField]).trim());
      }
      add({ id: 'wizard:vpn-workspace', kind: 'wizard-workspace', owner: 'wizard.vpn',
        goal: selection.goal || '', protocol: selection.protocol || '', version: String(selection.version || ''),
        guidance: selection.level || 'simple', wanReferences: refs,
        populatedFieldCount: Object.keys(fields).length });
    }

    var networkRefs = [];
    if (networks.lan) networkRefs.push('network:lan');
    Object.keys(networks).filter(function (id) { return id.indexOf('network:bridge:') === 0 || id.indexOf('network:port:') === 0; }).forEach(function (id) { networkRefs.push(id); });
    Object.keys(vlans).forEach(function (id) { networkRefs.push('network:vlan:' + id); });
    [
      ['dns', !!cfg.dns, []], ['nat', !!cfg.nat, []],
      ['firewall-security', !!(cfg.extras && cfg.extras.security && cfg.extras.security.enabled), networkRefs.slice()],
      ['port-forward', !!(cfg.extras && cfg.extras.portForward && cfg.extras.portForward.enabled), networkRefs.slice()],
      ['bandwidth', !!(cfg.extras && cfg.extras.bandwidth && cfg.extras.bandwidth.enabled), networkRefs.slice()],
      ['ntp', !!(cfg.system && cfg.system.ntp && cfg.system.ntp.enabled), []],
      ['admin-user', !!(cfg.system && cfg.system.adminUser && cfg.system.adminUser.enabled), []]
    ].forEach(function (item) {
      add({ id: 'service:' + item[0], kind: 'service', service: item[0],
        enabled: item[1], owner: 'wizard.services', refs: item[2] });
    });
    if (cfg.guest && cfg.guest.enabled) add({
      id: 'service:firewall-guest-isolation', kind: 'firewall-policy',
      owner: 'wizard.services', enabled: true,
      refs: ['network:guest'].concat(networkRefs)
    });
    Object.keys(vlans).forEach(function (id) {
      if (/camera/i.test(String(vlans[id].name || ''))) add({
        id: 'service:firewall-camera-isolation', kind: 'firewall-policy',
        owner: 'wizard.services', enabled: true, refs: ['network:vlan:' + id, 'network:lan']
      });
    });
    return { version: VERSION, revision: revision(cfg), resources: resources,
      interfaces: Object.keys(interfaces), networks: Object.keys(networks), owners: clone(cfg.projectModel.owners) };
  }

  function validate(input) {
    var cfg = normalize(input), issues = [], seen = Object.create(null);
    if (Dhcp && cfg.dhcpPlan && cfg.dhcpPlan.enabled === true) {
      Dhcp.validate(cfg).forEach(function (issue) {
        var key = issue.field + '|' + issue.message;
        if (!seen[key]) { seen[key] = true; issues.push(issue); }
      });
    }\n    if (Bridge && cfg.bridgePlan && cfg.bridgePlan.enabled === true) {
      Bridge.validate(cfg).forEach(function (issue) {
        var key = issue.field + '|' + issue.message;
        if (!seen[key]) { seen[key] = true; issues.push(issue); }
      });
    }
    function error(field, message) {
      var key = field + '|' + message;
      if (!seen[key]) { seen[key] = true; issues.push({ level: 'error', field: field, message: message }); }
    }
    var hardware = cfg.hardware || {};
    var confirmed = hardware.confirmed === true && Array.isArray(hardware.interfaces);
    var physical = confirmed && HardwareProfile ? HardwareProfile.available(hardware) : [];
    var physicalSet = Object.create(null);
    physical.forEach(function (name) { physicalSet[name] = true; });

    var wanItems = [];
    if (cfg.multiWan && cfg.multiWan.enabled) {
      (cfg.multiWan.connections || []).forEach(function (wan, i) {
        if (wan && wan.interface) wanItems.push({ iface: String(wan.interface).trim(),
          alias: String(wan.name || '').trim(), field: 'multiWan.connections.' + i + '.interface' });
      });
    } else if (cfg.wan && cfg.wan.interface) {
      wanItems.push({ iface: String(cfg.wan.interface).trim(),
        alias: String(cfg.wan.name || '').trim(), field: 'wan.interface' });
    }
    var wanSet = Object.create(null);
    wanItems.forEach(function (wan) {
      wanSet[wan.iface] = true; if (wan.alias) wanSet[wan.alias] = true;
      if (confirmed && !physicalSet[wan.iface]) error(wan.field,
        'اینترفیس WAN «' + wan.iface + '» در فهرست سخت‌افزار تأییدشده و فعال وجود ندارد.');
    });
    function checkPhysical(name, field, role) {
      var value = String(name || '').trim();
      if (!value) return;
      if (wanSet[value]) error(field, 'اینترفیس «' + value + '» هم‌زمان در نقش WAN و ' + role + ' استفاده شده است.');
      if (confirmed && !physicalSet[value]) error(field,
        'اینترفیس «' + value + '» در فهرست سخت‌افزار تأییدشده و فعال وجود ندارد.');
    }
    var lan = cfg.lan || {};
    (!((cfg.bridgePlan || {}).enabled === true) ? (lan.ports || []) : []).forEach(function (name, i) { checkPhysical(name, 'lan.ports.' + i, 'LAN'); });

    var vlanById = Object.create(null), vlans = cfg.vlans || [];
    vlans.forEach(function (vlan, i) {
      if (!vlan || vlan.id === undefined || vlan.id === null || vlan.id === '') return;
      var id = Number(vlan.id);
      if (vlanById[id]) error('vlans.' + i + '.id', 'شناسه VLAN تکراری است: ' + id);
      vlanById[id] = vlan;
    });
    (cfg.ports || []).forEach(function (port, i) {
      if (!port || typeof port !== 'object') return;
      checkPhysical(port.interface, 'ports.' + i + '.interface', 'Bridge/VLAN');
      (port.tagged || []).forEach(function (id) {
        if (!vlanById[Number(id)]) error('ports.' + i + '.tagged', 'پورت به VLAN ناموجود ' + id + ' ارجاع می‌دهد.');
      });
      if (port.untagged !== null && port.untagged !== undefined && port.untagged !== '' &&
          !vlanById[Number(port.untagged)]) error('ports.' + i + '.untagged',
        'پورت به VLAN بدون تعریف ' + port.untagged + ' ارجاع می‌دهد.');
      if (port.bridge && (!cfg.bridge || port.bridge !== cfg.bridge.name)) error('ports.' + i + '.bridge',
        'پورت به Bridge ناموجود «' + port.bridge + '» ارجاع می‌دهد.');
    });
    var hasVlan = vlans.length > 0 || cfg.scenario === 'vlan' || cfg.scenario === 'vlan-guest' || (cfg.ports || []).length > 0;
    if (hasVlan && (!cfg.bridge || !String(cfg.bridge.name || '').trim())) {
      error('bridge.name', 'برای اتصال VLANها، Bridge معتبر پروژه باید تعریف شده باشد.');
    }
    if (cfg.guest && cfg.guest.enabled && !vlanById[Number(cfg.guest.vlanId)]) {
      error('guest.vlanId', 'شبکه مهمان به VLAN ناموجود ' + cfg.guest.vlanId + ' ارجاع می‌دهد.');
    }
    var wanVlan = cfg.wan && cfg.wan.vlan;
    if (wanVlan && wanVlan.enabled === true) {
      if (!Number.isInteger(Number(wanVlan.id)) || Number(wanVlan.id) < 2 || Number(wanVlan.id) > 4094) error('wan.vlan.id', 'شناسه VLAN مربوط به WAN باید بین 2 تا 4094 باشد.');
      if (!wanVlan.name || wanVlan.name === cfg.wan.name || wanVlan.name === cfg.wan.interface) error('wan.vlan.name', 'نام اینترفیس WAN VLAN باید معتبر و با اینترفیس پایه متفاوت باشد.');
      if (cfg.wan.medium && cfg.wan.medium !== 'ethernet') error('wan.vlan.enabled', 'WAN VLAN فقط روی Ethernet/SFP پشتیبانی می‌شود.');
      var reservedWanNames = Object.create(null);
      if (cfg.bridge && cfg.bridge.name) reservedWanNames[cfg.bridge.name] = true;
      if (cfg.lan && cfg.lan.name) reservedWanNames[cfg.lan.name] = true;
      (cfg.hardware && cfg.hardware.interfaces || []).forEach(function (item) {
        if (item && item.name && item.name !== cfg.wan.interface) reservedWanNames[item.name] = true;
      });
      (cfg.vlans || []).forEach(function (item) {
        if (item) reservedWanNames['vlan' + Number(item.id) + '-' + String(item.name || '')] = true;
      });
      (cfg.ports || []).forEach(function (item) { if (item && item.interface) reservedWanNames[item.interface] = true; });
      if (reservedWanNames[wanVlan.name]) error('wan.vlan.name', 'نام WAN VLAN با یک اینترفیس، Bridge یا VLAN داخلی موجود تداخل دارد.');
    }
    var wanLogicalName = cfg.wan && String(cfg.wan.name || '');
    if (wanLogicalName) {
      var reservedLogicalWanNames = Object.create(null);
      if (cfg.bridge && cfg.bridge.name) reservedLogicalWanNames[cfg.bridge.name] = true;
      if (cfg.lan && cfg.lan.name) reservedLogicalWanNames[cfg.lan.name] = true;
      (cfg.hardware && cfg.hardware.interfaces || []).forEach(function (item) {
        if (item && item.name && item.name !== cfg.wan.interface) reservedLogicalWanNames[item.name] = true;
      });
      (cfg.vlans || []).forEach(function (item) {
        if (item) reservedLogicalWanNames['vlan' + Number(item.id) + '-' + String(item.name || '')] = true;
      });
      if (reservedLogicalWanNames[wanLogicalName]) error('wan.name', 'نام منطقی WAN با یک Interface یا Bridge موجود تداخل دارد.');
    }

    var features = cfg.features || {}, hsOn = cfg.scenario === 'hotspot' || features.hotspot === true;
    if (hsOn) {
      var hs = cfg.hotspot || {}, hsIface = String(hs.interface || '').trim();
      var hsVlan = vlans.filter(function (v) {
        return hsIface === 'vlan' + Number(v && v.id) + '-' + String(v && v.name || '');
      })[0];
      var knownBridge = cfg.bridge && hsIface === cfg.bridge.name;
      var knownPhysical = !confirmed || !!physicalSet[hsIface];
      var logicalTunnel = /^(pppoe|wireguard|eoip|gre|ipip|ovpn|pptp|l2tp)/i.test(hsIface);
      if (/^vlan/i.test(hsIface) && !hsVlan) error('hotspot.interface',
        'Hotspot به اینترفیس VLAN ناموجود «' + hsIface + '» ارجاع می‌دهد.');
      else if (/^bridge/i.test(hsIface) && !knownBridge) error('hotspot.interface',
        'Hotspot به Bridge ناموجود «' + hsIface + '» ارجاع می‌دهد.');
      else if (hsIface && !hsVlan && !knownBridge && !logicalTunnel && !knownPhysical) error('hotspot.interface',
        'اینترفیس Hotspot در فهرست سخت‌افزار یا منابع منطقی پروژه وجود ندارد: ' + hsIface);
      if (hsIface && wanSet[hsIface]) error('hotspot.interface', 'اینترفیس Hotspot نمی‌تواند همان اینترفیس WAN باشد.');
      if (hsVlan && hsVlan.dhcpEnabled === false) error('hotspot.interface',
        'برای Hotspot روی VLAN انتخاب‌شده، DHCP همان VLAN باید فعال باشد.');
    }

    var scopes = cfg.dhcp && Array.isArray(cfg.dhcp.scopes) ? cfg.dhcp.scopes :
      (Array.isArray(cfg.dhcpScopes) ? cfg.dhcpScopes : []);
    scopes.forEach(function (scope, i) {
      if (!scope) return;
      var field = cfg.dhcpScopes ? 'dhcpScopes.' + i : 'dhcp.scopes.' + i;
      var ref = String(scope.networkId || '');
      if (ref && ref !== 'lan' && ref !== 'network:lan' && !/^network:vlan:\d+$/.test(ref)) {
        error(field + '.networkId', 'DHCP به شبکه ناموجود ارجاع می‌دهد: ' + ref);
      }
      if (/^network:vlan:\d+$/.test(ref) && !vlanById[Number(ref.split(':').pop())]) {
        error(field + '.networkId', 'DHCP به VLAN ناموجود ارجاع می‌دهد: ' + ref.split(':').pop());
      }
      if (scope.vlanId !== undefined && scope.vlanId !== null && !vlanById[Number(scope.vlanId)]) {
        error(field + '.vlanId', 'DHCP به VLAN ناموجود ' + scope.vlanId + ' ارجاع می‌دهد.');
      }
      if (scope.interface && confirmed && !physicalSet[scope.interface]) {
        var logical = scope.interface === ((cfg.bridge || {}).name || '') ||
          vlans.some(function (v) { return scope.interface === 'vlan' + Number(v.id) + '-' + String(v.name || ''); });
        if (!logical) error(field + '.interface', 'DHCP به اینترفیس ناموجود «' + scope.interface + '» ارجاع می‌دهد.');
      }
    });

    if (cfg.vpn && cfg.vpn.enabled && cfg.vpn.wanInterface && confirmed) {
      var vpnWan = String(cfg.vpn.wanInterface).trim();
      if (!physicalSet[vpnWan]) error('vpn.wanInterface', 'VPN به اینترفیس WAN ناموجود «' + vpnWan + '» ارجاع می‌دهد.');
      if (wanItems.length && !wanItems.some(function (wan) { return wan.iface === vpnWan; })) {
        error('vpn.wanInterface', 'اینترفیس انتخاب‌شده برای VPN در WANهای همین پروژه تعریف نشده است.');
      }
    }
    var workspace = cfg.vpnWorkspace || {}, selection = workspace.selection || {}, fields = workspace.fields || {};
    if ((selection.goal === 'remote' || selection.goal === 'legacy') && isObject(fields)) {
      var wanField = selection.protocol === 'wireguard' ? 'wg-rw-wan' :
        (selection.protocol === 'ipsec' ? 'ipsec-rw-wan' : 'pptp-wan');
      var selectedWan = String(fields[wanField] || '').trim();
      if (selectedWan && confirmed && !physicalSet[selectedWan]) error('vpnWorkspace.fields.' + wanField,
        'Wizard VPN به اینترفیس فیزیکی ناموجود «' + selectedWan + '» ارجاع می‌دهد.');
      if (selectedWan && wanItems.length && !wanItems.some(function (wan) { return wan.iface === selectedWan; })) {
        error('vpnWorkspace.fields.' + wanField, 'اینترفیس انتخاب‌شده برای VPN در WANهای همین پروژه ثبت نشده است.');
      }
    }
    return issues;
  }

  function same(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
  function diff(beforeInput, afterInput) {
    var before = normalize(beforeInput), after = normalize(afterInput), changes = [];
    function walk(a, b, path) {
      if (path === 'projectModel' || same(a, b)) return;
      if (Array.isArray(a) || Array.isArray(b) || !isObject(a) || !isObject(b)) {
        var root = path.split('.')[0];
        changes.push({ path: path, owner: ownerForPath(path),
          kind: a === undefined ? 'added' : (b === undefined ? 'removed' : 'updated'),
          impact: IMPACT[root] || 'یکی از منابع مشترک پروژه تغییر می‌کند.' });
        return;
      }
      var names = Object.create(null);
      Object.keys(a).concat(Object.keys(b)).forEach(function (key) { if (safeKey(key)) names[key] = true; });
      Object.keys(names).sort().forEach(function (key) { walk(a[key], b[key], path ? path + '.' + key : key); });
    }
    walk(before, after, '');
    return changes;
  }
  function preview(before, after) {
    var changes = diff(before, after), issues = validate(after);
    return { revision: revision(after), changes: changes, changeCount: changes.length,
      conflicts: issues.filter(function (x) { return x.level === 'error'; }),
      warnings: issues.filter(function (x) { return x.level === 'warning'; }) };
  }
  function revisionSummary(changes) {
    var grouped = Object.create(null);
    changes.forEach(function (x) { grouped[x.owner] = (grouped[x.owner] || 0) + 1; });
    return Object.keys(grouped).sort().map(function (owner) { return owner + ': ' + grouped[owner] + ' تغییر'; });
  }
  function commit(currentInput, proposedInput, options) {
    var opts = options || {}, current = normalize(currentInput);
    if (opts.expectedRevision !== undefined && opts.expectedRevision !== revision(current)) {
      return { ok: false, config: current, changes: [], conflicts: [{ level: 'error',
        field: 'projectModel.revision', message: 'پروژه از زمان خواندن شما تغییر کرده است؛ تغییرات را با نسخه جدید هماهنگ کنید.' }] };
    }
    var proposed = normalize(proposedInput), changes = diff(current, proposed);
    if (opts.requireValid === true) {
      var errors = validate(proposed).filter(function (x) { return x.level === 'error'; });
      if (errors.length) return { ok: false, config: current, changes: changes, conflicts: errors };
    }
    if (!changes.length) return { ok: true, config: current, changes: [], conflicts: [] };
    proposed.projectModel.revision = revision(current) + 1;
    proposed.projectModel.lastChange.unshift({ revision: proposed.projectModel.revision,
      at: opts.now || new Date().toISOString(), changeCount: changes.length, summary: revisionSummary(changes) });
    proposed.projectModel.lastChange = proposed.projectModel.lastChange.slice(0, 20);
    return { ok: true, config: proposed, changes: changes, conflicts: [] };
  }
  function setPath(object, path, value, remove) {
    var parts = String(path || '').split('.');
    if (!parts.length || parts.some(function (part) { return !part || !safeKey(part); })) throw new Error('مسیر تغییر پروژه نامعتبر است.');
    var current = object;
    for (var i = 0; i < parts.length - 1; i++) {
      var key = parts[i];
      if (current[key] === undefined || current[key] === null) current[key] = /^\d+$/.test(parts[i + 1]) ? [] : {};
      if (!isObject(current[key]) && !Array.isArray(current[key])) throw new Error('مسیر تغییر پروژه قابل پیمایش نیست.');
      current = current[key];
    }
    var last = parts[parts.length - 1];
    if (remove) {
      if (Array.isArray(current) && /^\d+$/.test(last)) current.splice(Number(last), 1);
      else delete current[last];
    } else current[last] = clone(value);
  }
  function applyOperation(currentInput, operation, options) {
    var opts = options || {}, current = normalize(currentInput);
    if (!operation || !['set', 'remove'].includes(operation.type) || !operation.path) {
      return { ok: false, config: current, changes: [], conflicts: [{ level: 'error', field: 'operation', message: 'عملیات پروژه نامعتبر است.' }] };
    }
    if (!opts.owner || opts.owner !== ownerForPath(operation.path)) {
      return { ok: false, config: current, changes: [], conflicts: [{ level: 'error', field: operation.path, message: 'این Wizard مالک منبع مورد نظر نیست؛ تغییر رد شد.' }] };
    }
    var next = clone(current);
    try { setPath(next, operation.path, operation.value, operation.type === 'remove'); }
    catch (error) {
      return { ok: false, config: current, changes: [], conflicts: [{ level: 'error', field: operation.path, message: error.message }] };
    }
    return commit(current, next, { expectedRevision: opts.expectedRevision,
      requireValid: opts.requireValid === true, now: opts.now });
  }

  return { VERSION: VERSION, OWNER_BY_ROOT: clone(OWNERS), clone: clone, normalize: normalize,
    revision: revision, toConfig: toConfig, workspaceField: workspaceField,
    ownerForPath: ownerForPath, buildResources: buildResources,
    validate: validate, diff: diff, preview: preview, commit: commit,
    applyOperation: applyOperation };
});
