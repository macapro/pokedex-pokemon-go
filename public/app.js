// 배포 후 본인의 Cloudflare Worker 주소로 바꾸세요.
const API_BASE = "https://pokedex-pokemon-go.gaiogaang16.workers.dev";
const $ = (id) => document.getElementById(id);
const dialog = $("adminDialog");
let adminItems = [];
let adminGoStats = [];
let publishedPokemonIndexPromise;
let adminDataLoaded = false;
let adminLoadPromise = null;

function api(path, options = {}) {
  return fetch(API_BASE + path, {
    ...options,
    credentials: "include",
    headers: { "Content-Type": "application/json", ...(options.headers || {}) }
  }).then(async r => {
    const data = await r.json().catch(() => ({}));
   if (!r.ok) {
  throw new Error(
    data.detail
      ? `${data.error}: ${data.detail}`
      : data.error || `요청 실패 (${r.status})`
  );
}
    return data;
  });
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
  "mega_evolution": "메가진화",
  "메가진화": "메가진화",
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
  "Hero": "영웅폼",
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
  "Archipelago": "군도의모양",
  "Continental": "대륙의모양",
  "Elegant": "우아한모양",
  "Fancy": "팬시한모양",
  "Garden": "정원의모양",
  "High_plains": "황야의모양",
  "Icy_snow": "빙설의모양",
  "Jungle": "정글의모양",
  "Marine": "마린의모양",
  "Meadow": "화원의모양",
  " Modern": "모던의모양",
  "Monsoon": "스콜의모양",
  "Ocean": "오션의모양",
  "Polar": "설국의모양",
  "River": "대하의모양",
  "Sandstorm": "사진의모양",
  "Savanna": "사바나의모양",
  "Sun": "태양의모양",
  "Tundra": "설원의모양",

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

window.formNameKo = formNameKo;


function card(p) {
  const image = p.image_url
    ? `<img src="${esc(p.image_url)}" alt="${esc(p.korean_name)}" loading="lazy" onerror="this.remove()">`
    : "";

  const zygardeMatch = Number(p.national_number) === 718
    ? p.korean_name.match(/^지가르데\((.+)\)$/)
    : null;
  const zygardeFormLabel = zygardeMatch
    ? ({"10%": "10%폼", "50%": "50%폼", "퍼펙트폼": "퍼펙트폼"}[zygardeMatch[1]] || zygardeMatch[1])
    : "";
  const displayName = zygardeMatch ? "지가르데" : p.korean_name;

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
        <span class="placeholder" ${p.image_url ? "hidden" : ""}>?</span>
      </div>
      <div class="poke-number">
        No. ${String(p.national_number).padStart(4,"0")}
      </div>
      <h3>
        ${esc(displayName)}
        ${zygardeFormLabel ? `<small>${esc(zygardeFormLabel)}</small>` : ""}
      </h3>
      <div class="tags">${types}</div>
    </article>
  `;
}
async function getPublishedPokemonIndex() {
  if (!publishedPokemonIndexPromise) {
    publishedPokemonIndexPromise = api("/api/pokemon")
      .then(data => data.items || [])
      .catch(error => {
        publishedPokemonIndexPromise = null;
        throw error;
      });
  }
  return publishedPokemonIndexPromise;
}
// 포켓몬 상세 정보 불러오기
async function openPokemonDetail(id) {
  const detailDialog = $("pokemonDetailDialog");
  const detailContent = $("detailContent");

  detailDialog.showModal();
  $("detailTitle").textContent = "포켓몬 정보";
   
  detailContent.innerHTML = `<div class="detail-loading">정보를 불러오는 중입니다...</div>`;

  try {
    const data = await api(`/api/pokemon/detail?id=${encodeURIComponent(id)}`);
    const p = data.pokemon;
    let stats = data.go_stats?.[0];
    if (!stats && ["거다이맥스", "다이맥스"].includes(p.form_name)) {
      try {
        const basePokemon = (await getPublishedPokemonIndex()).find(item =>
          Number(item.national_number) === Number(p.national_number) && item.form_name === "기본폼"
        );
        if (basePokemon) {
          const baseDetail = await api(`/api/pokemon/detail?id=${encodeURIComponent(basePokemon.id)}`);
          stats = baseDetail.go_stats?.[0];
        }
      } catch (error) {
        // Keep the rest of the Pokémon detail visible if fallback stats cannot be loaded.
      }
    }

    $("detailTitle").textContent = p.korean_name;

    const image = p.image_url || p.shiny_image_url
      ? `<div class="detail-image-panel"><img id="detailPokemonImage" src="${esc(p.image_url || p.shiny_image_url)}" alt="${esc(p.korean_name)}"><div class="detail-image-actions"><button type="button" class="outline" id="normalImageButton" ${p.image_url ? "" : "disabled"}>기본색</button>${p.shiny_image_url ? `<button type="button" class="outline" id="shinyImageButton">색이 다른 모습</button>` : ""}</div></div>`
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
  const moves = [...new Map(
    (data.go_moves || [])
      .filter(m => {
        const value = String(m.move_slot || "").trim();

        if (slot === "노말") {
          return normalizeGoMoveCategory(value) === "노말";
        }

        if (slot === "스페셜") {
          return normalizeGoMoveCategory(value) === "스페셜";
        }

        if (slot === "거다이기술" || slot === "Z기술") {
          return normalizeGoMoveCategory(value) === slot;
        }

        return false;
      })
      .map(m => [m.name_ko || m.name_en, m])
  ).values()];

  return section(title, moves, m =>
    item(
      m.name_ko || m.name_en,
      `${m.move_type || "-"} · 위력 ${m.power ?? "-"} · 에너지 ${m.energy ?? "-"}${m.is_legacy ? " · 레거시" : ""}`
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
          ${info("폼", p.form_name)}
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

${section("레이드 추천 노말기술",
    (data.go_recommendations || []).filter(m =>
    m.move_slot === "FAST"
  ),
  m => item(
    m.name_ko || m.name_en,
    `${m.move_type || "-"} · 위력 ${m.power ?? "-"} · 에너지 ${m.energy ?? "-"}`
  )
)}
${section("레이드 추천 스페셜기술",
  (data.go_recommendations || []).filter(m =>
    m.move_slot === "CHARGED"
  ),
  m => item(
    m.name_ko || m.name_en,
    `${m.move_type || "-"} · 위력 ${m.power ?? "-"} · 에너지 ${m.energy ?? "-"}`
  )
)}
${section("레이드 추천 거다이기술",
  (data.go_recommendations || []).filter(m => m.move_slot === "GMAX"),
  m => item(m.name_ko || m.name_en,
    `${m.move_type || "-"} · 위력 ${m.power ?? "-"} · 에너지 ${m.energy ?? "-"}`)
)}
${section("레이드 추천 Z기술",
  (data.go_recommendations || []).filter(m => m.move_slot === "Z"),
  m => item(m.name_ko || m.name_en,
    `${m.move_type || "-"} · 위력 ${m.power ?? "-"} · 에너지 ${m.energy ?? "-"}`)
)}
${goMoveSection("노말기술", "노말")}

${goMoveSection("스페셜기술", "스페셜")}
${goMoveSection("거다이기술", "거다이기술")}
${goMoveSection("Z기술", "Z기술")}
${(() => {
  const moveMap = new Map();

  (data.main_moves || []).forEach(m => {
    const name = m.name_ko || m.name_en;
    if (!name) return;

    if (!moveMap.has(name)) {
      moveMap.set(name, {
        name,
        generations: new Set()
      });
    }

    if (m.generation) {
      moveMap.get(name).generations.add(m.generation);
    }
  });

  const moves = [...moveMap.values()].sort((a, b) =>
    a.name.localeCompare(b.name, "ko")
  );

  return section(
    "본가 기술",
    moves,
    m => item(
      m.name,
      `(${[...m.generations]
        .sort((a, b) => a - b)
        .join(", ")}세대)`
    )
  );
})()}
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
    if (p.shiny_image_url) {
      const imageElement = $("detailPokemonImage");
      $("shinyImageButton").onclick = () => {
        imageElement.src = p.shiny_image_url;
        imageElement.alt = `${p.korean_name} 색이 다른 모습`;
      };
      if (p.image_url) {
        $("normalImageButton").onclick = () => {
          imageElement.src = p.image_url;
          imageElement.alt = p.korean_name;
        };
      }
    }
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
  const cardElement = e.target.closest("[data-pokemon-id]");
  if (!cardElement) return;

  openPokemonDetail(cardElement.dataset.pokemonId);
});

$("grid").addEventListener("keydown", e => {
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
  const category = $("categoryFilter").value;
  const generation = $("generationFilter").value;
  const formCategory = $("formFilter").value;
  try {
   const data = await api(
  `/api/pokemon?q=${encodeURIComponent(q)}&type=${encodeURIComponent(type)}&category=${encodeURIComponent(category)}&generation=${encodeURIComponent(generation)}&form_category=${encodeURIComponent(formCategory)}`
);
    $("count").textContent = `${data.items.length}개 항목`;
    const emptyMessage = formCategory === "costume"
      ? "등록된 공개 이벤트·코스튬 데이터가 없습니다."
      : "검색 결과가 없습니다. 공개된 도감 데이터가 아직 없을 수도 있습니다.";
    $("grid").innerHTML = data.items.length ? data.items.map(card).join("") : `<div class="empty">${emptyMessage}</div>`;
    document.querySelectorAll(".pokemon-art img").forEach(img => img.addEventListener("error", () => { img.parentElement.querySelector(".placeholder").hidden = false; }));
  } catch (e) {
    $("count").textContent = "연결 필요";
    $("grid").innerHTML = `<div class="empty">도감 API에 연결할 수 없습니다.<br>${esc(e.message)}<br><br>배포 후 public/app.js의 API_BASE를 Worker 주소로 설정하세요.</div>`;
  }
}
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
  $("editModeStatus").hidden = true;
  $("editModeStatus").textContent = "";
}
async function loadAdminGoStats() {
  const data = await api("/api/admin/go-stats");
  adminGoStats = data.items || [];
}
function fillForm(p) {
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
  $("goLearnsetPokemon").value = String(p.id);
  const stats = adminGoStats.find(item => Number(item.pokemon_id) === Number(p.id));
  $("goAttack").value = stats?.attack ?? "";
  $("goDefense").value = stats?.defense ?? "";
  $("goStamina").value = stats?.stamina ?? "";
  $("goMaxCp").value = stats?.max_cp ?? "";
  $("goMaxHp").value = stats?.max_hp ?? "";
  $("goBuddyDistance").value = stats?.buddy_distance ?? "";
  $("editModeStatus").textContent = `${p.korean_name} 수정 중 · 저장하기 전까지 도감 데이터는 변경되지 않습니다.`;
  $("editModeStatus").hidden = false;
  $("pokemonForm").scrollIntoView({behavior:"smooth",block:"start"});
}
async function loadAdmin(force = false) {
  if (adminDataLoaded && !force) return;
  if (adminLoadPromise) return adminLoadPromise;

  adminLoadPromise = (async () => {
    const data = await api("/api/admin/pokemon");
    adminItems = data.items;
    $("pokemonEditPicker").innerHTML = `<option value="">새 포켓몬 등록</option>` + adminItems.map(p =>
      `<option value="${p.id}" data-search="${esc(`${p.english_name || ""} ${p.slug || ""}`)}">No.${String(p.national_number).padStart(4,"0")} ${esc(p.korean_name)} · ${esc(p.gender_form || p.form_name || "기본폼")}</option>`
    ).join("");
    enhanceSearchableSelect("pokemonEditPicker", "포켓몬 이름 또는 도감 번호 검색");

    await Promise.all([loadAdminGoStats(), loadGoMoves()]);
    await Promise.all([loadRaidRecommendations(), loadGoLearnsets()]);

    $("adminListPicker").innerHTML = `<option value="">포켓몬 목록</option>` + adminItems.map(p =>
      `<option value="${p.id}" data-search="${esc(`${p.english_name || ""} ${p.slug || ""}`)}">No.${String(p.national_number).padStart(4,"0")} ${esc(p.korean_name)} · ${esc(p.form_name || "기본폼")}</option>`
    ).join("");
    enhanceSearchableSelect("adminListPicker", "포켓몬 이름 또는 도감 번호 검색");
    $("deleteSelectedPokemon").disabled = true;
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
  if (selected) fillForm(selected);
});
$("deleteSelectedPokemon").addEventListener("click", async () => {
  const id = $("adminListPicker").value;
  if (!id || !confirm("선택한 도감 항목을 삭제할까요?")) return;
  try { await api(`/api/admin/pokemon/${id}`, {method:"DELETE"}); clearForm(); await loadAdmin(true); await loadPublic(); }
  catch(e) { $("adminMessage").textContent=e.message; }
});
$("pokemonEditPicker").addEventListener("change", () => {
  const selected = adminItems.find(p => String(p.id) === $("pokemonEditPicker").value);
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
// GO 기술 구분값 통일
function normalizeGoMoveCategory(category) {
  const value = String(category || "").trim();

  if (["노말", "노말기술", "GO_FAST", "FAST"].includes(value)) {
    return "노말";
  }

  if (["스페셜", "스페셜기술", "GO_CHARGED", "CHARGED"].includes(value)) {
    return "스페셜";
  }

  if (["거다이기술", "거다이맥스"].includes(value) || ["GMAX", "MAX"].includes(value.toUpperCase())) {
    return "거다이기술";
  }

  if (value === "Z기술" || ["Z", "Z_MOVE", "Z-MOVE"].includes(value.toUpperCase())) {
    return "Z기술";
  }

  return value;
}
function goMoveListCategory(move) {
  if (String(move.name_ko || "").trim().startsWith("거다이")) {
    return "거다이기술";
  }
  if (/\(z\)\s*$/i.test(String(move.name_ko || "").trim())) {
    return "Z기술";
  }
  return normalizeGoMoveCategory(move.category);
}
function clearGoMoveForm() {
  $("goMoveEditId").value = "";
  $("goMoveSlot").value = "노말";
  $("goMoveNameKo").value = "";
  $("goMoveNameEn").value = "";
  $("goMoveType").value = "";
  $("goMovePower").value = "";
  $("goMoveEnergy").value = "";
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
            에너지 ${move.energy ?? "-"}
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
  renderList("거다이기술", "goMaxMoveList");
  renderList("Z기술", "goZMoveList");

  document.querySelectorAll("[data-go-move-edit]").forEach(button => {
    button.onclick = () => {
      const move = adminGoMoves.find(item =>
        item.id == button.dataset.goMoveEdit
      );

      if (!move) return;

      $("goMoveEditId").value = move.id;
      $("goMoveSlot").value = normalizeGoMoveCategory(move.category);
      $("goMoveNameKo").value = move.name_ko || "";
      $("goMoveNameEn").value = move.name_en || "";
      $("goMoveType").value = move.move_type || "";
      $("goMovePower").value = move.power ?? "";
      $("goMoveEnergy").value = move.energy ?? "";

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

        $("adminMessage").textContent = "기술을 삭제했습니다.";
        clearGoMoveForm();
        await loadGoMoves();
      } catch (error) {
        $("adminMessage").textContent = error.message;
      }
    };
  });
  $("goMoveCatalogSearch").dispatchEvent(new Event("input"));
}

$("goMoveCatalogSearch").addEventListener("input", () => {
  const query = $("goMoveCatalogSearch").value.trim().toLocaleLowerCase();
  let visibleMoves = 0;
  document.querySelectorAll("#goFastMoveList .admin-row, #goChargedMoveList .admin-row, #goMaxMoveList .admin-row, #goZMoveList .admin-row").forEach(row => {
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
    category: $("goMoveSlot").value,
    power: $("goMovePower").value === ""
      ? null : Number($("goMovePower").value),
    energy: $("goMoveEnergy").value === ""
      ? null : Number($("goMoveEnergy").value)
  };

  if (!move.name_ko || !move.name_en) {
    $("adminMessage").textContent =
      "한글 기술명과 영문 기술명을 입력해 주세요.";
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

    $("adminMessage").textContent =
      id ? "기술을 수정했습니다." : "기술을 등록했습니다.";

    clearGoMoveForm();
    await loadGoMoves();
  } catch (error) {
    $("adminMessage").textContent = error.message;
  }
});

// 입력 초기화
$("goMoveCancel").addEventListener("click", clearGoMoveForm);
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
    $("adminMessage").textContent = "레이드 추천 기술을 삭제했습니다.";
    clearRaidRecommendationForm();
    await loadRaidRecommendations();
  } catch (error) { $("adminMessage").textContent = error.message; }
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
    $("adminMessage").textContent =
      "포켓몬과 추천 기술을 선택해 주세요.";
    return;
  }

  if (
    !Number.isInteger(recommendation.recommendation_order) ||
    recommendation.recommendation_order < 1
  ) {
    $("adminMessage").textContent =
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

    $("adminMessage").textContent =
      id
        ? "레이드 추천 기술을 수정했습니다."
        : "레이드 추천 기술을 등록했습니다.";

    clearRaidRecommendationForm();
    await loadRaidRecommendations();
  } catch (error) {
    $("adminMessage").textContent = error.message;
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

function loadGoLearnsetPokemonOptions() {
  const selected = $("goLearnsetPokemon").value;

  $("goLearnsetPokemon").innerHTML =
    `<option value="">포켓몬 선택</option>` +
    adminItems.map(pokemon => `
      <option value="${pokemon.id}" data-search="${esc(`${pokemon.english_name || ""} ${pokemon.slug || ""}`)}">
        No.${String(pokemon.national_number).padStart(4, "0")}
        ${esc(pokemon.korean_name)} · ${esc(pokemon.form_name || "기본폼")}
      </option>
    `).join("");
  enhanceSearchableSelect("goLearnsetPokemon", "포켓몬 이름 또는 도감 번호 검색");

  if (adminItems.some(p => String(p.id) === selected)) {
    $("goLearnsetPokemon").value = selected;
  }
}

function loadGoLearnsetMoveOptions() {
  const slot = $("goLearnsetSlot").value;
  const category = normalizeGoMoveCategory(slot);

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
  loadGoLearnsetPokemonOptions();
  loadGoLearnsetMoveOptions();
  const data = await api("/api/admin/go-learnsets");

  adminGoLearnsets = data.items || [];
  const picker = $("goLearnsetListPicker");
  const previous = picker.value;
  picker.innerHTML = `<option value="">습득 기술을 선택하세요</option>` +
    adminGoLearnsets.map(item => `<option value="${item.id}" data-search="${esc(`${item.english_name || ""} ${item.move_name_en || ""}`)}">No.${String(item.national_number || "").padStart(4,"0")} ${esc(item.korean_name)} · ${esc(item.form_name || item.pokemon_form || "기본폼")} · ${esc(item.move_name_ko || "기술 정보 없음")}</option>`).join("");
  enhanceSearchableSelect("goLearnsetListPicker", "포켓몬 또는 기술 검색");
  if (adminGoLearnsets.some(item => String(item.id) === previous)) picker.value = previous;
  $("goLearnsetDelete").disabled = !picker.value;
}

function clearGoLearnsetEdit() {
  $("goLearnsetEditId").value = "";
  $("goLearnsetListPicker").value = "";
  $("goLearnsetDelete").disabled = true;
  $("goLearnsetCancel").hidden = true;
  $("goLearnsetSave").textContent = "습득 기술 등록";
  $("goLearnsetPokemon").disabled = false;
  $("goLearnsetForm").value = "기본폼";
  $("goLearnsetSlot").value = "노말기술";
  loadGoLearnsetMoveOptions();
  $("goLearnsetMove").disabled = false;
  $("goLearnsetMove").value = "";
  $("goLearnsetLegacy").checked = false;
}

$("goLearnsetListPicker").addEventListener("change", () => {
  const item = adminGoLearnsets.find(row => String(row.id) === $("goLearnsetListPicker").value);
  if (!item) { clearGoLearnsetEdit(); return; }
  $("goLearnsetEditId").value = item.id;
  $("goLearnsetPokemon").value = item.pokemon_id;
  $("goLearnsetPokemon").disabled = true;
  $("goLearnsetForm").value = item.form_name || item.pokemon_form || "기본폼";
  $("goLearnsetSlot").value = item.move_slot;
  loadGoLearnsetMoveOptions();
  $("goLearnsetMove").value = item.move_id;
  $("goLearnsetMove").disabled = true;
  $("goLearnsetLegacy").checked = !!item.is_legacy;
  $("goLearnsetSave").textContent = "습득 기술 수정";
  $("goLearnsetCancel").hidden = false;
  $("goLearnsetDelete").disabled = false;
});

$("goLearnsetCancel").addEventListener("click", clearGoLearnsetEdit);

$("goLearnsetDelete").addEventListener("click", async () => {
  const id = $("goLearnsetListPicker").value;
  if (!id || !confirm("선택한 습득 기술을 삭제할까요?")) return;
  try {
    await api(`/api/admin/go-learnsets/${id}`, {method:"DELETE"});
    $("adminMessage").textContent = "습득 기술을 삭제했습니다.";
    clearGoLearnsetEdit();
    await loadGoLearnsets();
  } catch (error) { $("adminMessage").textContent = error.message; }
});

// 포켓몬, 폼, 기술 구분 변경 시 목록 갱신
$("goLearnsetPokemon").addEventListener(
  "change",
  loadGoLearnsets
);

$("goLearnsetForm").addEventListener(
  "change",
  loadGoLearnsets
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
    $("adminMessage").textContent =
      "포켓몬과 기술을 선택해 주세요.";
    return;
  }

  try {
    const editId = $("goLearnsetEditId").value;
    await api(editId ? `/api/admin/go-learnsets/${editId}` : "/api/admin/go-learnsets", {
      method: editId ? "PUT" : "POST",
      body: JSON.stringify(learnset)
    });

    $("adminMessage").textContent = editId
      ? "포켓몬 습득 기술을 수정했습니다."
      : "포켓몬 습득 기술을 등록했습니다.";

    clearGoLearnsetEdit();
    $("goLearnsetMove").value = "";
    $("goLearnsetLegacy").checked = false;

    await loadGoLearnsets();
  } catch (error) {
    $("adminMessage").textContent = error.message;
  }
});

$("search").addEventListener("input", loadPublic);
$("typeFilter").addEventListener("change", loadPublic);
$("categoryFilter").addEventListener("change", loadPublic);
$("generationFilter").addEventListener("change", loadPublic);
$("formFilter").addEventListener("change", loadPublic);
$("adminOpen").onclick = async () => {
  dialog.showModal();
  try {
    const me = await api("/api/admin/me");
    $("loginPanel").hidden = me.authenticated;
    $("adminPanel").hidden = !me.authenticated;
    if (me.authenticated) await loadAdmin();
  } catch(e) { $("loginMessage").textContent = e.message; }
};
$("adminClose").onclick = () => dialog.close();
$("loginForm").onsubmit = async e => {
  e.preventDefault(); $("loginMessage").textContent = "로그인 확인 중…";
  try {
    await api("/api/admin/login", {method:"POST",body:JSON.stringify({password:$("adminPassword").value})});
    $("loginPanel").hidden=true; $("adminPanel").hidden=false; $("loginMessage").textContent="";
    $("adminPassword").value=""; await loadAdmin();
  } catch(err) { $("loginMessage").textContent=err.message; }
};
$("logout").onclick = async () => {
  await api("/api/admin/logout",{method:"POST"}); $("adminPanel").hidden=true; $("loginPanel").hidden=false;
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
$("pokemonForm").onsubmit = async e => {
  e.preventDefault();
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
  try {
    const id=$("editId").value;
    const result = await api(id ? `/api/admin/pokemon/${id}` : "/api/admin/pokemon", {method:id?"PUT":"POST",body:JSON.stringify(p)});
    const pokemonId = Number(id || result.id);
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
      await api("/api/admin/go-stats", {method:"POST",body:JSON.stringify(stats)});
    }
    $("adminMessage").textContent="저장했습니다.";
    clearForm(); await loadAdmin(true); await loadPublic();
  } catch(err) { $("adminMessage").textContent=err.message; }
};
loadPublic();
// ==========================================
// 본가 기술 및 포켓몬별 습득 기술 자동 수집
// ==========================================

const mainImportState = {
  running: false,
  paused: false,
  phase: "idle",
  generation: 1,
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

async function mainImportRetryFailed() {
  const s = mainImportState;

  if (s.running || !s.failedJobs.length) return;

  s.running = true;
  s.paused = false;

  const jobs = [...s.failedJobs];
  s.failedJobs = [];

  mainImportRender();

  try {
    for (const job of jobs) {
      await mainImportWaitIfPaused();

      try {
        // 개별 항목 실패는 기존 API의 배치 재수집으로 처리
        const result = await mainImportPost(
          job.path,
          job.body
        );

        if (result.failed?.length) {
          s.failedJobs.push({
            ...job,
            attempts: job.attempts + 1
          });
        } else {
          mainImportLog("실패 작업 재시도 성공");
        }
      } catch (error) {
        s.failedJobs.push({
          ...job,
          attempts: job.attempts + 1
        });

        mainImportLog(
          `재시도 실패: ${error.message}`
        );
      }

      await mainImportSleep(300);
      mainImportRender();
    }
  } finally {
    s.running = false;
    s.paused = false;
    mainImportRender();
  }
}


// ------------------------------------------
// 1단계: 본가 기술 수집
// ------------------------------------------

async function mainImportCollectMoves() {
  const s = mainImportState;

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

    s.moveOffset = result.next_offset;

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
  s.generation = gen;
 s.offset = 0;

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

  throw new Error(`${gen}세대 수집 중 실패가 발생했습니다.`);
}
    s.offset = result.next_offset;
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
    await mainImportCollectMoves();

    if (!s.running) return;

    for (let gen = 1; gen <= 9; gen++) {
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
        await mainImportRequest(job.path, job.body);
        mainImportLog("실패 작업 재시도 성공");
      } catch (error) {
        s.failedJobs.push(job);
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

async function goLearnsetImportRun() {
  const s = goLearnsetImportState;

  if (s.running) return;

  s.running = true;
  s.paused = false;
  goLearnsetImportRender();

  try {
    while (s.running) {
      await goLearnsetImportWait();

      const result = await api(
        "/api/admin/import/go-learnsets",
        {
          method: "POST",
          body: JSON.stringify({
            offset: s.offset,
            limit: 2
          })
        }
      );

      if (!result || result.ok !== true) {
        throw new Error(
          result?.error || "자동 수집 요청에 실패했습니다."
        );
      }

      s.offset = result.next_offset;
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

      if (result.fetched_pokemon < 2) {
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

    s.offset = 0;
    s.changes = 0;
    s.missingMoves.clear();
    s.log = [];

    goLearnsetImportLog("GO 기술 전체 자동 수집을 시작합니다.");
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
