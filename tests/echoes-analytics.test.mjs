import assert from 'node:assert/strict';
import test from 'node:test';
import { onRequestPost } from '../functions/api/echoes/analytics.ts';

const point = {
  kind: 'first', subject: 'character', action: 'portrait', cohort: 'fresh',
  hardcore: false, seconds: 45, outings: 0, values: []
};
const batch = {
  schema: 1, install: 'a'.repeat(32), version: '1.5.12', platform: 'android', events: [point]
};

async function send(data, status, bound = true, type = 'application/json') {
  const points = [];
  const request = new Request('https://example.test/api/echoes/analytics', {
    method: 'POST', headers: { 'content-type': type, 'cf-connecting-ip': '192.0.2.1' },
    body: typeof data === 'string' ? data : JSON.stringify(data)
  });
  const response = await onRequestPost({
    request,
    env: bound ? { ECHOES_ANALYTICS: { writeDataPoint: p => points.push(p) } } : {}
  });
  assert.equal(response.status, status);
  if (status !== 204) assert.deepEqual(points, []);
  return points;
}

test('stores only the native wire contract in the Echoes dataset', async () => {
  const events = [point,
    { ...point, kind: 'daily', subject: 'install', action: 'active', values: [1] },
    { ...point, kind: 'quest', subject: 'rock_stone', action: 'accepted', values: [30, 0, 1] },
    { ...point, kind: 'run', subject: 'Mines', action: 'reap', values: [20, 75, 75, 5, 6, 29, 0, 1, 2, 101, 0, 1, 33] },
    { ...point, kind: 'outing', subject: 'town', action: 'bonus', values: [50] },
    { ...point, kind: 'background', subject: 'Woods', action: 'committed', values: [90, 60, 5, 30, 19, 1, 2, 4, 5, 84] }
  ];
  const rows = await send({ ...batch, events }, 204);
  assert.equal(rows.length, events.length);
  for (const [i, event] of events.entries()) {
    assert.deepEqual(rows[i], {
      indexes: [event.kind],
      blobs: [event.kind, 'android', '1.5.12', batch.install, event.subject, event.action, 'fresh', 'normal'],
      doubles: [45, 0, ...event.values]
    });
  }
});

test('rejects unapproved fields and bad batches before writing any events', async () => {
  for (const changes of [{ name: 'someone' }, { kind: 'arbitrary' }, { subject: 'someone' },
    { action: 'unknown' }, { seconds: -1 }, { values: [1] }, { hardcore: 'false' }, { cohort: 'existing' }]) {
    await send({ ...batch, events: [point, { ...point, ...changes }] }, 400);
  }
  for (const changes of [{ install: 'steam-id' }, { schema: 2 }, { version: 'name' }, { account: 'x' },
    { platform: 'debug' }, { events: [] }, { events: Array(13).fill(point) }]) {
    await send({ ...batch, ...changes }, 400);
  }
  await send('invalid', 400);
  await send('é'.repeat(4200), 413);
  await send(batch, 415, true, 'text/plain');
  await send(batch, 503, false);
});
