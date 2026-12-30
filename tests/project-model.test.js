'use strict';
const assert = require('node:assert/strict');
const PM = require('../js/project-model.js');
const H = require('../js/hardware-profile.js');
const T = require('../js/templates.js');
const G = require('../js/generator.js');
let count = 0;
function test(name, fn) { fn(); count++; process.stdout.write('✓ ' + name + '\n'); }
function sample() {
  const c = T.defaultConfig('vlan');
  c.hardware = H.createProfile('custom');
  c.hardware.interfaces = [
    { name:'ether1', type:'ethernet', enabled:true },
    { name:'ether2', type:'ethernet', enabled:true },
    { name:'ether3', type:'ethernet', enabled:true },
    { name:'sfp1', type:'sfp', enabled:true }
  ];
  c.hardware.confirmed = true;
  c.wan.interface = 'ether1'; c.wan.name = 'wan';
  c.lan.ports = [];
  c.bridge = { name:'bridge1', protocolMode:'rstp' };
  c.vlans = [
    { id:10, name:'staff', subnet:'192.168.10.0/24', gateway:'192.168.10.1', dhcpEnabled:true },
    { id:20, name:'guest', subnet:'192.168.20.0/24', gateway:'192.168.20.1', dhcpEnabled:true }
  ];
  c.ports = [
    { interface:'ether2', isTrunk:true, isAccess:false, tagged:[10,20], untagged:null },
    { interface:'ether3', isTrunk:false, isAccess:true, tagged:[], untagged:10 }
  ];
  c.guest = { enabled:true, vlanId:20 };
  return c;
}
test('legacy normalization is idempotent and preserves unknown data', function () {
  const legacy = T.defaultConfig('basic'); legacy.schema = 1; legacy.vendor = { keep:true };
  const once = PM.normalize(legacy), twice = PM.normalize(once);
  assert.equal(once.schema, 1); assert.deepEqual(once.vendor, { keep:true });
  assert.equal(once.projectModel.version, 1); assert.deepEqual(twice, once);
  assert.equal(legacy.projectModel, undefined);
});
test('resource graph links hardware, WAN, Bridge, VLAN, DHCP and Firewall networks', function () {
  const c = sample(); c.extras.security.enabled = true;
  const g = PM.buildResources(c), ids = g.resources.map(x => x.id);
  ['router:main','interface:ether1','wan:primary','bridge:bridge1','vlan:10','network:vlan:20','dhcp:vlan:10','service:firewall-security'].forEach(id => assert.ok(ids.includes(id), id));
  assert.deepEqual(g.resources.find(x => x.id === 'wan:primary').refs, ['interface:ether1']);
  const firewall = g.resources.find(x => x.id === 'service:firewall-security');
  assert.ok(firewall.refs.includes('network:vlan:10'));
  assert.ok(firewall.refs.includes('network:vlan:20'));
  assert.ok(g.interfaces.includes('vlan20-guest'));
});
test('confirmed inventory rejects unknown WAN and WAN/LAN conflicts', function () {
  const conflict = sample(); conflict.lan.ports = ['ether1'];
  assert.ok(PM.validate(conflict).some(x => x.field === 'lan.ports.0' && x.message.includes('WAN')));
  const missing = sample(); missing.wan.interface = 'ether9';
  assert.ok(PM.validate(missing).some(x => x.field === 'wan.interface'));
});
test('missing VLAN references and Bridge references are reported', function () {
  const c = sample(); c.ports[0].tagged = [10,999]; c.ports[0].bridge = 'bridge-missing';
  const issues = PM.validate(c);
  assert.ok(issues.some(x => x.field === 'ports.0.tagged' && x.message.includes('999')));
  assert.ok(issues.some(x => x.field === 'ports.0.bridge'));
});
test('Hotspot cannot point at a missing VLAN interface', function () {
  const c = sample(); c.scenario = 'hotspot'; c.features.hotspot = true; c.hotspot.interface = 'vlan999-ghost';
  assert.ok(PM.validate(c).some(x => x.field === 'hotspot.interface' && x.message.includes('VLAN')));
});
test('DHCP custom scope references must resolve', function () {
  const c = sample(); c.dhcpScopes = [{ id:'bad', networkId:'network:vlan:999', interface:'vlan999-ghost' }];
  assert.ok(PM.validate(c).some(x => x.field === 'dhcpScopes.0.networkId'));
});
test('VPN workspace is shared and exposes selected field values to generators', function () {
  const c = sample();
  c.vpnWorkspace = { selection:{ goal:'branch', protocol:'wireguard', version:'7', level:'simple' },
    fields:{ 'wg-a-wan':'ether1', 'wg-b-wan':'ether2', 'wg-a-nat':true } };
  const r = PM.buildResources(c).resources.find(x => x.id === 'wizard:vpn-workspace');
  assert.equal(r.goal, 'branch'); assert.deepEqual(r.wanReferences, []);
  assert.equal(PM.workspaceField(c, 'wg-a-wan'), 'ether1');
  assert.equal(PM.workspaceField(c, 'wg-a-nat'), true);
  assert.equal(PM.workspaceField(c, 'missing-field'), undefined);
});
test('Remote Access VPN WAN reference is checked against local router', function () {
  const c = sample();
  c.vpnWorkspace = { selection:{ goal:'remote', protocol:'wireguard' }, fields:{ 'wg-rw-wan':'ether9' } };
  assert.ok(PM.validate(c).some(x => x.field === 'vpnWorkspace.fields.wg-rw-wan'));
});
test('change plan reports owner and impact without exposing values', function () {
  const a = PM.normalize(sample()), b = PM.clone(a); b.lan.ip = '192.168.11.1/24';
  const x = PM.diff(a,b).find(x => x.path === 'lan.ip');
  assert.equal(x.owner, 'wizard.network'); assert.ok(x.impact.includes('شبکه داخلی'));
  assert.equal('before' in x, false); assert.equal('after' in x, false);
});
test('commit checks revisions and preserves unrelated resources', function () {
  const a = PM.normalize(sample()), b = PM.clone(a);
  b.lan.ip = '192.168.11.1/24'; b.extras.security.enabled = true;
  const r = PM.commit(a,b,{ expectedRevision:0, requireValid:true, now:'2026-12-30T00:00:00Z' });
  assert.equal(r.ok,true); assert.equal(PM.revision(r.config),1);
  assert.equal(r.config.extras.security.enabled,true); assert.equal(r.config.vlans.length,2);
  assert.equal(a.lan.ip,'192.168.1.1/24');
  assert.equal(PM.commit(r.config,b,{ expectedRevision:0 }).ok,false);
});
test('operation API enforces ownership, path safety and revision', function () {
  const a = PM.normalize(sample());
  assert.equal(PM.applyOperation(a,{ type:'set',path:'wan.interface',value:'ether2' },
    { owner:'wizard.network',expectedRevision:0 }).ok,false);
  const r = PM.applyOperation(a,{ type:'set',path:'lan.ip',value:'192.168.12.1/24' },
    { owner:'wizard.network',expectedRevision:0,requireValid:true });
  assert.equal(r.ok,true); assert.equal(r.config.lan.ip,'192.168.12.1/24');
  assert.equal(PM.applyOperation(a,{ type:'set',path:'lan.__proto__.x',value:1 },
    { owner:'wizard.network' }).ok,false);
});
test('Shared resource model represents WAN VLAN and its Layer-3 WAN dependency', function () {
  const c = sample();
  c.wan.interface = 'ether1';
  c.wan.name = 'wan';
  c.wan.vlan = { enabled: true, id: 35, name: 'wan-vlan' };
  const graph = PM.buildResources(c);
  const vlan = graph.resources.find(x => x.id === 'wan-vlan:primary');
  const wan = graph.resources.find(x => x.id === 'wan:primary');
  assert.ok(vlan);
  assert.equal(vlan.vlanId, 35);
  assert.deepEqual(vlan.refs, ['interface:wan']);
  assert.equal(wan.layer3Interface, 'wan-vlan');
  assert.ok(wan.refs.includes('wan-vlan:primary'));
});

test('Shared resource model rejects WAN VLAN identifiers outside RouterOS range', function () {
  const c = sample();
  c.wan.vlan = { enabled: true, id: 4095, name: 'wan-vlan' };
  assert.ok(PM.validate(c).some(x => x.field === 'wan.vlan.id'));
});

test('Shared resource model rejects WAN VLAN and logical names colliding with internal resources', function () {
  const c = sample();
  c.wan.vlan = { enabled: true, id: 35, name: 'bridge1' };
  assert.ok(PM.validate(c).some(x => x.field === 'wan.vlan.name' && x.message.includes('تداخل')));
  c.wan.vlan.name = 'wan-vlan';
  c.wan.name = 'bridge1';
  assert.ok(PM.validate(c).some(x => x.field === 'wan.name' && x.message.includes('تداخل')));
});

test('Generator accepts a normalized shared project', function () {
  const r = G.generateProject(PM.normalize(T.defaultConfig('basic')),{ now:'2026-12-30T00:00:00Z' });
  assert.ok(r.rsc.includes('/ip dhcp-client')); assert.equal(r.version,'7');
});
process.stdout.write('\nنتیجه تست مدل پروژه: ' + count + ' موفق، 0 ناموفق\n');
