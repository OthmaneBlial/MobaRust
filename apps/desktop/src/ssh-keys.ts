export type CertificateInfo = {
  keyId: string;
  principals: string[];
  validFrom: number | null;
  validUntil: number | null;
  authority: string;
  state: "valid" | "expired" | "notYetValid" | "otherKey" | "forServers";
};

/** One or two sentences about the certificate next to a key. */
export function describeCertificate({ principals, validFrom, validUntil, state }: CertificateInfo, date = (seconds: number) => new Date(seconds * 1000).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })): string {
  if (state === "otherKey") return "The certificate next to this key belongs to another key. It is not used.";
  if (state === "forServers") return "The certificate next to this key is for a server. It is not used.";
  const names = principals.length ? `for ${principals.join(", ")}` : "for every user name";
  if (state === "expired" && validUntil !== null) return `Certificate ${names}, expired on ${date(validUntil)}.`;
  if (state === "notYetValid" && validFrom !== null) return `Certificate ${names}, valid from ${date(validFrom)}.`;
  return `Certificate ${names}, ${validUntil === null ? "without an end date" : `valid until ${date(validUntil)}`}.`;
}

export type KeyFacts = { algorithm: string; bits: number | null; sha256: string; md5: string; comment: string; publicKey: string };

export type KeyFile = { name: string; path: string; key: KeyFacts | null; encrypted: boolean | null; certificate: CertificateInfo | null };

/** The kinds of new keys, the recommended one first, with the usual file name. */
export const NEW_KEY_KINDS = [
  { kind: "ed25519", label: "Ed25519 (recommended)", file: "id_ed25519" },
  { kind: "ecdsaP256", label: "ECDSA, 256 bits", file: "id_ecdsa" },
  { kind: "ecdsaP384", label: "ECDSA, 384 bits", file: "id_ecdsa" },
  { kind: "ecdsaP521", label: "ECDSA, 521 bits", file: "id_ecdsa" },
  { kind: "rsa3072", label: "RSA, 3072 bits, for older servers", file: "id_rsa" },
  { kind: "rsa4096", label: "RSA, 4096 bits, for older servers", file: "id_rsa" },
] as const;

export type NewKeyKind = (typeof NEW_KEY_KINDS)[number]["kind"];

/** `id_ed25519`, or `id_ed25519_2` when a key has that name. */
export function freeKeyName(kind: NewKeyKind, taken: string[]): string {
  const base = NEW_KEY_KINDS.find((entry) => entry.kind === kind)?.file ?? "id_key";
  const used = new Set(taken.map((name) => name.replace(/\.pub$/, "")));
  for (let number = 1; ; number += 1) {
    const name = number === 1 ? base : `${base}_${number}`;
    if (!used.has(name)) return name;
  }
}

export type KnownHost = { line: number; names: string[]; marker: string | null; algorithm: string; sha256: string };

export type KnownHostsPage = { revision: string; total: number; found: number; hosts: KnownHost[] };

export type KnownHostGroup = { names: string[]; marker: string | null; entries: KnownHost[] };

/** A server usually has one line for each type of key: show them as one. Hidden names stay apart. */
export function groupKnownHosts(hosts: KnownHost[]): KnownHostGroup[] {
  const groups = new Map<string, KnownHostGroup>();
  for (const host of hosts) {
    const id = host.names.length ? `${host.marker ?? ""} ${host.names.join(",")}` : `line ${host.line}`;
    const group = groups.get(id);
    if (group) group.entries.push(host);
    else groups.set(id, { names: host.names, marker: host.marker, entries: [host] });
  }
  return [...groups.values()];
}
