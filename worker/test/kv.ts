/** An in-memory KV namespace for tests: get/put/delete/list with metadata and expiry. */
export function fakeKV(): KVNamespace {
  const store = new Map<string, { value: string; metadata?: unknown; expires?: number }>();
  const live = (k: string) => {
    const e = store.get(k);
    if (e?.expires && e.expires <= Date.now()) store.delete(k);
    return store.get(k);
  };
  const kv = {
    async get(key: string, type?: string | { type?: string }) {
      const e = live(key);
      if (!e) return null;
      const t = typeof type === 'string' ? type : type?.type;
      return t === 'json' ? JSON.parse(e.value) : e.value;
    },
    async getWithMetadata(key: string, type?: string | { type?: string }) {
      const e = live(key);
      return { value: e ? await kv.get(key, type) : null, metadata: e?.metadata ?? null };
    },
    async put(
      key: string,
      value: string,
      opts: { expirationTtl?: number; expiration?: number; metadata?: unknown } = {},
    ) {
      const expires = opts.expirationTtl
        ? Date.now() + opts.expirationTtl * 1000
        : opts.expiration
          ? opts.expiration * 1000
          : undefined;
      store.set(key, { value: String(value), metadata: opts.metadata, expires });
    },
    async delete(key: string) {
      store.delete(key);
    },
    async list(opts: { prefix?: string; limit?: number; cursor?: string } = {}) {
      const keys = [...store.keys()]
        .filter((k) => live(k) && k.startsWith(opts.prefix ?? ''))
        .sort()
        .map((name) => ({ name, metadata: store.get(name)!.metadata, expiration: undefined }));
      return { keys, list_complete: true, cacheStatus: null };
    },
  };
  return kv as unknown as KVNamespace;
}
