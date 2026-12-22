/* Shared by the public site (script.js) and the on-page editor (editor.js). */
(() => {
  const cfg = window.RETTE_CONFIG || {};
  let client = null;

  /** Supabase client, or null if config.js isn't filled in / the library didn't load. */
  function getSupabase() {
    if (client) return client;
    if (!cfg.SUPABASE_URL || !cfg.SUPABASE_ANON_KEY || !window.supabase) return null;
    client = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
    return client;
  }

  /** Pictures added in the editor but not saved yet: "new/<id>" → { file, url (a preview), raw } */
  const pending = new Map();
  function publicUrl(imagePath) {
    if (pending.has(imagePath)) return pending.get(imagePath).url;
    const sb = getSupabase();
    return sb ? sb.storage.from(cfg.BUCKET).getPublicUrl(imagePath).data.publicUrl : imagePath;
  }

  /* ---------- secret phrase ----------
     Typing the phrase anywhere on the site (or into any text box, which
     covers phone keyboards) opens the editor login. Only a hash is stored
     here, so the phrase isn't readable in the page source. The phrase just
     reveals the login screen; your Supabase password is what protects it. */
  const PHRASE_LEN = 14;
  const PHRASE_HASH = 3448013103858030;
  const cyrb53 = (s, seed = 73) => {
    let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
    for (let i = 0, ch; i < s.length; i++) {
      ch = s.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507); h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507); h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return 4294967296 * (2097151 & h2) + (h1 >>> 0);
  };
  const matches = (text) => text.length >= PHRASE_LEN && cyrb53(text.slice(-PHRASE_LEN)) === PHRASE_HASH;

  function listenForSecret(onUnlock) {
    let buffer = "";
    const fire = (field) => {
      buffer = "";
      if (field) field.value = field.value.slice(0, -PHRASE_LEN); // don't leave it in the box
      onUnlock();
    };
    document.addEventListener("keydown", (e) => {
      if (e.key.length !== 1 || e.ctrlKey || e.metaKey || e.altKey) return;
      buffer = (buffer + e.key).slice(-PHRASE_LEN);
      if (matches(buffer)) { e.preventDefault(); fire(null); }
    }, true);
    document.addEventListener("input", (e) => {
      const el = e.target;
      if (typeof el.value === "string" && matches(el.value)) fire(el);
    }, true);
  }

  /* ---------- content loading ---------- */
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const CAT_LABEL = { fanart: "Fanart", oc: "Character", commission: "Commission" };
  const STATUS_LABEL = { open: "Open", waitlist: "Waitlist", closed: "Closed" };
  const FRAMING_LABEL = { headshot: "Headshot", halfbody: "Half body", fullbody: "Full body" };
  const CATEGORIES = ["commission", "fanart", "oc"]; // display order

  /** Site text from the database, filled in with the built-in defaults for anything missing. */
  function mergeSite(dbValue) {
    const base = window.STARTER_SITE || {};
    const out = {};
    for (const key of new Set([...Object.keys(base), ...Object.keys(dbValue || {})])) {
      out[key] = { ...(base[key] || {}), ...((dbValue || {})[key] || {}) };
    }
    // "Good to know" repeated the terms: its one extra point joins the old "Refunds & communication" card, now "Details"
    const old = (out.rules?.sections || []).find((s) => s.title === "Refunds & communication");
    if (old) {
      const refs = (out.rules.general || []).find((g) => /reference/i.test(g));
      old.title = "Details";
      old.items = [...(refs ? [refs] : []), ...(old.items || []).map((t) => t.replace("As I'm a college student, response times may occasionally be delayed.", "I'm a college student, so replies can sometimes be slow. Thank you for your patience!"))];
      out.rules.general = [];
    }
    return out;
  }

  const fromDbArtwork = (r) => ({
    id: r.id, created_at: r.created_at || "", title: r.title, year: r.year, cat: r.category, description: r.description || "",
    url: publicUrl(r.image_path), image_path: r.image_path,
    service_id: r.service_id, service_position: r.service_position ?? 0,
    show_in_gallery: r.show_in_gallery !== false,
    client_type: r.client_type, client_name: r.client_name || "",
    subcategory_id: r.subcategory_id || null, framing: r.framing || null, has_background: !!r.has_background,
    tone: r.tone === "light" ? "light" : "dull", cta: r.cta_service || "auto",
    // pictures of the post, cover first; each can have its own description
    images: (r.photos?.length > 1 ? r.photos : [{ path: r.image_path }]).map((p) => ({ ...p, url: publicUrl(p.path), description: p.description || "" })),
  });
  /** Loads artworks, services and site text. Site text falls back to the defaults in starter-content.js. */
  async function loadContent() {
    const sb = getSupabase();
    let artworks = [], services = [], subcategories = [], site = null, queue = null;
    if (sb) {
      const [a, s, c, sub, q] = await Promise.all([
        sb.from("artworks").select("*").order("position", { ascending: true }),
        sb.from("services").select("*").order("position", { ascending: true }),
        sb.from("site_content").select("value").eq("key", "site").maybeSingle(),
        sb.from("subcategories").select("*").order("position", { ascending: true }),
        sb.from("queue").select("*").order("created_at", { ascending: true }),
      ]);
      if (!q.error) queue = q.data; // the queue page only shows once its table exists
      if (!a.error) artworks = a.data.map(fromDbArtwork);
      if (!s.error) services = s.data.map((r) => ({ ...r, includes: r.includes || [] }));
      if (!c.error && c.data) site = c.data.value;
      if (!sub.error) subcategories = sub.data;
      [a, s, c, sub].forEach((r) => r.error && console.warn("Supabase:", r.error.message));
    }
    services.forEach((s) => {
      s.photos = servicePhotos(artworks, s.id);
    });
    return { artworks, services, subcategories, queue, site: mergeSite(site) };
  }

  /**
   * A service's example photos, in your order. A post counts when the post is an example for it, or when one of
   * its pictures with its own details is. list.starts says which picture (index in a.images) each one shows.
   */
  function servicePhotos(artworks, sid) {
    const out = [], starts = [];
    [...artworks].sort((x, y) => x.service_position - y.service_position).forEach((a) => {
      const imgs = a.images?.length ? a.images : [{}];
      const j = imgs.findIndex((p) => (p.own ? p.service_id : a.service_id) === sid);
      if (j >= 0) { out.push(a); starts.push(j); }
    });
    out.starts = starts;
    return out;
  }

  /** How recent an artwork is: its date (year, then month, then day), then when it was uploaded. Newest first when sorted.
      Artworks with only a year can't be placed among dated ones, so they come after all of them (newest year first). */
  const newestFirst = (list) => [...list].sort((a, b) => {
    const key = (x) => (Number(x.pics?.[0]?.year || x.year) || 0) * 10000 + (Number(x.pics?.[0]?.month) || 0) * 100 + (Number(x.pics?.[0]?.day) || 0);
    const yearOnly = (x) => !Number(x.pics?.[0]?.month);
    return yearOnly(a) - yearOnly(b) || key(b) - key(a) || String(b.created_at || "").localeCompare(String(a.created_at || ""));
  });
  /**
   * The Home banner's pictures (up to 6). "pick": the ones chosen for this tone (cfg.ids = dull, for dark mode; cfg.ids_light = light, for light mode);
   * spots left open take the newest artworks of that tone.
   */
  function pickFeatured(list, cfg, first = "dull", n = 6) {
    // this mode's tone first, then the other one, then "Other" (sketches, line art…)
    const rank = (a) => (a.tone === "other" ? 2 : (a.tone === "light") === (first === "light") ? 0 : 1);
    const dullFirst = (l) => [...l].sort((a, b) => rank(a) - rank(b));
    let picks = [];
    if (cfg?.mode === "pick") {
      const ids = (first === "light" ? cfg.ids_light : cfg.ids) || [];
      picks = [...ids.map((id) => list.find((a) => a.id === id)).filter(Boolean), ...dullFirst(newestFirst(list))];
    }
    if (cfg?.mode === "recent") picks = dullFirst([...list].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))));
    if (cfg?.mode === "daily") { // same set for everyone all day, changes at midnight Philippine time
      const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila" }).format(new Date());
      picks = dullFirst(list.map((a) => [cyrb53(day + a.id), a]).sort((a, b) => a[0] - b[0]).map((x) => x[1]));
    }
    return [...new Set([...picks, ...dullFirst(list)])].slice(0, n); // always fills every spot
  }

  /** Newest year first, oldest last; artworks of the same year keep your order. No year goes last. */
  const byYear = (list) => [...list].sort((a, b) => (Number(b.year) || 0) - (Number(a.year) || 0));

  /* ---------- artwork dates: the year is always set; month and day are optional ---------- */
  const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  /** Days in a month (1-12) of a year (a leap year when the year isn't known). */
  const daysInMonth = (year, month) => new Date(Number(year) || 2000, Number(month), 0).getDate();
  /** "2026", "March 2026" or "March 5, 2026", from what was filled in. */
  function formatArtDate(year, month, day) {
    const y = Number(year) || "", m = Number(month), d = Number(day);
    if (!y || !(m >= 1 && m <= 12)) return String(y);
    return d >= 1 && d <= 31 ? `${MONTHS[m - 1]} ${d}, ${y}` : `${MONTHS[m - 1]} ${y}`;
  }

  /* ---------- profile picture: avatar_path in dark mode, avatar_path_light in light mode (the dark one when it's empty) ---------- */
  const avatarPaths = (profile) => {
    const dark = profile?.avatar_path || "";
    return { dark, light: profile?.avatar_path_light || dark };
  };
  /** Both pictures; the theme shows one of them. Without a picture, that mode shows the fish logo. */
  function avatarHtml(profile) {
    const { dark, light } = avatarPaths(profile);
    const img = (path, mode, logo) => (path ? `<img class="only-${mode}" src="${esc(publicUrl(path))}" alt="" />`
      : `<img class="only-${mode} is-logo" src="icons/${logo}" alt="" />`);
    return img(dark, "dark", "fishbone-white.png") + img(light, "light", "fishbone-black.png");
  }

  /* ---------- phone / tablet menu drawer ---------- */
  function setupDrawer() {
    const menu = document.getElementById("nav-menu");
    const burger = document.querySelector("[data-nav-open]");
    if (!menu || !burger) return;
    const root = document.documentElement;
    const isOpen = () => root.classList.contains("nav-open");
    function setOpen(open, moveFocus = true) {
      if (open === isOpen()) return;
      root.classList.toggle("nav-open", open);
      burger.setAttribute("aria-expanded", open);
      if (moveFocus) (open ? menu.querySelector("[data-nav-close]") : burger).focus({ preventScroll: true });
    }
    burger.addEventListener("click", () => setOpen(true));
    document.querySelectorAll("[data-nav-close]").forEach((el) => el.addEventListener("click", () => setOpen(false)));
    menu.addEventListener("click", (e) => { if (e.target.closest(".tab")) setOpen(false, false); });
    document.addEventListener("keydown", (e) => {
      if (!isOpen()) return;
      if (e.key === "Escape") setOpen(false);
      if (e.key === "Tab") { // keep keyboard focus inside the open drawer
        const items = [...menu.querySelectorAll("a, button")];
        const edge = e.shiftKey ? items[0] : items[items.length - 1];
        if (document.activeElement === edge) { e.preventDefault(); (e.shiftKey ? items[items.length - 1] : items[0]).focus(); }
      }
    });
    window.matchMedia("(min-width: 901px)").addEventListener("change", (m) => { if (m.matches) setOpen(false, false); });
  }
  setupDrawer();

  window.Rette = {
    cfg, getSupabase, publicUrl, pending, listenForSecret, loadContent, mergeSite, fromDbArtwork, servicePhotos, pickFeatured, newestFirst, byYear, esc, MONTHS, daysInMonth, formatArtDate, avatarPaths, avatarHtml,
    CAT_LABEL, STATUS_LABEL, FRAMING_LABEL, CATEGORIES,
  };
})();
