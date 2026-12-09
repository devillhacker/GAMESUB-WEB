// Cloudflare Worker: free-tier translation proxy for MyMemory.
// Deploy this file as a Worker, then set its URL in NEXORA LIVE
// by long-pressing the app brand (top-left).
const ALLOWED_ORIGINS = ["*"]; // For a public demo. Restrict to your site origin before production.
export default {
  async fetch(request) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin") || "*";
    const cors = {
      "Access-Control-Allow-Origin": ALLOWED_ORIGINS.includes("*") ? "*" : origin,
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Max-Age": "86400"
    };
    if (request.method === "OPTIONS") return new Response(null,{headers:cors});
    if (url.pathname !== "/translate") return new Response("NEXORA translation worker",{headers:cors});
    const q = (url.searchParams.get("q") || "").trim();
    const from = (url.searchParams.get("from") || "en").trim();
    const to = (url.searchParams.get("to") || "fa").trim();
    if (!q || q.length > 500) return new Response(JSON.stringify({error:"Text is empty or too long"}),{status:400,headers:{...cors,"Content-Type":"application/json"}});
    if (!/^[a-z]{2,3}$/i.test(from) || !/^[a-z]{2,3}$/i.test(to)) return new Response("Invalid language code",{status:400,headers:cors});
    const upstream = new URL("https://api.mymemory.translated.net/get");
    upstream.searchParams.set("q",q);
    upstream.searchParams.set("langpair",`${from}|${to}`);
    const response = await fetch(upstream.toString(),{headers:{"Accept":"application/json","User-Agent":"NEXORA-LIVE/0.1"}});
    const body = await response.text();
    return new Response(body,{status:response.status,headers:{...cors,"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"}});
  }
};
