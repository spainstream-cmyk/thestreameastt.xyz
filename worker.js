export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === '/api/schedule') {
      return handleSchedule(request, ctx);
    }

    return env.ASSETS.fetch(request);
  }
};

async function handleSchedule(request, ctx) {
  const UPSTREAM = 'https://weak.footybite.info.pl/api/schedule';
  const cache = caches.default;

  const cacheKey = new Request('https://thestreameastt.xyz/api/schedule', { method: 'GET' });

  const cached = await cache.match(cacheKey);
  if (cached) {
    const res = new Response(cached.body, cached);
    res.headers.set('X-Edge-Cache', 'HIT');
    res.headers.set('Access-Control-Allow-Origin', '*');
    return res;
  }

  try {
    const upstream = await fetch(UPSTREAM, {
      headers: { 'User-Agent': 'Mozilla/5.0 TheStreamEastt/1.0' },
      cf: { cacheTtl: 60, cacheEverything: true }
    });

    if (!upstream.ok) {
      return new Response(JSON.stringify({ error: 'Upstream HTTP ' + upstream.status }), {
        status: 502,
        headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' }
      });
    }

    const body = await upstream.text();

    const response = new Response(body, {
      status: 200,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'public, max-age=30, s-maxage=60',
        'access-control-allow-origin': '*',
        'X-Edge-Cache': 'MISS'
      }
    });

    ctx.waitUntil(cache.put(cacheKey, response.clone()));
    return response;
  } catch (err) {
    return new Response(JSON.stringify({ error: 'Fetch failed' }), {
      status: 504,
      headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' }
    });
  }
}