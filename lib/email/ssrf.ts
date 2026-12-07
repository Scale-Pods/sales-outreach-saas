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
