import { describe, expect, it } from 'vitest';
import type { Op, State } from '../../shared/api.ts';
import { makeSession } from '../src/auth.ts';
import { handle, type Env } from '../src/index.ts';
import { fakeD1 } from './d1.ts';

const SECRETS = { LOGIN_PASSPHRASE: 'correct horse battery', SESSION_KEY: 'k'.repeat(48) };

function env(secrets = true): Env {
  return {
    ASSETS: { fetch: async () => new Response('asset') } as unknown as Fetcher,
    DB: fakeD1(),
    ...(secrets ? SECRETS : {}),
  } as Env; // no OAuth bindings: these tests call the site's handler directly
}

const HOST = 'https://map.example.workers.dev';

async function cookieFor(e: Env) {
  return `lm_session=${await makeSession(e)}`;
}

async function call(e: Env, path: string, init: RequestInit & { cookie?: string } = {}) {
  const headers = new Headers(init.headers);
  if (init.cookie) headers.set('cookie', init.cookie);
  return handle(new Request(`${HOST}${path}`, { ...init, headers }), e);
}

async function ops(e: Env, cookie: string, list: Op[]) {
  return call(e, '/api/ops', {
    method: 'POST',
    cookie,
    headers: { 'content-type': 'application/json', origin: HOST },
    body: JSON.stringify({ ops: list }),
  });
}

async function state(e: Env, cookie: string): Promise<State> {
  return (await (await call(e, '/api/state', { cookie })).json()) as State;
}

describe('sign-in', () => {
  it('answers the health check without signing in', async () => {
    const res = await call(env(), '/api/health');
    expect(await res.json()).toEqual({ ok: true });
  });

  it('refuses everything when deployed without secrets', async () => {
    const res = await call(env(false), '/');
    expect(res.status).toBe(503);
  });

  it('lets localhost in without secrets (wrangler dev)', async () => {
    const res = await handle(new Request('http://localhost:8787/'), env(false));
    expect(await res.text()).toBe('asset');
  });

  it('sends signed-out visitors to the sign-in page and blocks the API and files', async () => {
    const e = env();
    const page = await call(e, '/', { headers: { accept: 'text/html' } });
    expect(page.status).toBe(303);
    expect(page.headers.get('location')).toBe(`${HOST}/login`);
    expect((await call(e, '/api/state')).status).toBe(401);
    expect((await call(e, '/tiles/leonida-night.pmtiles.0')).status).toBe(401);
  });

  it('signs in with the passphrase and sets a session cookie', async () => {
    const e = env();
    const body = new URLSearchParams({ passphrase: SECRETS.LOGIN_PASSPHRASE });
    const res = await call(e, '/api/login', { method: 'POST', body, headers: { origin: HOST } });
    expect(res.status).toBe(303);
    const cookie = res.headers.get('set-cookie')!;
    expect(cookie).toMatch(/^lm_session=\d+\.[\w-]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=\d+; Secure$/);
    const page = await call(e, '/', { cookie: cookie.split(';')[0] });
    expect(await page.text()).toBe('asset');
  });

  it('rejects a wrong passphrase, then locks after five tries', async () => {
    const e = env();
    const tryOnce = () =>
      call(e, '/api/login', {
        method: 'POST',
        body: new URLSearchParams({ passphrase: 'nope' }),
        headers: { origin: HOST },
      });
    for (let i = 0; i < 5; i++) expect((await tryOnce()).status).toBe(401);
    const locked = await tryOnce();
    expect(locked.status).toBe(401);
    expect(await locked.text()).toContain('Too many tries');
    // Even the right passphrase waits out the lock.
    const right = await call(e, '/api/login', {
      method: 'POST',
      body: new URLSearchParams({ passphrase: SECRETS.LOGIN_PASSPHRASE }),
      headers: { origin: HOST },
    });
    expect(right.headers.get('set-cookie')).toBeNull();
  });

  it('rejects forged, expired and other-key sessions', async () => {
    const e = env();
    const [payload, sig] = (await makeSession(e)).split('.');
    for (const bad of [
      `lm_session=${Number(payload) + 1}.${sig}`,
      `lm_session=${await makeSession(e, Date.now() - 200 * 86_400_000)}`,
      `lm_session=${await makeSession({ ...e, SESSION_KEY: 'x'.repeat(48) })}`,
      'lm_session=garbage',
    ]) {
      expect((await call(e, '/api/state', { cookie: bad })).status).toBe(401);
    }
  });

  it('refuses cross-site writes', async () => {
    const e = env();
    const res = await call(e, '/api/ops', {
      method: 'POST',
      cookie: await cookieFor(e),
      headers: { 'content-type': 'application/json', origin: 'https://evil.example' },
      body: JSON.stringify({ ops: [{ t: 'found', ids: ['a'], found: true }] }),
    });
    expect(res.status).toBe(403);
  });
});

describe('state and ops', () => {
  it('starts empty at revision 0', async () => {
    const e = env();
    expect(await state(e, await cookieFor(e))).toEqual({
      rev: 0,
      found: [],
      archived: [],
      notes: {},
      pins: [],
      routes: [],
    });
  });

  it('marks found and unfound, many ids at once', async () => {
    const e = env();
    const c = await cookieFor(e);
    const ids = Array.from({ length: 500 }, (_, i) => `cocaine-flamingo-${i}`);
    expect(await (await ops(e, c, [{ t: 'found', ids, found: true }])).json()).toEqual({ rev: 1 });
    await ops(e, c, [{ t: 'found', ids: ids.slice(0, 200), found: false }]);
    const s = await state(e, c);
    expect(s.rev).toBe(2);
    expect(s.found).toHaveLength(300);
    expect(s.found).not.toContain('cocaine-flamingo-0');
  });

  it('saves and clears notes, pins and routes', async () => {
    const e = env();
    const c = await cookieFor(e);
    const pin = { id: 'pin-abc123', x: 300.5, y: 400.25, label: 'Car hidden here', note: '', updated: 1 };
    const route = {
      id: 'route-xyz789',
      name: 'Card run',
      mode: 'drive-no-minor' as const,
      stops: [
        { id: 'safehouse-003', x: 344.7, y: 403.8, name: 'Starlet Motel' },
        { id: null, x: 350, y: 410, name: 'Map point 1' },
      ],
      updated: 1,
    };
    await ops(e, c, [
      { t: 'note', id: 'safehouse-003', text: 'Behind the sign' },
      { t: 'pin', pin },
      { t: 'route', route },
    ]);
    let s = await state(e, c);
    expect(s.notes).toEqual({ 'safehouse-003': 'Behind the sign' });
    expect(s.pins[0]).toMatchObject({ id: 'pin-abc123', label: 'Car hidden here', x: 300.5 });
    expect(s.routes[0]).toMatchObject({ id: 'route-xyz789', mode: 'drive-no-minor', stops: route.stops });

    await ops(e, c, [
      { t: 'note', id: 'safehouse-003', text: '  ' },
      { t: 'pin-', id: 'pin-abc123' },
      { t: 'route-', id: 'route-xyz789' },
    ]);
    s = await state(e, c);
    expect(s.notes).toEqual({});
    expect(s.pins).toEqual([]);
    expect(s.routes).toEqual([]);
  });

  it('answers 304 when nothing changed', async () => {
    const e = env();
    const c = await cookieFor(e);
    const first = await call(e, '/api/state', { cookie: c });
    const etag = first.headers.get('etag')!;
    expect((await call(e, '/api/state', { cookie: c, headers: { 'if-none-match': etag } })).status).toBe(304);
    await ops(e, c, [{ t: 'found', ids: ['a-1'], found: true }]);
    expect((await call(e, '/api/state', { cookie: c, headers: { 'if-none-match': etag } })).status).toBe(200);
  });

  it('rejects bad input without writing anything', async () => {
    const e = env();
    const c = await cookieFor(e);
    for (const bad of [
      [{ t: 'found', ids: ['../etc'], found: true }],
      [{ t: 'note', id: 'x', text: 'y'.repeat(5000) }],
      [{ t: 'pin', pin: { id: 'nope', x: 1, y: 1, label: 'a', note: '', updated: 1 } }],
      [{ t: 'route', route: { id: 'route-abcdef', name: 'r', mode: 'fly', stops: [], updated: 1 } }],
      [{ t: 'drop-tables' }],
    ]) {
      expect((await ops(e, c, bad as Op[])).status).toBe(400);
    }
    expect((await state(e, c)).rev).toBe(0);
  });
});
