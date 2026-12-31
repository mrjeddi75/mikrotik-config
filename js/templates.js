/*
 * templates.js — پیکربندی پیش‌فرض و قالب‌های آماده
 * قالب‌ها فقط «فرم را پر می‌کنند» و همه‌ی مقادیر قابل ویرایش‌اند.
 */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory();
  } else {
    root.MikroTikTemplates = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function clone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  /** پیکربندی خالی/پیش‌فرض برای هر سناریو */
  function defaultConfig(scenario) {
    var cfg = {
      app: 'mikrotik-config',
      schema: 1,
      routerosVersion: '7',
      scenario: scenario || 'basic',
      identity: 'MikroTik',
      wan: { interface: 'ether1', name: 'wan', type: 'dhcp', connectionMode: 'router', medium: 'ethernet', modemIp: '192.168.1.1', modemPrefix: 24, ip: '', gateway: '', usePeerDns: true, pppoeUser: '', pppoeService: '', routeDistance: 1, lastBridgeType: 'dhcp', vlan: { enabled: false, id: 100, name: 'wan-vlan' }, lte: { apn: '', allowRoaming: false, useNetworkApn: true }, wireless: { driver: 'legacy', ssid: '', security: 'wpa2-psk' } },
      lan: {
        name: 'bridge-lan',
        ports: ['ether2', 'ether3', 'ether4', 'ether5'],
        ip: '192.168.1.1/24',
        dhcpEnabled: true,
        dhcpStart: '192.168.1.100',
        dhcpEnd: '192.168.1.200',
        lease: '1d',
      },
      dns: { servers: '8.8.8.8,1.1.1.1', allowRemote: false },
      nat: { masquerade: true },
      features: { guest: false, hotspot: false },
      system: { ntp: { enabled: false, primary: '162.159.200.1', secondary: '162.159.200.123' }, adminUser: { enabled: false, name: 'netadmin' } },
      extras: {
        portForward: { enabled: false, rules: [] },
        security: { enabled: false, allowIcmp: true, ipv6Enabled: false },
        bandwidth: { enabled: false, mode: 'pcq', downRate: '20M', upRate: '5M', perUserDown: '4M', perUserUp: '1M' },
      },
      bridge: { name: 'bridge1', protocolMode: 'rstp' },
      bridgePlan: { enabled: false, bridges: [], standalone: [], managementConfirmed: false },
      dhcpPlan: { enabled: false, servers: [], relays: [] },
      vlans: [],
      ports: [],
      guest: { enabled: false, vlanId: null },
      hotspot: {
        interface: 'ether5',
        network: '10.5.50.0/24',
        gateway: '10.5.50.1',
        poolStart: '10.5.50.10',
        poolEnd: '10.5.50.254',
        lease: '1h',
        profileName: 'hsprof1',
        serverName: 'hotspot1',
        dnsName: 'login.local',
        idleTimeout: '5m',
        addressesPerMac: 2,
        userProfiles: [{ name: 'up-default', rateLimit: '2M/2M', sharedUsers: 1 }],
        users: [{ name: 'user1', profile: 'up-default', rateLimit: '', comment: '' }],
        walledGarden: [],
      },
    };

    if (scenario === 'vlan' || scenario === 'vlan-guest') {
      cfg.vlans = [
        { id: 10, name: 'lan', subnet: '192.168.10.0/24', gateway: '192.168.10.1', dhcpEnabled: true, dhcpStart: '192.168.10.100', dhcpEnd: '192.168.10.200', lease: '1d' },
      ];
      cfg.ports = [
        { interface: 'ether2', isTrunk: true, isAccess: false, tagged: [10], untagged: null },
        { interface: 'ether3', isTrunk: false, isAccess: true, tagged: [], untagged: 10 },
      ];
    }
    if (scenario === 'vlan-guest') {
      cfg.vlans = [
        { id: 10, name: 'lan', subnet: '192.168.10.0/24', gateway: '192.168.10.1', dhcpEnabled: true, dhcpStart: '192.168.10.100', dhcpEnd: '192.168.10.200', lease: '1d' },
        { id: 20, name: 'guest', subnet: '192.168.20.0/24', gateway: '192.168.20.1', dhcpEnabled: true, dhcpStart: '192.168.20.100', dhcpEnd: '192.168.20.200', lease: '1d' },
      ];
      cfg.ports = [
        { interface: 'ether2', isTrunk: true, isAccess: false, tagged: [10, 20], untagged: null },
        { interface: 'ether3', isTrunk: false, isAccess: true, tagged: [], untagged: 10 },
        { interface: 'ether4', isTrunk: false, isAccess: true, tagged: [], untagged: 20 },
      ];
      cfg.guest = { enabled: true, vlanId: 20 };
    }
    return cfg;
  }

  var TEMPLATES = [
    {
      id: 'home',
      title: 'خانه',
      icon: '🏠',
      vlan: false,
      description: 'اینترنت + یک شبکه‌ی داخلی ساده با DHCP — مناسب منازل',
      apply: function () {
        var c = defaultConfig('basic');
        c.identity = 'Home-Router';
        return c;
      },
    },
    {
      id: 'office',
      title: 'دفتر',
      icon: '🏢',
      vlan: true,
      description: 'دو VLAN برای کارکنان و سرور/چاپگر با تفکیک ترافیک',
      apply: function () {
        var c = defaultConfig('vlan');
        c.identity = 'Office-Router';
        c.bridge = { name: 'bridge-office', protocolMode: 'rstp' };
        c.vlans = [
          { id: 10, name: 'staff', subnet: '192.168.10.0/24', gateway: '192.168.10.1', dhcpEnabled: true, dhcpStart: '192.168.10.100', dhcpEnd: '192.168.10.200', lease: '1d' },
          { id: 20, name: 'servers', subnet: '192.168.20.0/24', gateway: '192.168.20.1', dhcpEnabled: true, dhcpStart: '192.168.20.100', dhcpEnd: '192.168.20.150', lease: '1d' },
        ];
        c.ports = [
          { interface: 'ether2', isTrunk: true, isAccess: false, tagged: [10, 20], untagged: null },
          { interface: 'ether3', isTrunk: false, isAccess: true, tagged: [], untagged: 10 },
          { interface: 'ether4', isTrunk: false, isAccess: true, tagged: [], untagged: 10 },
          { interface: 'ether5', isTrunk: false, isAccess: true, tagged: [], untagged: 20 },
        ];
        return c;
      },
    },
    {
      id: 'lab',
      title: 'آزمایشگاه',
      icon: '🧪',
      vlan: false,
      description: 'شبکه‌ی آزمایشی با رنج 10.x برای تست بدون هم‌پوشانی با شبکه‌ی اصلی',
      apply: function () {
        var c = defaultConfig('basic');
        c.identity = 'Lab-Router';
        c.lan = {
          name: 'bridge-lab',
          ports: ['ether2', 'ether3', 'ether4', 'ether5'],
          ip: '10.10.10.1/24',
          dhcpEnabled: true,
          dhcpStart: '10.10.10.50',
          dhcpEnd: '10.10.10.150',
          lease: '2h',
        };
        c.dns = { servers: '1.1.1.1', allowRemote: false };
        return c;
      },
    },
    {
      id: 'guest',
      title: 'شبکه‌ی مهمان',
      icon: '👥',
      vlan: true,
      description: 'شبکه‌ی اصلی + شبکه‌ی مهمان ایزوله (فقط اینترنت) با VLAN',
      apply: function () {
        var c = defaultConfig('vlan-guest');
        c.identity = 'Guest-Router';
        c.vlans = [
          { id: 10, name: 'private', subnet: '192.168.10.0/24', gateway: '192.168.10.1', dhcpEnabled: true, dhcpStart: '192.168.10.100', dhcpEnd: '192.168.10.200', lease: '1d' },
          { id: 20, name: 'guest', subnet: '192.168.50.0/24', gateway: '192.168.50.1', dhcpEnabled: true, dhcpStart: '192.168.50.100', dhcpEnd: '192.168.50.200', lease: '1d' },
        ];
        c.ports = [
          { interface: 'ether2', isTrunk: true, isAccess: false, tagged: [10, 20], untagged: null },
          { interface: 'ether3', isTrunk: false, isAccess: true, tagged: [], untagged: 10 },
          { interface: 'ether4', isTrunk: false, isAccess: true, tagged: [], untagged: 20 },
        ];
        c.guest = { enabled: true, vlanId: 20 };
        return c;
      },
    },
    {
      id: 'dual-net',
      title: 'دو اینترنت',
      icon: '🌐',
      vlan: true,
      description: 'دو شبکه‌ی کاملاً مجزا (مثلاً برای دو خط/دو گروه کاربری) — توجه: Failover خارج از محدوده‌ی نسخه اول است',
      apply: function () {
        var c = defaultConfig('vlan');
        c.identity = 'Dual-Net-Router';
        c.vlans = [
          { id: 10, name: 'net1', subnet: '192.168.10.0/24', gateway: '192.168.10.1', dhcpEnabled: true, dhcpStart: '192.168.10.100', dhcpEnd: '192.168.10.200', lease: '1d' },
          { id: 20, name: 'net2', subnet: '192.168.20.0/24', gateway: '192.168.20.1', dhcpEnabled: true, dhcpStart: '192.168.20.100', dhcpEnd: '192.168.20.200', lease: '1d' },
        ];
        c.ports = [
          { interface: 'ether2', isTrunk: true, isAccess: false, tagged: [10, 20], untagged: null },
          { interface: 'ether3', isTrunk: false, isAccess: true, tagged: [], untagged: 10 },
          { interface: 'ether4', isTrunk: false, isAccess: true, tagged: [], untagged: 20 },
        ];
        return c;
      },
    },
    {
      id: 'hotspot',
      title: 'هات‌اسپات کاربران',
      icon: '📶',
      vlan: 'both',
      description: 'پیکربندی HotSpot با پروفایل سرعت و کاربران (بدون رمز عبور)',
      apply: function () {
        var c = defaultConfig('hotspot');
        c.identity = 'Hotspot-Router';
        return c;
      },
    },
  ];

  function getTemplate(id) {
    var t = TEMPLATES.filter(function (x) { return x.id === id; })[0];
    return t ? clone(t.apply()) : null;
  }

  function listTemplates() {
    return TEMPLATES.map(function (t) {
      return { id: t.id, title: t.title, icon: t.icon, description: t.description, vlan: t.vlan };
    });
  }

  return {
    defaultConfig: defaultConfig,
    getTemplate: getTemplate,
    listTemplates: listTemplates,
    clone: clone,
  };
});
