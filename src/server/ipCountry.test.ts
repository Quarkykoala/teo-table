import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createIpCountryLookup, ipv4ToNumber, ipv6ToBigInt, isPrivateIpv4, isPrivateIpv6 } from './ipCountry.ts';

const lookup = createIpCountryLookup();

test('public IPv4 and IPv6 addresses resolve to their country', () => {
  assert.equal(lookup('8.8.8.8'), 'US');
  assert.equal(lookup('49.36.0.1'), 'IN');
  assert.equal(lookup('81.2.69.142'), 'GB');
  assert.equal(lookup('133.242.0.1'), 'JP');
  assert.equal(lookup('2001:4860:4860::8888'), 'US');
  // How Express reports IPv4 clients on a dual-stack socket.
  assert.equal(lookup('::ffff:49.36.0.1'), 'IN');
});

test('private, loopback, missing and malformed addresses give no guess', () => {
  for (const ip of ['192.168.1.1', '10.0.0.5', '172.20.1.1', '127.0.0.1', '100.64.0.1', '::1', 'fe80::1', 'fd00::1', '::ffff:192.168.0.1', '', 'nonsense', '999.1.1.1', undefined, null]) {
    assert.equal(lookup(ip), null, String(ip));
  }
});

test('address parsing', () => {
  assert.equal(ipv4ToNumber('1.0.0.0'), 16_777_216);
  assert.equal(ipv4ToNumber('255.255.255.255'), 4_294_967_295);
  assert.equal(ipv6ToBigInt('::1'), 1n);
  assert.equal(ipv6ToBigInt('2001:db8::'), 0x20010db8n << 96n);
  assert.equal(ipv6ToBigInt('::ffff:1.2.3.4'), (0xffffn << 32n) | 0x01020304n);
  assert.equal(isPrivateIpv4(ipv4ToNumber('172.31.255.255') ?? 0), true);
  assert.equal(isPrivateIpv4(ipv4ToNumber('172.32.0.0') ?? 0), false);
  assert.equal(isPrivateIpv6(ipv6ToBigInt('fc00::1') ?? 0n), true);
  assert.equal(isPrivateIpv6(ipv6ToBigInt('2001:4860::1') ?? 0n), false);
});

test('a missing dataset means no guess rather than an error', () => {
  const broken = createIpCountryLookup('C:/definitely/not/here');
  assert.equal(broken('8.8.8.8'), null);
});
