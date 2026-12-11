import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rateKey, TokenBucket } from '../src/lib/ratelimit.js';

test('rateKey: IPv4 as is, IPv4-mapped IPv6 as IPv4, IPv6 grouped by /64', () => {
  assert.equal(rateKey('203.0.113.7'), '203.0.113.7');
  assert.equal(rateKey('::ffff:203.0.113.7'), '203.0.113.7');
  assert.equal(rateKey('2001:db8:85a3:12:aaaa:bbbb:cccc:dddd'), '2001:db8:85a3:12::/64');
  assert.equal(rateKey('2001:0DB8:85a3:0012::1'), '2001:db8:85a3:12::/64');
  assert.equal(rateKey('2001:db8::1'), '2001:db8:0:0::/64');
  assert.equal(rateKey('::1'), '0:0:0:0::/64');
  assert.equal(rateKey('[2001:db8:1:2::5]'), '2001:db8:1:2::/64');
  assert.equal(rateKey('fe80::1%eth0'), 'fe80:0:0:0::/64');
  assert.equal(rateKey('64:ff9b::192.0.2.33'), '64:ff9b:0:0::/64');
  assert.equal(rateKey(''), 'unknown');
  assert.equal(rateKey(undefined), 'unknown');
});

test('rate limit: rotating addresses inside one IPv6 /64 shares one bucket', () => {
  const bucket = new TokenBucket({ capacity: 3, refillPerSec: 0 });
  const results = [1, 2, 3, 4].map((i) => bucket.take(rateKey(`2001:db8:1:2::${i}`)));
  assert.deepEqual(results, [true, true, true, false]);
  assert.equal(bucket.take(rateKey('2001:db8:1:3::1')), true, 'another /64 has its own bucket');
});
