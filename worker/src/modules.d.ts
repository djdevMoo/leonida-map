// Files wrangler bundles by type (see "rules" in wrangler.jsonc).
declare module '*.bin' {
  const bytes: ArrayBuffer;
  export default bytes;
}

declare module '*.txt' {
  const text: string;
  export default text;
}

declare module '*.html' {
  const html: string;
  export default html;
}
