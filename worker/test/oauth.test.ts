import { createHash, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import worker, { type Env } from '../src/index.ts';
import { fakeD1 } from './d1.ts';
import { fakeKV } from './kv.ts';

const HOST = 'https://map.example.workers.dev';
const PASS = 'correct horse battery';
const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';

function env(): Env {
  return {
    ASSETS: { fetch: async () => new Response('asset') },
    DB: fakeD1(),
    OAUTH_KV: fakeKV(),
    LOGIN_PASSPHRASE: PASS,
    SESSION_KEY: 'k'.repeat(48),
  } as unknown as Env;
}

const ctx = { waitUntil() {}, passThroughOnException() {}, props: {} } as unknown as ExecutionContext;
const call = (e: Env, path: string, init: RequestInit = {}) =>
  worker.fetch(
    new Request(path.startsWith('http') ? path : `${HOST}${path}`, init) as Request<
      unknown,
      IncomingRequestCfProperties
    >,
    e,
    ctx,
  );

async function connect(e: Env, passphrase: string) {
  const reg = (await (
    await call(e, '/oauth/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        client_name: 'Claude',
        redirect_uris: [REDIRECT],
        token_endpoint_auth_method: 'none',
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
      }),
    })
  ).json()) as { client_id: string };
  const verifier = randomBytes(32).toString('base64url');
  const q = new URLSearchParams({
    response_type: 'code',
    client_id: reg.client_id,
    redirect_uri: REDIRECT,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
    state: 's1',
    scope: 'map',
    resource: `${HOST}/mcp`,
  });
  const page = await call(e, `/authorize?${q}`);
  const html = await page.text();
  const cookie = page.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ');
  const handle = /name="handle" value="([^"]+)"/.exec(html)![1]!;
  const post = await call(e, '/authorize', {
    method: 'POST',
    redirect: 'manual',
    headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ handle, passphrase, decision: 'approve' }),
  });
  return { html, post, reg, verifier };
}

describe('MCP connector sign-in', () => {
  it('refuses /mcp without a token and points at the resource metadata', async () => {
    const res = await call(env(), '/mcp', { method: 'POST' });
    expect(res.status).toBe(401);
    expect(res.headers.get('www-authenticate')).toMatch(/resource_metadata/);
  });

  it('shows who is asking, and a wrong passphrase gets no code', async () => {
    const { html, post } = await connect(env(), 'wrong');
    expect(html).toContain('Claude');
    expect(html).toContain('claude.ai');
    expect(post.status).toBe(401);
    expect(post.headers.get('location')).toBeNull();
  });

  it('the passphrase gives a token that works on /mcp', async () => {
    const e = env();
    const { post, reg, verifier } = await connect(e, PASS);
    expect(post.status).toBe(302);
    const code = new URL(post.headers.get('location')!).searchParams.get('code')!;
    const tok = (await (
      await call(e, '/oauth/token', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code,
          redirect_uri: REDIRECT,
          client_id: reg.client_id,
          code_verifier: verifier,
          resource: `${HOST}/mcp`,
        }),
      })
    ).json()) as { access_token: string };
    const res = await call(e, '/mcp', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${tok.access_token}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } },
      }),
    });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('leonida-map');
  });

  it('the site still needs its own sign-in', async () => {
    const res = await call(env(), '/api/state');
    expect(res.status).toBe(401);
  });
});
