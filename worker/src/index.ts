/**
 * One Worker for the whole site: static files (web/dist, including the map tiles), the JSON API and the MCP server.
 * Every path except the sign-in page and the health check needs a signed-in session (auth.ts); /mcp and the OAuth
 * endpoints have their own sign-in instead (oauth.ts), since Claude can't hold the site's cookie.
 */
import type { OAuthHelpers } from '@cloudflare/workers-oauth-provider';
import { getState, json, postOps } from './api.ts';
import { authConfigured, isLocal, login, loginPage, sessionCookie, signedIn } from './auth.ts';
import { provider } from './oauth.ts';

export interface Env {
  ASSETS: Fetcher;
  DB: D1Database;
  /** OAuth clients, grants and tokens for the MCP connector (hashed; see oauth.ts). */
  OAUTH_KV: KVNamespace;
  /** Set by the OAuth provider for the /authorize page. */
  OAUTH_PROVIDER: OAuthHelpers;
  /** Secrets (`wrangler secret put …`). Without them only localhost is let in. */
  LOGIN_PASSPHRASE?: string;
  SESSION_KEY?: string;
}

const SECURITY_HEADERS: Record<string, string> = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'same-origin',
  'x-robots-tag': 'noindex, nofollow',
};

function withHeaders(res: Response, extra: Record<string, string>): Response {
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(extra)) out.headers.set(k, v);
  return out;
}

/** Writes must come from our own pages: browsers send Origin on cross-site POSTs. */
function sameOrigin(request: Request, url: URL): boolean {
  const origin = request.headers.get('origin');
  return !origin || origin === url.origin;
}

export async function handle(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const { pathname } = url;
  const method = request.method;

  if (pathname === '/api/health') return json({ ok: true });
  if (pathname === '/robots.txt') return new Response('User-agent: *\nDisallow: /\n');

  // Deployed without its secrets: refuse rather than serve an open site.
  if (!authConfigured(env) && !isLocal(url)) {
    return new Response('Sign-in is not set up: set LOGIN_PASSPHRASE and SESSION_KEY.', { status: 503 });
  }

  if (pathname === '/login') {
    if (method !== 'GET') return json({ error: 'method' }, 405);
    return (await signedIn(request, env)) ? Response.redirect(new URL('/', url).href, 303) : loginPage();
  }
  if (pathname === '/api/login') {
    if (method !== 'POST' || !sameOrigin(request, url)) return json({ error: 'method' }, 405);
    const form = await request.formData().catch(() => null);
    const result = await login(env, form?.get('passphrase'), url);
    if (!result.ok) return loginPage(result.error);
    return new Response(null, { status: 303, headers: { location: '/', 'set-cookie': result.cookie } });
  }
  if (pathname === '/api/logout') {
    if (method !== 'POST' || !sameOrigin(request, url)) return json({ error: 'method' }, 405);
    return new Response(null, {
      status: 303,
      headers: { location: '/login', 'set-cookie': sessionCookie('', url, 0) },
    });
  }

  if (!(await signedIn(request, env))) {
    if (pathname.startsWith('/api/')) return json({ error: 'signed_out' }, 401);
    const navigation = method === 'GET' && (request.headers.get('accept') ?? '').includes('text/html');
    return navigation
      ? Response.redirect(new URL('/login', url).href, 303)
      : new Response('Signed out', { status: 401 });
  }

  if (pathname === '/api/state' && method === 'GET') return getState(request, env);
  if (pathname === '/api/ops' && method === 'POST') {
    if (!sameOrigin(request, url)) return json({ error: 'Cross-site request refused.' }, 403);
    return postOps(request, env);
  }
  if (pathname.startsWith('/api/')) return json({ error: 'not_found' }, 404);

  return withHeaders(await env.ASSETS.fetch(request), SECURITY_HEADERS);
}

export default {
  fetch(request, env, ctx) {
    // Deployed without its secrets: the connector stays shut too.
    const url = new URL(request.url);
    if (!authConfigured(env) && !isLocal(url)) return handle(request, env);
    return provider(url.origin, handle).fetch(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
