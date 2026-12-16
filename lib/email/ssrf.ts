import dns from 'dns';
import net from 'net';

/**
 * Checks whether an IPv4 address falls into private, loopback, link-local, or reserved ranges.
 */
function isPrivateIPv4(ip: string): boolean {
  const parts = ip.split('.').map((p) => parseInt(p, 10));
  if (parts.length !== 4 || parts.some((p) => isNaN(p) || p < 0 || p > 255)) {
    return true; // malformed, treat as unsafe
  }

  const [a, b, c, d] = parts;

  // 127.0.0.0/8 (Loopback)
  if (a === 127) return true;

  // 10.0.0.0/8 (Private-Use RFC 1918)
  if (a === 10) return true;

  // 172.16.0.0/12 (Private-Use RFC 1918: 172.16.0.0 - 172.31.255.255)
  if (a === 172 && b >= 16 && b <= 31) return true;

  // 192.168.0.0/16 (Private-Use RFC 1918)
  if (a === 192 && b === 168) return true;

  // 169.254.0.0/16 (Link-Local / AWS/GCP/Azure Cloud Metadata)
  if (a === 169 && b === 254) return true;

  // 0.0.0.0/8 (Broadcast/Current network)
  if (a === 0) return true;

  // 100.64.0.0/10 (Carrier-Grade NAT)
  if (a === 100 && b >= 64 && b <= 127) return true;

  // 192.0.0.0/24 (IETF Protocol Assignments)
  if (a === 192 && b === 0 && c === 0) return true;

  // 192.0.2.0/24, 198.51.100.0/24, 203.0.113.0/24 (TEST-NET)
  if (a === 192 && b === 0 && c === 2) return true;
  if (a === 198 && b === 51 && c === 100) return true;
  if (a === 203 && b === 0 && c === 113) return true;

  // 224.0.0.0/4 (Multicast)
  if (a >= 224 && a <= 239) return true;

  // 240.0.0.0/4 (Reserved)
  if (a >= 240) return true;

  return false;
}

/**
 * Checks whether an IPv6 address falls into loopback, unique local, or link-local ranges.
 */
function isPrivateIPv6(ip: string): boolean {
  const lower = ip.toLowerCase();

  // ::1 (Loopback)
  if (lower === '::1' || lower === '0:0:0:0:0:0:0:1') return true;

  // :: (Unspecified)
  if (lower === '::' || lower === '0:0:0:0:0:0:0:0') return true;

  // IPv4-mapped IPv6 ::ffff:127.0.0.1
  if (lower.startsWith('::ffff:')) {
    const v4 = lower.substring('::ffff:'.length);
    if (net.isIPv4(v4)) {
      return isPrivateIPv4(v4);
    }
  }

  // fe80::/10 (Link-Local)
  if (lower.startsWith('fe8') || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb')) {
    return true;
  }

  // fc00::/7 (Unique Local Address fc00:: - fdff::)
  if (lower.startsWith('fc') || lower.startsWith('fd')) {
    return true;
  }

  return false;
}

/**
 * Determines whether an IP is private, loopback, or reserved.
 */
export function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    return isPrivateIPv4(ip);
  }
  if (net.isIPv6(ip)) {
    return isPrivateIPv6(ip);
  }
  return true; // Not a valid IP, treat as unsafe
}

/**
 * Validates a webhook destination URL against SSRF vulnerabilities:
 * 1. Protocol must be http: or https:
 * 2. Hostname cannot be localhost, .local, or cloud metadata hostnames
 * 3. IP cannot be private, loopback, link-local, or cloud metadata
 * 4. Resolves DNS to ensure underlying IP is safe (guards against DNS rebinding)
 */
export async function validateWebhookUrl(
  urlString: string,
  options?: { allowLocal?: boolean }
): Promise<{ safe: boolean; error?: string }> {
  if (
    process.env.ALLOW_LOCAL_WEBHOOKS === 'true' ||
    (options?.allowLocal && process.env.NODE_ENV !== 'production')
  ) {
    return { safe: true };
  }

  if (!urlString || typeof urlString !== 'string') {
    return { safe: false, error: 'Webhook URL must be a non-empty string' };
  }

  let parsed: URL;
  try {
    parsed = new URL(urlString);
  } catch {
    return { safe: false, error: 'Invalid URL syntax' };
  }

  // Protocol whitelist
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      safe: false,
      error: `Protocol "${parsed.protocol}" is blocked. Only http: and https: webhooks are allowed.`,
    };
  }

  const hostname = parsed.hostname.toLowerCase();

  // Hostname string checks
  if (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname === 'metadata.google.internal' ||
    hostname === 'instance-data'
  ) {
    return {
      safe: false,
      error: `SSRF Blocked: Hostname "${hostname}" points to an internal or local service.`,
    };
  }

  // Direct IP check
  if (net.isIP(hostname)) {
    if (isPrivateIp(hostname)) {
      return {
        safe: false,
        error: `SSRF Blocked: Destination IP "${hostname}" is within a private, loopback, or cloud-metadata range.`,
      };
    }
    return { safe: true };
  }

  // DNS resolution check
  try {
    const addresses = await dns.promises.lookup(hostname, { all: true });
    if (!addresses || addresses.length === 0) {
      return { safe: false, error: `DNS resolution failed for hostname "${hostname}"` };
    }

    for (const record of addresses) {
      if (isPrivateIp(record.address)) {
        return {
          safe: false,
          error: `SSRF Blocked: Hostname "${hostname}" resolved to private/internal IP address "${record.address}".`,
        };
      }
    }
  } catch (dnsErr: any) {
    return {
      safe: false,
      error: `DNS lookup failed for "${hostname}": ${dnsErr.message || 'Host not found'}`,
    };
  }

  return { safe: true };
}

/** Ports a user-supplied mail server may use (SMTP and IMAP). */
export const ALLOWED_MAIL_PORTS = new Set([25, 465, 587, 2525, 143, 993]);

const mailHostCache = new Map<string, { safe: boolean; error?: string; at: number }>();
const MAIL_HOST_CACHE_MS = 5 * 60_000;

/**
 * Validates a customer-supplied SMTP/IMAP host before the server connects to it, so an
 * inbox can't be used to reach internal services (localhost, private ranges, cloud metadata).
 * Set ALLOW_LOCAL_MAIL_HOSTS=true only for local development against a local mail server.
 */
export async function validateMailServerHost(
  host: string,
  port: number
): Promise<{ safe: boolean; error?: string }> {
  if (!Number.isInteger(port) || !ALLOWED_MAIL_PORTS.has(port)) {
    return {
      safe: false,
      error: `Port ${port} is not allowed. Use a standard mail port (SMTP 25, 465, 587, 2525 or IMAP 143, 993).`,
    };
  }
  if (process.env.ALLOW_LOCAL_MAIL_HOSTS === 'true' && process.env.NODE_ENV !== 'production') {
    return { safe: true };
  }

  const hostname = String(host || '').trim().toLowerCase().replace(/\.$/, '');
  if (!hostname || /[\s/\\@]/.test(hostname)) {
    return { safe: false, error: 'Mail server host is not a valid hostname.' };
  }

  const cached = mailHostCache.get(hostname);
  if (cached && Date.now() - cached.at < MAIL_HOST_CACHE_MS) {
    return { safe: cached.safe, error: cached.error };
  }

  const result = await validateWebhookUrl(`https://${hostname.includes(':') ? `[${hostname}]` : hostname}/`);
  const normalized = result.safe
    ? { safe: true }
    : {
        safe: false,
        error: (result.error || 'Mail server host is not allowed.').replace(/Webhook URL/gi, 'Mail server host'),
      };
  mailHostCache.set(hostname, { ...normalized, at: Date.now() });
  return normalized;
}

export async function assertSafeMailServerHost(host: string, port: number): Promise<void> {
  const check = await validateMailServerHost(host, port);
  if (!check.safe) {
    const err: any = new Error(check.error || 'Mail server host is not allowed.');
    err.code = 'MAIL_HOST_BLOCKED';
    throw err;
  }
}

/** TLS certificate checking for customer mail servers. On by default; opt out with MAIL_TLS_ALLOW_INVALID_CERTS=true. */
export function mailTlsRejectUnauthorized(): boolean {
  return process.env.MAIL_TLS_ALLOW_INVALID_CERTS !== 'true';
}
