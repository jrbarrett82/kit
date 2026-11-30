// node tests/subnet.test.mjs
import assert from 'node:assert/strict';
import {
  parseCidr, subnetInfo, splitSubnet, formatIPv4, formatIPv6, parseIPv6, parseIPv4, contains, parseIP, maskToPrefix,
} from '../web/tools/lib/cidr.js';

let n = 0;
const t = (name, fn) => { fn(); n++; };

t('v4 /22', () => {
  const i = subnetInfo('10.0.1.77/22');
  assert.equal(formatIPv4(i.network), '10.0.0.0');
  assert.equal(formatIPv4(i.last), '10.0.3.255');
  assert.equal(formatIPv4(i.first), '10.0.0.1');
  assert.equal(formatIPv4(i.lastUsable), '10.0.3.254');
  assert.equal(i.total, 1024n);
  assert.equal(i.usable, 1022n);
  assert.equal(formatIPv4(i.mask), '255.255.252.0');
  assert.equal(formatIPv4(i.wildcard), '0.0.3.255');
  assert.equal(i.type, 'Private (RFC 1918)');
  assert.equal(i.cls, 'A');
});
t('v4 /31 and /32', () => {
  assert.equal(subnetInfo('192.0.2.4/31').usable, 2n);
  const one = subnetInfo('8.8.8.8');
  assert.equal(one.prefix, 32);
  assert.equal(one.usable, 1n);
  assert.equal(one.type, 'Public');
});
t('mask forms', () => {
  assert.equal(parseCidr('10.0.0.5 255.255.252.0').prefix, 22);
  assert.equal(parseCidr('10.0.0.5/255.255.255.0').prefix, 24);
  assert.equal(maskToPrefix('255.0.255.0'), null);
  assert.throws(() => parseCidr('10.0.0.0/33'));
  assert.throws(() => parseCidr('300.0.0.0/8'));
});
t('v6 parse/format', () => {
  assert.equal(formatIPv6(parseIPv6('2001:0db8:0000:0000:0000:0000:0000:0001')), '2001:db8::1');
  assert.equal(formatIPv6(parseIPv6('::')), '::');
  assert.equal(formatIPv6(parseIPv6('::ffff:192.0.2.1')), '::ffff:c000:201');
  assert.equal(formatIPv6(parseIPv6('fe80:0:0:1:0:0:0:1')), 'fe80:0:0:1::1');
  assert.equal(parseIPv6('1::2::3'), null);
  assert.equal(parseIPv6('12345::'), null);
});
t('v6 /48', () => {
  const i = subnetInfo('2001:db8:abcd:12::1/48');
  assert.equal(formatIPv6(i.network), '2001:db8:abcd::');
  assert.equal(formatIPv6(i.last), '2001:db8:abcd:ffff:ffff:ffff:ffff:ffff');
  assert.equal(i.total, 1n << 80n);
  assert.equal(i.type, 'Documentation');
});
t('split', () => {
  const s = splitSubnet('10.0.0.0/22', 24);
  assert.equal(s.count, 4n);
  assert.deepEqual(s.subnets.map(x => x.cidr), ['10.0.0.0/24', '10.0.1.0/24', '10.0.2.0/24', '10.0.3.0/24']);
  assert.equal(splitSubnet('10.0.0.0/8', 30).subnets.length, 256);
  assert.throws(() => splitSubnet('10.0.0.0/22', 20));
});
t('contains', () => {
  const net = parseCidr('172.16.0.0/12');
  assert.ok(contains(net, parseIPv4('172.31.255.1')));
  assert.ok(!contains(net, parseIPv4('172.32.0.1')));
  assert.ok(!contains(net, parseIP('::1').n, 6));
});
console.log(`subnet: ${n} tests passed`);
