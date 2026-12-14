/**
 * Sign-in for one person, free and with no Cloudflare Access: a passphrase (Worker secret LOGIN_PASSPHRASE) gets a
 * signed session cookie. The signature uses SESSION_KEY; changing that secret signs every device out.
 * Repeated wrong passphrases lock sign-in for a while (counted in D1, so it holds across isolates).
 */
import type { Env } from './index.ts';

export const COOKIE = 'lm_session';
const SESSION_DAYS = 180;
const MAX_FAILS = 5;
const LOCK_MS = 15 * 60_000;

const enc = new TextEncoder();

function b64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function hmac(key: string, data: string): Promise<string> {
  const k = await crypto.subtle.importKey('raw', enc.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64url(new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(data))));
}

/** Compare without leaking where the strings differ. */
async function same(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(a)),
    crypto.subtle.digest('SHA-256', enc.encode(b)),
  ]);
  const p = new Uint8Array(x);
  const q = new Uint8Array(y);
  let d = 0;
  for (let i = 0; i < p.length; i++) d |= p[i]! ^ q[i]!;
  return d === 0;
}

export function isLocal(url: URL): boolean {
  return url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]';
}

/** Sign-in is on when both secrets are set. Without them, only localhost is let in (wrangler dev). */
export function authConfigured(env: Env): boolean {
  return Boolean(env.LOGIN_PASSPHRASE && env.SESSION_KEY);
}

function readCookie(request: Request, name: string): string | null {
  for (const part of (request.headers.get('cookie') ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=');
  }
  return null;
}

export async function makeSession(env: Env, now = Date.now()): Promise<string> {
  const payload = String(now + SESSION_DAYS * 86_400_000);
  return `${payload}.${await hmac(env.SESSION_KEY!, payload)}`;
}

export async function validSession(env: Env, token: string | null, now = Date.now()): Promise<boolean> {
  if (!token || !env.SESSION_KEY) return false;
  const [payload, sig] = token.split('.');
  if (!payload || !sig || !/^\d+$/.test(payload) || Number(payload) < now) return false;
  return same(sig, await hmac(env.SESSION_KEY, payload));
}

/** Whether this request may see the site and the API. */
export async function signedIn(request: Request, env: Env): Promise<boolean> {
  const url = new URL(request.url);
  if (!authConfigured(env)) return isLocal(url);
  return validSession(env, readCookie(request, COOKIE));
}

export function sessionCookie(value: string, url: URL, maxAgeDays = SESSION_DAYS): string {
  const secure = url.protocol === 'https:' ? '; Secure' : '';
  return `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeDays * 86_400}${secure}`;
}

async function lockState(env: Env): Promise<{ fails: number; since: number }> {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = 'login_fails'").first<{ value: string }>();
  try {
    return row ? (JSON.parse(row.value) as { fails: number; since: number }) : { fails: 0, since: 0 };
  } catch {
    return { fails: 0, since: 0 };
  }
}

async function saveLock(env: Env, s: { fails: number; since: number }) {
  await env.DB.prepare(
    "INSERT INTO settings (key, value) VALUES ('login_fails', ?1) ON CONFLICT (key) DO UPDATE SET value = ?1",
  )
    .bind(JSON.stringify(s))
    .run();
}

export type CheckResult = { ok: true } | { ok: false; status: number; error: string };

/** Checks the passphrase, with the lockout: 5 wrong tries lock it for 15 minutes. Used by both sign-in pages. */
export async function checkPassphrase(env: Env, passphrase: unknown, now = Date.now()): Promise<CheckResult> {
  if (!authConfigured(env)) return { ok: false, status: 503, error: 'Sign-in is not set up on this server.' };
  const lock = await lockState(env);
  const fresh = now - lock.since > LOCK_MS;
  if (!fresh && lock.fails >= MAX_FAILS) {
    const mins = Math.ceil((lock.since + LOCK_MS - now) / 60_000);
    return { ok: false, status: 429, error: `Too many tries. Try again in ${mins} min.` };
  }
  if (typeof passphrase === 'string' && passphrase.length <= 200 && (await same(passphrase, env.LOGIN_PASSPHRASE!))) {
    if (lock.fails) await saveLock(env, { fails: 0, since: 0 });
    return { ok: true };
  }
  await saveLock(env, fresh ? { fails: 1, since: now } : { fails: lock.fails + 1, since: lock.since });
  return { ok: false, status: 401, error: 'That passphrase is not right.' };
}

export type LoginResult = { ok: true; cookie: string } | { ok: false; status: number; error: string };

export async function login(env: Env, passphrase: unknown, url: URL, now = Date.now()): Promise<LoginResult> {
  const checked = await checkPassphrase(env, passphrase, now);
  if (!checked.ok) return checked;
  return { ok: true, cookie: sessionCookie(await makeSession(env, now), url) };
}

/** The look shared by the sign-in and connect pages. */
export const PAGE_STYLE = `:root{color-scheme:dark;font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif}
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0b0e14;color:#eef0f5}
form{width:min(340px,88vw);padding:28px;border-radius:18px;background:rgba(16,20,30,.95);border:1px solid rgba(255,255,255,.09);box-shadow:0 12px 40px rgba(0,0,0,.45)}
h1{margin:0 0 6px;font-size:21px}p{margin:0 0 18px;color:#9aa3b8;font-size:14px}
input,button{width:100%;box-sizing:border-box;min-height:46px;border-radius:12px;font:inherit}
input{padding:0 14px;border:1px solid rgba(255,255,255,.15);background:rgba(255,255,255,.05);color:inherit}
button{margin-top:12px;border:0;background:#ff6fae;color:#160812;font-weight:700;cursor:pointer}
.err{color:#ff8a8a;margin:12px 0 0;font-size:14px;min-height:1em}`;

export function loginPage(error = ''): Response {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>Leonida Map · Sign in</title>
<style>${PAGE_STYLE}</style></head><body>
<form method="post" action="/api/login">
<h1>Leonida Map</h1><p>Private map. Enter your passphrase.</p>
<input type="password" name="passphrase" autocomplete="current-password" aria-label="Passphrase" autofocus required>
<button type="submit">Sign in</button>
<p class="err" role="alert">${error.replace(/[<>&"]/g, '')}</p>
</form></body></html>`;
  return new Response(html, {
    status: error ? 401 : 200,
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-frame-options': 'DENY' },
  });
}
