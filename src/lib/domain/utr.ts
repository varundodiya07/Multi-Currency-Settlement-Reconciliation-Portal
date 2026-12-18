export function normalizeUtr(raw: string): string {
  return raw.trim().replace(/\s+/g, " ").toUpperCase();
}

export function cleanUtrPreservingCase(raw: string): string {
  return raw.trim().replace(/\s+/g, " ");
}

export function maskIdentifier(value: string | null | undefined): string {
  const cleaned = (value ?? "").trim();
  if (cleaned.length <= 4) return "****";
  const stars = "*".repeat(Math.max(4, cleaned.length - 4));
  return `${stars}${cleaned.slice(-4)}`;
}

export function maskIdNumber(value: string | null | undefined): string {
  return maskIdentifier(value);
}
