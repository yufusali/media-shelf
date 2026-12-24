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

  if (category === "movies" || category === "shows") {
    const maze = await fetchJsonSafe(`https://api.tvmaze.com/search/shows?q=${q}`);
    for (const x of maze || []) {
      const url = x.show?.image?.medium;
      if (url) results.push(url);
    }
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
