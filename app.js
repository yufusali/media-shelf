const SUPABASE_URL = "https://gseinnfzgnvoimdfkgpx.supabase.co";
const SUPABASE_KEY = "sb_publishable_ZPjrQ8t6XJ3pqt-eQPf8yw_UrLcqyEp";
const CACHE_KEY = "media_shelf_v3";

function emptyData() {
  return { shows: [], movies: [], books: [], games: [] };
}

function loadCache() {
  try {
    const raw = JSON.parse(localStorage.getItem(CACHE_KEY));
    return { ...emptyData(), ...(raw || {}) };
  } catch {
    return emptyData();
  }
}

let state = loadCache();
let activeShelf = "shows";
let selectedId = null;
let currentUser = null;
let saveTimer = null;
let foundCovers = [];
let coverIndex = 0;

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function setStatus(msg) {
  const el = document.getElementById("syncStatus");
  if (el) el.textContent = msg;
}

function fallbackCover(title) {
  const safe = encodeURIComponent(String(title || "Media").slice(0, 22));
  return `https://placehold.co/400x600/141826/38bdf8?text=${safe}`;
}

function stripHtml(str) {
  return String(str || "").replace(/<[^>]*>/g, "").trim();
}

function persistLocal() {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(state));
  } catch {}
}

let sb = null;
try {
  if (window.supabase?.createClient) {
    sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
  } else {
    setStatus("Offline/local mode (Auth SDK missing)");
  }
} catch (err) {
  setStatus(`Auth init error: ${err.message}`);
}

function scheduleCloudSave() {
  persistLocal();
  if (!currentUser || !sb) return;
  clearTimeout(saveTimer);
  setStatus("Saving...");
  saveTimer = setTimeout(async () => {
    const { error } = await sb.from("user_shelves").upsert({
      user_id: currentUser.id,
      data: state,
      updated_at: new Date().toISOString()
    });
    setStatus(error ? `Sync error: ${error.message}` : "Synced");
  }, 400);
}

async function pullCloudState() {
  if (!currentUser || !sb) return;
  const { data, error } = await sb
    .from("user_shelves")
    .select("data")
    .eq("user_id", currentUser.id)
    .maybeSingle();

  if (error) {
    setStatus(`Load error: ${error.message}`);
  } else if (data?.data) {
    const d = data.data;
    state = {
      shows: [...(d.shows || []), ...(d.anime || []).map(x => ({ ...x, subtag: "Anime" }))],
      movies: d.movies || [],
      books: [...(d.books || []), ...(d.manga || []).map(x => ({ ...x, subtag: "Manga" }))],
      games: d.games || []
    };
    persistLocal();
    setStatus("Synced");
  }
  renderShelf();
}

async function fetchJsonSafe(url) {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

async function searchCoversOnline(title, category) {
  const q = encodeURIComponent(title.trim());
  if (!q) return [];
  const results = [];

  if (category === "anime" || category === "manga") {
    const jikan = await fetchJsonSafe(`https://api.jikan.moe/v4/${category}?q=${q}&limit=6`);
    for (const x of jikan?.data || []) {
      const url = x.images?.jpg?.large_image_url || x.images?.jpg?.image_url;
      if (url) results.push(url);
    }
  }
  if (category === "books" || category === "manga") {
    const ol = await fetchJsonSafe(`https://openlibrary.org/search.json?title=${q}&limit=8`);
    for (const d of ol?.docs || []) {
      if (d.cover_i) results.push(`https://covers.openlibrary.org/b/id/${d.cover_i}-L.jpg`);
    }
  }
  if (category === "shows" || category === "anime") {
    const tv = await fetchJsonSafe(`https://api.tvmaze.com/search/shows?q=${q}`);
    for (const x of tv || []) {
      const url = x.show?.image?.original || x.show?.image?.medium;
      if (url) results.push(url);
    }
  }
  if (category === "movies") {
    const itunes = await fetchJsonSafe(`https://itunes.apple.com/search?term=${q}&media=movie&limit=6`);
    for (const x of itunes?.results || []) {
      if (x.artworkUrl100) results.push(x.artworkUrl100.replace("100x100", "600x900"));
    }
  }
  if (category === "games") {
    const steam = await fetchJsonSafe(`https://store.steampowered.com/api/storesearch/?term=${q}&l=english&cc=US`);
    for (const item of steam?.items || []) {
      if (item.tiny_image) results.push(item.tiny_image);
    }
    const itunes = await fetchJsonSafe(`https://itunes.apple.com/search?term=${q}&media=software&entity=software&limit=6`);
    for (const x of itunes?.results || []) {
      const url = x.artworkUrl512 || x.artworkUrl100?.replace("100x100", "600x600");
      if (url) results.push(url);
    }
  }

  return [...new Set(results)];
}

async function fetchItemSpotlight(item, shelf) {
  const q = encodeURIComponent(item.title.trim());
  const isAnime = item.subtag === "Anime";
  const isManga = item.subtag === "Manga";

  if (isAnime || isManga) {
    const ep = isAnime ? "anime" : "manga";
    const json = await fetchJsonSafe(`https://api.jikan.moe/v4/${ep}?q=${q}&limit=1`);
    const hit = json?.data?.[0];
    if (hit) {
      return {
        stats: [
          hit.score ? `MAL <strong>${hit.score}/10</strong>` : null,
          hit.rank ? `Rank <strong>#${hit.rank}</strong>` : null,
          isAnime && hit.episodes ? `<strong>${hit.episodes}</strong> eps` : null,
          isManga && hit.chapters ? `<strong>${hit.chapters}</strong> ch` : null,
          hit.status ? escapeHtml(hit.status) : null
        ].filter(Boolean),
        hook: hit.synopsis || "High-rated pick from MyAnimeList.",
        link: hit.url || `https://myanimelist.net/search/all?q=${q}`,
        linkLabel: "MyAnimeList Reviews"
      };
    }
  }

  if (shelf === "games") {
    const steam = await fetchJsonSafe(`https://store.steampowered.com/api/storesearch/?term=${q}&l=english&cc=US`);
    const game = steam?.items?.[0];
    if (game) {
      return {
        stats: [
          game.metascore ? `Metacritic <strong>${game.metascore}</strong>` : `Steam App <strong>#${game.id}</strong>`,
          game.price?.final_formatted ? `Price <strong>${escapeHtml(game.price.final_formatted)}</strong>` : "Check Steam"
        ],
        hook: `Ready to play? Check player reviews and screenshots for ${game.name} on Steam.`,
        link: `https://store.steampowered.com/app/${game.id}/`,
        linkLabel: "Steam Reviews"
      };
    }
  }

  if (shelf === "shows") {
    const tv = await fetchJsonSafe(`https://api.tvmaze.com/search/shows?q=${q}`);
    const show = tv?.[0]?.show;
    if (show) {
      return {
        stats: [
          show.rating?.average ? `TVmaze <strong>${show.rating.average}/10</strong>` : null,
          show.network?.name || show.webChannel?.name ? escapeHtml(show.network?.name || show.webChannel?.name) : null,
          (show.genres || []).length ? escapeHtml(show.genres.slice(0, 2).join(" · ")) : null
        ].filter(Boolean),
        hook: stripHtml(show.summary) || "Crowd-favorite series on your watchlist.",
        link: show.url || `https://www.imdb.com/find/?q=${q}`,
        linkLabel: "Show Reviews"
      };
    }
  }

  if (shelf === "movies") {
    const itunes = await fetchJsonSafe(`https://itunes.apple.com/search?term=${q}&media=movie&limit=1`);
    const mov = itunes?.results?.[0];
    if (mov) {
      return {
        stats: [
          mov.releaseDate ? `<strong>${escapeHtml(mov.releaseDate.slice(0, 4))}</strong>` : null,
          mov.primaryGenreName ? escapeHtml(mov.primaryGenreName) : null,
          mov.contentAdvisoryRating ? escapeHtml(mov.contentAdvisoryRating) : null
        ].filter(Boolean),
        hook: mov.longDescription || mov.shortDescription || "Queued for your next movie night.",
        link: `https://letterboxd.com/search/${q}/`,
        linkLabel: "Letterboxd Reviews"
      };
    }
  }

  if (shelf === "books") {
    const ol = await fetchJsonSafe(`https://openlibrary.org/search.json?title=${q}&limit=1`);
    const b = ol?.docs?.[0];
    if (b) {
      return {
        stats: [
          b.ratings_average ? `OpenLibrary <strong>${b.ratings_average.toFixed(1)}/5</strong>` : null,
          b.first_publish_year ? `<strong>${escapeHtml(b.first_publish_year)}</strong>` : null,
          b.number_of_pages_median ? `<strong>${escapeHtml(b.number_of_pages_median)}</strong> pgs` : null
        ].filter(Boolean),
        hook: (b.first_sentence && b.first_sentence[0]) || (b.author_name ? `By ${b.author_name.join(", ")}.` : "Queued on your reading shelf."),
        link: `https://www.goodreads.com/search?q=${q}`,
        linkLabel: "Goodreads Reviews"
      };
    }
  }

  return {
    stats: [escapeHtml(shelf.toUpperCase())],
    hook: "Saved on your list—check community reviews to decide if it's up next.",
    link: `https://www.google.com/search?q=${q}+${shelf}+reviews`,
    linkLabel: "Search Reviews"
  };
}

async function runCoverPreview() {
  const title = document.getElementById("addTitle")?.value.trim();
  const cat = document.getElementById("addType")?.value;
  if (!title) return;

  const wrap = document.getElementById("coverPreviewWrap");
  const statusText = document.getElementById("coverStatusText");
  const imgEl = document.getElementById("coverPreview");
  wrap?.classList.remove("hidden");
  if (statusText) statusText.textContent = "Searching online...";

  foundCovers = await searchCoversOnline(title, cat);
  coverIndex = 0;

  if (imgEl) {
    imgEl.onerror = () => { imgEl.src = fallbackCover(title); };
    imgEl.src = foundCovers[0] || fallbackCover(title);
  }
  if (statusText) {
    statusText.textContent = foundCovers.length
      ? `Found ${foundCovers.length} image(s)`
      : "No art found (using placeholder)";
  }
}

function renderShelf() {
  document.body.dataset.shelf = activeShelf;
  const container = document.getElementById("shelfContainer");
  if (!container) return;
  container.className = `shelf-${activeShelf}`;
  const items = state[activeShelf] || [];
  container.innerHTML = "";

  if (!items.length) {
    container.innerHTML = `<div class="empty-state">Nothing in your <strong>${escapeHtml(activeShelf)}</strong> list yet. Click <strong>+ Add</strong> to add one.</div>`;
    return;
  }

  const cardClass =
    activeShelf === "books" ? "book-card" :
    activeShelf === "movies" ? "movie-card" :
    activeShelf === "games" ? "game-card" : "show-card";

  items.forEach((item, idx) => {
    const el = document.createElement("div");
    el.className = cardClass;
    el.style.animationDelay = `${Math.min(idx * 45, 450)}ms`;
    el.addEventListener("click", () => openFocus(item.id));

    const img = document.createElement("img");
    img.className = "card-img";
    img.loading = "lazy";
    img.alt = item.title || "Cover";
    img.onerror = () => { img.src = fallbackCover(item.title); };
    img.src = item.cover || fallbackCover(item.title);
    el.appendChild(img);

    if (item.subtag) {
      const badge = document.createElement("span");
      badge.className = "card-sub";
      badge.textContent = item.subtag;
      el.appendChild(badge);
    }

    const overlay = document.createElement("div");
