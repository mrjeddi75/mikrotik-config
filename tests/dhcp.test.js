'use strict';

const assert = require('node:assert/strict');
const Templates = require('../js/templates.js');
const HardwareProfile = require('../js/hardware-profile.js');
const Bridge = require('../js/bridge.js');
const DHCP = require('../js/dhcp.js');
const ProjectModel = require('../js/project-model.js');
const Validation = require('../js/validation.js');
const Generator = require('../js/generator.js');

let count = 0;
function test(name, fn) {
  fn();
  count++;
  process.stdout.write('✓ ' + name + '\n');
}
function hardware(names) {
  const profile = HardwareProfile.createProfile('custom');
  profile.interfaces = names.map(name => ({
    name: name,
    type: name.indexOf('sfp') === 0 ? 'sfp' : 'ethernet',
    enabled: true
  }));
  profile.confirmed = true;
  return profile;
}
function basic(version) {
  const cfg = Templates.defaultConfig('basic');
  cfg.routerosVersion = String(version || '7');
  cfg.hardware = hardware(['ether1','ether2','ether3','ether4','ether5']);
  cfg.wan.interface = 'ether1';
  cfg.wan.name = 'wan';
  cfg.wan.type = 'dhcp';
  cfg.wan.connectionMode = 'bridge';
  cfg.lan.ports = ['ether2','ether3','ether4','ether5'];
  return cfg;
}
function vlan(version) {
  const cfg = Templates.defaultConfig('vlan');
  cfg.routerosVersion = String(version || '7');
  cfg.hardware = hardware(['ether1','ether2','ether3','ether4']);
  cfg.wan.interface = 'ether1';
  cfg.wan.name = 'wan';
  cfg.wan.type = 'dhcp';
  cfg.wan.connectionMode = 'bridge';
  cfg.lan.ports = [];
  cfg.bridge = { name: 'bridge1', protocolMode: 'rstp' };
  cfg.vlans = [
    { id: 10, name: 'staff', subnet: '10.10.10.0/24', gateway: '10.10.10.1',
      dhcpEnabled: true, dhcpStart: '10.10.10.100', dhcpEnd: '10.10.10.200', lease: '1d' },
    { id: 20, name: 'guest', subnet: '10.20.20.0/24', gateway: '10.20.20.1',
      dhcpEnabled: true, dhcpStart: '10.20.20.100', dhcpEnd: '10.20.20.200', lease: '1d' }
  ];
  cfg.ports = [{ interface: 'ether2', isTrunk: true, isAccess: false, tagged: [10,20], untagged: null }];
  cfg.features.guest = false;
  cfg.guest = { enabled: false, vlanId: null };
  return cfg;
}
function bridgePlan(version) {
  const cfg = basic(version);
  cfg.bridgePlan = {
    enabled: true,
    managementConfirmed: true,
    bridges: [
      { id: 'bridge-1', name: 'br-office', protocolMode: 'rstp', ports: ['ether2','ether3'],
        l3: { enabled: true, ip: '10.10.10.1/24', dhcpEnabled: true,
          dhcpStart: '10.10.10.100', dhcpEnd: '10.10.10.200', lease: '1d' },
        management: true, managementConfirmed: true },
      { id: 'bridge-2', name: 'br-guest', protocolMode: 'rstp', ports: ['ether4'],
        l3: { enabled: true, ip: '10.20.20.1/24', dhcpEnabled: false,
          dhcpStart: '', dhcpEnd: '', lease: '1d' },
        management: false, managementConfirmed: false }
    ],
    standalone: [
      { id: 'port-1', interface: 'ether5',
        l3: { enabled: true, ip: '10.30.30.1/24', dhcpEnabled: false,
          dhcpStart: '', dhcpEnd: '', lease: '1d' },
        management: false, managementConfirmed: false }
    ]
  };
  return cfg;
}
function errors(issues) { return issues.filter(item => item.level === 'error'); }
function hasError(issues, field) {
  return errors(issues).some(item => item.field.indexOf(field) !== -1);
}
function countText(text, part) {
  return text.split(part).length - 1;
}
function validBasicPlan(version) {
  const cfg = basic(version);
  cfg.dhcpPlan = DHCP.fromConfig(cfg);
  return cfg;
}

test('migration preserves the existing LAN DHCP Server and Pool names', function () {
  const cfg = basic('7');
  const plan = DHCP.fromConfig(cfg);
  assert.equal(plan.enabled, true);
  assert.equal(plan.servers.length, 1);
  assert.equal(plan.servers[0].name, 'dhcp-lan');
  assert.equal(plan.servers[0].poolName, 'pool-lan');
  assert.equal(plan.servers[0].networkId, 'network:lan');
});
test('legacy projects still use the original embedded LAN DHCP generator when the new Wizard is disabled', function () {
  const cfg = basic('7');
  const generated = Generator.generateProject(cfg, { now: '2026-12-31T00:00:00Z' }).rsc;
  assert.match(generated, /\/ip dhcp-server add name=dhcp-lan/);
  assert.match(generated, /\/ip pool add name=pool-lan/);
  assert.equal(generated.includes('DHCP مستقل:'), false);
});
test('RouterOS v6 and v7 migrate LAN DHCP once without generating duplicate legacy commands', function () {
  for (const version of ['6','7']) {
    const cfg = validBasicPlan(version);
    const issues = Validation.validateProject(cfg);
    assert.equal(errors(issues).length, 0, 'valid v' + version + ' project: ' + errors(issues).map(x => x.message).join(' | '));
    const generated = Generator.generateProject(cfg, { now: '2026-12-31T00:00:00Z' }).rsc;
    assert.equal(countText(generated, '/ip dhcp-server add name=dhcp-lan'), 1);
    assert.equal(countText(generated, '/ip pool add name=pool-lan'), 1);
    assert.equal(countText(generated, '/ip dhcp-server network add address=192.168.1.0/24 gateway=192.168.1.1'), 1);
  }
});
test('DHCP on multiple VLANs is generated once per existing VLAN on RouterOS v6/v7', function () {
  for (const version of ['6','7']) {
    const cfg = vlan(version);
    cfg.dhcpPlan = DHCP.fromConfig(cfg);
    assert.deepEqual(cfg.dhcpPlan.servers.map(x => x.networkId), ['network:vlan:10','network:vlan:20']);
    assert.equal(errors(Validation.validateProject(cfg)).length, 0);
    const generated = Generator.generateProject(cfg, { now: '2026-12-31T00:00:00Z' }).rsc;
    assert.equal(countText(generated, '/ip dhcp-server add name=dhcp-vlan10'), 1);
    assert.equal(countText(generated, '/ip dhcp-server add name=dhcp-vlan20'), 1);
    assert.match(generated, /name=dhcp-vlan10 interface=vlan10-staff address-pool=pool-vlan10/);
    assert.match(generated, /name=dhcp-vlan20 interface=vlan20-guest address-pool=pool-vlan20/);
  }
});
test('BridgePlan Server and standalone-port Relay attach to the correct existing interfaces', function () {
  for (const version of ['6','7']) {
    const cfg = bridgePlan(version);
    const networks = DHCP.getNetworks(cfg);
    assert.deepEqual(networks.map(x => x.networkId), [
      'network:bridge:br-office','network:bridge:br-guest','network:port:ether5'
    ]);
    const first = DHCP.createServer(networks[0], 0, cfg);
    const second = DHCP.createServer(networks[1], 1, cfg);
    const relay = DHCP.createRelay(networks[2], 0);
    relay.dhcpServers = ['10.0.0.10'];
    relay.localAddress = '10.30.30.1';
    cfg.dhcpPlan = { enabled: true, servers: [first, second], relays: [relay] };
    assert.equal(errors(Validation.validateProject(cfg)).length, 0);
    const generated = Generator.generateProject(cfg, { now: '2026-12-31T00:00:00Z' }).rsc;
    assert.match(generated, /\/ip dhcp-server add name=dhcp-bridge-1 .*interface=br-office/);
    assert.match(generated, /\/ip dhcp-server add name=dhcp-bridge-2 .*interface=br-guest/);
    assert.match(generated, /\/ip dhcp-relay add name=relay-ether5 interface=ether5 dhcp-server=10\.0\.0\.10 local-address=10\.30\.30\.1/);
    assert.equal(countText(generated, '/ip dhcp-server add name=dhcp-bridge-1'), 1);
  }
});
test('Project Model records DHCP Server and Relay ownership and real network interfaces', function () {
  const cfg = bridgePlan('7');
  const networks = DHCP.getNetworks(cfg);
  const server = DHCP.createServer(networks[0], 0, cfg);
  const relay = DHCP.createRelay(networks[2], 0);
  relay.dhcpServers = ['10.0.0.10'];
  relay.localAddress = '10.30.30.1';
  cfg.dhcpPlan = { enabled: true, servers: [server], relays: [relay] };
  const resources = ProjectModel.buildResources(cfg).resources;
  const dhcp = resources.find(item => item.id === 'dhcp:server:server-1');
  const relayResource = resources.find(item => item.id === 'dhcp:relay:relay-1');
  assert.ok(dhcp);
  assert.equal(dhcp.owner, 'wizard.dhcp');
  assert.equal(dhcp.interface, 'br-office');
  assert.ok(relayResource);
  assert.equal(relayResource.interface, 'ether5');
});
test('DHCP rejects a missing or unsupported network reference', function () {
  const cfg = validBasicPlan('7');
  cfg.dhcpPlan.servers[0].networkId = 'network:missing';
  assert.ok(hasError(DHCP.validate(cfg), 'dhcpPlan.servers.0.networkId'));
});
test('DHCP rejects a Gateway that differs from the router IP on its selected Interface', function () {
  const cfg = validBasicPlan('7');
  cfg.dhcpPlan.servers[0].gateway = '192.168.1.254';
  assert.ok(hasError(DHCP.validate(cfg), 'dhcpPlan.servers.0.gateway'));
});
test('DHCP Pool must not include Gateway, Network, Broadcast or another Subnet', function () {
  const gateway = validBasicPlan('7');
  gateway.dhcpPlan.servers[0].pool.start = '192.168.1.1';
  assert.ok(hasError(DHCP.validate(gateway), 'dhcpPlan.servers.0.pool'));
  const network = validBasicPlan('7');
  network.dhcpPlan.servers[0].pool.start = '192.168.1.0';
  assert.ok(hasError(DHCP.validate(network), 'dhcpPlan.servers.0.pool'));
  const broadcast = validBasicPlan('7');
  broadcast.dhcpPlan.servers[0].pool.end = '192.168.1.255';
  assert.ok(hasError(DHCP.validate(broadcast), 'dhcpPlan.servers.0.pool'));
  const outside = validBasicPlan('7');
  outside.dhcpPlan.servers[0].pool.end = '192.168.2.200';
  assert.ok(hasError(DHCP.validate(outside), 'dhcpPlan.servers.0.pool'));
});
test('DHCP validates Lease Time, DNS and domain values', function () {
  const cfg = validBasicPlan('7');
  cfg.dhcpPlan.servers[0].leaseTime = '0d';
  cfg.dhcpPlan.servers[0].dnsServers = '1.1.1.1,999.1.1.1';
  cfg.dhcpPlan.servers[0].domain = 'bad_domain';
  const issues = DHCP.validate(cfg);
  assert.ok(hasError(issues, 'leaseTime'));
  assert.ok(hasError(issues, 'dnsServers'));
  assert.ok(hasError(issues, 'domain'));
});
test('Static IP reservations require a valid Unicast MAC and IP inside the same Subnet', function () {
  const cfg = validBasicPlan('7');
  cfg.dhcpPlan.servers[0].reservations = [
    { id: 'res-1', address: '192.168.1.20', macAddress: 'AA:BB:CC:DD:EE:01', hostName: 'printer-1', comment: 'Office printer' }
  ];
  assert.equal(errors(DHCP.validate(cfg)).length, 0);
  const generated = Generator.generateProject(cfg, { now: '2026-12-31T00:00:00Z' }).rsc;
  assert.match(generated, /\/ip dhcp-server lease add address=192\.168\.1\.20 mac-address=AA:BB:CC:DD:EE:01 server=dhcp-lan/);
  assert.match(generated, /host-name="printer-1"/);
  cfg.dhcpPlan.servers[0].reservations[0].macAddress = '01:00:00:00:00:01';
  assert.ok(hasError(DHCP.validate(cfg), 'reservations.0.macAddress'));
});
test('Static reservations cannot duplicate each other, collide with Gateway or overlap the dynamic Pool', function () {
  const cfg = validBasicPlan('7');
  cfg.dhcpPlan.servers[0].reservations = [
    { id: 'res-1', address: '192.168.1.20', macAddress: 'AA:BB:CC:DD:EE:01' },
    { id: 'res-2', address: '192.168.1.20', macAddress: 'AA:BB:CC:DD:EE:02' },
    { id: 'res-3', address: '192.168.1.30', macAddress: 'AA:BB:CC:DD:EE:03' }
  ];
  assert.ok(hasError(DHCP.validate(cfg), 'reservations.1.address'));
  cfg.dhcpPlan.servers[0].reservations = [
    { id: 'res-1', address: '192.168.1.1', macAddress: 'AA:BB:CC:DD:EE:01' }
  ];
  assert.ok(hasError(DHCP.validate(cfg), 'reservations.0.address'));
  cfg.dhcpPlan.servers[0].reservations = [
    { id: 'res-1', address: '192.168.1.120', macAddress: 'AA:BB:CC:DD:EE:01' }
  ];
  assert.ok(hasError(DHCP.validate(cfg), 'reservations.0.address'));
});
test('Static-only DHCP requires at least one reservation and accepts valid reservation entries', function () {
  const cfg = validBasicPlan('7');
  cfg.dhcpPlan.servers[0].pool.enabled = false;
  assert.ok(hasError(DHCP.validate(cfg), 'dhcpPlan.servers.0.pool'));
  cfg.dhcpPlan.servers[0].reservations = [
    { id: 'res-1', address: '192.168.1.20', macAddress: 'AA:BB:CC:DD:EE:01' }
  ];
  assert.equal(errors(DHCP.validate(cfg)).length, 0);
  const generated = Generator.generateProject(cfg, { now: '2026-12-31T00:00:00Z' }).rsc;
  assert.match(generated, /address-pool=static-only/);
});
test('One interface cannot host two DHCP Servers or a Server and a Relay', function () {
  const cfg = validBasicPlan('7');
  const networks = DHCP.getNetworks(cfg);
  cfg.dhcpPlan.servers.push(DHCP.createServer(networks[0], 1, cfg));
  assert.ok(hasError(DHCP.validate(cfg), 'dhcpPlan.servers.1.networkId'));
  cfg.dhcpPlan.servers = [cfg.dhcpPlan.servers[0]];
  const relay = DHCP.createRelay(networks[0], 0);
  relay.dhcpServers = ['10.0.0.10'];
  cfg.dhcpPlan.relays = [relay];
  assert.ok(hasError(DHCP.validate(cfg), 'dhcpPlan.relays.0.networkId'));
});
test('DHCP Relay requires an upstream server outside the client Subnet', function () {
  const cfg = bridgePlan('7');
  const networks = DHCP.getNetworks(cfg);
  const relay = DHCP.createRelay(networks[2], 0);
  relay.dhcpServers = ['10.30.30.10'];
  relay.localAddress = '10.30.30.1';
  cfg.dhcpPlan = { enabled: true, servers: [], relays: [relay] };
  assert.ok(hasError(DHCP.validate(cfg), 'dhcpPlan.relays.0.dhcpServers'));
  cfg.dhcpPlan.relays[0].dhcpServers = ['10.0.0.10'];
  cfg.dhcpPlan.relays[0].localAddress = '10.30.30.2';
  assert.ok(hasError(DHCP.validate(cfg), 'localAddress'));
  cfg.dhcpPlan.relays[0].localAddress = '10.30.30.1';
  assert.equal(errors(DHCP.validate(cfg)).length, 0);
});
test('DHCP cannot create a Server on WAN, an empty plan or a non-existent interface', function () {
  const cfg = validBasicPlan('7');
  cfg.dhcpPlan.servers[0].networkId = 'network:missing';
  assert.ok(hasError(DHCP.validate(cfg), 'networkId'));
  cfg.dhcpPlan = { enabled: true, servers: [], relays: [] };
  assert.ok(hasError(DHCP.validate(cfg), 'dhcpPlan'));
  const wan = validBasicPlan('7');
  wan.dhcpPlan.servers[0].networkId = 'network:lan';
  wan.lan.name = 'ether1';
  assert.ok(hasError(DHCP.validate(wan), 'networkId'));
});
test('DHCP Relay emits an independent RouterOS Relay command', function () {
  const cfg = bridgePlan('7');
  const networks = DHCP.getNetworks(cfg);
  const relay = DHCP.createRelay(networks[2], 0);
  relay.dhcpServers = ['10.0.0.10','10.0.0.11'];
  relay.localAddress = '10.30.30.1';
  cfg.dhcpPlan = { enabled: true, servers: [], relays: [relay] };
  const generated = Generator.generateProject(cfg, { now: '2026-12-31T00:00:00Z' }).rsc;
  assert.match(generated, /\/ip dhcp-relay add name=relay-ether5 interface=ether5 dhcp-server=10\.0\.0\.10,10\.0\.0\.11 local-address=10\.30\.30\.1/);
});
test('Hotspot on a VLAN reuses the independent DHCP Pool and requires a dynamic DHCP Server', function () {
  const cfg = vlan('7');
  cfg.features.hotspot = true;
  cfg.hotspot.interface = 'vlan10-staff';
  cfg.hotspot.network = '10.10.10.0/24';
  cfg.hotspot.gateway = '10.10.10.1';
  cfg.hotspot.poolStart = '10.10.10.100';
  cfg.hotspot.poolEnd = '10.10.10.200';
  cfg.dhcpPlan = DHCP.fromConfig(cfg);
  assert.equal(errors(DHCP.validate(cfg)).length, 0);
  const generated = Generator.generateProject(cfg, { now: '2026-12-31T00:00:00Z' }).rsc;
  assert.match(generated, /hotspot.*address-pool=pool-vlan10|address-pool=pool-vlan10.*hotspot/);
  cfg.dhcpPlan.servers = cfg.dhcpPlan.servers.filter(x => x.networkId !== 'network:vlan:10');
  assert.ok(hasError(DHCP.validate(cfg), 'dhcpPlan'));
});

test('Hotspot on the existing LAN reuses the independent DHCP Server without a duplicate', function () {
  const cfg = basic('7');
  cfg.features.hotspot = true;
  cfg.hotspot.interface = cfg.lan.name;
  cfg.hotspot.network = '192.168.1.0/24';
  cfg.hotspot.gateway = '192.168.1.1';
  cfg.hotspot.poolStart = '192.168.1.100';
  cfg.hotspot.poolEnd = '192.168.1.200';
  cfg.dhcpPlan = DHCP.fromConfig(cfg);
  assert.equal(errors(DHCP.validate(cfg)).length, 0);
  const generated = Generator.generateProject(cfg, { now: '2026-12-31T00:00:00Z' }).rsc;
  assert.equal(countText(generated, '/ip dhcp-server add name=dhcp-lan'), 1);
  assert.match(generated, /\/ip hotspot add name=hotspot1 interface=bridge-lan address-pool=pool-lan/);
});

test('An enabled DHCP Plan creates no duplicate legacy DHCP resources in Project Model', function () {
  const cfg = vlan('7');
  cfg.dhcpPlan = DHCP.fromConfig(cfg);
  const resources = ProjectModel.buildResources(cfg).resources;
  assert.equal(resources.filter(x => x.kind === 'dhcp' && x.owner === 'wizard.vlan').length, 0);
  assert.equal(resources.filter(x => x.kind === 'dhcp' && x.owner === 'wizard.dhcp').length, 2);
});
test('Suggested Pool excludes the router gateway and uses the preferred /24 range when available', function () {
  const network = DHCP.getNetworks(basic('7'))[0];
  assert.deepEqual(DHCP.suggestedPool(network), { start: '192.168.1.100', end: '192.168.1.200' });
  assert.equal(DHCP.validMac('AA:BB:CC:DD:EE:01'), true);
  assert.equal(DHCP.validMac('01:00:00:00:00:01'), false);
});
console.log('DHCP Wizard tests passed (' + count + ' regression groups).');
