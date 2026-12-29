/* operation-center.js — explicit operation routing for the start screen */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.MikroTikOperationCenter = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var ROUTES = {
    setup: { kind: 'wizard', step: 'start' },
    internet: { kind: 'wizard', step: 'wan' },
    network: { kind: 'wizard', step: 'lan' },
    dhcp: { kind: 'wizard', step: 'lan' },
    vlan: { kind: 'wizard', step: 'lan', profile: 'enterprise' },
    hotspot: { kind: 'wizard', step: 'hotspot', features: ['hotspot'] },
    vpn: { kind: 'vpn' },
    security: { kind: 'wizard', step: 'extras', features: ['security'] },
    portforward: { kind: 'wizard', step: 'extras', features: ['portforward'] },
    traffic: { kind: 'wizard', step: 'extras', features: ['bandwidth'] },
    tools: { kind: 'tools' }
  };

  function resolve(id) {
    var route = ROUTES[id];
    if (!route) return null;
    return {
      id: id,
      kind: route.kind,
      step: route.step || null,
      profile: route.profile || null,
      features: route.features ? route.features.slice() : []
    };
  }

  function bind(root, handlers) {
    if (!root || typeof root.querySelectorAll !== 'function') return 0;
    handlers = handlers || {};
    var count = 0;
    Array.prototype.forEach.call(root.querySelectorAll('[data-operation]'), function (button) {
      if (!button || typeof button.addEventListener !== 'function') return;
      button.addEventListener('click', function () {
        var id = button.getAttribute('data-operation');
        var route = resolve(id);
        if (route && typeof handlers.onSelect === 'function') handlers.onSelect(id, route);
      });
      count++;
    });
    Array.prototype.forEach.call(root.querySelectorAll('[data-operation-back]'), function (button) {
      if (!button || typeof button.addEventListener !== 'function') return;
      button.addEventListener('click', function () {
        if (typeof handlers.onBack === 'function') handlers.onBack();
      });
      count++;
    });
    return count;
  }

  return { resolve: resolve, bind: bind };
});
