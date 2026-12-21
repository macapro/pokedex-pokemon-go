const COLLECTIONS = {
  "go-stats": "admin:go-stats",
  "go-moves": "admin:go-moves",
  "go-learnsets": "admin:go-learnsets",
  "go-recommendations": "admin:go-recommendations",
  "main-moves": "admin:main-moves",
  forms: "admin:forms",
  costumes: "admin:costumes",
  transformations: "admin:transformations",
  descriptions: "admin:descriptions"
};
const MAIN_SHARDS = 24;
const pad = value => String(value).padStart(2, "0");
const nextId = rows => Math.max(Date.now() * 1000 + Math.floor(Math.random() * 1000), rows.reduce((max, item) => Math.max(max, Number(item.id) || 0), 0) + 1);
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
  if (defaultSource) return pokemonForm === "기본폼" || Number(pokemon.national_number) === 666;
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
const VIVILLON_GO_MOVES = new Set(["struggle bug", "gust", "bug buzz", "aerial ace", "energy ball", "hurricane"]);
const lastKvWrite = new Map();
async function read(env, key) {
  const value = await env.POKEDEX_ADMIN.get(key);
  if (value == null) throw new Error(`공유 데이터가 준비되지 않았습니다: ${key}`);
  return JSON.parse(value);
}
async function write(env, key, value) {
  const previous = lastKvWrite.get(key) || 0;
  const wait = 1050 - (Date.now() - previous);
  if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
  await env.POKEDEX_ADMIN.put(key, JSON.stringify(value));
  lastKvWrite.set(key, Date.now());
}
async function mainRows(env, pokemonId = 0) {
  if (pokemonId > 0) {
    const shard = Math.floor((pokemonId - 1) / 50);
    const value = await env.POKEDEX_ADMIN.get(`admin:main-learnsets:${pad(shard)}`);
    return (value == null ? [] : JSON.parse(value)).filter(item => Number(item.pokemon_id) === pokemonId);
  }
  const shards = await Promise.all(Array.from({ length: MAIN_SHARDS }, (_, i) => read(env, `admin:main-learnsets:${pad(i)}`)));
  return shards.flat();
}
const makeResponse = (json, cors, body, status = 200) => json(body, status, { ...cors, "Cache-Control": "no-store" });
const joinPokemon = (rows, pokemon) => {
  const byId = new Map(pokemon.map(item => [Number(item.id), item]));
  return rows.map(row => ({ ...row, korean_name: byId.get(Number(row.pokemon_id))?.korean_name || "", national_number: byId.get(Number(row.pokemon_id))?.national_number || 0, english_name: byId.get(Number(row.pokemon_id))?.english_name || "" }));
};

async function handleKvImport(request, env, url, path, cors, json, cleanString, fetchPokeApi, fetchPogoLearnsetSource, formNameKo) {
  const respond = (body, status = 200) => makeResponse(json, cors, body, status);
  if (path === "/api/admin/import/progress" && request.method === "GET") {
    const state = await read(env, "admin:import-progress");
    return respond({ ok: true, progress: Object.values(state).sort((a, b) => Number(a.generation) - Number(b.generation)) });
  }
  if (path === "/api/admin/import/main-moves" && request.method === "POST") {
    const body = await request.json().catch(() => ({})); const task = "main-moves"; const progress = await read(env, "admin:import-progress"); const offset = Number(body.resume === false ? (body.offset ?? 0) : (progress[task]?.next_offset ?? body.offset ?? 0)); const limit = Number(body.limit ?? 3);
    if (!Number.isInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1 || limit > 3) return respond({ error: "한 번에 최대 3개까지 수집할 수 있습니다." }, 400);
    const list = await fetchPokeApi(`https://pokeapi.co/api/v2/move/?offset=${offset}&limit=${limit}`); const moves = await read(env, COLLECTIONS["main-moves"]); const imported = []; const failed = [];
    for (const item of list.results || []) {
      try {
        const move = await fetchPokeApi(item.url); const values = { name_ko: move.names?.find(n => n.language.name === "ko")?.name || move.name, name_en: move.name, move_type: move.type?.name || "", category: move.damage_class?.name || "", power: move.power };
        const at = moves.findIndex(row => row.name_en === values.name_en); if (at < 0) moves.push({ ...values, id: nextId(moves) }); else moves[at] = { ...moves[at], ...values };
        imported.push(values);
      } catch (error) { failed.push({ move: item.name, error: String(error.message || error) }); }
    }
    await write(env, COLLECTIONS["main-moves"], moves);
    const total = Number(list.count || 0); const nextOffset = failed.length ? offset : Math.min(offset + limit, total);
    progress[task] = {task, generation:0, next_offset:nextOffset, total, status:failed.length?"error":nextOffset>=total?"completed":"running", updated_at:new Date().toISOString()};
    await write(env, "admin:import-progress", progress);
    return respond({ ok: true, fetched: imported.length, failed, next_offset: nextOffset, completed: nextOffset >= total });
  }
  if (path === "/api/admin/import/main-learnsets" && request.method === "POST") {
    const body = await request.json().catch(() => ({})); const limit = Number(body.limit ?? 1); const generation = Number(body.generation ?? 9); const task = `main-learnsets-gen-${generation}`;
    const progress = await read(env, "admin:import-progress"); const saved = progress[task]; const offset = Number(body.resume === false ? (body.offset ?? 0) : (saved?.next_offset ?? body.offset ?? 0));
    if (!Number.isInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1 || limit > 2 || !Number.isInteger(generation) || generation < 1 || generation > 9) return respond({ error: "입력값을 확인해 주세요." }, 400);
    const groups = { 1:["red-blue","yellow"],2:["gold-silver","crystal"],3:["ruby-sapphire","emerald","firered-leafgreen"],4:["diamond-pearl","platinum","heartgold-soulsilver"],5:["black-white","black-2-white-2"],6:["x-y","omega-ruby-alpha-sapphire"],7:["sun-moon","ultra-sun-ultra-moon","lets-go-pikachu-lets-go-eevee"],8:["sword-shield","brilliant-diamond-shining-pearl","legends-arceus"],9:["scarlet-violet"] };
    const allowed = new Set(groups[generation]); const pokemon = (await read(env, "admin:pokemon")).sort((a,b)=>Number(a.national_number)-Number(b.national_number)||Number(a.id)-Number(b.id)); const moves = await read(env, COLLECTIONS["main-moves"]); const moveIds = new Map(moves.map(move=>[move.name_en,move.id]));
    const selected = pokemon.slice(offset, offset + limit); const learnsets = []; const failed = []; const missing = new Set();
    for (const p of selected) {
      try {
        let data;
        try { data = await fetchPokeApi(`https://pokeapi.co/api/v2/pokemon/${encodeURIComponent(p.slug)}/`); }
        catch (formError) { const species = await fetchPokeApi(`https://pokeapi.co/api/v2/pokemon-species/${p.national_number}/`); const variety = (species.varieties||[]).find(v=>String(v.pokemon?.name||"").toLowerCase()===String(p.slug||"").toLowerCase()) || (species.varieties||[]).find(v=>v.is_default); if (!variety?.pokemon?.url) throw formError; data = await fetchPokeApi(variety.pokemon.url); }
        for (const move of data.moves || []) {
          const moveId = moveIds.get(move.move.name); if (!moveId) { missing.add(move.move.name); continue; }
          for (const detail of move.version_group_details || []) if (allowed.has(detail.version_group.name)) learnsets.push({ pokemon_id:p.id, move_id:moveId, generation, version_group:detail.version_group.name, learn_method:detail.move_learn_method.name, level:detail.level_learned_at, machine_name:"", note:"" });
        }
      } catch (error) { failed.push({ pokemon:p.slug, error:String(error.message||error) }); }
    }
    let inserted=0;
    const buckets = new Map();
    for (const row of learnsets) { const shard = Math.floor((row.pokemon_id-1)/50); if (!buckets.has(shard)) buckets.set(shard, await read(env, `admin:main-learnsets:${pad(shard)}`)); const list=buckets.get(shard); const found=list.some(old=>Number(old.pokemon_id)===Number(row.pokemon_id)&&Number(old.move_id)===Number(row.move_id)&&old.generation===row.generation&&old.version_group===row.version_group&&old.learn_method===row.learn_method&&Number(old.level??-1)===Number(row.level??-1)); if (!found) { row.id=nextId(list); list.push(row); inserted++; } }
    for (const [shard, rows] of buckets) await write(env, `admin:main-learnsets:${pad(shard)}`, rows);
    const nextOffset = offset + selected.length; progress[task] = { task, generation, next_offset: failed.length ? offset : nextOffset, total:pokemon.length, status:failed.length?"error":nextOffset>=pokemon.length?"completed":"running", updated_at:new Date().toISOString() }; await write(env, "admin:import-progress", progress);
    return respond({ ok:true, generation, pokemon_count:selected.length, available_moves:moveIds.size, learnsets_found:learnsets.length, learnsets:inserted, missing_moves:[...missing], failed, next_offset:nextOffset, total_pokemon:pokemon.length, completed:nextOffset>=pokemon.length });
  }
  if (path === "/api/admin/import/go-learnsets" && request.method === "POST") {
    const body = await request.json().catch(()=>({})); const task="go-learnsets"; const progress=await read(env,"admin:import-progress"); const offset=Number(body.reset_existing ? 0 : progress[task]?.next_offset??body.offset??0); const limit=Number(body.limit??2);
    if (!Number.isInteger(offset)||offset<0||!Number.isInteger(limit)||limit<1||limit>2) return respond({error:"offset 또는 limit 값이 올바르지 않습니다."},400);
    const [sourceData,pokemon,moves,learnsets]=await Promise.all([fetchPogoLearnsetSource(),read(env,"admin:pokemon"),read(env,COLLECTIONS["go-moves"]),read(env,COLLECTIONS["go-learnsets"])]);
    pokemon.sort((a,b)=>Number(a.national_number)-Number(b.national_number)||Number(a.id)-Number(b.id)); const moveMap=new Map(moves.map(m=>[String(m.name_en).trim().toLowerCase(),m.id])); const selected=pokemon.slice(offset,offset+limit); const missing=new Set(); const skipped=[]; let linked=0; let changes=0;
    const activeLearnsets = body.reset_existing && offset === 0 ? [] : learnsets;
    for(const p of selected){const sources=sourceData.filter(item=>Number(item.pokemon_id)===Number(p.national_number)); if(!sources.length){skipped.push({pokemon:p.english_name,error:"PoGoAPI 데이터를 찾지 못했습니다."});continue;} for(const source of sources){const sourceForm=String(source.form||"").trim();if(!shouldImportGoLearnsetForm(p,sourceForm))continue;const converted=sourceForm?formNameKo(sourceForm):"";const formName=Number(p.national_number)===666?String(p.form_name||"기본폼"):(/메가|원시/.test(String(p.form_name||""))?p.form_name:(p.form_name!=="기본폼"&&(!sourceForm||converted==="기본폼")?p.form_name:(converted||p.form_name||"기본폼")));const groups=[{slot:"노말기술",moves:uniqueMoveNames([...(source.fast_moves||[]),...(source.elite_fast_moves||[])]),elite:source.elite_fast_moves||[]},{slot:"스페셜기술",moves:uniqueMoveNames([...(source.charged_moves||[]),...(source.elite_charged_moves||[])]),elite:source.elite_charged_moves||[]}]; for(const group of groups)for(const name of group.moves){if(Number(p.national_number)===666&&!VIVILLON_GO_MOVES.has(String(name).trim().toLowerCase()))continue;if(p.form_name.startsWith("패러독스")&&!['코라이돈','미라이돈'].includes(p.korean_name)&&['splash','struggle'].includes(String(name).trim().toLowerCase()))continue;const moveId=moveMap.get(String(name).trim().toLowerCase());if(!moveId){missing.add(name);continue;}const isLegacy=group.elite.some(item=>String(item).trim().toLowerCase()===String(name).trim().toLowerCase())?1:0;const existing=activeLearnsets.find(row=>Number(row.pokemon_id)===Number(p.id)&&Number(row.move_id)===Number(moveId)&&row.form_name===formName);if(existing){existing.move_slot=group.slot;existing.is_legacy=isLegacy;existing.source="PoGoAPI";existing.updated_at=new Date().toISOString();}else{activeLearnsets.push({id:nextId(activeLearnsets),pokemon_id:p.id,move_id:moveId,form_name:formName,move_slot:group.slot,is_legacy:isLegacy,source:"PoGoAPI",created_at:new Date().toISOString(),updated_at:new Date().toISOString()});changes++;}}}linked++;}
    await write(env,COLLECTIONS["go-learnsets"],activeLearnsets); const total=pokemon.length; const nextOffset=offset+selected.length; progress[task]={task,generation:0,next_offset:nextOffset,total,status:nextOffset>=total?"completed":"running",updated_at:new Date().toISOString()}; await write(env,"admin:import-progress",progress); return respond({ok:true,fetched_pokemon:selected.length,linked_pokemon:linked,changes,missing_moves:[...missing],skipped,next_offset:nextOffset,total_pokemon:total,completed:nextOffset>=total});
  }
  return null;
}

export async function handleAdminKvRequest(request, env, url, path, cors, json, cleanString, validPokemon, fetchPokeApi, fetchPogoLearnsetSource, formNameKo) {
  const imported = await handleKvImport(request, env, url, path, cors, json, cleanString, fetchPokeApi, fetchPogoLearnsetSource, formNameKo);
  if (imported) return imported;
  if (path === "/api/admin/go-learnsets/orphans" && request.method === "DELETE") {
    const [pokemon, learnsets] = await Promise.all([read(env, "admin:pokemon"), read(env, COLLECTIONS["go-learnsets"])]);
    const ids = new Set(pokemon.map(row => Number(row.id)));
    const kept = learnsets.filter(row => ids.has(Number(row.pokemon_id)));
    await write(env, COLLECTIONS["go-learnsets"], kept);
    return makeResponse(json, cors, { ok: true, deleted: learnsets.length - kept.length });
  }
  const match = path.match(/^\/api\/admin\/(pokemon|go-stats|go-moves|go-learnsets|go-recommendations|main-moves|main-learnsets|forms|costumes|transformations|descriptions)(?:\/(\d+))?$/);
  if (!match) return null;
  const [, resource, rawId] = match;
  const id = Number(rawId || 0);
  const method = request.method;
  const respond = (body, status) => makeResponse(json, cors, body, status);
  const pokemon = await read(env, "admin:pokemon");
  const getRows = name => read(env, COLLECTIONS[name]);
  const saveRows = (name, rows) => write(env, COLLECTIONS[name], rows);

  if (resource === "pokemon") {
    if (method === "GET") return respond({ items: pokemon.sort((a, b) => Number(a.national_number) - Number(b.national_number) || Number(a.sort_order) - Number(b.sort_order) || Number(a.id) - Number(b.id)) });
    if (method === "POST" || (method === "PUT" && id)) {
      const body = validPokemon(await request.json());
      if (!body) return respond({ error: "도감 번호, 이름, 영문 소문자 ID를 확인해 주세요." }, 400);
      if (pokemon.some(row => row.slug === body.slug && Number(row.id) !== id)) return respond({ error: "이미 사용 중인 포켓몬 ID입니다." }, 409);
      if (method === "POST") {
        const newId = nextId(pokemon);
        pokemon.push({ ...body, id: newId, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), home_image_url: "", home_shiny_image_url: "" });
        await write(env, "admin:pokemon", pokemon);
        return respond({ ok: true, id: newId }, 201);
      }
      const at = pokemon.findIndex(row => Number(row.id) === id);
      if (at < 0) return respond({ error: "포켓몬을 찾을 수 없습니다." }, 404);
      pokemon[at] = { ...pokemon[at], ...body, id, updated_at: new Date().toISOString() };
      await write(env, "admin:pokemon", pokemon);
      return respond({ ok: true });
    }
    if (method === "DELETE" && id) {
      const remaining = pokemon.filter(row => Number(row.id) !== id);
      if (remaining.length === pokemon.length) return respond({ error: "포켓몬을 찾을 수 없습니다." }, 404);
      await write(env, "admin:pokemon", remaining);
      for (const table of ["go-stats", "go-learnsets", "go-recommendations", "forms", "costumes", "transformations", "descriptions"]) {
        const rows = await getRows(table);
        await saveRows(table, rows.filter(row => Number(row.pokemon_id) !== id));
      }
      for (let i = 0; i < MAIN_SHARDS; i++) {
        const key = `admin:main-learnsets:${pad(i)}`; const rows = await read(env, key);
        const filtered = rows.filter(row => Number(row.pokemon_id) !== id);
        if (filtered.length !== rows.length) await write(env, key, filtered);
      }
      return respond({ ok: true });
    }
    return null;
  }

  if (resource === "main-learnsets") {
    if (method === "GET") {
      const pokemonId = Number(url.searchParams.get("pokemon_id") || 0);
      if (!pokemonId) return respond({ error: "포켓몬을 선택하면 해당 포켓몬의 습득 기술을 불러옵니다." }, 400);
      const all = await mainRows(env, pokemonId);
      const total = all.length;
      const offset = Math.max(0, Number(url.searchParams.get("offset") || 0));
      const limit = Math.max(1, Math.min(1000, Number(url.searchParams.get("limit") || 500)));
      const page = all.sort((a, b) => Number(a.id) - Number(b.id)).slice(offset, offset + limit);
      const moves = await getRows("main-moves"); const byMove = new Map(moves.map(row => [Number(row.id), row]));
      const byPoke = new Map(pokemon.map(row => [Number(row.id), row]));
      return respond({ items: page.map(row => ({ ...row, korean_name: byPoke.get(Number(row.pokemon_id))?.korean_name || "", national_number: byPoke.get(Number(row.pokemon_id))?.national_number || 0, ...(byMove.get(Number(row.move_id)) || {}) , id: row.id, pokemon_id: row.pokemon_id, move_id: row.move_id, generation: row.generation, version_group: row.version_group, learn_method: row.learn_method, level: row.level, machine_name: row.machine_name, note: row.note })), total, next_offset: offset + limit < total ? offset + limit : null });
    }
    const findId = async target => {
      for (let i = 0; i < MAIN_SHARDS; i++) { const key = `admin:main-learnsets:${pad(i)}`; const rows = await read(env, key); const at = rows.findIndex(row => Number(row.id) === target); if (at >= 0) return { key, rows, at }; }
      return null;
    };
    if (method === "POST" || (method === "PUT" && id)) {
      const body = await request.json(); const pokemonId = Number(body.pokemon_id); const moveId = Number(body.move_id); const generation = Number(body.generation);
      const versionGroup = cleanString(body.version_group, 100); const learnMethod = cleanString(body.learn_method, 50); const level = body.level == null || body.level === "" ? null : Number(body.level);
      if (!pokemon.some(row => Number(row.id) === pokemonId) || !Number.isInteger(moveId) || !Number.isInteger(generation) || generation < 1 || !versionGroup || !learnMethod || (level !== null && (!Number.isInteger(level) || level < 0))) return respond({ error: "포켓몬별 습득 기술 정보를 확인해 주세요." }, 400);
      const target = `admin:main-learnsets:${pad(Math.floor((pokemonId - 1) / 50))}`;
      const newRow = { pokemon_id: pokemonId, move_id: moveId, generation, version_group: versionGroup, learn_method: learnMethod, level, machine_name: cleanString(body.machine_name, 100), note: cleanString(body.note, 500) };
      if (method === "POST") {
        const shard = await read(env, target); newRow.id = nextId(shard); shard.push(newRow); await write(env, target, shard); return respond({ ok: true, id: newRow.id }, 201);
      }
      const old = await findId(id); if (!old) return respond({ error: "습득 정보를 찾을 수 없습니다." }, 404);
      old.rows.splice(old.at, 1); await write(env, old.key, old.rows); newRow.id = id;
      const targetRows = old.key === target ? old.rows : await read(env, target); targetRows.push(newRow); await write(env, target, targetRows); return respond({ ok: true });
    }
    if (method === "DELETE" && id) { const old = await findId(id); if (!old) return respond({ error: "습득 정보를 찾을 수 없습니다." }, 404); old.rows.splice(old.at, 1); await write(env, old.key, old.rows); return respond({ ok: true }); }
    return null;
  }

  const key = COLLECTIONS[resource];
  let rows = await getRows(resource);
  if (method === "GET") {
    if (resource === "go-stats") return respond({ items: joinPokemon(rows, pokemon) });
    if (resource === "go-learnsets") {
      const validIds = new Set(pokemon.map(row => Number(row.id)));
      const cleaned = rows.filter(row => validIds.has(Number(row.pokemon_id)));
      if (cleaned.length !== rows.length) {
        rows = cleaned;
        await saveRows("go-learnsets", rows);
      }
      const pokemonId = Number(url.searchParams.get("pokemon_id") || 0); const formName = url.searchParams.get("form_name") || "";
      rows = rows.filter(row => (!pokemonId || Number(row.pokemon_id) === pokemonId) && (!formName || row.form_name === formName));
      const moves = await getRows("go-moves"); const moveIndex = new Map(moves.map(row => [Number(row.id), row])); const pokeIndex = new Map(pokemon.map(row => [Number(row.id), row]));
      return respond({ items: rows.map(row => { const p = pokeIndex.get(Number(row.pokemon_id)) || {}; const m = moveIndex.get(Number(row.move_id)) || {}; return { ...row, korean_name: p.korean_name || "", national_number: p.national_number || 0, pokemon_form: p.form_name || "", move_name_ko: m.name_ko || "", move_name_en: m.name_en || "", move_type: m.move_type || "", category: m.category || "", power: m.power ?? null, energy: m.energy ?? null }; }) });
    }
    if (resource === "go-recommendations") {
      const moves = await getRows("go-moves"); const mIndex = new Map(moves.map(row => [Number(row.id), row])); const pIndex = new Map(pokemon.map(row => [Number(row.id), row]));
      rows = rows.map(row => { const p = pIndex.get(Number(row.pokemon_id)) || {}; const m = mIndex.get(Number(row.move_id)) || {}; return { ...row, korean_name: p.korean_name || "", english_name: p.english_name || "", national_number: p.national_number || 0, move_name_ko: m.name_ko || "", move_name_en: m.name_en || "", move_type: m.move_type || "", move_category: m.category || "" }; });
      rows.sort((a, b) => Number(a.national_number) - Number(b.national_number) || Number(a.recommendation_order) - Number(b.recommendation_order));
    }
    return respond({ items: rows });
  }

  if (resource === "go-stats") {
    if (method === "POST") {
      const body = await request.json(); const pokemonId = Number(body.pokemon_id);
      if (!Number.isInteger(pokemonId) || !pokemon.some(row => Number(row.id) === pokemonId)) return respond({ error: "포켓몬을 선택해 주세요." }, 400);
      const values = ["attack", "defense", "stamina", "max_cp", "max_hp", "buddy_distance"].map(name => body[name] == null || body[name] === "" ? null : Number(body[name]));
      if (values.some(value => value !== null && (!Number.isFinite(value) || value < 0))) return respond({ error: "능력치 값이 올바르지 않습니다." }, 400);
      const item = { pokemon_id: pokemonId, attack: values[0], defense: values[1], stamina: values[2], max_cp: values[3], max_hp: values[4], buddy_distance: values[5] };
      const at = rows.findIndex(row => Number(row.pokemon_id) === pokemonId); if (at < 0) rows.push(item); else rows[at] = item;
      await write(env, key, rows); return respond({ ok: true });
    }
    if (method === "DELETE" && id) { const next = rows.filter(row => Number(row.pokemon_id) !== id); if (next.length === rows.length) return respond({ error: "저장된 능력치가 없습니다." }, 404); await write(env, key, next); return respond({ ok: true }); }
    return null;
  }

  if (resource === "go-moves" || resource === "main-moves") {
    if (method === "POST" || (method === "PUT" && id)) {
      const body = await request.json(); const nameKo = cleanString(body.name_ko, 100); const nameEn = cleanString(body.name_en, 100); const moveType = cleanString(body.move_type, 30); const category = cleanString(body.category, 30); const power = body.power == null || body.power === "" ? null : Number(body.power); const energy = body.energy == null || body.energy === "" ? null : Number(body.energy);
      if (!nameKo || !nameEn || !category || (resource === "main-moves" && !moveType) || [power, energy].some(value => value !== null && (!Number.isFinite(value) || value < 0))) return respond({ error: "기술 정보를 확인해 주세요." }, 400);
      const values = { name_ko: nameKo, name_en: nameEn, move_type: moveType, category, power, ...(resource === "go-moves" ? { energy } : {}) };
      if (method === "POST") { const newId = nextId(rows); rows.push({ ...values, id: newId }); await write(env, key, rows); return respond({ ok: true, id: newId }, 201); }
      const at = rows.findIndex(row => Number(row.id) === id); if (at < 0) return respond({ error: "기술을 찾을 수 없습니다." }, 404); rows[at] = { ...rows[at], ...values, id }; await write(env, key, rows); return respond({ ok: true });
    }
    if (method === "DELETE" && id) { const next = rows.filter(row => Number(row.id) !== id); if (next.length === rows.length) return respond({ error: "기술을 찾을 수 없습니다." }, 404); await write(env, key, next); if (resource === "go-moves") { for (const name of ["go-learnsets", "go-recommendations"]) { const child = await read(env, COLLECTIONS[name]); await write(env, COLLECTIONS[name], child.filter(row => Number(row.move_id) !== id)); } } return respond({ ok: true }); }
    return null;
  }

  if (resource === "go-learnsets" || resource === "go-recommendations") {
    if (method === "POST" || (method === "PUT" && id)) {
      const body = await request.json(); const pokemonId = Number(body.pokemon_id); const moveId = Number(body.move_id);
      if (!pokemon.some(row => Number(row.id) === pokemonId) || !(await getRows("go-moves")).some(row => Number(row.id) === moveId)) return respond({ error: "포켓몬과 기술을 선택해 주세요." }, 400);
      let values;
      if (resource === "go-learnsets") { const slot = cleanString(body.move_slot, 30); if (!slot) return respond({ error: "기술 구분을 선택해 주세요." }, 400); values = { pokemon_id: pokemonId, move_id: moveId, form_name: cleanString(body.form_name, 100), move_slot: slot, is_legacy: body.is_legacy ? 1 : 0, source: cleanString(body.source, 100) || "manual", updated_at: new Date().toISOString() }; }
      else { const order = Number(body.recommendation_order || 1); const battle = cleanString(body.battle_mode, 30); const slot = cleanString(body.move_slot, 30); if (!battle || !slot || !Number.isInteger(order) || order < 1) return respond({ error: "추천 기술 정보를 확인해 주세요." }, 400); values = { pokemon_id: pokemonId, move_id: moveId, battle_mode: battle, move_slot: slot, recommendation_order: order, source: cleanString(body.source, 200), updated_at: new Date().toISOString() }; }
      if (method === "POST") {
        if (resource === "go-learnsets") {
          const at = rows.findIndex(row => Number(row.pokemon_id) === pokemonId && Number(row.move_id) === moveId && String(row.form_name || "") === String(values.form_name || ""));
          if (at >= 0) { rows[at] = { ...rows[at], ...values, id: rows[at].id }; await write(env, key, rows); return respond({ ok: true, id: rows[at].id, updated: true }); }
        }
        const newId = nextId(rows); rows.push({ ...values, id: newId, created_at: new Date().toISOString() }); await write(env, key, rows); return respond({ ok: true, id: newId }, 201);
      }
      const at = rows.findIndex(row => Number(row.id) === id); if (at < 0) return respond({ error: "저장된 항목을 찾을 수 없습니다." }, 404); rows[at] = { ...rows[at], ...values, id }; await write(env, key, rows); return respond({ ok: true });
    }
    if (method === "DELETE" && id) { const next = rows.filter(row => Number(row.id) !== id); if (next.length === rows.length) return respond({ error: "저장된 항목을 찾을 수 없습니다." }, 404); await write(env, key, next); return respond({ ok: true }); }
    return null;
  }

  const fieldMap = {
    forms: ["pokemon_id", "form_name", "form_name_en", "form_category", "region", "type1", "type2", "image_url", "description", "is_published"],
    costumes: ["pokemon_id", "costume_name", "costume_name_en", "event_name", "release_date", "image_url", "is_shiny_available", "is_published", "description"],
    transformations: ["pokemon_id", "transformation_type", "transformation_name", "target_form_name", "type1", "type2", "image_url", "required_energy", "description", "is_published"],
    descriptions: ["pokemon_id", "game_title", "generation", "description", "language"]
  }[resource];
  if (fieldMap && (method === "POST" || (method === "PUT" && id))) {
    const body = await request.json(); const values = Object.fromEntries(fieldMap.map(field => [field, body[field] ?? (field === "is_published" ? 1 : "")])); values.pokemon_id = Number(values.pokemon_id);
    const required = { forms: ["form_name", "form_category"], costumes: ["costume_name", "event_name"], transformations: ["transformation_type", "transformation_name"], descriptions: ["game_title", "description"] }[resource];
    if (!pokemon.some(row => Number(row.id) === values.pokemon_id) || required.some(field => !values[field])) return respond({ error: "필수 입력값을 확인해 주세요." }, 400);
    if (values.required_energy !== "") { values.required_energy = Number(values.required_energy); if (!Number.isFinite(values.required_energy) || values.required_energy < 0) return respond({ error: "필요 에너지가 올바르지 않습니다." }, 400); }
    if (values.generation !== "") { values.generation = Number(values.generation); if (!Number.isInteger(values.generation) || values.generation < 1 || values.generation > 10) return respond({ error: "세대 값이 올바르지 않습니다." }, 400); }
    if (method === "POST") { const newId = nextId(rows); rows.push({ ...values, id: newId }); await write(env, key, rows); return respond({ ok: true, id: newId }, 201); }
    const at = rows.findIndex(row => Number(row.id) === id); if (at < 0) return respond({ error: "항목을 찾을 수 없습니다." }, 404); rows[at] = { ...rows[at], ...values, id }; await write(env, key, rows); return respond({ ok: true });
  }
  if (fieldMap && method === "DELETE" && id) { const next = rows.filter(row => Number(row.id) !== id); if (next.length === rows.length) return respond({ error: "항목을 찾을 수 없습니다." }, 404); await write(env, key, next); return respond({ ok: true }); }
  if (fieldMap && method === "GET") return respond({ items: rows });
  return null;
}

export async function handlePublicKvRequest(env, url, path, cors, json) {
  const shareMatch = path.match(/^\/share\/pokemon\/(\d+)$/);
  const shareImageMatch = path.match(/^\/share\/pokemon\/(\d+)\/og-image$/);
  if (!(shareMatch || shareImageMatch || path === "/api/pokemon" || path === "/api/pokemon/go-stats" || path === "/api/public/go-data" || path === "/api/public/extras" || path === "/api/public/pokemon-detail")) return null;
  const respond = body => json(body, 200, { ...cors, "Cache-Control": "no-store" });
  const pokemon = await read(env, "admin:pokemon");
  const published = pokemon.filter(item => Number(item.is_published) === 1);
  if (shareMatch || shareImageMatch) {
    const sharePokemonId = shareMatch?.[1] || shareImageMatch?.[1];
    const selected = published.find(item => Number(item.id) === Number(sharePokemonId));
    const html = (status, body) => new Response(body, { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "public, max-age=300, s-maxage=3600", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "Content-Security-Policy": "default-src 'none'; img-src https: data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" } });
    const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
    if (!selected) return html(404, "<!doctype html><html lang=ko><meta charset=utf-8><title>도감 항목을 찾을 수 없습니다</title><p>공개된 포켓몬 도감 항목이 아닙니다.</p></html>");
    const isShiny = url.searchParams.get("shiny") === "1";
    const fallbackImage = `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/home/${isShiny ? "shiny/" : ""}${Number(selected.national_number)}.png`;
    const candidateImage = isShiny ? selected.home_shiny_image_url || selected.shiny_image_url : selected.home_image_url || selected.image_url;
    let imageUrl = fallbackImage;
    try { const parsed = new URL(candidateImage || fallbackImage); if (parsed.protocol === "https:") imageUrl = parsed.href; } catch { /* use the safe default artwork */ }
    if (shareImageMatch) {
      try {
        const imageResponse = await fetch(imageUrl, { cf: { image: { width: 800, height: 400, fit: "pad", background: "#f5f6f8", format: "png" } } });
        if (!imageResponse.ok) return new Response("공유 미리보기 이미지를 만들지 못했습니다.", { status: 502, headers: { "Cache-Control": "public, max-age=300" } });
        return new Response(imageResponse.body, { status: 200, headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=86400, s-maxage=604800", "X-Content-Type-Options": "nosniff" } });
      } catch {
        return new Response("공유 미리보기 이미지를 만들지 못했습니다.", { status: 502, headers: { "Cache-Control": "public, max-age=300" } });
      }
    }
    const number = String(selected.national_number || "").padStart(4, "0");
    const types = [selected.type1, selected.type2].filter(Boolean).join(" · ");
    const copy = [selected.description, `No. ${number}`, selected.form_name, types ? `${types} 타입` : ""].filter(Boolean).join(" · ");
    const title = `${selected.korean_name} (${selected.english_name}) | POKÉDEX포켓몬고`;
    const cacheVersion = encodeURIComponent(url.searchParams.get("v") || "3");
    const versionQuery = `v=${cacheVersion}`;
    const shinyQuery = isShiny ? `shiny=1&${versionQuery}` : versionQuery;
    const shareUrl = `${url.origin}${url.pathname}?${shinyQuery}`;
    const shareImageUrl = `${url.origin}${url.pathname}/og-image?${shinyQuery}`;
    const detailUrl = `${String(env.SITE_ORIGIN || "https://pokedex-pokemon-go.pages.dev").replace(/\/$/, "")}/?pokemon_id=${encodeURIComponent(selected.id)}#dex`;
    const safe = escapeHtml;
    return html(200, `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#e53935"><title>${safe(title)}</title><meta name="description" content="${safe(copy)}"><link rel="icon" href="${safe(imageUrl)}"><link rel="image_src" href="${safe(imageUrl)}"><link rel="canonical" href="${safe(shareUrl)}"><meta property="og:type" content="website"><meta property="og:locale" content="ko_KR"><meta property="og:site_name" content="POKÉDEX포켓몬고"><meta property="og:title" content="${safe(title)}"><meta property="og:description" content="${safe(copy)}"><meta property="og:url" content="${safe(shareUrl)}"><meta property="og:image" content="${safe(shareImageUrl)}"><meta property="og:image:secure_url" content="${safe(shareImageUrl)}"><meta property="og:image:alt" content="${safe(selected.korean_name)}${isShiny ? " 색이 다른 모습" : " 3D 이미지"}"><meta property="og:image:type" content="image/png"><meta property="og:image:width" content="800"><meta property="og:image:height" content="400"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${safe(title)}"><meta name="twitter:description" content="${safe(copy)}"><meta name="twitter:image" content="${safe(shareImageUrl)}"><meta name="twitter:image:alt" content="${safe(selected.korean_name)}${isShiny ? " 색이 다른 모습" : " 3D 이미지"}"><style>*{box-sizing:border-box}body{margin:0;background:#f5f6f8;color:#22252e;font-family:system-ui,-apple-system,"Malgun Gothic",sans-serif}.top{height:72px;background:#fff;border-bottom:1px solid #e5e8ee;display:flex;align-items:center;gap:12px;padding:0 max(20px,calc((100vw - 980px)/2))}.mark{width:42px;height:42px;border-radius:14px;background:#e53935;color:#fff;display:grid;place-items:center;font-size:24px;font-weight:950}.brand{font-weight:950;letter-spacing:-.04em}.brand small{display:block;color:#848b98;font-size:11px;letter-spacing:.08em}.wrap{width:min(880px,calc(100% - 32px));margin:48px auto}.eyebrow{color:#e53935;font-size:12px;font-weight:900;letter-spacing:.22em}.card{display:grid;grid-template-columns:minmax(220px,340px) 1fr;gap:36px;align-items:center;padding:34px;background:#fff;border:1px solid #e5e8ee;border-radius:24px;box-shadow:0 20px 60px #1519230c}.art{min-height:300px;border-radius:20px;background:linear-gradient(145deg,#f8f9fb,#edf1f6);display:grid;place-items:center}.art img{width:min(100%,300px);height:300px;object-fit:contain}.number{color:#9aa1ac;font-size:13px;font-weight:900}.name{margin:8px 0 5px;font-size:clamp(30px,6vw,46px);letter-spacing:-.06em}.english{margin:0;color:#737c8b;font-size:15px;text-transform:capitalize}.chips{display:flex;gap:8px;flex-wrap:wrap;margin:20px 0}.chip{border-radius:999px;background:#f1f2f5;padding:7px 12px;color:#4f5867;font-size:12px;font-weight:800}.copy{color:#606978;line-height:1.7}.button{display:inline-flex;margin-top:14px;align-items:center;justify-content:center;padding:12px 18px;border-radius:10px;background:#e53935;color:#fff;text-decoration:none;font-weight:900}.footer{margin-top:24px;color:#9aa1ac;font-size:12px;text-align:center}@media(max-width:640px){.wrap{margin:24px auto}.card{grid-template-columns:1fr;gap:20px;padding:18px}.art{min-height:235px}.art img{height:235px}}</style></head><body><header class="top"><span class="mark">P</span><span class="brand">POKÉDEX<small>포켓몬고</small></span></header><main class="wrap"><p class="eyebrow">NATIONAL & FORMS</p><article class="card"><div class="art"><img src="${safe(imageUrl)}" alt="${safe(selected.korean_name)}${isShiny ? " 색이 다른 모습" : " 3D 이미지"}"></div><div><p class="number">NATIONAL DEX · No. ${safe(number)}</p><h1 class="name">${safe(selected.korean_name)}</h1><p class="english">${safe(selected.english_name)}</p><div class="chips">${[selected.form_name, ...[selected.type1, selected.type2].filter(Boolean), selected.rarity_category].filter(Boolean).map(value => `<span class="chip">${safe(value)}</span>`).join("")}</div><p class="copy">${safe(selected.description || `${selected.korean_name}의 도감 정보를 확인해 보세요.`)}</p><a class="button" href="${safe(detailUrl)}">도감에서 자세히 보기 →</a></div></article><p class="footer">POKÉDEX포켓몬고 · 포켓몬 도감</p></main></body></html>`);
  }
  if (path === "/api/pokemon" && url.searchParams.has("include_forms")) return respond({ items: published });
  if (path === "/api/pokemon/go-stats" && url.searchParams.get("format") === "snapshot") {
    const stats = await read(env, COLLECTIONS["go-stats"]); const index = new Map(published.map(item => [Number(item.id), item]));
    return respond({ items: stats.filter(row => index.has(Number(row.pokemon_id))).map(row => ({ ...row, ...index.get(Number(row.pokemon_id)) })) });
  }
  if (path === "/api/public/go-data" && url.searchParams.get("v") === "1") {
    const [stats, learnsets, moves, recommendations] = await Promise.all(["go-stats", "go-learnsets", "go-moves", "go-recommendations"].map(name => read(env, COLLECTIONS[name])));
    return respond({ pokemon_go_stats: stats, pokemon_go_learnsets: learnsets, pokemon_go_moves: moves, pokemon_go_recommendations: recommendations });
  }
  if (path === "/api/public/extras" && url.searchParams.get("v") === "1") {
    const [forms, costumes, transformations, descriptions] = await Promise.all(["forms", "costumes", "transformations", "descriptions"].map(name => read(env, COLLECTIONS[name])));
    return respond({ pokemon_forms: forms, pokemon_costumes: costumes, pokemon_transformations: transformations, pokemon_descriptions: descriptions });
  }
  if (path === "/api/public/pokemon-detail") {
    const id = Number(url.searchParams.get("pokemon_id") || 0); const selected = published.find(item => Number(item.id) === id);
    if (!selected) return json({ error: "포켓몬을 찾을 수 없습니다." }, 404, cors);
    const speciesForms = published.filter(item => Number(item.national_number) === Number(selected.national_number));
    const base = speciesForms.find(item => Number(item.is_base_form) === 1) || speciesForms.find(item => item.form_name === "기본폼");
    const related = new Set([selected.id, base?.id].filter(Boolean).map(Number));
    const extrasRelated = new Set([selected.id, base?.id].filter(Boolean).map(Number));
    const [stats, learnsets, moves, recommendations, mainMoves, mainLearnsetRows, forms, costumes, transformations, descriptions] = await Promise.all([
      read(env, COLLECTIONS["go-stats"]), read(env, COLLECTIONS["go-learnsets"]), read(env, COLLECTIONS["go-moves"]), read(env, COLLECTIONS["go-recommendations"]), read(env, COLLECTIONS["main-moves"]),
      Promise.all([...related].map(pokemonId => mainRows(env, pokemonId))).then(groups => groups.flat()),
      read(env, COLLECTIONS.forms), read(env, COLLECTIONS.costumes), read(env, COLLECTIONS.transformations), read(env, COLLECTIONS.descriptions)
    ]);
    const moveIndex = new Map(moves.map(item => [Number(item.id), item])); const mainMoveIndex = new Map(mainMoves.map(item => [Number(item.id), item]));
    const goMoveMap = new Map();
    const speciesIds = new Set(speciesForms.map(item => Number(item.id)));
    const isFormTypedMove = move => /^(멀티어택|multi-attack|심판의뭉치|judgment)/i.test(String(move?.name_ko || move?.name_en || ""));
    const relevantLearnsets = learnsets.filter(row => {
      const move = moveIndex.get(Number(row.move_id));
      if (isFormTypedMove(move)) return speciesIds.has(Number(row.pokemon_id)) && String(move?.move_type || "") === String(selected.type1 || "") && (String(row.form_name || "") === String(selected.form_name || "") || (row.form_name === "노말타입" && selected.form_name === "기본폼" && selected.type1 === "노말"));
      return related.has(Number(row.pokemon_id));
    });
    for (const row of relevantLearnsets) {
      const move = moveIndex.get(Number(row.move_id)); if (!move) continue;
      const key = `${move.name_ko || move.name_en}:${row.move_slot}`;
      const prior = goMoveMap.get(key);
      if (!prior || Number(row.pokemon_id) === id) goMoveMap.set(key, { ...move, pokemon_id: row.pokemon_id, form_name: row.form_name, move_slot: row.move_slot, is_legacy: row.is_legacy });
    }
    const goMoves = [...goMoveMap.values()].sort((a,b)=>(Number(a.pokemon_id)===id?-1:1)-(Number(b.pokemon_id)===id?-1:1)||String(a.move_slot).localeCompare(String(b.move_slot))||String(a.name_ko).localeCompare(String(b.name_ko),"ko"));
    const recs = recommendations.filter(row => Number(row.pokemon_id)===id&&row.battle_mode==="raid").map(row=>{const move=moveIndex.get(Number(row.move_id));return move?{...row,name_ko:move.name_ko,name_en:move.name_en,move_type:move.move_type,category:move.category,power:move.power,energy:move.energy}:null;}).filter(Boolean);
    const mainMoveMap = new Map();
    for (const row of mainLearnsetRows) {
      const move = mainMoveIndex.get(Number(row.move_id)); if (!move) continue;
      const key = `${row.move_id}:${row.generation}`;
      if (!mainMoveMap.has(key)) mainMoveMap.set(key, { name_ko: move.name_ko || "", name_en: move.name_en || "", generation: row.generation });
    }
    const extrasFilter = rows => rows.filter(row=>extrasRelated.has(Number(row.pokemon_id)));
     return respond({pokemon:selected,go_stats:stats.filter(row=>related.has(Number(row.pokemon_id))),go_moves:goMoves,go_recommendations:recs,main_moves:[...mainMoveMap.values()],forms:extrasFilter(forms).filter(row=>Number(row.is_published)===1),costumes:extrasFilter(costumes).filter(row=>Number(row.is_published)===1),transformations:extrasFilter(transformations).filter(row=>Number(row.is_published)===1),descriptions:extrasFilter(descriptions)});
  }
  return null;
}
