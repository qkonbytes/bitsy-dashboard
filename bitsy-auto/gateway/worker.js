// Bitsy Auto gateway — Cloudflare Worker
// Clients (each client's own Supabase functions) call this with their API key in the X-Bitsy-Key header.
//
//   GET  /health                                   → { status, tecdoc }                (no key, not counted)
//   GET  /ymm/makes                                 → [{ id, name }]                    (1 API call)
//   GET  /ymm/models?make=                          → [{ id, name }]                    (1 API call)
//   GET  /ymm/years?make=&model=                    → [year]                            (1 API call)
//   GET  /ymm/engines?make=&model=&year=            → [{ ktype, label }]                (1 API call)
//   POST /articles  { ktype, brands? }              → [{ part_number, brand }]          (1 API call)
//   GET  /vin?vin=                                  → { vin, vehicles: [...] }          (1 VIN search)
//
// Rules (same as CentParts): nothing from TecDoc is stored, cached or logged; responses are no-store;
// only successful lookups are charged (the database refunds anything that isn't 2xx);
// articles are only ever requested for the customer's allowed brands.
//
// Secrets / variables (Worker → Settings → Variables and Secrets):
//   SUPABASE_URL            https://<ref>.supabase.co of bitsy-auto-control   (required)
//   SUPABASE_SECRET_KEY     secret / service_role key of bitsy-auto-control   (required, encrypted)
//   BACKEND_URL             TecDoc connection, e.g. https://tecdoc.yourdomain  (optional until it exists)
//   BACKEND_KEY             key the backend expects in X-Bitsy-Key             (optional)
//   CF_ACCESS_CLIENT_ID / CF_ACCESS_CLIENT_SECRET   if the backend sits behind Cloudflare Access (optional)
// Until BACKEND_URL is set, only test-mode customers get answers (sample vehicles); live customers get 503.

const CONFIG_TTL_MS = 60_000;   // how long a key's config is reused inside one Worker instance
const BACKEND_TIMEOUT_MS = 8_000;
const configCache = new Map();  // keyHash -> { at, cfg }

class ApiError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
const UNAVAILABLE = () => new ApiError(503, "upstream_unavailable", "Vehicle data is unavailable right now. Please try again shortly.");

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
});
const errorResponse = (e) => e instanceof ApiError
  ? json({ error: e.code, message: e.message }, e.status)
  : json({ error: "internal_error", message: "Something went wrong. Please try again." }, 500);

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// ---------------------------------------------------------------- database (bitsy-auto-control)

async function rpc(env, fn, args) {
  const key = env.SUPABASE_SECRET_KEY;
  const headers = { "Content-Type": "application/json", apikey: key };
  if (!key.startsWith("sb_secret_")) headers.Authorization = `Bearer ${key}`; // legacy service_role JWT
  const res = await fetch(`${env.SUPABASE_URL.replace(/\/+$/, "")}/rest/v1/rpc/${fn}`, {
    method: "POST", headers, body: JSON.stringify(args),
  });
  if (!res.ok) {
    console.error(`rpc ${fn} -> HTTP ${res.status}`);
    throw new ApiError(500, "internal_error", "Something went wrong. Please try again.");
  }
  return res.status === 204 ? null : res.json();
}

async function customerConfig(env, keyHash) {
  const hit = configCache.get(keyHash);
  if (hit && Date.now() - hit.at < CONFIG_TTL_MS) return hit.cfg;
  const cfg = await rpc(env, "gateway_config", { p_key_hash: keyHash });
  configCache.set(keyHash, { at: Date.now(), cfg });
  return cfg;
}

// ---------------------------------------------------------------- input

function intParam(p, name, min = 1, max = 2_147_483_647) {
  const raw = p.get(name);
  if (raw === null || !/^[0-9]{1,10}$/.test(raw)) throw new ApiError(400, "bad_request", `Missing or invalid ${name}.`);
  const n = Number(raw);
  if (n < min || n > max) throw new ApiError(400, "bad_request", `Invalid ${name}.`);
  return n;
}

// Turns a request into { endpoint, kind, run(cfg) } after validating it. Nothing is counted for bad input.
async function plan(req, url) {
  const path = url.pathname.replace(/^\/+|\/+$/g, "");
  const p = url.searchParams;
  if (req.method === "GET" && path.startsWith("ymm/")) {
    let q;
    if (path === "ymm/makes") q = "";
    else if (path === "ymm/models") q = `make=${intParam(p, "make")}`;
    else if (path === "ymm/years") q = `make=${intParam(p, "make")}&model=${intParam(p, "model")}`;
    else if (path === "ymm/engines") q = `make=${intParam(p, "make")}&model=${intParam(p, "model")}&year=${intParam(p, "year", 1900, 2100)}`;
    else throw new ApiError(404, "not_found", "Not found.");
    return { endpoint: `/${path}`, kind: "api", backend: { path: `/${path}${q ? "?" + q : ""}` }, test: () => testYmm(path, p) };
  }
  if (req.method === "POST" && path === "articles") {
    let body;
    try { body = await req.json(); } catch { throw new ApiError(400, "bad_request", "Invalid JSON body."); }
    const ktype = Number(body?.ktype);
    if (!Number.isInteger(ktype) || ktype < 1) throw new ApiError(400, "bad_request", "Missing or invalid ktype.");
    const asked = Array.isArray(body?.brands) ? body.brands.filter((b) => typeof b === "string" && b.trim()).map((b) => b.trim()) : null;
    return {
      endpoint: "/articles", kind: "api", ktype, asked,
      backend: { path: "/articles", method: "POST" }, // body is built per customer from allowed brands
      test: (brands) => testArticles(ktype, brands),
    };
  }
  if (req.method === "GET" && path === "vin") {
    const vin = (p.get("vin") ?? "").trim().toUpperCase();
    if (!/^[A-HJ-NPR-Z0-9]{17}$/.test(vin)) throw new ApiError(400, "bad_request", "Please enter a valid 17-character VIN.");
    return { endpoint: "/vin", kind: "vin", backend: { path: `/vin?vin=${vin}` }, test: () => testVin(vin) };
  }
  throw new ApiError(404, "not_found", "Not found.");
}

// ---------------------------------------------------------------- backend (TecDoc connection)

async function backend(env, path, init = {}) {
  if (!env.BACKEND_URL) throw UNAVAILABLE();
  let res;
  try {
    res = await fetch(`${env.BACKEND_URL.replace(/\/+$/, "")}${path}`, {
      method: init.method ?? "GET",
      headers: {
        ...(env.BACKEND_KEY ? { "X-Bitsy-Key": env.BACKEND_KEY } : {}),
        ...(env.CF_ACCESS_CLIENT_ID && env.CF_ACCESS_CLIENT_SECRET
          ? { "CF-Access-Client-Id": env.CF_ACCESS_CLIENT_ID, "CF-Access-Client-Secret": env.CF_ACCESS_CLIENT_SECRET } : {}),
        ...(init.body ? { "Content-Type": "application/json" } : {}),
      },
      body: init.body ? JSON.stringify(init.body) : undefined,
      redirect: "manual",
      signal: AbortSignal.timeout(BACKEND_TIMEOUT_MS),
    });
  } catch { throw UNAVAILABLE(); }
  if (res.status === 404) throw new ApiError(404, "not_found", "We couldn't find that vehicle.");
  if (!res.ok) { console.error(`backend ${path.split("?")[0]} -> HTTP ${res.status}`); throw UNAVAILABLE(); }
  try { return await res.json(); } catch { throw UNAVAILABLE(); } // in memory only, never stored
}

// ---------------------------------------------------------------- test mode (sample vehicles, same as CentParts)

const T_MAKES = [{ id: 36, name: "FORD" }, { id: 111, name: "TOYOTA" }, { id: 121, name: "VW" }];
const T_MODELS = {
  121: [{ id: 1025, name: "GOLF VI (5K1)", from: 2008, to: 2013 }, { id: 5003, name: "POLO (6R1, 6C1)", from: 2009, to: 2017 }],
  111: [{ id: 4807, name: "HILUX VII Pickup (_N1_)", from: 2005, to: 2015 }],
  36: [{ id: 7202, name: "RANGER (TKE)", from: 2011, to: 2019 }],
};
const T_ENGINES = {
  1025: [{ ktype: 27381, label: "1.4 TSI · 90 kW · CAXA" }, { ktype: 27384, label: "1.6 TDI · 77 kW · CAYC" }],
  5003: [{ ktype: 30148, label: "1.4 · 63 kW · CGGB" }, { ktype: 30152, label: "1.6 TDI · 66 kW · CAYB" }],
  4807: [{ ktype: 19101, label: "2.5 D-4D · 75 kW · 2KD-FTV" }, { ktype: 19102, label: "3.0 D-4D · 120 kW · 1KD-FTV" }],
  7202: [{ ktype: 27650, label: "2.2 TDCi · 110 kW · QJ2R" }, { ktype: 27651, label: "3.2 TDCi · 147 kW · SA2W" }],
};
function tModel(make, model) {
  const m = (T_MODELS[make] ?? []).find((x) => x.id === model);
  if (!m) throw new ApiError(404, "not_found", "We couldn't find that vehicle.");
  return m;
}
function testYmm(path, p) {
  if (path === "ymm/makes") return T_MAKES;
  const make = intParam(p, "make");
  if (path === "ymm/models") return (T_MODELS[make] ?? []).map(({ id, name }) => ({ id, name }));
  const m = tModel(make, intParam(p, "model"));
  if (path === "ymm/years") return Array.from({ length: m.to - m.from + 1 }, (_, i) => m.from + i);
  const year = intParam(p, "year", 1900, 2100);
  return year < m.from || year > m.to ? [] : (T_ENGINES[m.id] ?? []);
}
function testArticles(ktype, brands) {
  if (!Object.values(T_ENGINES).flat().some((e) => e.ktype === ktype)) throw new ApiError(404, "not_found", "We couldn't find that vehicle.");
  return brands.slice(0, 12).flatMap((b, i) => [1, 2].map((n) => ({ part_number: `TEST-${ktype}-${i + 1}${n}`, brand: b })));
}
function testVin(vin) {
  return { vin, vehicles: [{ make: "VW", model: "GOLF VI (5K1)", year: 2012, ktype: 27384, label: "1.6 TDI · 77 kW · CAYC" }] };
}

// ---------------------------------------------------------------- main

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    try {
      if (!env.SUPABASE_URL || !env.SUPABASE_SECRET_KEY) throw UNAVAILABLE();
      if (req.method === "GET" && url.pathname.replace(/\/+$/, "") === "/health") {
        let tecdoc = "not_live";
        if (env.BACKEND_URL) {
          try { const h = await backend(env, "/health"); tecdoc = h?.tecdoc === "live" ? "live" : "down"; } catch { tecdoc = "down"; }
        }
        return json({ status: "ok", tecdoc });
      }

      const key = (req.headers.get("X-Bitsy-Key") ?? "").trim();
      if (!key) throw new ApiError(401, "missing_key", "Send your API key in the X-Bitsy-Key header.");
      const keyHash = await sha256Hex(key);

      const job = await plan(req, url);                     // validate first: bad input is never counted
      const cfg = await customerConfig(env, keyHash);
      if (!cfg) throw new ApiError(401, "invalid_key", "This API key is not valid.");
      if (!["active", "trial"].includes(cfg.status)) throw new ApiError(403, "customer_" + cfg.status, "This account is not active.");

      let brands = null;
      if (job.endpoint === "/articles") {
        const allowed = cfg.brands ?? [];
        const allowedSet = new Map(allowed.map((b) => [b.toLowerCase(), b]));
        brands = job.asked ? job.asked.map((b) => allowedSet.get(b.toLowerCase())).filter(Boolean) : allowed;
        if (brands.length === 0) throw new ApiError(403, "brand_not_allowed", "None of the requested brands are in your package.");
      }

      // Count the call (refunded later if it fails)
      const rec = await rpc(env, "record_call", {
        p_key_hash: keyHash, p_endpoint: job.endpoint, p_kind: job.kind, p_brand: null,
        p_request_id: req.headers.get("cf-ray") ?? crypto.randomUUID(),
      });
      if (!rec?.allowed) {
        const map = { allowance_reached: [429, "Your allowance for this billing cycle has been used."],
                      invalid_key: [401, "This API key is not valid."] };
        const [st, msg] = map[rec?.reason] ?? [403, "This request is not allowed."];
        throw new ApiError(st, rec?.reason ?? "not_allowed", msg);
      }

      const started = Date.now();
      let status = 200, errMsg = null, body;
      try {
        if (cfg.test_mode) body = job.test(brands);
        else if (job.endpoint === "/articles") body = await backend(env, "/articles", { method: "POST", body: { ktype: job.ktype, brands } });
        else body = await backend(env, job.backend.path);
      } catch (e) {
        status = e instanceof ApiError ? e.status : 500;
        errMsg = e instanceof ApiError ? e.code : "internal_error";
        ctx.waitUntil(rpc(env, "complete_call", { p_event_id: rec.event_id, p_occurred_at: rec.occurred_at, p_status: status,
                                                  p_latency_ms: Date.now() - started, p_error: errMsg }).catch(() => {}));
        throw e;
      }
      ctx.waitUntil(rpc(env, "complete_call", { p_event_id: rec.event_id, p_occurred_at: rec.occurred_at, p_status: status,
                                                p_latency_ms: Date.now() - started, p_error: null }).catch(() => {}));
      return json(body);
    } catch (e) {
      if (!(e instanceof ApiError)) console.error("error:", e instanceof Error ? e.message : "unknown");
      return errorResponse(e);
    }
  },
};
