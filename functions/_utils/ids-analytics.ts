/**
 * Anonymous gameplay analytics contract for Idle Dyson Swarm.
 *
 * Stored in Cloudflare Workers Analytics Engine (90-day rolling retention).
 * No IP addresses, user accounts, emails, or device identifiers are stored.
 */

export const IDS_ANALYTICS_SCHEMA_VERSION = 1;
export const IDS_ANALYTICS_MAX_BODY_BYTES = 8 * 1024;
export const IDS_ANALYTICS_MAX_EVENTS_PER_BATCH = 20;

export const ALLOWED_EVENTS = new Set([
  'session_start',
  'goal_reached',
  'milestone',
  'transcendence_purchase',
  'challenge_event',
  'skill_fracture'
] as const);

export const ALLOWED_PLATFORMS = new Set([
  'android',
  'ios',
  'steam',
  'desktop',
  'web'
] as const);

export interface IdsAnalyticsEnv {
  IDS_ANALYTICS?: AnalyticsEngineDataset;
}

export interface ValidatedAnalyticsEvent {
  readonly event: string;
  readonly platform: string;
  readonly appVersion: string;
  readonly installId: string;
  readonly subject: string;
  readonly action: string;
  readonly assist: string;
  readonly durationSeconds: number;
  readonly value: number;
  readonly offlineSeconds: number;
  readonly extra: number;
}

const SAFE_TOKEN = /^[A-Za-z0-9._:+-]{0,64}$/;
const SAFE_INSTALL_ID = /^[A-Za-z0-9-]{8,40}$/;

function sanitizeToken(value: unknown, maxLength: number, fallback = ''): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > maxLength || !SAFE_TOKEN.test(trimmed)) {
    return fallback;
  }
  return trimmed;
}

function sanitizeFinite(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return 0;
  return Math.min(value, 1e12);
}

/**
 * Validates one incoming batch payload into bounded Analytics Engine points.
 * Rejects malformed envelopes while skipping unknown individual events cleanly.
 */
export function parseAnalyticsBatch(raw: unknown): ValidatedAnalyticsEvent[] | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const body = raw as Record<string, unknown>;
  if (body.schemaVersion !== IDS_ANALYTICS_SCHEMA_VERSION) return null;

  const platform = typeof body.platform === 'string' && ALLOWED_PLATFORMS.has(body.platform as never)
    ? body.platform
    : null;
  const appVersion = sanitizeToken(body.appVersion, 24);
  const installId = typeof body.installId === 'string' && SAFE_INSTALL_ID.test(body.installId)
    ? body.installId
    : null;

  if (!platform || !appVersion || !installId || !Array.isArray(body.events)) {
    return null;
  }
  if (body.events.length === 0 || body.events.length > IDS_ANALYTICS_MAX_EVENTS_PER_BATCH) {
    return null;
  }

  const validated: ValidatedAnalyticsEvent[] = [];
  for (const item of body.events) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const entry = item as Record<string, unknown>;
    if (typeof entry.event !== 'string' || !ALLOWED_EVENTS.has(entry.event as never)) {
      continue;
    }
    validated.push({
      event: entry.event,
      platform,
      appVersion,
      installId,
      subject: sanitizeToken(entry.subject, 64),
      action: sanitizeToken(entry.action, 32),
      assist: sanitizeToken(entry.assist, 24, 'none'),
      durationSeconds: sanitizeFinite(entry.durationSeconds),
      value: sanitizeFinite(entry.value),
      offlineSeconds: sanitizeFinite(entry.offlineSeconds),
      extra: sanitizeFinite(entry.extra)
    });
  }
  return validated;
}

/**
 * Writes validated events using the fixed blob/double column layout queried by
 * the IDS analytics report script.
 */
export function writeAnalyticsEvents(
  dataset: AnalyticsEngineDataset,
  events: readonly ValidatedAnalyticsEvent[]
): void {
  for (const item of events) {
    dataset.writeDataPoint({
      indexes: [item.event],
      blobs: [
        item.event,
        item.platform,
        item.appVersion,
        item.installId,
        item.subject,
        item.action,
        item.assist
      ],
      doubles: [
        item.durationSeconds,
        item.value,
        item.offlineSeconds,
        item.extra
      ]
    });
  }
}

export function analyticsCorsHeaders(request: Request): Headers {
  const origin = request.headers.get('Origin');
  const headers = new Headers({
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    'Cache-Control': 'no-store',
    'Vary': 'Origin'
  });
  // Native Capacitor/Electron shells send capacitor://localhost, https://localhost,
  // or null origins; since this endpoint uses no cookies or auth, '*' is safe.
  headers.set('Access-Control-Allow-Origin', origin && origin !== 'null' ? origin : '*');
  return headers;
}
