'use strict';

const assert = require('assert');
const HardwareProfile = require('../js/hardware-profile.js');
const Templates = require('../js/templates.js');
const Bridge = require('../js/bridge.js');
const ProjectModel = require('../js/project-model.js');
const Validation = require('../js/validation.js');
const Generator = require('../js/generator.js');

function makeConfig(version) {
  const cfg = Templates.defaultConfig('basic');
  cfg.routerosVersion = String(version);
  cfg.hardware = HardwareProfile.createProfile('custom');
  cfg.hardware.interfaces = ['ether1','ether2','ether3','ether4','ether5','sfp1'].map(name => ({
    name: name, type: name.indexOf('sfp') === 0 ? 'sfp' : 'ethernet', enabled: true
  }));
  cfg.hardware.confirmed = true;
  cfg.wan.interface = 'ether1';
  cfg.wan.name = 'wan';
  cfg.wan.type = 'dhcp';
  cfg.wan.connectionMode = 'bridge';
  cfg.bridgePlan = {
    enabled: true,
    managementConfirmed: true,
    bridges: [
      {
        id: 'bridge-1', name: 'br-office', protocolMode: 'rstp', ports: ['ether2','ether3'],
        l3: { enabled: true, ip: '10.10.10.1/24', dhcpEnabled: true,
          dhcpStart: '10.10.10.100', dhcpEnd: '10.10.10.200', lease: '1d' },
        management: true, managementConfirmed: true
      },
      {
        id: 'bridge-2', name: 'br-guest', protocolMode: 'rstp', ports: ['ether4'],
        l3: { enabled: true, ip: '10.20.20.1/24', dhcpEnabled: false,
          dhcpStart: '', dhcpEnd: '', lease: '1d' },
        management: false, managementConfirmed: false
      }
    ],
    standalone: [
      {
        id: 'port-1', interface: 'ether5',
        l3: { enabled: true, ip: '10.30.30.1/24', dhcpEnabled: false,
          dhcpStart: '', dhcpEnd: '', lease: '1d' },
        management: false, managementConfirmed: false
      }
    ]
  };
  return cfg;
}

function errors(issues) { return issues.filter(item => item.level === 'error'); }
function hasError(issues, field) { return errors(issues).some(item => item.field.indexOf(field) !== -1); }

for (const version of ['6','7']) {
  const cfg = makeConfig(version);
  const issues = Validation.validateProject(cfg);
  assert.strictEqual(errors(issues).length, 0, 'valid RouterOS v' + version + ' Bridge plan: ' + errors(issues).map(x => x.message).join(' | '));
  const generated = Generator.generateProject(cfg, { now: '2026-01-01T00:00:00Z' }).rsc;
  assert(generated.includes('/interface bridge add name=br-office protocol-mode=rstp'), 'first Bridge must be generated');
  assert(generated.includes('/interface bridge add name=br-guest protocol-mode=rstp'), 'second Bridge must be generated');
  assert(generated.includes('/interface bridge port add bridge=br-office interface=ether2'), 'Bridge member port must be generated');
  assert(generated.includes('/ip address add address=10.10.10.1/24 interface=br-office'), 'Bridge IP must be assigned to Bridge interface');
  assert(generated.includes('/ip address add address=10.30.30.1/24 interface=ether5'), 'standalone L3 IP must be assigned to physical interface');
  assert(!generated.includes('/ip address add address=10.10.10.1/24 interface=ether2'), 'Bridge member must not receive its own L3 address');
  assert(generated.includes('interface=br-office') && generated.includes('interface=br-guest'), 'LAN interface list must include each routed Bridge');
  assert(generated.includes('interface=ether5'), 'LAN interface list must include standalone L3 interface');
  assert(!generated.includes('name=bridge-lan'), 'legacy LAN Bridge should not be generated in BridgePlan mode');
}

{
  const cfg = makeConfig('7');
  cfg.bridgePlan.bridges[0].ports.push('ether1');
  assert(hasError(Bridge.validate(cfg), 'bridgePlan.bridges.0.ports'), 'WAN interface must not be a Bridge member');
}
{
  const cfg = makeConfig('7');
  cfg.bridgePlan.bridges[1].ports.push('ether2');
  assert(hasError(Bridge.validate(cfg), 'bridgePlan.bridges.1.ports'), 'one physical port cannot belong to two Bridges');
}
{
  const cfg = makeConfig('7');
  cfg.bridgePlan.standalone[0].interface = 'ether2';
  assert(hasError(Bridge.validate(cfg), 'bridgePlan.standalone.0.interface'), 'standalone L3 port cannot also be a Bridge member');
}
{
  const cfg = makeConfig('7');
  cfg.bridgePlan.bridges[1].l3.ip = '10.10.10.254/24';
  assert(hasError(Bridge.validate(cfg), 'bridgePlan.bridges.1.l3.ip'), 'overlapping L3 subnets must be rejected');
}
{
  const cfg = makeConfig('7');
  cfg.bridgePlan.bridges.forEach(item => { item.management = false; item.managementConfirmed = false; });
  cfg.bridgePlan.standalone[0].management = false;
  assert(hasError(Bridge.validate(cfg), 'bridgePlan.management'), 'exactly one management endpoint is required');
}
{
  const cfg = makeConfig('7');
  cfg.bridgePlan.bridges[0].l3.dhcpStart = '10.10.10.1';
  assert(hasError(Bridge.validate(cfg), 'bridgePlan.bridges.0.l3.dhcpStart'), 'DHCP pool must not include its gateway');
}
{
  const cfg = makeConfig('7');
  cfg.bridgePlan.bridges[0].managementConfirmed = false;
  cfg.bridgePlan.managementConfirmed = false;
  const issues = Bridge.validate(cfg);
  assert(issues.some(item => item.level === 'warning' && item.field.indexOf('management') !== -1), 'management confirmation must produce a visible warning');
  assert(issues.some(item => item.message.indexOf('Safe Mode') !== -1), 'Safe Mode and backup warning must be present');
}
{
  const cfg = makeConfig('7');
  const resources = ProjectModel.buildResources(cfg).resources;
  const ids = resources.map(item => item.id);
  ['bridge:br-office','bridge:br-guest','bridge-port:ether2','network:bridge:br-office',
    'network:port:ether5','dhcp:bridge:br-office'].forEach(id => assert(ids.includes(id), 'missing project resource ' + id));
  assert(resources.find(item => item.id === 'bridge:br-office').owner === 'wizard.network', 'Bridge resource owner must be network wizard');
}
{
  const cfg = makeConfig('7');
  const result = Bridge.fromLegacyConfig(cfg);
  assert.strictEqual(result.enabled, true, 'legacy migration should enable the new plan');
  assert.strictEqual(result.bridges.length, 1, 'legacy LAN should migrate to one Bridge');
  assert.strictEqual(result.bridges[0].management, true, 'legacy LAN path should be marked as management candidate');
  assert.strictEqual(result.bridges[0].managementConfirmed, false, 'legacy path must require explicit management confirmation');
}
console.log('Bridge Wizard tests passed (13 checks across RouterOS v6/v7 and invalid network cases).');
