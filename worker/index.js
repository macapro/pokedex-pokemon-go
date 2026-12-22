import { handleAdminKvRequest, handlePublicKvRequest } from "./admin-kv.js";

const json = (data, status = 200, extra = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...extra }
  });
// 포켓몬 폼 이름 한글 변환
function formNameKo(name) {
  const names = {
    "Normal": "기본폼",
    "normal": "기본폼",
    "Standard": "기본폼",
    "standard": "기본폼",
    "Alolan": "알로라폼",
    "Galarian": "가라르폼",
    "Hisuian": "히스이폼",
    "Paldean": "팔데아폼",
    "mega": "메가진화",
    "Mega": "메가진화",
    "mega_evolution": "메가진화",
    "primal": "원시회귀",
    "Primal": "원시회귀",
    "dynamax": "다이맥스",
    "Dynamax": "다이맥스",
    "gigantamax": "거다이맥스",
    "Gigantamax": "거다이맥스",
    "ancient_paradox": "패러독스(과거)",
    "future_paradox": "패러독스(미래)"
  };

  const value = String(name || "").trim();
  return names[value] || value;
}

function shouldImportGoLearnsetForm(pokemon, sourceForm) {
  const source = String(sourceForm || "").trim().toLowerCase();
  const defaultSource = !source || ["normal", "standard", "기본폼"].includes(source);
  const isMegaSource = /mega|primal|메가|원시/.test(source);
  const isGigantamaxSource = /gigantamax|거다이맥스/.test(source);
  const isDynamaxSource = /dynamax|다이맥스/.test(source) && !isGigantamaxSource;
  const pokemonForm = String(pokemon.form_name || "기본폼");
  const isMegaPokemon = /메가|원시/.test(pokemonForm);
  const isGigantamaxPokemon = /거다이맥스/.test(pokemonForm);
  const isDynamaxPokemon = /다이맥스/.test(pokemonForm) && !isGigantamaxPokemon;
  if (defaultSource) {
    return pokemonForm === "기본폼" || Number(pokemon.national_number) === 666;
  }
  if (isMegaSource) return isMegaPokemon;
  if (isGigantamaxSource) return isGigantamaxPokemon;
  if (isDynamaxSource) return isDynamaxPokemon;
  if (isMegaPokemon || isGigantamaxPokemon || isDynamaxPokemon) return false;
  return true;
}

function uniqueMoveNames(names) {
  const unique = new Map();
  for (const name of names) {
    const key = String(name || "").trim().toLowerCase();
    if (key && !unique.has(key)) unique.set(key, String(name).trim());
  }
  return [...unique.values()];
}
const VIVILLON_GO_MOVES = new Set([
  "struggle bug", "gust", "bug buzz", "aerial ace", "energy ball", "hurricane"
]);
async function saveImportProgress(
  env,
  task,
  generation,
  nextOffset,
  total,
  status = "running"
) {
  await env.DB.prepare(`
    INSERT INTO import_progress (
      task,
      generation,
      next_offset,
      total,
      status,
      updated_at
    )
    VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(task) DO UPDATE SET
      generation = excluded.generation,
      next_offset = excluded.next_offset,
      total = excluded.total,
      status = excluded.status,
      updated_at = CURRENT_TIMESTAMP
  `).bind(
    task,
    generation,
    nextOffset,
    total,
    status
  ).run();
}
const encoder = new TextEncoder();

function b64url(bytes) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function fromB64url(s) {
  s = s.replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  return Uint8Array.from(atob(s), c => c.charCodeAt(0));
}
async function hmac(secret, value) {
  const key = await crypto.subtle.importKey(
    "raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(value)));
}
async function makeSession(secret) {
  const payload = b64url(encoder.encode(JSON.stringify({ role: "admin", exp: Date.now() + 8 * 60 * 60 * 1000 })));
  return `${payload}.${b64url(await hmac(secret, payload))}`;
}
async function makeUserSession(secret, userId) {
  const payload = b64url(encoder.encode(JSON.stringify({ role: "user", uid: Number(userId), exp: Date.now() + 7 * 24 * 60 * 60 * 1000 })));
  return `${payload}.${b64url(await hmac(secret, payload))}`;
}
async function getUserId(request, secret) {
  const match = (request.headers.get("Cookie") || "").match(/(?:^|;\s*)__Host-pokedex_user=([^;]+)/);
  if (!match) return null;
  const parts = match[1].split(".");
  if (parts.length !== 2) return null;
  try {
    const expected = await hmac(secret, parts[0]);
    const actual = fromB64url(parts[1]);
    if (expected.length !== actual.length) return null;
    let diff = 0;
    for (let i = 0; i < expected.length; i++) diff |= expected[i] ^ actual[i];
    if (diff) return null;
    const payload = JSON.parse(new TextDecoder().decode(fromB64url(parts[0])));
    return payload.role === "user" && Number.isInteger(payload.uid) && payload.uid > 0 && payload.exp > Date.now() ? payload.uid : null;
  } catch { return null; }
}
async function authenticatedUserId(request, env) {
  if (!env.AUTH_SECRET || !env.DB) return null;
  return getUserId(request, env.AUTH_SECRET);
}
async function hashUserPassword(password, salt) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 600000 }, key, 256);
  return b64url(bits);
}
async function readJsonLimited(request, maxBytes) {
  if (!String(request.headers.get("Content-Type") || "").toLowerCase().includes("application/json")) throw new Error("json-required");
  const declaredLength = Number(request.headers.get("Content-Length") || 0);
  if (declaredLength > maxBytes) throw new Error("body-too-large");
  if (!request.body) throw new Error("body-empty");
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new Error("body-too-large");
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  const parsed = JSON.parse(new TextDecoder().decode(bytes));
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("json-invalid");
  return parsed;
}
async function accountRequestAllowed(request, env) {
  const ip = request.headers.get("CF-Connecting-IP");
  if (!env.ACCOUNT_RATE_LIMITER || !ip) return false;
  const result = await env.ACCOUNT_RATE_LIMITER.limit({ key: ip });
  return result.success;
}
function accountCookie(value, maxAge) {
  return `__Host-pokedex_user=${value}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${maxAge}`;
}
async function isAdmin(request, secret) {
  const cookie = request.headers.get("Cookie") || "";
  const match = cookie.match(/(?:^|;\s*)pokedex_admin=([^;]+)/);
  if (!match) return false;
  const token = match[1];
  const parts = token.split(".");
  if (parts.length !== 2) return false;
  const expected = await hmac(secret, parts[0]);
  const actual = fromB64url(parts[1]);
  if (expected.length !== actual.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected[i] ^ actual[i];
  if (diff !== 0) return false;
  try {
    const payload = JSON.parse(new TextDecoder().decode(fromB64url(parts[0])));
    return payload.role === "admin" && payload.exp > Date.now();
  } catch { return false; }
}
function cookie(value, maxAge) {
  return `pokedex_admin=${value}; HttpOnly; Secure; SameSite=None; Path=/; Max-Age=${maxAge}`;
}
function cleanString(v, max = 5000) {
  return String(v ?? "").trim().slice(0, max);
}
function validPokemon(body) {
  const number = Number(body.national_number);
  const name = cleanString(body.korean_name, 80);
  const slug = cleanString(body.slug, 100).toLowerCase();
  const englishName = cleanString(body.english_name, 100);
  const generation = body.generation === "" || body.generation == null
    ? null : Number(body.generation);
  const genderForm = cleanString(body.gender_form, 10);
  const allowedFormCategories = new Set([
    "other_forms", "costume", "mega", "terastal", "dynamax", "gigantamax",
    "gender_forms", "other_forms", "paradox_past", "paradox_future", "ultra_beast",
    "alola", "galar", "hisui", "paldea"
  ]);
  const formCategories = Array.isArray(body.form_categories)
    ? [...new Set(body.form_categories.map(category => cleanString(category, 30)))]
    : [];
  let rawFormName = cleanString(body.form_name, 100);
  const megaByIdentity = /^메가/.test(name) || /^mega\b/i.test(englishName) || /^mega[-_]/i.test(slug);
  const gigantamaxByIdentity = /^거다이맥스/.test(name) || /^gigantamax\b/i.test(englishName) || /^(gigantamax|gmax)[-_]/i.test(slug);
  if (megaByIdentity && (!rawFormName || /^(기본폼|normal|standard)$/i.test(rawFormName))) rawFormName = "메가진화";
  if (gigantamaxByIdentity && (!rawFormName || /^(기본폼|normal|standard)$/i.test(rawFormName))) rawFormName = "거다이맥스";
  const normalizedFormName = rawFormName.toLowerCase();
  if ((/(mega|mega_evolution|메가)/.test(normalizedFormName) || megaByIdentity) && !formCategories.includes("mega")) formCategories.push("mega");
  if (/(primal|원시회귀)/.test(normalizedFormName) && !formCategories.includes("mega")) formCategories.push("mega");
  if ((/(gigantamax|gmax|거다이맥스)/.test(normalizedFormName) || gigantamaxByIdentity) && !formCategories.includes("gigantamax")) formCategories.push("gigantamax");
  if (formCategories.some(category => !allowedFormCategories.has(category))) return null;
  if (genderForm && !formCategories.includes("gender_forms")) {
    formCategories.push("gender_forms");
  }

  if (
    !Number.isInteger(number) ||
    number < 1 ||
    number > 99999 ||
    (generation !== null && (!Number.isInteger(generation) || generation < 1 || generation > 9)) ||
    !["", "수컷", "암컷"].includes(genderForm) ||
    !name ||
    !/^[a-z0-9-]+$/.test(slug)
  ) return null;

  return {
    national_number: number,
    slug,
    korean_name: name,
    english_name: englishName,
    form_name: rawFormName,
    is_base_form: formCategories.some(category => ["gender_forms", "mega", "gigantamax"].includes(category)) || /mega|primal|메가|원시회귀|gigantamax|gmax|거다이맥스/i.test(rawFormName) ? 0 : (body.is_base_form ? 1 : 0),
    gender_form: genderForm,
    form_categories: formCategories,
    generation,
    region: cleanString(body.region, 80),
    image_url: cleanString(body.image_url, 1000),
    shiny_image_url: cleanString(body.shiny_image_url, 1000),
    type1: cleanString(body.type1, 30),
    type2: cleanString(body.type2, 30),
    description: cleanString(body.description, 5000),
    is_published: body.is_published ? 1 : 0,
    sort_order: Number(body.sort_order) || 0,
    rarity_category: cleanString(body.rarity_category, 30) || "일반",
    trade_status: cleanString(body.trade_status, 30) || "미설정"
  };
}

// 포켓몬 전국도감 데이터 가져오기
const TYPE_KO = {
  normal: "노말",
  fire: "불꽃",
  water: "물",
  electric: "전기",
  grass: "풀",
  ice: "얼음",
  fighting: "격투",
  poison: "독",
  ground: "땅",
  flying: "비행",
  psychic: "에스퍼",
  bug: "벌레",
  rock: "바위",
  ghost: "고스트",
  dragon: "드래곤",
  dark: "악",
  steel: "강철",
  fairy: "페어리"
};

const GENERATION_NUMBER = {
  "generation-i": 1,
  "generation-ii": 2,
  "generation-iii": 3,
  "generation-iv": 4,
  "generation-v": 5,
  "generation-vi": 6,
  "generation-vii": 7,
  "generation-viii": 8,
  "generation-ix": 9
};

const GENERATION_REGION = {
  1: "관동",
  2: "성도",
  3: "호연",
  4: "신오",
  5: "하나",
  6: "칼로스",
  7: "알로라",
  8: "가라르",
  9: "팔데아"
};

async function fetchPokeApi(url) {
  const key = String(url);
  const now = Date.now();
  const cached = pokeApiResponseCache.get(key);
  if (cached && cached.expiresAt > now) return cached.promise;
  if (cached) pokeApiResponseCache.delete(key);

  const promise = (async () => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(key, { signal: controller.signal });
      if (!response.ok) throw new Error("PokéAPI 요청 실패: " + response.status);
      return await response.json();
    } finally {
      clearTimeout(timeout);
    }
  })();

  // 같은 Worker 인스턴스에서 반복되는 PokeAPI 조회를 합치고 응답을 재사용합니다.
  pokeApiResponseCache.set(key, { expiresAt: now + 10 * 60 * 1000, promise });
  while (pokeApiResponseCache.size > 120) {
    pokeApiResponseCache.delete(pokeApiResponseCache.keys().next().value);
  }
  try {
    return await promise;
  } catch (error) {
    pokeApiResponseCache.delete(key);
    throw error;
  }
}
const pokeApiResponseCache = new Map();
let pogoLearnsetCache = { expiresAt: 0, promise: null };

async function fetchPogoLearnsetSource() {
  if (pogoLearnsetCache.promise && pogoLearnsetCache.expiresAt > Date.now()) {
    return pogoLearnsetCache.promise;
  }
  const promise = (async () => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(
        "https://pogoapi.net/api/v1/current_pokemon_moves.json",
        { signal: controller.signal }
      );
      if (!response.ok) throw new Error("PoGoAPI 포켓몬 기술 데이터를 가져오지 못했습니다.");
      const data = await response.json();
      if (!Array.isArray(data)) throw new Error("포켓몬 기술 데이터 형식이 올바르지 않습니다.");
      return data;
    } finally {
      clearTimeout(timeout);
    }
  })();
  pogoLearnsetCache = { expiresAt: Date.now() + 5 * 60 * 1000, promise };
  try {
    return await promise;
  } catch (error) {
    pogoLearnsetCache = { expiresAt: 0, promise: null };
    throw error;
  }
}

async function fetchPokemonImportItem(id) {
  const species = await fetchPokeApi(
    `https://pokeapi.co/api/v2/pokemon-species/${id}/`
  );

  const koreanName =
    species.names?.find(n => n.language.name === "ko")?.name || "";

  const englishName = species.name;

  const defaultVariety = species.varieties?.find(v => v.is_default);
  if (!defaultVariety?.pokemon?.url) {
    throw new Error(` 포켓몬 정보를 찾을 수 없습니다: ${id}`);
  }

  const pokemon = await fetchPokeApi(defaultVariety.pokemon.url);

  const types = (pokemon.types || [])
    .sort((a, b) => a.slot - b.slot)
    .map(t => TYPE_KO[t.type.name] || t.type.name);

  const generation = GENERATION_NUMBER[species.generation?.name] || null;

  const imageUrl =
    pokemon.sprites?.other?.["official-artwork"]?.front_default ||
    pokemon.sprites?.front_default ||
    "";

  return {
    national_number: species.id,
    slug: species.name,
    korean_name: koreanName || englishName,
    english_name: englishName,
    form_name: "",
    generation,
    region: GENERATION_REGION[generation] || "",
    image_url: imageUrl,
    type1: types[0] || "",
    type2: types[1] || "",
    description: "",
    is_published: 1,
    sort_order: species.id
  };
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const allowed = env.SITE_ORIGIN || "";
    const cors = {
      ...(origin && origin === allowed ? { "Access-Control-Allow-Origin": allowed } : {}),
      "Access-Control-Allow-Credentials": "true",
      "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Vary": "Origin",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store"
    };
    if (origin && origin !== allowed) return json({ error: "허용되지 않은 출처입니다." }, 403, cors);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    const url = new URL(request.url);
    const path = url.pathname;

    try {
      if (path === "/api/health" && request.method === "GET") {
        let d1Online = false;
        try {
          if (env.DB) {
            await env.DB.prepare("SELECT 1 AS ok").first();
            d1Online = true;
          }
        } catch { /* D1 오류는 연결 상태로만 표시하고 사이트 응답은 유지합니다. */ }
        return json({ ok: true, service: "pokedex-pokemon-go-api", d1: d1Online ? "online" : "offline" }, 200, {
          ...cors,
          "Cache-Control": "no-store"
        });
      }

      if (path === "/api/account/register" && request.method === "POST") {
        if (!allowed || origin !== allowed) return json({ error: "허용되지 않은 출처입니다." }, 403, cors);
        if (!env.DB || !env.AUTH_SECRET || !env.ACCOUNT_RATE_LIMITER) return json({ error: "계정 서비스를 사용할 수 없습니다." }, 503, cors);
        if (!(await accountRequestAllowed(request, env))) return json({ error: "계정 요청이 많습니다. 잠시 후 다시 시도해 주세요." }, 429, cors);
        let body;
        try { body = await readJsonLimited(request, 16384); }
        catch (error) { return json({ error: error.message === "body-too-large" ? "요청이 너무 큽니다." : "요청 형식이 올바르지 않습니다." }, error.message === "body-too-large" ? 413 : 400, cors); }
        const username = cleanString(body.username, 24);
        const password = String(body.password || "");
        if (body.privacy_consent !== true) return json({ error: "계정 개인정보 처리에 동의해 주세요." }, 400, cors);
        if (!/^[a-zA-Z0-9_]{3,24}$/.test(username) || password.length < 10 || password.length > 128) {
          return json({ error: "아이디는 영문·숫자·밑줄 3~24자, 비밀번호는 10~128자로 입력해 주세요." }, 400, cors);
        }
        const salt = crypto.getRandomValues(new Uint8Array(16));
        const passwordHash = await hashUserPassword(password, salt);
        try {
          const result = await env.DB.prepare("INSERT INTO user_accounts (username, password_salt, password_hash, privacy_consent_at, privacy_policy_version) VALUES (?, ?, ?, ?, ?)")
            .bind(username, b64url(salt), passwordHash, new Date().toISOString(), "2026-12-21").run();
          const userId = Number(result.meta?.last_row_id);
          const token = await makeUserSession(env.AUTH_SECRET, userId);
          return json({ ok: true, username }, 201, { ...cors, "Set-Cookie": accountCookie(token, 7 * 24 * 60 * 60) });
        } catch (error) {
          if (/unique|constraint/i.test(String(error.message || error))) return json({ error: "이미 사용 중인 아이디입니다." }, 409, cors);
          throw error;
        }
      }

      if (path === "/api/account/login" && request.method === "POST") {
        if (!allowed || origin !== allowed) return json({ error: "허용되지 않은 출처입니다." }, 403, cors);
        if (!env.DB || !env.AUTH_SECRET || !env.ACCOUNT_RATE_LIMITER) return json({ error: "계정 서비스를 사용할 수 없습니다." }, 503, cors);
        if (!(await accountRequestAllowed(request, env))) return json({ error: "계정 요청이 많습니다. 잠시 후 다시 시도해 주세요." }, 429, cors);
        let body;
        try { body = await readJsonLimited(request, 16384); }
        catch (error) { return json({ error: error.message === "body-too-large" ? "요청이 너무 큽니다." : "요청 형식이 올바르지 않습니다." }, error.message === "body-too-large" ? 413 : 400, cors); }
        const username = cleanString(body.username, 24);
        const password = String(body.password || "");
        const account = await env.DB.prepare("SELECT id, username, password_salt, password_hash, failed_attempts, failed_window, locked_until FROM user_accounts WHERE username = ? COLLATE NOCASE")
          .bind(username).first();
        if (account && Number(account.locked_until || 0) > Date.now()) return json({ error: "로그인 시도가 많습니다. 잠시 후 다시 시도해 주세요." }, 429, cors);
        const salt = account ? fromB64url(account.password_salt) : new Uint8Array(16);
        const supplied = await hashUserPassword(password.slice(0, 128), salt);
        const expected = String(account?.password_hash || "");
        let diff = supplied.length ^ expected.length;
        for (let i = 0; i < Math.max(supplied.length, expected.length); i++) diff |= (supplied.charCodeAt(i) || 0) ^ (expected.charCodeAt(i) || 0);
        if (!account || diff) {
          if (account) {
            const now = Date.now();
            const withinWindow = now - Number(account.failed_window || 0) < 10 * 60 * 1000;
            const attempts = withinWindow ? Number(account.failed_attempts || 0) + 1 : 1;
            const windowStart = withinWindow ? Number(account.failed_window) : now;
            const lockedUntil = attempts >= 5 ? now + 15 * 60 * 1000 : Number(account.locked_until || 0);
            await env.DB.prepare("UPDATE user_accounts SET failed_attempts = ?, failed_window = ?, locked_until = ? WHERE id = ?")
              .bind(attempts, windowStart, lockedUntil, Number(account.id)).run();
            if (lockedUntil > now) return json({ error: "로그인 시도가 많습니다. 15분 후 다시 시도해 주세요." }, 429, cors);
          }
          return json({ error: "아이디 또는 비밀번호가 올바르지 않습니다." }, 401, cors);
        }
        await env.DB.prepare("UPDATE user_accounts SET failed_attempts = 0, failed_window = 0, locked_until = 0 WHERE id = ?").bind(Number(account.id)).run();
        const token = await makeUserSession(env.AUTH_SECRET, Number(account.id));
        return json({ ok: true, username: account.username }, 200, { ...cors, "Set-Cookie": accountCookie(token, 7 * 24 * 60 * 60) });
      }

      if (path === "/api/account/delete" && request.method === "POST") {
        if (!allowed || origin !== allowed) return json({ error: "허용되지 않은 출처입니다." }, 403, cors);
        const userId = await authenticatedUserId(request, env);
        if (!userId) return json({ error: "로그인해 주세요." }, 401, cors);
        let body;
        try { body = await readJsonLimited(request, 16384); }
        catch (error) { return json({ error: error.message === "body-too-large" ? "요청이 너무 큽니다." : "요청 형식이 올바르지 않습니다." }, error.message === "body-too-large" ? 413 : 400, cors); }
        const account = await env.DB.prepare("SELECT password_salt, password_hash FROM user_accounts WHERE id = ?").bind(userId).first();
        if (!account) return json({ error: "계정을 확인할 수 없습니다." }, 404, cors);
        const supplied = await hashUserPassword(String(body.password || "").slice(0, 128), fromB64url(account.password_salt));
        const expected = String(account.password_hash || "");
        let diff = supplied.length ^ expected.length;
        for (let i = 0; i < Math.max(supplied.length, expected.length); i++) diff |= (supplied.charCodeAt(i) || 0) ^ (expected.charCodeAt(i) || 0);
        if (diff) return json({ error: "비밀번호가 올바르지 않습니다." }, 401, cors);
        await env.DB.prepare("DELETE FROM user_accounts WHERE id = ?").bind(userId).run();
        return json({ ok: true }, 200, { ...cors, "Set-Cookie": accountCookie("", 0) });
      }

      if (path === "/api/account/logout" && request.method === "POST") {
        if (!allowed || origin !== allowed) return json({ error: "허용되지 않은 출처입니다." }, 403, cors);
        return json({ ok: true }, 200, { ...cors, "Set-Cookie": accountCookie("", 0) });
      }

      if (path === "/api/account/me" && request.method === "GET") {
        const userId = await authenticatedUserId(request, env);
        if (!userId) return json({ authenticated: false }, 200, cors);
        const account = await env.DB.prepare("SELECT username FROM user_accounts WHERE id = ?").bind(userId).first();
        return json(account ? { authenticated: true, username: account.username } : { authenticated: false }, 200, cors);
      }

      if (path === "/api/account/owned" && request.method === "GET") {
        const userId = await authenticatedUserId(request, env);
        if (!userId) return json({ error: "로그인해 주세요." }, 401, cors);
        const rows = await env.DB.prepare("SELECT pokemon_id FROM user_owned_pokemon WHERE user_id = ? ORDER BY pokemon_id").bind(userId).all();
        return json({ pokemon_ids: (rows.results || []).map(row => Number(row.pokemon_id)) }, 200, cors);
      }

      if (path === "/api/account/owned" && request.method === "PUT") {
        if (!allowed || origin !== allowed) return json({ error: "허용되지 않은 출처입니다." }, 403, cors);
        const userId = await authenticatedUserId(request, env);
        if (!userId) return json({ error: "로그인해 주세요." }, 401, cors);
        if (!env.ACCOUNT_RATE_LIMITER || !(await accountRequestAllowed(request, env))) return json({ error: "계정 요청이 많습니다. 잠시 후 다시 시도해 주세요." }, 429, cors);
        let body;
        try { body = await readJsonLimited(request, 262144); }
        catch (error) { return json({ error: error.message === "body-too-large" ? "요청이 너무 큽니다." : "요청 형식이 올바르지 않습니다." }, error.message === "body-too-large" ? 413 : 400, cors); }
        if (!Array.isArray(body.pokemon_ids) || body.pokemon_ids.length > 20000 || body.pokemon_ids.some(id => !Number.isInteger(Number(id)) || Number(id) < 1)) {
          return json({ error: "보유 포켓몬 목록이 올바르지 않습니다." }, 400, cors);
        }
        const pokemonIds = [...new Set(body.pokemon_ids.map(Number))];
        if (pokemonIds.length) {
          const valid = await env.DB.prepare("SELECT COUNT(*) AS count FROM pokemon p JOIN json_each(?) requested ON p.id = CAST(requested.value AS INTEGER) WHERE p.is_published = 1")
            .bind(JSON.stringify(pokemonIds)).first();
          if (Number(valid?.count) !== pokemonIds.length) return json({ error: "도감에 공개된 포켓몬만 등록할 수 있습니다." }, 400, cors);
        }
        const currentRows = await env.DB.prepare("SELECT pokemon_id FROM user_owned_pokemon WHERE user_id = ?").bind(userId).all();
        const currentIds = new Set((currentRows.results || []).map(row => Number(row.pokemon_id)));
        const targetIds = new Set(pokemonIds);
        let partial = false;
        try {
          await env.DB.prepare("DELETE FROM user_owned_pokemon WHERE user_id = ? AND pokemon_id NOT IN (SELECT CAST(value AS INTEGER) FROM json_each(?))")
            .bind(userId, JSON.stringify(pokemonIds)).run();
        } catch {
          partial = true;
        }
        const additions = pokemonIds.filter(id => !currentIds.has(id));
        if (!partial) {
          for (let offset = 0; offset < additions.length; offset += 50) {
            const chunk = additions.slice(offset, offset + 50);
            try {
              await env.DB.batch(chunk.map(id => env.DB.prepare("INSERT OR IGNORE INTO user_owned_pokemon (user_id, pokemon_id) VALUES (?, ?)").bind(userId, id)));
            } catch {
              partial = true;
              break;
            }
          }
        }
        const savedRows = await env.DB.prepare("SELECT pokemon_id FROM user_owned_pokemon WHERE user_id = ? ORDER BY pokemon_id").bind(userId).all();
        const savedIds = (savedRows.results || []).map(row => Number(row.pokemon_id));
        const saved = new Set(savedIds);
        const unsavedIds = pokemonIds.filter(id => !saved.has(id));
        const notRemovedIds = savedIds.filter(id => !targetIds.has(id));
        return json({ ok: true, pokemon_ids: savedIds, unsaved_ids: unsavedIds, not_removed_ids: notRemovedIds, partial: partial || unsavedIds.length > 0 || notRemovedIds.length > 0 }, 200, cors);
      }

      if (path === "/api/admin/login" && request.method === "POST") {
        // Require the first-party site origin and rate-limit password attempts.
        if (!allowed || origin !== allowed) return json({ error: "허용되지 않은 출처입니다." }, 403, cors);
        if (!env.ADMIN_PASSWORD || !env.AUTH_SECRET) return json({ error: "서버 관리자 비밀값이 설정되지 않았습니다." }, 503, cors);
        if (!env.ACCOUNT_RATE_LIMITER || !(await accountRequestAllowed(request, env))) {
          return json({ error: "로그인 요청이 많습니다. 잠시 후 다시 시도해 주세요." }, 429, cors);
        }
        const supplied = encoder.encode(String(body.password || ""));
        const expected = encoder.encode(env.ADMIN_PASSWORD);
        let diff = supplied.length ^ expected.length;
        const n = Math.max(supplied.length, expected.length);
        for (let i = 0; i < n; i++) diff |= (supplied[i] || 0) ^ (expected[i] || 0);
        if (diff !== 0) return json({ error: "비밀번호가 올바르지 않습니다." }, 401, cors);
        const token = await makeSession(env.AUTH_SECRET);
        return json({ ok: true }, 200, { ...cors, "Set-Cookie": cookie(token, 8 * 60 * 60) });
      }

      if (path === "/api/admin/logout" && request.method === "POST") {
        return json({ ok: true }, 200, { ...cors, "Set-Cookie": cookie("", 0) });
      }

      const admin = await isAdmin(request, env.AUTH_SECRET || "");
      if (env.POKEDEX_ADMIN) {
        const publicResponse = await handlePublicKvRequest(env, url, path, cors, json);
        if (publicResponse) return publicResponse;
        if (path.startsWith("/api/admin/") && !["/api/admin/login", "/api/admin/logout", "/api/admin/me"].includes(path)) {
          if (!admin) return json({ error: "관리자 로그인이 필요합니다." }, 401, cors);
          const adminResponse = await handleAdminKvRequest(request, env, url, path, cors, json, cleanString, validPokemon, fetchPokeApi, fetchPogoLearnsetSource, formNameKo);
          if (adminResponse) return adminResponse;
        }
      }
      if (path === "/api/pokemon" && request.method === "GET") {
        const q = cleanString(url.searchParams.get("q"), 100);
        const type = cleanString(url.searchParams.get("type"), 30);
        const category = cleanString(url.searchParams.get("category"), 30);
        const generation = cleanString(url.searchParams.get("generation"), 2);
        const formCategory = cleanString(url.searchParams.get("form_category"), 30);
        let sql = "SELECT * FROM pokemon WHERE is_published = 1";
        const args = [];
        if (q) { sql += " AND (korean_name LIKE ? OR english_name LIKE ? OR CAST(national_number AS TEXT) LIKE ?)"; args.push(`%${q}%`,`%${q}%`,`%${q}%`); }
       if (type) {
  sql += " AND (type1 = ? OR type2 = ?)";
  args.push(type, type);
}
if (/^[1-9]$/.test(generation)) {
  sql += " AND generation = ?";
  args.push(Number(generation));
}
const showAllZygardeForms = /지가르데|zygarde/i.test(q);
if (!formCategory && !showAllZygardeForms) {
  sql += ` AND is_base_form = 1
    AND lower(form_name) NOT LIKE '%mega%'
    AND lower(form_name) NOT LIKE '%primal%'
    AND lower(form_name) NOT LIKE '%gigantamax%'
    AND lower(form_name) NOT LIKE '%gmax%'
    AND form_name NOT LIKE '메가%'
    AND form_name NOT LIKE '원시회귀%'
    AND form_name NOT LIKE '거다이맥스%'
    AND NOT EXISTS (
      SELECT 1 FROM pokemon_form_categories fc
      WHERE fc.pokemon_id = pokemon.id AND fc.category IN ('gender_forms', 'mega', 'gigantamax')
    )`;
}

if (category === "legendary") {
  sql += " AND rarity_category = '전설'";
}

if (category === "mythical") {
  sql += " AND rarity_category = '환상'";

}

if (category === "mega") {
  sql += ` AND (
    form_name LIKE '메가%'
    OR form_name LIKE '원시회귀%'
    OR lower(form_name) LIKE '%mega%'
    OR lower(form_name) LIKE '%primal%'
    OR EXISTS (SELECT 1 FROM pokemon_form_categories fc WHERE fc.pokemon_id = pokemon.id AND fc.category = 'mega')
  )`;
}

if (category === "paradox_past") {
  sql += " AND form_name = '패러독스(과거)'";
}

if (category === "paradox_future") {
  sql += " AND form_name = '패러독스(미래)'";
}

if (category === "terastal") {
  sql += " AND form_name = '테라스탈'";
}

if (category === "dynamax") {
  sql += " AND form_name = '다이맥스'";
}

if (category === "gigantamax") {
  sql += ` AND (
    form_name LIKE '거다이맥스%'
    OR lower(form_name) LIKE '%gigantamax%'
    OR lower(form_name) LIKE '%gmax%'
    OR EXISTS (SELECT 1 FROM pokemon_form_categories fc WHERE fc.pokemon_id = pokemon.id AND fc.category = 'gigantamax')
  )`;
}

if (category === "form_change") {
  sql += " AND form_name = '폼체인지'";
}

if (category === "alola") {
  sql += " AND form_name = '리전폼(알로라)'";
}

if (category === "galar") {
  sql += " AND form_name = '리전폼(가라르)'";
}

if (category === "hisui") {
  sql += " AND form_name = '리전폼(히스이)'";
}

if (category === "paldea") {
  sql += " AND form_name = '리전폼(팔데아)'";
}

const formCategoryNames = {
  mega: "메가진화",
  terastal: "테라스탈",
  dynamax: "다이맥스",
  gigantamax: "거다이맥스",
  form_change: "폼체인지",
  paradox_past: "패러독스(과거)",
  paradox_future: "패러독스(미래)",
  ultra_beast: "울트라비스트",
  alola: "리전폼(알로라)",
  galar: "리전폼(가라르)",
  hisui: "리전폼(히스이)",
  paldea: "리전폼(팔데아)"
};
if (formCategory === "gender_forms") {
  sql += ` AND (
    gender_form IN ('수컷', '암컷')
    OR EXISTS (
      SELECT 1 FROM pokemon_form_categories fc
      WHERE fc.pokemon_id = pokemon.id AND fc.category = 'gender_forms'
    )
  )`;
} else if (formCategory === "gigantamax") {
  sql += ` AND (
    form_name LIKE '거다이맥스%'
    OR lower(form_name) LIKE '%gigantamax%'
    OR lower(form_name) LIKE '%gmax%'
    OR EXISTS (
      SELECT 1 FROM pokemon_form_categories fc
      WHERE fc.pokemon_id = pokemon.id AND fc.category = 'gigantamax'
    )
    OR (
      is_base_form = 1
      AND EXISTS (
        SELECT 1 FROM pokemon gmax
        WHERE gmax.national_number = pokemon.national_number
          AND gmax.is_published = 1
          AND (gmax.form_name = '거다이맥스' OR EXISTS (
            SELECT 1 FROM pokemon_form_categories fc
            WHERE fc.pokemon_id = gmax.id AND fc.category = 'gigantamax'
          ))
      )
    )
  )`;
} else if (formCategoryNames[formCategory]) {
  if (formCategory === "mega") {
    sql += ` AND (
      EXISTS (
        SELECT 1 FROM pokemon_form_categories fc
        WHERE fc.pokemon_id = pokemon.id AND fc.category = 'mega'
      )
      OR form_name LIKE '메가%'
      OR form_name LIKE '원시회귀%'
      OR lower(form_name) LIKE '%mega%'
      OR lower(form_name) LIKE '%primal%'
    )`;
  } else {
    sql += ` AND (
      EXISTS (
        SELECT 1 FROM pokemon_form_categories fc
        WHERE fc.pokemon_id = pokemon.id AND fc.category = ?
      )
      OR form_name = ?
    )`;
    args.push(formCategory, formCategoryNames[formCategory]);
  }
}
if (formCategory === "costume") {
  sql += ` AND (
    EXISTS (
      SELECT 1 FROM pokemon_form_categories fc
      WHERE fc.pokemon_id = pokemon.id AND fc.category = 'costume'
    )
    OR
    EXISTS (
      SELECT 1 FROM pokemon_costumes c
      WHERE c.pokemon_id = pokemon.id AND c.is_published = 1
    )
    OR form_name IN ('Fall_2019', 'Winter_2020', 'Wildarea_2025', 'Gofest_2025_train_conductor')
  )`;
}
if (formCategory === "other_forms" || formCategory === "form_change") {
  sql += ` AND (
    EXISTS (
      SELECT 1 FROM pokemon_form_categories fc
      WHERE fc.pokemon_id = pokemon.id AND fc.category = 'other_forms'
    )
    OR (
      NOT EXISTS (
        SELECT 1 FROM pokemon_form_categories fc
        WHERE fc.pokemon_id = pokemon.id
      )
      AND (
        (national_number = 773 AND form_name = '기본폼')
        OR form_name IS NULL
        OR form_name = ''
        OR form_name NOT IN (
          '기본폼', '메가진화', '원시회귀', '테라스탈', '다이맥스', '거다이맥스',
          '울트라비스트', '패러독스(과거)', '패러독스(미래)',
          '리전폼(알로라)', '리전폼(가라르)',
          '리전폼(히스이)', '리전폼(팔데아)',
          'Fall_2019', 'Winter_2020', 'Wildarea_2025',
          'Gofest_2025_train_conductor'
        )
      )
      AND NOT EXISTS (
        SELECT 1 FROM pokemon_costumes c
        WHERE c.pokemon_id = pokemon.id AND c.is_published = 1
      )
    )
  )`;
}
sql += " ORDER BY national_number, sort_order, id";
        
        const result = await env.DB.prepare(sql).bind(...args).all();
        return json({ items: result.results || [] }, 200, {
          ...cors,
          "Cache-Control": "no-store"
        });
      }
            // 공개 포켓몬 GO 능력치 조회
      if (path === "/api/pokemon/go-stats" && request.method === "GET") {
        const result = await env.DB.prepare(`
          SELECT
            s.*,
            p.national_number,
            p.slug,
            p.korean_name,
            p.english_name,
            p.image_url,
            p.type1,
            p.type2
          FROM pokemon_go_stats s
          JOIN pokemon p ON p.id = s.pokemon_id
          WHERE p.is_published = 1
          ORDER BY p.national_number
        `).all();

        return json({ items: result.results || [] }, 200, cors);
      }
            // 공개 포켓몬 GO 기술 조회
      if (path === "/api/pokemon/go-moves" && request.method === "GET") {
        const result = await env.DB.prepare(`
          SELECT *
          FROM pokemon_go_moves
          ORDER BY move_type, name_ko
        `).all();

        return json({ items: result.results || [] }, 200, cors);
      }

      // 공개 포켓몬 GO 추천 기술 조회
      if (path === "/api/pokemon/go-recommendations" && request.method === "GET") {
        const pokemonId = url.searchParams.get("pokemon_id");
        const battleMode = cleanString(url.searchParams.get("battle_mode"), 30);

        let sql = `
          SELECT
            r.*,
            p.national_number,
            p.korean_name,
            p.english_name,
            m.name_ko AS move_name_ko,
            m.name_en AS move_name_en,
            m.move_type,
            m.category AS move_category,
            m.power,
            m.energy
          FROM pokemon_go_recommendations r
          JOIN pokemon p ON p.id = r.pokemon_id
          JOIN pokemon_go_moves m ON m.id = r.move_id
          WHERE p.is_published = 1
        `;

        const args = [];

        if (pokemonId !== null) {
          const id = Number(pokemonId);
          if (!Number.isInteger(id) || id < 1) {
            return json({ error: "포켓몬 ID가 올바르지 않습니다." }, 400, cors);
          }
          sql += " AND r.pokemon_id = ?";
          args.push(id);
        }

        if (battleMode) {
          sql += " AND r.battle_mode = ?";
          args.push(battleMode);
        }

        sql += " ORDER BY p.national_number, r.recommendation_order";

        const result = await env.DB.prepare(sql).bind(...args).all();

        return json({ items: result.results || [] }, 200, cors);
      }
            // 공개 본가 기술 목록 조회
      if (path === "/api/pokemon/main-moves" && request.method === "GET") {
        const type = cleanString(url.searchParams.get("type"), 30);
        const category = cleanString(url.searchParams.get("category"), 30);
        const q = cleanString(url.searchParams.get("q"), 100);

        let sql = `
          SELECT *
          FROM main_series_moves
          WHERE 1=1
        `;

        const args = [];

        if (type) {
          sql += " AND move_type = ?";
          args.push(type);
        }

        if (category) {
          sql += " AND category = ?";
          args.push(category);
        }

        if (q) {
          sql += " AND (name_ko LIKE ? OR name_en LIKE ?)";
          args.push(`%${q}%`, `%${q}%`);
        }

        sql += " ORDER BY move_type, name_ko";

        const result = await env.DB.prepare(sql).bind(...args).all();

        return json({ items: result.results || [] }, 200, cors);
      }

      // 공개 포켓몬별 본가 기술 습득 정보 조회
      if (path === "/api/pokemon/main-learnsets" && request.method === "GET") {
        const pokemonId = url.searchParams.get("pokemon_id");
        const generation = url.searchParams.get("generation");
        const moveQuery = cleanString(url.searchParams.get("q"), 100);

        if (pokemonId !== null &&
            (!Number.isInteger(Number(pokemonId)) || Number(pokemonId) < 1)) {
          return json({ error: "포켓몬 ID가 올바르지 않습니다." }, 400, cors);
        }

        if (generation !== null &&
            (!Number.isInteger(Number(generation)) || Number(generation) < 1)) {
          return json({ error: "세대 값이 올바르지 않습니다." }, 400, cors);
        }

        let sql = `
          SELECT
            l.*,
            p.national_number,
            p.korean_name,
            p.english_name,
            m.name_ko AS move_name_ko,
            m.name_en AS move_name_en,
            m.move_type,
            m.category,
            m.power
          FROM pokemon_main_moves l
          JOIN pokemon p ON p.id = l.pokemon_id
          JOIN main_series_moves m ON m.id = l.move_id
          WHERE p.is_published = 1
        `;

        const args = [];

        if (pokemonId !== null) {
          sql += " AND l.pokemon_id = ?";
          args.push(Number(pokemonId));
        }

        if (generation !== null) {
          sql += " AND l.generation = ?";
          args.push(Number(generation));
        }

        if (moveQuery) {
          sql += " AND (m.name_ko LIKE ? OR m.name_en LIKE ?)";
          args.push(`%${moveQuery}%`, `%${moveQuery}%`);
        }

        sql += " ORDER BY p.national_number, l.generation, l.level LIMIT 5000";

        const result = await env.DB.prepare(sql).bind(...args).all();

        return json({ items: result.results || [] }, 200, cors);
      }
            // 공개 리전폼 및 특수폼 조회
      if (path === "/api/pokemon/forms" && request.method === "GET") {
        const pokemonId = url.searchParams.get("pokemon_id");
        const category = cleanString(url.searchParams.get("category"), 50);

        let sql = `
          SELECT f.*, p.national_number, p.korean_name, p.english_name
          FROM pokemon_forms f
          JOIN pokemon p ON p.id = f.pokemon_id
          WHERE p.is_published = 1
          AND f.is_published = 1
        `;

        const args = [];

        if (pokemonId !== null) {
          const id = Number(pokemonId);
          if (!Number.isInteger(id) || id < 1) {
            return json({ error: "포켓몬 ID가 올바르지 않습니다." }, 400, cors);
          }
          sql += " AND f.pokemon_id = ?";
          args.push(id);
        }

        if (category) {
          sql += " AND f.form_category = ?";
          args.push(category);
        }

        sql += " ORDER BY p.national_number, f.form_name";

        const result = await env.DB.prepare(sql).bind(...args).all();
        return json({ items: result.results || [] }, 200, cors);
      }
            // 공개 코스튬 포켓몬 조회
      if (path === "/api/pokemon/costumes" && request.method === "GET") {
        const pokemonId = url.searchParams.get("pokemon_id");
        const eventName = cleanString(url.searchParams.get("event"), 150);

        let sql = `
          SELECT c.*, p.national_number, p.korean_name, p.english_name
          FROM pokemon_costumes c
          JOIN pokemon p ON p.id = c.pokemon_id
          WHERE p.is_published = 1
          AND c.is_published = 1
        `;

        const args = [];

        if (pokemonId !== null) {
          const id = Number(pokemonId);
          if (!Number.isInteger(id) || id < 1) {
            return json({ error: "포켓몬 ID가 올바르지 않습니다." }, 400, cors);
          }
          sql += " AND c.pokemon_id = ?";
          args.push(id);
        }

        if (eventName) {
          sql += " AND c.event_name LIKE ?";
          args.push(`%${eventName}%`);
        }

        sql += " ORDER BY p.national_number, c.costume_name";

        const result = await env.DB.prepare(sql).bind(...args).all();
        return json({ items: result.results || [] }, 200, cors);
      }
            // 공개 메가진화 및 원시회귀 조회
      if (path === "/api/pokemon/transformations" && request.method === "GET") {
        const pokemonId = url.searchParams.get("pokemon_id");
        const type = cleanString(url.searchParams.get("type"), 50);

        let sql = `
          SELECT t.*, p.national_number, p.korean_name, p.english_name
          FROM pokemon_transformations t
          JOIN pokemon p ON p.id = t.pokemon_id
          WHERE p.is_published = 1
          AND t.is_published = 1
        `;

        const args = [];

        if (pokemonId !== null) {
          const id = Number(pokemonId);
          if (!Number.isInteger(id) || id < 1) {
            return json({ error: "포켓몬 ID가 올바르지 않습니다." }, 400, cors);
          }
          sql += " AND t.pokemon_id = ?";
          args.push(id);
        }

        if (type) {
          sql += " AND t.transformation_type = ?";
          args.push(type);
        }

        sql += " ORDER BY p.national_number, t.transformation_name";

        const result = await env.DB.prepare(sql).bind(...args).all();
        return json({ items: result.results || [] }, 200, cors);
      }
            // 공개 본가 게임별 도감 설명 조회
      if (path === "/api/pokemon/descriptions" && request.method === "GET") {
        const pokemonId = url.searchParams.get("pokemon_id");
        const generation = url.searchParams.get("generation");
        const language = cleanString(url.searchParams.get("language"), 10) || "ko";

        let sql = `
          SELECT d.*, p.national_number, p.korean_name, p.english_name
          FROM pokemon_descriptions d
          JOIN pokemon p ON p.id = d.pokemon_id
          WHERE p.is_published = 1
          AND d.language = ?
        `;

        const args = [language];

        if (pokemonId !== null) {
          const id = Number(pokemonId);
          if (!Number.isInteger(id) || id < 1) {
            return json({ error: "포켓몬 ID가 올바르지 않습니다." }, 400, cors);
          }
          sql += " AND d.pokemon_id = ?";
          args.push(id);
        }

        if (generation !== null) {
          const gen = Number(generation);
          if (!Number.isInteger(gen) || gen < 1) {
            return json({ error: "세대 값이 올바르지 않습니다." }, 400, cors);
          }
          sql += " AND d.generation = ?";
          args.push(gen);
        }

        sql += " ORDER BY p.national_number, d.generation, d.game_title";

        const result = await env.DB.prepare(sql).bind(...args).all();
        return json({ items: result.results || [] }, 200, cors);
      }
            // 포켓몬 통합 상세 정보 조회
      if (path === "/api/pokemon/detail" && request.method === "GET") {
        const pokemonId = Number(url.searchParams.get("id"));

        if (!Number.isInteger(pokemonId) || pokemonId < 1) {
          return json({ error: "포켓몬 ID가 올바르지 않습니다." }, 400, cors);
        }

        const pokemon = await env.DB.prepare(`
          SELECT * FROM pokemon
          WHERE id = ? AND is_published = 1
        `).bind(pokemonId).first();

        if (!pokemon) {
          return json({ error: "포켓몬을 찾을 수 없습니다." }, 404, cors);
        }

const queries = await Promise.all([
  // 0. 포켓몬 GO 능력치
  env.DB.prepare(`
    SELECT *
    FROM pokemon_go_stats
    WHERE pokemon_id = ?
      OR pokemon_id = (
        SELECT id
        FROM pokemon
        WHERE national_number = ?
          AND form_name = '기본폼'
          AND is_published = 1
        ORDER BY id
        LIMIT 1
      )
    ORDER BY CASE WHEN pokemon_id = ? THEN 0 ELSE 1 END
  `).bind(pokemonId, pokemon.national_number, pokemonId).all(),
// 1. 해당 포켓몬 폼의 포켓몬 GO 전체 기술
env.DB.prepare(`
  SELECT
    m.*,
    l.form_name,
    l.move_slot,
    l.is_legacy
  FROM pokemon_go_learnsets l
  JOIN pokemon_go_moves m ON m.id = l.move_id
  WHERE l.pokemon_id = ?
    OR l.pokemon_id = (
        SELECT id
        FROM pokemon
        WHERE national_number = ?
          AND form_name = '기본폼'
          AND is_published = 1
        ORDER BY id
        LIMIT 1
      )
  ORDER BY
    CASE WHEN l.pokemon_id = ? THEN 0 ELSE 1 END,
    l.move_slot,
    m.name_ko
`).bind(
  pokemonId,
  pokemon.national_number,
  pokemonId
).all(),

   // 2. 포켓몬 GO 레이드 추천 기술
  env.DB.prepare(`
    SELECT
      r.*,
      m.name_ko,
      m.name_en,
      m.move_type,
      m.category,
      m.power,
      m.energy
    FROM pokemon_go_recommendations r
    JOIN pokemon_go_moves m ON m.id = r.move_id
    WHERE r.pokemon_id = ?
      AND r.battle_mode = 'raid'
    ORDER BY
      r.move_slot,
      r.recommendation_order
  `).bind(pokemonId).all(),
  // 3. 본가 기술
  env.DB.prepare(`
    SELECT l.*, m.name_ko, m.name_en, m.move_type,
           m.category, m.power
    FROM pokemon_main_moves l
    JOIN main_series_moves m ON m.id = l.move_id
    WHERE l.pokemon_id = ?
      OR l.pokemon_id = (
        SELECT id
        FROM pokemon
        WHERE national_number = ?
          AND form_name = '기본폼'
          AND is_published = 1
        ORDER BY id
        LIMIT 1
      )
    ORDER BY
      CASE WHEN l.pokemon_id = ? THEN 0 ELSE 1 END,
      l.generation,
      l.level
  `).bind(pokemonId, pokemon.national_number, pokemonId).all(),

  // 4. 폼
  env.DB.prepare(`
    SELECT *
    FROM pokemon_forms
    WHERE pokemon_id = ? AND is_published = 1
  `).bind(pokemonId).all(),

  // 5. 코스튬
  env.DB.prepare(`
    SELECT *
    FROM pokemon_costumes
    WHERE pokemon_id = ? AND is_published = 1
  `).bind(pokemonId).all(),

  // 6. 변신
  env.DB.prepare(`
    SELECT *
    FROM pokemon_transformations
    WHERE pokemon_id = ? AND is_published = 1
  `).bind(pokemonId).all(),

  // 7. 게임별 설명
  env.DB.prepare(`
    SELECT *
    FROM pokemon_descriptions
    WHERE pokemon_id = ?
  `).bind(pokemonId).all()
]);

        return json({
  pokemon,
  go_stats: queries[0].results || [],
  go_moves: queries[1].results || [],
  go_recommendations: queries[2].results || [],
  main_moves: queries[3].results || [],
  forms: queries[4].results || [],
  costumes: queries[5].results || [],
  transformations: queries[6].results || [],
  descriptions: queries[7].results || []
}, 200, { ...cors, "Cache-Control": "no-store" });
        
      }  if (path === "/api/admin/me" && request.method === "GET") {
        return json({ authenticated: admin }, 200, cors);
      }

      if (path.startsWith("/api/admin/")) {
        if (!admin) return json({ error: "관리자 로그인이 필요합니다." }, 401, cors);
        if (path === "/api/admin/go-learnsets/orphans" && request.method === "DELETE") {
          const result = await env.DB.prepare(`
            DELETE FROM pokemon_go_learnsets
            WHERE NOT EXISTS (
              SELECT 1 FROM pokemon WHERE pokemon.id = pokemon_go_learnsets.pokemon_id
            )
          `).run();
          return json({ ok: true, deleted: result.meta?.changes || 0 }, 200, cors);
        }
        // 포켓몬별 GO 습득 기술 목록 조회
if (
  path === "/api/admin/go-learnsets" &&
  request.method === "GET"
) {
  // 관리자 목록을 읽을 때 현재 도감에 없는 포켓몬 ID의 습득 기술을 정리한다.
  await env.DB.prepare(`
    DELETE FROM pokemon_go_learnsets
    WHERE NOT EXISTS (
      SELECT 1 FROM pokemon WHERE pokemon.id = pokemon_go_learnsets.pokemon_id
    )
  `).run();
  const pokemonId = Number(url.searchParams.get("pokemon_id"));
  const formName = url.searchParams.get("form_name");

  let sql = `
    SELECT
      l.*,
      p.korean_name,
      p.national_number,
      p.form_name AS pokemon_form,
      m.name_ko AS move_name_ko,
      m.name_en AS move_name_en,
      m.move_type,
      m.category,
      m.power,
      m.energy
    FROM pokemon_go_learnsets l
    JOIN pokemon p ON p.id = l.pokemon_id
    JOIN pokemon_go_moves m ON m.id = l.move_id
    WHERE 1 = 1
  `;

  const args = [];

  if (Number.isInteger(pokemonId) && pokemonId > 0) {
    sql += " AND l.pokemon_id = ?";
    args.push(pokemonId);
  }

  if (formName) {
    sql += " AND l.form_name = ?";
    args.push(formName);
  }

  sql += `
    ORDER BY
      p.national_number,
      l.form_name,
      l.move_slot,
      m.name_ko
  `;

  const result = await env.DB.prepare(sql).bind(...args).all();

  return json({
    items: result.results || []
  }, 200, cors);
}

// 포켓몬별 GO 기술 등록
if (
  path === "/api/admin/go-learnsets" &&
  request.method === "POST"
) {
  const body = await request.json();

  const pokemonId = Number(body.pokemon_id);
  const moveId = Number(body.move_id);
  const moveSlot = body.move_slot;
  const formName = formNameKo(body.form_name || "기본폼");
  const isLegacy = body.is_legacy ? 1 : 0;

  if (
    !Number.isInteger(pokemonId) ||
    pokemonId < 1 ||
    !Number.isInteger(moveId) ||
    moveId < 1
  ) {
    return json({
      error: "포켓몬 또는 기술 ID가 올바르지 않습니다."
    }, 400, cors);
  }

  if (!["노말기술", "스페셜기술", "거다이기술", "Z기술"].includes(moveSlot)) {
    return json({
      error: "기술 종류가 올바르지 않습니다."
    }, 400, cors);
  }

  await env.DB.prepare(`
    INSERT INTO pokemon_go_learnsets (
      pokemon_id,
      move_id,
      form_name,
      move_slot,
      is_legacy,
      source
    )
    VALUES (?, ?, ?, ?, ?, 'manual')
    ON CONFLICT(pokemon_id, move_id, form_name)
    DO UPDATE SET
      move_slot = excluded.move_slot,
      is_legacy = excluded.is_legacy,
      source = 'manual',
      updated_at = CURRENT_TIMESTAMP
  `).bind(
    pokemonId,
    moveId,
    formName,
    moveSlot,
    isLegacy
  ).run();

  return json({
    ok: true,
    message: "포켓몬 GO 기술을 등록했습니다."
  }, 200, cors);
}

// 포켓몬별 GO 기술 수정
const goLearnsetMatch = path.match(
  /^\/api\/admin\/go-learnsets\/(\d+)$/
);

if (goLearnsetMatch && request.method === "PUT") {
  const id = Number(goLearnsetMatch[1]);
  const body = await request.json();

  const moveSlot = body.move_slot;
  const formName = formNameKo(body.form_name || "기본폼");
  const isLegacy = body.is_legacy ? 1 : 0;

  if (!["노말기술", "스페셜기술", "거다이기술", "Z기술"].includes(moveSlot)) {
    return json({
      error: "기술 종류가 올바르지 않습니다."
    }, 400, cors);
  }

  await env.DB.prepare(`
    UPDATE pokemon_go_learnsets
    SET
      form_name = ?,
      move_slot = ?,
      is_legacy = ?,
      updated_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `).bind(
    formName,
    moveSlot,
    isLegacy,
    id
  ).run();

  return json({
    ok: true,
    message: "포켓몬 GO 기술을 수정했습니다."
  }, 200, cors);
}

// 포켓몬별 GO 기술 삭제
if (goLearnsetMatch && request.method === "DELETE") {
  const id = Number(goLearnsetMatch[1]);

  await env.DB.prepare(`
    DELETE FROM pokemon_go_learnsets
    WHERE id = ?
  `).bind(id).run();

  return json({
    ok: true,
    message: "포켓몬 GO 기술을 삭제했습니다."
  }, 200, cors);
}

        // 수집 진행 상태 조회
if (
  request.method === "GET" &&
  path === "/api/admin/import/progress"
) {
  const result = await env.DB.prepare(`
    SELECT task, generation, next_offset, total, status, updated_at
    FROM import_progress
    ORDER BY generation ASC
  `).all();

  return json({
    ok: true,
    progress: result.results || []
  }, 200, cors);
}
        // 전국도감 포켓몬 데이터 일괄 가져오기
if (path === "/api/admin/import/pokemon" && request.method === "POST") {
  let body = {};

  try {
    body = await request.json();
  } catch {
    body = {};
  }

  const offset = Number(body.offset ?? 0);
  const limit = Number(body.limit ?? 10);

  if (
    !Number.isInteger(offset) ||
    offset < 0 ||
    offset > 1024 ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 10
  ) {
    return json({
      error: "offset은 0~1024, limit은 1~10으로 입력해 주세요."
    }, 400, cors);
  }

  const end = Math.min(offset + limit, 1025);
  const imported = [];
  const failed = [];

  for (let id = offset + 1; id <= end; id++) {
    try {
      const pokemon = await fetchPokemonImportItem(id);
      imported.push(pokemon);
    } catch (error) {
      failed.push({
        national_number: id,
        error: String(error.message || error)
      });
    }
  }

  const statements = imported.map(p =>
    env.DB.prepare(`
      INSERT INTO pokemon (
        national_number,
        slug,
        korean_name,
        english_name,
        form_name,
        generation,
        region,
        image_url,
        type1,
        type2,
        description,
        is_published,
        sort_order,
        rarity_category,
        trade_status,
        updated_at
      )
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP
      WHERE NOT EXISTS (
        SELECT 1
        FROM pokemon
        WHERE national_number = ?
          AND form_name = ?
      )
    `).bind(
      p.national_number,
      p.slug,
      p.korean_name,
      p.english_name,
      p.form_name,
      p.generation,
      p.region,
      p.image_url,
      p.type1,
      p.type2,
      p.description,
      p.is_published,
      p.sort_order,
      "일반",
      "미설정",
      p.national_number,
      p.form_name
    )
  );

  let inserted = 0;

  if (statements.length > 0) {
    const results = await env.DB.batch(statements);
    inserted = results.reduce(
      (sum, result) => sum + (result.meta?.changes || 0),
      0
    );
  }

  return json({
    ok: true,
    requested: end - offset,
    fetched: imported.length,
    inserted,
    skipped: imported.length - inserted,
    failed,
    next_offset: end,
    completed: end >= 1025
  }, 200, cors);
}
  // 본가 기술 정보 분할 수집
if (path === "/api/admin/import/main-moves" && request.method === "POST") {
  const body = await request.json().catch(() => ({}));
  const task = "main-moves";
  const savedProgress = await env.DB.prepare(`SELECT next_offset FROM import_progress WHERE task = ?`).bind(task).first();
  const offset = Number(body.resume === false ? (body.offset ?? 0) : (savedProgress?.next_offset ?? body.offset ?? 0));
  const limit = Number(body.limit ?? 10);

  if (
    !Number.isInteger(offset) || offset < 0 ||
    !Number.isInteger(limit) || limit < 1 || limit > 3
  ) {
    return json({ error: "입력값을 확인해 주세요. 한 번에 최대 3개까지 수집할 수 있습니다." }, 400, cors);
  }

  const list = await fetchPokeApi(
    `https://pokeapi.co/api/v2/move/?offset=${offset}&limit=${limit}`
  );

  const imported = [];
  const failed = [];

  for (const item of list.results || []) {
    try {
      const move = await fetchPokeApi(item.url);

      imported.push({
        name_ko: move.names?.find(
          n => n.language.name === "ko"
        )?.name || move.name,
        name_en: move.name,
        move_type: TYPE_KO[move.type?.name] || move.type?.name || "",
        category: move.damage_class?.name || "",
        power: move.power
      });
    } catch (e) {
      failed.push({
        move: item.name,
        error: String(e.message || e)
      });
    }
  }

  const statements = imported.map(m =>
    env.DB.prepare(`
      INSERT INTO main_series_moves
      (name_ko, name_en, move_type, category, power)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(name_en) DO UPDATE SET
        name_ko=excluded.name_ko,
        move_type=excluded.move_type,
        category=excluded.category,
        power=excluded.power
    `).bind(
      m.name_ko,
      m.name_en,
      m.move_type,
      m.category,
      m.power
    )
  );

  if (statements.length) {
    await env.DB.batch(statements);
  }

  const total = Number(list.count || 0);
  const nextOffset = failed.length ? offset : Math.min(offset + limit, total);
  await saveImportProgress(env, task, 0, nextOffset, total, failed.length ? "error" : nextOffset >= total ? "completed" : "running");
  return json({
    ok: true,
    fetched: imported.length,
    failed,
    next_offset: nextOffset,
    completed: nextOffset >= total
  }, 200, cors);
}      
// 본가 포켓몬별 습득 기술 분할 수집
if (path === "/api/admin/import/main-learnsets" && request.method === "POST") {
  const body = await request.json().catch(() => ({}));

 const limit = Number(body.limit ?? 1);
const generation = Number(body.generation ?? 9);

const task = `main-learnsets-gen-${generation}`;

const savedProgress = await env.DB.prepare(`
  SELECT next_offset
  FROM import_progress
  WHERE task = ?
`).bind(task).first();

const offset = Number(
  body.resume === false
    ? (body.offset ?? 0)
    : (savedProgress?.next_offset ?? body.offset ?? 0)
);

  if (
    !Number.isInteger(offset) || offset < 0 ||
    !Number.isInteger(limit) || limit < 1 || limit > 2 ||
    !Number.isInteger(generation) || generation < 1 || generation > 9
  ) {
    return json({ error: "입력값을 확인해 주세요." }, 400, cors);
  }

  // 세대별 버전 그룹
  const generationVersionGroups = {
    1: ["red-blue", "yellow"],
    2: ["gold-silver", "crystal"],
    3: ["ruby-sapphire", "emerald", "firered-leafgreen"],
    4: ["diamond-pearl", "platinum", "heartgold-soulsilver"],
    5: ["black-white", "black-2-white-2"],
    6: ["x-y", "omega-ruby-alpha-sapphire"],
    7: [
      "sun-moon",
      "ultra-sun-ultra-moon",
      "lets-go-pikachu-lets-go-eevee"
    ],
    8: [
      "sword-shield",
      "brilliant-diamond-shining-pearl",
      "legends-arceus"
    ],
    9: ["scarlet-violet"]
  };

  const allowedGroups = new Set(
    generationVersionGroups[generation]
  );

  // DB에 저장된 기술 정보 가져오기
  const moveRows = await env.DB.prepare(`
    SELECT id, name_en
    FROM main_series_moves
  `).all();

  const moveIds = new Map(
    (moveRows.results || []).map(m => [m.name_en, m.id])
  );

  const pokemonList = await env.DB.prepare(`
    SELECT id, national_number, slug
    FROM pokemon
    ORDER BY national_number, id
    LIMIT ? OFFSET ?
  `).bind(limit, offset).all();

  const learnsets = [];
  const failed = [];
  const missingMoves = new Set();

  for (const p of pokemonList.results || []) {
    try {
    let data;

    try {
      // 폼 슬러그를 먼저 조회해 폼별 전용 습득 기술을 가져옵니다.
      data = await fetchPokeApi(
        `https://pokeapi.co/api/v2/pokemon/${encodeURIComponent(p.slug)}/`
      );
    } catch (formError) {
      // 관리자가 직접 등록한 폼 슬러그도 종의 variety 목록에서 찾아봅니다.
      const species = await fetchPokeApi(
        `https://pokeapi.co/api/v2/pokemon-species/${p.national_number}/`
      );
      const varieties = species.varieties || [];
      const normalizedSlug = String(p.slug || "").toLowerCase();
      const matchedVariety = varieties.find(v =>
        String(v.pokemon?.name || "").toLowerCase() === normalizedSlug
      );
      const defaultVariety = varieties.find(v => v.is_default);
      const fallbackVariety = matchedVariety || defaultVariety;

      if (!fallbackVariety?.pokemon?.url) throw formError;
      data = await fetchPokeApi(fallbackVariety.pokemon.url);
    }

      for (const move of data.moves || []) {
        const moveName = move.move.name;
        const moveId = moveIds.get(moveName);

        // 기술 정보가 DB에 없으면 습득 기술 저장을 건너뜀
        if (!moveId) {
          missingMoves.add(moveName);
          continue;
        }

        for (const detail of move.version_group_details || []) {
          const vg = detail.version_group.name;

          if (!allowedGroups.has(vg)) continue;

          learnsets.push({
            pokemon_id: p.id,
            move_id: moveId,
            generation,
            version_group: vg,
            learn_method: detail.move_learn_method.name,
            level: detail.level_learned_at
          });
        }
      }
    } catch (e) {
      failed.push({
        pokemon: p.slug,
        error: String(e.message || e)
      });
    }
  }

  // 습득 기술 중복 방지
  const statements = learnsets.map(l =>
    env.DB.prepare(`
      INSERT INTO pokemon_main_moves
      (
        pokemon_id,
        move_id,
        generation,
        version_group,
        learn_method,
        level
      )
      SELECT ?, ?, ?, ?, ?, ?
      WHERE NOT EXISTS (
        SELECT 1
        FROM pokemon_main_moves
        WHERE pokemon_id = ?
          AND move_id = ?
          AND generation = ?
          AND version_group = ?
          AND learn_method = ?
          AND COALESCE(level, -1) = COALESCE(?, -1)
      )
    `).bind(
      l.pokemon_id,
      l.move_id,
      l.generation,
      l.version_group,
      l.learn_method,
      l.level,
      l.pokemon_id,
      l.move_id,
      l.generation,
      l.version_group,
      l.learn_method,
      l.level
    )
  );

  let inserted = 0;

  for (let i = 0; i < statements.length; i += 50) {
    const result = await env.DB.batch(
      statements.slice(i, i + 50)
    );

    inserted += result.reduce(
      (sum, r) => sum + (r.meta?.changes || 0),
      0
    );
  }

  const totalResult = await env.DB.prepare(`
    SELECT COUNT(*) AS total
    FROM pokemon
  `).first();

  const processed = pokemonList.results?.length || 0;
  const nextOffset = offset + processed;
  const total = totalResult?.total || 0;
await saveImportProgress(
  env,
  task,
  generation,
  failed.length > 0 ? offset : nextOffset,
  total,
  failed.length > 0 ? "error" :
    nextOffset >= total ? "completed" : "running"
);
  return json({
    ok: true,
    generation,
    pokemon_count: processed,
    available_moves: moveIds.size,
    learnsets_found: learnsets.length,
    learnsets: inserted,
    missing_moves: [...missingMoves],
    failed,
    next_offset: nextOffset,
    total_pokemon: total,
    completed: nextOffset >= total
  }, 200, cors);
}


     if (path === "/api/admin/import/go-learnsets" && request.method === "POST") {
     const body = await request.json().catch(() => ({}));
  const task = "go-learnsets";
  const savedProgress = await env.DB.prepare(`SELECT next_offset FROM import_progress WHERE task = ?`).bind(task).first();
  const offset = Number(body.reset_existing ? 0 : savedProgress?.next_offset ?? body.offset ?? 0);
  const limit = Number(body.limit ?? 2);

  if (
    !Number.isInteger(offset) || offset < 0 ||
    !Number.isInteger(limit) || limit < 1 || limit > 2
  ) {
    return json({ error: "offset 또는 limit 값이 올바르지 않습니다." }, 400, cors);
  }

  const sourceData = await fetchPogoLearnsetSource();

  if (body.reset_existing && offset === 0) {
    await env.DB.prepare("DELETE FROM pokemon_go_learnsets").run();
    await saveImportProgress(env, task, 0, 0, 0, "running");
  }

const pokemonResult = await env.DB.prepare(`
  SELECT id, national_number, korean_name, english_name, form_name
  FROM pokemon
  ORDER BY national_number, id
  LIMIT ? OFFSET ?
`).bind(limit, offset).all();

  const moveResult = await env.DB.prepare(`
    SELECT id, name_en
    FROM pokemon_go_moves
  `).all();

  const moveMap = new Map(
    (moveResult.results || []).map(m => [
      String(m.name_en).trim().toLowerCase(),
      m.id
    ])
  );

 const statements = [];
const failed = [];
const skipped = [];
const missingMoves = new Set();
let linked = 0;

  for (const p of pokemonResult.results || []) {
    const sourcePokemonList = sourceData.filter(item =>
  Number(item.pokemon_id) === Number(p.national_number)
);

if (sourcePokemonList.length === 0) {
  skipped.push({
    pokemon: p.english_name,
    error: "PoGoAPI 데이터를 찾지 못했습니다."
  });
  continue;
}

for (const sourcePokemon of sourcePokemonList) {
const sourceForm = String(sourcePokemon.form || "").trim();
if (!shouldImportGoLearnsetForm(p, sourceForm)) continue;
const convertedForm = sourceForm
  ? formNameKo(sourceForm)
  : "";

const formName = Number(p.national_number) === 666
  ? "기본폼"
  : /메가|원시|다이맥스|거다이맥스/.test(String(p.form_name || ""))
    ? p.form_name
    : p.form_name !== "기본폼" &&
  (!sourceForm || convertedForm === "기본폼")
    ? p.form_name
    : (convertedForm || p.form_name || "기본폼");

  const moveGroups = [
    {
      slot: "노말기술",
      moves: uniqueMoveNames([
        ...(sourcePokemon.fast_moves || []),
        ...(sourcePokemon.elite_fast_moves || [])
      ]),
      elite: sourcePokemon.elite_fast_moves || []
    },
    {
      slot: "스페셜기술",
      moves: uniqueMoveNames([
        ...(sourcePokemon.charged_moves || []),
        ...(sourcePokemon.elite_charged_moves || [])
      ]),
      elite: sourcePokemon.elite_charged_moves || []
    }
  ];

for (const group of moveGroups) {
  for (const moveName of group.moves) {
    if (Number(p.national_number) === 666 && !VIVILLON_GO_MOVES.has(String(moveName).trim().toLowerCase())) continue;

    // 패러독스 포켓몬의 잘못된 기본 기술 제외
    if (
      p.form_name.startsWith("패러독스") &&
      !["코라이돈", "미라이돈"].includes(p.korean_name) &&
      ["splash", "struggle"].includes(
        String(moveName).trim().toLowerCase()
      )
    ) {
      continue;
    }
      const moveId = moveMap.get(
        String(moveName).trim().toLowerCase()
      );

      if (!moveId) {
        missingMoves.add(moveName);
        continue;
      }

      const isLegacy = group.elite.some(
        name => String(name).trim().toLowerCase() ===
                String(moveName).trim().toLowerCase()
      ) ? 1 : 0;

      statements.push(
        env.DB.prepare(`
          INSERT INTO pokemon_go_learnsets
          (
            pokemon_id,
            move_id,
            form_name,
            move_slot,
            is_legacy,
            source
          )
          VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT(pokemon_id, move_id, form_name)
          DO UPDATE SET
            move_slot = excluded.move_slot,
            is_legacy = excluded.is_legacy,
            source = excluded.source
        `).bind(
          p.id,
          moveId,
          formName,
          group.slot,
          isLegacy,
          "PoGoAPI"
        )
      );
    }
  }
}

linked++;
  }

  let changes = 0;

  for (let i = 0; i < statements.length; i += 50) {
    const result = await env.DB.batch(
      statements.slice(i, i + 50)
    );

    changes += result.reduce(
      (sum, item) => sum + (item.meta?.changes || 0),
      0
    );
  }

  const processed = pokemonResult.results?.length || 0;
  const totalResult = await env.DB.prepare("SELECT COUNT(*) AS total FROM pokemon").first();
  const total = Number(totalResult?.total || 0);
  const nextOffset = failed.length ? offset : offset + processed;
  await saveImportProgress(env, task, 0, nextOffset, total, failed.length ? "error" : nextOffset >= total ? "completed" : "running");

  return json({
    ok: true,
    fetched_pokemon: processed,
    linked_pokemon: linked,
    changes,
 missing_moves: [...missingMoves],
skipped,
failed,
 next_offset: nextOffset,
 total_pokemon: total,
 completed: nextOffset >= total
  }, 200, cors);
}

        // 포켓몬 GO 전체 기술 자동 수집
if (
  path === "/api/admin/import/go-moves" &&
  request.method === "POST"
) {
const endpoints = [
  {
    url: "https://pogoapi.net/api/v1/fast_moves.json",
    category: "노말기술"
  },
  {
    url: "https://pogoapi.net/api/v1/charged_moves.json",
    category: "스페셜기술"
  }
];
  const typeMap = {
    Normal: "노말",
    Fire: "불꽃",
    Water: "물",
    Electric: "전기",
    Grass: "풀",
    Ice: "얼음",
    Fighting: "격투",
    Poison: "독",
    Ground: "땅",
    Flying: "비행",
    Psychic: "에스퍼",
    Bug: "벌레",
    Rock: "바위",
    Ghost: "고스트",
    Dragon: "드래곤",
    Dark: "악",
    Steel: "강철",
    Fairy: "페어리"
  };
const moveNameKo = {
  "Tackle": "몸통박치기",
  "Vine Whip": "덩굴채찍",
  "Power Whip": "파워휩",
  "Seed Bomb": "씨폭탄",
  "Sludge Bomb": "오물폭탄"
};
  const imported = [];

  for (const endpoint of endpoints) {
    const response = await fetch(endpoint.url);

    if (!response.ok) {
      throw new Error(
        `GO 기술 수집 실패: ${endpoint.category}`
      );
    }

    const moves = await response.json();

    if (!Array.isArray(moves)) {
      throw new Error("GO 기술 데이터 형식이 올바르지 않습니다.");
    }

    for (const move of moves) {
      if (!move.name) continue;
      imported.push({
        name_ko: moveNameKo[move.name] || move.name,
        name_en: move.name,
        move_type: typeMap[move.type] || move.type || "",
        category: endpoint.category,
        power: move.power == null ? null : Number(move.power),
        energy: move.energy_delta == null
          ? null : Number(move.energy_delta)
      });
    }
  }

  let inserted = 0;

  for (let i = 0; i < imported.length; i += 50) {
    const statements = imported
      .slice(i, i + 50)
      .map(move =>
        env.DB.prepare(`
          INSERT INTO pokemon_go_moves
          (
            name_ko,
            name_en,
            move_type,
            category,
            power,
            energy
          )
          VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT(name_en, category) DO UPDATE SET
            name_ko = excluded.name_ko,
            move_type = excluded.move_type,
            power = excluded.power,
            energy = excluded.energy
        `).bind(
          move.name_ko,
          move.name_en,
          move.move_type,
          move.category,
          move.power,
          move.energy
        )
      );

    const results = await env.DB.batch(statements);

    inserted += results.reduce(
      (sum, result) =>
        sum + (result.meta?.changes || 0),
      0
    );
  }

  return json({
    ok: true,
    fetched: imported.length,
    changes: inserted,
   normal_moves: imported.filter(
  m => m.category === "노말기술"
).length,

charged_moves: imported.filter(
  m => m.category === "스페셜기술"
).length
  }, 200, cors);
}
         
        // 포켓몬 GO 능력치 조회
        if (path === "/api/admin/go-stats" && request.method === "GET") {
          const result = await env.DB.prepare(`
            SELECT s.*, p.korean_name, p.national_number, p.form_name, p.slug
            FROM pokemon_go_stats s
            JOIN pokemon p ON p.id = s.pokemon_id
            ORDER BY p.national_number
          `).all();

          return json({ items: result.results || [] }, 200, cors);
        }

        // 포켓몬 GO 능력치 등록 및 수정
        if (path === "/api/admin/go-stats" && request.method === "POST") {
          const body = await request.json();

          const pokemonId = Number(body.pokemon_id);
          if (!Number.isInteger(pokemonId) || pokemonId < 1) {
            return json({ error: "포켓몬 ID가 올바르지 않습니다." }, 400, cors);
          }
          const existingPokemon = await env.DB.prepare("SELECT id FROM pokemon WHERE id=?").bind(pokemonId).first();
          if (!existingPokemon) {
            return json({ error: "선택한 포켓몬이 관리자 도감에 없습니다. 관리자 목록에서 다시 선택해 주세요." }, 404, cors);
          }

          const values = [
            pokemonId,
            body.attack == null ? null : Number(body.attack),
            body.defense == null ? null : Number(body.defense),
            body.stamina == null ? null : Number(body.stamina),
            body.max_cp == null ? null : Number(body.max_cp),
            body.max_hp == null ? null : Number(body.max_hp),
            body.buddy_distance == null ? null : Number(body.buddy_distance)
          ];

          if (values.slice(1).some(v => v !== null && (!Number.isFinite(v) || v < 0))) {
            return json({ error: "능력치 값이 올바르지 않습니다." }, 400, cors);
          }

          await env.DB.prepare(`
            INSERT INTO pokemon_go_stats
            (pokemon_id, attack, defense, stamina, max_cp, max_hp, buddy_distance)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(pokemon_id) DO UPDATE SET
              attack=excluded.attack,
              defense=excluded.defense,
              stamina=excluded.stamina,
              max_cp=excluded.max_cp,
              max_hp=excluded.max_hp,
              buddy_distance=excluded.buddy_distance
          `).bind(...values).run();

          return json({ ok: true }, 200, cors);
        }
                // 포켓몬 GO 기술 목록 조회
        if (path === "/api/admin/go-moves" && request.method === "GET") {
          const result = await env.DB.prepare(`
            SELECT * FROM pokemon_go_moves ORDER BY move_type, name_ko
          `).all();

          return json({ items: result.results || [] }, 200, cors);
        }

        // 포켓몬 GO 기술 등록
        if (path === "/api/admin/go-moves" && request.method === "POST") {
          const body = await request.json();

          const nameKo = cleanString(body.name_ko, 100);
          const nameEn = cleanString(body.name_en, 100);
          const moveType = cleanString(body.move_type, 30);
          const category = cleanString(body.category, 30);
          const power = body.power == null ? null : Number(body.power);
          const energy = body.energy == null ? null : Number(body.energy);

          if (!nameKo || !nameEn || !category) {
            return json({ error: "기술명과 기술 구분을 입력해 주세요." }, 400, cors);
          }

          if ([power, energy].some(v => v !== null && (!Number.isFinite(v) || v < 0))) {
            return json({ error: "위력 또는 에너지 값이 올바르지 않습니다." }, 400, cors);
          }

          const result = await env.DB.prepare(`
            INSERT INTO pokemon_go_moves
            (name_ko, name_en, move_type, category, power, energy)
            VALUES (?, ?, ?, ?, ?, ?)
          `).bind(nameKo, nameEn, moveType, category, power, energy).run();

          return json({ ok: true, id: result.meta.last_row_id }, 201, cors);
        }
                // 포켓몬 GO 기술 수정
        const goMoveEdit = path.match(/^\/api\/admin\/go-moves\/(\d+)$/);

        if (goMoveEdit && request.method === "PUT") {
          const body = await request.json();

          const id = Number(goMoveEdit[1]);
          const nameKo = cleanString(body.name_ko, 100);
          const nameEn = cleanString(body.name_en, 100);
          const moveType = cleanString(body.move_type, 30);
          const category = cleanString(body.category, 30);
          const power = body.power == null ? null : Number(body.power);
          const energy = body.energy == null ? null : Number(body.energy);

          if (!nameKo || !nameEn || !category) {
            return json({ error: "기술 정보를 확인해 주세요." }, 400, cors);
          }

          if ([power, energy].some(v =>
            v !== null && (!Number.isFinite(v) || v < 0)
          )) {
            return json({ error: "위력 또는 에너지 값이 올바르지 않습니다." }, 400, cors);
          }

          const result = await env.DB.prepare(`
            UPDATE pokemon_go_moves
            SET name_ko=?, name_en=?, move_type=?,
                category=?, power=?, energy=?
            WHERE id=?
          `).bind(
            nameKo, nameEn, moveType,
            category, power, energy, id
          ).run();

          if (!result.meta.changes) {
            return json({ error: "해당 기술을 찾을 수 없습니다." }, 404, cors);
          }

          return json({ ok: true }, 200, cors);
        }

        // 포켓몬 GO 기술 삭제
        if (goMoveEdit && request.method === "DELETE") {
          const result = await env.DB.prepare(`
            DELETE FROM pokemon_go_moves WHERE id=?
          `).bind(Number(goMoveEdit[1])).run();

          if (!result.meta.changes) {
            return json({ error: "해당 기술을 찾을 수 없습니다." }, 404, cors);
          }

          return json({ ok: true }, 200, cors);
        }

                // 포켓몬 GO 추천 기술 목록 조회
        if (path === "/api/admin/go-recommendations" && request.method === "GET") {
          const result = await env.DB.prepare(`
            SELECT
              r.*,
              p.korean_name,
              p.english_name,
              m.name_ko AS move_name_ko,
              m.name_en AS move_name_en,
              m.move_type,
              m.category AS move_category
            FROM pokemon_go_recommendations r
            LEFT JOIN pokemon p ON p.id = r.pokemon_id
            LEFT JOIN pokemon_go_moves m ON m.id = r.move_id
            ORDER BY p.national_number, r.battle_mode, r.move_slot, r.recommendation_order
          `).all();

          return json({ items: result.results || [] }, 200, cors);
        }

        // 포켓몬 GO 추천 기술 등록
        if (path === "/api/admin/go-recommendations" && request.method === "POST") {
          const body = await request.json();

          const pokemonId = Number(body.pokemon_id);
          const moveId = Number(body.move_id);
          const battleMode = cleanString(body.battle_mode, 30);
          const moveSlot = cleanString(body.move_slot, 30);
          const recommendationOrder = Number(body.recommendation_order ?? 1);
          const source = cleanString(body.source, 200);

          if (
            !Number.isInteger(pokemonId) || pokemonId <= 0 ||
            !Number.isInteger(moveId) || moveId <= 0 ||
            !battleMode || !moveSlot
          ) {
            return json({ error: "포켓몬, 기술, 배틀 모드, 기술 구분을 입력해 주세요." }, 400, cors);
          }

          if (!Number.isInteger(recommendationOrder) || recommendationOrder < 1) {
            return json({ error: "추천 순서는 1 이상의 정수여야 합니다." }, 400, cors);
          }

          const result = await env.DB.prepare(`
            INSERT INTO pokemon_go_recommendations
            (pokemon_id, move_id, battle_mode, move_slot, recommendation_order, source)
            VALUES (?, ?, ?, ?, ?, ?)
          `).bind(
            pokemonId,
            moveId,
            battleMode,
            moveSlot,
            recommendationOrder,
            source
          ).run();

          return json({ ok: true, id: result.meta.last_row_id }, 201, cors);
        }
                // 포켓몬 GO 추천 기술 수정
        const goRecommendEdit = path.match(/^\/api\/admin\/go-recommendations\/(\d+)$/);

        if (goRecommendEdit && request.method === "PUT") {
          const body = await request.json();

          const pokemonId = Number(body.pokemon_id);
          const moveId = Number(body.move_id);
          const battleMode = cleanString(body.battle_mode, 30);
          const moveSlot = cleanString(body.move_slot, 30);
          const order = Number(body.recommendation_order ?? 1);
          const source = cleanString(body.source, 200);

          if (
            !Number.isInteger(pokemonId) || pokemonId < 1 ||
            !Number.isInteger(moveId) || moveId < 1 ||
            !battleMode || !moveSlot ||
            !Number.isInteger(order) || order < 1
          ) {
            return json({ error: "추천 기술 정보를 확인해 주세요." }, 400, cors);
          }

          const result = await env.DB.prepare(`
            UPDATE pokemon_go_recommendations
            SET pokemon_id=?, move_id=?, battle_mode=?,
                move_slot=?, recommendation_order=?, source=?,
                updated_at=CURRENT_TIMESTAMP
            WHERE id=?
          `).bind(
            pokemonId, moveId, battleMode,
            moveSlot, order, source,
            Number(goRecommendEdit[1])
          ).run();

          if (!result.meta.changes) {
            return json({ error: "추천 기술을 찾을 수 없습니다." }, 404, cors);
          }

          return json({ ok: true }, 200, cors);
        }

        // 포켓몬 GO 추천 기술 삭제
        if (goRecommendEdit && request.method === "DELETE") {
          const result = await env.DB.prepare(`
            DELETE FROM pokemon_go_recommendations WHERE id=?
          `).bind(Number(goRecommendEdit[1])).run();

          if (!result.meta.changes) {
            return json({ error: "추천 기술을 찾을 수 없습니다." }, 404, cors);
          }

          return json({ ok: true }, 200, cors);
        }

                // 본가 기술 목록 조회
        if (path === "/api/admin/main-moves" && request.method === "GET") {
          const result = await env.DB.prepare(`
            SELECT * FROM main_series_moves
            ORDER BY move_type, name_ko
          `).all();

          return json({ items: result.results || [] }, 200, cors);
        }

        // 본가 기술 등록
        if (path === "/api/admin/main-moves" && request.method === "POST") {
          const body = await request.json();

          const nameKo = cleanString(body.name_ko, 100);
          const nameEn = cleanString(body.name_en, 100);
          const moveType = cleanString(body.move_type, 30);
          const category = cleanString(body.category, 30);
          const power = body.power == null ? null : Number(body.power);

          if (!nameKo || !nameEn || !moveType || !category) {
            return json({ error: "기술명, 타입, 분류를 입력해 주세요." }, 400, cors);
          }

          if (power !== null && (!Number.isFinite(power) || power < 0)) {
            return json({ error: "기술 위력이 올바르지 않습니다." }, 400, cors);
          }

          const result = await env.DB.prepare(`
            INSERT INTO main_series_moves
            (name_ko, name_en, move_type, category, power)
            VALUES (?, ?, ?, ?, ?)
          `).bind(nameKo, nameEn, moveType, category, power).run();

          return json({ ok: true, id: result.meta.last_row_id }, 201, cors);
        }
                // 본가 기술 수정 및 삭제
        const mainMoveEdit = path.match(/^\/api\/admin\/main-moves\/(\d+)$/);

        if (mainMoveEdit && request.method === "PUT") {
          const body = await request.json();
          const nameKo = cleanString(body.name_ko, 100);
          const nameEn = cleanString(body.name_en, 100);
          const moveType = cleanString(body.move_type, 30);
          const category = cleanString(body.category, 30);
          const power = body.power === null || body.power === "" ? null : Number(body.power);

          if (!nameKo || !nameEn || !moveType || !category ||
              (power !== null && (!Number.isFinite(power) || power < 0))) {
            return json({ error: "본가 기술 정보를 확인해 주세요." }, 400, cors);
          }

          const result = await env.DB.prepare(`
            UPDATE main_series_moves
            SET name_ko=?, name_en=?, move_type=?, category=?, power=?
            WHERE id=?
          `).bind(nameKo, nameEn, moveType, category, power,
                  Number(mainMoveEdit[1])).run();

          if (!result.meta.changes) return json({ error: "본가 기술을 찾을 수 없습니다." }, 404, cors);
          return json({ ok: true }, 200, cors);
        }

        if (mainMoveEdit && request.method === "DELETE") {
          const result = await env.DB.prepare(`
            DELETE FROM main_series_moves WHERE id=?
          `).bind(Number(mainMoveEdit[1])).run();

          if (!result.meta.changes) return json({ error: "본가 기술을 찾을 수 없습니다." }, 404, cors);
          return json({ ok: true }, 200, cors);
        }

 
                // 본가 기술 습득 정보 조회
        if (path === "/api/admin/main-learnsets" && request.method === "GET") {
          const result = await env.DB.prepare(`
            SELECT
              l.*,
              p.korean_name,
              p.national_number,
              m.name_ko AS move_name_ko,
              m.name_en AS move_name_en,
              m.move_type,
              m.category,
              m.power
            FROM pokemon_main_moves l
            LEFT JOIN pokemon p ON p.id = l.pokemon_id
            LEFT JOIN main_series_moves m ON m.id = l.move_id
            ORDER BY p.national_number, l.generation, l.version_group
          `).all();

          return json({ items: result.results || [] }, 200, cors);
        }

        // 본가 기술 습득 정보 등록
        if (path === "/api/admin/main-learnsets" && request.method === "POST") {
          const body = await request.json();

          const pokemonId = Number(body.pokemon_id);
          const moveId = Number(body.move_id);
          const generation = Number(body.generation);
          const versionGroup = cleanString(body.version_group, 100);
          const learnMethod = cleanString(body.learn_method, 50);
          const level = body.level == null ? null : Number(body.level);
          const machineName = cleanString(body.machine_name, 100);
          const note = cleanString(body.note, 500);

          if (
            !Number.isInteger(pokemonId) || pokemonId < 1 ||
            !Number.isInteger(moveId) || moveId < 1 ||
            !Number.isInteger(generation) || generation < 1 ||
            !versionGroup || !learnMethod
          ) {
            return json({ error: "포켓몬, 기술, 세대, 게임 버전, 습득 방법을 확인해 주세요." }, 400, cors);
          }

          if (level !== null && (!Number.isInteger(level) || level < 0)) {
            return json({ error: "습득 레벨이 올바르지 않습니다." }, 400, cors);
          }

          const result = await env.DB.prepare(`
            INSERT INTO pokemon_main_moves
            (pokemon_id, move_id, generation, version_group, learn_method, level, machine_name, note)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          `).bind(
            pokemonId, moveId, generation, versionGroup,
            learnMethod, level, machineName, note
          ).run();

          return json({ ok: true, id: result.meta.last_row_id }, 201, cors);
        }
                // 본가 기술 습득 정보 수정
        const learnsetEdit = path.match(/^\/api\/admin\/main-learnsets\/(\d+)$/);

        if (learnsetEdit && request.method === "PUT") {
          const body = await request.json();

          const pokemonId = Number(body.pokemon_id);
          const moveId = Number(body.move_id);
          const generation = Number(body.generation);
          const versionGroup = cleanString(body.version_group, 100);
          const learnMethod = cleanString(body.learn_method, 50);
          const level = body.level == null || body.level === ""
            ? null : Number(body.level);
          const machineName = cleanString(body.machine_name, 100);
          const note = cleanString(body.note, 500);

          if (
            !Number.isInteger(pokemonId) || pokemonId < 1 ||
            !Number.isInteger(moveId) || moveId < 1 ||
            !Number.isInteger(generation) || generation < 1 ||
            !versionGroup || !learnMethod ||
            (level !== null && (!Number.isInteger(level) || level < 0))
          ) {
            return json({ error: "기술 습득 정보를 확인해 주세요." }, 400, cors);
          }

          const result = await env.DB.prepare(`
            UPDATE pokemon_main_moves
            SET pokemon_id=?, move_id=?, generation=?,
                version_group=?, learn_method=?, level=?,
                machine_name=?, note=?
            WHERE id=?
          `).bind(
            pokemonId, moveId, generation, versionGroup,
            learnMethod, level, machineName, note,
            Number(learnsetEdit[1])
          ).run();

          if (!result.meta.changes) {
            return json({ error: "기술 습득 정보를 찾을 수 없습니다." }, 404, cors);
          }

          return json({ ok: true }, 200, cors);
        }

        // 본가 기술 습득 정보 삭제
        if (learnsetEdit && request.method === "DELETE") {
          const result = await env.DB.prepare(`
            DELETE FROM pokemon_main_moves WHERE id=?
          `).bind(Number(learnsetEdit[1])).run();

          if (!result.meta.changes) {
            return json({ error: "기술 습득 정보를 찾을 수 없습니다." }, 404, cors);
          }

          return json({ ok: true }, 200, cors);
        }

                // 리전폼 및 특수폼 조회
        if (path === "/api/admin/forms" && request.method === "GET") {
          const result = await env.DB.prepare(`
            SELECT f.*, p.korean_name, p.national_number
            FROM pokemon_forms f
            LEFT JOIN pokemon p ON p.id = f.pokemon_id
            ORDER BY p.national_number, f.form_name
          `).all();

          return json({ items: result.results || [] }, 200, cors);
        }

        // 리전폼 및 특수폼 등록
        if (path === "/api/admin/forms" && request.method === "POST") {
          const body = await request.json();

          const pokemonId = Number(body.pokemon_id);
          const formName = cleanString(body.form_name, 100);
          const formNameEn = cleanString(body.form_name_en, 100);
          const formCategory = cleanString(body.form_category, 50);
          const region = cleanString(body.region, 80);
          const type1 = cleanString(body.type1, 30);
          const type2 = cleanString(body.type2, 30);
          const imageUrl = cleanString(body.image_url, 1000);
          const description = cleanString(body.description, 2000);
          const isPublished = body.is_published ? 1 : 0;
          const existingForm = await env.DB.prepare(`
  SELECT id
  FROM pokemon_forms
  WHERE pokemon_id = ?
    AND form_name = ?
    AND form_category = ?
`).bind(
  pokemonId,
  formName,
  formCategory
).first();

if (existingForm) {
  return json({
    ok: true,
    duplicated: true,
    id: existingForm.id
  }, 200, cors);
}

          if (
            !Number.isInteger(pokemonId) || pokemonId < 1 ||
            !formName || !formCategory
          ) {
            return json({ error: "포켓몬 ID, 폼 이름, 폼 종류를 입력해 주세요." }, 400, cors);
          }

          const result = await env.DB.prepare(`
            INSERT INTO pokemon_forms
            (pokemon_id, form_name, form_name_en, form_category,
             region, type1, type2, image_url, description, is_published)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).bind(
            pokemonId, formName, formNameEn, formCategory,
            region, type1, type2, imageUrl, description, isPublished
          ).run();

          return json({ ok: true, id: result.meta.last_row_id }, 201, cors);
        }
                // 리전폼 및 특수폼 수정
        const formEdit = path.match(/^\/api\/admin\/forms\/(\d+)$/);

        if (formEdit && request.method === "PUT") {
          const body = await request.json();

          const pokemonId = Number(body.pokemon_id);
          const formName = cleanString(body.form_name, 100);
          const formNameEn = cleanString(body.form_name_en, 100);
          const formCategory = cleanString(body.form_category, 50);
          const region = cleanString(body.region, 80);
          const type1 = cleanString(body.type1, 30);
          const type2 = cleanString(body.type2, 30);
          const imageUrl = cleanString(body.image_url, 1000);
          const description = cleanString(body.description, 2000);
          const isPublished = body.is_published ? 1 : 0;

          if (
            !Number.isInteger(pokemonId) || pokemonId < 1 ||
            !formName || !formCategory
          ) {
            return json({ error: "폼 정보를 확인해 주세요." }, 400, cors);
          }

          const result = await env.DB.prepare(`
            UPDATE pokemon_forms
            SET pokemon_id=?, form_name=?, form_name_en=?,
                form_category=?, region=?, type1=?, type2=?,
                image_url=?, description=?, is_published=?
            WHERE id=?
          `).bind(
            pokemonId, formName, formNameEn, formCategory,
            region, type1, type2, imageUrl, description,
            isPublished, Number(formEdit[1])
          ).run();

          if (!result.meta.changes) {
            return json({ error: "폼 정보를 찾을 수 없습니다." }, 404, cors);
          }

          return json({ ok: true }, 200, cors);
        }

        // 리전폼 및 특수폼 삭제
        if (formEdit && request.method === "DELETE") {
          const result = await env.DB.prepare(`
            DELETE FROM pokemon_forms WHERE id=?
          `).bind(Number(formEdit[1])).run();

          if (!result.meta.changes) {
            return json({ error: "폼 정보를 찾을 수 없습니다." }, 404, cors);
          }

          return json({ ok: true }, 200, cors);
        }

                // 코스튬 포켓몬 목록 조회
        if (path === "/api/admin/costumes" && request.method === "GET") {
          const result = await env.DB.prepare(`
            SELECT c.*, p.korean_name, p.national_number
            FROM pokemon_costumes c
            LEFT JOIN pokemon p ON p.id = c.pokemon_id
            ORDER BY p.national_number, c.costume_name
          `).all();

          return json({ items: result.results || [] }, 200, cors);
        }

        // 코스튬 포켓몬 등록
        if (path === "/api/admin/costumes" && request.method === "POST") {
          const body = await request.json();

          const pokemonId = Number(body.pokemon_id);
          const costumeName = cleanString(body.costume_name, 100);
          const costumeNameEn = cleanString(body.costume_name_en, 100);
          const eventName = cleanString(body.event_name, 150);
          const releaseDate = cleanString(body.release_date, 30);
          const imageUrl = cleanString(body.image_url, 1000);
          const isShinyAvailable = body.is_shiny_available ? 1 : 0;
          const isPublished = body.is_published ? 1 : 0;
          const description = cleanString(body.description, 2000);

          if (
            !Number.isInteger(pokemonId) || pokemonId < 1 ||
            !costumeName
          ) {
            return json({ error: "포켓몬 ID와 코스튬 이름을 입력해 주세요." }, 400, cors);
          }

          const result = await env.DB.prepare(`
            INSERT INTO pokemon_costumes
            (pokemon_id, costume_name, costume_name_en, event_name,
             release_date, image_url, is_shiny_available, is_published, description)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).bind(
            pokemonId, costumeName, costumeNameEn, eventName,
            releaseDate, imageUrl, isShinyAvailable, isPublished, description
          ).run();

          return json({ ok: true, id: result.meta.last_row_id }, 201, cors);
        }
                // 코스튬 포켓몬 수정
        const costumeEdit = path.match(/^\/api\/admin\/costumes\/(\d+)$/);

        if (costumeEdit && request.method === "PUT") {
          const body = await request.json();

          const pokemonId = Number(body.pokemon_id);
          const costumeName = cleanString(body.costume_name, 100);
          const costumeNameEn = cleanString(body.costume_name_en, 100);
          const eventName = cleanString(body.event_name, 150);
          const releaseDate = cleanString(body.release_date, 30);
          const imageUrl = cleanString(body.image_url, 1000);
          const isShinyAvailable = body.is_shiny_available ? 1 : 0;
          const isPublished = body.is_published ? 1 : 0;
          const description = cleanString(body.description, 2000);

          if (
            !Number.isInteger(pokemonId) || pokemonId < 1 ||
            !costumeName
          ) {
            return json({ error: "코스튬 정보를 확인해 주세요." }, 400, cors);
          }

          const result = await env.DB.prepare(`
            UPDATE pokemon_costumes
            SET pokemon_id=?, costume_name=?, costume_name_en=?,
                event_name=?, release_date=?, image_url=?,
                is_shiny_available=?, is_published=?, description=?
            WHERE id=?
          `).bind(
            pokemonId, costumeName, costumeNameEn,
            eventName, releaseDate, imageUrl,
            isShinyAvailable, isPublished, description,
            Number(costumeEdit[1])
          ).run();

          if (!result.meta.changes) {
            return json({ error: "코스튬 정보를 찾을 수 없습니다." }, 404, cors);
          }

          return json({ ok: true }, 200, cors);
        }

        // 코스튬 포켓몬 삭제
        if (costumeEdit && request.method === "DELETE") {
          const result = await env.DB.prepare(`
            DELETE FROM pokemon_costumes WHERE id=?
          `).bind(Number(costumeEdit[1])).run();

          if (!result.meta.changes) {
            return json({ error: "코스튬 정보를 찾을 수 없습니다." }, 404, cors);
          }

          return json({ ok: true }, 200, cors);
        }

                // 메가진화 및 원시회귀 조회
        if (path === "/api/admin/transformations" && request.method === "GET") {
          const result = await env.DB.prepare(`
            SELECT t.*, p.korean_name, p.national_number
            FROM pokemon_transformations t
            LEFT JOIN pokemon p ON p.id = t.pokemon_id
            ORDER BY p.national_number, t.transformation_name
          `).all();

          return json({ items: result.results || [] }, 200, cors);
        }

        // 메가진화 및 원시회귀 등록
        if (path === "/api/admin/transformations" && request.method === "POST") {
          const body = await request.json();

          const pokemonId = Number(body.pokemon_id);
          const transformationType = cleanString(body.transformation_type, 50);
          const transformationName = cleanString(body.transformation_name, 100);
          const targetFormName = cleanString(body.target_form_name, 100);
          const type1 = cleanString(body.type1, 30);
          const type2 = cleanString(body.type2, 30);
          const imageUrl = cleanString(body.image_url, 1000);
          const requiredEnergy = body.required_energy == null
            ? null : Number(body.required_energy);
          const description = cleanString(body.description, 2000);
          const isPublished = body.is_published ? 1 : 0;

          if (
            !Number.isInteger(pokemonId) || pokemonId < 1 ||
            !transformationType || !transformationName
          ) {
            return json({ error: "포켓몬 ID, 변신 종류, 변신 이름을 입력해 주세요." }, 400, cors);
          }

          if (requiredEnergy !== null &&
              (!Number.isFinite(requiredEnergy) || requiredEnergy < 0)) {
            return json({ error: "필요 에너지 값이 올바르지 않습니다." }, 400, cors);
          }

          const result = await env.DB.prepare(`
            INSERT INTO pokemon_transformations
            (pokemon_id, transformation_type, transformation_name,
             target_form_name, type1, type2, image_url,
             required_energy, description, is_published)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).bind(
            pokemonId, transformationType, transformationName,
            targetFormName, type1, type2, imageUrl,
            requiredEnergy, description, isPublished
          ).run();

          return json({ ok: true, id: result.meta.last_row_id }, 201, cors);
        }
                // 메가진화 및 원시회귀 수정
        const transformationEdit = path.match(/^\/api\/admin\/transformations\/(\d+)$/);

        if (transformationEdit && request.method === "PUT") {
          const body = await request.json();

          const pokemonId = Number(body.pokemon_id);
          const transformationType = cleanString(body.transformation_type, 50);
          const transformationName = cleanString(body.transformation_name, 100);
          const targetFormName = cleanString(body.target_form_name, 100);
          const type1 = cleanString(body.type1, 30);
          const type2 = cleanString(body.type2, 30);
          const imageUrl = cleanString(body.image_url, 1000);
          const requiredEnergy = body.required_energy == null || body.required_energy === ""
            ? null : Number(body.required_energy);
          const description = cleanString(body.description, 2000);
          const isPublished = body.is_published ? 1 : 0;

          if (
            !Number.isInteger(pokemonId) || pokemonId < 1 ||
            !transformationType || !transformationName
          ) {
            return json({ error: "진화 정보를 확인해 주세요." }, 400, cors);
          }

          if (requiredEnergy !== null &&
              (!Number.isFinite(requiredEnergy) || requiredEnergy < 0)) {
            return json({ error: "필요 에너지 값이 올바르지 않습니다." }, 400, cors);
          }

          const result = await env.DB.prepare(`
            UPDATE pokemon_transformations
            SET pokemon_id=?, transformation_type=?, transformation_name=?,
                target_form_name=?, type1=?, type2=?, image_url=?,
                required_energy=?, description=?, is_published=?
            WHERE id=?
          `).bind(
            pokemonId, transformationType, transformationName,
            targetFormName, type1, type2, imageUrl,
            requiredEnergy, description, isPublished,
            Number(transformationEdit[1])
          ).run();

          if (!result.meta.changes) {
            return json({ error: "진화 정보를 찾을 수 없습니다." }, 404, cors);
          }

          return json({ ok: true }, 200, cors);
        }

        // 메가진화 및 원시회귀 삭제
        if (transformationEdit && request.method === "DELETE") {
          const result = await env.DB.prepare(`
            DELETE FROM pokemon_transformations WHERE id=?
          `).bind(Number(transformationEdit[1])).run();

          if (!result.meta.changes) {
            return json({ error: "진화 정보를 찾을 수 없습니다." }, 404, cors);
          }

          return json({ ok: true }, 200, cors);
        }

                // 본가 게임별 도감 설명 조회
        if (path === "/api/admin/descriptions" && request.method === "GET") {
          const result = await env.DB.prepare(`
            SELECT d.*, p.korean_name, p.national_number
            FROM pokemon_descriptions d
            LEFT JOIN pokemon p ON p.id = d.pokemon_id
            ORDER BY p.national_number, d.generation, d.game_title
          `).all();

          return json({ items: result.results || [] }, 200, cors);
        }

        // 본가 게임별 도감 설명 등록
        if (path === "/api/admin/descriptions" && request.method === "POST") {
          const body = await request.json();

          const pokemonId = Number(body.pokemon_id);
          const gameTitle = cleanString(body.game_title, 100);
          const generation = body.generation == null
            ? null : Number(body.generation);
          const description = cleanString(body.description, 5000);
          const language = cleanString(body.language, 10) || "ko";

          if (
            !Number.isInteger(pokemonId) || pokemonId < 1 ||
            !gameTitle || !description
          ) {
            return json({ error: "포켓몬 ID, 게임 이름, 도감 설명을 입력해 주세요." }, 400, cors);
          }

          if (generation !== null &&
              (!Number.isInteger(generation) || generation < 1)) {
            return json({ error: "세대 값이 올바르지 않습니다." }, 400, cors);
          }

          const result = await env.DB.prepare(`
            INSERT INTO pokemon_descriptions
            (pokemon_id, game_title, generation, description, language)
            VALUES (?, ?, ?, ?, ?)
          `).bind(
            pokemonId, gameTitle, generation, description, language
          ).run();

          return json({ ok: true, id: result.meta.last_row_id }, 201, cors);
        }
                // 본가 게임별 도감 설명 수정
        const descriptionEdit = path.match(/^\/api\/admin\/descriptions\/(\d+)$/);

        if (descriptionEdit && request.method === "PUT") {
          const body = await request.json();

          const pokemonId = Number(body.pokemon_id);
          const gameTitle = cleanString(body.game_title, 100);
          const generation = body.generation == null || body.generation === ""
            ? null : Number(body.generation);
          const description = cleanString(body.description, 5000);
          const language = cleanString(body.language, 10) || "ko";

          if (
            !Number.isInteger(pokemonId) || pokemonId < 1 ||
            !gameTitle || !description ||
            (generation !== null &&
              (!Number.isInteger(generation) || generation < 1))
          ) {
            return json({ error: "도감 설명 정보를 확인해 주세요." }, 400, cors);
          }

          const result = await env.DB.prepare(`
            UPDATE pokemon_descriptions
            SET pokemon_id=?, game_title=?, generation=?,
                description=?, language=?
            WHERE id=?
          `).bind(
            pokemonId, gameTitle, generation,
            description, language,
            Number(descriptionEdit[1])
          ).run();

          if (!result.meta.changes) {
            return json({ error: "도감 설명을 찾을 수 없습니다." }, 404, cors);
          }

          return json({ ok: true }, 200, cors);
        }

        // 본가 게임별 도감 설명 삭제
        if (descriptionEdit && request.method === "DELETE") {
          const result = await env.DB.prepare(`
            DELETE FROM pokemon_descriptions WHERE id=?
          `).bind(Number(descriptionEdit[1])).run();

          if (!result.meta.changes) {
            return json({ error: "도감 설명을 찾을 수 없습니다." }, 404, cors);
          }

          return json({ ok: true }, 200, cors);
        }

        
        if (path === "/api/admin/pokemon/sync-public" && request.method === "POST") {
          const body = await request.json().catch(() => ({}));
          const items = Array.isArray(body.items) ? body.items : [];
          if (!items.length || items.length > 100) {
            return json({ error: "동기화 항목은 1개 이상 100개 이하로 보내 주세요." }, 400, cors);
          }

          const existingResult = await env.DB.prepare("SELECT id, slug FROM pokemon").all();
          const existingBySlug = new Map((existingResult.results || []).map(row => [String(row.slug), Number(row.id)]));
          const existingById = new Map((existingResult.results || []).map(row => [Number(row.id), String(row.slug)]));
          const insertStatements = [];
          let skipped = 0;

          for (const raw of items) {
            const p = validPokemon(raw);
            if (!p || !p.is_published) { skipped++; continue; }
            if (existingBySlug.has(p.slug)) continue;

            const requestedId = Number(raw.id);
            const useRequestedId = Number.isSafeInteger(requestedId) && requestedId > 0 && !existingById.has(requestedId);
            const columns = useRequestedId
              ? "id,national_number,slug,korean_name,english_name,form_name,is_base_form,gender_form,generation,region,image_url,shiny_image_url,type1,type2,description,is_published,sort_order,rarity_category,trade_status,updated_at"
              : "national_number,slug,korean_name,english_name,form_name,is_base_form,gender_form,generation,region,image_url,shiny_image_url,type1,type2,description,is_published,sort_order,rarity_category,trade_status,updated_at";
            const placeholders = useRequestedId
              ? "?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP"
              : "?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP";
            const values = [
              ...(useRequestedId ? [requestedId] : []),
              p.national_number,p.slug,p.korean_name,p.english_name,p.form_name,p.is_base_form,p.gender_form,
              p.generation,p.region,p.image_url,p.shiny_image_url,p.type1,p.type2,p.description,p.is_published,
              p.sort_order,p.rarity_category||"일반",p.trade_status||"미설정"
            ];
            insertStatements.push(env.DB.prepare(
              `INSERT OR IGNORE INTO pokemon (${columns}) VALUES (${placeholders})`
            ).bind(...values));
            existingBySlug.set(p.slug, useRequestedId ? requestedId : -1);
            if (useRequestedId) existingById.set(requestedId, p.slug);
          }

          let inserted = 0;
          for (let offset = 0; offset < insertStatements.length; offset += 50) {
            const results = await env.DB.batch(insertStatements.slice(offset, offset + 50));
            inserted += results.reduce((sum, result) => sum + (result.meta?.changes || 0), 0);
          }

          const allRows = await env.DB.prepare("SELECT id, slug FROM pokemon").all();
          const idBySlug = new Map((allRows.results || []).map(row => [String(row.slug), Number(row.id)]));
          const categoryStatements = [];
          for (const raw of items) {
            const p = validPokemon(raw);
            if (!p || !p.form_categories.length) continue;
            const pokemonId = idBySlug.get(p.slug);
            if (!pokemonId) continue;
            for (const category of p.form_categories) {
              categoryStatements.push(env.DB.prepare(
                "INSERT OR IGNORE INTO pokemon_form_categories (pokemon_id, category) VALUES (?, ?)"
              ).bind(pokemonId, category));
            }
          }
          for (let offset = 0; offset < categoryStatements.length; offset += 50) {
            await env.DB.batch(categoryStatements.slice(offset, offset + 50));
          }

          return json({ ok: true, received: items.length, inserted, already_exists: items.length - inserted - skipped, skipped }, 200, cors);
        }
        if (path === "/api/admin/pokemon" && request.method === "GET") {
          const [pokemonResult, categoryResult] = await Promise.all([
            env.DB.prepare("SELECT * FROM pokemon ORDER BY national_number, sort_order, id").all(),
            env.DB.prepare("SELECT pokemon_id, category FROM pokemon_form_categories ORDER BY pokemon_id, category").all()
          ]);
          const categoriesByPokemon = new Map();
          for (const row of categoryResult.results || []) {
            const categories = categoriesByPokemon.get(Number(row.pokemon_id)) || [];
            categories.push(row.category);
            categoriesByPokemon.set(Number(row.pokemon_id), categories);
          }
          return json({
            items: (pokemonResult.results || []).map(pokemon => ({
              ...pokemon,
              form_categories: categoriesByPokemon.get(Number(pokemon.id)) || []
            }))
          }, 200, cors);
        }
        if (path === "/api/admin/pokemon" && request.method === "POST") {
          const body = await request.json();
          const p = validPokemon(body);
          if (!p) return json({ error: "도감 번호, 이름, 영문 소문자 slug를 확인해 주세요." }, 400, cors);
          const result = await env.DB.prepare(`
         INSERT INTO pokemon (
  national_number,
  slug,
  korean_name,
  english_name,
  form_name,
  is_base_form,
  gender_form,
  generation,
  region,
  image_url,
  shiny_image_url,
  type1,
  type2,
  description,
  is_published,
  sort_order,
  rarity_category,
  trade_status,
  updated_at
)
VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP)
`).bind(
  p.national_number,
  p.slug,
  p.korean_name,
  p.english_name,
  p.form_name,
  p.is_base_form,
  p.gender_form,
  p.generation,
  p.region,
  p.image_url,
  p.shiny_image_url,
  p.type1,
  p.type2,
  p.description,
  p.is_published,
  p.sort_order,
  p.rarity_category || "일반",
  p.trade_status || "미설정"
).run();
          const pokemonId = result.meta.last_row_id;
          if (p.form_categories.length) {
            await env.DB.batch(p.form_categories.map(category => env.DB.prepare(`
              INSERT OR IGNORE INTO pokemon_form_categories (pokemon_id, category)
              VALUES (?, ?)
            `).bind(pokemonId, category)));
          }
          return json({ ok: true, id: pokemonId }, 201, cors);
        }
        const edit = path.match(/^\/api\/admin\/pokemon\/(\d+)$/);
        if (edit && request.method === "PUT") {
          const pokemonId = Number(edit[1]);
          const p = validPokemon(await request.json());
          if (!Number.isInteger(pokemonId) || pokemonId <= 0) return json({ error: "포켓몬 ID가 올바르지 않습니다." }, 400, cors);
          if (!p) return json({ error: "입력값을 확인해 주세요." }, 400, cors);
          const existing = await env.DB.prepare("SELECT id FROM pokemon WHERE id=?").bind(pokemonId).first();
          if (!existing) return json({ error: "수정할 포켓몬을 찾을 수 없습니다. 목록을 새로고침해 주세요." }, 404, cors);
          await env.DB.prepare(`
            UPDATE pokemon SET national_number=?,slug=?,korean_name=?,english_name=?,form_name=?,is_base_form=?,gender_form=?,generation=?,region=?,image_url=?,shiny_image_url=?,type1=?,type2=?,description=?,is_published=?,sort_order=?,rarity_category=?,trade_status=?,updated_at=CURRENT_TIMESTAMP WHERE id=?
          `).bind(p.national_number,p.slug,p.korean_name,p.english_name,p.form_name,p.is_base_form,p.gender_form,p.generation,p.region,p.image_url,p.shiny_image_url,p.type1,p.type2,p.description,p.is_published,p.sort_order,p.rarity_category||"일반",p.trade_status||"미설정",pokemonId).run();
          await env.DB.prepare("DELETE FROM pokemon_form_categories WHERE pokemon_id=?").bind(pokemonId).run();
          if (p.form_categories.length) {
            await env.DB.batch(p.form_categories.map(category => env.DB.prepare(`
              INSERT OR IGNORE INTO pokemon_form_categories (pokemon_id, category)
              VALUES (?, ?)
            `).bind(pokemonId, category)));
          }
          const updated = await env.DB.prepare("SELECT * FROM pokemon WHERE id=?").bind(pokemonId).first();
          return json({ ok: true, id: pokemonId, item: updated }, 200, cors);
        }
        if (edit && request.method === "DELETE") {
          await env.DB.prepare("DELETE FROM pokemon WHERE id=?").bind(Number(edit[1])).run();
          return json({ ok: true }, 200, cors);
        }
      }
      return json({ error: "요청한 경로를 찾을 수 없습니다." }, 404, cors);
    } catch (e) {
      console.error("Request failed:", e);
      return json({ error: "서버 처리 중 오류가 발생했습니다." }, 500, cors);
    }
  }
};
