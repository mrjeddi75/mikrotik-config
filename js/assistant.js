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
      return v && (String(v.name || '').toLowerCase() === 'guest' ||
        (c.guest && Number(v.id) === Number(c.guest.vlanId)));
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

    var hasMember = c.ports.some(function (p) {
      return p && (p.untagged !== null && p.untagged !== undefined && Number(p.untagged) === Number(guest.id) ||
        Array.isArray(p.tagged) && p.tagged.map(Number).indexOf(Number(guest.id)) !== -1);
    });
    if (!hasMember) {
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

  return { resolveScenario: resolveScenario, resolveOnboarding: resolveOnboarding, ensureGuestNetwork: ensureGuestNetwork };
});
