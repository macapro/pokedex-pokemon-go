const API_ORIGIN = "https://pokedex-pokemon-go-private.gaiogaang16.workers.dev";

export async function onRequest({ request }) {
  const incoming = new URL(request.url);
  const upstream = new URL(`${incoming.pathname}${incoming.search}`, API_ORIGIN);
  const headers = new Headers(request.headers);
  // Preserve the browser-supplied Origin for the upstream Worker security check.
  headers.delete("Host");
  const init = { method: request.method, headers, redirect: "manual" };
  if (request.method !== "GET" && request.method !== "HEAD") init.body = request.body;
  const response = await fetch(new Request(upstream, init));
  const responseHeaders = new Headers(response.headers);
  responseHeaders.delete("Access-Control-Allow-Origin");
  responseHeaders.delete("Access-Control-Allow-Credentials");
  responseHeaders.delete("Access-Control-Allow-Methods");
  responseHeaders.delete("Access-Control-Allow-Headers");
  responseHeaders.set("Strict-Transport-Security", "max-age=31536000");
  responseHeaders.set("X-Content-Type-Options", "nosniff");
  responseHeaders.set("X-Frame-Options", "DENY");
  responseHeaders.set("Referrer-Policy", "strict-origin-when-cross-origin");
  responseHeaders.set("X-Permitted-Cross-Domain-Policies", "none");
  responseHeaders.set("Permissions-Policy", "geolocation=(), microphone=()");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: responseHeaders
  });
}
