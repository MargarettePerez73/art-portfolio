/* Shared by the public site (index.html) and the editor (admin.html). */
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

  function publicUrl(imagePath) {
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
    let fired = false;
    const fire = (field) => {
      if (fired) return;
      fired = true;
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
  const CAT_LABEL = { fanart: "Fanart", oc: "OC", commission: "Commission" };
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
    // Early payment wording that contradicted itself: if it's still saved word for word, show the new wording.
    // Anything you've edited yourself is never touched.
    const pay = out.payment, def = base.payment;
    if (pay && def) {
      const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
      const oldIntros = ["I follow a 50/50 payment rule.",
        "VGen commissions are paid 100% upfront. For commissions outside VGen, I follow a 50/50 rule."];
      const oldTerms = [
        ["All payments are processed through VGen.", "Double the price for each additional character.",
          "The 50/50 payment rule is only for commissioners outside VGen.", "VGen commissions are 100% upfront."],
        ["VGen commissions are paid through VGen, 100% upfront.",
          "Commissions outside VGen are paid through the methods below, using the 50/50 rule.",
          "Double the price for each additional character."],
      ];
      if (oldIntros.includes(pay.intro)) pay.intro = def.intro;
      if (oldTerms.some((t) => same(pay.terms, t))) pay.terms = def.terms;
      if (pay.support_text === "Enjoying my art? You can support me on Ko-fi. Every coffee helps me keep drawing!") pay.support_text = def.support_text;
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
  const fromStarterArtwork = (a, i) => ({
    id: "starter-art-" + i, title: a.title, year: a.year, cat: a.cat, description: a.description || "",
    url: encodeURI(a.src), service_id: null, service_position: 0, show_in_gallery: true, client_type: null, client_name: "",
    subcategory_id: null, framing: null, has_background: false, tone: "dull", cta: "auto",
  });

  /** Loads artworks, services and site text. Falls back to the built-in content for any part that's empty. */
  async function loadContent() {
    const sb = getSupabase();
    let artworks = [], services = [], subcategories = [], site = null, source = { artworks: "starter", services: "starter", site: "starter" };
    if (sb) {
      const [a, s, c, sub] = await Promise.all([
        sb.from("artworks").select("*").order("position", { ascending: true }),
        sb.from("services").select("*").order("position", { ascending: true }),
        sb.from("site_content").select("value").eq("key", "site").maybeSingle(),
        sb.from("subcategories").select("*").order("position", { ascending: true }),
      ]);
      if (!a.error && a.data.length) { artworks = a.data.map(fromDbArtwork); source.artworks = "db"; }
      if (!s.error && s.data.length) { services = s.data.map((r) => ({ ...r, includes: r.includes || [] })); source.services = "db"; }
      if (!c.error && c.data) { site = c.data.value; source.site = "db"; }
      if (!sub.error) subcategories = sub.data;
      [a, s, c, sub].forEach((r) => r.error && console.warn("Supabase:", r.error.message));
    }
    if (source.artworks === "starter") artworks = (window.STARTER_ARTWORKS || []).map(fromStarterArtwork);
    if (source.services === "starter") {
      services = (window.STARTER_SERVICES || []).map((s, i) => {
        const id = "starter-svc-" + i;
        (s.samples || []).forEach((title, j) => {
          const art = artworks.find((x) => x.title === title && !x.service_id);
          if (art) { art.service_id = id; art.service_position = j; }
        });
        return { ...s, id, position: i };
      });
    }
    services.forEach((s) => {
      s.photos = artworks.filter((a) => a.service_id === s.id).sort((x, y) => x.service_position - y.service_position);
    });
    return { artworks, services, subcategories, site: mergeSite(site), source };
  }

  /**
   * The artworks featured on Home. `list` is everything visible, in gallery order.
   * Dull pieces come before light ones, except when you pick them yourself.
   */
  function pickFeatured(list, cfg, first = "dull", n = 3) {
    const dullFirst = (l) => [...l.filter((a) => (a.tone === "light") === (first === "light")), ...l.filter((a) => (a.tone === "light") !== (first === "light"))];
    let picks = [];
    if (cfg?.mode === "pick") picks = (cfg.ids || []).map((id) => list.find((a) => a.id === id)).filter(Boolean);
    if (cfg?.mode === "recent") picks = dullFirst([...list].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))));
    if (cfg?.mode === "daily") { // same set for everyone all day, changes at midnight Philippine time
      const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila" }).format(new Date());
      picks = dullFirst(list.map((a) => [cyrb53(day + a.id), a]).sort((a, b) => a[0] - b[0]).map((x) => x[1]));
    }
    return [...new Set([...picks, ...dullFirst(list)])].slice(0, n); // always fills every spot
  }

  /** Newest year first, oldest last; artworks of the same year keep your order. No year goes last. */
  const byYear = (list) => list.map((a, i) => [a, i]).sort(([a, i], [b, j]) => (Number(b.year) || 0) - (Number(a.year) || 0) || i - j).map((x) => x[0]);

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

  const GATE_KEY = "rette-gate";
  window.Rette = {
    cfg, getSupabase, publicUrl, listenForSecret, loadContent, mergeSite, fromDbArtwork, pickFeatured, byYear, esc,
    CAT_LABEL, STATUS_LABEL, FRAMING_LABEL, CATEGORIES,
    openGate(tab = "") { sessionStorage.setItem(GATE_KEY, String(Date.now())); location.href = "admin.html" + (tab ? "#" + tab : ""); },
    gateIsOpen() { return Date.now() - Number(sessionStorage.getItem(GATE_KEY) || 0) < 30 * 60 * 1000; },
    closeGate() { sessionStorage.removeItem(GATE_KEY); },
  };
})();
