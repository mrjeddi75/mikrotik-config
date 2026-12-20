/* assistant.js — تصمیم‌گیری پایه و نرمال‌سازی انتخاب‌های Wizard */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory();
  } else {
    root.MikroTikAssistant = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var PROFILES = ['home', 'small', 'enterprise'];
  var LEVELS = ['simple', 'advanced'];

  function validProfile(value) { return PROFILES.indexOf(value) !== -1; }
  function validLevel(value) { return LEVELS.indexOf(value) !== -1; }

  // Enterprise uses segmented VLAN by default. Guest isolation also requires
  // VLAN, so the assistant selects that technical scenario regardless of profile.
  function resolveScenario(profile, features) {
    var f = features || {};
    return profile === 'enterprise' || f.guest === true ? 'vlan' : 'basic';
  }

  function ensureGuestNetwork(cfg, defaultConfig) {
    var c = cfg || {};
    c.vlans = Array.isArray(c.vlans) ? c.vlans : [];
    c.ports = Array.isArray(c.ports) ? c.ports : [];
    c.features = c.features || {};
    var guest = c.vlans.filter(function (v) {
      return v && String(v.name || '').toLowerCase() === 'guest';
    })[0];

    if (!guest) {
      var usedIds = c.vlans.map(function (v) { return Number(v && v.id); });
      var id = 20;
      while (usedIds.indexOf(id) !== -1 && id <= 4094) id += 10;
      var third = 50;
      var usedSubnets = c.vlans.map(function (v) { return String(v && v.subnet || ''); });
      while (usedSubnets.indexOf('192.168.' + third + '.0/24') !== -1 && third < 250) third++;
      guest = {
        id: id, name: 'guest',
        subnet: '192.168.' + third + '.0/24',
        gateway: '192.168.' + third + '.1',
        dhcpEnabled: true,
        dhcpStart: '192.168.' + third + '.100',
        dhcpEnd: '192.168.' + third + '.200',
        lease: '1d',
      };
      c.vlans.push(guest);
    }

    var trunk = c.ports.filter(function (p) { return p && p.isTrunk; })[0];
    if (trunk) {
      trunk.tagged = Array.isArray(trunk.tagged) ? trunk.tagged : [];
      if (trunk.tagged.map(Number).indexOf(Number(guest.id)) === -1) trunk.tagged.push(Number(guest.id));
    }

    var hasAccessMember = c.ports.some(function (p) {
      return p && p.isAccess && p.untagged !== null && p.untagged !== undefined &&
        Number(p.untagged) === Number(guest.id);
    });
    if (!hasAccessMember) {
      var usedPorts = c.ports.map(function (p) { return p && p.interface; });
      var wan = c.wan && c.wan.interface;
      var freePort = ['ether2','ether3','ether4','ether5','ether6','ether7','ether8'].filter(function (name) {
        return name !== wan && usedPorts.indexOf(name) === -1;
      })[0];
      if (freePort) c.ports.push({ interface: freePort, isTrunk: false, isAccess: true, tagged: [], untagged: Number(guest.id) });
    }

    c.guest = { enabled: true, vlanId: Number(guest.id) };
    c.features.guest = true;
    return c;
  }

  function ipv4Number(ip) {
    var p=String(ip||'').split('.'); if(p.length!==4)return null; var v=0;
    for(var i=0;i<4;i++){if(!/^\d+$/.test(p[i])||Number(p[i])>255)return null;v=v*256+Number(p[i]);}
    return v>>>0;
  }
  function networkRange(cidr,def){var p=String(cidr||'').split('/'),ip=ipv4Number(p[0]),n=p.length>1?Number(p[1]):def;if(ip===null||!Number.isInteger(n)||n<1||n>32)return null;var mask=(0xffffffff<<(32-n))>>>0,start=(ip&mask)>>>0;return{start:start,end:start+Math.pow(2,32-n)-1};}
  function overlaps(a,b){return !!(a&&b&&a.start<=b.end&&b.start<=a.end);}
  function chooseLanAddress(modemIp,currentLanIp){
    var modem=networkRange(modemIp,24),current=networkRange(currentLanIp,24);
    if(current&&modem&&!overlaps(current,modem))return currentLanIp;
    if(!modem)return current?currentLanIp:'192.168.2.1/24';
    for(var n=1;n<=254;n++){var candidate='192.168.'+n+'.1/24';if(!overlaps(networkRange(candidate,24),modem))return candidate;}
    return '10.254.0.1/24';
  }
  function applyWanTopology(cfg,topology,modemIp){
    var c=cfg||{};c.wan=c.wan||{};c.lan=c.lan||{};
    c.wan.connectionMode=topology==='router'?'router':'bridge';c.wan.modemIp=String(modemIp||'192.168.1.1').trim();
    if(topology==='router'){
      c.wan.type='dhcp';c.wan.ip='';c.wan.gateway='';
      c.lan.ip=chooseLanAddress(c.wan.modemIp,c.lan.ip||'192.168.1.1/24');
      var o=c.lan.ip.split('/')[0].split('.'),base=o[0]+'.'+o[1]+'.'+o[2]+'.';
      if(!c.lan.dhcpStart||String(c.lan.dhcpStart).indexOf(base)!==0)c.lan.dhcpStart=base+'100';
      if(!c.lan.dhcpEnd||String(c.lan.dhcpEnd).indexOf(base)!==0)c.lan.dhcpEnd=base+'200';
      c.lan.lease=c.lan.lease||'1d';c.wan.usePeerDns=true;
    }return c;
  }

  function normalizeLanPorts(cfg) {
    var c = cfg || {};
    c.wan = c.wan || {};
    c.lan = c.lan || {};
    var wanPorts = [String(c.wan.interface || '').trim(), String(c.wan.name || '').trim()].filter(Boolean);
    var ports = Array.isArray(c.lan.ports) ? c.lan.ports : [];
    c.lan.ports = ports.filter(function (name, index) {
      return name && wanPorts.indexOf(String(name).trim()) === -1 &&
        ports.indexOf(name) === index;
    });
    if (c.lan.ports.length === 0) {
      var fallback = ['ether2','ether3','ether4','ether5','ether6','ether7','ether8'].filter(function (name) {
        return wanPorts.indexOf(name) === -1;
      })[0];
      if (fallback) c.lan.ports = [fallback];
    }
    return c;
  }

  function configureLanPlan(cfg, options) {
    var c = cfg || {};
    var o = options || {};
    c.wan = c.wan || {};
    c.lan = c.lan || {};
    c.features = c.features || {};
    var layout = o.layout === 'segmented' ? 'segmented' : 'single';
    var includeGuest = layout === 'segmented' && o.guest === true;
    var includeCameras = layout === 'segmented' && o.cameras === true;
    c.lan.networkPlan = {
      layout: layout,
      guest: includeGuest,
      cameras: includeCameras,
      managedSwitch: o.managedSwitch === true
    };
    c.features.guest = includeGuest;
    if (layout === 'single' && !includeGuest) {
      c.scenario = 'basic';
      c.guest = { enabled: false, vlanId: null };
      return { ok: true, ports: [] };
    }

    if (!includeGuest && !includeCameras) {
      return { ok: false, message: 'برای ساخت چند شبکه، حداقل یک بخش دیگر مثل مهمان یا دوربین‌ها را هم انتخاب کنید.' };
    }
    var groups = [{ id: 10, name: 'staff', subnet: '192.168.10.0/24', gateway: '192.168.10.1', dhcpEnabled: true, dhcpStart: '192.168.10.100', dhcpEnd: '192.168.10.200', lease: '1d' }];
    if (includeGuest) groups.push({ id: 20, name: 'guest', subnet: '192.168.20.0/24', gateway: '192.168.20.1', dhcpEnabled: true, dhcpStart: '192.168.20.100', dhcpEnd: '192.168.20.200', lease: '1d' });
    if (includeCameras) groups.push({ id: 30, name: 'cameras', subnet: '192.168.30.0/24', gateway: '192.168.30.1', dhcpEnabled: true, dhcpStart: '192.168.30.100', dhcpEnd: '192.168.30.200', lease: '1d' });

    var wanPorts = [String(c.wan.interface || '').trim(), String(c.wan.name || '').trim()];
    var free = ['ether2','ether3','ether4','ether5','ether6','ether7','ether8'].filter(function (p) {
      return wanPorts.indexOf(p) === -1;
    });
    var required = o.managedSwitch === true ? 1 : groups.length;
    if (free.length < required) {
      return { ok: false, message: 'برای این چیدمان، تعداد پورت آزاد کافی نیست. پورت WAN را بررسی کنید یا تعداد شبکه‌ها را کاهش دهید.' };
    }
    var ports = [];
    if (o.managedSwitch === true) {
      ports.push({ interface: free[0], isTrunk: true, isAccess: false, tagged: groups.map(function (g) { return g.id; }), untagged: null });
    } else {
      groups.forEach(function (g, i) {
        ports.push({ interface: free[i], isTrunk: false, isAccess: true, tagged: [], untagged: g.id });
      });
    }
    c.scenario = 'vlan';
    c.vlans = groups;
    c.ports = ports;
    c.bridge = c.bridge || { name: 'bridge1', protocolMode: 'rstp' };
    c.guest = includeGuest ? { enabled: true, vlanId: 20 } : { enabled: false, vlanId: null };
    return { ok: true, ports: ports };
  }

  function resolveOnboarding(cfg, settings) {
    var c = cfg || {};
    var s = settings || {};
    var scenario = c.scenario || 'basic';
    var profile = validProfile(c.profile) ? c.profile :
      (scenario === 'vlan' || scenario === 'vlan-guest' ? 'enterprise' :
        (validProfile(s.profile) && s.profile !== 'enterprise' ? s.profile : 'home'));
    var level = validLevel(c.level) ? c.level :
      (validLevel(s.level) ? s.level : (s.mode === 'pro' ? 'advanced' : 'simple'));
    return { profile: profile, level: level };
  }

  return { resolveScenario: resolveScenario, resolveOnboarding: resolveOnboarding, ensureGuestNetwork: ensureGuestNetwork, chooseLanAddress: chooseLanAddress, applyWanTopology: applyWanTopology, normalizeLanPorts: normalizeLanPorts, configureLanPlan: configureLanPlan };
});
