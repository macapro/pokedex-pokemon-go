export function shouldImportGoLearnsetForm(pokemon, sourceForm) {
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

export function uniqueMoveNames(names) {
  const unique = new Map();
  for (const name of names) {
    const key = String(name || "").trim().toLowerCase();
    if (key && !unique.has(key)) unique.set(key, String(name).trim());
  }
  return [...unique.values()];
}

export const VIVILLON_GO_MOVES = new Set([
  "struggle bug", "gust", "bug buzz", "aerial ace", "energy ball", "hurricane"
]);
