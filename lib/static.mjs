// What the page may be served: an allow-list, never a block-list (NTFS ignores case and accepts backslashes).
const ALLOWED = /^(index\.html|tobuy\.html|manifest\.webmanifest|css\/[\w-]+\.css|js\/[\w-]+\.mjs|assets\/[\w-]+\.[a-z0-9]+)$/;

/** The app file for a request path, or null when it is not one of the page's own files. */
export function staticRel(pathname) {
  let rel;
  try { rel = decodeURIComponent(pathname); } catch { return null; }
  rel = rel.replace(/^\/+/, "");
  if (!rel) rel = "index.html";
  return ALLOWED.test(rel) ? rel : null;
}
