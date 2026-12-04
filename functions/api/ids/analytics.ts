import {
  IDS_ANALYTICS_MAX_BODY_BYTES,
  analyticsCorsHeaders,
  parseAnalyticsBatch,
  writeAnalyticsEvents,
  type IdsAnalyticsEnv
} from '../../_utils/ids-analytics';

export const onRequestOptions: PagesFunction<IdsAnalyticsEnv> = async ({ request }) =>
  new Response(null, { status: 204, headers: analyticsCorsHeaders(request) });

export const onRequestPost: PagesFunction<IdsAnalyticsEnv> = async ({ request, env }) => {
  const headers = analyticsCorsHeaders(request);
  const declaredLength = Number(request.headers.get('Content-Length') ?? '0');
  if (Number.isFinite(declaredLength) && declaredLength > IDS_ANALYTICS_MAX_BODY_BYTES) {
    return new Response(null, { status: 413, headers });
  }

  let text: string;
  try {
    text = await request.text();
  } catch {
    return new Response(null, { status: 400, headers });
  }
  if (text.length === 0 || text.length > IDS_ANALYTICS_MAX_BODY_BYTES) {
    return new Response(null, { status: 413, headers });
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(text);
  } catch {
    return new Response(null, { status: 400, headers });
  }

  const events = parseAnalyticsBatch(parsedJson);
  if (events === null) {
    return new Response(null, { status: 400, headers });
  }

  if (env.IDS_ANALYTICS && events.length > 0) {
    writeAnalyticsEvents(env.IDS_ANALYTICS, events);
  }

  return new Response(null, { status: 204, headers });
};
