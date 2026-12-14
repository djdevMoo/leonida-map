/**
 * Fetch a file we pre-gzip at build time (Cloudflare doesn't compress application/octet-stream). Some servers
 * label .gz files Content-Encoding: gzip, so the browser has already unpacked them; others send the bytes as they
 * are. The gzip magic number tells which.
 */
export async function fetchGzipped(url: string): Promise<Uint8Array> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Could not load ${url} (${res.status})`);
  let raw = new Uint8Array(await res.arrayBuffer());
  if (raw[0] === 0x1f && raw[1] === 0x8b) {
    const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream('gzip'));
    raw = new Uint8Array(await new Response(stream).arrayBuffer());
  }
  return raw;
}
