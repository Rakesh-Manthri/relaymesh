import { isIP } from "node:net";

export interface UrlValidationResult {
  allowed: boolean;
  reason?: string;
  normalizedUrl?: string;
}

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "metadata.google.internal",
  "metadata",
  "instance-data",
  "0.0.0.0",
]);

function isPrivateIpv4(ip: string): boolean {
  const octets = ip.split(".").map((n) => Number.parseInt(n, 10));
  if (octets.length !== 4 || octets.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = octets as [number, number, number, number];
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true; // Link-local + cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a >= 224) return true; // Multicast & reserved
  return false;
}

function isPrivateIpv6(ip: string): boolean {
  const lower = ip.toLowerCase();
  if (lower === "::1" || lower === "::") return true;
  if (lower.startsWith("fc") || lower.startsWith("fd")) return true; // ULA
  if (lower.startsWith("fe8") || lower.startsWith("fe9") || lower.startsWith("fea") || lower.startsWith("feb")) {
    return true; // Link-local
  }
  if (lower.startsWith("::ffff:")) {
    const mapped = lower.slice(7);
    if (isIP(mapped) === 4) return isPrivateIpv4(mapped);
  }
  return false;
}

export function validateExternalHttpUrl(
  rawUrl: string,
  options: { allowPrivateNetwork?: boolean; allowHttp?: boolean } = {},
): UrlValidationResult {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { allowed: false, reason: "Invalid URL format." };
  }

  const allowPrivate = options.allowPrivateNetwork ?? false;
  const allowHttp = options.allowHttp ?? allowPrivate;

  if (parsed.protocol !== "https:" && !(allowHttp && parsed.protocol === "http:")) {
    if (parsed.protocol === "http:" && !allowPrivate) {
      // Allow plain HTTP only for public non-local check? Cloud mode requires HTTPS for MCP/connectors.
      return { allowed: false, reason: "Only HTTPS URLs are permitted in cloud mode." };
    }
    return { allowed: false, reason: `Unsupported protocol: ${parsed.protocol}` };
  }

  if (parsed.username || parsed.password) {
    return { allowed: false, reason: "Embedded URL credentials are not permitted." };
  }

  const hostname = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!hostname) {
    return { allowed: false, reason: "URL hostname is required." };
  }

  if (!allowPrivate) {
    if (
      BLOCKED_HOSTNAMES.has(hostname) ||
      hostname.endsWith(".local") ||
      hostname.endsWith(".internal") ||
      hostname.endsWith(".localhost")
    ) {
      return { allowed: false, reason: `Blocked private or metadata hostname: ${hostname}` };
    }

    const ipType = isIP(hostname);
    if (ipType === 4 && isPrivateIpv4(hostname)) {
      return { allowed: false, reason: `Blocked private IPv4 address: ${hostname}` };
    }
    if (ipType === 6 && isPrivateIpv6(hostname)) {
      return { allowed: false, reason: `Blocked private IPv6 address: ${hostname}` };
    }
  }

  return { allowed: true, normalizedUrl: parsed.toString() };
}
