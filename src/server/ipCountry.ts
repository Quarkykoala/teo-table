/**
 * IP address → ISO country code, looked up on our own server so addresses never
 * leave it. Used only to pre-fill the Table for two country picker; the member
 * confirms or changes it, and nothing about the IP is stored or logged.
 *
 * Data: @ip-location-db/geo-whois-asn-country (CC0 packaging of WHOIS/ASN data;
 * the NRO statistics in it are CC BY 4.0, credited in the README). Loaded lazily
 * on the first lookup into compact typed arrays and searched with binary search.
 */

import fs from 'node:fs';
import { createRequire } from 'node:module';
import { isIPv4, isIPv6 } from 'node:net';
import path from 'node:path';
import { ISO_COUNTRY_CODES } from './validation.ts';

interface V4Table {
  starts: Uint32Array;
  ends: Uint32Array;
  codes: Uint16Array;
}

interface V6Table {
  startHi: BigUint64Array;
  startLo: BigUint64Array;
  endHi: BigUint64Array;
  endLo: BigUint64Array;
  codes: Uint16Array;
}

export interface IpCountryLookup {
  (ip: string | undefined | null): string | null;
}

const MASK_64 = (1n << 64n) - 1n;

function packCode(code: string): number {
  return (code.charCodeAt(0) << 8) | code.charCodeAt(1);
}

function unpackCode(packed: number): string {
  return String.fromCharCode(packed >> 8, packed & 0xff);
}

function lines(file: string): string[] {
  return fs.readFileSync(file, 'utf8').split('\n').filter((line) => line.length > 0);
}

function loadV4(file: string): V4Table {
  const rows = lines(file);
  const table: V4Table = {
    starts: new Uint32Array(rows.length),
    ends: new Uint32Array(rows.length),
    codes: new Uint16Array(rows.length),
  };
  rows.forEach((row, index) => {
    const [start, end, code] = row.split(',');
    table.starts[index] = Number(start);
    table.ends[index] = Number(end);
    table.codes[index] = packCode((code ?? '').trim());
  });
  return table;
}

function loadV6(file: string): V6Table {
  const rows = lines(file);
  const table: V6Table = {
    startHi: new BigUint64Array(rows.length),
    startLo: new BigUint64Array(rows.length),
    endHi: new BigUint64Array(rows.length),
    endLo: new BigUint64Array(rows.length),
    codes: new Uint16Array(rows.length),
  };
  rows.forEach((row, index) => {
    const [start, end, code] = row.split(',');
    const s = BigInt(start ?? '0');
    const e = BigInt(end ?? '0');
    table.startHi[index] = s >> 64n;
    table.startLo[index] = s & MASK_64;
    table.endHi[index] = e >> 64n;
    table.endLo[index] = e & MASK_64;
    table.codes[index] = packCode((code ?? '').trim());
  });
  return table;
}

export function ipv4ToNumber(ip: string): number | null {
  if (!isIPv4(ip)) {
    return null;
  }
  return ip.split('.').reduce((total, part) => total * 256 + Number(part), 0);
}

export function ipv6ToBigInt(ip: string): bigint | null {
  if (!isIPv6(ip)) {
    return null;
  }
  let address = ip.split('%')[0] ?? ip;
  // An embedded IPv4 tail (e.g. ::ffff:1.2.3.4) becomes two hex groups.
  const v4Tail = address.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (v4Tail?.[1]) {
    const n = ipv4ToNumber(v4Tail[1]);
    if (n === null) return null;
    address = `${address.slice(0, -v4Tail[1].length)}${(n >>> 16).toString(16)}:${(n & 0xffff).toString(16)}`;
  }
  const [head = '', tail] = address.split('::');
  const headGroups = head ? head.split(':') : [];
  const tailGroups = tail !== undefined && tail !== '' ? tail.split(':') : [];
  const missing = 8 - headGroups.length - tailGroups.length;
  const groups = tail !== undefined ? [...headGroups, ...Array(missing).fill('0'), ...tailGroups] : headGroups;
  if (groups.length !== 8) {
    return null;
  }
  return groups.reduce((total, group) => (total << 16n) | BigInt(parseInt(group || '0', 16)), 0n);
}

/** Private, loopback, link-local, carrier-grade NAT, multicast and other non-public IPv4 ranges. */
const PRIVATE_V4: Array<[number, number]> = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 3],
].map(([base, bits]) => {
  const start = ipv4ToNumber(String(base)) ?? 0;
  return [start, start + 2 ** (32 - Number(bits)) - 1];
});

export function isPrivateIpv4(value: number): boolean {
  return PRIVATE_V4.some(([start, end]) => value >= start && value <= end);
}

/** Loopback, unique-local (fc00::/7), link-local (fe80::/10) and multicast (ff00::/8) IPv6. */
export function isPrivateIpv6(value: bigint): boolean {
  const top16 = Number(value >> 112n);
  return value <= 1n || (top16 & 0xfe00) === 0xfc00 || (top16 & 0xffc0) === 0xfe80 || (top16 & 0xff00) === 0xff00;
}

function findV4(table: V4Table, value: number): string | null {
  let low = 0;
  let high = table.starts.length - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (value < (table.starts[mid] ?? 0)) {
      high = mid - 1;
    } else if (value > (table.ends[mid] ?? 0)) {
      low = mid + 1;
    } else {
      return unpackCode(table.codes[mid] ?? 0);
    }
  }
  return null;
}

function compare(aHi: bigint, aLo: bigint, bHi: bigint, bLo: bigint): number {
  if (aHi !== bHi) return aHi < bHi ? -1 : 1;
  if (aLo !== bLo) return aLo < bLo ? -1 : 1;
  return 0;
}

function findV6(table: V6Table, value: bigint): string | null {
  const hi = value >> 64n;
  const lo = value & MASK_64;
  let low = 0;
  let high = table.startHi.length - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (compare(hi, lo, table.startHi[mid] ?? 0n, table.startLo[mid] ?? 0n) < 0) {
      high = mid - 1;
    } else if (compare(hi, lo, table.endHi[mid] ?? 0n, table.endLo[mid] ?? 0n) > 0) {
      low = mid + 1;
    } else {
      return unpackCode(table.codes[mid] ?? 0);
    }
  }
  return null;
}

function defaultDataDir(): string {
  const require = createRequire(import.meta.url);
  return path.dirname(require.resolve('@ip-location-db/geo-whois-asn-country/package.json'));
}

/** A lookup that loads its data on first use. Returns null for private, unknown or invalid addresses. */
export function createIpCountryLookup(dataDir?: string): IpCountryLookup {
  let v4: V4Table | null = null;
  let v6: V6Table | null = null;
  let failed = false;

  const ensureLoaded = (): boolean => {
    if (failed) return false;
    if (v4 && v6) return true;
    try {
      const dir = dataDir ?? defaultDataDir();
      v4 = loadV4(path.join(dir, 'geo-whois-asn-country-ipv4-num.csv'));
      v6 = loadV6(path.join(dir, 'geo-whois-asn-country-ipv6-num.csv'));
      return true;
    } catch {
      // Missing data only means no pre-fill; the picker still works.
      failed = true;
      return false;
    }
  };

  return (ip) => {
    if (!ip || !ensureLoaded() || !v4 || !v6) {
      return null;
    }
    const mapped = ip.startsWith('::ffff:') && isIPv4(ip.slice(7)) ? ip.slice(7) : ip;
    const asV4 = ipv4ToNumber(mapped);
    let code: string | null = null;
    if (asV4 !== null) {
      code = isPrivateIpv4(asV4) ? null : findV4(v4, asV4);
    } else {
      const asV6 = ipv6ToBigInt(mapped);
      code = asV6 === null || isPrivateIpv6(asV6) ? null : findV6(v6, asV6);
    }
    return code && ISO_COUNTRY_CODES.has(code) ? code : null;
  };
}
