(() => {
  const SUPABASE_URL = "https://gseinnfzgnvoimdfkgpx.supabase.co";
  const SUPABASE_KEY = "sb_publishable_ZPjrQ8t6XJ3pqt-eQPf8yw_UrLcqyEp";
  const CACHE_KEY = "media_shelf_v5";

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
  let sb = null;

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

  function newId() {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
    return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  }

  function scheduleCloudSave() {
    persistLocal();
    if (!currentUser || !sb) return;
    clearTimeout(saveTimer);
    setStatus("Saving...");
    saveTimer = setTimeout(async () => {
      try {
        const { error } = await sb.from("user_shelves").upsert({
          user_id: currentUser.id,
          data: state,
          updated_at: new Date().toISOString()
        });
        setStatus(error ? `Sync error: ${error.message}` : "Synced");
      } catch (err) {
        setStatus(`Sync error: ${err.message}`);
      }
    }, 400);
  }

  async function pullCloudState() {
    if (!currentUser || !sb) return;
    try {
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
    } catch (err) {
      setStatus(`Load error: ${err.message}`);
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

  function renderTheaterLights() {
    const wrap = document.getElementById("theaterLights");
    if (!wrap || wrap.childElementCount) return;
    for (let i = 0; i < 22; i++) {
      const bulb = document.createElement("span");
      bulb.className = "bulb";
      wrap.appendChild(bulb);
    }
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

  function makeCoverImg(item) {
    const img = document.createElement("img");
    img.className = "card-img";
    img.loading = "lazy";
    img.alt = item.title || "Cover";
    img.onerror = () => { img.src = fallbackCover(item.title); };
    img.src = item.cover || fallbackCover(item.title);
    return img;
  }

  function renderShelf() {
    document.body.dataset.shelf = activeShelf;
    renderTheaterLights();

    const container = document.getElementById("shelfContainer");
    if (!container) return;
    container.className = `shelf-${activeShelf}`;
    const items = state[activeShelf] || [];
    container.innerHTML = "";

    if (!items.length) {
      container.innerHTML = `<div class="empty-state">Nothing in your <strong>${escapeHtml(activeShelf)}</strong> list yet. Click <strong>+ Add</strong> to add one.</div>`;
      return;
    }

    items.forEach((item, idx) => {
      const delay = `${Math.min(idx * 45, 450)}ms`;

      if (activeShelf === "books") {
        const slot = document.createElement("div");
        slot.className = "book-slot";
        slot.style.animationDelay = delay;

        const book3d = document.createElement("div");
        book3d.className = "book-3d";

        const spine = document.createElement("div");
        spine.className = "book-face book-spine";
        spine.textContent = item.title;

        const front = document.createElement("div");
        front.className = "book-face book-front";
        front.appendChild(makeCoverImg(item));

        if (item.subtag) {
          const badge = document.createElement("span");
          badge.className = "card-sub";
          badge.textContent = item.subtag;
          front.appendChild(badge);
        }

        const overlay = document.createElement("div");
        overlay.className = "card-overlay";
        overlay.innerHTML = `<div class="card-title">${escapeHtml(item.title)}</div>`;
        front.appendChild(overlay);

        book3d.append(spine, front);
        slot.appendChild(book3d);

        slot.addEventListener("click", () => {
          if (slot.classList.contains("turning")) return;
          document.querySelectorAll(".book-slot.turning").forEach(s => s.classList.remove("turning"));
          slot.classList.add("turning");
          setTimeout(() => openFocus(item.id), 520);
        });

        container.appendChild(slot);
        return;
      }

      if (activeShelf === "games") {
        const el = document.createElement("div");
        el.className = "game-case";
        el.style.animationDelay = delay;
        el.addEventListener("click", () => openFocus(item.id));

        const inner = document.createElement("div");
        inner.className = "game-case-inner";
        inner.appendChild(makeCoverImg(item));

        const glint = document.createElement("div");
        glint.className = "game-disc-glint";
        inner.appendChild(glint);

        if (item.subtag) {
          const badge = document.createElement("span");
          badge.className = "card-sub";
          badge.textContent = item.subtag;
          inner.appendChild(badge);
        }

        const overlay = document.createElement("div");
        overlay.className = "card-overlay";
        overlay.innerHTML = `<div class="card-title">${escapeHtml(item.title)}</div>`;
        inner.appendChild(overlay);

        el.appendChild(inner);
        container.appendChild(el);
        return;
      }

      const el = document.createElement("div");
      el.className = "dvd-case";
      el.style.animationDelay = delay;
      el.addEventListener("click", () => openFocus(item.id));

      el.appendChild(makeCoverImg(item));
      if (item.subtag) {
        const badge = document.createElement("span");
        badge.className = "card-sub";
        badge.textContent = item.subtag;
        el.appendChild(badge);
      }

      const overlay = document.createElement("div");
      overlay.className = "card-overlay";
      overlay.innerHTML = `<div class="card-title">${escapeHtml(item.title)}</div>`;
      el.appendChild(overlay);

      container.appendChild(el);
    });
  }

  async function openFocus(id) {
    const item = (state[activeShelf] || []).find(x => x.id === id);
    if (!item) return;
    selectedId = id;

    document.getElementById("focusType").textContent = activeShelf;
    document.getElementById("focusSubtag").textContent = item.subtag || activeShelf;
    document.getElementById("focusTitle").textContent = item.title;

    const cover = document.getElementById("focusCover");
    if (cover) {
      cover.onerror = () => { cover.src = fallbackCover(item.title); };
      cover.src = item.cover || fallbackCover(item.title);
    }

    const statsEl = document.getElementById("focusStats");
    const hookEl = document.getElementById("focusHook");
    const linkEl = document.getElementById("focusExternalLink");

    statsEl.innerHTML = `<div class="stat-pill">Loading ratings...</div>`;
    hookEl.textContent = "Fetching live details to help you pick...";
    linkEl.classList.add("hidden");

    document.getElementById("focusBackdrop")?.classList.remove("hidden");

    const info = await fetchItemSpotlight(item, activeShelf);
    if (selectedId !== id) return;

    statsEl.innerHTML = info.stats.map(s => `<div class="stat-pill">${s}</div>`).join("");
    hookEl.textContent = info.hook;
    linkEl.href = info.link;
    linkEl.textContent = info.linkLabel;
    linkEl.classList.remove("hidden");
  }

  function closeModals() {
    document.querySelectorAll(".backdrop").forEach(b => b.classList.add("hidden"));
    document.querySelectorAll(".book-slot.turning").forEach(s => s.classList.remove("turning"));
    selectedId = null;
  }

  function bindEvents() {
    document.querySelectorAll(".tab").forEach(btn => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".tab").forEach(t => t.classList.remove("active"));
        btn.classList.add("active");
        activeShelf = btn.dataset.type || "shows";
        renderShelf();
      });
    });

    document.getElementById("addItemBtn")?.addEventListener("click", () => {
      const addType = document.getElementById("addType");
      if (addType) addType.value = activeShelf;
      document.getElementById("coverPreviewWrap")?.classList.add("hidden");
      foundCovers = [];
      coverIndex = 0;
      document.getElementById("addBackdrop")?.classList.remove("hidden");
    });

    document.getElementById("searchCoverBtn")?.addEventListener("click", runCoverPreview);

    document.getElementById("cycleCoverBtn")?.addEventListener("click", () => {
      if (!foundCovers.length) return;
      coverIndex = (coverIndex + 1) % foundCovers.length;
      const imgEl = document.getElementById("coverPreview");
      if (imgEl) imgEl.src = foundCovers[coverIndex];
    });

    document.getElementById("addForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const rawCategory = document.getElementById("addType").value;
      const title = document.getElementById("addTitle").value.trim();
      const submitBtn = document.getElementById("submitAddBtn");
      if (!title) return;

      const targetShelf =
        rawCategory === "anime" ? "shows" :
        rawCategory === "manga" ? "books" : rawCategory;

      const subtag =
        rawCategory === "anime" ? "Anime" :
        rawCategory === "manga" ? "Manga" : "";

      let cover = foundCovers[coverIndex] || "";
      if (!cover) {
        if (submitBtn) {
          submitBtn.textContent = "Finding art...";
          submitBtn.disabled = true;
        }
        const auto = await searchCoversOnline(title, rawCategory);
        cover = auto[0] || fallbackCover(title);
        if (submitBtn) {
          submitBtn.textContent = "Add to Shelf";
          submitBtn.disabled = false;
        }
      }

      state[targetShelf] = state[targetShelf] || [];
      state[targetShelf].unshift({ id: newId(), title, subtag, cover });

      scheduleCloudSave();
      activeShelf = targetShelf;
      document.querySelectorAll(".tab").forEach(t => t.classList.toggle("active", t.dataset.type === targetShelf));
      renderShelf();
      e.target.reset();
      closeModals();
    });

    document.getElementById("deleteItemBtn")?.addEventListener("click", () => {
      state[activeShelf] = (state[activeShelf] || []).filter(x => x.id !== selectedId);
      scheduleCloudSave();
      renderShelf();
      closeModals();
    });

    document.getElementById("pickNextBtn")?.addEventListener("click", () => {
      const list = state[activeShelf] || [];
      if (!list.length) return;
      const pick = list[Math.floor(Math.random() * list.length)];
      openFocus(pick.id);
    });

    document.getElementById("authBtn")?.addEventListener("click", async () => {
      if (currentUser && sb) {
        try { await sb.auth.signOut(); } catch {}
        return;
      }
      document.getElementById("authBackdrop")?.classList.remove("hidden");
    });

    document.getElementById("authForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!sb) return alert("Supabase client not initialized.");
      const email = document.getElementById("authEmail").value.trim();
      const password = document.getElementById("authPassword").value;
      const { error } = await sb.auth.signInWithPassword({ email, password });
      if (error) return alert(error.message);
      closeModals();
    });

    document.getElementById("signUpBtn")?.addEventListener("click", async () => {
      if (!sb) return alert("Supabase client not initialized.");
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

    document.getElementById("closeFocusBtn")?.addEventListener("click", closeModals);
    document.getElementById("closeAddBtn")?.addEventListener("click", closeModals);
    document.getElementById("closeAuthBtn")?.addEventListener("click", closeModals);

    document.querySelectorAll(".backdrop").forEach(b => {
      b.addEventListener("click", (e) => {
        if (e.target === b) closeModals();
      });
    });
  }

  function initSupabase() {
    try {
      if (!window.supabase?.createClient) {
        setStatus("Offline/local mode");
        return;
      }
      sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
      sb.auth.onAuthStateChange(async (_event, session) => {
        currentUser = session?.user || null;
        const authBtn = document.getElementById("authBtn");
        const status = document.getElementById("userStatus");
        if (currentUser) {
          if (authBtn) authBtn.textContent = "Sign Out";
          if (status) status.textContent = `Signed in as ${currentUser.email}`;
          await pullCloudState();
        } else {
          if (authBtn) authBtn.textContent = "Sign In";
          if (status) status.textContent = "Local cache (sign in to sync)";
          renderShelf();
        }
      });
    } catch (err) {
      setStatus(`Auth error: ${err.message}`);
    }
  }

  function initApp() {
    bindEvents();
    renderShelf();
    initSupabase();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initApp);
  } else {
    initApp();
  }
})();
