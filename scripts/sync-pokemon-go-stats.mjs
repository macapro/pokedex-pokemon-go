import { readFile, writeFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const urls = {
  pokemon: "https://pokedex-pokemon-go.gaiogaang16.workers.dev/api/pokemon?include_forms=1",
  goData: "https://pokedex-pokemon-go.gaiogaang16.workers.dev/api/public/go-data?v=1",
  stats: "https://pogoapi.net/api/v1/pokemon_stats.json",
  pokedex: "https://pokemon-go-api.github.io/pokemon-go-api/api/pokedex.json"
};

async function json(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`데이터를 불러오지 못했습니다 (${response.status}): ${url}`);
  return response.json();
}
const normalize = value => String(value ?? "").toLocaleLowerCase().replace(/[^a-z0-9가-힣]/g, "");
const [pokemonResponse, sourceStats, sourcePokedex, currentData] = await Promise.all([
  json(urls.pokemon), json(urls.stats), json(urls.pokedex),
  readFile(new URL("public/data/details-go.json", root), "utf8").then(JSON.parse)
]);
const pokemon = pokemonResponse.items || pokemonResponse;
const localPokemon = JSON.parse(await readFile(new URL("public/data/pokemon.json", root), "utf8")).items;
const databasePokemonIds = new Set(localPokemon.map(row => Number(row.id)).filter(id => id > 0 && id < 1_000_000));
const pokemonById = new Map(pokemon.map(row => [Number(row.id), row]));
const currentKvStats = (await json(urls.goData)).pokemon_go_stats || [];
const previousRows = currentData.pokemon_go_stats || [];
const previousById = new Map(previousRows.map(row => [Number(row.pokemon_id), row]));
const speciesBase = new Map(pokemon.filter(row => Number(row.is_base_form) === 1).map(row => [Number(row.national_number), row]));
const statsByForm = new Map(sourceStats.map(row => [`${row.pokemon_id}|${normalize(row.form)}`, row]));
const dexByNumber = new Map(sourcePokedex.map(row => [Number(row.dexNr), row]));
const megaStats = new Map();
for (const species of sourcePokedex) {
  for (const form of Object.values(species.megaEvolutions || {})) {
    megaStats.set(`${species.dexNr}|${normalize(form.names?.Korean)}`, form.stats);
  }
}
const formAliases = new Map([
  ["galar", "galarianstandard"], ["galarzen", "galarianzen"],
  ["hisui", "hisuian"], ["paldea", "paldean"],
  ["duskmanenecrozma", "duskmane"], ["dawnwingsnecrozma", "dawnwings"],
  ["ultranecrozma", "ultra"], ["zygarde10", "tenpercent"], ["zygardecomplete", "complete"]
]);
// Basculegion is absent from the current public JSON feed; use its GO Game Master stats from Serebii.
// https://www.serebii.net/pokemongo/pokemon/902.shtml
const supplementalGoStats = new Map([[902, { base_attack: 217, base_defense: 144, base_stamina: 260, form: "Normal", buddy_distance: 1 }]]);
const cpm = 0.8403;
const generated = [];
const exactSourceIds = new Set();
const counts = { exact: 0, fallback: 0, unavailable: 0 };

for (const item of pokemon) {
  const id = Number(item.id);
  const dex = Number(item.national_number);
  const baseItem = speciesBase.get(dex);
  let source = null;
  const isMega = (item.form_categories || []).includes("mega") || /원시|메가/.test(item.form_name || "");

  if (isMega) {
    const sourceMega = megaStats.get(`${dex}|${normalize(item.korean_name)}`);
    if (sourceMega) source = { base_attack: sourceMega.attack, base_defense: sourceMega.defense, base_stamina: sourceMega.stamina, form: "Mega/Primal" };
  } else {
    let form = "normal";
    if (Number(item.is_base_form) !== 1) {
      let suffix = normalize(item.slug);
      const baseSlug = normalize(baseItem?.slug);
      if (baseSlug && suffix.startsWith(baseSlug)) suffix = suffix.slice(baseSlug.length);
      suffix = formAliases.get(suffix) || suffix || "normal";
      form = suffix;
    }
    source = statsByForm.get(`${dex}|${form}`) || null;
    if (!source && Number(item.is_base_form) === 1 && dex === 718) {
      source = statsByForm.get(`${dex}|fiftypercent`) || null;
    }
    if (!source && Number(item.is_base_form) === 1) source = supplementalGoStats.get(dex) || null;
  }

  let statValues;
  let sourceForm = "official";
  if (source) {
    statValues = {
      attack: Number(source.base_attack),
      defense: Number(source.base_defense),
      stamina: Number(source.base_stamina)
    };
    exactSourceIds.add(id);
    counts.exact++;
  } else if (baseItem && Number(item.is_base_form) !== 1) {
    const baseRow = previousById.get(Number(baseItem.id));
    if (baseRow && [baseRow.attack, baseRow.defense, baseRow.stamina].every(value => Number.isFinite(Number(value)))) {
      statValues = { attack: Number(baseRow.attack), defense: Number(baseRow.defense), stamina: Number(baseRow.stamina) };
      sourceForm = "base-fallback";
      counts.fallback++;
    }
  }
  if (!statValues) {
    const old = previousById.get(id);
    if (old && [old.attack, old.defense, old.stamina].every(value => Number.isFinite(Number(value)))) {
      statValues = { attack: Number(old.attack), defense: Number(old.defense), stamina: Number(old.stamina) };
      sourceForm = "saved-existing";
    }
  }
  if (!statValues) {
    counts.unavailable++;
    continue;
  }

  const baseRow = baseItem ? previousById.get(Number(baseItem.id)) : null;
  const maxCp = Math.floor((statValues.attack + 15) * Math.sqrt(statValues.defense + 15) * Math.sqrt(statValues.stamina + 15) * cpm ** 2 / 10);
  const row = {
    pokemon_id: id,
    attack: statValues.attack,
    defense: statValues.defense,
    stamina: statValues.stamina,
    max_cp: maxCp,
    max_hp: Math.floor((statValues.stamina + 15) * cpm),
    buddy_distance: Number(baseRow?.buddy_distance ?? previousById.get(id)?.buddy_distance ?? source?.buddy_distance ?? 0)
  };
  generated.push(row);
}

currentData.pokemon_go_stats = generated.sort((a, b) => a.pokemon_id - b.pokemon_id);
await writeFile(new URL("public/data/details-go.json", root), `${JSON.stringify(currentData)}\n`, "utf8");
await writeFile(new URL("public/data/pokemon.json", root), `${JSON.stringify({ items: pokemon })}\n`, "utf8");
const sharedStats = new Map(currentKvStats.map(row => [Number(row.pokemon_id), row]));
for (const row of generated) {
  const previous = sharedStats.get(row.pokemon_id) || {};
  const repairIncompleteOfficialStats = exactSourceIds.has(row.pokemon_id) && ["attack", "defense", "stamina"].some(field => previous[field] == null);
  sharedStats.set(row.pokemon_id, {
    ...row,
    ...Object.fromEntries(["attack", "defense", "stamina", "max_cp", "max_hp", "buddy_distance"].map(field => [field, repairIncompleteOfficialStats ? row[field] : previous[field] ?? row[field]])),
    pokemon_id: row.pokemon_id
  });
}
const updatedKvStats = [...sharedStats.values()].sort((a, b) => Number(a.pokemon_id) - Number(b.pokemon_id));
await writeFile(new URL(".taskdata/updated-kv-stats.json", root), JSON.stringify(updatedKvStats), "utf8");
const sql = [
  "-- Pokémon GO base stats for published Pokémon and forms.",
  "-- Base rows retain non-null values; all physical form rows sync to their GO form or base fallback.",
  ...generated.filter(row => databasePokemonIds.has(row.pokemon_id)).map(row => {
    const isNonBaseForm = Number(pokemonById.get(row.pokemon_id)?.is_base_form) !== 1;
    const repair = isNonBaseForm
      ? "1"
      : exactSourceIds.has(row.pokemon_id)
        ? `pokemon_go_stats.attack IS NULL OR pokemon_go_stats.defense IS NULL OR pokemon_go_stats.stamina IS NULL`
        : "0";
    const update = field => `CASE WHEN (${repair}) THEN excluded.${field} ELSE COALESCE(pokemon_go_stats.${field}, excluded.${field}) END`;
    return `INSERT INTO pokemon_go_stats (pokemon_id, attack, defense, stamina, max_cp, max_hp, buddy_distance) VALUES (${row.pokemon_id}, ${row.attack}, ${row.defense}, ${row.stamina}, ${row.max_cp}, ${row.max_hp}, ${row.buddy_distance}) ON CONFLICT(pokemon_id) DO UPDATE SET attack=${update("attack")}, defense=${update("defense")}, stamina=${update("stamina")}, max_cp=${update("max_cp")}, max_hp=${update("max_hp")}, buddy_distance=${update("buddy_distance")};`;
  }),
].join("\n");
await writeFile(new URL(".taskdata/pokemon-go-stats.sql", root), `${sql}\n`, "utf8");
console.log(JSON.stringify({ publishedPokemon: pokemon.length, statsRows: generated.length, kvStatsRows: updatedKvStats.length, databaseRows: generated.filter(row => databasePokemonIds.has(row.pokemon_id)).length, ...counts, examples: generated.filter(row => [37, 1028, 1037, 1103, 1104].includes(row.pokemon_id)) }, null, 2));
