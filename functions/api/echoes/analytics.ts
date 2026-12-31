// Native Echoes clients only. Reject the complete batch before writing any
// points if even one field is unknown. No raw bodies, headers or error logs.
type Env = { ECHOES_ANALYTICS?: AnalyticsEngineDataset };
type Row = Record<string, unknown>;
const maps = ['Woods', 'River', 'Mines', 'Farmlands', 'Beach', 'Haloween', 'other'];
const schemas = new Map<string, [string[], string[], number]>([
  ['first', [[
    'fresh', 'character', 'departure', 'second', 'after_equip', 'return', 'reap',
    'equip', 'tutorial', 'manual_echo', 'auto_echo', 'echo_kill', 'echo_task', 'mines'
  ], ['landscape', 'portrait'], 0]],
  ['daily', [['install'], ['active'], 1]],
  ['quest', [['old_timer', 'rock_stone', 'meet_ivan', 'ivan_lesson', 'gill', 'garden', 'sails'],
    ['available', 'accepted', 'ready', 'eligible', 'completed'], 3]],
  ['run', [maps, ['reap', 'death', 'hardcore_death', 'return', 'abandon'], 13]],
  ['outing', [['town'], ['bonus'], 1]],
  ['background', [maps, ['committed'], 10]]
]);

function exact(value: unknown, keys: string[]): value is Row {
  return !!value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

function count(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 2147483647;
}

export function parseEchoes(body: unknown) {
  if (!exact(body, ['schema', 'install', 'version', 'platform', 'events']) || body.schema !== 1 ||
      typeof body.install !== 'string' || !/^[a-f0-9]{32}$/.test(body.install) ||
      typeof body.version !== 'string' || !/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(body.version) ||
      typeof body.platform !== 'string' || !['android', 'ios', 'desktop'].includes(body.platform) ||
      !Array.isArray(body.events) || !body.events.length || body.events.length > 12) return null;

  const points: AnalyticsEngineDataPoint[] = [];
  for (const e of body.events) {
    if (!exact(e, ['kind', 'subject', 'action', 'cohort', 'hardcore', 'seconds', 'outings', 'values']) ||
        typeof e.kind !== 'string' || typeof e.subject !== 'string' || typeof e.action !== 'string' ||
        (e.cohort !== 'fresh' && e.cohort !== 'existing') || typeof e.hardcore !== 'boolean' ||
        !count(e.seconds) || !count(e.outings) || !Array.isArray(e.values)) return null;
    const schema = schemas.get(e.kind);
    if (!schema || !schema[0].includes(e.subject) || !schema[1].includes(e.action) ||
        e.values.length !== schema[2] || !e.values.every(x => Number.isFinite(x) && x >= 0) ||
        (e.kind === 'first' && e.cohort !== 'fresh') ||
        (e.kind === 'daily' && !count(e.values[0])) ||
        (e.kind === 'run' && (![0, 1].includes(e.values[10]) || ![0, 1, 2].includes(e.values[11])))) return null;
    points.push({
      indexes: [e.kind],
      blobs: [e.kind, body.platform, body.version, body.install, e.subject, e.action, e.cohort,
        e.hardcore ? 'hardcore' : 'normal'],
      doubles: [e.seconds, e.outings, ...e.values]
    });
  }
  return points;
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const reply = (status: number) => new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
    return reply(415);
  const limit = 8192;
  if (Number(request.headers.get('content-length')) > limit) return reply(413);
  if (!request.body) return reply(400);
  const reader = request.body.getReader();
  const bytes = new Uint8Array(limit);
  let size = 0;
  let points;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) {
        await reader.cancel();
        return reply(413);
      }
      bytes.set(value, size - value.length);
    }
    points = parseEchoes(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, size))));
  } catch {
    return reply(400);
  }
  if (!points) return reply(400);
  if (!env.ECHOES_ANALYTICS) return reply(503);
  for (const point of points) env.ECHOES_ANALYTICS.writeDataPoint(point);
  return reply(204);
};
