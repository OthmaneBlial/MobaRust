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
