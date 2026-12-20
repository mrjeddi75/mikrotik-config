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

  return { resolveScenario: resolveScenario, resolveOnboarding: resolveOnboarding };
});
