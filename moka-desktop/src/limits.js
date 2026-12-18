// Fixed bounds for every externally supplied value (MCP -> control server -> core -> renderer).
export const LIMITS = Object.freeze({
  maxTextChars: 120,        // code points of one bubble line
  minHoldMs: 1000,
  maxHoldMs: 20000,
  defaultHoldMs: 8000,
  maxBodyBytes: 4096,       // control request body
  maxInFlight: 4,           // concurrent control requests
  maxClients: 8,            // distinct MCP client ids tracked
  leaseGraceMs: 2000,       // ownership lease = hold + grace
  clientIdPattern: /^[A-Za-z0-9_-]{8,64}$/,
});
export const EMOTIONS = Object.freeze(['neutral', 'happy', 'surprised', 'curious', 'sad']);
export const MOTIONS = Object.freeze(['none', 'nod', 'tilt', 'bounce']);

/** Strip control/bidi-override chars, collapse whitespace, bound by code points. Returns '' if nothing is left. */
export function sanitizeText(value, max = LIMITS.maxTextChars) {
  if (typeof value !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  const cleaned = value.replace(/[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩]/g, ' ').replace(/\s+/g, ' ').trim();
  return Array.from(cleaned).slice(0, max).join('');
}
