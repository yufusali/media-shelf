const SUPABASE_URL = "https://gseinnfzgnvoimdfkgpx.supabase.co";
const SUPABASE_KEY = "sb_publishable_ZPjrQ8t6XJ3pqt-eQPf8yw_UrLcqyEp";
const CACHE_KEY = "media_shelf_cache_v1";
const TYPES = ["books", "manga", "shows", "anime", "movies", "games"];
const SPINE_COLORS = ["#7c3aed", "#0284c7", "#059669", "#d97706", "#dc2626", "#db2777"];

const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

let state = loadCache();
let activeType = "books";
let selectedId = null;
let currentUser = null;
let saveTimer = null;

function emptyData() {
  return { books: [], manga: [], shows: [], anime: [], movies: [], games: [] };
}

function loadCache() {
  try {
    const raw = JSON.parse(localStorage.getItem(CACHE_KEY));
    return { ...emptyData(), ...(raw || {}) };
  } catch {
    return emptyData();
  }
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
    document.getElementById("syncStatus").textContent = error ? "Sync error" : "Saved to cloud";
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
    state = { ...emptyData(), ...data.data };
    persistLocal();
  } else if (!error && !data) {
    await sb.from("user_shelves").upsert({
      user_id: currentUser.id,
      data: state,
      updated_at: new Date().toISOString()
    });
  }
  renderShelf();
}

function renderShelf() {
  const container = document.getElementById("shelfContainer");
  container.className = `shelf-${activeType}`;
  const items = state[activeType] || [];
  container.innerHTML = "";

  if (!items.length) {
    container.innerHTML = `<p class="meta-tag">No ${activeType} yet. Click + Add.</p>`;
    return;
  }

  items.forEach((item, idx) => {
    const el = document.createElement("div");
    el.addEventListener("click", () => openFocus(item.id));

    if (activeType === "books" || activeType === "manga") {
      el.className = "spine";
      el.style.background = SPINE_COLORS[idx % SPINE_COLORS.length];
      el.style.height = `${195 + (idx % 4) * 18}px`;
      el.textContent = item.title;
    } else if (activeType === "shows" || activeType === "anime") {
      el.className = "case-card";
      el.innerHTML = `<strong>${item.title}</strong><span class="meta-tag">${item.status} · ep ${item.progress || 0}</span>`;
    } else if (activeType === "movies") {
      el.className = "poster-card";
      if (item.cover) el.style.backgroundImage = `url("${item.cover}")`;
      el.innerHTML = `<div class="poster-title">${item.title}</div>`;
    } else {
      el.className = "game-box";
      el.innerHTML = `<strong>${item.title}</strong><span class="meta-tag">${item.status} · ${item.rating || "-"}★</span>`;
    }

    container.appendChild(el);
  });
}

function openFocus(id) {
  const item = (state[activeType] || []).find((x) => x.id === id);
  if (!item) return;
  selectedId = id;

  document.getElementById("focusType").textContent = activeType;
  document.getElementById("focusStatus").textContent = item.status;
  document.getElementById("focusTitle").textContent = item.title;
  document.getElementById("focusStatusSelect").value = item.status || "planned";
  document.getElementById("focusRating").value = item.rating ?? "";
  document.getElementById("focusProgressText").textContent = item.progress || 0;
  document.getElementById("focusReview").value = item.review || "";
  document.getElementById("focusBackdrop").classList.remove("hidden");
}

function closeModals() {
  document.querySelectorAll(".backdrop").forEach((b) => b.classList.add("hidden"));
  selectedId = null;
}

// Tabs
document.querySelectorAll(".tab").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach((t) => t.classList.remove("active"));
    btn.classList.add("active");
    activeType = btn.dataset.type;
    renderShelf();
  });
});

// Add item
document.getElementById("addItemBtn").addEventListener("click", () => {
  document.getElementById("addType").value = activeType;
  document.getElementById("addBackdrop").classList.remove("hidden");
});

document.getElementById("addForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const type = document.getElementById("addType").value;
  const item = {
    id: crypto.randomUUID(),
    title: document.getElementById("addTitle").value.trim(),
    status: document.getElementById("addStatus").value,
    cover: document.getElementById("addCover").value.trim(),
    progress: 0,
    rating: null,
    review: ""
  };
  state[type].unshift(item);
  scheduleCloudSave();
  activeType = type;
  document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t.dataset.type === type));
  renderShelf();
  e.target.reset();
  closeModals();
});

// Focus actions
document.getElementById("incProgressBtn").addEventListener("click", () => {
  const item = (state[activeType] || []).find((x) => x.id === selectedId);
  if (!item) return;
  item.progress = (item.progress || 0) + 1;
  document.getElementById("focusProgressText").textContent = item.progress;
  scheduleCloudSave();
  renderShelf();
});

document.getElementById("saveFocusBtn").addEventListener("click", () => {
  const item = (state[activeType] || []).find((x) => x.id === selectedId);
  if (!item) return;
  item.status = document.getElementById("focusStatusSelect").value;
  const ratingVal = parseFloat(document.getElementById("focusRating").value);
  item.rating = Number.isNaN(ratingVal) ? null : ratingVal;
  item.review = document.getElementById("focusReview").value;
  scheduleCloudSave();
  renderShelf();
  closeModals();
});

document.getElementById("deleteItemBtn").addEventListener("click", () => {
  state[activeType] = (state[activeType] || []).filter((x) => x.id !== selectedId);
  scheduleCloudSave();
  renderShelf();
  closeModals();
});

// Pick Next
document.getElementById("pickNextBtn").addEventListener("click", () => {
  const candidates = (state[activeType] || []).filter((x) => x.status === "planned" || x.status === "in_progress");
  if (!candidates.length) return;
  const pick = candidates[Math.floor(Math.random() * candidates.length)];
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
  const { error } = await sb.auth.signUp({ email, password });
  if (error) return alert(error.message);
  alert("Account created. Check email if confirmation is enabled.");
  closeModals();
});

document.getElementById("closeFocusBtn").addEventListener("click", closeModals);
document.getElementById("closeAddBtn").addEventListener("click", closeModals);
document.getElementById("closeAuthBtn").addEventListener("click", closeModals);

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
    status.textContent = "Local cache only (sign in to cloud-sync)";
    renderShelf();
  }
});

renderShelf();
