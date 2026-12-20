import { readFile, writeFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const pokemon = JSON.parse(await readFile(new URL("public/data/pokemon.json", root), "utf8")).items;
const details = JSON.parse(await readFile(new URL("public/data/details-go.json", root), "utf8"));
const stats = new Map((details.pokemon_go_stats || []).map(row => [Number(row.pokemon_id), row]));
const cpm = 0.8403;

// Mega stats from Serebii's Pokémon GO mega evolution reference; values are GO ATK/DEF/STA.
const megaByDex = new Map(Object.entries({
  3: [241,246,190], 121: [303,229,155], 150: [412,222,235],
  154: [276,232,190], 160: [304,227,198], 358: [244,228,181],
  359: [332,138,163], 445: [321,196,239], 448: [359,161,172],
  485: [331,252,209], 491: [325,265,172], 500: [287,194,242],
  530: [322,184,242], 545: [257,254,155], 560: [238,266,163],
  604: [291,175,198], 623: [284,202,205], 653: [331,235,181],
  668: [273,198,200], 670: [309,264,179], 678: [288,201,179],
  689: [268,248,176], 691: [236,265,163], 701: [280,212,186],
  718: [366,163,389], 740: [266,213,219], 768: [260,287,181],
  780: [278,210,186], 801: [342,239,190], 807: [361,180,204],
  952: [276,170,163], 970: [300,214,195], 978: [262,232,169],
  998: [341,227,251]
}).map(([dex, values]) => [Number(dex), values]));

const baseByDex = new Map(pokemon.filter(row => Number(row.is_base_form) === 1).map(row => [Number(row.national_number), row]));
const changed = [];
for (const item of pokemon) {
  const id = Number(item.id);
  const dex = Number(item.national_number);
  let value = null;
  if ((item.form_categories || []).includes("mega") || /메가|원시/.test(item.form_name || "")) {
    const mega = megaByDex.get(dex);
    if (mega) {
      if (dex === 150 && /Y/i.test(item.slug)) value = [426,229,235];
      else if (dex === 150 && /X/i.test(item.slug)) value = [412,222,235];
      else value = mega;
    }
  }
  if (!value && dex === 493 && Number(item.is_base_form) !== 1) {
    const base = stats.get(Number(baseByDex.get(dex)?.id));
    if (base) value = [Number(base.attack), Number(base.defense), Number(base.stamina)];
  }
  if (!value) continue;
  const [attack, defense, stamina] = value;
  const next = {
    pokemon_id: id, attack, defense, stamina,
    max_cp: Math.floor((attack + 15) * Math.sqrt(defense + 15) * Math.sqrt(stamina + 15) * cpm ** 2 / 10),
    max_hp: Math.floor((stamina + 15) * cpm),
    buddy_distance: Number(stats.get(id)?.buddy_distance ?? stats.get(Number(baseByDex.get(dex)?.id))?.buddy_distance ?? 0)
  };
  stats.set(id, next);
  changed.push(next);
}

details.pokemon_go_stats = [...stats.values()].sort((a, b) => Number(a.pokemon_id) - Number(b.pokemon_id));
await writeFile(new URL("public/data/details-go.json", root), `${JSON.stringify(details)}\n`, "utf8");

const sql = [
  "-- Correct Pokémon GO stats for published Mega/Primal forms and Arceus type forms.",
  ...changed.map(row =>
    `INSERT INTO pokemon_go_stats (pokemon_id, attack, defense, stamina, max_cp, max_hp, buddy_distance) VALUES (${row.pokemon_id}, ${row.attack}, ${row.defense}, ${row.stamina}, ${row.max_cp}, ${row.max_hp}, ${row.buddy_distance}) ON CONFLICT(pokemon_id) DO UPDATE SET attack=excluded.attack, defense=excluded.defense, stamina=excluded.stamina, max_cp=excluded.max_cp, max_hp=excluded.max_hp;`
  )
];
await writeFile(new URL("worker/migrations/0009_correct_go_stats.sql", root), `${sql.join("\n")}\n`, "utf8");
console.log(JSON.stringify({ totalPokemon: pokemon.length, totalStats: details.pokemon_go_stats.length, correctedRows: changed.length, arceusForms: changed.filter(row => Number(pokemon.find(item => Number(item.id) === row.pokemon_id)?.national_number) === 493).length, megaRows: changed.filter(row => Number(pokemon.find(item => Number(item.id) === row.pokemon_id)?.national_number) !== 493).length }, null, 2));
