import type { FastifyRequest } from 'fastify';

/**
 * The visitor's real address. In production every request comes through
 * Cloudflare, which always overwrites CF-Connecting-IP. X-Forwarded-For
 * (behind request.ip) starts with whatever the visitor sent, so it is only
 * used where Cloudflare is not in front (local development, tests).
 */
export function realIp(request: FastifyRequest): string {
    const cf = request.headers['cf-connecting-ip'];
    return typeof cf === 'string' && cf ? cf : request.ip;
}

/**
 * Key for rate limits. One IPv6 customer usually gets a whole /64, so
 * addresses in the same /64 count together.
 */
export function rateLimitKey(request: FastifyRequest): string {
    const ip = realIp(request);
    if (!ip.includes(':') || ip.includes('.')) return ip; // IPv4, or IPv4 written as IPv6
    const [head, tail] = ip.split('::');
    const groups = head ? head.split(':') : [];
    if (tail !== undefined) {
        const end = tail ? tail.split(':') : [];
        while (groups.length + end.length < 8) groups.push('0');
        groups.push(...end);
    }
    return groups.slice(0, 4).map(g => g.replace(/^0+(?=.)/, '')).join(':');
}
