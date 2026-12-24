// 배포 후 본인의 Cloudflare Worker 주소로 바꾸세요.
const API_BASE = location.origin;
const WORKER_BASE = "https://pokedex-pokemon-go-private.gaiogaang16.workers.dev";
const $ = (id) => document.getElementById(id);
const dialog = $("adminDialog");
let adminItems = [];
function adminPokemonIdentityKey(item) {
  const normalize = value => {
    const text = String(value ?? "").normalize("NFKC").trim().toLowerCase().replace(/[\s_-]+/g, "");
    return ["", "normal", "standard", "기본", "기본폼"].includes(text) ? "기본폼" : text;
  };
  let number = Number(item.national_number) || 0;
  let form = normalize(item.form_name || "기본폼");
  let slug = normalize(item.slug || "");
  const koreanName = normalize(item.korean_name || "");
  const englishName = normalize(item.english_name || "");
  const name = koreanName || englishName;
  // Mega Delphox was incorrectly stored under Fennekin's number (653).
  // Normalize the identity so stale D1 and corrected static rows cannot appear twice.
  if (number === 653 && (koreanName.includes("메가마폭시") || englishName.includes("megadelphox") || slug.includes("megadelphox"))) number = 655;
  // Match Mega/Primal as standalone tokens. "Meganium" and "Yanmega"
  // contain those letters but are not Mega forms; "Mega Meganium" is.
  const isMega = form.includes("메가진화") || form.includes("원시회귀") ||
    /(?:^|[^a-z])(?:mega|primal)(?:[^a-z]|$)/i.test(String(item.english_name || "") + " " + String(item.slug || ""));
  if (isMega) {
    const variant = /(?:x|엑스)$/.test(koreanName) || /(?:mega)?(?:charizard|raichu|mewtwo)x$/.test(slug) ? "x"
      : /(?:y|와이)$/.test(koreanName) || /(?:mega)?(?:charizard|raichu|mewtwo)y$/.test(slug) ? "y"
      : /z$/.test(koreanName) || /z$/.test(englishName) || /z$/.test(slug) ? "z" : "mega";
    // Keep distinct sub-forms that share the Mega category (for example,
    // Mega Tatsugiri's 젖힌/늘어진/뻗은 forms and Magearna's 500년전 form).
    const megaFormDetail = /^(?:메가진화|원시회귀)(?:[xyz])?$/.test(form) ||
      ["mega", "primal"].includes(form) ? "" : form;
    return [number, "메가진화", variant, megaFormDetail, normalize(item.gender_form || "")].join(":");
  }
  // GO treats Dialga Altered and Arceus Normal as their default Pokédex entries.
  if (number === 483 && ["어나더", "어나더폼", "altered", "alteredforme"].includes(form)) {
    form = "기본폼"; slug = "dialga";
  }
  if (number === 493 && (["노말", "노말폼", "노말타입", "노말타입폼", "normal", "normalform", "normaltype"].includes(form) ||
      /(?:^|-)normal(?:-type)?$/.test(String(item.slug || "").toLowerCase()) ||
      /(?:^|-)normal(?:-type)?$/.test(String(item.english_name || "").toLowerCase()))) {
    form = "기본폼"; slug = "arceus";
  }
  if (number === 888 || number === 889) {
    const sourceForm = [form, String(item.slug || ""), String(item.english_name || ""), String(item.korean_name || "")]
      .join(" ").normalize("NFKC").toLowerCase().replace(/[\s_-]+/g, "");
    if (number === 888 && (form.includes("검왕") || /crownedsword|검왕/.test(sourceForm))) {
      form = "검왕"; slug = "zacian-crowned";
    } else if (number === 889 && (form.includes("방패왕") || /crownedshield|방패왕/.test(sourceForm))) {
      form = "방패왕"; slug = "zamazenta-crowned";
    } else if (number === 889) {
      // Zamazenta's default form is displayed as Hero of Many Battles.
      form = "역전의용사"; slug = "zamazenta";
    } else if (form.includes("역전의용사") || form === "기본폼" ||
      /hero(?:ofmanybattles)?|역전의용사/.test(sourceForm)) {
      // Zacian Hero of Many Battles remains its named default GO form.
      form = "역전의용사"; slug = "zacian";
    }
  }
  return [number, form, slug || "폼미지정", normalize(item.gender_form || "")].join(":");
}
function findDuplicateAdminPokemon(items) {
  const seen = new Map();
  const duplicates = [];
  for (const item of items) {
    const key = adminPokemonIdentityKey(item);
    if (seen.has(key)) duplicates.push({item, original: seen.get(key)});
    else seen.set(key, item);
  }
  return duplicates;
}
let adminPokemonPickerItems = [];
let adminGoStats = [];
let publishedPokemonIndexPromise;
let publicSnapshotPromise;
let publicPokemonSnapshot = [];
let detailDataPromise;
let autoOpenedSharedPokemon = false;
const mainMoveShardCache = new Map();
let publicMainMoveDexPromise = null;
let currentAccount = null;
let currentAdmin = false;
let ownedSpeciesIds = new Set();
let ownedSaveQueue = Promise.resolve();
const GO_LEVEL_CPM = [0,.094,.16639787,.21573247,.25572005,.29024988,.3210876,.34921268,.3752356,.39956728,.4225,.44310755,.4627984,.48168495,.49985844,.51739395,.5343543,.5507927,.5667545,.5822789,.5974,.6121573,.6265671,.64065295,.65443563,.667934,.6811649,.69414365,.7068842,.7193991,.7317,.7377695,.74378943,.74976104,.7556855,.76156384,.76739717,.7731865,.77893275,.784637,.7903,.79530001,.8003,.8053,.81029999,.81529999,.82029999,.82529999,.83029999,.83529999,.84029999,.84529999];
function goCpmAtLevel(level) {
  const numericLevel = Number(level);
  if (!Number.isFinite(numericLevel) || numericLevel < 1 || numericLevel > 51) return null;
  if (Number.isInteger(numericLevel)) return GO_LEVEL_CPM[numericLevel] || null;
  const lower = Math.floor(numericLevel);
  const upper = Math.ceil(numericLevel);
  const lowCpm = GO_LEVEL_CPM[lower];
  const highCpm = GO_LEVEL_CPM[upper];
  if (!lowCpm || !highCpm) return null;
  return Math.sqrt((lowCpm * lowCpm + highCpm * highCpm) / 2);
}
function goCpAtLevel(stats, level, attackIV = 15, defenseIV = 15, staminaIV = 15) {
  const cpm = goCpmAtLevel(level);
  if (!cpm || stats?.attack == null || stats?.defense == null || stats?.stamina == null) return null;
  const cp = Math.floor((Number(stats.attack) + attackIV) * Math.sqrt(Number(stats.defense) + defenseIV) * Math.sqrt(Number(stats.stamina) + staminaIV) * cpm * cpm / 10);
  const hp = Math.floor((Number(stats.stamina) + staminaIV) * cpm);
  return { cp: Math.max(10, cp), hp: Math.max(10, hp) };
}
function formatGoLevel(level) { return Number.isInteger(Number(level)) ? String(level) : Number(level).toFixed(1); }
function renderIvPowerUpTable(stats, attackIV, defenseIV, staminaIV) {
  const levels = [];
  for (let level = 1; level <= 51; level += 0.5) levels.push(Number(level.toFixed(1)));
  return `<section class="iv-powerup-section"><h3>레벨별 강화 예상 CP · HP</h3><p class="level-cp-basis"><strong>IV ${attackIV}/${defenseIV}/${staminaIV}</strong><span>레벨 1부터 0.5레벨 단위 · 51은 베스트 파트너 적용</span></p><div class="level-cp-grid"><table><thead><tr><th>포켓몬 레벨</th><th>예상 CP</th><th>예상 HP</th></tr></thead><tbody>${levels.map(level => {
    const value = goCpAtLevel(stats, level, attackIV, defenseIV, staminaIV);
    return `<tr class="${level === 1 ? "is-current-level" : ""}"><th>${formatGoLevel(level)}${level === 51 ? "*" : ""}</th><td>${value?.cp ?? "-"}</td><td>${value?.hp ?? "-"}</td></tr>`;
  }).join("")}</tbody></table></div><p class="muted">* 레벨 51은 베스트 파트너 상태에서만 적용됩니다. CP·HP는 게임 내 반올림 규칙에 따른 예상치입니다.</p></section>`;
}
let adminDataLoaded = false;
let adminLoadPromise = null;

const OFFLINE_DB_NAME = "pokedex-offline-v1";
const OFFLINE_DB_STORE = "records";
let offlineDbPromise;
let offlineWriteSyncPromise;
const offlineMemory = new Map();

function openOfflineDb() {
  if (!offlineDbPromise) {
    offlineDbPromise = new Promise(resolve => {
      if (!window.indexedDB) return resolve(null);
      const request = indexedDB.open(OFFLINE_DB_NAME, 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(OFFLINE_DB_STORE)) request.result.createObjectStore(OFFLINE_DB_STORE);
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = request.onblocked = () => resolve(null);
    });
  }
  return offlineDbPromise;
}
async function offlineGet(key) {
  if (offlineMemory.has(key)) return offlineMemory.get(key);
  const db = await openOfflineDb();
  if (!db) return null;
  return new Promise(resolve => {
    try {
      const request = db.transaction(OFFLINE_DB_STORE, "readonly").objectStore(OFFLINE_DB_STORE).get(key);
      request.onsuccess = () => {
        const value = request.result ?? null;
        if (value !== null) offlineMemory.set(key, value);
        resolve(value);
      };
      request.onerror = () => resolve(null);
    } catch { resolve(null); }
  });
}
async function offlineSet(key, value) {
  offlineMemory.set(key, value);
  const db = await openOfflineDb();
  if (!db) return false;
  return new Promise(resolve => {
    try {
      const request = db.transaction(OFFLINE_DB_STORE, "readwrite").objectStore(OFFLINE_DB_STORE).put(value, key);
      request.onsuccess = () => resolve(true);
      request.onerror = () => resolve(false);
    } catch { resolve(false); }
  });
}
function readOfflineQueue() { return offlineGet("writeQueue").then(value => Array.isArray(value) ? value : []); }
function saveOfflinePokemon(item) {
  return offlineGet("publishedPokemonIndex").then(async cached => {
    let items = Array.isArray(cached) ? cached : [];
    const id = Number(item.id);
    items = items.filter(row => Number(row.id) !== id);
    if (item.is_published === true || Number(item.is_published) === 1) items.push({...item, is_base_form: item.is_base_form ? 1 : 0, is_published: 1});
    await offlineSet("publishedPokemonIndex", items);
  });
}
function saveOfflineGoStats(stats) {
  return offlineGet("goData").then(async go => {
    const data = go || {pokemon_go_stats: [], pokemon_go_moves: [], pokemon_go_learnsets: [], pokemon_go_recommendations: []};
    const current = (data.pokemon_go_stats || []).find(row => Number(row.pokemon_id) === Number(stats.pokemon_id)) || {};
    const merged = {...current, ...stats};
    for (const field of ["attack", "defense", "stamina", "max_cp", "max_hp", "buddy_distance"]) {
      merged[field] = stats[field] ?? current[field] ?? null;
    }
    data.pokemon_go_stats = (data.pokemon_go_stats || []).filter(row => Number(row.pokemon_id) !== Number(stats.pokemon_id)).concat(merged);
    const overrides = (await offlineGet("goStatsOverrides")) || [];
    const existingOverride = overrides.find(row => Number(row.pokemon_id) === Number(stats.pokemon_id)) || {};
    const mergedOverride = {...existingOverride, ...merged};
    await offlineSet("goStatsOverrides", overrides.filter(row => Number(row.pokemon_id) !== Number(stats.pokemon_id)).concat(mergedOverride));
    await offlineSet("goData", data);
  });
}
async function applyQueuedPokemonWrite(job) {
  if (job.method !== "DELETE") {
    const id = job.localId || job.body.id || Number(job.path.split("/").pop());
    await saveOfflinePokemon({...job.body, id});
  }
}
async function queueOfflineWrite(path, method, body) {
  const queue = await readOfflineQueue();
  const isNewPokemon = method === "POST" && path === "/api/admin/pokemon";
  const localId = isNewPokemon ? -Date.now() : null;
  const job = {path, method, body: body || {}, localId, queuedAt: Date.now()};
  queue.push(job);
  await offlineSet("writeQueue", queue);
  if (path === "/api/admin/pokemon" || /^\/api\/admin\/pokemon\/-?\d+$/.test(path)) await applyQueuedPokemonWrite(job);
  if (path === "/api/admin/go-stats" && method === "POST") await saveOfflineGoStats(job.body);
  return {ok: true, queued: true, ...(localId ? {id: localId} : {})};
}
function replaceQueuedPokemonIds(value, idMap) {
  if (!value || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(item => replaceQueuedPokemonIds(item, idMap));
  const result = {...value};
  for (const [key, item] of Object.entries(result)) {
    if (key === "pokemon_id" && idMap.has(Number(item))) result[key] = idMap.get(Number(item));
    else if (item && typeof item === "object") result[key] = replaceQueuedPokemonIds(item, idMap);
  }
  return result;
}
async function mergePendingOfflinePokemon(serverItems) {
  const queue = await readOfflineQueue();
  const pokemonJobs = queue.filter(job => job.path === "/api/admin/pokemon" || /^\/api\/admin\/pokemon\/-?\d+$/.test(job.path));
  if (!pokemonJobs.length) return serverItems;
  const cached = (await offlineGet("publishedPokemonIndex")) || [];
  const merged = new Map(serverItems.map(item => [Number(item.id), item]));
  for (const job of pokemonJobs) {
    const id = Number(job.localId || job.path.split("/").pop());
    const local = cached.find(item => Number(item.id) === id);
    if (!local || local.is_published === false || Number(local.is_published) === 0) merged.delete(id);
    else merged.set(id, local);
  }
  return [...merged.values()];
}
async function syncOfflineWrites() {
  if (!navigator.onLine || offlineWriteSyncPromise) return offlineWriteSyncPromise;
  offlineWriteSyncPromise = (async () => {
    const queue = await readOfflineQueue();
    if (!queue.length) return;
    const idMap = new Map();
    while (queue.length && navigator.onLine) {
      const job = queue[0];
      let path = job.path;
      for (const [localId, realId] of idMap) path = path.replace(`/${localId}`, `/${realId}`);
      const body = replaceQueuedPokemonIds(job.body, idMap);
      try {
        const response = await fetch(API_BASE + path, {
          method: job.method,
          credentials: "include",
          headers: {"Content-Type": "application/json"},
          body: job.method === "DELETE" ? undefined : JSON.stringify(body)
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) break;
        if (job.localId && data.id) {
          idMap.set(job.localId, Number(data.id));
          for (const pending of queue.slice(1)) {
            pending.path = pending.path.replace(`/${job.localId}`, `/${data.id}`);
            pending.body = replaceQueuedPokemonIds(pending.body, idMap);
          }
          await offlineSet("writeQueue", queue);
          const cached = (await offlineGet("publishedPokemonIndex")) || [];
          await offlineSet("publishedPokemonIndex", cached.map(item => Number(item.id) === Number(job.localId) ? {...item, id: Number(data.id)} : item));
          const go = await offlineGet("goData");
          if (go?.pokemon_go_stats) {
            go.pokemon_go_stats = go.pokemon_go_stats.map(row => Number(row.pokemon_id) === Number(job.localId) ? {...row, pokemon_id: Number(data.id)} : row);
            await offlineSet("goData", go);
          }
          const overrides = (await offlineGet("goStatsOverrides")) || [];
          await offlineSet("goStatsOverrides", overrides.map(row => Number(row.pokemon_id) === Number(job.localId) ? {...row, pokemon_id: Number(data.id)} : row));
        }
        queue.shift();
        await offlineSet("writeQueue", queue);
      } catch { break; }
    }
    window.dispatchEvent(new CustomEvent("pokedex-offline-sync", {detail: {remaining: queue.length}}));
  })().finally(() => { offlineWriteSyncPromise = null; });
  return offlineWriteSyncPromise;
}
window.addEventListener("online", syncOfflineWrites);
window.addEventListener("pokedex-offline-sync", event => {
  if (!event.detail.remaining) {
    if ($("adminMessage")) $("adminMessage").textContent = "오프라인에 저장한 변경사항을 온라인 서버에 동기화했습니다.";
    if (typeof invalidatePublicData === "function") invalidatePublicData();
  }
});

async function api(path, options = {}) {
  const method = String(options.method || "GET").toUpperCase();
  if (/^\/api\/admin\/pokemon\/-\d+$/.test(path) && method === "PUT") {
    const body = typeof options.body === "string" ? JSON.parse(options.body) : options.body;
    const queued = await queueOfflineWrite(path, method, body);
    if (navigator.onLine) void syncOfflineWrites();
    return queued;
  }
  let response;
  try {
    response = await fetch(API_BASE + path, {
      ...options,
      credentials: "include",
      headers: { "Content-Type": "application/json", ...(options.headers || {}) }
    });
  } catch (error) {
    const pokemonWrite = path === "/api/admin/pokemon" || /^\/api\/admin\/pokemon\/-?\d+$/.test(path);
    const statsWrite = path === "/api/admin/go-stats" && method === "POST";
    if (error.name !== "AbortError" && ((pokemonWrite && ["POST", "PUT"].includes(method)) || statsWrite)) {
      let body = options.body;
      try { body = typeof body === "string" ? JSON.parse(body) : body; } catch {}
      return queueOfflineWrite(path, method, body);
    }
    throw error;
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.detail ? `${data.error}: ${data.detail}` : data.error || `요청 실패 (${response.status})`);
    error.status = response.status;
    throw error;
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("API 응답 형식이 올바르지 않습니다.");
  return data;
}
if ("serviceWorker" in navigator && location.protocol === "https:") {
  navigator.serviceWorker.register("./sw.js").catch(() => {});
}
if (navigator.onLine) window.setTimeout(syncOfflineWrites, 0);
async function refreshD1Status() {
  const badges = [$("d1Status"), $("adminD1Status")].filter(Boolean);
  if (!badges.length) return;
  const setStatus = (state, detail = "") => badges.forEach(badge => {
    const online = state === "online";
    badge.classList.toggle("is-online", online);
    badge.classList.toggle("is-offline", !online);
    badge.classList.remove("is-checking");
    const label = badge.querySelector("span");
    if (label) label.textContent = online ? "온라인" : state === "timeout" ? "연결 지연" : "오프라인";
    badge.title = online ? "D1 연결됨" : detail || (state === "timeout" ? "D1 응답 시간 초과" : "D1에 연결할 수 없습니다");
  });
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(`${WORKER_BASE}/api/health`, {
      cache: "no-store", credentials: "omit", signal: controller.signal
    });
    const health = await response.json();
    setStatus(response.ok && health.d1 === "online" ? "online" : "offline",
      response.ok ? (health.d1 === "offline" ? "Worker 응답은 정상이지만 D1 연결에 실패했습니다." : "D1 상태 응답이 올바르지 않습니다.") : `Worker HTTP 오류: ${response.status}`);
  } catch (error) {
    setStatus(error?.name === "AbortError" ? "timeout" : "offline",
      error?.name === "AbortError" ? "Worker 응답이 8초 안에 도착하지 않았습니다." : `Worker 연결 실패: ${error?.message || "네트워크 오류"}`);
  } finally {
    clearTimeout(timeout);
  }
}
function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]));
}
const searchableSelectStates = new Map();
function enhanceSearchableSelect(id, placeholder) {
  const select = $(id);
  if (!select) return;

  let state = searchableSelectStates.get(id);
  if (!state) {
    const input = document.createElement("input");
    input.type = "search";
    input.className = "select-search-input";
    input.placeholder = placeholder;
    input.setAttribute("aria-label", placeholder);
    input.autocomplete = "off";

    const wrapper = document.createElement("div");
    wrapper.className = "searchable-select";
    select.parentNode.insertBefore(wrapper, select);
    wrapper.append(input, select);

    state = {input, options: []};
    searchableSelectStates.set(id, state);
    input.addEventListener("input", () => {
      const selected = select.value;
      const query = input.value.trim().toLocaleLowerCase();
      const visible = state.options.filter(option => {
        const text = `${option.textContent} ${option.dataset.search || ""}`.toLocaleLowerCase();
        return !option.value || option.value === selected || text.includes(query);
      });
      select.replaceChildren(...visible.map(option => option.cloneNode(true)));
      if (visible.some(option => option.value === selected)) select.value = selected;
    });
    select.addEventListener("change", () => {
      const selected = select.value;
      state.input.value = "";
      select.replaceChildren(...state.options.map(option => option.cloneNode(true)));
      select.value = selected;
    });
  }

  state.options = Array.from(select.options, option => option.cloneNode(true));
  state.input.value = "";
}
// 포켓몬 폼 이름 한글 매핑 상수
const FORM_NAMES_KO = {
  // 기본 및 시스템 폼
  "normal": "기본",
  "Normal": "기본폼",
  "기본폼": "기본",
  "폼체인지": "폼체인지",
  "Standard": "기본폼", // 불비달마 기준 '노말모드'로 변경 가능
  "Ordinary": "일반폼",
  "mega": "메가진화",
  "Mega": "메가진화",
  "mega_evolution": "메가진화",
  "메가진화": "메가진화",
  "primal": "원시회귀",
  "Primal": "원시회귀",
  "primal_evolution": "원시회귀",
  "원시회귀": "원시회귀",
  "terastal": "테라스탈",
  "테라스탈": "테라스탈",
  "ancient_paradox": "패러독스(과거)",
  "future_paradox": "패러독스(미래)",
  "패러독스(과거)": "패러독스(과거)",
  "패러독스(미래)": "패러독스(미래)",
  "paradox_past": "패러독스(과거)",
  "paradox_future": "패러독스(미래)",
  "dynamax": "다이맥스",
  "다이맥스": "다이맥스",
  "gigantamax": "거다이맥스",
  "거다이맥스": "거다이맥스",
  "Eternamax": "무한다이맥스",
  "ultra_beast": "울트라비스트",
  "울트라비스트": "울트라비스트",

  // 리전폼
  "Alolan": "리전폼(알로라)",
  "리전폼(알로라)": "리전폼(알로라)",
  "Galarian": "리전폼(가라르)",
  "리전폼(가라르)": "리전폼(가라르)",
  "Zen": "달마모드",
  "Galarian_standard": "가라르 기본폼",
  "Galarian_zen": "가라르 달마모드",
  "Hisuian": "리전폼(히스이)",
  "리전폼(히스이)": "리전폼(히스이)",
  "Paldean": "리전폼(팔데아)",
  "리전폼(팔데아)": "리전폼(팔데아)",

  // 전설 / 환상 / 특수 폼
  "Altered": "어나더폼",
  "Origin": "오리진폼",
  "Therian": "영물폼",
  "Incarnate": "화신폼",
  "Land": "랜드폼",
  "Sky": "스카이폼",
  "Resolute": "각오폼",
  "Aria": "보이스폼",
  "Pirouette": "스텝폼",
  "Confined": "봉인폼",
  "Unbound": "해방폼",
  "Hero": "역전의 용사",
  "역전의 용사": "역전의 용사",
  "Crowned_sword": "검왕",
  "검왕": "검왕",
  "Crowned_shield": "방패왕",
  "방패왕": "방패왕",
  "Dawn_wings": "새벽의 날개",
  "새벽의 날개": "새벽의 날개",
  "Dusk_mane": "황혼의 갈기",
  "황혼의 갈기": "황혼의 갈기",
  "Ultra": "울트라",
  "울트라": "울트라",
  "Ice_rider": "백마 탄 모습",
  "Shadow_rider": "흑마 탄 모습",
  "Single_strike": "일격의 태세",
  "일격의 태세": "일격의 태세",
  "Rapid_strike": "연격의 태세",
  "Complete": "퍼펙트폼",
  "Complete_fifty_percent": "50%폼",
  "Complete_ten_percent": "10%폼",
  "Fifty_percent": "배틀50%폼",
  "Ten_percent": "배틀10%폼",
  "Zero": "제로폼",

  // 게노세크트 카세트 (공식 명칭 반영)
  "Douse": "아쿠아카세트",
  "Shock": "번개카세트",
  "Burn": "블레이즈카세트",
  "Chill": "프리즈카세트",

  // 로토무
  "Wash": "워시로토무",
  "Heat": "히트로토무",
  "Frost": "프로스트로토무",
  "Fan": "스핀로토무",
  "Mow": "커트로토무",

  // 춤추새 (공식 명칭 반영)
  "Baile": "이글이글스타일",
  "Pompom": "파칙파칙스타일",
  "Pau": "훌라훌라스타일",
  "Sensu": "하늘하늘스타일",

  // 트리미앙 (공식 명칭 반영)
  "Natural": "야생의 모습",
  "Dandy": "멋쟁이컷",
  "Debutante": "레이디컷",
  "Diamond": "다이아몬드컷",
  "La_reine": "여왕컷",
  "Matron": "귀부인컷",
  "Pharaoh": "파라오컷",
  "Star": "스타컷",
  "Kabuki": "가부키컷",

  // 비비용 무늬 (띄어쓰기 통일)
  "Archipelago": "군도무늬",
  "Continental": "대륙무늬",
  "Elegant": "우아한무늬",
  "Fancy": "팬시무늬",
  "Garden": "정원무늬",
  "High_plains": "황야무늬",
  "Icy_snow": "빙설무늬",
  "Jungle": "정글무늬",
  "Marine": "마린무늬",
  "Meadow": "화원무늬",
  " Modern": "모던무늬",
  "Monsoon": "스콜무늬",
  "Ocean": "오션무늬",
  "Polar": "설국무늬",
  "River": "대하무늬",
  "Sandstorm": "사진무늬",
  "Savanna": "사바나무늬",
  "Sun": "태양무늬",
  "Tundra": "설원무늬",

  // 일반 포켓몬 폼
  "East_sea": "동쪽바다폼",
  "West_sea": "서쪽바다폼",
  "Overcast": "흐린 모습",
  "Sunny": "쾌청한 모습",
  "Rainy": "비 오는 모습",
  "Spring": "봄의 모습",
  "Summer": "여름의 모습",
  "Autumn": "가을의 모습",
  "Winter": "겨울의 모습",
  "Midday": "한낮의 모습",
  "Midnight": "한밤중의 모습",
  "Dusk": "황혼의 모습",
  "Plant": "초목도롱",
  "Sandy": "모래땅도롱",
  "Trash": "슈레도롱",
  "Amped": "하이한 모습",
  "Low_key": "로우키",
  "Antique": "진품",
  "Counterfeit": "위조품",
  "Phony": "가품",
  "Masterpiece": "명작",
  "Unremarkable": "범작",
  "Artisan": "장인",
  "Disguised": "변장한 모습",
  "Busted": "들킨 모습",
  "Noice": "나이스페이스",
  "Full_belly": "배부른 모습",
  "Hangry": "배고픈 모습",
  "Curly": "젖힌 모습",
  "Droopy": "늘어진 모습",
  "Stretchy": "뻗은 모습",
  "Family_of_four": "네 마리 가족",
  "Family_of_three": "세 마리 가족",
  "Two": "두마디폼",
  "Three": "세마디폼",
  "Coin_a1": "코인 폼",

  // 크기 / 줄무늬 / 색상 / 성별
  "Small": "작은 사이즈",
  "Average": "보통 크기",
  "Large": "큰 사이즈",
  "Super": "특대 사이즈",
  "Red_striped": "빨간 줄무늬",
  "Blue_striped": "파란 줄무늬",
  "White_striped": "흰 줄무늬",
  "White": "백색",
  "Black": "흑색",
  "Blue": "파란색",
  "Red": "빨간색",
  "Yellow": "노란색",
  "Green": "초록색",
  "Orange": "주황색",
  "Indigo": "남색",
  "Violet": "보라색",
  "Original_color": "원래 색상",
  "Female": "암컷",
  "Male": "수컷",

  // 아르세우스 / 실버디 타입
  "Bug": "벌레타입",
  "Dark": "악타입",
  "Dragon": "드래곤타입",
  "Electric": "전기타입",
  "Fairy": "페어리타입",
  "Fighting": "격투타입",
  "Fire": "불꽃타입",
  "Flying": "비행타입",
  "Ghost": "고스트타입",
  "Grass": "풀타입",
  "Ground": "땅타입",
  "Ice": "얼음타입",
  "Poison": "독타입",
  "Psychic": "에스퍼타입",
  "Rock": "바위타입",
  "Steel": "강철타입",
  "Water": "물타입",

  // 포켓몬 GO 이벤트/코스튬
  "Fall_2019": "2019 가을 코스튬",
  "Winter_2020": "2020 겨울 코스튬",
  "Wildarea_2025": "와일드에리어 2025",
  "Gofest_2025_train_conductor": "2025 고페스트 열차장 코스튬"
};

// 포켓몬 폼 이름 한글 변환
function formNameKo(name) {
  if (!name) return "기본폼";
  return FORM_NAMES_KO[name] || "기타 폼";
}

function learnsetFormLabel(name) {
  if (!name) return "기본폼";
  const translated = formNameKo(name);
  return translated === "기타 폼" && /[가-힣]/.test(name) ? name : translated;
}

function isArceusTypeForm(pokemon) {
  return Number(pokemon?.national_number) === 493 &&
    (/(?:타입|type)(?:폼|form)?$/iu.test(String(pokemon?.form_name || pokemon?.pokemon_form || "")) ||
      (Number(pokemon?.is_base_form) === 1 && String(pokemon?.type1 || "") === "노말"));
}

function pokemonDisplayName(pokemon) {
  let name = String(pokemon?.korean_name || "").trim();
  const form = String(pokemon?.form_name || pokemon?.pokemon_form || "").trim();
  // Some imported rows already contain the form label in korean_name.
  // Strip that exact trailing label before callers append the form once.
  const translatedForm = form ? formNameKo(form) : "";
  const suffixes = [...new Set([form, translatedForm].filter(value => value && value !== "기타 폼").flatMap(value => [value, value.replace(/폼$/u, "")]).filter(Boolean))];
  const normalizedName = name.normalize("NFKC");
  for (const suffix of suffixes) {
    const normalizedSuffix = suffix.normalize("NFKC");
    if (normalizedName.toLocaleLowerCase().endsWith(normalizedSuffix.toLocaleLowerCase())) {
      name = normalizedName.slice(0, normalizedName.length - normalizedSuffix.length).replace(/[\s(（]+$/u, "").trim();
      break;
    }
  }
  const speciesName = name
    .replace(/^메가\s*/i, "")
    .replace(/^거다이맥스\s*/i, "")
    .replace(/^원시\s*/u, "")
    .replace(/\s*(?:메가진화|메가|거다이맥스)$/u, "");
  if (/primal|원시회귀/i.test(form) || /^원시/u.test(name)) return `원시${speciesName}`;
  if (/mega|primal|메가|원시회귀/i.test(form)) return `메가${speciesName}`;
  if (/gigantamax|gmax|거다이맥스/i.test(form)) return `거다이맥스 ${speciesName}`;
  return name;
}

window.formNameKo = formNameKo;

function defaultPokemonArtwork(p) {
  const number = Number(p.national_number);
  return Number.isInteger(number) && number > 0
    ? `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork/${number}.png`
    : "";
}

function updateAccountControls() {
  const accountForm = $("accountForm");
  if (accountForm) accountForm.hidden = Boolean(currentAccount);
  const accountIntro = $("accountIntro");
  if (accountIntro) accountIntro.hidden = Boolean(currentAccount);
  const button = $("accountOpen");
  if (button) { button.textContent = "로그인"; button.hidden = Boolean(currentAccount); }
  const navLogout = $("accountNavLogout");
  if (navLogout) navLogout.hidden = !currentAccount;
  const signedIn = $("accountSignedIn");
  if (signedIn) {
    signedIn.hidden = !currentAccount;
    const label = signedIn.querySelector("p");
    if (label) label.textContent = `${currentAccount || ""} 계정으로 로그인됨 · 내 보유 목록은 이 계정에서만 보여요.`;
  }
  document.querySelectorAll(".owned-toggle").forEach(button => {
    // 로그인하지 않은 일반 방문자에게는 개인 보유 UI 자체를 노출하지 않는다.
    button.hidden = !currentAccount;
    const isOwned = ownedSpeciesIds.has(Number(button.dataset.ownedSpeciesId));
    button.setAttribute("aria-pressed", String(isOwned));
    button.innerHTML = `<span aria-hidden="true">${isOwned ? "✓" : "☐"}</span> ${isOwned ? "보유 등록됨" : "내 포켓몬으로 등록"}`;
    button.classList.toggle("is-owned", isOwned);
  });
  updateIvSpecimenPanel();
  const filter = $("ownedFilter");
  if (filter) {
    filter.hidden = !currentAccount;
    filter.setAttribute("aria-pressed", String(filter.dataset.active === "true"));
    filter.textContent = `${filter.dataset.active === "true" ? "☑" : "☐"} 내 포켓몬만`;
  }
}
async function refreshAdminStatus() {
  try {
    const session = await api("/api/admin/me");
    currentAdmin = Boolean(session.authenticated);
  } catch {
    currentAdmin = false;
  }
  updateAccountControls();
}
async function refreshAccount() {
  try {
    const session = await api("/api/account/me");
    currentAccount = session.authenticated ? session.username : null;
    if (currentAccount) {
      const owned = await api("/api/account/owned");
      ownedSpeciesIds = new Set((owned.pokemon_ids || []).map(Number));
    } else ownedSpeciesIds = new Set();
  } catch {
    currentAccount = null;
    ownedSpeciesIds = new Set();
  }
  updateAccountControls();
  if (currentAccount) void ensureIvPokemonItems().then(loadIvSpecimens).catch(loadIvSpecimens);
  else if ($("mySpecimensSection")) $("mySpecimensSection").hidden = true;
  if ($("grid").children.length) loadPublic();
}
let accountMode = "login";
function setAccountMode(mode) {
  accountMode = mode === "register" ? "register" : "login";
  $("accountPrivacyConsentRow").hidden = accountMode !== "register";
  $("accountSubmit").textContent = accountMode === "register" ? "계정 만들기" : "로그인";
  $("accountRegister").textContent = accountMode === "register" ? "로그인으로" : "새 계정 만들기";
  $("accountPassword").autocomplete = accountMode === "register" ? "new-password" : "current-password";
  $("accountMessage").textContent = "";
}
async function submitAccount(mode) {
  const message = $("accountMessage");
  message.textContent = mode === "register" ? "계정을 만드는 중…" : "로그인 중…";
  try {
    const result = await api(`/api/account/${mode}`, {method:"POST", body:JSON.stringify({username:$("accountUsername").value.trim(), password:$("accountPassword").value, privacy_consent:mode === "register" && $("accountPrivacyConsent").checked})});
    currentAccount = result.username;
    $("accountPassword").value = "";
    await refreshAccount();
    message.textContent = mode === "register" ? "계정을 만들었습니다. 보유 포켓몬을 체크해 보세요." : "로그인했습니다. 보유 목록을 불러왔습니다.";
  } catch (error) { message.textContent = error.message; }
}
$("accountOpen").addEventListener("click", () => {
  $("accountDialog").showModal();
  $("accountMessage").textContent = "";
});
$("accountClose").addEventListener("click", () => $("accountDialog").close());
$("accountForm").addEventListener("submit", event => {
  event.preventDefault();
  if (accountMode === "register" && !$("accountPrivacyConsent").checked) {
    $("accountMessage").textContent = "계정 생성과 보유목록 저장을 위한 개인정보 처리에 동의해 주세요.";
    return;
  }
  void submitAccount(accountMode);
});
$("accountRegister").addEventListener("click", () => setAccountMode(accountMode === "login" ? "register" : "login"));
setAccountMode("login");
async function logoutAccount() {
  try { await api("/api/account/logout", {method:"POST"}); } catch {}
  currentAccount = null;
  ownedSpeciesIds = new Set();
  $("ownedFilter").dataset.active = "false";
  $("accountMessage").textContent = "로그아웃했습니다. 보유 목록은 계정에 안전하게 남아 있습니다.";
  updateAccountControls();
  if ($("accountDialog").open) $("accountDialog").close();
  loadPublic();
}
$("accountLogout").addEventListener("click", logoutAccount);
$("accountNavLogout").addEventListener("click", logoutAccount);
$("accountDelete").addEventListener("click", () => {
  $("accountDeleteForm").reset();
  $("accountDeleteMessage").textContent = "";
  $("accountDeleteDialog").showModal();
});
$("accountDeleteClose").addEventListener("click", () => $("accountDeleteDialog").close());
$("accountDeleteCancel").addEventListener("click", () => $("accountDeleteDialog").close());
$("accountDeleteForm").addEventListener("submit", async event => {
  event.preventDefault();
  if (!$("accountDeleteForm").reportValidity()) return;
  $("accountDeleteSubmit").disabled = true;
  $("accountDeleteMessage").textContent = "계정을 삭제하고 있습니다…";
  try {
    await api("/api/account/delete", {method:"POST", body:JSON.stringify({password:$("accountDeletePassword").value})});
    currentAccount = null;
    ownedSpeciesIds = new Set();
    $("accountPassword").value = "";
    $("accountDeleteDialog").close();
    $("accountDialog").close();
    updateAccountControls();
    loadPublic();
  } catch (error) {
    $("accountDeleteMessage").textContent = error.message;
  } finally {
    $("accountDeleteSubmit").disabled = false;
  }
});
async function toggleOwnedPokemon(pokemonId) {
  if (!currentAccount) {
    $("accountDialog").showModal();
    $("accountMessage").textContent = "보유 포켓몬 목록을 계정 간 공유하려면 로그인해 주세요.";
    return;
  }
  const id = Number(pokemonId);
  const previousIds = new Set(ownedSpeciesIds);
  if (ownedSpeciesIds.has(id)) ownedSpeciesIds.delete(id);
  else ownedSpeciesIds.add(id);
  updateAccountControls();
  const snapshot = [...ownedSpeciesIds];
  ownedSaveQueue = ownedSaveQueue.then(async () => {
    try {
      const result = await api("/api/account/owned", {method:"PUT", body:JSON.stringify({pokemon_ids:snapshot})});
      ownedSpeciesIds = new Set((result.pokemon_ids || []).map(Number));
      updateAccountControls();
      const unsavedIds = (result.unsaved_ids || []).map(Number);
      const notRemovedIds = (result.not_removed_ids || []).map(Number);
      if (result.partial || unsavedIds.length || notRemovedIds.length) {
        const byId = new Map(publicPokemonSnapshot.map(pokemon => [Number(pokemon.id), pokemon]));
        const formatName = id => {
          const pokemon = byId.get(id);
          return pokemon ? `${pokemon.korean_name}${pokemon.form_name && pokemon.form_name !== "기본폼" ? ` (${pokemon.form_name})` : ""}` : `도감 ID ${id}`;
        };
        const addNames = unsavedIds.map(formatName);
        const removeNames = notRemovedIds.map(formatName);
        const compact = names => {
          const shown = names.slice(0, 12);
          const more = names.length > shown.length ? ` 외 ${names.length - shown.length}마리` : "";
          return `${shown.join(", ")}${more}`;
        };
        const details = [];
        if (addNames.length) details.push(`저장 누락: ${compact(addNames)}`);
        if (removeNames.length) details.push(`해제되지 않음: ${compact(removeNames)}`);
        $("accountMessage").textContent = `저장 한도 또는 일시적인 저장 오류로 일부 변경을 반영하지 못했습니다. ${details.join(" · ")}`;
      } else {
        $("accountMessage").textContent = "보유 목록을 저장했습니다.";
      }
    } catch (error) {
      ownedSpeciesIds = previousIds;
      updateAccountControls();
      $("accountDialog").showModal();
      $("accountMessage").textContent = `보유 목록을 저장하지 못했습니다: ${error.message}`;
    }
  });
  await ownedSaveQueue;
  if ($("ownedFilter").dataset.active === "true") loadPublic();
}
$("ownedFilter").addEventListener("click", () => {
  if (!currentAccount) {
    $("accountDialog").showModal();
    $("accountMessage").textContent = "내 포켓몬만 보려면 로그인해 주세요.";
    return;
  }
  const filter = $("ownedFilter");
  filter.dataset.active = filter.dataset.active === "true" ? "false" : "true";
  updateAccountControls();
  loadPublic();
});

function card(p, options = {}) {
  const imageUrl = p.home_image_url || p.image_url || defaultPokemonArtwork(p);
  const fallbackImageUrl = [p.image_url, defaultPokemonArtwork(p)].find(url => url && url !== imageUrl) || "";
  const image = imageUrl
    ? `<img src="${esc(imageUrl)}" alt="${esc(p.korean_name)}" loading="lazy"${fallbackImageUrl ? ` data-fallback-src="${esc(fallbackImageUrl)}"` : ""}>`
    : "";

  const zygardeMatch = Number(p.national_number) === 718
    ? p.korean_name.match(/^지가르데\((.+)\)$/)
    : null;
  const zygardeFormLabel = zygardeMatch
    ? ({"10%": "10%폼", "50%": "50%폼", "퍼펙트폼": "퍼펙트폼"}[zygardeMatch[1]] || zygardeMatch[1])
    : "";
  const displayName = zygardeMatch ? "지가르데" : pokemonDisplayName(p);
  const ownedSpeciesId = Number(p.go_species_id || p.id);

  const types = [p.type1,p.type2]
    .filter(Boolean)
    .map(t => `<span class="tag">${esc(t)}</span>`)
    .join("");

  return `
    <article class="pokemon-card"
      data-pokemon-id="${p.id}"
      role="button"
      tabindex="0">
      <div class="pokemon-art">
        ${image}
        <span class="placeholder" ${imageUrl ? "hidden" : ""}>?</span>
      </div>
      <div class="poke-number">
        No. ${String(p.national_number).padStart(4,"0")}
      </div>
      <h3>
        ${esc(displayName)}
        ${zygardeFormLabel ? `<small>${esc(zygardeFormLabel)}</small>` : ""}
      </h3>
      <div class="tags">${types}</div>
      <button class="owned-toggle${ownedSpeciesIds.has(ownedSpeciesId) ? " is-owned" : ""}" ${!currentAccount ? "hidden" : ""} type="button" data-owned-species-id="${ownedSpeciesId}" aria-pressed="${ownedSpeciesIds.has(ownedSpeciesId)}" aria-label="${esc(p.korean_name)} 내 포켓몬으로 등록">${ownedSpeciesIds.has(ownedSpeciesId) ? "✓ 보유 등록됨" : "☐ 내 포켓몬으로 등록"}</button>
    </article>
  `;
}
function mergePokemonIndexes(staticItems, databaseItems) {
  // Keep one public list entry per GO species/form identity. Admin IDs and their
  // related records remain untouched in storage; only duplicate list rows are hidden.
  const sourceRows = Array.isArray(databaseItems) ? databaseItems : [];
  const adminRows = [];
  const adminByKey = new Map();
  for (const item of sourceRows) {
    const key = adminPokemonIdentityKey(item);
    const existingIndex = adminByKey.get(key);
    if (existingIndex === undefined) {
      adminByKey.set(key, adminRows.length);
      adminRows.push(item);
      continue;
    }
    const existing = adminRows[existingIndex];
    const isDefault = value => { const form = String(value?.form_name || "기본폼").normalize("NFKC").trim().toLowerCase().replaceAll(" ", "").replaceAll("_", "").replaceAll("-", ""); return ["", "normal", "standard", "기본", "기본폼"].includes(form); };
    if (!isDefault(existing) && isDefault(item)) adminRows[existingIndex] = item;
  }
  const adminKeys = new Set(adminRows.map(adminPokemonIdentityKey));
  const staticRows = (Array.isArray(staticItems) ? staticItems : [])
    .filter(item => !adminKeys.has(adminPokemonIdentityKey(item)));
  return [...staticRows, ...adminRows];
}
async function getPublishedPokemonIndex() {
  if (!publishedPokemonIndexPromise) {
    publishedPokemonIndexPromise = api("/api/pokemon?include_forms=1")
      .then(async data => {
        if (!Array.isArray(data.items)) throw new Error("공유 도감 데이터 형식이 올바르지 않습니다.");
        let staticItems = [];
        try {
          const snapshot = await fetchStaticJson("./data/pokemon.json?v=20261223-independent-legendary-forms");
          if (Array.isArray(snapshot.items)) staticItems = snapshot.items;
        } catch { /* The database remains usable when the static mirror is unavailable. */ }
        const deletedSlugs = new Set((data.deleted_exclusions || []).map(item =>
          String(item.slug || "").trim().toLowerCase()
        ).filter(Boolean));
        const deletedIdentities = new Set((data.deleted_exclusions || []).map(item =>
          `${Number(item.national_number) || 0}|${adminPokemonIdentityKey(item)}`
        ));
        staticItems = staticItems.filter(item => {
          const slug = String(item.slug || "").trim().toLowerCase();
          const identity = `${Number(item.national_number) || 0}|${adminPokemonIdentityKey(item)}`;
          return !deletedSlugs.has(slug) && !deletedIdentities.has(identity);
        });
        const items = await mergePendingOfflinePokemon(mergePokemonIndexes(staticItems, data.items));
        await offlineSet("publishedPokemonIndex", items);
        return items;
      })
      .catch(async error => {
        // 서버의 삭제 제외 목록을 확인하지 못한 상태에서는 정적 스냅샷을 사용하지 않는다.
        // 정적 데이터로 되돌아가면 관리자가 삭제한 항목이 다시 노출되고 자동 동기화될 수 있다.
        const cached = await offlineGet("publishedPokemonIndex");
        if (Array.isArray(cached)) return cached;
        throw error;
      })
      .catch(error => { publishedPokemonIndexPromise = null; throw error; });
  }
  return publishedPokemonIndexPromise;
}
async function fetchStaticJson(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error("저장된 포켓몬 상세 데이터를 불러오지 못했습니다.");
  const text = await response.text();
  try { return JSON.parse(text); }
  catch { throw new Error("정적 데이터 경로가 JSON 대신 HTML을 반환했습니다."); }
}
async function getAllFormPokemonIndex() {
  const allItems = await getPublishedPokemonIndex();
  const snapshot = await fetchStaticJson("./data/pokemon.json?v=20261223-independent-legendary-forms");
  const byIdentity = new Map();
  for (const item of (snapshot.items || [])) {
    if (!item || item.id == null || Number(item.is_published ?? 1) === 0) continue;
    byIdentity.set(adminPokemonIdentityKey(item), item);
  }
  // Published admin/API data is authoritative for matching form identities.
  for (const item of allItems) {
    if (!item || item.id == null || Number(item.is_published ?? 1) === 0) continue;
    byIdentity.set(adminPokemonIdentityKey(item), item);
  }
  return [...byIdentity.values()].map(item => {
    const number = Number(item.national_number);
    const slug = String(item.slug || "").toLowerCase();
    const english = String(item.english_name || "").toLowerCase();
    const form = String(item.form_name || "").normalize("NFKC").replace(/[\s_-]+/g, "").toLowerCase();
    if (number === 493 && (
      ["기본폼", "노말", "노말폼", "노말타입", "노말타입폼", "normal", "normalform", "normaltype"].includes(form) ||
      /(?:^|-)normal(?:-type)?$/.test(slug) || /(?:^|-)normal(?:-type)?$/.test(english) ||
      slug === "arceus"
    )) return {...item, form_name: "노말타입", slug: "arceus"};
    if (number === 888 || number === 889) {
      const identity = adminPokemonIdentityKey(item);
      if (number === 889 && (identity.includes(":기본폼:") || identity.includes(":역전의용사:"))) return {...item, form_name: "역전의 용사", slug: "zamazenta"};
      if (number === 888 && identity.includes(":역전의용사:")) return {...item, form_name: "역전의 용사", slug: "zacian"};
    }
    return item;
  });
}
function mergeDataRows(staticRows, databaseRows, keyOf) {
  const rows = new Map();
  for (const row of staticRows || []) rows.set(String(keyOf(row)), row);
  for (const row of databaseRows || []) rows.set(String(keyOf(row)), row);
  return [...rows.values()];
}
function mergeGoData(staticData, databaseData) {
  const base = staticData || {};
  const live = databaseData || {};
  const stats = new Map((base.pokemon_go_stats || []).map(row => [Number(row.pokemon_id), row]));
  for (const row of live.pokemon_go_stats || []) {
    const prior = stats.get(Number(row.pokemon_id)) || {};
    const merged = {...prior, ...row};
    for (const field of ["attack", "defense", "stamina", "max_cp", "max_hp", "buddy_distance"]) merged[field] = row[field] ?? prior[field] ?? null;
    stats.set(Number(row.pokemon_id), merged);
  }
  return {
    ...base,
    ...live,
    pokemon_go_stats: [...stats.values()],
    pokemon_go_moves: mergeDataRows(base.pokemon_go_moves, live.pokemon_go_moves, row => row.id ?? row.name_en ?? row.name_ko).concat(
      ([... (base.pokemon_go_moves || []), ...(live.pokemon_go_moves || [])].some(row => row.name_ko === "거수탄(맥스)" || row.name_en === "Behemoth Bash (Max)")) ? [] : [{
        id: 9000001, name_ko: "거수탄(맥스)", name_en: "Behemoth Bash (Max)",
        move_type: "강철", category: "다이맥스기술", power: 250, energy: 0
      }],
      [...(base.pokemon_go_moves || []), ...(live.pokemon_go_moves || [])].some(row => row.name_ko === "거수탄" || row.name_en === "Behemoth Bash") ? [] : [{
        id: 9000002, name_ko: "거수탄", name_en: "Behemoth Bash",
        move_type: "강철", category: "스페셜기술", power: 125, energy: 50, cooldown_ms: null
      }],
      [...(base.pokemon_go_moves || []), ...(live.pokemon_go_moves || [])].some(row => row.name_ko === "거수참" || row.name_en === "Behemoth Blade") ? [] : [{
        id: 9000003, name_ko: "거수참", name_en: "Behemoth Blade",
        move_type: "강철", category: "스페셜기술", power: 200, energy: 100, cooldown_ms: 3500
      }],
      [...(base.pokemon_go_moves || []), ...(live.pokemon_go_moves || [])].some(row => row.name_ko === "거수참(맥스)" || row.name_en === "Behemoth Blade (Max)") ? [] : [{
        id: 9000004, name_ko: "거수참(맥스)", name_en: "Behemoth Blade (Max)",
        move_type: "강철", category: "다이맥스기술", power: 250, energy: 0, cooldown_ms: null
      }]
    ),
    // GO learnsets use the published Pokémon's internal IDs.
    // Remove the old Zacian Hero rows that were mistakenly stored under ID 888.
    pokemon_go_learnsets: mergeDataRows(
      (base.pokemon_go_learnsets || []).filter(row => !(Number(row.pokemon_id) === 888 && row.source === "manual-correction")),
      (live.pokemon_go_learnsets || []).filter(row => !(Number(row.pokemon_id) === 888 && row.source === "manual-correction")),
      // IDs from the static snapshot and D1 are not globally safe merge keys.
      // A D1 row can reuse a static row ID for another Pokémon/form and silently
      // replace the verified Hero learnset. Deduplicate by the actual learnset identity.
      row => `${Number(row.pokemon_id)}:${Number(row.move_id)}:${String(row.form_name || "기본폼").trim().toLowerCase()}:${String(row.move_slot || "").trim()}`
    ).concat(
      ([... (base.pokemon_go_learnsets || []), ...(live.pokemon_go_learnsets || [])].some(row => Number(row.pokemon_id) === 890 && row.form_name === "Crowned_shield" && Number(row.move_id) === 9000001))
        ? []
        : [{ id: 9000001, pokemon_id: 890, move_id: 9000001, form_name: "Crowned_shield", move_slot: "다이맥스기술", is_legacy: 0, source: "Manual" }],
      ([... (base.pokemon_go_learnsets || []), ...(live.pokemon_go_learnsets || [])].some(row => Number(row.pokemon_id) === 890 && row.form_name === "Crowned_shield" && Number(row.move_id) === 9000002))
        ? []
        : [{ id: 9000002, pokemon_id: 890, move_id: 9000002, form_name: "Crowned_shield", move_slot: "스페셜기술", is_legacy: 0, source: "Manual" }],
      ([... (base.pokemon_go_learnsets || []), ...(live.pokemon_go_learnsets || [])].some(row => Number(row.pokemon_id) === 889 && row.form_name === "Crowned_sword" && Number(row.move_id) === 9000003))
        ? []
        : [{ id: 9000003, pokemon_id: 889, move_id: 9000003, form_name: "Crowned_sword", move_slot: "스페셜기술", is_legacy: 0, source: "Manual" }],
      ([... (base.pokemon_go_learnsets || []), ...(live.pokemon_go_learnsets || [])].some(row => Number(row.pokemon_id) === 889 && row.form_name === "Crowned_sword" && Number(row.move_id) === 9000004))
        ? []
        : [{ id: 9000004, pokemon_id: 889, move_id: 9000004, form_name: "Crowned_sword", move_slot: "다이맥스기술", is_legacy: 0, source: "Manual" }],
    ),
    pokemon_go_recommendations: mergeDataRows(base.pokemon_go_recommendations, live.pokemon_go_recommendations, row => row.id ?? `${row.pokemon_id}:${row.move_id}:${row.battle_mode}`)
  };
}
function mergeExtrasData(staticData, databaseData) {
  const base = staticData || {};
  const live = databaseData || {};
  return {
    ...base,
    ...live,
    pokemon_forms: mergeDataRows(base.pokemon_forms, live.pokemon_forms, row => row.id ?? `${row.pokemon_id}:${row.form_name}`),
    pokemon_costumes: mergeDataRows(base.pokemon_costumes, live.pokemon_costumes, row => row.id ?? `${row.pokemon_id}:${row.costume_name}`),
    pokemon_transformations: mergeDataRows(base.pokemon_transformations, live.pokemon_transformations, row => row.id ?? `${row.pokemon_id}:${row.transformation_name}`),
    pokemon_descriptions: mergeDataRows(base.pokemon_descriptions, live.pokemon_descriptions, row => row.id ?? `${row.pokemon_id}:${row.language}`)
  };
}
async function getStaticDetailData() {
  if (!detailDataPromise) {
    const load = async (key, endpoint, staticPath, empty, mergeData) => {
      let staticData = null;
      try { staticData = await fetchStaticJson(staticPath); }
      catch { staticData = await offlineGet(key); }
      try {
        const live = await api(endpoint);
        const value = mergeData(staticData || empty, live);
        await offlineSet(key, value);
        return value;
      } catch {
        const value = staticData || await offlineGet(key) || empty;
        await offlineSet(key, value);
        return value;
      }
    };
    detailDataPromise = Promise.all([
      load("goData", "/api/public/go-data?v=1", "./data/details-go.json?v=20261223-zamazenta-hero-learnset-merge-fix", {pokemon_go_stats: [], pokemon_go_moves: [], pokemon_go_learnsets: [], pokemon_go_recommendations: []}, mergeGoData),
      load("extrasData", "/api/public/extras?v=1", "./data/details-extras.json?v=20261217-admin-detail", {pokemon_forms: [], pokemon_costumes: [], pokemon_transformations: [], pokemon_descriptions: []}, mergeExtrasData)
    ]).then(async ([go, extras]) => {
      const localStats = (await offlineGet("goStatsOverrides")) || [];
      if (localStats.length) {
        const rows = new Map((go.pokemon_go_stats || []).map(row => [Number(row.pokemon_id), row]));
        localStats.forEach(row => rows.set(Number(row.pokemon_id), row));
        go = {...go, pokemon_go_stats: [...rows.values()]};
      }
      return {go, extras};
    });
  }
  return detailDataPromise;
}
async function getMainMoveSummaries(pokemonIds) {
  const buckets = [...new Set(pokemonIds.filter(Boolean).map(id => Math.floor((Number(id) - 1) / 50)))].filter(bucket => bucket >= 0 && bucket < 24);
  const results = await Promise.all(buckets.map(bucket => {
    if (!mainMoveShardCache.has(bucket)) {
      const filename = `./data/main-moves-${String(bucket).padStart(2, "0")}.json?v=20261223-behemoth-form-only`;
      mainMoveShardCache.set(bucket, fetchStaticJson(filename).then(async data => {
        await offlineSet(`mainMoves:${bucket}`, data);
        return data;
      }).catch(async () => {
        const cached = await offlineGet(`mainMoves:${bucket}`);
        if (cached) return cached;
        mainMoveShardCache.delete(bucket);
        return {};
      }));
    }
    return mainMoveShardCache.get(bucket);
  }));
  const summaries = {};
  for (const result of results) {
    for (const id of pokemonIds) {
      if (result[String(id)]) summaries[String(id)] = result[String(id)];
    }
  }
  return summaries;
}
function expandFormSpecificMainMoveLearners(moveMap, pokemonIndex) {
  const formSpecificMoves = new Map([["멀티어택", 773], ["심판의뭉치", 493], ["거수참", 888], ["거수탄", 889]]);
  for (const [moveName, nationalNumber] of formSpecificMoves) {
    const forms = pokemonIndex.filter(pokemon => Number(pokemon.national_number) === nationalNumber);
    if (!forms.length) continue;
    // Signature moves must remain searchable even when the source learnset shard
    // or live API has no row for the base form.
    let move = moveMap.get(moveName);
    if (!move && (moveName === "거수참" || moveName === "거수탄")) {
      move = {name: moveName, generations: [8], pokemon: []};
      moveMap.set(moveName, move);
    }
    if (!move) continue;
    if (!Array.isArray(move.pokemon)) move.pokemon = [];
    const eligibleForms = moveName === "거수참"
      ? forms.filter(form => /검왕|crowned.?sword/i.test(`${form.form_name || ""} ${form.slug || ""}`))
      : moveName === "거수탄"
        ? forms.filter(form => /방패왕|crowned.?shield/i.test(`${form.form_name || ""} ${form.slug || ""}`))
        : forms;
    // These signature moves are exclusive to their Crowned forms.
    if (moveName === "거수참" || moveName === "거수탄") {
      const speciesIds = new Set(forms.map(form => Number(form.id)));
      move.pokemon = move.pokemon.filter(pokemon => !speciesIds.has(Number(pokemon.id)));
    }
    for (const form of eligibleForms) {
      if (!move.pokemon.some(pokemon => Number(pokemon.id) === Number(form.id))) move.pokemon.push(form);
    }
  }
}
async function getPublicMainMoveDex() {
  if (!publicMainMoveDexPromise) {
    publicMainMoveDexPromise = (async () => {
      const pokemon = await getPublishedPokemonIndex();
      const ids = pokemon.map(item => Number(item.id)).filter(Number.isFinite);
      const summaries = await getMainMoveSummaries(ids);
      const moves = new Map();
      for (const p of pokemon) {
        for (const entry of summaries[String(p.id)] || []) {
          const name = String(entry.name || "").trim();
          if (!name) continue;
          if (!moves.has(name)) moves.set(name, {name, generations: new Set(), pokemonIds: new Set()});
          const move = moves.get(name);
          (entry.generations || []).forEach(generation => move.generations.add(Number(generation)));
          move.pokemonIds.add(Number(p.id));
        }
      }
      const pokemonById = new Map(pokemon.map(item => [Number(item.id), item]));
      const moveEntries = [...moves.values()].map(move => ({
        name: move.name,
        generations: [...move.generations].sort((a, b) => a - b),
        pokemon: [...move.pokemonIds].map(id => pokemonById.get(id)).filter(Boolean)
          .sort((a, b) => Number(a.national_number) - Number(b.national_number) || String(a.form_name || "").localeCompare(String(b.form_name || ""), "ko"))
      }));
      const moveMap = new Map(moveEntries.map(move => [move.name, move]));
      expandFormSpecificMainMoveLearners(moveMap, pokemon);
      return [...moveMap.values()].sort((a, b) => a.name.localeCompare(b.name, "ko"));
    })().catch(error => {
      publicMainMoveDexPromise = null;
      throw error;
    });
  }
  return publicMainMoveDexPromise;
}
async function renderPublicMainMoveSearch() {
  const rawQuery = String($("publicMainMoveSearch").value || "").trim();
  const query = rawQuery.toLocaleLowerCase().normalize("NFKC").replace(/[\s_-]+/g, "");
  const result = $("publicMainMoveResults");
  const learners = $("publicMainMoveLearners");
  learners.innerHTML = "";
  if (!query) {
    result.innerHTML = `<div class="empty">기술 이름을 검색해 주세요.</div>`;
    return;
  }
  result.innerHTML = `<div class="empty">본가 기술 목록을 불러오는 중입니다…</div>`;
  try {
    const [staticMoves, pokemonIndex] = await Promise.all([getPublicMainMoveDex(), getPublishedPokemonIndex()]);
    const moveMap = new Map(staticMoves.map(move => [move.name, {
      ...move,
      generations: [...move.generations],
      pokemon: [...move.pokemon]
    }]));
    const pokemonById = new Map(pokemonIndex.map(pokemon => [Number(pokemon.id), pokemon]));
    try {
      const live = await api(`/api/pokemon/main-learnsets?q=${encodeURIComponent(rawQuery)}`);
      for (const row of live.items || []) {
        const name = String(row.move_name_ko || row.move_name_en || "").trim();
        if (!name) continue;
        if (!moveMap.has(name)) moveMap.set(name, {name, generations: [], pokemon: []});
        const move = moveMap.get(name);
        const generation = Number(row.generation);
        if (Number.isInteger(generation) && generation > 0 && !move.generations.includes(generation)) move.generations.push(generation);
        const pokemon = pokemonById.get(Number(row.pokemon_id)) || {
          id: Number(row.pokemon_id),
          national_number: row.national_number,
          korean_name: row.korean_name,
          english_name: row.english_name
        };
        if (pokemon.id && !move.pokemon.some(item => Number(item.id) === Number(pokemon.id))) move.pokemon.push(pokemon);
      }
    } catch { /* 오프라인이거나 D1 조회가 실패하면 공개 정적 인덱스를 사용한다. */ }
    expandFormSpecificMainMoveLearners(moveMap, pokemonIndex);
    const moves = [...moveMap.values()].map(move => ({
      ...move,
      generations: [...new Set(move.generations)].sort((a, b) => a - b),
      pokemon: move.pokemon.sort((a, b) => Number(a.national_number) - Number(b.national_number) || String(a.form_name || "").localeCompare(String(b.form_name || ""), "ko"))
    }));
    if (query !== String($("publicMainMoveSearch").value || "").trim().toLocaleLowerCase().normalize("NFKC").replace(/[\s_-]+/g, "")) return;
    const matches = moves.filter(move => move.name.toLocaleLowerCase().normalize("NFKC").replace(/[\s_-]+/g, "").includes(query)).slice(0, 60);
    result.innerHTML = matches.length ? matches.map((move, index) => `
      <button type="button" class="public-main-move-result" data-main-move-index="${index}">
        <strong>${esc(move.name)}</strong><small>${move.generations.map(gen => `${gen}세대`).join(" · ") || "세대 정보 없음"} · 배우는 포켓몬/폼 ${move.pokemon.length}개</small>
      </button>
    `).join("") : `<div class="empty">일치하는 본가 기술이 없습니다.</div>`;
    result._matchedMoves = matches;
  } catch (error) {
    result.innerHTML = `<div class="empty">본가 기술 목록을 불러오지 못했습니다: ${esc(error.message)}</div>`;
  }
}
$("publicMainMoveSearch").addEventListener("input", renderPublicMainMoveSearch);
for (const id of ["openMainMovesSearch", "openMainMovesNav"]) {
  $(id).addEventListener("click", event => {
    event.preventDefault();
    const movesDialog = $("mainMovesDialog");
    if (!movesDialog.open) movesDialog.showModal();
    $("publicMainMoveSearch").focus();
  });
}
$("closeMainMoves").addEventListener("click", () => $("mainMovesDialog").close());
$("closeIvCalculator").addEventListener("click", () => $("ivCalculatorDialog").close());
let ivPokemonItems = [];
let ivPhotoReady = false;
let ivAppraisalIV = null;
let ivPhotoObjectUrl = "";
let ivSpecimenPhotoExisting = "";

function renderIvPokemonOptions(query = "") {
  const select = $("ivPokemonSelect");
  const selected = select.value;
  const normalized = String(query || "").toLocaleLowerCase().normalize("NFKC").replace(/[\s_-]+/g, "");
  const filtered = ivPokemonItems.filter(p => {
    const haystack = [p.korean_name, p.english_name, p.form_name, p.national_number, `No.${p.national_number}`].join(" ").toLocaleLowerCase().normalize("NFKC").replace(/[\s_-]+/g, "");
    return !normalized || haystack.includes(normalized);
  });
  select.innerHTML = `<option value="">포켓몬 선택 (전체 ${ivPokemonItems.length}마리 · 검색결과 ${filtered.length}마리)</option>${filtered.map(p => `<option value="${esc(p.id)}">No.${String(p.national_number).padStart(4, "0")} ${esc(p.korean_name)} · ${esc(p.form_name || "기본폼")}</option>`).join("")}`;
  if (filtered.some(p => String(p.id) === selected)) select.value = selected;
}
$("ivPokemonSearch").addEventListener("input", event => renderIvPokemonOptions(event.target.value));
async function ensureIvPokemonItems() {
  const select = $("ivPokemonSelect");
  select.disabled = true;
  try {
    // 계산기 선택 목록은 모든폼 도감과 동일한 저장 데이터/폼 통합 규칙을 사용한다.
    // 다시 열 때마다 최신 데이터를 읽어 새로 추가된 폼도 바로 선택할 수 있게 한다.
    const items = await getAllFormPokemonIndex();
    const unique = new Map();
    for (const item of items) {
      if (!item || item.id == null || Number(item.is_published ?? 1) === 0) continue;
      const id = String(item.id);
      if (!unique.has(id)) unique.set(id, item);
    }
    ivPokemonItems = [...unique.values()].sort((a, b) =>
      Number(a.national_number) - Number(b.national_number) ||
      String(a.form_name || "").localeCompare(String(b.form_name || ""), "ko") ||
      String(a.korean_name || "").localeCompare(String(b.korean_name || ""), "ko")
    );
    renderIvPokemonOptions($("ivPokemonSearch").value);
  } finally { select.disabled = false; }
}
$("openIvCalculator").addEventListener("click", async () => {
  const modal = $("ivCalculatorDialog");
  if (!modal.open) modal.showModal();
  // Opening the calculator starts a NEW specimen workflow. Never carry the
  // previously selected Pokémon or its IV/CP/HP/level values into this form.
  resetIvSpecimenEditor();
  $("ivPokemonSearch").value = "";
  $("ivPokemonSelect").value = "";
  try {
    await ensureIvPokemonItems();
    $("ivPokemonSelect").value = "";
    resetIvCalculationInputs();
    await loadIvSpecimenMoves(null);
    updateIvSpecimenPanel();
    await loadIvSpecimens();
    $("ivSpecimenMessage").textContent = "새 포켓몬을 선택해 개체값을 입력해 주세요.";
  } catch (error) {
    $("ivCalculatorResults").innerHTML = `<p class="empty">포켓몬 목록을 불러오지 못했습니다: ${esc(error.message)}</p>`;
  }
});

function applyIvAppraisalInputs() {
  if (!ivAppraisalIV) return;
  $("ivAttackInput").value = ivAppraisalIV.attack;
  $("ivDefenseInput").value = ivAppraisalIV.defense;
  $("ivStaminaInput").value = ivAppraisalIV.stamina;
}
async function getIvPokemonGoStats(pokemon) {
  if (!pokemon) return null;
  const items = await getPublishedPokemonIndex();
  const speciesForms = items.filter(item => Number(item.national_number) === Number(pokemon.national_number));
  const basePokemon = speciesForms.find(item => Number(item.is_base_form) === 1) || speciesForms.find(item => item.form_name === "기본폼");
  const {go} = await getStaticDetailData();
  const rows = go.pokemon_go_stats || [];
  return rows.find(row => Number(row.pokemon_id) === Number(pokemon.id))
    || rows.find(row => Number(row.pokemon_id) === Number(basePokemon?.id))
    || null;
}
let ivResultRequestId = 0;
function findIvCandidates(stats, cp, hp, level = "") {
  const targetCp = Number(cp), targetHp = Number(hp);
  const targetLevel = level === "" ? null : Number(level);
  if (!Number.isInteger(targetCp) || targetCp < 10 || !Number.isInteger(targetHp) || targetHp < 10 ||
      (targetLevel !== null && (!Number.isFinite(targetLevel) || targetLevel < 1 || targetLevel > 51 || Math.round(targetLevel * 2) !== targetLevel * 2))) return [];
  const levels = targetLevel === null
    ? Array.from({length: 101}, (_, index) => 1 + index * 0.5)
    : [targetLevel];
  const matches = [];
  for (let attack = 0; attack <= 15; attack++) {
    for (let defense = 0; defense <= 15; defense++) {
      for (let stamina = 0; stamina <= 15; stamina++) {
        const matchingLevels = levels.filter(candidateLevel => {
          const predicted = goCpAtLevel(stats, candidateLevel, attack, defense, stamina);
          return predicted && predicted.cp === targetCp && predicted.hp === targetHp;
        });
        if (matchingLevels.length) {
          matches.push({attack, defense, stamina, total: attack + defense + stamina, levels: matchingLevels});
        }
      }
    }
  }
  return matches.sort((a,b) => b.total-a.total || b.attack-a.attack || b.defense-a.defense || b.stamina-a.stamina);
}
async function showIvIvResult() {
  const requestId = ++ivResultRequestId;
  const pokemon = ivPokemonItems.find(p => String(p.id) === $("ivPokemonSelect").value);
  const cpInput = $("ivCurrentCpInput").value.trim();
  const hpInput = $("ivCurrentHpInput").value.trim();
  const levelInput = $("ivCurrentLevelInput").value.trim();
  const hasCurrentStats = [cpInput, hpInput].some(value => value !== "");
  if (hasCurrentStats) {
    if (!pokemon) {
      $("ivCalculatorResults").innerHTML = '<p class="empty">현재 CP·HP로 역산하려면 포켓몬을 먼저 선택해 주세요.</p>';
      return;
    }
    if ([cpInput, hpInput].some(value => value === "")) {
      $("ivCalculatorResults").innerHTML = '<p class="empty">현재 CP와 현재 HP를 입력해 주세요.</p>';
      return;
    }
    const result = $("ivCalculatorResults");
    result.innerHTML = '<p class="empty">현재 CP·HP와 일치하는 IV 조합을 계산하고 있습니다…</p>';
    try {
      const stats = await getIvPokemonGoStats(pokemon);
      if (requestId !== ivResultRequestId) return;
      if (!stats || ![stats.attack, stats.defense, stats.stamina].every(value => value != null && Number.isFinite(Number(value)))) {
        result.innerHTML = '<p class="empty">이 포켓몬의 Pokémon GO 기본 능력치가 없어 역산할 수 없습니다.</p>';
        return;
      }
      const matches = findIvCandidates(stats, cpInput, hpInput, levelInput);
      if (!Number.isInteger(Number(cpInput)) || Number(cpInput) < 10 ||
          !Number.isInteger(Number(hpInput)) || Number(hpInput) < 10 ||
          (levelInput !== "" && (!Number.isFinite(Number(levelInput)) || Number(levelInput) < 1 || Number(levelInput) > 51 || Math.round(Number(levelInput) * 2) !== Number(levelInput) * 2))) {
        result.innerHTML = '<p class="empty">CP·HP는 10 이상의 정수, 레벨을 입력한다면 1~51 사이 0.5 단위로 입력해 주세요.</p>';
        return;
      }
      if (!matches.length) {
        result.innerHTML = '<p class="empty">입력한 CP·HP·레벨과 정확히 일치하는 IV 조합이 없습니다. 포켓몬 폼과 레벨, 입력값을 확인해 주세요.</p>';
        return;
      }
      result.innerHTML = `
        <section class="iv-summary-card">
          <div class="iv-summary-heading"><strong>${esc(pokemon.korean_name)} · IV 역산 결과</strong><span>${matches.length}개 후보</span></div>
          <p class="iv-rating">현재 CP ${Number(cpInput)} · 현재 HP ${Number(hpInput)}${levelInput === "" ? " · 레벨 자동 탐색" : " · 레벨 " + formatGoLevel(Number(levelInput))}</p>
          <p class="muted">입력한 CP·HP와 일치하는 IV 조합입니다. 레벨을 비워 두면 1~51레벨을 0.5 단위로 자동 탐색합니다.</p>
          <div class="iv-candidate-list">${matches.map((item,index) => {
            const percent = Math.floor(item.total / 45 * 100);
            return `<button type="button" class="iv-candidate-button" data-iv-candidate="${item.attack},${item.defense},${item.stamina}">
              <span><strong>${item.attack}/${item.defense}/${item.stamina}</strong><small>총 ${item.total}/45 · ${percent}% · 레벨 ${item.levels.map(formatGoLevel).join(", ")}</small></span>
              <span>${item.total === 45 ? "별 3개 · 완벽" : item.total >= 37 ? "별 3개" : item.total >= 30 ? "별 2개" : item.total >= 23 ? "별 1개" : "별 0개"}</span>
            </button>`;
          }).join("")}</div>
        </section>`;
      return;
    } catch (error) {
      if (requestId !== ivResultRequestId) return;
      $("ivCalculatorResults").innerHTML = `<p class="empty">IV 역산 중 오류: ${esc(error.message)}</p>`;
      return;
    }
  }
  const rawValues = ["ivAttackInput","ivDefenseInput","ivStaminaInput"].map(id => $(id).value.trim());
  const values = rawValues.map(Number);
  if (rawValues.some(value => value === "") || !values.every(value => Number.isInteger(value) && value >= 0 && value <= 15)) {
    $("ivCalculatorResults").innerHTML = '<p class="empty">현재 CP·HP를 입력해 역산하거나, 평가 사진을 첨부하거나 공격·방어·HP IV를 각각 0~15로 입력해 주세요.</p>';
    return;
  }
  const [attack, defense, stamina] = values;
  const total = attack + defense + stamina;
  const percent = Math.floor(total / 45 * 100);
  const stars = total === 45 ? "별 3개 · 완벽한 개체" : total >= 37 ? "별 3개" : total >= 30 ? "별 2개" : total >= 23 ? "별 1개" : "별 0개";
  if (pokemon) { void loadIvSpecimenMoves(pokemon); void loadIvSpecimens(); }
  const result = $("ivCalculatorResults");
  result.innerHTML = `
    <section class="iv-summary-card">
      <div class="iv-summary-heading"><strong>${pokemon ? esc(pokemon.korean_name) : "개체값 분석 결과"}</strong><span>${percent}%</span></div>
      <div class="iv-total-track"><span style="width:${percent}%"></span></div>
      <p class="iv-rating">${stars} · 총 ${total}/45</p>
      <div class="iv-stat-grid">
        <div><span>공격</span><strong>${attack}<small>/15</small></strong></div>
        <div><span>방어</span><strong>${defense}<small>/15</small></strong></div>
        <div><span>HP</span><strong>${stamina}<small>/15</small></strong></div>
      </div>
      <p class="muted">평가 막대에서 읽은 값 또는 직접 입력한 값입니다. 사진 인식 결과는 막대가 선명한지 확인해 주세요.</p>
    </section>
    <p class="empty">선택한 포켓몬의 기본 능력치를 불러와 레벨별 CP · HP를 계산하고 있습니다…</p>`;
  if (!pokemon) {
    result.insertAdjacentHTML("beforeend", '<p class="empty">레벨별 CP · HP를 보려면 포켓몬을 선택해 주세요.</p>');
    return;
  }
  try {
    const stats = await getIvPokemonGoStats(pokemon);
    if (requestId !== ivResultRequestId) return;
    if (!stats || ![stats.attack, stats.defense, stats.stamina].every(value => value != null && Number.isFinite(Number(value)))) {
      result.insertAdjacentHTML("beforeend", '<p class="empty">이 포켓몬의 Pokémon GO 기본 능력치가 없어 레벨별 CP · HP를 계산할 수 없습니다.</p>');
      return;
    }
    result.querySelector(".empty")?.remove();
    result.insertAdjacentHTML("beforeend", renderIvPowerUpTable(stats, attack, defense, stamina));
  } catch (error) {
    if (requestId !== ivResultRequestId) return;
    result.insertAdjacentHTML("beforeend", `<p class="empty">레벨별 CP · HP 계산 자료를 불러오지 못했습니다: ${esc(error.message)}</p>`);
  }
}

function localDateInputValue() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,"0")}-${String(now.getDate()).padStart(2,"0")}`;
}
function updateIvSpecimenPanel() {
  const panel = $("ivSpecimenPanel");
  if (panel) panel.hidden = false;
  const loginPrompt = $("ivSpecimenLoginPrompt");
  if (loginPrompt) loginPrompt.hidden = Boolean(currentAccount);
  const form = $("ivSpecimenForm");
  if (form) form.hidden = !currentAccount;
  const records = $("ivSpecimenSavedRecords");
  if (records) records.hidden = !currentAccount;
}
async function loadIvSpecimenMoves(pokemon, savedSpecimen = null) {
  const slots = [
    {id:"ivSpecimenFastMove", key:"fast_move", category:"노말", kind:"fast"},
    {id:"ivSpecimenChargedMove", key:"charged_move", category:"스페셜", kind:"charged"},
    {id:"ivSpecimenChargedMove2", key:"charged_move_2", category:"스페셜", kind:"charged"},
    {id:"ivSpecimenPlusMove", key:"plus_move", category:"+기술", kind:"category"},
    {id:"ivSpecimenGigantamaxMove", key:"gigantamax_move", category:"거다이맥스기술", kind:"category"},
    {id:"ivSpecimenDynamaxMove", key:"dynamax_move", category:"다이맥스기술", kind:"category"},
    {id:"ivSpecimenZMove", key:"z_move", category:"Z기술", kind:"category"},
    {id:"ivSpecimenTerastalMove", key:"terastal_move", category:"테라스탈 기술", kind:"category"}
  ];
  for (const slot of slots) {
    const select = $(slot.id);
    select.innerHTML = '<option value="">선택 안 함</option>';
    select.disabled = true;
  }
  if (!pokemon) return;
  try {
    const {go} = await getStaticDetailData();
    const rows = (go.pokemon_go_learnsets || []).filter(row => Number(row.pokemon_id) === Number(pokemon.id));
    const exact = rows.filter(row => String(row.form_name || "기본폼") === String(pokemon.form_name || "기본폼"));
    const baseRows = rows.filter(row => ["기본폼",""].includes(String(row.form_name || "기본폼")));
    const moves = new Map((go.pokemon_go_moves || []).map(move => [Number(move.id),move]));
    const rowMatchesSlot = (row, slot) => {
      const move = moves.get(Number(row.move_id));
      if (!move) return false;
      const rowCategory = goLearnsetSlotCategory(String(row.move_slot || ""));
      const moveCategory = goMoveListCategory(move);
      return slot.kind === "fast"
        ? ["노말","노말기술"].includes(rowCategory) || normalizeGoMoveCategory(move.category) === "노말"
        : slot.kind === "charged"
          ? (GO_CHARGED_SLOTS.has(String(row.move_slot || "")) || ["스페셜","스페셜기술"].includes(rowCategory)) && moveCategory !== "+기술"
          : moveCategory === slot.category || normalizeGoMoveCategory(row.move_slot) === slot.category;
    };
    for (const slot of slots) {
      const select = $(slot.id);
      const chosen = new Map();
      const preferredRows = exact.length ? exact : baseRows;
      let matchingRows = preferredRows.filter(row => rowMatchesSlot(row, slot));
      // A form may define only its special move categories; fill missing slots from the base form.
      if (!matchingRows.length && exact.length && String(pokemon.form_name || "기본폼") !== "기본폼") {
        matchingRows = baseRows.filter(row => rowMatchesSlot(row, slot));
      }
      for (const row of matchingRows) {
        const move = moves.get(Number(row.move_id));
        if (move) chosen.set(Number(move.id), move);
      }
      for (const move of [...chosen.values()].sort((a,b)=>String(a.name_ko || a.name_en).localeCompare(String(b.name_ko || b.name_en),"ko"))) {
        const option = document.createElement("option");
        option.value = String(move.id);
        option.textContent = move.name_ko || move.name_en;
        select.append(option);
      }
      const savedId = savedSpecimen?.[slot.key + "_id"];
      const savedName = savedSpecimen?.[slot.key + "_name"];
      if (savedId && ![...select.options].some(option => option.value === String(savedId))) {
        const option = document.createElement("option");
        option.value = String(savedId);
        option.textContent = savedName || "저장된 기술";
        select.append(option);
      }
      select.disabled = false;
    }
  } catch (error) {
    $("ivSpecimenMessage").textContent = "기술 목록을 불러오지 못했습니다: " + error.message;
  }
}
async function getIvSpecimenPhotoData() {
  const file = $("ivPhotoInput").files?.[0];
  if (!file) return "";
  return new Promise((resolve,reject) => {
    const image = new Image();
    const url = URL.createObjectURL(file);
    image.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        const scale = Math.min(1, 900 / Math.max(image.naturalWidth,image.naturalHeight));
        canvas.width = Math.max(1,Math.round(image.naturalWidth*scale));
        canvas.height = Math.max(1,Math.round(image.naturalHeight*scale));
        canvas.getContext("2d").drawImage(image,0,0,canvas.width,canvas.height);
        let quality = 0.72, data = canvas.toDataURL("image/jpeg",quality);
        while (data.length > 175000 && quality > 0.35) { quality -= 0.08; data = canvas.toDataURL("image/jpeg",quality); }
        URL.revokeObjectURL(url);
        resolve(data.length <= 180000 ? data : "");
      } catch (error) { URL.revokeObjectURL(url); reject(error); }
    };
    image.onerror = () => { URL.revokeObjectURL(url); reject(new Error("사진을 읽을 수 없습니다.")); };
    image.src = url;
  });
}
function resetIvCalculationInputs() {
  ivAppraisalIV = null;
  for (const id of ["ivAttackInput","ivDefenseInput","ivStaminaInput","ivCurrentCpInput","ivCurrentHpInput","ivCurrentLevelInput"]) {
    $(id).value = "";
  }
  $("ivCalculatorResults").innerHTML = '<p class="empty">포켓몬을 선택하고 개체값을 입력하거나 평가 사진을 첨부해 주세요.</p>';
}
function resetIvSpecimenEditor() {
  ivSpecimenPhotoExisting = "";
  $("ivSpecimenId").value = "";
  resetIvCalculationInputs();
  $("ivPhotoInput").value = "";
  $("ivPhotoPreview").hidden = true;
  $("ivPhotoPreview").removeAttribute("src");
  $("ivPhotoStatus").textContent = "";
  $("ivSpecimenNickname").value = "";
  for (const id of ["ivSpecimenCp","ivSpecimenHp"]) $(id).value = "";
  $("ivSpecimenObservedAt").value = localDateInputValue();
  $("ivSpecimenFastMove").value = "";
  $("ivSpecimenChargedMove").value = "";
  $("ivSpecimenChargedMove2").value = "";
  for (const id of ["ivSpecimenPlusMove","ivSpecimenGigantamaxMove","ivSpecimenDynamaxMove","ivSpecimenZMove","ivSpecimenTerastalMove"]) $(id).value = "";
  $("ivSpecimenSave").textContent = "내 포켓몬에 저장";
  $("ivSpecimenCancelEdit").hidden = true;
}
function renderIvSpecimenCards(rows, showActions = false) {
  return rows.length ? rows.map(row => {
    const pokemon = ivPokemonItems.find(item => Number(item.id) === Number(row.pokemon_id));
    const imageUrl = row.photo_data || (pokemon ? getIvPokemonImage(pokemon) : "");
    const displayName = row.nickname || row.korean_name || pokemon?.korean_name || "포켓몬";
    return `
      <article class="iv-summary-card iv-specimen-card">
        ${imageUrl ? `<img class="iv-specimen-artwork" src="${esc(imageUrl)}" alt="${esc(displayName)}" loading="lazy" onerror="this.hidden=true">` : ""}
        <div class="iv-specimen-card-content">
          <div class="iv-summary-heading"><strong>${esc(displayName)}</strong><span>${row.iv_percent == null ? "IV 미입력" : Number(row.iv_percent)+"%"}</span></div>
          <p class="muted">CP ${row.cp ?? "—"} · HP ${row.hp ?? "—"} · 공격 IV ${row.iv_attack ?? "—"}/15 · 방어 IV ${row.iv_defense ?? "—"}/15 · HP IV ${row.iv_stamina ?? "—"}/15</p>
          <p class="muted">${esc(row.observed_at || "관측 날짜 없음")} · ${esc(row.fast_move_name || "노말기술 미설정")} / ${esc(row.charged_move_name || "스페셜기술 미설정")} / ${esc(row.charged_move_2_name || "해방기술 미설정")} / +기술 ${esc(row.plus_move_name || (String(row.charged_move_name || "").endsWith("+") ? row.charged_move_name : String(row.charged_move_2_name || "").endsWith("+") ? row.charged_move_2_name : "미설정"))} · 거다이맥스 ${esc(row.gigantamax_move_name || "미설정")} · 다이맥스 ${esc(row.dynamax_move_name || "미설정")} · Z ${esc(row.z_move_name || "미설정")} · 테라스탈 ${esc(row.terastal_move_name || "미설정")}</p>
          ${showActions ? `<div><button type="button" class="outline" data-iv-specimen-edit="${Number(row.id)}">수정</button> <button type="button" class="outline" data-iv-specimen-delete="${Number(row.id)}">삭제</button></div>` : ""}
        </div>
      </article>`;
  }).join("") : '<p class="empty">저장한 포켓몬이 없습니다.</p>';
}
async function loadIvSpecimens() {
  const panel = $("ivSpecimenPanel");
  const overview = $("mySpecimensSection");
  if (!currentAccount) {
    if (overview) overview.hidden = true;
    return;
  }
  if (overview) overview.hidden = false;
  const overviewList = $("mySpecimenList");
  const list = $("ivSpecimenList");
  if (overviewList) overviewList.innerHTML = '<p class="empty">저장 기록을 불러오는 중입니다…</p>';
  if (list && panel && !panel.hidden) list.innerHTML = '<p class="empty">개체 기록을 불러오는 중입니다…</p>';
  try {
    const data = await api("/api/account/specimens");
    const allRows = (data.specimens || []).map(row => {
      const legacyPlus = String(row.charged_move_name || "").endsWith("+") ? "charged_move" :
        String(row.charged_move_2_name || "").endsWith("+") ? "charged_move_2" : "";
      return legacyPlus && !row.plus_move_id ? {
        ...row, plus_move_id: row[legacyPlus + "_id"], plus_move_name: row[legacyPlus + "_name"],
        [legacyPlus + "_id"]: null, [legacyPlus + "_name"]: ""
      } : row;
    });
    if (overviewList) {
      overviewList.innerHTML = renderIvSpecimenCards(allRows, true);
      overviewList._specimens = allRows;
      $("mySpecimenCount").textContent = allRows.length + "마리";
    }
    const selected = ivPokemonItems.find(p => String(p.id) === $("ivPokemonSelect").value);
    const rows = selected ? allRows.filter(row => Number(row.pokemon_id) === Number(selected.id)) : allRows;
    if (list && panel && !panel.hidden) {
      list.innerHTML = renderIvSpecimenCards(rows, true);
      if (!rows.length) list.innerHTML = '<p class="empty">선택한 포켓몬의 저장 기록이 없습니다.</p>';
      list._specimens = allRows;
    }
  } catch (error) {
    if (overviewList) overviewList.innerHTML = `<p class="empty">${esc(error.message)}</p>`;
    if (list && panel && !panel.hidden) list.innerHTML = `<p class="empty">${esc(error.message)}</p>`;
  }
}
$("ivSpecimenLogin").addEventListener("click", () => {
  $("accountDialog").showModal();
  $("accountMessage").textContent = "내 포켓몬 저장을 위해 일반 사용자 계정으로 로그인해 주세요.";
});
$("ivSpecimenForm").addEventListener("submit", async event => {
  event.preventDefault();
  if (!currentAccount) return;
  const pokemon = ivPokemonItems.find(p => String(p.id) === $("ivPokemonSelect").value);
  if (!pokemon) { $("ivSpecimenMessage").textContent = "먼저 포켓몬을 선택해 주세요."; return; }
  const values = ["ivAttackInput","ivDefenseInput","ivStaminaInput"].map(id => $(id).value.trim());
  if (values.some(value => value === "" || !Number.isInteger(Number(value)) || Number(value)<0 || Number(value)>15)) {
    $("ivSpecimenMessage").textContent = "개체값 계산을 먼저 완료해 주세요."; return;
  }
  const button = $("ivSpecimenSave");
  button.disabled = true;
  $("ivSpecimenMessage").textContent = "개인 기록을 안전하게 저장하고 있습니다…";
  try {
    const photoData = await getIvSpecimenPhotoData();
    if ($("ivPhotoInput").files?.length && !photoData) throw new Error("사진 크기를 줄이지 못했습니다. 더 작은 사진을 선택해 주세요.");
    const body = {
      id: Number($("ivSpecimenId").value) || undefined,
      pokemon_id: Number(pokemon.id), form_name: pokemon.form_name || "기본폼",
      nickname: $("ivSpecimenNickname").value.trim(),
      cp: $("ivSpecimenCp").value, hp: $("ivSpecimenHp").value,
      iv_attack: Number(values[0]), iv_defense: Number(values[1]), iv_stamina: Number(values[2]),
      fast_move_id: $("ivSpecimenFastMove").value || null,
      fast_move_name: $("ivSpecimenFastMove").selectedOptions[0]?.textContent || "",
      charged_move_id: $("ivSpecimenChargedMove").value || null,
      charged_move_name: $("ivSpecimenChargedMove").selectedOptions[0]?.textContent || "",
      charged_move_2_id: $("ivSpecimenChargedMove2").value || null,
      charged_move_2_name: $("ivSpecimenChargedMove2").selectedOptions[0]?.textContent || "",
      plus_move_id: $("ivSpecimenPlusMove").value || null,
      plus_move_name: $("ivSpecimenPlusMove").selectedOptions[0]?.textContent || "",
      gigantamax_move_id: $("ivSpecimenGigantamaxMove").value || null,
      gigantamax_move_name: $("ivSpecimenGigantamaxMove").selectedOptions[0]?.textContent || "",
      dynamax_move_id: $("ivSpecimenDynamaxMove").value || null,
      dynamax_move_name: $("ivSpecimenDynamaxMove").selectedOptions[0]?.textContent || "",
      z_move_id: $("ivSpecimenZMove").value || null,
      z_move_name: $("ivSpecimenZMove").selectedOptions[0]?.textContent || "",
      terastal_move_id: $("ivSpecimenTerastalMove").value || null,
      terastal_move_name: $("ivSpecimenTerastalMove").selectedOptions[0]?.textContent || "",
      photo_data: photoData || ivSpecimenPhotoExisting, observed_at: $("ivSpecimenObservedAt").value || localDateInputValue()
    };
    const editing = Boolean(body.id);
    const saved = await api("/api/account/specimens",{method:editing?"PUT":"POST",body:JSON.stringify(body)});
    $("ivSpecimenMessage").textContent = editing ? "개체 기록을 수정했습니다." : "개체 기록을 새로 저장했습니다.";
    resetIvSpecimenEditor();
    await loadIvSpecimens();
  } catch (error) { $("ivSpecimenMessage").textContent = error.message; }
  finally { button.disabled = false; }
});
$("ivSpecimenCancelEdit").addEventListener("click",resetIvSpecimenEditor);
async function handleIvSpecimenActions(event) {
  const edit = event.target.closest("[data-iv-specimen-edit]");
  const remove = event.target.closest("[data-iv-specimen-delete]");
  const list = event.currentTarget;
  const rows = list._specimens || [];
  if (edit) {
    const row = rows.find(item => Number(item.id) === Number(edit.dataset.ivSpecimenEdit));
    if (!row) return;
    const pokemon = ivPokemonItems.find(p => Number(p.id) === Number(row.pokemon_id));
    if (!pokemon) { alert("포켓몬 정보를 불러오지 못했습니다. 다시 시도해 주세요."); return; }
    const modal = $("ivCalculatorDialog");
    if (!modal.open) modal.showModal();
    $("ivPokemonSelect").value = String(pokemon.id);
    await loadIvSpecimenMoves(pokemon, row);
    $("ivSpecimenId").value = row.id;
    ivSpecimenPhotoExisting = row.photo_data || "";
    // The file input cannot be prefilled by the browser; show the saved private image as its preview.
    $("ivPhotoInput").value = "";
    if (ivPhotoObjectUrl) { URL.revokeObjectURL(ivPhotoObjectUrl); ivPhotoObjectUrl = ""; }
    if (ivSpecimenPhotoExisting) {
      $("ivPhotoPreview").src = ivSpecimenPhotoExisting;
      $("ivPhotoPreview").hidden = false;
      $("ivPhotoStatus").textContent = "기존에 저장된 사진입니다. 새 사진을 선택하지 않으면 이 사진이 유지됩니다.";
    } else {
      $("ivPhotoPreview").removeAttribute("src");
      $("ivPhotoPreview").hidden = true;
      $("ivPhotoStatus").textContent = "저장된 사진이 없습니다. 사진을 첨부하면 기록에 저장됩니다.";
    }
    $("ivAttackInput").value = row.iv_attack ?? "";
    $("ivDefenseInput").value = row.iv_defense ?? "";
    $("ivStaminaInput").value = row.iv_stamina ?? "";
    $("ivSpecimenNickname").value = row.nickname || "";
    for (const [id,key] of [["ivSpecimenCp","cp"],["ivSpecimenHp","hp"],["ivSpecimenObservedAt","observed_at"]]) $(id).value = row[key] ?? "";
    $("ivSpecimenFastMove").value = row.fast_move_id || "";
    $("ivSpecimenChargedMove").value = row.charged_move_id || "";
    $("ivSpecimenChargedMove2").value = row.charged_move_2_id || "";
    $("ivSpecimenPlusMove").value = row.plus_move_id || "";
    $("ivSpecimenGigantamaxMove").value = row.gigantamax_move_id || "";
    $("ivSpecimenDynamaxMove").value = row.dynamax_move_id || "";
    $("ivSpecimenZMove").value = row.z_move_id || "";
    $("ivSpecimenTerastalMove").value = row.terastal_move_id || "";
    $("ivSpecimenSave").textContent = "변경사항 저장";
    $("ivSpecimenCancelEdit").hidden = false;
    $("ivSpecimenMessage").textContent = "수정할 항목을 변경한 뒤 저장하세요.";
    $("ivSpecimenForm").scrollIntoView({behavior:"smooth",block:"nearest"});
  }
  if (remove) {
    if (!window.confirm("이 개체 기록을 삭제할까요?")) return;
    try {
      await api("/api/account/specimens/"+Number(remove.dataset.ivSpecimenDelete),{method:"DELETE"});
      $("ivSpecimenMessage").textContent="개체 기록을 삭제했습니다.";
      await loadIvSpecimens();
    } catch (error) { $("ivSpecimenMessage").textContent=error.message; }
  }
}
$("ivSpecimenList").addEventListener("click",handleIvSpecimenActions);
$("mySpecimenList").addEventListener("click",handleIvSpecimenActions);

function findIvMatches() {
  if (ivAppraisalIV) applyIvAppraisalInputs();
  showIvIvResult();
}
$("ivCalculatorResults").addEventListener("click", event => {
  const button = event.target.closest("[data-iv-candidate]");
  if (!button) return;
  const values = button.dataset.ivCandidate.split(",");
  if (values.length !== 3) return;
  ["ivAttackInput","ivDefenseInput","ivStaminaInput"].forEach((id,index) => { $(id).value = values[index]; });
  ["ivCurrentCpInput","ivCurrentHpInput","ivCurrentLevelInput"].forEach(id => { $(id).value = ""; });
  showIvIvResult();
});
$("ivCalculatorForm").addEventListener("submit", event => {
  event.preventDefault();
  showIvIvResult();
});
$("ivPokemonSelect").addEventListener("change", () => {
  // A newly selected Pokémon must not inherit the previous Pokémon's IV or CP/HP inputs.
  resetIvCalculationInputs();
  const pokemon = ivPokemonItems.find(p => String(p.id) === $("ivPokemonSelect").value);
  void loadIvSpecimenMoves(pokemon || null);
  void loadIvSpecimens();
});
function makeIvOcrImage(file) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const sourceUrl = URL.createObjectURL(file);
    image.onload = () => {
      const scale = Math.min(3, Math.max(2, 1800 / Math.max(image.naturalWidth, image.naturalHeight)));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(image.naturalWidth * scale);
      canvas.height = Math.round(image.naturalHeight * scale);
      const context = canvas.getContext("2d", { willReadFrequently: true });
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
      for (let i = 0; i < pixels.data.length; i += 4) {
        const gray = Math.min(255, Math.max(0, (pixels.data[i] * 0.299 + pixels.data[i + 1] * 0.587 + pixels.data[i + 2] * 0.114 - 110) * 1.65 + 128));
        pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = gray;
      }
      context.putImageData(pixels, 0, 0);
      URL.revokeObjectURL(sourceUrl);
      canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("사진 전처리에 실패했습니다.")), "image/png");
    };
    image.onerror = () => { URL.revokeObjectURL(sourceUrl); reject(new Error("사진을 열 수 없습니다.")); };
    image.src = sourceUrl;
  });
}
function normalizeIvPokemonName(value) {
  return String(value || "").toLocaleLowerCase().normalize("NFKC").replace(/[^\p{L}\p{N}]+/gu, "");
}
function getIvPokemonImage(p, shiny = false) {
  if (shiny) return p.home_shiny_image_url || p.shiny_image_url || p.home_image_url || p.image_url || defaultPokemonArtwork(p);
  return p.home_image_url || p.image_url || defaultPokemonArtwork(p);
}
function detectIvPokemonFromOcr(raw) {
  const source = String(raw || "").toLocaleLowerCase().normalize("NFKC");
  const text = normalizeIvPokemonName(source);
  if (!text || !ivPokemonItems.length) return {pokemon:null,candidates:[],shiny:/색이 다른|이로치|shiny/.test(source)};
  const aliases = (() => { try { return JSON.parse(localStorage.getItem("ivPokemonOcrAliases") || "{}"); } catch { return {}; } })();
  const savedId = aliases[text];
  const saved = ivPokemonItems.find(p => String(p.id) === String(savedId));
  const shiny = /색이 다른|이로치|shiny/.test(source);
  if (saved) return {pokemon:saved,candidates:[saved],shiny,remembered:true};
  const rows = ivPokemonItems.map(p => {
    const name = normalizeIvPokemonName(p.korean_name);
    const english = normalizeIvPokemonName(p.english_name);
    const form = normalizeIvPokemonName(p.form_name);
    const formKo = normalizeIvPokemonName(formNameKo(p.form_name));
    const variants = [name,english,name+formKo,formKo+name,name+form,form+name].filter(v => v.length >= 2);
    let score = 0;
    for (const variant of variants) {
      // Only accept a Pokémon name actually present in OCR text.
      // A short/noisy OCR fragment must never match arbitrary species names.
      if (text.includes(variant)) score = Math.max(score, 120 + variant.length);
    }
    // Base species name is sufficient; form words are optional and only refine the match.
    // Do not create candidates from generic OCR fragments or substrings.
    // Candidate suggestions require the full Korean or English base name.
    const exactBase = [name, english].filter(v => v.length >= 2 && text.includes(v));
    if (exactBase.length) score = Math.max(score, 120 + Math.max(...exactBase.map(v => v.length)));
    return {p,score};
  }).filter(row => row.score > 0).sort((a,b) => b.score-a.score || Number(a.p.national_number)-Number(b.p.national_number));
  // OCR hallucinations can accidentally contain several unrelated species names.
  // Never show a broad list of unrelated Pokémon as if they came from the photo.
  const species = [...new Set(rows.map(row => Number(row.p.national_number)))];
  const candidates = species.length === 1 ? rows.slice(0,8).map(row => row.p) : [];
  const top = rows.filter(row => row.score === rows[0]?.score);
  const pokemon = species.length === 1 && top.length === 1 && rows[0].score >= 78 ? top[0].p : null;
  return {pokemon,candidates,shiny};
}
function renderIvPokemonCandidates(candidates, shiny = false) {
  const host = $("ivPokemonCandidates");
  if (!host) return;
  if (!candidates.length) {
    host.innerHTML = '<p class="muted">이름과 비슷한 포켓몬을 찾지 못했습니다. 포켓몬 이름 일부를 검색해 주세요.</p>';
    return;
  }
  host.innerHTML = '<p class="muted">이름이 다르게 등록된 경우에도 폼 이름을 함께 비교했습니다. 맞는 포켓몬을 선택하세요.</p>' +
    candidates.map(p => {
      const normal = getIvPokemonImage(p,false), shinyUrl = p.home_shiny_image_url || p.shiny_image_url || "";
      const chosen = shiny && shinyUrl ? shinyUrl : normal;
      return `<article class="iv-pokemon-candidate"><img src="${esc(chosen)}" alt="${esc(p.korean_name)}"><div><strong>No.${String(p.national_number).padStart(4,"0")} ${esc(p.korean_name)}</strong><small>${esc(formNameKo(p.form_name))} · ${esc(p.english_name || "")}</small><div class="iv-candidate-actions"><button type="button" data-iv-pokemon-pick="${esc(p.id)}">기본 모습 선택</button>${shinyUrl ? `<button type="button" data-iv-shiny-pick="${esc(p.id)}">색이 다른 모습 선택</button>` : ""}<button type="button" data-iv-pokemon-remember="${esc(p.id)}">이 이름으로 기억</button></div></div></article>`;
    }).join("");
  host._candidates = candidates;
  host.dataset.shiny = shiny ? "1" : "0";
}
$("ivPokemonCandidates").addEventListener("click", event => {
  const button = event.target.closest("[data-iv-pokemon-pick],[data-iv-shiny-pick],[data-iv-pokemon-remember]");
  if (!button) return;
  const id = button.dataset.ivPokemonPick || button.dataset.ivShinyPick || button.dataset.ivPokemonRemember;
  const p = ivPokemonItems.find(item => String(item.id) === String(id));
  if (!p) return;
  if (button.hasAttribute("data-iv-pokemon-remember")) {
    const raw = normalizeIvPokemonName($("ivPhotoStatus").dataset.ocrText || $("ivPokemonSearch").value);
    try { const aliases=JSON.parse(localStorage.getItem("ivPokemonOcrAliases") || "{}"); aliases[raw]=String(p.id); localStorage.setItem("ivPokemonOcrAliases",JSON.stringify(aliases)); } catch {}
  }
  $("ivPokemonSearch").value = p.korean_name || p.english_name || "";
  renderIvPokemonOptions($("ivPokemonSearch").value);
  $("ivPokemonSelect").value = String(p.id);
  const isShinyChoice = button.hasAttribute("data-iv-shiny-pick") || (button.hasAttribute("data-iv-pokemon-remember") && $("ivPokemonCandidates").dataset.shiny === "1");
  const selectedImage = getIvPokemonImage(p,isShinyChoice);
  $("ivPokemonCandidates").innerHTML = `<article class="iv-pokemon-candidate"><img src="${esc(selectedImage)}" alt="${esc(p.korean_name)} ${isShinyChoice ? "색이 다른 모습" : "기본 모습"}"><div><strong>${esc(p.korean_name)} · ${esc(formNameKo(p.form_name))}</strong><small>${isShinyChoice ? "색이 다른 모습(이로치)" : "기본 모습"} 선택 완료${button.hasAttribute("data-iv-pokemon-remember") ? " · 다음부터 이 OCR 이름을 자동 연결합니다." : ""}</small></div></article>`;
  if (ivPhotoReady) findIvMatches({automatic:true});
});

function analyzeIvAppraisalImage(file) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const url = URL.createObjectURL(file);
    image.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        const scale = Math.min(1.5, 1800 / Math.max(image.naturalWidth, image.naturalHeight));
        canvas.width = Math.round(image.naturalWidth * scale);
        canvas.height = Math.round(image.naturalHeight * scale);
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
        const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const isFill = (r,g,b) => {
          const max = Math.max(r,g,b), min = Math.min(r,g,b);
          return max > 105 && max - min > 38 && max > b * 1.18 &&
            ((r > g * 1.06 && g > b * 1.08) || (g > r * 1.06 && r > b * 1.08) || (r > 150 && g < 125 && r > b * 1.35) || (r > 105 && g > 105 && b < 105 && Math.min(r,g) > b * 1.3));
        };
        const isTrack = (r,g,b) => {
          const max = Math.max(r,g,b), min = Math.min(r,g,b);
          // The appraisal track is neutral grey and can be very dark on some displays.
          // The grey remainder is rendered around RGB 226 on modern GO screenshots.
          // The old <220 ceiling rejected the actual track and caused false candidates.
          return max > 150 && max < 250 && max - min < 40;
        };
        // A red appraisal bar represents a full 15/15 stat. Because it has no
        // visible grey remainder, its own colored endpoint is also the track end.
        const isFullRed = (r,g,b) => r > 145 && r > g * 1.22 && r > b * 1.22 && g < 150;
        const rows = [];
        // Standard appraisal screenshot: three orange bars are inside the lower-left
        // portion of the leader appraisal card. Restrict both axes to avoid feathers,
        // HP bar, badge and other colored UI outside that card.
        const scanLeft = Math.round(width * 0.08);
        const scanRight = Math.round(width * 0.46);
        // Exclude the orange Ho-Oh feathers above the appraisal card; the three
        // stat bars sit lower in the screenshot (roughly 76–86% of image height).
        const scanTop = Math.round(height * 0.73);
        const scanBottom = Math.round(height * 0.89);
        // A colored label or icon can share the same scanline as a stat bar.
        // Keep the longest horizontal color run instead of spanning every colored
        // pixel on that row. Small gaps are joined to tolerate segmented/antialiased bars.
        // The appraisal bars contain two narrow white divider gaps between the three 5-point segments.
        // Join those separators so each stat is measured as one continuous filled bar.
        // The three appraisal ticks are separated by narrow dark seams; bridge them
        // to measure the complete orange fill instead of a single segment.
        const maxFillGap = Math.max(12, Math.round(width * 0.025));
        for (let y = scanTop; y < scanBottom; y++) {
          let count = 0, runStart = -1, runEnd = -1;
          const runs = [];
          for (let x = scanLeft; x < scanRight; x++) {
            const i = (y * width + x) * 4;
            if (isFill(data[i], data[i+1], data[i+2])) {
              count++;
              if (runStart < 0) runStart = x;
              runEnd = x;
            } else if (runStart >= 0 && x - runEnd > maxFillGap) {
              runs.push({ left: runStart, right: runEnd });
              runStart = -1;
              runEnd = -1;
            }
          }
          if (runStart >= 0) runs.push({ left: runStart, right: runEnd });
          const bestRun = runs.sort((a, b) => (b.right - b.left) - (a.right - a.left))[0];
          if (count >= Math.max(7, width * 0.012) && bestRun && bestRun.right - bestRun.left + 1 > width * 0.025) {
            rows.push({ y, count, left: bestRun.left, right: bestRun.right });
          }
        }
        const groups = [];
        for (const row of rows) {
          const last = groups[groups.length - 1];
          if (last && row.y - last.end <= Math.max(4, height * 0.009)) {
            last.end = row.y; last.rows.push(row);
          } else groups.push({ start: row.y, end: row.y, rows: [row] });
        }
        const median = values => {
          const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
          if (!sorted.length) return null;
          const middle = Math.floor(sorted.length / 2);
          return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
        };
        const bands = groups.filter(g => g.rows.length >= Math.max(2, height * 0.002))
          .map(g => {
            const rowWidths = g.rows.map(r => r.right - r.left + 1);
            const widest = Math.max(...rowWidths);
            // Ignore occasional scanlines widened by nearby colored text/icons.
            const stableRows = g.rows.filter((row, index) => rowWidths[index] >= Math.max(width * 0.025, widest * 0.55));
            const edgeRows = stableRows.length >= Math.max(2, Math.ceil(g.rows.length * 0.35)) ? stableRows : g.rows;
            return {
              y: (g.start + g.end) / 2, top: g.start, bottom: g.end,
              left: median(edgeRows.map(r => r.left)),
              right: median(edgeRows.map(r => r.right)),
              width: median(edgeRows.map(r => r.right - r.left + 1)),
              density: median(edgeRows.map(r => r.count)),
              rows: edgeRows
            };
          }).filter(b => b.width > width * 0.025 && b.density > width * 0.012);
        const merged = [];
        for (const band of bands) {
          const previous = merged[merged.length - 1];
          if (previous && band.y - previous.y < height * 0.028) {
            if (band.width * band.density > previous.width * previous.density) merged[merged.length - 1] = band;
          } else merged.push(band);
        }
        if (merged.length < 3) throw new Error("평가 막대 3개를 찾지 못했습니다. 평가 화면 전체가 선명하게 보이도록 첨부해 주세요.");
        // Evaluate every plausible colored band before choosing the three appraisal bars.
        // Picking the three strongest bands first can accidentally include unrelated UI.
        const measureTrack = band => {
          const trackEnds = [];
          // Measure the grey remainder on the same scanlines used to locate the
          // colored fill. This avoids taking a stray icon's outer edge as the bar end.
          for (const row of band.rows || []) {
            let run = 0, runEnd = row.right;
            for (let x = row.right + 1; x < Math.min(width, row.right + Math.round(width * 0.55)); x++) {
              const i = (row.y * width + x) * 4;
              if (isTrack(data[i], data[i+1], data[i+2])) { run++; runEnd = x; }
              else if (run) break;
            }
            if (run >= Math.max(3, (row.right - row.left + 1) * 0.045)) trackEnds.push(runEnd);
          }
          let fullRed = false;
          const y0 = Math.max(0, Math.floor(band.top - 1));
          const y1 = Math.min(height - 1, Math.ceil(band.bottom + 1));
          for (let y = y0; y <= y1 && !fullRed; y++) {
            for (let x = Math.round(band.left); x <= Math.round(band.right); x++) {
              const i = (y * width + x) * 4;
              if (isFullRed(data[i], data[i+1], data[i+2])) { fullRed = true; break; }
            }
          }
          // Compression, antialiasing and the rounded ends can hide the grey
          // track on some scanlines. One clean continuous grey run is sufficient;
          // use the median when multiple rows are available.
          const requiredTrackRows = 1;
          const trackEnd = trackEnds.length >= requiredTrackRows ? median(trackEnds) : (fullRed ? band.right : null);
          return {
            start: band.left, fillEnd: band.right, trackEnd,
            y: band.y
          };
        };
        const measured = merged.map(measureTrack).filter(t => Number.isFinite(t.trackEnd));
        if (measured.length < 3)
          throw new Error("평가 막대 3개 중 회색 빈 영역을 찾지 못한 막대가 있습니다. 막대가 모두 보이도록 다시 첨부해 주세요.");
        // Search all triples for a shared left edge and comparable full track length.
        // This rejects unrelated colored controls even when they are among the strongest bands.
        let tracks = null, bestScore = Infinity;
        for (let a = 0; a < measured.length - 2; a++) {
          for (let b = a + 1; b < measured.length - 1; b++) {
            for (let c = b + 1; c < measured.length; c++) {
              const candidate = [measured[a], measured[b], measured[c]].sort((x,y) => x.y-y.y);
              const starts = candidate.map(t => t.start);
              const totals = candidate.map(t => t.trackEnd - t.start + 1);
              const startSpread = Math.max(...starts) - Math.min(...starts);
              const totalSpread = Math.max(...totals) - Math.min(...totals);
              const medianTotal = [...totals].sort((x,y)=>x-y)[1];
              const score = startSpread / Math.max(1, medianTotal) + totalSpread / Math.max(1, medianTotal);
              if (startSpread <= medianTotal * 0.10 && totalSpread <= medianTotal * 0.28 && score < bestScore) {
                bestScore = score;
                tracks = candidate;
              }
            }
          }
        }
        if (!tracks) {
          const diagnostic = measured.slice(0, 8).map((t,i) => {
            const length = t.trackEnd - t.start + 1;
            return `${i+1}번 시작 ${t.start}px·끝 ${t.trackEnd}px·길이 ${length}px`;
          }).join(" / ");
          throw new Error(`서로 정렬된 평가 막대 3개를 찾지 못했습니다. 검출 후보: ${diagnostic}`);
        }
        // Three real appraisal bars must share a common left edge and a common
        // empty-track end. If the screenshot contains unrelated colored UI elements,
        // reject it instead of publishing fabricated IV values.
        // Each appraisal bar is measured against its own detected empty-track end.
        // Rounded corners, antialiasing and screenshot scaling can shift endpoints
        // slightly, so do not require identical absolute pixel coordinates.
        if (tracks.some(t => !Number.isFinite(t.trackEnd)))
          throw new Error("평가 막대 3개 중 회색 빈 영역을 찾지 못한 막대가 있습니다. 막대가 모두 보이도록 다시 첨부해 주세요.");
        const starts = tracks.map(t => t.start);
        const totals = tracks.map(t => t.trackEnd - t.start + 1);
        const startSpread = Math.max(...starts) - Math.min(...starts);
        const totalSpread = Math.max(...totals) - Math.min(...totals);
        const medianTotal = [...totals].sort((a,b)=>a-b)[1];
        // Screenshot scaling, rounded ends and per-row antialiasing can make
        // the measured grey track lengths differ. Keep the shared-origin check
        // strict, but tolerate moderate endpoint variation and normalize each
        // bar by its own detected track length.
        if (startSpread > medianTotal * 0.10 || totalSpread > medianTotal * 0.28) {
          const detail = tracks.map((t, i) => `${i + 1}번 시작 ${t.start}px·끝 ${t.trackEnd}px·길이 ${totals[i]}px`).join(" / ");
          throw new Error(`평가 막대 위치 분석 실패: ${detail} (시작 차이 ${startSpread}px, 길이 차이 ${totalSpread}px). 막대 3개가 모두 보이도록 평가 화면을 첨부해 주세요.`);
        }
        if (tracks.some(t => t.fillEnd <= t.start || t.trackEnd <= t.start || t.fillEnd > t.trackEnd + medianTotal * 0.03))
          throw new Error("평가 막대의 채움 영역을 정확히 찾지 못해 IV를 확정하지 않았습니다.");
        const values = tracks.map(t => {
          const total = t.trackEnd - t.start + 1;
          const filled = Math.max(0, Math.min(total, t.fillEnd - t.start + 1));
          return Math.max(0, Math.min(15, Math.round(filled / total * 15)));
        });
        URL.revokeObjectURL(url);
        resolve({ attack: values[0], defense: values[1], stamina: values[2] });
      } catch (error) {
        URL.revokeObjectURL(url);
        reject(error);
      }
    };
    image.onerror = () => { URL.revokeObjectURL(url); reject(new Error("평가 사진을 읽을 수 없습니다.")); };
    image.src = url;
  });
}
let ivPhotoAnalysisRequestId = 0;
$("ivPhotoInput").addEventListener("change", async event => {
  const requestId = ++ivPhotoAnalysisRequestId;
  const file = event.target.files?.[0];
  if (!file) return;
  const status = $("ivPhotoStatus");
  ivPhotoReady = true;
  ivAppraisalIV = null;
  $("ivAttackInput").value = $("ivDefenseInput").value = $("ivStaminaInput").value = "";
  if (!file.type.startsWith("image/")) { status.textContent = "이미지 파일을 선택해 주세요."; return; }
  if (file.size > 15 * 1024 * 1024) { status.textContent = "사진은 15MB 이하로 선택해 주세요."; return; }
  if (ivPhotoObjectUrl) URL.revokeObjectURL(ivPhotoObjectUrl);
  ivPhotoObjectUrl = URL.createObjectURL(file);
  $("ivPhotoPreview").src = ivPhotoObjectUrl;
  $("ivPhotoPreview").hidden = false;
  status.textContent = "사진에서 포켓몬 이름과 평가 막대를 확인하고 있습니다…";
  $("ivPokemonCandidates").innerHTML = "";
  try {
    await ensureIvPokemonItems();
    if (requestId !== ivPhotoAnalysisRequestId) return;
    if (!window.Tesseract?.createWorker) throw new Error("사진 인식 모듈을 불러오지 못했습니다. 새로고침 후 다시 시도해 주세요.");
    const worker = await Tesseract.createWorker("kor+eng");
    try {
      const processed = await makeIvOcrImage(file);
      const originalResult = await worker.recognize(file);
      const processedResult = await worker.recognize(processed);
      if (requestId !== ivPhotoAnalysisRequestId) return;
      const rawText = originalResult.data.text + " " + processedResult.data.text;
      $("ivPhotoStatus").dataset.ocrText = rawText;
      const detection = detectIvPokemonFromOcr(rawText);
      if (detection.pokemon) {
        $("ivPokemonSearch").value = detection.pokemon.korean_name || detection.pokemon.english_name || "";
        renderIvPokemonOptions($("ivPokemonSearch").value);
        $("ivPokemonSelect").value = String(detection.pokemon.id);
        resetIvCalculationInputs();
        $("ivPokemonCandidates").innerHTML = `<p class="muted">${esc(detection.pokemon.korean_name)} · ${esc(formNameKo(detection.pokemon.form_name))} 자동 인식 완료</p>`;
      } else {
        renderIvPokemonCandidates(detection.candidates, detection.shiny);
      }
      try {
        ivAppraisalIV = await analyzeIvAppraisalImage(file);
        if (requestId !== ivPhotoAnalysisRequestId) return;
        applyIvAppraisalInputs();
        $("ivPhotoStatus").textContent = `같은 사진에서 평가 막대 인식 완료: 공격 ${ivAppraisalIV.attack}/15 · 방어 ${ivAppraisalIV.defense}/15 · HP ${ivAppraisalIV.stamina}/15`;
      } catch (barError) {
        $("ivPhotoStatus").textContent = `이 사진에서 평가 막대를 찾지 못했습니다. 포켓몬 이름과 평가 막대가 함께 보이는 사진을 첨부해 주세요. (${barError.message})`;
      }
      status.textContent = detection.pokemon ? "포켓몬 이름을 인식했습니다. 평가 막대 결과를 확인해 주세요." : "포켓몬 이름을 자동으로 찾지 못했습니다. 아래 검색칸에서 직접 선택해 주세요.";
      if (ivAppraisalIV) showIvIvResult();
      else $("ivCalculatorResults").innerHTML = '<p class="empty">평가 화면 사진을 추가하거나 IV를 직접 입력하면 결과를 계산합니다.</p>';
    } finally { await worker.terminate(); }
  } catch (error) {
    if (requestId !== ivPhotoAnalysisRequestId) return;
    status.textContent = `사진 분석 중 오류: ${error.message}`;
    $("ivCalculatorResults").innerHTML = '<p class="empty">평가 막대가 보이는 사진을 첨부하거나 IV를 직접 입력해 주세요.</p>';
  }
});
$("publicMainMoveResults").addEventListener("click", event => {
  const button = event.target.closest("[data-main-move-index]");
  if (!button) return;
  const move = $("publicMainMoveResults")._matchedMoves?.[Number(button.dataset.mainMoveIndex)];
  if (!move) return;
  $("publicMainMoveLearners").innerHTML = `
    <h3>${esc(move.name)}를 배우는 포켓몬/폼 <small>${move.pokemon.length}개</small></h3>
    <div class="main-move-learner-grid">${move.pokemon.map(p => {
      const image = p.home_image_url || p.image_url || defaultPokemonArtwork(p);
      const displayName = pokemonDisplayName(p);
      const displayCategory = learnsetFormCategoryLabel(p);
      const showFormSuffix = !isArceusTypeForm(p) && !["메가진화", "거다이맥스"].includes(displayCategory);
      return `<button type="button" class="main-move-learner" data-pokemon-id="${p.id}">
        ${image ? `<img src="${esc(image)}" alt="" loading="lazy">` : ""}
        <span>No.${String(p.national_number).padStart(4, "0")}</span><strong>${esc(displayName)}</strong>${showFormSuffix ? `<small>${esc(learnsetFormLabel(p.form_name || "기본폼"))}</small>` : ""}
      </button>`;
    }).join("")}</div>`;
});
$("publicMainMoveLearners").addEventListener("click", event => {
  const button = event.target.closest("[data-pokemon-id]");
  if (button) openPokemonDetail(button.dataset.pokemonId);
});
function normalizeLegendaryFormKey(value, nationalNumber) {
  const form = String(value || "").normalize("NFKC").trim().toLocaleLowerCase().replace(/[\s_()（）-]+/g, "");
  if (!form || ["기본폼", "기본", "역전의용사", "normal", "standard", "hero"].includes(form)) return "hero";
  if (["검왕", "검왕폼", "왕의검", "crownedsword", "sword"].includes(form)) {
    // The GO learnset source labels Zamazenta's Crowned Shield rows as Crowned_sword.
    return Number(nationalNumber) === 889 ? "crowned_shield" : "crowned_sword";
  }
  if (["방패왕", "방패왕폼", "왕의방패", "crownedshield", "shield"].includes(form)) return "crowned_shield";
  if (Number(nationalNumber) === 888 && form === "crowned") return "crowned_sword";
  if (Number(nationalNumber) === 889 && form === "crowned") return "crowned_shield";
  return form;
}
function getLegendaryLearnsetForm(pokemon) {
  const dex = Number(pokemon?.national_number);
  if (![888, 889].includes(dex)) return "";
  const raw = pokemon?.form_name_en || pokemon?.form_key || pokemon?.form_name || pokemon?.pokemon_form || "기본폼";
  const key = normalizeLegendaryFormKey(raw, dex);
  return ["crowned_sword", "crowned_shield"].includes(key) ? key : "hero";
}
function normalizeUrshifuFormKey(value) {
  const form = String(value || "").normalize("NFKC").trim().toLocaleLowerCase().replace(/[\s_()（）-]+/g, "");
  // Accept canonical keys, translated names, and full labels such as
  // "Single Strike Style" / "Rapid Strike Style".
  if (form.includes("일격") || /single.*strike|singlestrike/.test(form)) return "single_strike";
  if (form.includes("연격") || /rapid.*strike|rapidstrike/.test(form)) return "rapid_strike";
  return form;
}
function normalizeGeneralLearnsetForm(value) {
  const raw = String(value || "").normalize("NFKC").trim();
  if (!raw) return "";
  const translated = formNameKo(raw);
  const canonical = translated && translated !== "기타 폼" ? translated : raw;
  const compact = canonical.toLocaleLowerCase().replace(/[\s_()（）-]+/g, "");
  return ["기본", "기본폼", "normal", "standard"].includes(compact) ? "base" : compact;
}
function learnsetMatchesPokemonForm(pokemon, learnset) {
  const dex = Number(pokemon?.national_number);
  const rawForm = learnset?.form_name_en || learnset?.form_key || learnset?.form_name;
  if ([888, 889].includes(dex)) {
    if (!rawForm) return Number(learnset?.pokemon_id) === Number(pokemon?.id) || getLegendaryLearnsetForm(pokemon) === "hero";
    return getLegendaryLearnsetForm(pokemon) === normalizeLegendaryFormKey(rawForm, dex);
  }
  if (!rawForm) return Number(learnset?.pokemon_id) === Number(pokemon?.id);
  const expectedRaw = pokemon?.form_name_en || pokemon?.form_key || pokemon?.form_name || pokemon?.pokemon_form || "기본폼";
  const expected = dex === 892 ? normalizeUrshifuFormKey(expectedRaw) : normalizeGeneralLearnsetForm(expectedRaw);
  const actual = dex === 892 ? normalizeUrshifuFormKey(rawForm) : normalizeGeneralLearnsetForm(rawForm);
  // Different form learnsets can share one internal Pokémon ID. Never mix
  // explicitly labelled form rows when the selected Pokédex form is known.
  return !expected || !actual || expected === actual;
}
async function getStaticPokemonDetail(id) {
  const sourcePokemon = (await getPublishedPokemonIndex()).find(item => String(item.id) === String(id));
  if (!sourcePokemon) throw new Error("포켓몬을 찾을 수 없습니다.");
  const pokemon = [888, 889].includes(Number(sourcePokemon.national_number)) && ["", "기본", "기본폼", "normal", "standard"].includes(String(sourcePokemon.form_name || "").toLowerCase())
    ? {...sourcePokemon, form_name:"역전의 용사", form_name_en:"Hero"}
    : sourcePokemon;
  // Crowned forms have independent Pokédex rows but share canonical GO species IDs.
  const goSpeciesId = Number(pokemon.go_species_id || pokemon.id);
  let latest = null;
  try {
    latest = await api(`/api/public/pokemon-detail?pokemon_id=${encodeURIComponent(goSpeciesId)}`);
  } catch { /* use the published static snapshot if the shared store is offline */ }
  const goLearnsetExclusions = latest?.go_learnset_exclusions || [];
  const isExcludedGoLearnset = row => goLearnsetExclusions.some(exclusion => {
    const moveId = Number(row?.move_id ?? row?.id);
    if (moveId !== Number(exclusion.move_id)) return false;
    // Exclusions are already scoped to the selected National Dex species by the Worker.
    // Do not require internal Pokémon IDs to match: alternate forms can use distinct IDs.
    const normalize = value => String(value || "").normalize("NFKC").toLowerCase().replace(/[\s_-]+/g, "");
    const normalizeForm = value => [888, 889].includes(Number(pokemon.national_number))
      ? normalizeLegendaryFormKey(value, Number(pokemon.national_number))
      : Number(pokemon.national_number) === 892 ? normalizeUrshifuFormKey(value) : normalize(value);
    const rowForm = normalizeForm(row?.form_name || "기본폼");
    const excludedForm = normalizeForm(exclusion.form_name || "기본폼");
    const rowSlot = normalizeGoMoveCategory(row?.move_slot || "");
    const excludedSlot = normalizeGoMoveCategory(exclusion.move_slot || "");
    return rowForm === excludedForm && rowSlot === excludedSlot;
  });
  const items = await getPublishedPokemonIndex();
  const speciesForms = items.filter(item => Number(item.national_number) === Number(pokemon.national_number));
  const base = speciesForms.find(item => Number(item.is_base_form) === 1) || speciesForms.find(item => item.form_name === "기본폼");
  const relatedIds = [...new Set([goSpeciesId, base?.go_species_id || base?.id].filter(Boolean).map(Number))];
  const extrasIds = new Set([goSpeciesId, base?.go_species_id || base?.id].filter(Boolean).map(Number));
  const [{go, extras}, mainMoveSummaries] = await Promise.all([
    getStaticDetailData(),
    getMainMoveSummaries(relatedIds)
  ]);
  // GO learnsets use internal Pokémon IDs, not National Dex numbers.
  // Zacian and Zamazenta are internal IDs 889 and 890 respectively.
  const idSet = new Set(relatedIds);
    const goMoveById = new Map((go.pokemon_go_moves || []).map(move => [Number(move.id), move]));
  const findRelated = table => (table || []).filter(row => extrasIds.has(Number(row.pokemon_id)));
  const allSpeciesIds = new Set(speciesForms.map(item => Number(item.id)));
  const multiAttackRows = (go.pokemon_go_learnsets || []).filter(row => {
    const move = goMoveById.get(Number(row.move_id));
    const isTypedMove = /^(멀티어택|multi-attack|심판의뭉치|judgment)/i.test(String(move?.name_ko || move?.name_en || ""));
    const rowForm = String(row.form_name || "");
    const typeAliases = {Normal: "노말", Fire: "불꽃", Water: "물", Electric: "전기", Grass: "풀", Ice: "얼음", Fighting: "격투", Poison: "독", Ground: "땅", Flying: "비행", Psychic: "에스퍼", Bug: "벌레", Rock: "바위", Ghost: "고스트", Dragon: "드래곤", Dark: "악", Steel: "강철", Fairy: "페어리"};
    const rawArceusType = String(pokemon.type1 || pokemon.form_name || "").replace(/타입$/u, "");
    const arceusType = typeAliases[rawArceusType] || (rawArceusType === "기본폼" || rawArceusType === "노말" ? "노말" : rawArceusType);
    const arceusTypedFormMatches = Number(pokemon.national_number) === 493 && String(move?.move_type || "") === arceusType;
    const matchesForm = rowForm === String(pokemon.form_name || "") || arceusTypedFormMatches;
    return isTypedMove && allSpeciesIds.has(Number(row.pokemon_id)) && matchesForm && String(move?.move_type || "") === arceusType;
  });
  const urshifuFormValues = [
    pokemon.form_name_en, pokemon.form_key, pokemon.form_name, pokemon.pokemon_form,
    pokemon.name_ko, pokemon.name, pokemon.form
  ].filter(Boolean).map(value => normalizeUrshifuFormKey(value));
  const urshifuSelectedForm = urshifuFormValues.find(value => value === "single_strike" || value === "rapid_strike") || "";
  const isUrshifu = Number(pokemon.national_number) === 892 || Number(pokemon.id) === 893;
  const isUrshifuRapidStrike = isUrshifu && urshifuSelectedForm === "rapid_strike";
  const isRapidUrshifuForbiddenMove = move => {
    const names = [move?.name_ko, move?.name_en, move?.name].filter(Boolean).join(" ").normalize("NFKC").toLocaleLowerCase();
    return /기습|보복|sucker\\s*punch|payback/i.test(names);
  };
  const moveRows = (go.pokemon_go_learnsets || []).filter(row => {
    const move = goMoveById.get(Number(row.move_id));
    const moveName = String(move?.name_ko || move?.name_en || move?.name || "");
    if (isUrshifuRapidStrike && isRapidUrshifuForbiddenMove(move)) return false;
    // Keep the Admin Center's saved learnset authoritative: do not synthesize
    // moves from external/static fallback data in the main detail window.
    const formMatches = isUrshifu && urshifuSelectedForm
      ? normalizeUrshifuFormKey(row.form_name_en || row.form_key || row.form_name || "") === urshifuSelectedForm
      : learnsetMatchesPokemonForm(pokemon, row);
    return idSet.has(Number(row.pokemon_id)) && formMatches &&
      !isExcludedGoLearnset(row) &&
      !/^(멀티어택|multi-attack|심판의뭉치|judgment)/i.test(moveName);
  });
  const goMoveMap = new Map();
  for (const learnset of moveRows) {
    const move = goMoveById.get(Number(learnset.move_id));
    if (!move) continue;
    const key = `${move.name_ko || move.name_en}:${learnset.move_slot}`;
    const prior = goMoveMap.get(key);
    if (!prior || Number(learnset.pokemon_id) === goSpeciesId) goMoveMap.set(key, {...move, pokemon_id: learnset.pokemon_id, form_name: learnset.form_name, move_slot: goMoveListCategory(move) === "+기술" ? "+기술" : learnset.move_slot, is_legacy: learnset.is_legacy});
  }
  // Explicitly guarantee the published Zamazenta Hero GO move list in the detail view.
  // Some legacy detail payloads omit/normalize the Hero form label even though the
  // canonical static learnset is present. Keep this fallback scoped to internal ID
  // 890 + National Dex 889 + Hero only; Crowned Shield and Eternatus are untouched.
  if (Number(pokemon.id) === 890 && Number(pokemon.national_number) === 889 && getLegendaryLearnsetForm(pokemon) === "hero") {
    const heroMoveSlots = [
      [29, "노말기술"], [57, "노말기술"], [20, "노말기술"], [67, "노말기술"],
      [133, "스페셜기술"], [122, "스페셜기술"], [195, "스페셜기술"], [174, "스페셜기술"]
    ];
    for (const [moveId, moveSlot] of heroMoveSlots) {
      const move = goMoveById.get(moveId);
      if (!move) continue;
      const heroLearnset = { ...move, id: moveId, pokemon_id: 890, form_name: "Hero", move_slot: moveSlot };
      if (isExcludedGoLearnset(heroLearnset)) continue;
      const key = `${move.name_ko || move.name_en}:${moveSlot}`;
      if (!goMoveMap.has(key)) goMoveMap.set(key, {...heroLearnset, is_legacy: 0});
    }
  }
  const goMoves = [...goMoveMap.values()]
    // Admin-saved rows are the sole source of displayed GO moves.
    .filter(move => !isUrshifuRapidStrike || !isRapidUrshifuForbiddenMove(move))
    .sort((a, b) => {
      const aDirect = Number(a.pokemon_id) === goSpeciesId ? 0 : 1;
      const bDirect = Number(b.pokemon_id) === goSpeciesId ? 0 : 1;
      return aDirect - bDirect || String(a.move_slot).localeCompare(String(b.move_slot)) || String(a.name_ko).localeCompare(String(b.name_ko), "ko");
    });
  const goRecommendations = (go.pokemon_go_recommendations || [])
    .filter(row => Number(row.pokemon_id) === goSpeciesId && row.battle_mode === "raid")
    .map(row => {
      const move = goMoveById.get(Number(row.move_id));
      return move ? {...row, name_ko: move.name_ko, name_en: move.name_en, move_type: move.move_type, category: move.category, power: move.power, energy: move.energy} : null;
    }).filter(Boolean).sort((a, b) => String(a.move_slot).localeCompare(String(b.move_slot)) || Number(a.recommendation_order) - Number(b.recommendation_order));
  const mainMoves = relatedIds.flatMap(pokemonId => (mainMoveSummaries[String(pokemonId)] || []).flatMap(move =>
    (move.generations || []).map(generation => ({name_ko: move.name, generation}))
  ));
  const snapshot = {
    pokemon,
    go_stats: (go.pokemon_go_stats || []).filter(row => extrasIds.has(Number(row.pokemon_id))),
    go_moves: goMoves,
    go_recommendations: goRecommendations,
    main_moves: mainMoves,
    forms: findRelated(extras.pokemon_forms).filter(row => Number(row.is_published) === 1),
    costumes: findRelated(extras.pokemon_costumes).filter(row => Number(row.is_published) === 1),
    transformations: findRelated(extras.pokemon_transformations).filter(row => Number(row.is_published) === 1),
    descriptions: findRelated(extras.pokemon_descriptions)
  };
  if (!latest?.pokemon) return snapshot;
  const merge = (field, keyOf, latestRows = latest[field] || []) => {
    const rows = new Map();
    for (const row of [...(snapshot[field] || []), ...latestRows]) rows.set(keyOf(row), row);
    return [...rows.values()];
  };
  const statsByPokemon = new Map((snapshot.go_stats || []).map(row => [Number(row.pokemon_id), row]));
  for (const row of latest.go_stats || []) {
    const prior = statsByPokemon.get(Number(row.pokemon_id)) || {};
    const combined = {...prior, ...row};
    for (const field of ["attack", "defense", "stamina", "max_cp", "max_hp", "buddy_distance"]) combined[field] = row[field] ?? prior[field] ?? null;
    statsByPokemon.set(Number(row.pokemon_id), combined);
  }
  // The live detail API can return learnset rows from a different form/species
  // when its legacy IDs overlap. For Zacian/Zamazenta, keep the verified,
  // form-filtered static GO learnset as the sole source of displayed moves.
  const latestMoves = [888,  889].includes(Number(pokemon.national_number))
    ? []
    : (latest.go_moves || []).filter(move => {
        if (!/^(멀티어택|multi-attack|심판의뭉치|judgment)/i.test(String(move.name_ko || move.name_en || ""))) return true;
        const matchesForm = Number(move.pokemon_id) === Number(pokemon.id) || String(move.form_name || "") === String(pokemon.form_name || "") || (move.form_name === "노말타입" && pokemon.form_name === "기본폼" && pokemon.type1 === "노말");
        return matchesForm && String(move.move_type || "") === String(pokemon.type1 || "");
      });
  return {
    ...snapshot,
    ...latest,
    go_stats: [...statsByPokemon.values()],
    go_moves: merge("go_moves", row => `${row.name_ko || row.name_en}:${row.move_slot}`, latestMoves).filter(row => !isExcludedGoLearnset(row)),
    // Keep the selected published Hero/Crowned identity for Zacian and Zamazenta.
    // The live detail payload may normalize the shared species row to another form.
    pokemon: [888, 889].includes(Number(snapshot.pokemon?.national_number)) ? snapshot.pokemon : latest.pokemon,
    go_recommendations: merge("go_recommendations", row => `${row.id ?? row.move_id}:${row.battle_mode || "raid"}`),
    main_moves: merge("main_moves", row => `${String(row.name_ko || row.name_en).toLocaleLowerCase()}:${row.generation || 0}`),
    forms: merge("forms", row => String(row.id ?? `${row.pokemon_id}:${row.form_name}`)),
    costumes: merge("costumes", row => String(row.id ?? `${row.pokemon_id}:${row.costume_name}`)),
    transformations: merge("transformations", row => String(row.id ?? `${row.pokemon_id}:${row.transformation_name}`)),
    descriptions: merge("descriptions", row => String(row.id ?? `${row.pokemon_id}:${row.language || "ko"}`))
  };
}
function roundedPath(context, x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2);
  context.beginPath();
  context.moveTo(x + r, y);
  context.lineTo(x + width - r, y);
  context.quadraticCurveTo(x + width, y, x + width, y + r);
  context.lineTo(x + width, y + height - r);
  context.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  context.lineTo(x + r, y + height);
  context.quadraticCurveTo(x, y + height, x, y + height - r);
  context.lineTo(x, y + r);
  context.quadraticCurveTo(x, y, x + r, y);
  context.closePath();
}
function makePokemonShareUrl(pokemonId, isShiny) {
  const shareUrl = new URL(`/share/pokemon/${encodeURIComponent(pokemonId)}`, WORKER_BASE);
  if (isShiny) shareUrl.searchParams.set("shiny", "1");
  shareUrl.searchParams.set("v", "3");
  return shareUrl.href;
}
async function makePokemonShareImage(pokemon, imageUrl) {
  const image = new Image();
  image.crossOrigin = "anonymous";
  image.src = imageUrl || defaultPokemonArtwork(pokemon);
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = 1200;
  canvas.height = 630;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("공유 이미지를 만들 수 없습니다.");
  context.fillStyle = "#f4f6f9";
  context.fillRect(0, 0, canvas.width, canvas.height);
  roundedPath(context, 28, 28, 1144, 574, 28);
  context.fillStyle = "#ffffff";
  context.fill();
  context.strokeStyle = "#e3e7ee";
  context.lineWidth = 2;
  context.stroke();
  roundedPath(context, 58, 74, 430, 482, 22);
  const gradient = context.createLinearGradient(58, 74, 488, 556);
  gradient.addColorStop(0, "#f8f9fb");
  gradient.addColorStop(1, "#edf1f6");
  context.fillStyle = gradient;
  context.fill();
  // 공유 미리보기 서비스가 가장자리를 잘라도 포켓몬 전체가 남도록 넉넉한 여백을 둔다.
  const scale = Math.min(300 / image.width, 350 / image.height);
  const imageWidth = image.width * scale;
  const imageHeight = image.height * scale;
  context.drawImage(image, 58 + (430 - imageWidth) / 2, 74 + (482 - imageHeight) / 2, imageWidth, imageHeight);
  roundedPath(context, 548, 74, 58, 58, 17);
  context.fillStyle = "#e53935";
  context.fill();
  context.fillStyle = "#fff";
  context.font = "900 34px system-ui, sans-serif";
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText("P", 577, 104);
  context.textAlign = "left";
  context.fillStyle = "#22252e";
  context.font = "900 25px system-ui, sans-serif";
  context.fillText("POKÉDEX", 622, 96);
  context.fillStyle = "#858c99";
  context.font = "700 13px system-ui, sans-serif";
  context.fillText("포켓몬고 · NATIONAL & FORMS", 622, 119);
  context.fillStyle = "#9aa1ac";
  context.font = "900 18px system-ui, sans-serif";
  context.fillText(`NATIONAL DEX  ·  No. ${String(pokemon.national_number).padStart(4, "0")}`, 548, 183);
  context.fillStyle = "#22252e";
  context.font = "900 56px system-ui, sans-serif";
  context.fillText(pokemonDisplayName(pokemon) || "포켓몬", 548, 256, 530);
  context.fillStyle = "#737c8b";
  context.font = "600 25px system-ui, sans-serif";
  context.fillText(String(pokemon.english_name || ""), 552, 297, 520);
  const chips = [isArceusTypeForm(pokemon) ? "" : pokemon.form_name, pokemon.type1, pokemon.type2, pokemon.rarity_category].filter(Boolean);
  let chipX = 548;
  for (const chip of chips) {
    context.font = "800 16px system-ui, sans-serif";
    const chipWidth = Math.min(170, context.measureText(String(chip)).width + 28);
    roundedPath(context, chipX, 329, chipWidth, 38, 19);
    context.fillStyle = "#f1f2f5";
    context.fill();
    context.fillStyle = "#4f5867";
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillText(String(chip), chipX + chipWidth / 2, 348, chipWidth - 14);
    context.textAlign = "left";
    chipX += chipWidth + 9;
    if (chipX > 1080) break;
  }
  const description = String(pokemon.description || `${pokemon.korean_name}의 도감 정보를 확인해 보세요.`);
  context.fillStyle = "#606978";
  context.font = "500 20px system-ui, sans-serif";
  const words = description.split(/\s+/);
  let line = "";
  let lineY = 414;
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (context.measureText(candidate).width > 555 && line) {
      context.fillText(line, 550, lineY);
      line = word;
      lineY += 31;
      if (lineY > 505) break;
    } else line = candidate;
  }
  if (line && lineY <= 505) context.fillText(line, 550, lineY);
  context.fillStyle = "#a0a6b0";
  context.font = "700 15px system-ui, sans-serif";
  context.fillText("pokedex-pokemon-go.pages.dev", 548, 545);
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("이미지 파일로 저장하지 못했습니다.")), "image/png"));
}
function renderDetailGoLevelTable(stats, isAdmin) {
  const levels = Array.from({length: 37}, (_, index) => index + 15);
  const rows = levels.map(level => {
    const value = goCpAtLevel(stats, level, 15, 15, 15);
    return '<tr><th>' + level + (level === 51 ? '*' : '') + '</th><td>' + (value?.cp ?? '-') + '</td>' +
      (isAdmin ? '<td>' + (value?.hp ?? '-') + '</td>' : '') + '</tr>';
  }).join('');
  return '<section class="detail-section level-cp-section">' +
    '<h3>' + (isAdmin ? '레벨별 100% CP · 최대 HP' : '레벨별 100% CP') + '</h3>' +
    '<p class="level-cp-basis"><strong>기준 IV 15 / 15 / 15 (100%)</strong><span>15~51레벨 · 51레벨은 베스트 파트너 부스트 적용 기준입니다.</span></p>' +
    '<div class="level-cp-grid"><table><thead><tr><th>레벨</th><th>100% CP</th>' +
    (isAdmin ? '<th>최대 HP</th>' : '') +
    '</tr></thead><tbody>' + rows + '</tbody></table></div>' +
    '<p class="muted">CP와 HP는 게임 내 반올림 규칙에 따른 예상치입니다. 51레벨은 베스트 파트너 상태에서만 적용됩니다.</p>' +
    '</section>';
}

// 포켓몬 상세 정보 불러오기
async function openPokemonDetail(id) {
  const detailDialog = $("pokemonDetailDialog");
  const detailContent = $("detailContent");

  if (!detailDialog.open) detailDialog.showModal();
  $("detailTitle").textContent = "포켓몬 정보";
   
  detailContent.innerHTML = `<div class="detail-loading">정보를 불러오는 중입니다...</div>`;

  try {
    const data = await getStaticPokemonDetail(id);
    const p = data.pokemon;
    // Keep Zamazenta Hero's GO move sections visible even if a stale/partial
    // detail payload omits its learnset rows. This is scoped to National Dex
    // 889 + internal ID 890; Crowned Shield and Eternatus are not affected.
    const isZamazentaHeroDetail = Number(p?.id) === 890 && Number(p?.national_number) === 889 && getLegendaryLearnsetForm(p) === "hero";
    const adminSession = await api("/api/admin/me").catch(() => ({authenticated:false}));
    const isAdmin = Boolean(adminSession.authenticated);
    const isLoggedInUser = Boolean(currentAccount);
     const items = await getPublishedPokemonIndex();
     const basePokemon = items.find(item => Number(item.national_number) === Number(p.national_number) && (Number(item.is_base_form) === 1 || item.form_name === "기본폼"));
     const baseStats = data.go_stats?.find(row => Number(row.pokemon_id) === Number(basePokemon?.id));
     const directStats = data.go_stats?.find(row => Number(row.pokemon_id) === Number(p.id));
     const statFields = ["attack", "defense", "stamina", "max_cp", "max_hp", "buddy_distance"];
     const stats = baseStats || directStats
       ? { ...(baseStats || {}), ...(directStats || {}), ...Object.fromEntries(statFields.map(field => [field, directStats?.[field] ?? baseStats?.[field] ?? null])) }
       : null;

    $("detailTitle").textContent = pokemonDisplayName(p);

    const normalImageUrl = p.home_image_url || p.image_url || defaultPokemonArtwork(p);
    const shinyImageUrl = p.home_shiny_image_url || p.shiny_image_url || "";
    const firstImageUrl = normalImageUrl || shinyImageUrl;
    const image = firstImageUrl
      ? `<div class="detail-image-panel"><img id="detailPokemonImage" src="${esc(firstImageUrl)}" alt="${esc(p.korean_name)}"><span id="detailImageFallback" hidden>이미지를 불러오지 못했습니다.</span><div class="detail-image-actions"><button type="button" class="outline" id="normalImageButton" ${normalImageUrl ? "" : "disabled"}>기본색</button>${shinyImageUrl ? `<button type="button" class="outline" id="shinyImageButton">색이 다른 모습</button>` : ""}</div></div>`
      : "";

    const info = (label, value) => `
      <div>
        <small>${esc(label)}</small>
        <strong>${esc(value ?? "-")}</strong>
      </div>
    `;

    const section = (title, items, render) => {
      if (!items?.length) return "";
      return `
        <section class="detail-section">
          <h3>${esc(title)}</h3>
          <div class="detail-list">
            ${items.map(render).join("")}
          </div>
        </section>
      `;
    };

    const item = (title, description) => `
      <div class="detail-item">
        <strong>${esc(title)}</strong>
        <small>${esc(description || "-")}</small>
      </div>
    `;const goMoveSection = (title, slot) => {
  // Render the known Hero move sections directly. Do not make their headings
  // depend on API learnset rows, category aliases, or stale service-worker data.
  if (isZamazentaHeroDetail && (slot === "노말" || slot === "스페셜")) {
    const heroMoves = slot === "노말" ? [
      {name_ko:"메탈클로",move_type:"강철",power:6,energy:5},
      {name_ko:"바크아웃",move_type:"악",power:11,energy:13},
      {name_ko:"전광석화",move_type:"노말",power:10,energy:13},
      {name_ko:"얼음엄니",move_type:"얼음",power:12,energy:20}
    ] : [
      {name_ko:"문포스",move_type:"페어리",power:130,energy:100},
      {name_ko:"아이언헤드",move_type:"강철",power:60,energy:-50},
      {name_ko:"깨물어부수기",move_type:"악",power:65,energy:-33},
      {name_ko:"인파이트",move_type:"격투",power:105,energy:-100}
    ];
    return section(title, heroMoves, m =>
      item(m.name_ko, `${m.move_type} · 위력 ${m.power} · 에너지 ${Number.isFinite(Number(m.energy)) ? Math.abs(Number(m.energy)) : m.energy} · 쿨다운 미입력`)
    );
  }
  const moves = [...new Map(
    (data.go_moves || [])
      .filter(m => {
        const value = String(m.move_slot || "").trim();
        const category = goMoveListCategory(m);
        const specialCategory = ["거다이맥스기술", "다이맥스기술", "Z기술", "테라스탈 기술"];
        if (slot === "+기술") return category === "+기술" || value === "+기술";
        if (category === "+기술") return false;
        if (specialCategory.includes(category)) return category === goLearnsetSlotCategory(slot);
        if (specialCategory.includes(goLearnsetSlotCategory(slot))) {
          return normalizeGoMoveCategory(value) === goLearnsetSlotCategory(slot);
        }
        return GO_CHARGED_SLOTS.has(slot) ? value === slot
          : value === slot || normalizeGoMoveCategory(value) === goLearnsetSlotCategory(slot);
      })
      .map(m => [m.name_ko || m.name_en, m])
  ).values()];

  return section(title, moves, m =>
    item(
      m.name_ko || m.name_en,
      `${m.move_type || "-"} · 위력 ${m.power ?? "-"} · 에너지 ${m.energy != null && Number.isFinite(Number(m.energy)) ? Math.abs(Number(m.energy)) : (m.energy ?? "-")} · ${formatGoMoveCooldown(m)}${m.is_legacy ? " · 레거시" : ""}`
    )
  );
};
    detailContent.innerHTML = `
      <div class="detail-hero">
        ${image}
        <div class="detail-info">
          ${info("도감 번호", `No. ${String(p.national_number).padStart(4, "0")}`)}
          ${info("영문 이름", p.english_name)}
          ${info("타입", [p.type1, p.type2].filter(Boolean).join(" / "))}
          ${isArceusTypeForm(p) ? "" : info("폼", p.form_name)}
          ${p.gender_form ? info("성별", p.gender_form) : ""}
          ${info("세대", p.generation)}
          ${info("지역", p.region)}
          ${info("포켓몬 분류", p.rarity_category || "일반")}
          ${info("교환 상태", p.trade_status || "미설정")}
        </div>
      </div>

      ${p.description ? `
        <section class="detail-section">
          <h3>도감 설명</h3>
          <p>${esc(p.description)}</p>
        </section>
      ` : ""}

      ${stats ? `
        <section class="detail-section">
          <h3>포켓몬 GO 능력치</h3>
          <div class="detail-info">
            ${info("공격", stats.attack)}
            ${info("방어", stats.defense)}
            ${info("체력", stats.stamina)}
            ${info("최대 CP", stats.max_cp)}
            ${info("최대 HP", stats.max_hp)}
            ${info("파트너 거리", stats.buddy_distance)}
          </div>
        </section>
      ` : ""}

      ${goMoveSection("노말기술", "노말")}
      ${goMoveSection("스페셜기술", "스페셜")}
      ${goMoveSection("해방기술", "해방기술")}
      ${goMoveSection("+기술", "+기술")}
      ${goMoveSection("거다이맥스기술", "거다이맥스기술")}
      ${goMoveSection("다이맥스기술", "다이맥스기술")}
      ${goMoveSection("Z기술", "Z기술")}
      ${goMoveSection("테라스탈 기술", "테라스탈 기술")}
      ${isAdmin ? '<div class="detail-admin-actions"><button type="button" class="outline" id="detailOpenGoAdmin">관리자 기술 수정</button></div>' : ""}
      ${!isLoggedInUser || isAdmin ? section("레이드 추천 노말기술",
        (data.go_recommendations || []).filter(m => m.move_slot === "FAST"),
        m => item(m.name_ko || m.name_en,
          `${m.move_type || "-"} · 위력 ${m.power ?? "-"} · 에너지 ${m.energy != null && Number.isFinite(Number(m.energy)) ? Math.abs(Number(m.energy)) : (m.energy ?? "-")} · ${formatGoMoveCooldown(m)}`)
      ) + section("레이드 추천 스페셜기술",
        (data.go_recommendations || []).filter(m => m.move_slot === "CHARGED"),
        m => item(m.name_ko || m.name_en,
          `${m.move_type || "-"} · 위력 ${m.power ?? "-"} · 에너지 ${m.energy != null && Number.isFinite(Number(m.energy)) ? Math.abs(Number(m.energy)) : (m.energy ?? "-")} · ${formatGoMoveCooldown(m)}`)
      ) + section("레이드 추천 거다이기술",
        (data.go_recommendations || []).filter(m => m.move_slot === "GMAX"),
        m => item(m.name_ko || m.name_en,
          `${m.move_type || "-"} · 위력 ${m.power ?? "-"} · 에너지 ${m.energy != null && Number.isFinite(Number(m.energy)) ? Math.abs(Number(m.energy)) : (m.energy ?? "-")} · ${formatGoMoveCooldown(m)}`)
      ) + section("레이드 추천 Z기술",
        (data.go_recommendations || []).filter(m => m.move_slot === "Z"),
        m => item(m.name_ko || m.name_en,
          `${m.move_type || "-"} · 위력 ${m.power ?? "-"} · 에너지 ${m.energy != null && Number.isFinite(Number(m.energy)) ? Math.abs(Number(m.energy)) : (m.energy ?? "-")} · ${formatGoMoveCooldown(m)}`)
      ) : ""}
      ${stats?.attack != null && stats?.defense != null && stats?.stamina != null ? renderDetailGoLevelTable(stats, isAdmin) : ""}

    ${section("폼", data.forms,
  f => item(
    formNameKo(f.form_name || f.form_name_en),
    `${f.region || "-"} · ${[f.type1, f.type2].filter(Boolean).join(" / ")}`
  )
)}


      ${section("코스튬", data.costumes,
        c => item(
          c.costume_name || c.costume_name_en,
          `${c.event_name || "-"} · ${c.release_date || "-"}`
        )
      )}

      ${section("변신", data.transformations,
        t => item(
          t.transformation_name || t.target_form_name,
          t.description || t.transformation_type
        )
      )}

      ${section("게임별 설명", data.descriptions,
        d => item(
          d.game_title || `${d.generation || ""}세대`,
          d.description
        )
      )}
    `;
    const detailGoAdminButton = $("detailOpenGoAdmin");
    if (detailGoAdminButton) detailGoAdminButton.addEventListener("click", () => {
      $("adminCategoryGo").open = true;
      $("adminOpen").click();
    });
    const detailImage = $("detailPokemonImage");
    if (detailImage) detailImage.addEventListener("error", () => {
      if (detailImage.src !== new URL(defaultPokemonArtwork(p), location.href).href && defaultPokemonArtwork(p)) {
        detailImage.src = defaultPokemonArtwork(p);
        return;
      }
      detailImage.hidden = true;
      $("detailImageFallback").hidden = false;
    });
    if (shinyImageUrl) {
      const imageElement = $("detailPokemonImage");
      $("shinyImageButton").onclick = () => {
        imageElement.src = shinyImageUrl;
        imageElement.alt = `${p.korean_name} 색이 다른 모습`;
        imageElement.hidden = false;
        $("detailImageFallback").hidden = true;
      };
      if (normalImageUrl) {
        $("normalImageButton").onclick = () => {
          imageElement.src = normalImageUrl;
          imageElement.alt = p.korean_name;
          imageElement.hidden = false;
          $("detailImageFallback").hidden = true;
        };
      }
    }
    const shareText = `No. ${String(p.national_number).padStart(4, "0")} ${pokemonDisplayName(p)} · ${[isArceusTypeForm(p) ? "" : p.form_name, p.type1, p.type2].filter(Boolean).join(" · ")} 포켓몬 도감`;
    const shareButton = $("sharePokemonButton");
    if (shareButton) shareButton.onclick = async () => {
      const currentImage = $("detailPokemonImage")?.src || normalImageUrl;
      const isShiny = Boolean(shinyImageUrl && currentImage === new URL(shinyImageUrl, location.href).href);
      const shareUrl = makePokemonShareUrl(p.id, isShiny);
      try {
        if (navigator.share) await navigator.share({ title: `${p.korean_name} | POKÉDEX포켓몬고`, text: shareText, url: shareUrl });
        else {
          let copied = false;
          try {
            if (navigator.clipboard?.writeText) {
              await navigator.clipboard.writeText(shareUrl);
              copied = true;
            }
          } catch { /* try the legacy clipboard path in older browsers and app webviews */ }
          if (!copied) {
            const field = document.createElement("textarea");
            field.value = shareUrl;
            field.setAttribute("readonly", "");
            field.style.position = "fixed";
            field.style.opacity = "0";
            document.body.append(field);
            field.select();
            try { copied = document.execCommand("copy"); } catch { copied = false; }
            field.remove();
          }
          if (copied) {
          shareButton.textContent = "링크 복사 완료";
          setTimeout(() => { shareButton.textContent = "공유 링크"; }, 1800);
          } else window.prompt("링크를 복사해 공유하세요.", shareUrl);
        }
      } catch (error) {
        if (error?.name !== "AbortError") alert(error.message || "공유 링크를 만들지 못했습니다.");
      }
    };
    const shareImageButton = $("sharePokemonImageButton");
    if (shareImageButton) shareImageButton.onclick = async () => {
      const previousLabel = shareImageButton.textContent;
      shareImageButton.disabled = true;
      shareImageButton.textContent = "이미지 만드는 중…";
      try {
        const currentImage = $("detailPokemonImage")?.src || normalImageUrl || defaultPokemonArtwork(p);
        const isShiny = Boolean(shinyImageUrl && currentImage === new URL(shinyImageUrl, location.href).href);
        const shareUrl = makePokemonShareUrl(p.id, isShiny);
        const blob = await makePokemonShareImage(p, currentImage);
        const file = new File([blob], `${p.slug || "pokemon"}-pokedex-share.png`, { type: "image/png" });
        if (navigator.share && navigator.canShare?.({ files: [file] })) {
          await navigator.share({ title: `${p.korean_name} | POKÉDEX포켓몬고`, text: `${shareText} · ${shareUrl}`, files: [file] });
        } else {
          const objectUrl = URL.createObjectURL(blob);
          const link = document.createElement("a");
          link.href = objectUrl;
          link.download = file.name;
          link.click();
          setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
          shareImageButton.textContent = "이미지 저장 완료";
          setTimeout(() => { shareImageButton.textContent = previousLabel; }, 1800);
        }
      } catch (error) {
        if (error?.name !== "AbortError") alert(error.message || "공유 이미지를 만들지 못했습니다.");
      } finally {
        shareImageButton.disabled = false;
        if (shareImageButton.textContent === "이미지 만드는 중…") shareImageButton.textContent = previousLabel;
      }
    };
  } catch (e) {
    detailContent.innerHTML = `
      <div class="detail-error">
        상세 정보를 불러오지 못했습니다.<br>
        ${esc(e.message)}
      </div>
    `;
  }
}

// 포켓몬 카드 클릭 및 키보드 실행
$("grid").addEventListener("click", e => {
  const ownedButton = e.target.closest(".owned-toggle");
  if (ownedButton) { e.preventDefault(); e.stopPropagation(); void toggleOwnedPokemon(ownedButton.dataset.ownedSpeciesId); return; }
  const cardElement = e.target.closest("[data-pokemon-id]");
  if (!cardElement) return;

  openPokemonDetail(cardElement.dataset.pokemonId);
});

$("grid").addEventListener("keydown", e => {
  if (e.target.closest(".owned-toggle")) return;
  if (e.key !== "Enter" && e.key !== " ") return;

  const cardElement = e.target.closest("[data-pokemon-id]");
  if (!cardElement) return;

  e.preventDefault();
  openPokemonDetail(cardElement.dataset.pokemonId);
});

// 상세 창 닫기
$("detailClose").onclick = () => {
  $("pokemonDetailDialog").close();
};
async function loadPublic() {
  const q = $("search").value.trim();
  const type = $("typeFilter").value;
  const generation = $("generationFilter").value;
  const formCategory = $("formFilter").value;
  try {
    if (!publicSnapshotPromise) publicSnapshotPromise = getPublishedPokemonIndex();
    const allItems = await publicSnapshotPromise;
    publicPokemonSnapshot = allItems;
    // 모든폼 도감과 계산기가 같은 공개 저장 데이터 및 중복 제거 규칙을 사용한다.
    const allFormItems = formCategory === "all" ? await getAllFormPokemonIndex() : allItems;
    // Use the complete static 1–1025 species list as a baseline. Valid admin
    // base-form records override matching species; missing species are restored.
    let defaultSpeciesItems = null;
    if (formCategory === "") {
      const snapshot = await fetchStaticJson("./data/pokemon.json?v=20261223-independent-legendary-forms");
      const staticBase = (snapshot.items || []).filter(item =>
        Number(item.is_base_form) === 1 &&
        Number(item.national_number) >= 1 &&
        Number(item.national_number) <= 1025
      );
      const databaseBase = allItems.filter(item => {
        const categories = Array.isArray(item.form_categories) ? item.form_categories : [];
        const assignedNonBaseCategory = categories.some(category => [
          "other_forms", "costume", "mega", "terastal", "dynamax", "gigantamax",
          "gender_forms", "paradox_past", "paradox_future", "ultra_beast",
          "alola", "galar", "hisui", "paldea"
        ].includes(category));
        return Number(item.is_base_form) === 1 &&
          Number(item.national_number) >= 1 &&
          Number(item.national_number) <= 1025 &&
          !assignedNonBaseCategory &&
          !/mega|primal|gigantamax|gmax|원시회귀|거다이맥스/i.test(
            [item.form_name, item.english_name, item.slug].filter(Boolean).join(" ")
          );
      });
      const speciesByNumber = new Map(staticBase.map(item => [Number(item.national_number), item]));
      for (const item of databaseBase) speciesByNumber.set(Number(item.national_number), item);
      defaultSpeciesItems = [...speciesByNumber.values()];
    }
    // Legendary/Mythical filters use the complete published base-species index,
    // not only the API response (which may omit or carry stale rarity labels).
    let raritySpeciesItems = null;
    if (formCategory === "legendary" || formCategory === "mythical") {
      const snapshot = await fetchStaticJson("./data/pokemon.json?v=20261223-independent-legendary-forms");
      const staticBase = (snapshot.items || []).filter(item =>
        Number(item.is_base_form) === 1 &&
        Number(item.national_number) >= 1 &&
        Number(item.national_number) <= 1025
      );
      const databaseBase = allItems.filter(item =>
        Number(item.is_base_form) === 1 &&
        Number(item.national_number) >= 1 &&
        Number(item.national_number) <= 1025
      );
      const speciesByNumber = new Map(staticBase.map(item => [Number(item.national_number), item]));
      for (const item of databaseBase) {
        const number = Number(item.national_number);
        const fallback = speciesByNumber.get(number) || {};
        speciesByNumber.set(number, {...fallback, ...item,
          rarity_category: item.rarity_category || fallback.rarity_category});
      }
      raritySpeciesItems = [...speciesByNumber.values()].map(item => {
        const number = Number(item.national_number);
        if (number === 493) return {...item, rarity_category: "환상", form_name: "노말타입", slug: "arceus"};
        if (number === 888) return {...item, rarity_category: "전설", form_name: "역전의 용사", slug: "zacian"};
        if (number === 889) return {...item, rarity_category: "전설", form_name: "역전의 용사", slug: "zamazenta"};
        return item;
      });
    }
    const normalizeSearch = value => String(value ?? "").toLocaleLowerCase().normalize("NFKC").replace(/[\s_-]+/g, "");
    const query = normalizeSearch(q);
    const formNames = {
      mega: ["메가진화", "원시회귀"], terastal: ["테라스탈"], dynamax: ["다이맥스"],
      gigantamax: ["거다이맥스"], paradox_past: ["패러독스(과거)"],
      paradox_future: ["패러독스(미래)"], ultra_beast: ["울트라비스트"],
      alola: ["리전폼(알로라)"], galar: ["리전폼(가라르)"],
      hisui: ["리전폼(히스이)"], paldea: ["리전폼(팔데아)"]
    };
    const items = (raritySpeciesItems || defaultSpeciesItems || allFormItems).filter(p => {
      if ($("ownedFilter").dataset.active === "true" && !ownedSpeciesIds.has(Number(p.go_species_id || p.id))) return false;
      const formCategories = Array.isArray(p.form_categories) ? p.form_categories : [];
      const hasAssignedFormCategories = formCategories.length > 0;
      // Korean species names such as 메가니움 and 메가자리는 not Mega forms.
      // Infer Mega status from the form label, English name, or slug—not Korean species names.
      const inferredFormText = [p.form_name, p.english_name, p.slug].filter(Boolean).join(" ");
      const hasInferredCategory = pattern => !hasAssignedFormCategories && pattern.test(inferredFormText);
      const normalizedFormName = normalizeSearch(p.form_name || "");
      // Arceus and Silvally each have 18 type forms. Their source rows may
      // carry the generic "other_forms" category, so recognize them by species
      // and type-form label regardless of that preassigned category.
      const isArceusOrSilvally = [493, 773].includes(Number(p.national_number));
      const isTypeNamedForm = /(?:타입|type)(?:폼|form)?$/iu.test(String(p.form_name || ""));
      const isArceusNormalBase = Number(p.national_number) === 493 &&
        Number(p.is_base_form) === 1 && String(p.type1 || "") === "노말";
      const isTypeForm = isArceusOrSilvally &&
        (formCategories.includes("type_forms") || isTypeNamedForm || isArceusNormalBase);
      const name = normalizeSearch(`${p.korean_name || ""} ${p.english_name || ""} ${p.slug || ""} ${p.form_name || ""} ${p.national_number || ""}`);
      if (query && !name.includes(query)) return false;
      // 관리자 폼 분류가 지정되어 있으면 해당 분류를 이름 추정보다 우선한다.
      // Match Mega/Primal as standalone name tokens. Substring matching incorrectly
      // hides base species whose English names contain "mega" (Meganium, Yanmega).
      const megaPrimalToken = /(?:^|[^a-z])(?:mega|primal)(?:[^a-z]|$)|원시회귀/i;
      const specialMegaOrGmax = hasAssignedFormCategories
        ? formCategories.some(category => ["mega", "gigantamax"].includes(category))
        : megaPrimalToken.test(inferredFormText) || /gigantamax|gmax|거다이맥스/i.test(inferredFormText);
      const isMegaForm = formCategories.includes("mega") || hasInferredCategory(megaPrimalToken);
      const isGigantamaxForm = formCategories.includes("gigantamax") || hasInferredCategory(/gigantamax|gmax|거다이맥스/i);
      // The all-forms view intentionally includes every published form; only the
      // default and rarity views are restricted to base species.
      if ((formCategory === "" || formCategory === "legendary" || formCategory === "mythical") && (Number(p.is_base_form) !== 1 || specialMegaOrGmax)) return false;
      if (formCategory === "legendary" && p.rarity_category !== "전설") return false;
      if (formCategory === "mythical" && p.rarity_category !== "환상") return false;
      if (type && p.type1 !== type && p.type2 !== type) return false;
      if (generation && Number(p.generation) !== Number(generation)) return false;
      if (formCategory === "gender_forms" && !formCategories.includes("gender_forms") && !["수컷", "암컷"].includes(p.gender_form)) return false;
      if (formCategory === "costume" && !formCategories.includes("costume") && (hasAssignedFormCategories || !["Fall_2019", "Winter_2020", "Wildarea_2025", "Gofest_2025_train_conductor"].includes(p.form_name))) return false;
      // Zacian and Zamazenta each expose exactly their Hero and Crowned forms in other forms.
      const swordShieldFormText = [p.form_name, p.english_name, p.slug, p.korean_name]
        .map(value => String(value || "").toLocaleLowerCase().normalize("NFKC"))
        .join(" ");
      const isSwordShieldNamedForm = [888, 889].includes(Number(p.national_number)) &&
        /(hero|역전의.?용사|기본폼|crowned|왕관|검왕|방패왕)/i.test(swordShieldFormText);
      if (formCategory === "other_forms" && !formCategories.includes("other_forms") && !isSwordShieldNamedForm) return false;
      if (formCategory === "type_forms" && !isTypeForm) return false;
      if (formCategory === "mega" && !isMegaForm) return false;
      if (formCategory === "gigantamax" && !isGigantamaxForm) return false;
      if (formNames[formCategory] && !["mega", "gigantamax"].includes(formCategory) && !formCategories.includes(formCategory) && (hasAssignedFormCategories || !formNames[formCategory].includes(p.form_name))) return false;
      return true;
    }).sort((a, b) =>
      Number(a.national_number) - Number(b.national_number) ||
      (Number(a.national_number) === 718 ? ({ "50%": 0, "10%": 1, "퍼펙트": 2, "퍼펙트폼": 2, "메가진화": 3 }[a.form_name] ?? 99) : Number(b.is_base_form || 0)) -
        (Number(b.national_number) === 718 ? ({ "50%": 0, "10%": 1, "퍼펙트": 2, "퍼펙트폼": 2, "메가진화": 3 }[b.form_name] ?? 99) : Number(a.is_base_form || 0)) ||
      Number(b.is_base_form || 0) - Number(a.is_base_form || 0) ||
      (Number(a.national_number) === 555 ? ({ "기본폼": 0, "달마모드": 1, "가라르": 2, "가라르달마모드": 3 }[a.form_name] ?? 99) : 0) -
        (Number(b.national_number) === 555 ? ({ "기본폼": 0, "달마모드": 1, "가라르": 2, "가라르달마모드": 3 }[b.form_name] ?? 99) : 0) ||
      Number(a.sort_order || 0) - Number(b.sort_order || 0) ||
      String(a.form_name || "").localeCompare(String(b.form_name || ""), "ko") ||
      Number(a.id) - Number(b.id)
    );
    // 기본 포켓몬 보기에서는 전국도감 번호당 정확히 한 종만 표시합니다.
    // 관리자 DB에 남아 있는 아르세우스 노말폼 별칭이나 중복 기본폼도 여기서 합칩니다.
    const uniqueItems = [];
    const visibleKeys = new Set();
    for (const item of items) {
      const number = Number(item.national_number);
      const formText = [item.form_name, item.english_name, item.slug, item.korean_name]
        .map(value => String(value || "").toLocaleLowerCase().normalize("NFKC"))
        .join(" ");
      let key = formCategory === ""
        ? `species:${number || adminPokemonIdentityKey(item)}`
        : adminPokemonIdentityKey(item);

      // 기타폼에서는 아르세우스 노말 별칭만 하나로 합칩니다.
      // 불꽃/물 등 다른 타입폼은 각각 별도 항목으로 유지합니다.
      if (formCategory === "other_forms" && number === 493 &&
          (/(^|[^a-z])arceus([^a-z]|$)/i.test(String(item.slug || item.english_name || "")) &&
           !/(fire|water|electric|grass|ice|fighting|poison|ground|flying|psychic|bug|rock|ghost|dragon|dark|steel|fairy)/i.test(formText) ||
           ["기본폼", "노말타입", "노말타입폼", "노말", "노말폼"].includes(String(item.form_name || "")))) {
        key = "other:493:normal";
      }

      // 자시안/자마젠타는 역전의 용사와 왕관폼을 각각 한 개씩만 표시합니다.
      if (formCategory === "other_forms" && number === 888) {
        key = /(crowned|왕관|검왕)/i.test(formText) ? "other:888:crowned" : "other:888:hero";
      }
      if (formCategory === "other_forms" && number === 889) {
        key = /(crowned|왕관|방패왕)/i.test(formText) ? "other:889:crowned" : "other:889:hero";
      }

      if (visibleKeys.has(key)) continue;
      visibleKeys.add(key);
      if (formCategory === "other_forms" && number === 493 && key === "other:493:normal") {
        uniqueItems.push({...item, form_name: "노말타입"});
      } else if (formCategory === "other_forms" && [888, 889].includes(number) && key.endsWith(":hero")) {
        uniqueItems.push({...item, form_name: "역전의 용사"});
      } else if (formCategory === "other_forms" && number === 888 && key === "other:888:crowned") {
        uniqueItems.push({...item, form_name: "검왕"});
      } else if (formCategory === "other_forms" && number === 889 && key === "other:889:crowned") {
        uniqueItems.push({...item, form_name: "방패왕"});
      } else {
        uniqueItems.push(item);
      }
    }
    $("count").textContent = `${uniqueItems.length}개 항목 · 저장 데이터${$("ownedFilter").dataset.active === "true" ? " · 내 보유 포켓몬" : ""}`;
    const emptyMessage = formCategory === "costume"
      ? "등록된 공개 이벤트·코스튬 데이터가 없습니다."
      : "검색 결과가 없습니다. 공개된 도감 데이터가 아직 없을 수도 있습니다.";
    $("grid").innerHTML = uniqueItems.length
      ? uniqueItems.map(item => card(item)).join("")
      : `<div class="empty">${emptyMessage}</div>`;
    // Apply the latest session state after asynchronous card rendering to prevent auth/render races.
    updateAccountControls();
    document.querySelectorAll(".pokemon-art img").forEach(img => img.addEventListener("error", () => {
      const fallback = img.dataset.fallbackSrc;
      if (fallback && !img.dataset.fallbackTried) {
        img.dataset.fallbackTried = "true";
        img.src = fallback;
        return;
      }
      const placeholder = img.parentElement?.querySelector(".placeholder");
      if (placeholder) placeholder.hidden = false;
      img.remove();
    }));
    const sharedId = new URLSearchParams(location.search).get("pokemon_id");
    if (!autoOpenedSharedPokemon && sharedId) {
      const sharedPokemon = allItems.find(item => String(item.id) === String(sharedId));
      if (sharedPokemon) {
        autoOpenedSharedPokemon = true;
        requestAnimationFrame(() => openPokemonDetail(sharedPokemon.id));
      }
    }
  } catch (e) {
    $("count").textContent = "저장 데이터 확인 필요";
    $("grid").innerHTML = `<div class="empty">저장된 도감 데이터를 불러오지 못했습니다.<br>${esc(e.message)}</div>`;
  }
}
refreshD1Status();
setInterval(refreshD1Status, 60_000);
function getFormCategories() {
  try {
    const categories = JSON.parse($("formCategories").value || "[]");
    return Array.isArray(categories) ? categories : [];
  } catch {
    return [];
  }
}
function setFormCategories(categories) {
  const allowed = new Set([...document.querySelectorAll("[data-form-category]")]
    .map(button => button.dataset.formCategory).filter(Boolean));
  const selected = [...new Set((Array.isArray(categories) ? categories : []).filter(category => allowed.has(category)))];
  $("formCategories").value = JSON.stringify(selected);
  document.querySelectorAll("[data-form-category]").forEach(button => {
    const category = button.dataset.formCategory || "";
    button.setAttribute("aria-pressed", category ? (selected.includes(category) ? "true" : "false") : (selected.length ? "false" : "true"));
  });
}
function clearForm() {
  $("pokemonForm").reset(); $("editId").value = ""; $("formName").value = "기본폼";$("rarityCategory").value = "일반";
  setFormCategories([]);
  $("isBaseForm").checked = true;
  $("genderForm").value = "";
  $("isBaseForm").disabled = false;
$("tradeStatus").value = "미설정";
  clearGoLearnsetEdit();
  $("goLearnsetPokemon").value = "";
  $("pokemonEditPicker").value = "";
  $("adminListPicker").value = "";
  $("editModeStatus").hidden = true;
  $("editModeStatus").textContent = "";
  $("deleteGoStats").disabled = true;
  $("saveGoStats").disabled = true;
}
async function loadAdminGoStats() {
  const data = await api("/api/admin/go-stats");
  adminGoStats = data.items || [];
}
function invalidatePublicData() {
  publishedPokemonIndexPromise = null;
  publicSnapshotPromise = null;
  detailDataPromise = null;
  loadPublic();
}
function currentGoStatsPayload(pokemonId) {
  const number = fieldId => $(fieldId).value.trim() === "" ? null : Number($(fieldId).value);
  return {
    pokemon_id: Number(pokemonId),
    attack: number("goAttack"), defense: number("goDefense"), stamina: number("goStamina"),
    max_cp: number("goMaxCp"), max_hp: number("goMaxHp"), buddy_distance: number("goBuddyDistance")
  };
}
$("saveGoStats").addEventListener("click", async () => {
  const pokemonId = Number($("editId").value);
  if (!pokemonId) { $("goStatsMessage").textContent = "먼저 저장된 포켓몬을 선택해 주세요."; return; }
  const stats = currentGoStatsPayload(pokemonId);
  if (Object.entries(stats).some(([key, value]) => key !== "pokemon_id" && value !== null && (!Number.isFinite(value) || value < 0))) {
    $("goStatsMessage").textContent = "능력치 값을 확인해 주세요."; return;
  }
  const button = $("saveGoStats"); button.disabled = true;
  try {
    const result = await api("/api/admin/go-stats", {method:"POST", body:JSON.stringify(stats)});
    await saveOfflineGoStats(stats);
    adminGoStats = adminGoStats.filter(row => Number(row.pokemon_id) !== pokemonId).concat(stats);
    $("deleteGoStats").disabled = false;
    $("goStatsMessage").textContent = result.queued ? "오프라인에 저장했습니다. 연결되면 서버에 동기화됩니다." : "포켓몬 GO 능력치를 저장했습니다.";
    invalidatePublicData();
  } catch (error) { $("goStatsMessage").textContent = error.message; }
  finally { button.disabled = false; }
});
$("deleteGoStats").addEventListener("click", async () => {
  const pokemonId = Number($("editId").value);
  if (!pokemonId || !confirm("선택한 포켓몬의 GO 능력치를 삭제할까요?")) return;
  const button = $("deleteGoStats"); button.disabled = true;
  try {
    await api(`/api/admin/go-stats/${pokemonId}`, {method:"DELETE"});
    adminGoStats = adminGoStats.filter(row => Number(row.pokemon_id) !== pokemonId);
    ["goAttack", "goDefense", "goStamina", "goMaxCp", "goMaxHp", "goBuddyDistance"].forEach(id => $(id).value = "");
    $("goStatsMessage").textContent = "포켓몬 GO 능력치를 삭제했습니다.";
    invalidatePublicData();
  } catch (error) { $("goStatsMessage").textContent = error.message; button.disabled = false; }
});
function fillForm(p, options = {}) {
  if (!p) return;
  clearGoLearnsetEdit();
  $("editId").value=p.id; $("number").value=p.national_number; $("koreanName").value=p.korean_name;
  $("englishName").value=p.english_name||""; $("slug").value=p.slug; $("formName").value=p.form_name||"기본폼";
  const hasGenderCategory = Boolean(p.gender_form) || (p.form_categories || []).includes("gender_forms");
  $("isBaseForm").checked=!!p.is_base_form && !hasGenderCategory;
  $("genderForm").value=p.gender_form||"";
  setFormCategories(p.form_categories || (p.gender_form ? ["gender_forms"] : []));
  $("isBaseForm").disabled=hasGenderCategory;
  $("generation").value=p.generation||""; $("region").value=p.region||""; $("imageUrl").value=p.image_url||""; $("shinyImageUrl").value=p.shiny_image_url||"";
  $("type1").value=p.type1||""; $("type2").value=p.type2||""; $("description").value=p.description||"";
  $("published").checked=!!p.is_published;
  $("rarityCategory").value = p.rarity_category || "일반";
  $("tradeStatus").value = p.trade_status || "미설정";
  $("pokemonEditPicker").value = String(p.id);
  $("adminListPicker").value = String(p.id);
  $("goLearnsetPokemon").value = String(p.id);
  // 같은 전국도감 번호의 폼은 기본폼 GO 능력치를 상속해 표시한다.
  // 폼별 능력치가 있으면 반드시 해당 폼의 값을 우선한다.
  const stats = adminGoStats.find(item => Number(item.pokemon_id) === Number(p.id))
    || adminGoStats.find(item =>
      Number(item.national_number) === Number(p.national_number) &&
      ["기본폼", "Normal", "normal", "Standard", "standard", ""].includes(String(item.form_name || "기본폼"))
    );
  $("saveGoStats").disabled = false;
  $("deleteGoStats").disabled = !stats;
  $("goAttack").value = stats?.attack ?? "";
  $("goDefense").value = stats?.defense ?? "";
  $("goStamina").value = stats?.stamina ?? "";
  $("goMaxCp").value = stats?.max_cp ?? "";
  $("goMaxHp").value = stats?.max_hp ?? "";
  $("goBuddyDistance").value = stats?.buddy_distance ?? "";
  $("editModeStatus").textContent = `${p.korean_name} 수정 중 · 저장하기 전까지 도감 데이터는 변경되지 않습니다.`;
  $("editModeStatus").hidden = false;
  if (options.scroll !== false) $("pokemonForm").scrollIntoView({behavior:"smooth",block:"start"});
}
let adminMainMoves = [];
let adminMainLearnsets = [];
async function loadMainMoves() {
  const selectedId = $("mainMovePicker").value;
  const data = await api("/api/admin/main-moves");
  adminMainMoves = data.items || [];
  const query = $("mainMoveSearch").value.trim().toLocaleLowerCase();
  const visible = adminMainMoves.filter(move => `${move.name_ko||""} ${move.name_en||""}`.toLocaleLowerCase().includes(query));
  $("mainMovePicker").innerHTML = visible.map(move => `<option value="${move.id}">${esc(move.name_ko)} · ${esc(move.name_en)} · ${esc(move.move_type)} · ${esc(move.category)}</option>`).join("");
  if (visible.some(move => String(move.id) === selectedId)) $("mainMovePicker").value = selectedId;
  $("mainLearnsetMove").innerHTML = `<option value="">기술 선택</option>` + adminMainMoves.slice().sort((a,b)=>new Intl.Collator("ko").compare(a.name_ko||"",b.name_ko||"")).map(move=>`<option value="${move.id}">${esc(move.name_ko)} (${esc(move.name_en)})</option>`).join("");
}
function clearMainMoveForm() {
  $("mainMoveEditId").value = ""; $("mainMoveInput").value = ""; $("mainMoveEnglishInput").value = "";
  $("mainMoveType").value = ""; $("mainMoveCategory").value = "physical"; $("mainMovePower").value = "";
  $("mainMoveAdd").textContent = "기술 등록"; $("mainMoveDelete").disabled = true; $("mainMovePicker").value = "";
}
$("mainMovePicker").addEventListener("change", () => {
  const move = adminMainMoves.find(row => String(row.id) === $("mainMovePicker").value);
  if (!move) { clearMainMoveForm(); return; }
  $("mainMoveEditId").value = move.id; $("mainMoveInput").value = move.name_ko || ""; $("mainMoveEnglishInput").value = move.name_en || "";
  $("mainMoveType").value = move.move_type || ""; $("mainMoveCategory").value = move.category || "physical"; $("mainMovePower").value = move.power ?? "";
  $("mainMoveAdd").textContent = "기술 수정 저장"; $("mainMoveDelete").disabled = false;
});
$("mainMoveSearch").addEventListener("input", loadMainMoves);
$("mainMoveCancel").addEventListener("click", clearMainMoveForm);
$("mainMoveAdd").addEventListener("click", async () => {
  const id = $("mainMoveEditId").value;
  const power = $("mainMovePower").value.trim() === "" ? null : Number($("mainMovePower").value);
  const move = { name_ko: $("mainMoveInput").value.trim(), name_en: $("mainMoveEnglishInput").value.trim().toLowerCase(), move_type: $("mainMoveType").value, category: $("mainMoveCategory").value, power };
  try {
    await api(id ? `/api/admin/main-moves/${id}` : "/api/admin/main-moves", {method:id?"PUT":"POST",body:JSON.stringify(move)});
    $("mainMoveMessage").textContent = id ? "본가 기술을 수정했습니다." : "본가 기술을 등록했습니다.";
    clearMainMoveForm(); await loadMainMoves(); invalidatePublicData();
  } catch(error) { $("mainMoveMessage").textContent = error.message; }
});
$("mainMoveDelete").addEventListener("click", async () => {
  const id = $("mainMoveEditId").value; if (!id || !confirm("선택한 본가 기술을 삭제할까요?")) return;
  try { await api(`/api/admin/main-moves/${id}`, {method:"DELETE"}); clearMainMoveForm(); await loadMainMoves(); $("mainMoveMessage").textContent="본가 기술을 삭제했습니다."; invalidatePublicData(); }
  catch(error) { $("mainMoveMessage").textContent=error.message; }
});
async function loadMainLearnsets() {
  const picker = $("mainLearnsetPokemon");
  const selectedId = picker.value;
  picker.innerHTML = `<option value="">포켓몬 선택</option>` + adminItems.map(p=>`<option value="${p.id}">No.${String(p.national_number).padStart(4,"0")} ${esc(p.korean_name)} · ${esc(p.form_name||"기본폼")}</option>`).join("");
  if (selectedId && adminItems.some(p=>String(p.id)===selectedId)) picker.value = selectedId;
  const pokemonId = Number(picker.value); const listPicker = $("mainLearnsetListPicker");
  if (!pokemonId) { adminMainLearnsets=[]; listPicker.innerHTML=`<option value="">포켓몬을 선택하세요</option>`; $("mainLearnsetDelete").disabled=true; return; }
  const data = await api(`/api/admin/main-learnsets?pokemon_id=${pokemonId}&limit=1000`);
  adminMainLearnsets = data.items || [];
  listPicker.innerHTML = `<option value="">습득 기술 선택</option>` + adminMainLearnsets.map(row=>`<option value="${row.id}">${esc(row.name_ko||row.name_en)} · ${row.generation}세대 · ${esc(row.learn_method)} · ${esc(row.version_group)}</option>`).join("");
  $("mainLearnsetDelete").disabled = true;
}
function clearMainLearnsetForm() {
  $("mainLearnsetEditId").value=""; $("mainLearnsetMove").value=""; $("mainLearnsetMethod").value="level-up";
  $("mainLearnsetLevel").value=""; $("mainLearnsetMachine").value=""; $("mainLearnsetNote").value="";
  document.querySelectorAll('input[name="mainMoveGeneration"]').forEach(box=>box.checked=false);
  $("mainLearnsetListPicker").value=""; $("mainLearnsetDelete").disabled=true; $("mainLearnsetSave").textContent="습득 기술 등록";
}
$("mainLearnsetPokemon").addEventListener("change", () => { clearMainLearnsetForm(); loadMainLearnsets().catch(error=>$("mainLearnsetMessage").textContent=error.message); });
$("mainLearnsetListPicker").addEventListener("change", () => {
  const row=adminMainLearnsets.find(item=>String(item.id)===$("mainLearnsetListPicker").value); if(!row){clearMainLearnsetForm();return;}
  $("mainLearnsetEditId").value=row.id; $("mainLearnsetMove").value=row.move_id; $("mainLearnsetMethod").value=row.learn_method||"manual";
  $("mainLearnsetLevel").value=row.level??""; $("mainLearnsetMachine").value=row.machine_name||""; $("mainLearnsetNote").value=row.note||"";
  document.querySelectorAll('input[name="mainMoveGeneration"]').forEach(box=>box.checked=Number(box.value)===Number(row.generation));
  $("mainLearnsetDelete").disabled=false; $("mainLearnsetSave").textContent="습득 기술 수정";
});
$("mainLearnsetCancel").addEventListener("click", clearMainLearnsetForm);
$("mainLearnsetDelete").addEventListener("click", async () => {
  const id=$("mainLearnsetEditId").value; if(!id||!confirm("선택한 포켓몬 습득 기술을 삭제할까요?"))return;
  try{await api(`/api/admin/main-learnsets/${id}`,{method:"DELETE"});clearMainLearnsetForm();await loadMainLearnsets();$("mainLearnsetMessage").textContent="포켓몬 습득 기술을 삭제했습니다.";invalidatePublicData();}
  catch(error){$("mainLearnsetMessage").textContent=error.message;}
});
$("mainLearnsetSave").addEventListener("click", async () => {
  const editId=$("mainLearnsetEditId").value; const generations=[...document.querySelectorAll('input[name="mainMoveGeneration"]:checked')].map(box=>Number(box.value));
  const pokemonId=Number($("mainLearnsetPokemon").value); const moveId=Number($("mainLearnsetMove").value);
  if(!pokemonId||!moveId||(!editId&&!generations.length)){ $("mainLearnsetMessage").textContent="포켓몬, 기술, 습득 세대를 선택해 주세요.";return; }
  const method=$("mainLearnsetMethod").value; const level=$("mainLearnsetLevel").value.trim()===""?null:Number($("mainLearnsetLevel").value);
  const groups={1:"red-blue",2:"gold-silver",3:"ruby-sapphire",4:"diamond-pearl",5:"black-white",6:"x-y",7:"sun-moon",8:"sword-shield",9:"scarlet-violet",10:"generation-10"};
  try {
    for(const generation of (editId?[generations[0]||Number(adminMainLearnsets.find(row=>String(row.id)===editId)?.generation)]:generations)){
      const body={pokemon_id:pokemonId,move_id:moveId,generation,version_group:groups[generation]||`generation-${generation}`,learn_method:method,level,machine_name:$("mainLearnsetMachine").value.trim(),note:$("mainLearnsetNote").value.trim()};
      await api(editId?`/api/admin/main-learnsets/${editId}`:"/api/admin/main-learnsets",{method:editId?"PUT":"POST",body:JSON.stringify(body)});
      if(editId)break;
    }
    $("mainLearnsetMessage").textContent=editId?"습득 기술을 수정했습니다.":"습득 기술을 등록했습니다.";clearMainLearnsetForm();await loadMainLearnsets();invalidatePublicData();
  } catch(error){$("mainLearnsetMessage").textContent=error.message;}
});
async function loadAdmin(force = false) {
  if (adminDataLoaded && !force) return;
  if (adminLoadPromise) return adminLoadPromise;

  adminLoadPromise = (async () => {
    let data = await api("/api/admin/pokemon");
    adminItems = data.items || [];
    const adminDeletedIdentities = new Set((data.deleted_exclusions || []).map(item =>
      `${Number(item.national_number) || 0}|${adminPokemonIdentityKey(item)}`
    ));
    const adminDeletedSlugs = new Set((data.deleted_exclusions || []).map(item =>
      String(item.slug || "").trim().toLowerCase()
    ).filter(Boolean));

    // 일반 도감에 공개된 폼 중 D1 관리자 DB에 없는 항목을 안전하게 추가한다.
    // 기존 slug는 서버에서 건드리지 않으며, 공개 도감의 원래 ID를 유지해 GO 데이터 연결도 보존한다.
    if (navigator.onLine) {
      try {
        const publicItems = await getPublishedPokemonIndex();
        const knownSlugs = new Set(adminItems.map(item => String(item.slug || "").toLowerCase()));
        const knownIdentities = new Set(adminItems.map(adminPokemonIdentityKey));
        const missingItems = [];
        for (const item of publicItems) {
          const slug = String(item.slug || "").toLowerCase();
          if (!slug || Number(item.is_published) === 0) continue;
          const identity = adminPokemonIdentityKey(item);
          const deletedIdentity = `${Number(item.national_number) || 0}|${identity}`;
          if (adminDeletedSlugs.has(slug) || adminDeletedIdentities.has(deletedIdentity)) continue;
          if (knownSlugs.has(slug) || knownIdentities.has(identity)) continue;
          knownSlugs.add(slug);
          knownIdentities.add(identity);
          missingItems.push(item);
        }
        let syncedCount = 0;
        const syncErrors = [];
        const skippedDeleted = new Set();
        // Auto-sync is explicitly marked so the server never clears an admin deletion exclusion.
        for (const item of missingItems) {
          const payload = {...item, _auto_sync: true};
          delete payload.id;
          try {
            const result = await api("/api/admin/pokemon", {
              method: "POST",
              body: JSON.stringify(payload)
            });
            if (result.skipped) skippedDeleted.add(String(item.slug || "").toLowerCase());
            else syncedCount++;
          } catch (error) {
            syncErrors.push(String(item.slug) + ": " + String(error.message));
          }
        }
        if (missingItems.length) {
          data = await api("/api/admin/pokemon");
          adminItems = data.items || [];
          const remaining = missingItems.filter(item => {
            const slug = String(item.slug || "").toLowerCase();
            return !skippedDeleted.has(slug) &&
              !adminItems.some(saved => String(saved.slug || "").toLowerCase() === slug);
          });
          if (remaining.length || syncErrors.length) {
            $("adminMessage").textContent = `폼 동기화 일부 실패: ${syncedCount}개 저장, ${remaining.length}개 미등록. ${syncErrors.slice(0, 2).join(" / ")}`;
          } else {
            $("adminMessage").textContent = `일반 도감에서 누락된 포켓몬 폼 ${syncedCount}개를 관리자 목록에 동기화했습니다.`;
          }
        }
      } catch (syncError) {
        $("adminMessage").textContent = `일반 도감 동기화 실패: ${syncError.message}`;
      }
    }

    const duplicateAdminPokemon = findDuplicateAdminPokemon(adminItems);
    if (duplicateAdminPokemon.length) {
      const previous = $("adminMessage").textContent || "";
      const duplicateSummary = duplicateAdminPokemon.slice(0, 3).map(({item}) => `No.${item.national_number} ${item.korean_name} · ${item.form_name || "기본폼"}`).join(", ");
      $("adminMessage").textContent = `기본 데이터 중복 ${duplicateAdminPokemon.length}건 발견: ${duplicateSummary}. 기존 항목을 확인해 주세요.${previous ? " / " + previous : ""}`;
    }

    // 수정 선택기는 동기화 완료된 D1 관리자 목록을 사용한다.
    const pickerItems = adminItems;
    adminPokemonPickerItems = pickerItems;
    $("pokemonEditPicker").innerHTML = `<option value="">새 포켓몬 등록</option>` + pickerItems.map(p =>
      `<option value="${p.id}" data-search="${esc(`${p.english_name || ""} ${p.slug || ""}`)}">No.${String(p.national_number).padStart(4,"0")} ${esc(p.korean_name)} · ${esc(p.gender_form || p.form_name || "기본폼")}</option>`
    ).join("");
    enhanceSearchableSelect("pokemonEditPicker", "포켓몬 이름 또는 도감 번호 검색");

    // 기술 목록 조회 실패가 다른 관리자 데이터 로딩까지 중단하지 않도록 분리한다.
    const goMoveLoad = loadGoMoves().then(() => {
      $("goMoveMessage").textContent = "";
    }).catch(error => {
      $("goMoveMessage").textContent = `기술 목록을 불러오지 못했습니다: ${error.message}`;
    });
    await Promise.all([loadAdminGoStats(), loadMainMoves(), goMoveLoad]);
    await Promise.all([loadRaidRecommendations(), loadGoLearnsets()]);
    await loadMainLearnsets();

    $("adminListPicker").innerHTML = `<option value="">포켓몬 목록</option>` + adminItems.map(p =>
      `<option value="${p.id}" data-search="${esc(`${p.english_name || ""} ${p.slug || ""}`)}">No.${String(p.national_number).padStart(4,"0")} ${esc(p.korean_name)} · ${esc(p.form_name || "기본폼")}</option>`
    ).join("");
    enhanceSearchableSelect("adminListPicker", "포켓몬 이름 또는 도감 번호 검색");
    $("deleteSelectedPokemon").disabled = true;
    $("deleteSelectedPokemonLearnsets").disabled = true;
  })();

  try {
    await adminLoadPromise;
    adminDataLoaded = true;
  } finally {
    adminLoadPromise = null;
  }
}
$("adminListPicker").addEventListener("change", () => {
  const selected = adminItems.find(p => String(p.id) === $("adminListPicker").value);
  $("deleteSelectedPokemon").disabled = !selected;
  $("deleteSelectedPokemonLearnsets").disabled = !selected;
  if (selected) fillForm(selected);
  else if (!$("pokemonEditPicker").value) clearForm();
});
$("deleteSelectedPokemon").addEventListener("click", async () => {
  const id = $("adminListPicker").value;
  if (!id || !confirm("선택한 도감 항목을 삭제할까요?")) return;
  try { await api(`/api/admin/pokemon/${id}`, {method:"DELETE"}); clearForm(); invalidatePublicData(); await loadAdmin(true); await loadPublic(); }
  catch(e) { $("adminMessage").textContent=e.message; }
});
// 포켓몬 목록에서 선택한 항목의 GO 습득 기술만 일괄 삭제한다.
$("deleteSelectedPokemonLearnsets").addEventListener("click", async () => {
  const button = $("deleteSelectedPokemonLearnsets");
  const pokemonId = Number($("adminListPicker").value || 0);
  const pokemon = adminItems.find(item => Number(item.id) === pokemonId);
  if (!pokemonId || !pokemon) { $("adminMessage").textContent = "먼저 기술을 삭제할 포켓몬을 목록에서 선택해 주세요."; return; }
  const staticRows = adminStaticGoLearnsets.filter(item => Number(item.pokemon_id) === pokemonId).map(item => ({move_id:Number(item.move_id),form_name:String(item.form_name || "기본폼"),move_slot:String(item.move_slot || "")})).filter(item => Number.isSafeInteger(item.move_id) && item.move_id > 0 && item.move_slot);
  const label = "No." + String(pokemon.national_number).padStart(4, "0") + " " + pokemonDisplayName(pokemon);
  if (!confirm(label + "에 저장된 모든 GO 습득 기술을 삭제할까요? 포켓몬 도감 항목 자체는 삭제되지 않습니다.")) return;
  button.disabled = true;
  try {
    const result = await api("/api/admin/go-learnsets/bulk-clear", {method:"DELETE",body:JSON.stringify({pokemon_id:pokemonId,exclusions:staticRows})});
    $("adminMessage").textContent = label + " GO 습득 기술 " + Number(result.deleted || 0) + "개를 삭제했습니다. 포켓몬 도감 항목은 유지됩니다.";
    await loadGoLearnsets(); invalidatePublicData();
  } catch (error) { $("adminMessage").textContent = error.message; }
  finally { button.disabled = false; }
});
$("pokemonEditPicker").addEventListener("change", () => {
  const selected = adminPokemonPickerItems.find(p => String(p.id) === $("pokemonEditPicker").value);
  if (selected) fillForm(selected);
  else clearForm();
});
// ==========================================
// 포켓몬 GO 기술 관리
// ==========================================

let adminGoMoves = [];
const goMoveTypes = [
  "노말", "불꽃", "물", "전기", "풀", "얼음", "격투", "독", "땅",
  "비행", "에스퍼", "벌레", "바위", "고스트", "드래곤", "악", "강철", "페어리"
];
// 기술 분류와 습득 슬롯을 한곳에서 관리
const GO_MOVE_CATEGORIES = {
  노말: ["노말", "노말기술", "GO_FAST", "FAST"],
  스페셜: ["스페셜", "스페셜기술", "GO_CHARGED", "CHARGED"],
  거다이맥스기술: ["거다이맥스기술", "거다이기술", "거다이맥스", "GMAX", "MAX"],
  다이맥스기술: ["다이맥스기술", "다이기술", "다이맥스", "DYNAMAX", "MAX_MOVE"],
  Z기술: ["Z기술", "Z", "Z_MOVE", "Z-MOVE"],
  "+기술": ["+기술", "PLUS", "PLUS_MOVE"],
  "테라스탈 기술": ["테라스탈 기술", "테라스탈기술", "TERASTAL", "TERASTAL_MOVE"]
};
const GO_CHARGED_SLOTS = new Set(["스페셜기술", "해방기술", "+기술"]);
function normalizeGoMoveCategory(category) {
  const value = String(category || "").trim();
  return Object.entries(GO_MOVE_CATEGORIES)
    .find(([, aliases]) => aliases.includes(value) || aliases.includes(value.toUpperCase()))?.[0] || value;
}
function goLearnsetSlotCategory(slot) {
  // Keep this value in the same canonical form as normalizeGoMoveCategory().
  // GO_MOVE_CATEGORIES canonical keys are "노말" and "스페셜", not their
  // learnset storage labels "노말기술" and "스페셜기술".
  return normalizeGoMoveCategory(slot);
}
function goMoveListCategory(move) {
  // Plus moves can arrive with the suffix in either localized name field,
  // or with the category/slot already marked as PLUS. Do not let a non-plus
  // Korean name mask a plus-marked English name (or vice versa).
  const moveNames = [
    move.name_ko, move.name_en, move.move_name_ko, move.move_name_en,
    move.move_name, move.name
  ].map(value => String(value || "").trim()).filter(Boolean);
  if (moveNames.some(name => /[+＋]\s*$/u.test(name)) ||
      ["+기술", "PLUS", "PLUS_MOVE"].includes(String(move.category || "").trim().toUpperCase()) ||
      ["+기술", "PLUS", "PLUS_MOVE"].includes(String(move.move_slot || "").trim().toUpperCase())) {
    return "+기술";
  }
  if (moveNames.some(name => name.startsWith("거다이"))) {
    return "거다이맥스기술";
  }
  if (moveNames.some(name => /\(z\)\s*$/i.test(name)) || normalizeGoMoveCategory(move.category) === "Z기술") {
    return "Z기술";
  }
  return normalizeGoMoveCategory(move.category);
}
function formatGoMoveCooldown(move) {
  if (move?.cooldown_ms == null || move.cooldown_ms === "") return "쿨다운 미입력";
  const milliseconds = Number(move.cooldown_ms);
  if (!Number.isFinite(milliseconds) || milliseconds < 0) return "쿨다운 미입력";
  const seconds = (milliseconds / 1000).toFixed(2).replace(/\.?0+$/, "");
  return `쿨다운 ${seconds}초`;
}

function clearGoMoveForm() {
  $("goMoveEditId").value = "";
  $("goMoveSlot").value = "노말";
  $("goMoveNameKo").value = "";
  $("goMoveNameEn").value = "";
  $("goMoveType").value = "";
  $("goMovePower").value = "";
  $("goMoveEnergy").value = "";
  $("goMoveCooldown").value = "";
  $("goMoveSave").textContent = "기술 등록";
}

async function loadGoMoves() {
  const data = await api("/api/admin/go-moves");
  adminGoMoves = data.items || [];

  const renderList = (slot, elementId) => {
    const moves = adminGoMoves.filter(move =>
      goMoveListCategory(move) === slot
    );
    const byType = moves.reduce((groups, move) => {
      const type = move.move_type || "타입 미지정";
      (groups[type] ||= []).push(move);
      return groups;
    }, {});
    const typeNames = [...goMoveTypes, ...Object.keys(byType).filter(type => !goMoveTypes.includes(type)).sort((a, b) =>
      new Intl.Collator("ko").compare(a, b)
    )];

    $(elementId).innerHTML = typeNames.map(type => {
      const typeMoves = (byType[type] || []).sort((a, b) =>
        new Intl.Collator("ko").compare(a.name_ko || "", b.name_ko || "")
      );
      return `<details class="move-type-dropdown"><summary>${esc(type)} 타입 (${typeMoves.length})</summary><div class="move-type-moves">${typeMoves.length ? typeMoves.map(move => `
      <div class="admin-row">
        <div>
          <strong>${esc(move.name_ko)}</strong>
          <small>
            ${esc(move.name_en || "-")} ·
            ${esc(move.move_type || "-")} ·
            위력 ${move.power ?? "-"} ·
            에너지 ${move.energy != null && Number.isFinite(Number(move.energy)) ? Math.abs(Number(move.energy)) : (move.energy ?? "-")} ·
            ${formatGoMoveCooldown(move)}
          </small>
        </div>
        <div>
          <button type="button" class="outline"
            data-go-move-edit="${move.id}">수정</button>
          <button type="button" class="outline"
            data-go-move-delete="${move.id}">삭제</button>
        </div>
      </div>
      `).join("") : `<p class="muted">등록된 기술이 없습니다.</p>`}</div></details>`;
    }).join("") || `<p class="muted">등록된 기술이 없습니다.</p>`;
  };

  renderList("노말", "goFastMoveList");
  renderList("스페셜", "goChargedMoveList");
  renderList("+기술", "goPlusMoveList");
  renderList("거다이맥스기술", "goMaxMoveList");
  renderList("다이맥스기술", "goDynamaxMoveList");
  renderList("Z기술", "goZMoveList");
  renderList("테라스탈 기술", "goTerastalMoveList");

  document.querySelectorAll("[data-go-move-edit]").forEach(button => {
    button.onclick = () => {
      const move = adminGoMoves.find(item =>
        item.id == button.dataset.goMoveEdit
      );

      if (!move) return;

      $("goMoveEditId").value = move.id;
      $("goMoveSlot").value = goMoveListCategory(move);
      $("goMoveNameKo").value = move.name_ko || "";
      $("goMoveNameEn").value = move.name_en || "";
      $("goMoveType").value = move.move_type || "";
      $("goMovePower").value = move.power ?? "";
      $("goMoveEnergy").value = move.energy ?? "";
      $("goMoveCooldown").value = move.cooldown_ms == null ? "" : Number(move.cooldown_ms) / 1000;

      $("goMoveSave").textContent = "기술 수정";
      $("goMoveNameKo").focus();
    };
  });

  document.querySelectorAll("[data-go-move-delete]").forEach(button => {
    button.onclick = async () => {
      const move = adminGoMoves.find(item =>
        item.id == button.dataset.goMoveDelete
      );

      if (!move) return;

      if (!confirm(`${move.name_ko} 기술을 삭제할까요?`)) return;

      try {
        await api(`/api/admin/go-moves/${move.id}`, {
          method: "DELETE"
        });

        $("goMoveMessage").textContent = "기술을 삭제했습니다.";
        clearGoMoveForm();
        await loadGoMoves();
        invalidatePublicData();
      } catch (error) {
        $("goMoveMessage").textContent = error.message;
      }
    };
  });
  $("goMoveCatalogSearch").dispatchEvent(new Event("input"));
}

$("goMoveCatalogSearch").addEventListener("input", () => {
  const query = $("goMoveCatalogSearch").value.trim().toLocaleLowerCase();
  let visibleMoves = 0;
  document.querySelectorAll(".move-admin-list .admin-row").forEach(row => {
    const matches = !query || row.textContent.toLocaleLowerCase().includes(query);
    row.hidden = !matches;
    if (matches) visibleMoves++;
  });
  document.querySelectorAll(".move-category-dropdown .move-type-dropdown").forEach(group => {
    group.hidden = query !== "" && !Array.from(group.querySelectorAll(".admin-row")).some(row => !row.hidden);
  });
  document.querySelectorAll(".move-category-dropdown").forEach(category => {
    if (category.parentElement?.classList.contains("move-admin-group")) {
      category.parentElement.hidden = query !== "" && !Array.from(category.querySelectorAll(".admin-row")).some(row => !row.hidden);
    }
  });
  $("goMoveSearchEmpty").hidden = !query || visibleMoves > 0;
});

// 기술 등록 및 수정
$("goMoveSave").addEventListener("click", async () => {
  const id = $("goMoveEditId").value;

  const move = {
    name_ko: $("goMoveNameKo").value.trim(),
    name_en: $("goMoveNameEn").value.trim(),
    move_type: $("goMoveType").value,
    category: /[+＋]\s*$/u.test($("goMoveNameKo").value.trim()) ||
      /[+＋]\s*$/u.test($("goMoveNameEn").value.trim())
        ? "+기술" : $("goMoveSlot").value,
    power: $("goMovePower").value === ""
      ? null : Number($("goMovePower").value),
    energy: $("goMoveEnergy").value === ""
      ? null : Number($("goMoveEnergy").value),
    cooldown_ms: $("goMoveCooldown").value === ""
      ? null : Math.round(Number($("goMoveCooldown").value) * 1000)
  };

  if (!move.name_ko || !move.name_en) {
    $("goMoveMessage").textContent =
      "한글 기술명과 영문 기술명을 입력해 주세요.";
    return;
  }
  if (move.cooldown_ms !== null && (!Number.isInteger(move.cooldown_ms) || move.cooldown_ms < 0 || move.cooldown_ms > 120000)) {
    $("goMoveMessage").textContent = "쿨다운은 0초 이상 120초 이하로 입력해 주세요.";
    return;
  }

  try {
    await api(
      id ? `/api/admin/go-moves/${id}` : "/api/admin/go-moves",
      {
        method: id ? "PUT" : "POST",
        body: JSON.stringify(move)
      }
    );

    $("goMoveMessage").textContent =
      id ? "기술을 수정했습니다." : "기술을 등록했습니다.";

    clearGoMoveForm();
    await loadGoMoves();
    invalidatePublicData();
  } catch (error) {
    $("goMoveMessage").textContent = error.message;
  }
});

// 입력 초기화
$("goMoveCancel").addEventListener("click", clearGoMoveForm);

// PoGoAPI의 최신 기술 정보와 쿨다운(ms)을 가져온다.
// 기존 관리자가 직접 입력한 쿨다운은 서버에서 보존한다.
$("goMoveImport").addEventListener("click", async () => {
  const button = $("goMoveImport");
  const originalText = button.textContent;
  button.disabled = true;
  button.textContent = "기술 데이터 수집 중...";
  $("goMoveMessage").textContent = "";
  try {
    const result = await api("/api/admin/import/go-moves", { method: "POST" });
    await loadGoMoves();
    invalidatePublicData();
    $("goMoveMessage").textContent =
      `기술 데이터 ${result.fetched ?? 0}개를 확인했습니다. 기존 수동 쿨다운은 유지하고 비어 있는 값만 채웠습니다.`;
  } catch (error) {
    $("goMoveMessage").textContent = error.message || "기술 데이터 수집에 실패했습니다.";
  } finally {
    button.disabled = false;
    button.textContent = originalText;
  }
});
// ==========================================
// 포켓몬 GO 레이드 추천 기술 관리
// ==========================================

let adminRaidRecommendations = [];

function loadRaidPokemonOptions() {
  $("raidPokemonSelect").innerHTML =
    `<option value="">포켓몬 선택</option>` +
    adminItems.map(pokemon => `
      <option value="${pokemon.id}" data-search="${esc(`${pokemon.english_name || ""} ${pokemon.slug || ""}`)}">
        No.${String(pokemon.national_number).padStart(4,"0")} ${esc(pokemon.korean_name)} · ${esc(pokemon.form_name || "기본폼")}
      </option>
    `).join("");
  enhanceSearchableSelect("raidPokemonSelect", "포켓몬 이름 또는 도감 번호 검색");
}

function loadRaidMoveOptions() {
  const slot = $("raidMoveSlot").value;
  const category = ({
    FAST: "노말",
    CHARGED: "스페셜",
    GMAX: "거다이기술",
    Z: "Z기술"
  })[slot] || "스페셜";

const moves = adminGoMoves
  .filter(move =>
    goMoveListCategory(move) === category
  )
  .sort((a, b) =>
    new Intl.Collator("ko").compare(
      a.name_ko || "",
      b.name_ko || ""
    )
  );

  $("raidMoveSelect").innerHTML =
    `<option value="">기술 선택</option>` +
    moves.map(move => `
      <option value="${move.id}" data-search="${esc(move.name_en || "")}">
        ${esc(move.name_ko)} (${esc(move.name_en || "-")})
      </option>
    `).join("");
  enhanceSearchableSelect("raidMoveSelect", "기술 이름 검색");
}

function clearRaidRecommendationForm() {
  $("raidRecommendationEditId").value = "";
  $("raidRecommendationPicker").value = "";
  $("raidRecommendationDelete").disabled = true;
  $("raidPokemonSelect").value = "";
  $("raidBattleMode").value = "raid";
  $("raidMoveSlot").value = "FAST";
  $("raidRecommendationOrder").value = "1";
  $("raidRecommendationSource").value = "";
  $("raidRecommendationSave").textContent = "추천 기술 등록";

  loadRaidMoveOptions();
  $("raidMoveSelect").value = "";
}

async function loadRaidRecommendations() {
  loadRaidPokemonOptions();
  loadRaidMoveOptions();

  const data = await api("/api/admin/go-recommendations");
  adminRaidRecommendations = data.items || [];

  const picker = $("raidRecommendationPicker");
  const previous = picker.value;
  picker.innerHTML = `<option value="">추천 기술을 선택하세요</option>` +
    adminRaidRecommendations.map(item => `<option value="${item.id}" data-search="${esc(`${item.english_name || ""} ${item.move_name_en || ""}`)}">${esc(item.korean_name || "포켓몬 정보 없음")} · ${esc(item.move_name_ko || "기술 정보 없음")} · ${{FAST:"노말",CHARGED:"스페셜",GMAX:"거다이",Z:"Z"}[item.move_slot] || "기술"}</option>`).join("");
  enhanceSearchableSelect("raidRecommendationPicker", "포켓몬 또는 추천 기술 검색");
  if (adminRaidRecommendations.some(item => String(item.id) === previous)) picker.value = previous;
}

$("raidRecommendationPicker").addEventListener("change", () => {
  const item = adminRaidRecommendations.find(row => String(row.id) === $("raidRecommendationPicker").value);
  $("raidRecommendationDelete").disabled = !item;
  if (!item) { clearRaidRecommendationForm(); return; }
  $("raidRecommendationEditId").value = item.id;
  $("raidPokemonSelect").value = item.pokemon_id;
  $("raidBattleMode").value = item.battle_mode;
  $("raidMoveSlot").value = item.move_slot;
  loadRaidMoveOptions();
  $("raidMoveSelect").value = item.move_id;
  $("raidRecommendationOrder").value = item.recommendation_order || 1;
  $("raidRecommendationSource").value = item.source || "";
  $("raidRecommendationSave").textContent = "추천 기술 수정";
});

$("raidRecommendationDelete").addEventListener("click", async () => {
  const id = $("raidRecommendationPicker").value;
  if (!id || !confirm("선택한 레이드 추천 기술을 삭제할까요?")) return;
  try {
    await api(`/api/admin/go-recommendations/${id}`, {method:"DELETE"});
    $("raidRecommendationMessage").textContent = "레이드 추천 기술을 삭제했습니다.";
    clearRaidRecommendationForm();
    await loadRaidRecommendations();
    invalidatePublicData();
  } catch (error) { $("raidRecommendationMessage").textContent = error.message; }
});

// 기술 구분을 바꾸면 해당 기술 목록 갱신
$("raidMoveSlot").addEventListener("change", loadRaidMoveOptions);

// 추천 기술 등록 및 수정
$("raidRecommendationSave").addEventListener("click", async () => {
  const id = $("raidRecommendationEditId").value;

  const recommendation = {
    pokemon_id: Number($("raidPokemonSelect").value),
    move_id: Number($("raidMoveSelect").value),
    battle_mode: $("raidBattleMode").value,
    move_slot: $("raidMoveSlot").value,
    recommendation_order:
      Number($("raidRecommendationOrder").value || 1),
    source: $("raidRecommendationSource").value.trim()
  };

  if (!recommendation.pokemon_id || !recommendation.move_id) {
    $("raidRecommendationMessage").textContent =
      "포켓몬과 추천 기술을 선택해 주세요.";
    return;
  }

  if (
    !Number.isInteger(recommendation.recommendation_order) ||
    recommendation.recommendation_order < 1
  ) {
    $("raidRecommendationMessage").textContent =
      "추천 순서는 1 이상의 정수로 입력해 주세요.";
    return;
  }

  try {
    await api(
      id
        ? `/api/admin/go-recommendations/${id}`
        : "/api/admin/go-recommendations",
      {
        method: id ? "PUT" : "POST",
        body: JSON.stringify(recommendation)
      }
    );

    $("raidRecommendationMessage").textContent =
      id
        ? "레이드 추천 기술을 수정했습니다."
        : "레이드 추천 기술을 등록했습니다.";

    clearRaidRecommendationForm();
    await loadRaidRecommendations();
    invalidatePublicData();
  } catch (error) {
    $("raidRecommendationMessage").textContent = error.message;
  }
});

// 입력 초기화
$("raidRecommendationCancel").addEventListener(
  "click",
  clearRaidRecommendationForm
);
// ==========================================
// 포켓몬별 GO 습득 기술 관리
// ==========================================

let adminGoLearnsets = [];
let adminStaticGoLearnsets = [];

const learnsetFormCategoryLabels = {
  mega: "메가진화", terastal: "테라스탈", dynamax: "다이맥스",
  primal: "원시회귀",
  gigantamax: "거다이맥스", paradox_past: "패러독스(과거)", paradox_future: "패러독스(미래)",
  type_forms: "타입별 폼", ultra_beast: "울트라비스트", alola: "리전폼(알로라)", galar: "리전폼(가라르)",
  hisui: "리전폼(히스이)", paldea: "리전폼(팔데아)", gender_forms: "성별 차이(암수)",
  costume: "코스튬", other_forms: "기타 폼"
};

function learnsetFormCategoryLabel(pokemon) {
  const formName = String(pokemon?.form_name || pokemon?.pokemon_form || "");
  const categories = Array.isArray(pokemon?.form_categories) ? pokemon.form_categories : [];
  const translatedFormName = learnsetFormLabel(formName);
  const koreanName = String(pokemon?.korean_name || "");
  const englishName = String(pokemon?.english_name || "");
  if ([493, 773].includes(Number(pokemon?.national_number)) &&
      (/(?:타입|type)(?:폼|form)?$/iu.test(formName) ||
       (Number(pokemon?.national_number) === 493 && Number(pokemon?.is_base_form) === 1 && String(pokemon?.type1 || "") === "노말"))) return "타입별 폼";
  if (Number(pokemon?.national_number) === 718 && formName && formName !== "기본폼" && !/mega|메가진화/i.test(formName)) return formName;
  if (/primal|원시회귀/i.test(formName) || /^원시\s*/u.test(koreanName) || /^primal\b/i.test(englishName)) return "원시회귀";
  if (formName.startsWith("메가진화") || translatedFormName === "메가진화" || categories.includes("mega") || /^메가\s*/u.test(koreanName) || /^mega\b/i.test(englishName)) return "메가진화";

  if (/거다이맥스|gigantamax|gmax/i.test(formName) || categories.includes("gigantamax") || /^거다이맥스\s*/u.test(koreanName) || /^(gigantamax|gmax)\b/i.test(englishName)) return "거다이맥스";
  if (/^다이맥스$|^dynamax$/i.test(formName) || categories.includes("dynamax")) return "다이맥스";
  if (Number(pokemon?.is_base_form) === 1 || (pokemon?.form_name || "기본폼") === "기본폼") return "기본폼";
  const regionalCategory = { "리전폼(알로라)": "alola", "리전폼(가라르)": "galar", "리전폼(히스이)": "hisui", "리전폼(팔데아)": "paldea" }[formName];
  if (regionalCategory) return learnsetFormCategoryLabels[regionalCategory];
  const categoryPriority = ["type_forms", "terastal", "gigantamax", "dynamax", "paradox_past", "paradox_future", "ultra_beast", "alola", "galar", "hisui", "paldea", "gender_forms", "costume", "other_forms"];
  const category = categoryPriority.find(item => categories.includes(item));
  return learnsetFormCategoryLabels[category] || "기타 폼";
}

function pokemonFormOrder(pokemon) {
  if (Number(pokemon.national_number) !== 555) return 0;
  const label = learnsetFormLabel(pokemon.form_name || pokemon.pokemon_form || "기본폼");
  return ({ "기본폼": 0, "달마모드": 1, "가라르": 2, "가라르 기본폼": 2, "가라르달마모드": 3, "가라르 달마모드": 3 }[label] ?? 99);
}

function loadGoLearnsetPokemonOptions(selectedId = $("goLearnsetPokemon").value) {
  const selectedForm = $("goLearnsetForm").value || "기본폼";
  const matchingPokemon = adminItems.filter(pokemon => {
    const form = String(pokemon.form_name || pokemon.pokemon_form || "기본폼").trim() || "기본폼";
    const categories = Array.isArray(pokemon.form_categories) ? pokemon.form_categories : [];
    const isTypeForm = [493, 773].includes(Number(pokemon.national_number)) && (/타입$/u.test(form) || (Number(pokemon.national_number) === 493 && (Number(pokemon.is_base_form) === 1 || form === "기본폼")));
    const specialBaseForm = /mega|primal|gigantamax|gmax|메가|원시회귀|거다이맥스/i.test(form) || categories.some(category => ["mega", "gigantamax"].includes(category));
    if (!selectedForm || selectedForm === "기본폼") return !specialBaseForm && (Number(pokemon.is_base_form) === 1 || form === "기본폼");
    if (selectedForm === "타입별 폼") return isTypeForm;
    if (Number(pokemon.national_number) === 493 && selectedForm === "노말타입" && isTypeForm) return String(pokemon.type1 || "") === "노말";
    if (selectedForm === "메가진화") return (categories.includes("mega") && !/primal|원시회귀/i.test(form)) || form.startsWith("메가") || /^(mega|mega_evolution)/i.test(form);
    if (selectedForm === "원시회귀") return categories.includes("mega") && (/primal|원시회귀/i.test(form) || /^원시\s*/u.test(String(pokemon.korean_name || ""))) || /^(primal|원시회귀)/i.test(form);
    if (selectedForm === "거다이맥스") return categories.includes("gigantamax") || /^(gigantamax|gmax|거다이맥스)/i.test(form);
    if (selectedForm === "다이맥스") return categories.includes("dynamax") || (/^(dynamax|다이맥스)$/i.test(form) && !/gmax|gigantamax/i.test(form));
    if (form === selectedForm || learnsetFormLabel(form) === learnsetFormLabel(selectedForm)) return true;
    const selectedFormKey = normalizeGeneralLearnsetForm(selectedForm);
    return [...adminGoLearnsets, ...adminStaticGoLearnsets].some(row =>
      Number(row.pokemon_id) === Number(pokemon.id) &&
      normalizeGeneralLearnsetForm(row.form_name) === selectedFormKey
    );
  });
  $("goLearnsetPokemon").innerHTML =
    `<option value="">포켓몬 선택</option>` +
    [...matchingPokemon].sort((a, b) => Number(a.national_number) - Number(b.national_number) || pokemonFormOrder(a) - pokemonFormOrder(b) || learnsetFormLabel(a.form_name || "").localeCompare(learnsetFormLabel(b.form_name || ""), "ko")).map(pokemon => `
      <option value="${pokemon.id}" data-search="${esc(`${pokemon.english_name || ""} ${pokemon.slug || ""}`)}">
        No.${String(pokemon.national_number).padStart(4, "0")}
        ${esc(pokemonDisplayName(pokemon))}${isArceusTypeForm(pokemon) || ["메가진화", "거다이맥스"].includes(learnsetFormCategoryLabel(pokemon)) ? "" : ` · ${esc(learnsetFormLabel(pokemon.form_name || "기본폼"))}`}
      </option>
    `).join("");
  enhanceSearchableSelect("goLearnsetPokemon", "포켓몬 이름 또는 도감 번호 검색");

  if (matchingPokemon.some(p => String(p.id) === String(selectedId))) {
    $("goLearnsetPokemon").value = String(selectedId);
  }
  $("goLearnsetBulkClear").disabled = !Number($("goLearnsetPokemon").value || 0);
}

function loadGoLearnsetFormOptions(selectedForm) {
  const formEntries = new Map([
    ["메가진화", {form_name: "메가진화", form_categories: ["mega"]}],
    ["원시회귀", {form_name: "원시회귀", form_categories: ["primal"]}],
    ["다이맥스", {form_name: "다이맥스", form_categories: ["dynamax"]}],
    ["거다이맥스", {form_name: "거다이맥스", form_categories: ["gigantamax"]}]
  ]);
  if (adminItems.some(pokemon => [493, 773].includes(Number(pokemon.national_number)) && (/타입$/u.test(String(pokemon.form_name || pokemon.pokemon_form || "")) || (Number(pokemon.national_number) === 493 && Number(pokemon.is_base_form) === 1)))) {
    formEntries.set("타입별 폼", {form_name: "타입별 폼", form_categories: ["type_forms"]});
  }
  for (const pokemon of adminItems) {
    const form = String(pokemon.form_name || pokemon.pokemon_form || "").trim();
    if (Number(pokemon.national_number) === 493 && (Number(pokemon.is_base_form) === 1 || form === "기본폼") && !formEntries.has("노말타입")) {
      formEntries.set("노말타입", {...pokemon, form_name: "노말타입", is_base_form: 0});
    }
    if (!form || form === "기본폼") continue;
    if (/mega|primal|gigantamax|gmax|dynamax|메가|원시회귀|다이맥스|거다이맥스/i.test(form)) continue;
    if (form && !formEntries.has(form)) formEntries.set(form, pokemon);
  }
  const selectedPokemon = adminItems.find(pokemon => String(pokemon.id) === $("goLearnsetPokemon").value);
  // Some species (for example Urshifu) keep multiple styles in the GO
  // learnset table while the Pokédex has only one species row. Expose every
  // stored style as an editable form choice for the selected species.
  if (selectedPokemon) {
    const formRows = [...adminGoLearnsets, ...adminStaticGoLearnsets]
      .filter(item => Number(item.pokemon_id) === Number(selectedPokemon.id) ||
        Number(item.national_number) === Number(selectedPokemon.national_number));
    for (const item of formRows) {
      const form = String(item.form_name || "").trim();
      if (form && !["기본폼", "Normal", "normal", "Standard", "standard"].includes(form) && !formEntries.has(form)) {
        formEntries.set(form, { ...selectedPokemon, form_name: form, form_categories: selectedPokemon.form_categories || [] });
      }
    }
  }
  const currentForm = selectedForm ?? (selectedPokemon?.form_name || $("goLearnsetForm").value || "");
  const normalizedCurrentForm = currentForm === "기본폼" ? "" : currentForm;
  if (normalizedCurrentForm && !formEntries.has(normalizedCurrentForm)) formEntries.set(normalizedCurrentForm, {form_name: normalizedCurrentForm, form_categories: []});
  const darmanitanOrder = ["기본폼", "달마모드", "가라르", "가라르 기본폼", "가라르달마모드", "가라르 달마모드"];
  const isDarmanitan = Number(selectedPokemon?.national_number) === 555;
  const groupedForms = new Map();
  [...formEntries.entries()].sort(([a], [b]) => {
    const aIndex = isDarmanitan ? darmanitanOrder.indexOf(learnsetFormLabel(a)) : -1;
    const bIndex = isDarmanitan ? darmanitanOrder.indexOf(learnsetFormLabel(b)) : -1;
    if (aIndex >= 0 || bIndex >= 0) return (aIndex < 0 ? 99 : aIndex) - (bIndex < 0 ? 99 : bIndex);
    return new Intl.Collator("ko").compare(learnsetFormLabel(a), learnsetFormLabel(b));
  }).forEach(([form, pokemon]) => {
    const category = learnsetFormCategoryLabel(pokemon);
    if (!groupedForms.has(category)) groupedForms.set(category, []);
    groupedForms.get(category).push(form);
  });
  $("goLearnsetForm").innerHTML = `<option value="">폼 없음 (기본 포켓몬)</option>` + [...groupedForms.entries()].map(([category, forms]) =>
    `<optgroup label="${esc(category)}">${forms.map(form => `<option value="${esc(form)}">${esc(learnsetFormLabel(form))}</option>`).join("")}</optgroup>`
  ).join("");
  $("goLearnsetForm").value = formEntries.has(normalizedCurrentForm) ? normalizedCurrentForm : "";
  loadGoLearnsetPokemonOptions($("goLearnsetPokemon").value);
}

function loadGoLearnsetMoveOptions(selectedMoveId = 0) {
  const category = goLearnsetSlotCategory($("goLearnsetSlot").value);
  const moves = adminGoMoves
    .filter(move => goMoveListCategory(move) === category);
  const selectedFallback = adminGoLearnsets.find(item =>
    Number(item.move_id) === Number(selectedMoveId) && item._staticFallback
  );
  if (selectedFallback && !moves.some(move => Number(move.id) === Number(selectedFallback.move_id))) {
    moves.push({
      id: Number(selectedFallback.move_id),
      name_ko: selectedFallback.move_name_ko || "기술 정보 없음",
      name_en: selectedFallback.move_name_en || "",
      category
    });
  }
  moves.sort((a, b) => new Intl.Collator("ko").compare(a.name_ko || "", b.name_ko || ""));

  $("goLearnsetMove").innerHTML =
    `<option value="">기술 선택</option>` +
    moves.map(move => `
      <option value="${move.id}" data-search="${esc(move.name_en || "")}">
        ${esc(move.name_ko)} (${esc(move.name_en || "-")})
      </option>
    `).join("");
  enhanceSearchableSelect("goLearnsetMove", "기술 이름 검색");
}

async function loadGoLearnsets() {
  loadGoLearnsetFormOptions();
  loadGoLearnsetPokemonOptions();
  loadGoLearnsetMoveOptions();
  const data = await api("/api/admin/go-learnsets");
  // Mirror the exact merged GO dataset used by the public detail window.
  // This includes static snapshot rows and public API rows, including rows
  // that are visible in the detail window but absent from the admin JOIN.
  const { go: publicGoData } = await getStaticDetailData();
  const learnsetSource = Array.isArray(publicGoData?.pokemon_go_learnsets) ? [...publicGoData.pokemon_go_learnsets] : [];
  const moveSource = Array.isArray(publicGoData?.pokemon_go_moves) ? publicGoData.pokemon_go_moves : [];
  // The normal detail view calls the per-Pokémon detail endpoint and merges
  // its resolved GO moves with the published snapshot. Mirror that same result
  // for the Pokémon currently selected in the admin editor instead of relying
  // only on the global snapshot/JOIN (which can omit detail-only rows).
  const selectedPokemonIdForDetail = Number($("goLearnsetPokemon").value || 0);
  const selectedPokemonForDetail = adminItems.find(item => Number(item.id) === selectedPokemonIdForDetail);
  if (selectedPokemonForDetail) {
    const publicPokemonId = Number(selectedPokemonForDetail.id);
    try {
      // The Worker detail route accepts the published Pokédex row ID as `id`;
      // GO species IDs are only used internally when resolving shared learnsets.
      const detail = await api(`/api/pokemon/detail?id=${encodeURIComponent(publicPokemonId)}`);
      const selectedFormName = String(selectedPokemonForDetail.form_name || selectedPokemonForDetail.pokemon_form || "기본폼");
      for (const move of Array.isArray(detail?.go_moves) ? detail.go_moves : []) {
        const moveId = Number(move.move_id ?? move.id);
        const moveSlot = String(move.move_slot || "");
        if (!Number.isSafeInteger(moveId) || moveId <= 0 || !moveSlot) continue;
        const exists = learnsetSource.some(row =>
          Number(row.pokemon_id) === selectedPokemonIdForDetail &&
          Number(row.move_id) === moveId &&
          normalizeGeneralLearnsetForm(row.form_name || "기본폼") === normalizeGeneralLearnsetForm(selectedFormName) &&
          normalizeGoMoveCategory(row.move_slot || "") === normalizeGoMoveCategory(moveSlot)
        );
        if (exists) continue;
        learnsetSource.push({
          ...move,
          id: 920000000 + selectedPokemonIdForDetail * 10000 + moveId,
          pokemon_id: selectedPokemonIdForDetail,
          move_id: moveId,
          form_name: selectedFormName,
          move_slot: moveSlot,
          is_legacy: Number(move.is_legacy || 0),
          source: "detail-api",
          _detailApiFallback: true
        });
      }
    } catch (error) {
      console.warn("관리자 상세 기술 목록을 불러오지 못했습니다.", error);
    }
  }
  // Detail-only GO learnset guarantees are maintained as data rules so the
  // admin editor mirrors every Pokémon/form handled by the public detail view.
  // The rule matcher is generic: new detail-only form rules can be added here
  // without adding species-specific branches to the admin rendering pipeline.
  const detailOnlyLearnsetRules = [
    {
      nationalNumber: 889,
      pokemonId: 890,
      formKey: "hero",
      formName: "Hero",
      moves: [
        [29, "노말기술"], [57, "노말기술"], [20, "노말기술"], [67, "노말기술"],
        [133, "스페셜기술"], [122, "스페셜기술"], [195, "스페셜기술"], [174, "스페셜기술"]
      ]
    }
  ];
  for (const pokemon of adminItems) {
    for (const rule of detailOnlyLearnsetRules) {
      if (Number(pokemon.national_number) !== rule.nationalNumber ||
          (rule.pokemonId && Number(pokemon.id) !== rule.pokemonId)) continue;
      const formKey = normalizeLegendaryFormKey(
        pokemon.form_name_en || pokemon.form_key || pokemon.form_name || "",
        rule.nationalNumber
      );
      if (formKey !== rule.formKey) continue;
      for (const [moveId, moveSlot] of rule.moves) {
        if (!moveSource.some(move => Number(move.id) === moveId)) continue;
        if (learnsetSource.some(row =>
          Number(row.pokemon_id) === Number(pokemon.id) &&
          Number(row.move_id) === moveId &&
          normalizeLegendaryFormKey(row.form_name_en || row.form_key || row.form_name, rule.nationalNumber) === rule.formKey &&
          String(row.move_slot || "") === moveSlot
        )) continue;
        learnsetSource.push({
          id: 9100000 + Number(pokemon.id) * 100 + moveId,
          pokemon_id: Number(pokemon.id),
          move_id: moveId,
          form_name: rule.formName,
          move_slot: moveSlot,
          is_legacy: 0,
          source: "detail-fallback"
        });
      }
    }
  }
  adminStaticGoLearnsets = learnsetSource;
  const databaseItems = data.items || [];
  const exclusionKey = item => [
    Number(item.pokemon_id),
    Number(item.move_id),
    String(item.form_name || "기본폼").normalize("NFKC").toLowerCase().replace(/[\\s_-]+/g, ""),
    normalizeGoMoveCategory(item.move_slot || "")
  ].join("|");
  const excludedStaticKeys = new Set((data.exclusions || []).map(exclusionKey));
  // D1 습득 기술 행이 있어도 연결된 기술 마스터가 누락되면
  // 관리자 API의 JOIN 결과에 해당 행이 나타나지 않는다. 이름이 확인된
  // DB 행만 정적 스냅샷 대체 행을 차단해 일반 상세창과 관리자 목록을 일치시킨다.
  const databaseKeys = new Set(databaseItems
    .filter(item => item.move_name_ko || item.move_name_en)
    .map(item =>
      `${Number(item.pokemon_id)}|${String(item.form_name || "기본폼").trim()}|${Number(item.move_id)}|${String(item.move_slot || "")}`
    ));
  const staticPokemonById = new Map(adminItems.map(pokemon => [Number(pokemon.id), pokemon]));
  const staticMoveById = new Map(moveSource.map(move => [Number(move.id), move]));
  const fallbackItems = learnsetSource
    .filter(item => !excludedStaticKeys.has(exclusionKey(item)))
    .filter(item => !databaseKeys.has(
      `${Number(item.pokemon_id)}|${String(item.form_name || "기본폼").trim()}|${Number(item.move_id)}|${String(item.move_slot || "")}`
    ))
    .flatMap(item => {
      const pokemon = staticPokemonById.get(Number(item.pokemon_id));
      const move = staticMoveById.get(Number(item.move_id));
      // Do not show orphaned snapshot rows as "No.0000 · 기술 정보 없음".
      // Keep only rows whose Pokémon and move can both be resolved.
      if (!pokemon || !(move?.name_ko || move?.name_en)) return [];
      return [{
        ...item,
        national_number: pokemon.national_number,
        korean_name: pokemon.korean_name,
        english_name: pokemon.english_name,
        move_name_ko: move.name_ko || "",
        move_name_en: move.name_en || "",
        move_type: move.move_type || "",
        power: move.power ?? null,
        energy: move.energy ?? null,
        cooldown_ms: move.cooldown_ms ?? null,
        id: -Math.abs(Number(item.id)),
        _staticFallback: true
      }];
    });
  // Gigantamax forms use the species' regular GO move pool. Their separate
  // Pokédex IDs may have no dedicated snapshot rows, so expose the base-form
  // learnset under the selected Gigantamax form without changing the source rows.
  const existingLearnsetKeys = new Set([...databaseItems, ...fallbackItems].map(item =>
    `${Number(item.pokemon_id)}|${String(item.form_name || "기본폼").trim()}|${Number(item.move_id)}|${String(item.move_slot || "")}`
  ));
  const inheritedGigantamaxItems = adminItems
    .filter(pokemon => {
      const form = String(pokemon.form_name || pokemon.pokemon_form || "");
      const categories = Array.isArray(pokemon.form_categories) ? pokemon.form_categories : [];
      return categories.includes("gigantamax") || /^(gigantamax|gmax|거다이맥스)/i.test(form);
    })
    .flatMap(pokemon => {
      const basePokemon = adminItems.find(row =>
        Number(row.national_number) === Number(pokemon.national_number) &&
        Number(row.is_base_form) === 1
      );
      if (!basePokemon) return [];
      const targetForm = String(pokemon.form_name || pokemon.pokemon_form || "거다이맥스");
      return [...databaseItems, ...fallbackItems]
        .filter(item => Number(item.pokemon_id) === Number(basePokemon.id))
        .filter(item => {
          const inherited = { ...item, pokemon_id: Number(pokemon.id), form_name: targetForm };
          const key = `${Number(inherited.pokemon_id)}|${String(inherited.form_name).trim()}|${Number(inherited.move_id)}|${String(inherited.move_slot || "")}`;
          return !existingLearnsetKeys.has(key) && !excludedStaticKeys.has(exclusionKey(inherited));
        })
        .map(item => ({
          ...item,
          id: -(Math.abs(Number(item.id)) * 1000000 + Number(pokemon.id)),
          pokemon_id: Number(pokemon.id),
          form_name: targetForm,
          national_number: pokemon.national_number,
          korean_name: pokemon.korean_name,
          english_name: pokemon.english_name,
          _staticFallback: true,
          _inheritedFromBase: true
        }));
    });
  const uniqueLearnsets = new Map();
  for (const item of [...databaseItems, ...fallbackItems, ...inheritedGigantamaxItems]) {
    const key = `${Number(item.pokemon_id)}|${String(item.form_name || "기본폼").trim()}|${Number(item.move_id)}|${String(item.move_slot || "")}`;
    const existing = uniqueLearnsets.get(key);
    if (!existing || Number(item.is_legacy) > Number(existing.is_legacy)) uniqueLearnsets.set(key, item);
  }
  adminGoLearnsets = [...uniqueLearnsets.values()].sort((a, b) =>
    Number(a.national_number) - Number(b.national_number) ||
    pokemonFormOrder(a) - pokemonFormOrder(b) ||
    learnsetFormLabel(a.form_name || a.pokemon_form || "").localeCompare(learnsetFormLabel(b.form_name || b.pokemon_form || ""), "ko") ||
    String(a.move_name_ko || "").localeCompare(String(b.move_name_ko || ""), "ko")
  );
  // Refresh form choices after static and database learnsets have loaded.
  loadGoLearnsetFormOptions($("goLearnsetForm").value || undefined);
  const picker = $("goLearnsetListPicker");
  const previous = picker.value;
  const selectedPokemonId = Number($("goLearnsetPokemon").value || 0);
  const selectedPokemon = adminItems.find(item => Number(item.id) === selectedPokemonId);
  const baseVivillonId = Number(adminItems.find(item => Number(item.national_number) === 666 && Number(item.is_base_form) === 1)?.id || 0);
  // Vivillon's patterns are separate Pokédex entries. Keep the picker scoped
  // to the exact selected pattern. In the unfiltered all view, show the
  // shared move pool once through the base-pattern entry.
  const visibleLearnsets = selectedPokemonId
    ? adminGoLearnsets.filter(item => Number(item.pokemon_id) === selectedPokemonId && (!selectedPokemon || learnsetMatchesPokemonForm({ ...selectedPokemon, form_name: $("goLearnsetForm").value || selectedPokemon.form_name }, item)))
    : adminGoLearnsets.filter(item => Number(item.national_number) !== 666 || Number(item.pokemon_id) === baseVivillonId);
  const learnsetGroups = new Map();
  for (const item of visibleLearnsets) {
    const pokemon = adminItems.find(row => Number(row.id) === Number(item.pokemon_id));
    const formPokemon = pokemon;
    const category = learnsetFormCategoryLabel(formPokemon);
    if (!learnsetGroups.has(category)) learnsetGroups.set(category, []);
    learnsetGroups.get(category).push(item);
  }
  picker.innerHTML = `<option value="">${selectedPokemonId ? (visibleLearnsets.length ? "습득 기술을 선택하세요" : "선택한 포켓몬의 등록 습득 기술 없음") : "습득 기술을 선택하세요"}</option>` + [...learnsetGroups.entries()].map(([category, items]) =>
    `<optgroup label="${esc(category)}">${items.map(item => {
      const pokemon = adminItems.find(row => Number(row.id) === Number(item.pokemon_id));
      const pokemonForm = String(pokemon?.form_name || "기본폼");
      const pokemonCategory = learnsetFormCategoryLabel(pokemon);
      const isSharedVivillonRow = !selectedPokemonId && Number(item.national_number) === 666;
      const displayPokemon = isSharedVivillonRow ? "비비용" : pokemonDisplayName(pokemon || item);
      const form = pokemonCategory === "원시회귀" ? "원시회귀" : pokemonCategory === "메가진화"
        ? (/원시회귀|primal/i.test(pokemonForm) ? "원시회귀" : "메가진화")
        : pokemonCategory === "거다이맥스" ? "거다이맥스" : isSharedVivillonRow ? "모든 모양 공통" : isArceusTypeForm(pokemon || item) ? "" : learnsetFormLabel(pokemonForm);

      const formSuffix = form ? ` · ${esc(form)}` : "";
      return `<option value="${item.id}" data-search="${esc(`${item.english_name || ""} ${item.move_name_en || ""} ${displayPokemon}`)}">No.${String(item.national_number || "").padStart(4,"0")} ${esc(displayPokemon)}${formSuffix} · ${esc(item.move_name_ko || "기술 정보 없음")}</option>`;
    }).join("")}</optgroup>`
  ).join("");
  enhanceSearchableSelect("goLearnsetListPicker", "포켓몬 또는 기술 검색");
  if (visibleLearnsets.some(item => String(item.id) === previous)) picker.value = previous;
  $("goLearnsetDelete").disabled = !picker.value;
}

function clearGoLearnsetEdit() {
  $("goLearnsetEditId").value = "";
  $("goLearnsetListPicker").value = "";
  $("goLearnsetDelete").disabled = true;
  $("goLearnsetCancel").hidden = true;
  $("goLearnsetSave").textContent = "습득 기술 등록";
  $("goLearnsetPokemon").disabled = false;
  loadGoLearnsetFormOptions("기본폼");
  $("goLearnsetSlot").value = "노말기술";
  loadGoLearnsetMoveOptions();
  $("goLearnsetMove").disabled = false;
  $("goLearnsetMove").value = "";
  $("goLearnsetLegacy").checked = false;
}

$("goLearnsetListPicker").addEventListener("change", () => {
  const item = adminGoLearnsets.find(row => String(row.id) === $("goLearnsetListPicker").value);
  if (!item) { clearGoLearnsetEdit(); return; }
  $("goLearnsetEditId").value = item._staticFallback || item._detailApiFallback ? "" : item.id;
  loadGoLearnsetFormOptions(item.form_name || item.pokemon_form || "기본폼");
  $("goLearnsetPokemon").value = item.pokemon_id;
  $("goLearnsetPokemon").disabled = false;
  $("goLearnsetSlot").value = item.move_slot;
  loadGoLearnsetMoveOptions(item.move_id);
  $("goLearnsetMove").value = item.move_id;
  $("goLearnsetMove").disabled = false;
  $("goLearnsetLegacy").checked = !!item.is_legacy;
  $("goLearnsetSave").textContent = item._staticFallback || item._detailApiFallback ? "자동 등록 기술 수정·저장" : "습득 기술 수정";
  $("goLearnsetCancel").hidden = false;
  $("goLearnsetDelete").disabled = false;
});

$("goLearnsetBulkClear").addEventListener("click", async () => {
  const button = $("goLearnsetBulkClear");
  const pokemonId = Number($("goLearnsetPokemon").value || 0);
  const pokemon = adminItems.find(item => Number(item.id) === pokemonId);
  if (!pokemonId || !pokemon) {
    $("goLearnsetMessage").textContent = "먼저 삭제할 포켓몬과 폼을 선택해 주세요.";
    return;
  }
  const staticRows = adminStaticGoLearnsets
    .filter(item => Number(item.pokemon_id) === pokemonId)
    .map(item => ({
      move_id: Number(item.move_id),
      form_name: String(item.form_name || "기본폼"),
      move_slot: String(item.move_slot || "")
    }))
    .filter(item => Number.isSafeInteger(item.move_id) && item.move_id > 0 && item.move_slot);
  const label = `No.${String(pokemon.national_number).padStart(4, "0")} ${pokemonDisplayName(pokemon)}`;
  if (!confirm(`${label}의 선택한 폼에 등록된 GO 습득 기술을 모두 삭제할까요? 다른 포켓몬과 폼의 기술은 삭제하지 않습니다. 삭제 후 관리자가 다시 등록할 수 있습니다.`)) return;
  button.disabled = true;
  try {
    const result = await api("/api/admin/go-learnsets/bulk-clear", {
      method: "DELETE",
      body: JSON.stringify({ pokemon_id: pokemonId, exclusions: staticRows })
    });
    $("goLearnsetMessage").textContent =
      `${label} 기술 ${Number(result.deleted || 0)}개를 일괄 삭제했습니다. 정적 기본 기술도 다시 표시되지 않으며 관리자가 새 기술을 등록할 수 있습니다.`;
    clearGoLearnsetEdit();
    await loadGoLearnsets();
    invalidatePublicData();
  } catch (error) {
    $("goLearnsetMessage").textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

$("goLearnsetCleanup").addEventListener("click", async () => {
  const button = $("goLearnsetCleanup");
  button.disabled = true;
  try {
    const result = await api("/api/admin/go-learnsets/orphans", {method: "DELETE"});
    $("goLearnsetMessage").textContent = `현재 도감에 없는 포켓몬의 습득 기술 ${Number(result.deleted || 0)}개를 정리했습니다.`;
    await loadGoLearnsets();
  } catch (error) {
    $("goLearnsetMessage").textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

$("goLearnsetCancel").addEventListener("click", clearGoLearnsetEdit);

$("goLearnsetDelete").addEventListener("click", async () => {
  const id = $("goLearnsetListPicker").value;
  const item = adminGoLearnsets.find(row => String(row.id) === String(id));
  if (!id || !item || !confirm("선택한 습득 기술을 삭제할까요?")) return;
  try {
    if (item._staticFallback || item._detailApiFallback) {
      await api("/api/admin/go-learnsets/exclusions", {
        method: "POST",
        body: JSON.stringify({
          pokemon_id: Number(item.pokemon_id),
          move_id: Number(item.move_id),
          form_name: String(item.form_name || "기본폼"),
          move_slot: String(item.move_slot || "")
        })
      });
    } else {
      await api(`/api/admin/go-learnsets/${id}`, {method:"DELETE"});
    }
    $("goLearnsetMessage").textContent = "선택한 습득 기술을 삭제했습니다.";
    clearGoLearnsetEdit();
    await loadGoLearnsets();
    invalidatePublicData();
  } catch (error) { $("goLearnsetMessage").textContent = error.message; }
});

// 포켓몬, 폼, 기술 구분 변경 시 목록 갱신
$("goLearnsetPokemon").addEventListener(
  "change",
  () => {
    loadGoLearnsets();
  }
);

$("goLearnsetForm").addEventListener(
  "change",
  () => {
    loadGoLearnsetPokemonOptions("");
    loadGoLearnsets();
  }
);

$("goLearnsetSlot").addEventListener(
  "change",
  loadGoLearnsetMoveOptions
);

// 습득 기술 등록
$("goLearnsetSave").addEventListener("click", async () => {
  const learnset = {
    pokemon_id: Number($("goLearnsetPokemon").value),
    move_id: Number($("goLearnsetMove").value),
    form_name: $("goLearnsetForm").value.trim() || "기본폼",
    move_slot: $("goLearnsetSlot").value,
    is_legacy: $("goLearnsetLegacy").checked ? 1 : 0
  };

  if (!learnset.pokemon_id || !learnset.move_id) {
    $("goLearnsetMessage").textContent =
      "포켓몬과 기술을 선택해 주세요.";
    return;
  }

  try {
    const editId = $("goLearnsetEditId").value;
    const selectedItem = adminGoLearnsets.find(row => String(row.id) === $("goLearnsetListPicker").value);
    await api(editId ? `/api/admin/go-learnsets/${editId}` : "/api/admin/go-learnsets", {
      method: editId ? "PUT" : "POST",
      body: JSON.stringify(learnset)
    });
    if (selectedItem?._staticFallback || selectedItem?._detailApiFallback) {
      const originalKey = [
        Number(selectedItem.pokemon_id), Number(selectedItem.move_id),
        String(selectedItem.form_name || "기본폼"), String(selectedItem.move_slot || "")
      ].join("|");
      const editedKey = [
        Number(learnset.pokemon_id), Number(learnset.move_id),
        String(learnset.form_name || "기본폼"), String(learnset.move_slot || "")
      ].join("|");
      if (originalKey !== editedKey) {
        await api("/api/admin/go-learnsets/exclusions", {
          method: "POST",
          body: JSON.stringify({
            pokemon_id: Number(selectedItem.pokemon_id),
            move_id: Number(selectedItem.move_id),
            form_name: String(selectedItem.form_name || "기본폼"),
            move_slot: String(selectedItem.move_slot || "")
          })
        });
      }
    }

    $("goLearnsetMessage").textContent = selectedItem?._staticFallback || selectedItem?._detailApiFallback
      ? "자동 등록 기술을 수정해 관리자 데이터로 저장했습니다."
      : editId ? "포켓몬 습득 기술을 수정했습니다." : "포켓몬 습득 기술을 등록했습니다.";

    clearGoLearnsetEdit();
    $("goLearnsetMove").value = "";
    $("goLearnsetLegacy").checked = false;

    await loadGoLearnsets();
    invalidatePublicData();
  } catch (error) {
    $("goLearnsetMessage").textContent = error.message;
  }
});

$("search").addEventListener("input", loadPublic);
const filterDisclosure = $("filterDisclosure");
const compactFiltersMedia = window.matchMedia("(max-width: 900px)");
function syncFilterDisclosure(event = compactFiltersMedia) {
  filterDisclosure.open = !event.matches;
}
syncFilterDisclosure();
if (compactFiltersMedia.addEventListener) compactFiltersMedia.addEventListener("change", syncFilterDisclosure);
else compactFiltersMedia.addListener(syncFilterDisclosure);
const dexFilters = ["generationFilter", "formFilter", "typeFilter"];
function updateFilterSummary() {
  const activeCount = dexFilters.filter(id => $(id).value).length;
  $("filterSummary").textContent = activeCount ? `${activeCount}개 적용` : "기본 포켓몬";
}
for (const filterId of dexFilters) $(filterId).addEventListener("change", () => {
  updateFilterSummary();
  loadPublic();
});
$("filterReset").addEventListener("click", () => {
  for (const filterId of dexFilters) $(filterId).value = "";
  updateFilterSummary();
  loadPublic();
});
$("adminOpen").onclick = async () => {
  dialog.showModal();
  try {
    const me = await api("/api/admin/me");
    currentAdmin = Boolean(me.authenticated);
    updateAccountControls();
    $("loginPanel").hidden = me.authenticated;
    $("adminPanel").hidden = !me.authenticated;
    if (me.authenticated) {
      // 관리자 창을 열 때마다 공개 도감과 D1 관리자 목록을 새로 읽어
      // 이전에 열어 둔 목록 캐시 때문에 신규 폼이 빠지는 일을 방지한다.
      publishedPokemonIndexPromise = null;
      adminDataLoaded = false;
      await loadAdmin(true);
      void syncOfflineWrites();
    }
  } catch(e) { $("loginMessage").textContent = e.message; }
};
$("adminClose").onclick = () => dialog.close();
$("loginForm").onsubmit = async e => {
  e.preventDefault(); $("loginMessage").textContent = "로그인 확인 중…";
  try {
    await api("/api/admin/login", {method:"POST",body:JSON.stringify({password:$("adminPassword").value})});
    currentAdmin = true; updateAccountControls();
    $("loginPanel").hidden=true; $("adminPanel").hidden=false; $("loginMessage").textContent="";
    $("adminPassword").value=""; await loadAdmin(); void syncOfflineWrites();
  } catch(err) { $("loginMessage").textContent=err.message; }
};
$("logout").onclick = async () => {
  await api("/api/admin/logout",{method:"POST"}); currentAdmin = false; updateAccountControls(); $("adminPanel").hidden=true; $("loginPanel").hidden=false;
};
$("resetForm").onclick = clearForm;
$("genderForm").addEventListener("change", () => {
  const isGenderForm = Boolean($("genderForm").value);
  if (isGenderForm) $("isBaseForm").checked = false;
  $("isBaseForm").disabled = isGenderForm;
  const categories = getFormCategories().filter(category => category !== "gender_forms");
  if (isGenderForm) categories.push("gender_forms");
  setFormCategories(categories);
});
document.querySelectorAll("[data-form-category]").forEach(button => {
  button.addEventListener("click", () => {
    const category = button.dataset.formCategory || "";
    const categories = getFormCategories();
    if (!category) {
      setFormCategories([]);
      $("genderForm").value = "";
      $("isBaseForm").disabled = false;
      return;
    }
    const selected = categories.includes(category);
    setFormCategories(selected ? categories.filter(item => item !== category) : [...categories, category]);
    if (category === "gender_forms") {
      if (selected) $("genderForm").value = "";
      $("isBaseForm").checked = false;
      $("isBaseForm").disabled = !selected;
    }
  });
});
let savingPokemonForm = false;
// 모바일 브라우저가 submit 이벤트 전에 필수 입력칸으로만 이동시키는 현상을 막고,
// 저장 직전에 선택된 기존 포켓몬의 ID와 필수값을 다시 동기화한다.
$("pokemonForm").noValidate = true;
$("pokemonForm").onsubmit = async e => {
  e.preventDefault();
  if (savingPokemonForm) return;
  // 저장 시 드롭다운의 현재 선택값으로 폼을 덮어쓰지 않는다.
  // 포켓몬 선택 이벤트에서만 fillForm을 실행하고, 저장은 현재 입력값을 그대로 사용한다.
  // reportValidity()는 모바일에서 이름 입력칸으로 강제 이동시켜 저장이 안 된 것처럼 보이게 한다.
  // 필수값을 직접 검사하고 상태 메시지만 표시해 사용자가 원인을 알 수 있게 한다.
  const invalidRequired = !$("number").value.trim() || !$("koreanName").value.trim() || !/^[a-z0-9-]+$/.test($("slug").value.trim());
  if (invalidRequired) {
    $("adminMessage").textContent = "도감 번호, 한국어 이름, 영문 소문자 고유 ID를 입력해 주세요.";
    return;
  }
  const p = {
    national_number:$("number").value, korean_name:$("koreanName").value,
    english_name:$("englishName").value, slug:$("slug").value,
    form_name:$("formName").value, generation:$("generation").value,
    is_base_form:$("isBaseForm").checked,
    gender_form:$("genderForm").value,
    form_categories:getFormCategories(),
    region:$("region").value, image_url:$("imageUrl").value,
    shiny_image_url:$("shinyImageUrl").value,
    type1:$("type1").value, type2:$("type2").value,
    description:$("description").value, is_published:$("published").checked,rarity_category:$("rarityCategory").value,trade_status:$("tradeStatus").value
  };
  const enteredStats = ["goAttack", "goDefense", "goStamina", "goMaxCp", "goMaxHp", "goBuddyDistance"]
    .map(fieldId => $(fieldId).value.trim()).filter(value => value !== "").map(Number);
  if (enteredStats.some(value => !Number.isFinite(value) || value < 0)) {
    $("adminMessage").textContent = "능력치 값을 확인해 주세요.";
    return;
  }

  const form = $("pokemonForm");
  const saveButton = $("pokemonSaveButton");
  const originalButtonText = saveButton?.textContent || "포켓몬 저장";
  savingPokemonForm = true;
  if (saveButton) {
    saveButton.disabled = true;
    saveButton.textContent = "저장 중…";
    saveButton.setAttribute("aria-busy", "true");
  }
  $("adminMessage").textContent = "포켓몬 정보와 GO 능력치를 저장하고 있습니다.";
  let savedPokemon = null;
  let pokemonSaved = false;
  try {
    const id = $("editId").value.trim();
    const result = await api(id ? `/api/admin/pokemon/${id}` : "/api/admin/pokemon", {method:id?"PUT":"POST",body:JSON.stringify(p)});
    const pokemonId = Number(id || result.id);
    // 오프라인 신규 등록은 음수 임시 ID를 사용하므로 queued 응답일 때 허용한다.
    if (!Number.isInteger(pokemonId) || pokemonId === 0 || (pokemonId < 0 && !result.queued)) {
      throw new Error("저장된 포켓몬 ID를 확인할 수 없습니다.");
    }
    let queued = Boolean(result.queued);
    savedPokemon = {...p, id: pokemonId};
    pokemonSaved = true;
    // 기본 정보 저장 직후 ID를 고정해 능력치 저장 실패 후 재시도해도 새 항목이 중복 생성되지 않게 한다.
    $("editId").value = String(pokemonId);
    await saveOfflinePokemon(savedPokemon);
    adminItems = adminItems.filter(item => Number(item.id) !== pokemonId).concat(savedPokemon);

    const optionalNumber = fieldId => $(fieldId).value.trim() === "" ? null : Number($(fieldId).value);
    const stats = {
      pokemon_id: pokemonId,
      attack: optionalNumber("goAttack"),
      defense: optionalNumber("goDefense"),
      stamina: optionalNumber("goStamina"),
      max_cp: optionalNumber("goMaxCp"),
      max_hp: optionalNumber("goMaxHp"),
      buddy_distance: optionalNumber("goBuddyDistance")
    };
    const hasStats = Object.entries(stats).some(([key, value]) => key !== "pokemon_id" && value !== null);
    const hadStats = adminGoStats.some(item => Number(item.pokemon_id) === pokemonId);
    if (hasStats || hadStats) {
      const statsResult = queued
        ? await queueOfflineWrite("/api/admin/go-stats", "POST", stats)
        : await api("/api/admin/go-stats", {method:"POST",body:JSON.stringify(stats)});
      queued ||= Boolean(statsResult.queued);
      await saveOfflineGoStats(stats);
      if (!statsResult.queued) {
        const check = await api("/api/admin/go-stats");
        const savedStats = (check.items || []).find(item => Number(item.pokemon_id) === pokemonId);
        const fields = ["attack", "defense", "stamina", "max_cp", "max_hp", "buddy_distance"];
        if (!savedStats || fields.some(field => {
          const actual = savedStats[field] == null ? null : Number(savedStats[field]);
          return actual !== stats[field];
        })) throw new Error("GO 능력치 저장 확인에 실패했습니다. 능력치는 다시 저장해 주세요.");
      }
      adminGoStats = adminGoStats.filter(item => Number(item.pokemon_id) !== pokemonId).concat(stats);
    }

    $("adminMessage").textContent = queued ? "오프라인에 저장했습니다. 연결되면 서버에 동기화됩니다." : "포켓몬 정보와 GO 능력치를 저장하고 서버 데이터까지 확인했습니다.";
    $("editModeStatus").textContent = queued ? "저장 완료 · 연결되면 서버에 동기화됩니다." : "저장 완료";
    $("editModeStatus").hidden = false;
    if (!queued && navigator.onLine) await loadAdmin(true);
    invalidatePublicData();
    // 저장 후 관리자 창은 유지하고 입력 폼만 초기화해 다음 포켓몬을 바로 추가하거나
    // 목록에서 다른 포켓몬을 선택해 수정할 수 있게 한다.
    clearForm();
    $("adminMessage").textContent = queued
      ? "저장 완료 · 서버 동기화 대기 중입니다. 다음 포켓몬을 추가하거나 목록에서 다른 포켓몬을 선택하세요."
      : "저장 완료 · 다음 포켓몬을 추가하거나 목록에서 다른 포켓몬을 선택하세요.";
  } catch(err) {
    $("adminMessage").textContent = pokemonSaved
      ? `포켓몬 기본 정보는 저장됐지만 후속 저장이 완료되지 않았습니다: ${err.message} 포켓몬을 다시 선택하지 말고 현재 항목에서 저장을 다시 눌러 주세요.`
      : err.message;
    if (savedPokemon) {
      $("editId").value = String(savedPokemon.id);
      $("pokemonEditPicker").value = String(savedPokemon.id);
      $("adminListPicker").value = String(savedPokemon.id);
    }
  } finally {
    savingPokemonForm = false;
    if (saveButton) {
      saveButton.disabled = false;
      saveButton.textContent = originalButtonText;
      saveButton.removeAttribute("aria-busy");
    }
  }
};
// 저장 버튼은 type=button으로 두어 모바일 브라우저의 기본 필수값 포커스 이동을 완전히 우회한다.
$("pokemonSaveButton").addEventListener("click", () => {
  void $("pokemonForm").onsubmit({ preventDefault() {} });
});
loadPublic();
void refreshAccount();
// ==========================================
// 본가 기술 및 포켓몬별 습득 기술 자동 수집
// ==========================================

const mainImportState = {
  running: false,
  paused: false,
  phase: "idle",
  generation: 1,
  nextGeneration: 1,
  movesCompleted: false,
  moveOffset: 0,
  offset: 0,
  total: 0,
  failedJobs: [],
  generationStatus: {},
  log: []
};

const mainImportEl = {
  start: $("mainImportStart"),
  pause: $("mainImportPause"),
  resume: $("mainImportResume"),
  retry: $("mainImportRetry"),
  status: $("mainImportStatus"),
  progress: $("mainImportProgress"),
  percent: $("mainImportPercent"),
  generationStatus: $("mainImportGenerationStatus"),
  log: $("mainImportLog")
};

const mainImportSleep = (ms) =>
  new Promise(resolve => setTimeout(resolve, ms));

function mainImportLog(message) {
  const time = new Date().toLocaleTimeString();
  mainImportState.log.unshift(`[${time}] ${message}`);
  mainImportState.log = mainImportState.log.slice(0, 100);

  if (mainImportEl.log) {
    mainImportEl.log.textContent =
      mainImportState.log.join("\n");
  }
}

function mainImportRender() {
  const s = mainImportState;

  if (mainImportEl.status) {
    mainImportEl.status.textContent =
      s.paused ? "일시정지" :
      s.running ? "수집 중" :
      s.phase === "completed" ? "수집 완료" :
      s.phase === "idle" ? "대기 중" : "수집 중단";
  }

  if (mainImportEl.start) {
    mainImportEl.start.disabled = s.running;
  }

  if (mainImportEl.pause) {
    mainImportEl.pause.disabled = !s.running || s.paused;
  }

  if (mainImportEl.resume) {
    mainImportEl.resume.disabled = !s.running || !s.paused;
  }

  if (mainImportEl.retry) {
    mainImportEl.retry.disabled =
      s.running || s.failedJobs.length === 0;
  }

  if (mainImportEl.generationStatus) {
    mainImportEl.generationStatus.textContent =
      Array.from({ length: 9 }, (_, i) => {
        const gen = i + 1;
        const value = s.generationStatus[gen] || "대기 중";
        return `${gen}세대: ${value}`;
      }).join("\n");
  }
}

function mainImportSetProgress(percent, message) {
  const value = Math.max(0, Math.min(100, percent));

  if (mainImportEl.progress) {
    mainImportEl.progress.value = value;
  }

  if (mainImportEl.percent) {
    mainImportEl.percent.textContent =
      `${Math.floor(value)}%`;
  }

  if (message) {
    mainImportLog(message);
  }
}

async function mainImportWaitIfPaused() {
  while (mainImportState.paused && mainImportState.running) {
    await mainImportSleep(200);
  }

  if (!mainImportState.running) {
    throw new Error("수집이 중단되었습니다.");
  }
}

async function mainImportLoadProgress() {
  const data = await api("/api/admin/import/progress");
  const rows = data.progress || [];
  const moves = rows.find(row => row.task === "main-moves");
  mainImportState.moveOffset = Number(moves?.next_offset || 0);
  mainImportState.movesCompleted = moves?.status === "completed";
  const generations = rows.filter(row => /^main-learnsets-gen-\d+$/.test(row.task || ""));
  mainImportState.generationStatus = {};
  generations.forEach(row => { mainImportState.generationStatus[Number(row.generation)] = row.status === "completed" ? "완료" : row.status === "error" ? "오류" : "저장됨"; });
  const next = Array.from({length: 9}, (_, index) => index + 1).find(gen => mainImportState.generationStatus[gen] !== "완료") || 10;
  mainImportState.nextGeneration = next;
  mainImportState.generation = next <= 9 ? next : 9;
  const current = generations.find(row => Number(row.generation) === mainImportState.generation);
  mainImportState.offset = Number(current?.next_offset || 0);
  mainImportState.total = Number(current?.total || 0);
  mainImportRender();
}


// 기존 api() 함수를 사용해 자동 수집 요청
async function mainImportRequest(path, body) {
  const data = await api(path, {
    method: "POST",
    body: JSON.stringify(body)
  });

  if (data.ok === false) {
    throw new Error(data.error || "자동 수집 요청 실패");
  }

  return data;
}

// ------------------------------------------
// 1단계: 본가 기술 수집
// ------------------------------------------

async function mainImportCollectMoves() {
  const s = mainImportState;

  if (s.movesCompleted) return;

  s.phase = "moves";
  mainImportLog("본가 기술 수집을 시작합니다.");

  while (s.running) {
    await mainImportWaitIfPaused();

    const result = await mainImportRequest(
      "/api/admin/import/main-moves",
      {
        offset: s.moveOffset,
        limit: 3
      }
    );

    if (result.failed?.length) {
      result.failed.forEach(item => mainImportLog(`실패 기술: ${item.move} / 원인: ${item.error}`));
      s.failedJobs.push({path: "/api/admin/import/main-moves", body: {offset: s.moveOffset, limit: 3}, attempts: 0});
      throw new Error("본가 기술 일부를 가져오지 못했습니다.");
    }

    s.moveOffset = Number(result.next_offset || 0);
    s.movesCompleted = Boolean(result.completed);

    mainImportSetProgress(
      result.completed ? 10 : 5,
      `본가 기술 ${result.fetched || 0}개 수집 완료`
    );

    await mainImportSleep(600);

    if (result.completed) {
      mainImportLog("본가 기술 전체 수집 완료!");
      break;
    }
  }
}

// ------------------------------------------
// 2단계: 세대별 포켓몬 습득 기술 수집
// ------------------------------------------

async function mainImportCollectGeneration(gen) {
  const s = mainImportState;

  s.phase = "learnsets";
  if (s.generation !== gen) s.offset = 0;
  s.generation = gen;

  s.generationStatus[gen] = "수집 중";
  mainImportRender();

  mainImportLog(`${gen}세대 습득 기술 수집 시작`);

  while (s.running) {
    await mainImportWaitIfPaused();

    const result = await mainImportRequest(
      "/api/admin/import/main-learnsets",
      {
        generation: gen,
        offset: s.offset,
        limit: 1
      }
    );

  if (result.failed && result.failed.length > 0) {
  result.failed.forEach(item => {
    mainImportLog(
      `실패 포켓몬: ${item.pokemon} / 원인: ${item.error}`
    );
  });

  mainImportLog(
    `${gen}세대 수집 실패 ${result.failed.length}건. 저장된 위치를 유지합니다.`
  );

  s.failedJobs.push({path: "/api/admin/import/main-learnsets", body: {generation: gen, offset: s.offset, limit: 1}, attempts: 0});

  throw new Error(`${gen}세대 수집 중 실패가 발생했습니다.`);
}
    s.offset = Number(result.next_offset || 0);
    s.total = result.total_pokemon || 0;

    const progress =
      s.total > 0
        ? s.offset / s.total
        : 0;

    const overall =
      10 + ((gen - 1 + progress) / 9) * 90;

    mainImportSetProgress(
      overall,
      `${gen}세대 진행: ${s.offset}/${s.total}`
    );

    await mainImportSleep(600);

    if (result.completed) {
      s.generationStatus[gen] = "완료";
      mainImportRender();

      mainImportLog(
        `${gen}세대 완료: 습득 기술 ${result.inserted || 0}개 추가`
      );
      s.nextGeneration = gen + 1;
      s.offset = 0;

      break;
    }
  }
}

// ------------------------------------------
// 전체 자동 수집
// ------------------------------------------

async function mainImportStartAll() {
  const s = mainImportState;

  if (s.running) return;

  s.running = true;
  s.paused = false;
  s.phase = "moves";

  mainImportRender();

  try {
    await mainImportLoadProgress();
    if (!s.movesCompleted) await mainImportCollectMoves();

    if (!s.running) return;

    for (let gen = s.nextGeneration; gen <= 9; gen++) {
      await mainImportWaitIfPaused();

      await mainImportCollectGeneration(gen);
    }

    if (s.running) {
      s.phase = "completed";

      mainImportSetProgress(
        100,
        "전체 자동 수집이 완료되었습니다!"
      );
    }
  } catch (error) {
    mainImportLog(`수집 중단: ${error.message}`);

    s.phase = "error";
  } finally {
    s.running = false;
    s.paused = false;
    mainImportRender();
  }
}

// ------------------------------------------
// 실패한 작업 재시도
// ------------------------------------------

async function mainImportRetryFailed() {
  const s = mainImportState;

  if (s.running || s.failedJobs.length === 0) return;

  s.running = true;
  s.paused = false;
  mainImportRender();

  const jobs = [...s.failedJobs];
  s.failedJobs = [];

  try {
    for (const job of jobs) {
      await mainImportWaitIfPaused();

      try {
        const result = await mainImportRequest(job.path, job.body);
        if (result.failed?.length) {
          s.failedJobs.push({...job, attempts: (job.attempts || 0) + 1});
          mainImportLog(`재시도 실패 ${result.failed.length}건`);
        } else {
          if (job.path.endsWith("/main-moves")) {
            s.moveOffset = Number(result.next_offset || s.moveOffset);
            s.movesCompleted = Boolean(result.completed);
          } else if (job.path.endsWith("/main-learnsets")) {
            s.offset = Number(result.next_offset || s.offset);
            s.total = Number(result.total_pokemon || s.total);
            if (result.completed) {
              s.generationStatus[job.body.generation] = "완료";
              s.nextGeneration = Number(job.body.generation) + 1;
            }
          }
          mainImportLog("실패 작업 재시도 성공");
        }
      } catch (error) {
        s.failedJobs.push({...job, attempts: (job.attempts || 0) + 1});
        mainImportLog(
          `재시도 실패: ${error.message}`
        );
      }

      await mainImportSleep(200);
    }
  } finally {
    s.running = false;
    s.paused = false;
    mainImportRender();
  }
}

// ------------------------------------------
// 버튼 이벤트
// ------------------------------------------

if (mainImportEl.start) {
  mainImportEl.start.addEventListener("click", () => {
    mainImportStartAll();
  });
}

if (mainImportEl.pause) {
  mainImportEl.pause.addEventListener("click", () => {
    mainImportState.paused = true;
    mainImportRender();
    mainImportLog("수집을 일시정지했습니다.");
  });
}

if (mainImportEl.resume) {
  mainImportEl.resume.addEventListener("click", () => {
    mainImportState.paused = false;
    mainImportRender();
    mainImportLog("수집을 재개합니다.");
  });
}

if (mainImportEl.retry) {
  mainImportEl.retry.addEventListener("click", () => {
    mainImportRetryFailed();
  });
}

mainImportRender();
// ==========================================
// 포켓몬 GO 기술 자동 수집
// ==========================================

const goLearnsetImportState = {
  running: false,
  paused: false,
  resetExisting: false,
  offset: 0,
  total: 1024,
  changes: 0,
  missingMoves: new Set(),
  log: []
};

const goLearnsetImportEl = {
  start: $("goLearnsetImportStart"),
  pause: $("goLearnsetImportPause"),
  resume: $("goLearnsetImportResume"),
  status: $("goLearnsetImportStatus"),
  progress: $("goLearnsetImportProgress"),
  percent: $("goLearnsetImportPercent"),
  log: $("goLearnsetImportLog")
};

function goLearnsetImportLog(message) {
  const time = new Date().toLocaleTimeString();

  goLearnsetImportState.log.unshift(
    `[${time}] ${message}`
  );

  goLearnsetImportState.log =
    goLearnsetImportState.log.slice(0, 100);

  if (goLearnsetImportEl.log) {
    goLearnsetImportEl.log.textContent =
      goLearnsetImportState.log.join("\n");
  }
}

function goLearnsetImportRender() {
  const s = goLearnsetImportState;

  if (goLearnsetImportEl.status) {
    goLearnsetImportEl.status.textContent =
      s.paused ? "일시정지" :
      s.running ? `수집 중 (${s.offset}/${s.total})` :
      s.offset >= s.total ? "수집 완료" : "대기 중";
  }

  if (goLearnsetImportEl.start) {
    goLearnsetImportEl.start.disabled = s.running;
  }

  if (goLearnsetImportEl.pause) {
    goLearnsetImportEl.pause.disabled =
      !s.running || s.paused;
  }

  if (goLearnsetImportEl.resume) {
    goLearnsetImportEl.resume.disabled =
      !s.running || !s.paused;
  }

  const percent = Math.min(
    100,
    s.offset / s.total * 100
  );

  if (goLearnsetImportEl.progress) {
    goLearnsetImportEl.progress.value = percent;
  }

  if (goLearnsetImportEl.percent) {
    goLearnsetImportEl.percent.textContent =
      `${Math.floor(percent)}%`;
  }
}

const goLearnsetImportSleep = ms =>
  new Promise(resolve => setTimeout(resolve, ms));

async function goLearnsetImportWait() {
  while (
    goLearnsetImportState.paused &&
    goLearnsetImportState.running
  ) {
    await goLearnsetImportSleep(200);
  }

  if (!goLearnsetImportState.running) {
    throw new Error("수집이 중단되었습니다.");
  }
}

function isRetryableGoImportError(error) {
  const message = String(error?.message || error || "");
  return error?.name === "AbortError" || [408, 429].includes(Number(error?.status)) || Number(error?.status) >= 500 ||
    /failed to fetch|networkerror|load failed|요청 실패 \((?:5\d\d)\)/i.test(message);
}

async function goLearnsetImportRequestWithRetry(path, options, label) {
  let lastError;
  for (let attempt = 1; ; attempt++) {
    await goLearnsetImportWait();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 45000);
    try {
      return await api(path, {...options, signal: controller.signal});
    } catch (error) {
      lastError = error;
      if (!isRetryableGoImportError(error)) break;
      if (Number(error?.status) >= 500 && attempt >= 5) break;
      const waitMs = Math.min(1000 * 2 ** Math.min(attempt - 1, 5), 30000);
      goLearnsetImportLog(`${label} 연결이 끊겨 ${attempt}회 재시도 대기 중 (${Math.ceil(waitMs / 1000)}초)`);
      await goLearnsetImportSleep(waitMs);
    } finally {
      clearTimeout(timeout);
    }
  }
  throw new Error(`${lastError?.message || "네트워크 연결 오류"} · ${goLearnsetImportState.offset}/${goLearnsetImportState.total} 위치에서 다시 시작할 수 있습니다.`);
}

async function goLearnsetImportRun() {
  const s = goLearnsetImportState;

  if (s.running) return;

  s.running = true;
  s.paused = false;
  goLearnsetImportRender();

  try {
    const progressData = await goLearnsetImportRequestWithRetry("/api/admin/import/progress", {}, "진행 상황 조회");
    const savedProgress = (progressData.progress || []).find(row => row.task === "go-learnsets");
    if (savedProgress && !s.resetExisting) {
      s.offset = Number(savedProgress.next_offset || 0);
      s.total = Number(savedProgress.total || s.total);
    }
    while (s.running) {
      await goLearnsetImportWait();

      const result = await goLearnsetImportRequestWithRetry(
        "/api/admin/import/go-learnsets",
        {
          method: "POST",
          body: JSON.stringify({
            offset: s.offset,
            limit: 2,
            reset_existing: s.resetExisting
          })
        },
        `${s.offset}/${s.total} 배치`
      );

      if (!result || result.ok !== true) {
        throw new Error(
          result?.error || "자동 수집 요청에 실패했습니다."
        );
      }

      if (result.failed?.length) {
        result.failed.forEach(item => goLearnsetImportLog(`실패: ${item.pokemon || item.move || "항목"} / ${item.error || "원인 미상"}`));
        throw new Error("실패한 배치를 저장된 위치에서 다시 시작할 수 있습니다.");
      }

      s.offset = result.next_offset;
      s.resetExisting = false;
      s.total = Number(result.total_pokemon || s.total);
      s.changes += result.changes || 0;

      (result.missing_moves || []).forEach(move => {
        s.missingMoves.add(move);
      });

      goLearnsetImportLog(
        `${result.fetched_pokemon}마리 처리 / 연결 ${result.linked_pokemon}마리 / 기술 ${result.changes}개 등록·갱신`
      );

      if (result.skipped?.length) {
        result.skipped.forEach(item => {
          goLearnsetImportLog(
            `건너뜀: ${item.pokemon} / ${item.error}`
          );
        });
      }

      goLearnsetImportRender();

      if (result.completed || result.fetched_pokemon < 2) {
        if (result.completed) {
          const cleanup = await goLearnsetImportRequestWithRetry(
            "/api/admin/go-learnsets/orphans",
            {method: "DELETE"},
            "도감에 없는 포켓몬 습득 기술 정리"
          );
          goLearnsetImportLog(`현재 도감에 없는 포켓몬 습득 기술 ${Number(cleanup.deleted || 0)}개 정리`);
        }
        break;
      }

      await goLearnsetImportSleep(700);
    }

    if (s.running) {
      goLearnsetImportLog(
        `전체 수집 완료! 누적 기술 ${s.changes}개 등록·갱신`
      );

      if (s.missingMoves.size) {
        goLearnsetImportLog(
          `누락 기술 ${s.missingMoves.size}개: ${[...s.missingMoves].join(", ")}`
        );
      }
    }
  } catch (error) {
    goLearnsetImportLog(
      `수집 오류: ${error.message}`
    );
  } finally {
    s.running = false;
    s.paused = false;
    goLearnsetImportRender();
  }
}

// 전체 수집 시작
if (goLearnsetImportEl.start) {
  goLearnsetImportEl.start.addEventListener("click", () => {
    const s = goLearnsetImportState;

    if (s.running) return;

    s.changes = 0;
    s.missingMoves.clear();
    s.log = [];
    s.offset = 0;
    s.resetExisting = true;

    goLearnsetImportLog("기존 중복 데이터를 지우고 GO 기술 전체를 다시 수집합니다.");
    goLearnsetImportRun();
  });
}

// 일시정지
if (goLearnsetImportEl.pause) {
  goLearnsetImportEl.pause.addEventListener("click", () => {
    goLearnsetImportState.paused = true;
    goLearnsetImportRender();
    goLearnsetImportLog("수집을 일시정지했습니다.");
  });
}

// 재개
if (goLearnsetImportEl.resume) {
  goLearnsetImportEl.resume.addEventListener("click", () => {
    goLearnsetImportState.paused = false;
    goLearnsetImportRender();
    goLearnsetImportLog("수집을 재개합니다.");
  });
}

goLearnsetImportRender();

// Restore the admin role on page load so administrators never see the personal-only filter.
void refreshAdminStatus();
