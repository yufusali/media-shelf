const SUPABASE_URL = "https://gseinnfzgnvoimdfkgpx.supabase.co";
const SUPABASE_KEY = "sb_publishable_ZPjrQ8t6XJ3pqt-eQPf8yw_UrLcqyEp";
const CACHE_KEY = "media_shelf_v2";

const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

// 4 shelves: shows (includes anime), movies, books (includes manga), games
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

// Cover search state
let foundCovers = [];
let coverIndex = 0;

function fallbackCover(title) {
  const safe = encodeURIComponent(title.slice(0, 22));
  return `https://placehold.co/400x600/141826/38bdf8?text=${safe}`;
}

function persistLocal() {
  localStorage.setItem(CACHE_KEY, JSON.stringify(state));
}

function scheduleCloudSave() {
  persistLocal();
  if (!currentUser) return;
  clearTimeout(saveTimer);
  document.getElementById("syncStatus").textContent = "Saving...";
  saveTimer = setTimeout(async () => {
    const { error } = await sb.from("user_shelves").upsert({
      user_id: currentUser.id,
      data: state,
      updated_at: new Date().toISOString()
    });
    document.getElementById("syncStatus").textContent = error ? "Sync error" : "Synced";
  }, 400);
}

async function pullCloudState() {
  if (!currentUser) return;
  const { data, error } = await sb
    .from("user_shelves")
    .select("data")
    .eq("user_id", currentUser.id)
    .maybeSingle();

  if (!error && data?.data) {
    // Merge old keys if present
    const d = data.data;
    state = {
      shows: [...(d.shows || []), ...(d.anime || []).map(x => ({ ...x, subtag: "Anime" }))],
      movies: d.movies || [],
      books: [...(d.books || []), ...(d.manga || []).map(x => ({ ...x, subtag: "Manga" }))],
      games: d.games || []
    };
    persistLocal();
  }
  renderShelf();
}

/* ---------- Automatic Online Image Search (No API Key Needed) ---------- */
async function searchCoversOnline(title, category) {
  const q = encodeURIComponent(title.trim());
  if (!q) return [];

  try {
    if (category === "anime" || category === "manga") {
      const endpoint = category === "anime" ? "anime" : "manga";
      const res = await fetch(`https://api.jikan.moe/v4/${endpoint}?q=${q}&limit=6`);
      const json = await res.json();
      return (json.data || [])
        .map(x => x.images?.jpg?.large_image_url || x.images?.jpg?.image_url)
        .filter(Boolean);
    }

    if (category === "books") {
      const res = await fetch(`https://openlibrary.org/search.json?title=${q}&limit=8`);
      const json = await res.json();
      return (json.docs || [])
        .filter(d => d.cover_i)
        .map(d => `https://covers.openlibrary.org/b/id/${d.cover_i}-L.jpg`);
    }

    if (category === "shows") {
      const res = await fetch(`https://api.tvmaze.com/search/shows?q=${q}`);
      const json = await res.json();
      return (json || [])
        .map(x => x.show?.image?.original || x.show?.image?.medium)
        .filter(Boolean);
    }

    if (category === "movies") {
      const res = await fetch(`https://itunes.apple.com/search?term=${q}&media=movie&limit=6`);
      const json = await res.json();
      return (json.results || [])
        .map(x => x.artworkUrl100?.replace("100x100", "600x900"))
        .filter(Boolean);
    }

    if (category === "games") {
      const res = await fetch(`https://itunes.apple.com/search?term=${q}&media=software&entity=software&limit=6`);
      const json = await res.json();
      return (json.results || [])
        .map(x => x.artworkUrl512 || x.artworkUrl100?.replace("100x100", "600x600"))
        .filter(Boolean);
    }
  } catch (err) {
    console.warn("Image lookup failed:", err);
  }
  return [];
}

async function runCoverPreview() {
  const title = document.getElementById("addTitle").value.trim();
  const cat = document.getElementById("addType").value;
  if (!title) return;

  const wrap = document.getElementById("coverPreviewWrap");
  const statusText = document.getElementById("coverStatusText");
  wrap.classList.remove("hidden");
  statusText.textContent = "Searching online...";

  foundCovers = await searchCoversOnline(title, cat);
  coverIndex = 0;

  if (foundCovers.length) {
    document.getElementById("coverPreview").src = foundCovers[0];
    statusText.textContent = `Found ${foundCovers.length} image(s)`;
  } else {
    document.getElementById("coverPreview").src = fallbackCover(title);
    statusText.textContent = "No art found (using placeholder)";
  }
}

/* ---------- Rendering ---------- */
function renderShelf() {
  document.body.dataset.shelf = activeShelf;
  const container = document.getElementById("shelfContainer");
  container.className = `shelf-${activeShelf}`;
  const items = state[activeShelf] || [];
  container.innerHTML = "";

  if (!items.length) {
    container.innerHTML = `<div class="empty-state">Nothing in your <strong>${activeShelf}</strong> list yet. Click <strong>+ Add</strong> and it will grab the cover art automatically.</div>`;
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

    const badgeHtml = item.subtag ? `<span class="card-sub">${item.subtag}</span>` : "";
    const imgUrl = item.cover || fallbackCover(item.title);

    el.innerHTML = `
      <img class="card-img" src="${imgUrl}" alt="${item.title}" loading="lazy" />
      ${badgeHtml}
      <div class="card-overlay">
        <div class="card-title">${item.title}</div>
      </div>
    `;
    container.appendChild(el);
  });
}

function openFocus(id) {
  const item = (state[activeShelf] || []).find(x => x.id === id);
  if (!item) return;
  selectedId = id;

  document.getElementById("focusType").textContent = activeShelf;
  document.getElementById("focusSubtag").textContent = item.subtag || activeShelf;
  document.getElementById("focusTitle").textContent = item.title;
  document.getElementById("focusCover").src = item.cover || fallbackCover(item.title);
  document.getElementById("focusReview").value = item.note || "";
  document.getElementById("focusBackdrop").classList.remove("hidden");
}

function closeModals() {
  document.querySelectorAll(".backdrop").forEach(b => b.classList.add("hidden"));
  selectedId = null;
}

/* ---------- Events ---------- */
document.querySelectorAll(".tab").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach(t => t.classList.remove("active"));
    btn.classList.add("active");
    activeShelf = btn.dataset.type;
    renderShelf();
  });
});

document.getElementById("addItemBtn").addEventListener("click", () => {
  document.getElementById("addType").value = activeShelf;
  document.getElementById("coverPreviewWrap").classList.add("hidden");
  foundCovers = [];
  coverIndex = 0;
  document.getElementById("addBackdrop").classList.remove("hidden");
});

document.getElementById("searchCoverBtn").addEventListener("click", runCoverPreview);

document.getElementById("cycleCoverBtn").addEventListener("click", () => {
  if (!foundCovers.length) return;
  coverIndex = (coverIndex + 1) % foundCovers.length;
  document.getElementById("coverPreview").src = foundCovers[coverIndex];
});

document.getElementById("addForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const rawCategory = document.getElementById("addType").value;
  const title = document.getElementById("addTitle").value.trim();
  const note = document.getElementById("addNote").value.trim();
  const submitBtn = document.getElementById("submitAddBtn");

  // Map anime -> shows, manga -> books
  const targetShelf =
    rawCategory === "anime" ? "shows" :
    rawCategory === "manga" ? "books" : rawCategory;

  const subtag =
    rawCategory === "anime" ? "Anime" :
    rawCategory === "manga" ? "Manga" : "";

  let cover = foundCovers[coverIndex] || "";
  if (!cover) {
    submitBtn.textContent = "Finding art...";
    submitBtn.disabled = true;
    const auto = await searchCoversOnline(title, rawCategory);
    cover = auto[0] || fallbackCover(title);
    submitBtn.textContent = "Add to Shelf";
    submitBtn.disabled = false;
  }

  state[targetShelf].unshift({
    id: crypto.randomUUID(),
    title,
    subtag,
    cover,
    note
  });

  scheduleCloudSave();
  activeShelf = targetShelf;
  document.querySelectorAll(".tab").forEach(t => t.classList.toggle("active", t.dataset.type === targetShelf));
  renderShelf();
  e.target.reset();
  closeModals();
});

document.getElementById("saveFocusBtn").addEventListener("click", () => {
  const item = (state[activeShelf] || []).find(x => x.id === selectedId);
  if (!item) return;
  item.note = document.getElementById("focusReview").value;
  scheduleCloudSave();
  closeModals();
});

document.getElementById("deleteItemBtn").addEventListener("click", () => {
  state[activeShelf] = (state[activeShelf] || []).filter(x => x.id !== selectedId);
  scheduleCloudSave();
  renderShelf();
  closeModals();
});

document.getElementById("pickNextBtn").addEventListener("click", () => {
  const list = state[activeShelf] || [];
  if (!list.length) return;
  const pick = list[Math.floor(Math.random() * list.length)];
  openFocus(pick.id);
});

// Auth
document.getElementById("authBtn").addEventListener("click", async () => {
  if (currentUser) {
    await sb.auth.signOut();
    return;
  }
  document.getElementById("authBackdrop").classList.remove("hidden");
});

document.getElementById("authForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const email = document.getElementById("authEmail").value.trim();
  const password = document.getElementById("authPassword").value;
  const { error } = await sb.auth.signInWithPassword({ email, password });
  if (error) return alert(error.message);
  closeModals();
});

document.getElementById("signUpBtn").addEventListener("click", async () => {
  const email = document.getElementById("authEmail").value.trim();
  const password = document.getElementById("authPassword").value;
  const { error } = await sb.auth.signUp({
    email,
    password,
    options: { emailRedirectTo: window.location.origin + window.location.pathname }
  });
  if (error) return alert(error.message);
  alert("Account created. Check email if confirmation is enabled.");
  closeModals();
});

document.getElementById("closeFocusBtn").addEventListener("click", closeModals);
document.getElementById("closeAddBtn").addEventListener("click", closeModals);
document.getElementById("closeAuthBtn").addEventListener("click", closeModals);

// Click backdrop outside card to close
document.querySelectorAll(".backdrop").forEach(b => {
  b.addEventListener("click", (e) => {
    if (e.target === b) closeModals();
  });
});

sb.auth.onAuthStateChange(async (_event, session) => {
  currentUser = session?.user || null;
  const authBtn = document.getElementById("authBtn");
  const status = document.getElementById("userStatus");
  if (currentUser) {
    authBtn.textContent = "Sign Out";
    status.textContent = `Signed in as ${currentUser.email}`;
    await pullCloudState();
  } else {
    authBtn.textContent = "Sign In";
    status.textContent = "Local cache (sign in to sync)";
    renderShelf();
  }
});

renderShelf();
