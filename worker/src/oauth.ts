/**
 * OAuth for the MCP connector (Claude can't hold the site's cookie). @cloudflare/workers-oauth-provider serves the
 * discovery documents, client registration, the token endpoint and the token check on /mcp, keeping its records in
 * the OAUTH_KV namespace. The one page it leaves to us is /authorize: it shows which app is asking and lets it in
 * only with the owner's passphrase (the same one as the site, with the same lockout).
 */
import OAuthProvider, {
  AuthorizationError,
  CimdFetchError,
  type ConsentDescription,
} from '@cloudflare/workers-oauth-provider';
import { PAGE_STYLE, checkPassphrase } from './auth.ts';
import type { Env } from './index.ts';
import { serveMcp } from './mcp/server.ts';

export const AUTHORIZE_PATH = '/authorize';
const SCOPE = 'map';

const escape = (v: string) => v.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The connect page. After a wrong passphrase it's shown again without the app's details (`d` null). */
function page(d: ConsentDescription | null, handle: string, error = ''): string {
  const who = !d
    ? 'The app you were connecting'
    : d.clientDomain
      ? `<strong>${escape(d.clientName)}</strong>, published by <strong>${escape(d.clientDomain)}</strong>,`
      : `An app calling itself <strong>${escape(d.clientName)}</strong> (a name it chose itself)`;
  const local = d?.redirectIsLoopback
    ? '<p><strong>This sends access to an app on this computer.</strong> Continue only if you just started connecting from it.</p>'
    : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>Leonida Map · Connect an app</title>
<style>${PAGE_STYLE}
.deny{background:transparent;color:#9aa3b8;border:1px solid rgba(255,255,255,.15)}</style></head><body>
<form method="post" action="${AUTHORIZE_PATH}">
<h1>Connect to Leonida Map?</h1>
<p>${who} wants to use your map: search it, plan routes, and mark things found, add notes and pins.</p>
${d ? `<p>Access goes to <strong>${escape(d.redirectHost)}</strong>.</p>` : ''}
${local}
<input type="hidden" name="handle" value="${escape(handle)}">
<input type="password" name="passphrase" autocomplete="current-password" aria-label="Passphrase" placeholder="Your map passphrase" autofocus>
<button type="submit" name="decision" value="approve">Allow</button>
<button type="submit" name="decision" value="deny" class="deny" formnovalidate>Deny</button>
<p class="err" role="alert">${escape(error)}</p>
</form></body></html>`;
}

function html(body: string, headers: Headers, status = 200): Response {
  headers.set('content-type', 'text/html; charset=utf-8');
  headers.set('cache-control', 'no-store');
  return new Response(body, { status, headers });
}

function plain(message: string, status = 400): Response {
  return new Response(message, { status, headers: { 'content-type': 'text/plain; charset=utf-8' } });
}

/** GET shows the connect page; POST approves (with the passphrase) or denies. */
export async function authorize(request: Request, env: Env): Promise<Response> {
  const oauth = env.OAUTH_PROVIDER;
  try {
    if (request.method === 'GET') {
      const req = await oauth.parseAuthRequest(request);
      const details = await oauth.describeConsent(req);
      const consent = await oauth.beginConsent(req);
      return html(page(details, consent.handle), consent.headers);
    }
    if (request.method !== 'POST') return plain('Method not allowed', 405);

    const form = await request.formData();
    const handle = String(form.get('handle') ?? '');
    if (form.get('decision') !== 'approve') {
      const denied = await oauth.denyConsent(request, handle);
      return new Response(null, { status: 302, headers: denied.headers });
    }
    const checked = await checkPassphrase(env, form.get('passphrase'));
    if (!checked.ok) {
      // The handle stays valid until it's used, so the same page can be shown again.
      return html(page(null, handle, checked.error), new Headers({ 'x-frame-options': 'DENY' }), checked.status);
    }
    const approved = await oauth.approveConsent(request, handle, { scope: [SCOPE] });
    const { redirectTo } = await oauth.completeAuthorization({
      request: approved.request,
      userId: 'owner',
      metadata: {},
      scope: [SCOPE],
      props: { user: 'owner' },
    });
    approved.headers.set('location', redirectTo);
    return new Response(null, { status: 302, headers: approved.headers });
  } catch (error) {
    if (error instanceof AuthorizationError && error.redirectTo) return Response.redirect(error.redirectTo, 302);
    if (error instanceof AuthorizationError) return plain(`${error.description} Start connecting again from the app.`);
    if (error instanceof CimdFetchError) return plain('This app could not be verified.');
    throw error;
  }
}

const providers = new Map<string, OAuthProvider<Env>>();

/**
 * The provider for this origin (the resource it protects is `<origin>/mcp`, so the local and deployed sites each
 * get their own). Everything that isn't OAuth or /mcp goes on to `site`.
 */
export function provider(origin: string, site: (request: Request, env: Env) => Promise<Response>): OAuthProvider<Env> {
  let p = providers.get(origin);
  if (!p) {
    p = new OAuthProvider<Env>({
      apiRoute: '/mcp',
      apiHandler: { fetch: (request, env) => serveMcp(request, env as Env) },
      defaultHandler: {
        fetch: (request, env) => {
          const url = new URL(request.url);
          return url.pathname === AUTHORIZE_PATH ? authorize(request, env as Env) : site(request, env as Env);
        },
      },
      authorizeEndpoint: AUTHORIZE_PATH,
      tokenEndpoint: '/oauth/token',
      clientRegistrationEndpoint: '/oauth/register',
      scopesSupported: [SCOPE, 'offline_access'],
      resourceMetadata: { resource: `${origin}/mcp`, authorization_servers: [origin] },
      requiredScopes: [SCOPE],
      clientIdMetadataDocumentEnabled: true,
      // One user: an hour per access token, refreshed for up to 90 days of use.
      accessTokenTTL: 3600,
      refreshTokenTTL: 90 * 24 * 3600,
    });
    providers.set(origin, p);
  }
  return p;
}
