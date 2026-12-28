import dns from 'node:dns/promises';
import net from 'node:net';

export interface UrlValidationResult {
  valid: boolean;
  normalizedUrl?: string;
  hostname?: string;
  platform?: string;
  error?: string;
}

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata.google.internal',
  'metadata',
]);

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split('.').map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // RFC1918
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a === 127) return true; // Loopback
  if (a === 169 && b === 254) return true; // Link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
  if (a === 192 && b === 0 && parts[2] === 0) return true; // IETF protocol
  if (a === 192 && b === 168) return true; // RFC1918
  if (a === 198 && (b === 18 || b === 19)) return true; // Benchmarking
  if (a >= 224) return true; // Multicast & reserved
  return false;
}

function isPrivateOrReservedIpv6(ip: string): boolean {
  const normalized = ip.toLowerCase();
  if (normalized === '::' || normalized === '::1') return true;
  if (normalized.startsWith('::ffff:')) {
    const mappedV4 = normalized.slice(7);
    if (net.isIPv4(mappedV4)) {
      return isPrivateOrReservedIpv4(mappedV4);
    }
  }
  if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true; // ULA
  if (
    normalized.startsWith('fe8') ||
    normalized.startsWith('fe9') ||
    normalized.startsWith('fea') ||
    normalized.startsWith('feb')
  ) {
    return true; // Link-local
  }
  if (normalized.startsWith('ff')) return true; // Multicast
  return false;
}

export function isBlockedIp(address: string): boolean {
  const ipVersion = net.isIP(address);
  if (ipVersion === 4) {
    return isPrivateOrReservedIpv4(address);
  }
  if (ipVersion === 6) {
    return isPrivateOrReservedIpv6(address);
  }
  return true;
}

export function isBlockedHostnameSyntax(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/\.$/, '');
  if (!lower) return true;
  if (BLOCKED_HOSTNAMES.has(lower)) return true;
  if (lower.endsWith('.local') || lower.endsWith('.internal') || lower.endsWith('.localhost')) {
    return true;
  }
  const bare = lower.startsWith('[') && lower.endsWith(']') ? lower.slice(1, -1) : lower;
  if (net.isIP(bare) !== 0) {
    return isBlockedIp(bare);
  }
  return false;
}

export function detectPlatform(hostname: string): string {
  const lower = hostname.toLowerCase();
  if (lower.includes('playgama.')) return 'Playgama';
  if (lower.includes('poki.')) return 'Poki';
  if (lower.includes('crazygames.')) return 'CrazyGames';
  if (lower.includes('itch.io') || lower.includes('itch.zone')) return 'itch.io';
  if (lower.includes('yandex.') && lower.includes('games')) return 'Yandex Games';
  if (lower.includes('gamepix.')) return 'GamePix';
  if (lower.includes('gamedistribution.')) return 'GameDistribution';
  if (lower.includes('coolmathgames.')) return 'Coolmath Games';
  if (lower.includes('html5')) return 'HTML5 Platform';
  return 'Web Game';
}

export function deriveGameLabel(urlString: string): string {
  try {
    const parsed = new URL(urlString);
    const segments = parsed.pathname.split('/').filter(Boolean);
    const meaningful = [...segments]
      .reverse()
      .find((seg) => !['play', 'game', 'games', 'en', 'index.html', 'embed'].includes(seg.toLowerCase()));
    if (meaningful) {
      const cleaned = decodeURIComponent(meaningful)
        .replace(/[-_]+/g, ' ')
        .replace(/\.[a-z0-9]+$/i, '')
        .trim();
      if (cleaned.length >= 2) {
        return cleaned
          .split(' ')
          .slice(0, 6)
          .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
          .join(' ');
      }
    }
    return parsed.hostname.replace(/^www\./, '');
  } catch {
    return 'Saved Game';
  }
}

export function validateGameUrlSyntax(raw: string): UrlValidationResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { valid: false, error: 'Please enter a game URL.' };
  }
  if (trimmed.length > 2048) {
    return { valid: false, error: 'Game URL must be 2048 characters or fewer.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      valid: false,
      error: 'Enter a valid full URL starting with https:// or http://.',
    };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return {
      valid: false,
      error: 'Only http:// and https:// game URLs are supported.',
    };
  }

  if (parsed.username || parsed.password) {
    return {
      valid: false,
      error: 'Game URLs cannot include embedded credentials.',
    };
  }

  if (isBlockedHostnameSyntax(parsed.hostname)) {
    return {
      valid: false,
      error: 'Local, loopback, and private network addresses are not permitted.',
    };
  }

  return {
    valid: true,
    normalizedUrl: parsed.toString(),
    hostname: parsed.hostname,
    platform: detectPlatform(parsed.hostname),
  };
}

export async function validateGameUrlStrict(raw: string): Promise<UrlValidationResult> {
  const syntaxCheck = validateGameUrlSyntax(raw);
  if (!syntaxCheck.valid || !syntaxCheck.hostname) {
    return syntaxCheck;
  }

  const bareHost =
    syntaxCheck.hostname.startsWith('[') && syntaxCheck.hostname.endsWith(']')
      ? syntaxCheck.hostname.slice(1, -1)
      : syntaxCheck.hostname;

  if (net.isIP(bareHost) !== 0) {
    return syntaxCheck;
  }

  try {
    const records = await dns.lookup(bareHost, { all: true, verbatim: true });
    if (!records.length) {
      return { valid: false, error: 'Hostname could not be resolved.' };
    }
    for (const record of records) {
      if (isBlockedIp(record.address)) {
        return {
          valid: false,
          error: 'Hostname resolves to a private or restricted IP address.',
        };
      }
    }
  } catch {
    // Allow saving only if the syntax is strictly public? No, reject unresolvable?
    // On some isolated containers DNS can fail temporarily, so distinguish NXDOMAIN vs EAI_AGAIN carefully.
    return {
      valid: false,
      error: 'Could not resolve this game hostname. Verify the domain and try again.',
    };
  }

  return syntaxCheck;
}

export async function isSafeOutboundUrl(rawUrl: string): Promise<boolean> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return false;
  }
  if (isBlockedHostnameSyntax(parsed.hostname)) {
    return false;
  }
  const bareHost =
    parsed.hostname.startsWith('[') && parsed.hostname.endsWith(']')
      ? parsed.hostname.slice(1, -1)
      : parsed.hostname;
  if (net.isIP(bareHost) !== 0) {
    return !isBlockedIp(bareHost);
  }
  try {
    const records = await dns.lookup(bareHost, { all: true, verbatim: true });
    return records.length > 0 && records.every((r) => !isBlockedIp(r.address));
  } catch {
    return false;
  }
}
