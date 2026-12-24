/** What an address and its prefix length mean. IPv4 and IPv6 share the arithmetic. */
export type Subnet = { network: string; prefix: number; mask: string; wildcard?: string; broadcast?: string; first: string; last: string; hosts: bigint; private: boolean };

function parseIpv4(text: string): bigint | null {
  const parts = text.split(".");
  if (parts.length !== 4 || !parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255)) return null;
  return parts.reduce((value, part) => value << 8n | BigInt(part), 0n);
}

function parseIpv6(text: string): bigint | null {
  const tail = /^(.*:)(\d+\.\d+\.\d+\.\d+)$/.exec(text);
  if (tail) {
    const four = parseIpv4(tail[2]);
    if (four === null) return null;
    text = `${tail[1]}${(four >> 16n).toString(16)}:${(four & 0xffffn).toString(16)}`;
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const [head, end] = halves.map((half) => half ? half.split(":") : []);
  const missing = 8 - head.length - (end?.length ?? 0);
  if (end ? missing < 1 : missing !== 0) return null;
  const groups = [...head, ...Array<string>(missing).fill("0"), ...end ?? []];
  if (!groups.every((group) => /^[0-9a-f]{1,4}$/i.test(group))) return null;
  return groups.reduce((value, group) => value << 16n | BigInt(`0x${group}`), 0n);
}

const ipv4 = (value: bigint) => [24n, 16n, 8n, 0n].map((shift) => value >> shift & 255n).join(".");

function ipv6(value: bigint): string {
  const groups = Array.from({ length: 8 }, (_, index) => (value >> BigInt(112 - index * 16) & 0xffffn).toString(16));
  const text = groups.join(":");
  const longest = (text.match(/\b0(?::0)+\b/g) ?? []).reduce((known, run) => run.length > known.length ? run : known, "");
  return longest ? text.replace(new RegExp(`(^|:)${longest}(:|$)`), "::") : text;
}

/** Reads `10.0.0.7/24`, `10.0.0.7 255.255.255.0`, an address alone, or the same in IPv6. */
export function subnetOf(text: string): Subnet | null {
  const [address, size, extra] = text.trim().split(/[\s/]+/);
  if (extra !== undefined || !address) return null;
  const six = address.includes(":");
  const value = six ? parseIpv6(address) : parseIpv4(address);
  if (value === null) return null;
  const bits = six ? 128 : 32;
  let prefix = size === undefined ? bits : /^\d+$/.test(size) ? Number(size) : -1;
  if (!six && size?.includes(".")) {
    const mask = parseIpv4(size);
    const ones = mask?.toString(2).replace(/0+$/, "") ?? "0";
    prefix = mask === 0n ? 0 : mask !== null && mask >> 31n === 1n && !ones.includes("0") ? ones.length : -1;
  }
  if (prefix < 0 || prefix > bits) return null;
  const free = BigInt(bits - prefix);
  const all = (1n << free) - 1n;
  const start = value >> free << free;
  const end = start | all;
  const write = six ? ipv6 : ipv4;
  // A /31 or /32 has no network and broadcast address of its own.
  const plain = !six && prefix < 31;
  return {
    network: write(start), prefix,
    mask: write((1n << BigInt(bits)) - 1n - all),
    ...!six && { wildcard: ipv4(all) },
    ...plain && { broadcast: ipv4(end) },
    first: write(plain ? start + 1n : start),
    last: write(plain ? end - 1n : end),
    hosts: plain ? all - 1n : all + 1n,
    private: six ? start >> 121n === 0x7en || start >> 118n === 0x3fan : start >> 24n === 10n || start >> 20n === 0xac1n || start >> 16n === 0xc0a8n,
  };
}
