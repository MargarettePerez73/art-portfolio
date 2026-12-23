/* =========================================================
   Art of Rette — public site. All content comes from Supabase;
   starter-content.js is the fallback. The editor (editor.js) runs
   on top of this same page, so you edit exactly what visitors see.
   ========================================================= */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const { esc, CAT_LABEL, STATUS_LABEL } = Rette;
const MAX_FILES = 4;
const MAX_TOTAL_MB = 10; // FormSubmit limit for all attachments together

let DATA = { artworks: [], services: [], subcategories: [], site: Rette.mergeSite(null) };
const { FRAMING_LABEL, CATEGORIES } = Rette;
let galleryFilter = "all";
let galleryFolder = null; // the folder open inside a category tab (null = the category itself)
let routeCharacter = ""; // a character gallery is addressable and survives reloads
let EDITING = false; // true while the editor is open: hidden things show, empty things stay editable
let lbArtworkHash = "", lbDeepBaseHash = ""; // the open artwork's address, and the page it was opened from

/** Tells the editor the page was redrawn, so it can add its buttons again. */
function rendered() {
  if (rendered.queued) return;
  rendered.queued = true;
  queueMicrotask(() => { rendered.queued = false; document.dispatchEvent(new Event("rette:render")); });
}

/* ---------- masonry: artworks keep their own heights but are placed left to right, row by row ----------
   The gallery is a grid of thin rows; each artwork spans as many rows as it is tall, so the grid puts every next
   artwork in the first spot that frees up, reading across (CSS columns would fill each column top to bottom). */
const MASONRY = ".gallery:not(.home-recent-grid)";
function sizeArt(fig) {
  const grid = fig.parentElement;
  if (!grid?.matches(MASONRY) || !fig.offsetWidth) return;
  const unit = parseFloat(getComputedStyle(grid).gridAutoRows) || 4;
  const img = fig.querySelector("img");
  const loaded = !img || img.hidden || (img.complete && img.naturalWidth > 0);
  // not loaded yet: keep a 4:5 spot so the page doesn't jump around while pictures arrive
  const height = loaded ? fig.offsetHeight : Math.max(fig.offsetHeight, fig.offsetWidth * 1.25);
  const span = Math.max(1, Math.ceil((height + (parseFloat(getComputedStyle(fig).marginBottom) || 0)) / unit));
  if (fig.style.gridRowEnd !== `span ${span}`) fig.style.gridRowEnd = `span ${span}`;
}
const sizeGallery = (grid) => [...grid.children].forEach((el) => el.matches(".art") && sizeArt(el));
const masonryWatch = new ResizeObserver((entries) => entries.forEach((e) => sizeGallery(e.target))); // width changes, or a folded section opens
function layoutMasonry() {
  document.querySelectorAll(MASONRY).forEach((grid) => {
    if (!grid._masonry) { grid._masonry = true; masonryWatch.observe(grid); }
    sizeGallery(grid);
  });
}
document.addEventListener("rette:render", layoutMasonry);
document.addEventListener("load", (e) => { const fig = e.target.closest?.(".art"); if (e.target.tagName === "IMG" && fig) sizeArt(fig); }, true);
document.addEventListener("error", (e) => { const fig = e.target.closest?.(".art"); if (e.target.tagName === "IMG" && fig) requestAnimationFrame(() => sizeArt(fig)); }, true);

/* ---------------- helpers ---------------- */
/** A part of the address as plain text (left as it is when it isn't valid). */
const decode = (s) => { try { return decodeURIComponent(s || ""); } catch { return s || ""; } };
/** A pop-up closes with its ✕ button(s), or a click outside it. */
function closable(dialogSel, buttonSel) {
  const dialog = $(dialogSel);
  $$(buttonSel).forEach((b) => (b.onclick = () => dialog.close()));
  dialog.addEventListener("click", (e) => { if (e.target === dialog) dialog.close(); });
}
const CHEVRON = `<span class="sub-chev" aria-hidden="true"><svg viewBox="0 0 12 8" width="12" height="8"><path d="M1 1.5l5 5 5-5" stroke="currentColor" stroke-width="1.8" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg></span>`;
const serviceById = (id) => DATA.services.find((s) => s.id === id);
/** The characters tagged on an artwork. */
const charactersOf = (a) => DATA.site.artwork_characters?.[a?.id] || [];
/** "Format: Video" rows from [label, value] pairs (empty ones are left out). */
const factRows = (facts) => `<dl class="credit-rows">${facts.filter(Boolean).map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>`;
const folderOf = (id) => (id ? DATA.subcategories.find((s) => s.id === id) : null);
/** The folders from the top of the category down to this one. */
function folderPath(id) {
  const out = [];
  for (let f = folderOf(id), n = 0; f && n < 50; f = folderOf(f.parent_id), n++) out.unshift(f);
  return out;
}
/** Folders directly inside a folder (or at the top of a category). Hidden ones only in the editor. */
const folderKids = (cat, parent) => DATA.subcategories.filter((s) => s.category === cat && (s.parent_id || null) === (parent || null) && (EDITING || !s.hidden));
/** Is this folder, or a folder it's inside, hidden from visitors? */
const hiddenSub = (id) => folderPath(id).some((f) => f.hidden);
/** Is a folder this one, or inside it? */
const inFolder = (id, folderId) => folderPath(id).some((f) => f.id === folderId);
/** What visitors see in the gallery: an album without the pictures you hid from the Artwork page. */
const galleryArts = () => DATA.artworks.filter((a) => a.pics.length && !a.offSite).map((a) => {
  const pics = a.pics.filter((p) => p.show && !hiddenSub(p.subcategory_id));
  return pics.length === a.pics.length ? a : { ...a, pics, url: pics[0].url };
});
/** Pictures dated with only a year stay out of the Artwork gallery (for visitors); a post with none left isn't shown there. */
const hasMonth = (p) => !!Number(p?.month);
const datedOnly = (arts) => arts.map((a) => {
  const pics = a.pics.filter(hasMonth);
  return pics.length === a.pics.length ? a : pics.length ? { ...a, pics, url: pics[0].url } : null;
}).filter(Boolean);
/** What the gallery shows right now: in the editor, hidden artworks too (dimmed). */
const shownArts = () => (EDITING ? DATA.artworks.filter((a) => a.pics.length) : galleryArts());
/** One picture of a post with its final details: its own where set ("individual"), the post's everywhere else ("general"). */
function picOf(a, p) {
  if (p.own) { // its own full set of details ("Same as the post" unticked in the editor)
    const cat = p.category || a.cat;
    return {
      own: true, url: p.url, description: p.description || "", cat, title: p.title || a.title, year: p.year || a.year,
      month: p.month || null, day: p.day || null,
      show: p.show_in_gallery !== false, service_id: p.service_id || null, cta: p.cta_service || "auto",
      tone: toneOf(p), tone_label: p.tone === "other" ? String(p.tone_label || "").trim() : "",
      subcategory_id: p.subcategory_id || null, framing: p.framing || null,
      has_background: !!p.has_background, client_type: cat === "commission" ? p.client_type || null : null,
      client_name: cat === "commission" && p.client_type === "named" ? p.client_name || "" : "",
    };
  }
  return {
    url: p.url, description: p.description || "", cat: a.cat, title: a.title, year: a.year, tone: a.tone, tone_label: a.tone_label || "",
    month: DATA.site.artwork_dates?.[a.id]?.month || null, day: DATA.site.artwork_dates?.[a.id]?.day || null,
    show: a.show_in_gallery, service_id: a.service_id, cta: a.cta, subcategory_id: a.subcategory_id, framing: a.framing,
    has_background: a.has_background, client_type: a.client_type, client_name: a.client_name,
  };
}
/** Fills a.pics, leaving out pictures that sit in a hidden sub-category (the editor keeps them). */
function preparePics() {
  DATA.artworks.forEach((a) => {
    // the "Other" color style (sketch, line art, unfinished…) and its words are kept beside the site text
    const otherLabel = DATA.site.artwork_other_tones?.[a.id];
    if (otherLabel != null) { a.tone = "other"; a.tone_label = String(otherLabel).trim(); }
    else if (a.tone === "other") a.tone = "dull";
    const all = (a.images?.length ? a.images : [{ url: a.url }]).map((p) => picOf(a, p));
    a.offSite = all.every((p) => !p.show || hiddenSub(p.subcategory_id)); // visitors see none of its pictures
    a.pics = EDITING ? all : all.filter((p) => !hiddenSub(p.subcategory_id));
    if (a.pics.length) a.url = a.pics[0].url;
  });
}
const hasPrice = (s) => s.price != null && s.price !== "";
const priceText = (s) => hasPrice(s) ? `${s.price_prefix ? `<small>${esc(s.price_prefix)}</small>` : ""}${money(esc(s.currency || "$"), s.price)}` : "";

/* ---------- image loading indicator ---------- */
const imageLoaders = new Map();
const watchedImages = new WeakSet();
const hasImageSource = (img) => !!(img.getAttribute("src")?.trim() || img.getAttribute("srcset")?.trim());
function imageIsDecorative(img) {
  return img.closest("[data-image-loader-icon], .brand, .ico, .chip, .btn, .theme-btn, .qr-btn, .sign") ||
    /\/icons\//i.test(img.currentSrc || img.src || "");
}
/* The loader sits right next to its picture (in the same box), laid over it. So it scrolls with the page and with rows that
   scroll sideways by itself, never lagging behind, and whatever cuts off the picture cuts it off too. */
const loaderSizes = new ResizeObserver((entries) => entries.forEach((e) => updateImageLoader(e.target)));
function updateImageLoader(img) {
  const loader = imageLoaders.get(img);
  if (!loader) return;
  if (!hasImageSource(img) || img.complete || !img.isConnected) { // loaded, it never will, or it's gone
    const host = loader.parentElement;
    loader.remove(); imageLoaders.delete(img); loaderSizes.unobserve(img);
    if (host && !host.querySelector(":scope > .image-loading")) host.classList.remove("loader-host");
    return;
  }
  if (loader.parentElement !== img.parentElement) img.parentElement.append(loader); // its box was redrawn around it
  // its box holds it in place while it loads (or a box further out, beyond a row that scrolls, would)
  if (getComputedStyle(img.parentElement).position === "static") img.parentElement.classList.add("loader-host");
  // a cropped thumbnail is a bigger picture moved around inside its frame: cover the frame
  const crop = getComputedStyle(img).position === "absolute", box = crop ? img.parentElement : img;
  const width = crop ? box.clientWidth : img.offsetWidth, height = crop ? box.clientHeight : img.offsetHeight;
  loader.hidden = width < 76 || height < 54;
  if (loader.hidden) return;
  loader.style.left = `${crop ? 0 : img.offsetLeft}px`;
  loader.style.top = `${crop ? 0 : img.offsetTop}px`;
  loader.style.width = `${width}px`;
  loader.style.height = `${height}px`;
  loader.style.borderRadius = getComputedStyle(box).borderRadius;
}
function trackImage(img, sourceChanged = false) {
  if (!(img instanceof HTMLImageElement)) return;
  if (imageIsDecorative(img)) return;
  if (!watchedImages.has(img)) {
    watchedImages.add(img);
    img.addEventListener("load", () => updateImageLoader(img));
    img.addEventListener("error", () => updateImageLoader(img));
  }
  if (sourceChanged && imageLoaders.has(img)) {
    imageLoaders.get(img).remove(); imageLoaders.delete(img);
  }
  if (!hasImageSource(img) || (img.complete && img.naturalWidth) || !img.parentElement) { updateImageLoader(img); return; }
  if (!imageLoaders.has(img)) {
    const loader = document.createElement("span");
    loader.className = "image-loading";
    loader.setAttribute("aria-hidden", "true");
    loader.innerHTML = '<img class="loader-fish only-dark" src="icons/fishbone-white.png" data-image-loader-icon alt=""><img class="loader-fish only-light" src="icons/fishbone-black.png" data-image-loader-icon alt=""><span>Loading...</span>';
    img.parentElement.append(loader);
    imageLoaders.set(img, loader);
    loaderSizes.observe(img);
  }
  updateImageLoader(img);
}
function refreshImageLoaders() { imageLoaders.forEach((_, img) => updateImageLoader(img)); }
function initImageLoading() {
  document.querySelectorAll("img").forEach((img) => trackImage(img));
  const observer = new MutationObserver((records) => records.forEach((record) => {
    if (record.type === "attributes") { trackImage(record.target, true); return; }
    record.addedNodes.forEach((node) => {
      if (node instanceof HTMLImageElement) trackImage(node);
      else if (node.querySelectorAll) node.querySelectorAll("img").forEach((img) => trackImage(img));
    });
  }));
  observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["src", "srcset"] });
  window.addEventListener("resize", refreshImageLoaders, { passive: true });
}

/* ---------- peso prices: set by the payment method, not by who is paying ----------
   GCash / MariBank pay the peso price; PayPal and the rest pay the dollar price, whoever is paying. */
const PESO = "₱";
const PESO_GUESS = /gcash|maribank|maya|gotyme|bdo|bpi|unionbank|instapay/i; // until you switch a group on or off yourself
const isPesoGroup = (g) => (g.peso !== undefined ? !!g.peso : PESO_GUESS.test(g.methods || ""));
const splitMethods = (m) => String(m || "").split(",").map((x) => x.trim()).filter(Boolean);
const pesoMethods = () => (DATA.site.payment.method_groups || []).filter(isPesoGroup).flatMap((g) => splitMethods(g.methods));
const otherMethods = () => (DATA.site.payment.method_groups || []).filter((g) => !isPesoGroup(g)).flatMap((g) => splitMethods(g.methods));
const money = (cur, n) => `${cur}${Number(n).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
/** "GCash or MariBank" */
const orList = (list) => (list.length < 2 ? list.join("") : `${list.slice(0, -1).join(", ")} or ${list[list.length - 1]}`);
/** A service's peso price: its own, if you set one; else its dollar price × your peso rate, rounded to ₱10. */
function localPrice(s) {
  if (!hasPrice(s)) return null;
  const own = DATA.site.payment.local_prices?.[s.id];
  if (own !== undefined && own !== null && own !== "") return Number(own);
  const rate = Number(DATA.site.payment.local_rate);
  if (!(rate > 0) || (s.currency || "$") !== "$") return null;
  return Math.round((s.price * rate) / 10) * 10;
}
/** The small "₱500 with GCash or MariBank" line under a price. */
function localText(s) {
  const lp = localPrice(s), methods = pesoMethods();
  if (lp == null || !methods.length) return "";
  return `<span class="price-local">${s.price_prefix ? `${esc(s.price_prefix)} ` : ""}<b>${money(PESO, lp)}</b> with ${esc(orList(methods))}</span>`;
}
const MONOGRAMS = { vgen: "VG", "ko-fi": "KF", kofi: "KF", x: "X", twitter: "X", instagram: "IG", facebook: "FB", deviantart: "DA",
  youtube: "YT", tiktok: "TT", twitch: "TW", tumblr: "TB", bluesky: "BS", discord: "DC", patreon: "PT", pixiv: "PX", threads: "TH", gmail: "@" };
const monogram = (name) => {
  const key = name.toLowerCase().split(/[\s/]+/).find((w) => MONOGRAMS[w]);
  if (key) return MONOGRAMS[key];
  const words = name.split(/\s+/).filter(Boolean);
  return (words.length > 1 ? words[0][0] + words[1][0] : name.slice(0, 2)).toUpperCase();
};
/* Brand icons in icons/ (Simple Icons, free CC0; VGen's own app icon). Matched by link first, then name. */
const ICONS = [
  [/vgen\.co|\bvgen\b/, "vgen.png"], [/ko-?fi/, "kofi.svg"], [/buymeacoffee/, "buymeacoffee.svg"],
  [/(^|\/\/|\.|\s)(x|twitter)\.com|\btwitter\b|^x\b/, "x.svg"], [/instagram/, "instagram.svg"], [/facebook|fb\.com/, "facebook.svg"],
  [/deviantart/, "deviantart.svg"], [/youtu\.?be/, "youtube.svg"], [/tiktok/, "tiktok.svg"], [/twitch/, "twitch.svg"],
  [/tumblr/, "tumblr.svg"], [/bsky|bluesky/, "bluesky.svg"], [/discord/, "discord.svg"], [/patreon/, "patreon.svg"],
  [/pixiv/, "pixiv.svg"], [/threads\.net|\bthreads\b/, "threads.svg"], [/mailto:|gmail/, "gmail.svg"],
  [/gcash/, "gcash.png"], [/mari\s?bank/, "maribank.png"], [/paypal/, "paypal.svg"],
];
const iconFile = (name, url = "") => {
  const hay = `${url} ${name}`.toLowerCase();
  return ICONS.find(([re]) => re.test(hay))?.[1];
};
/** <span class="ico"> with the brand icon, or initials if there's no icon for it. */
const iconHtml = (name, url) => {
  const file = iconFile(name, url);
  return `<span class="ico ${file ? "has-img" : ""}">${file ? `<img src="icons/${file}" alt="" loading="lazy" />` : esc(monogram(name))}</span>`;
};
const gmailLink = (to, subject = "", body = "") =>
  `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(to)}&su=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
/** Update the #part of the address without reloading or jumping (uses the full URL so it works everywhere). */
const setHash = (h) => history.replaceState(null, "", location.href.split("#")[0] + "#" + h);
const get = (obj, path) => path.split(".").reduce((o, k) => (o == null ? o : o[k]), obj);

/* the header's height, so the where-you-are bar can stick right under it */
{
  const nav = $(".nav");
  const setNavH = () => document.documentElement.style.setProperty("--nav-h", `${nav.offsetHeight}px`);
  setNavH(); new ResizeObserver(setNavH).observe(nav);
}

function toast(msg, html = false) {
  const t = $("#toast");
  t[html ? "innerHTML" : "textContent"] = msg; t.hidden = false;
  clearTimeout(toast.timer); toast.timer = setTimeout(() => (t.hidden = true), html ? 12000 : 6000);
}

/* ---------------- routing ---------------- */
const ROUTES = ["home", "commission", "service", "proofs", "queue", "artwork", "projects", "terms", "contact"];
function currentRoute() {
  const parts = location.hash.slice(1).split("/");
  let [route, arg, sub] = parts;
  if (route === "arts") route = "artwork"; // old links keep working
  if (route === "rules") { route = "terms"; arg ||= "art-usage"; }
  if (route === "payment") { route = "terms"; arg ||= "payment"; }
  return { route: ROUTES.includes(route) ? route : "home", arg, sub, parts };
}
function showRoute() {
  const { route, arg, sub, parts } = currentRoute();
  if (route === "service" && !renderServiceDetail(arg)) { location.replace("#commission"); return; }
  // Opening, flipping through or closing an artwork only changes "/view/<id>" in the address:
  // the gallery behind it stays as it is, scrolled where you left it.
  const hash = location.hash, prevHash = showRoute.lastHash;
  showRoute.lastHash = hash;
  const galleryOf = (h) => String(h || "").replace(/\/view\/[^/]*$/, "").replace(/\/root$/, "");
  if (route === "artwork" && showRoute.last === "artwork" && prevHash !== undefined && hash !== prevHash && galleryOf(hash) === galleryOf(prevHash)) {
    const view = hash.match(/\/view\/([^/]+)$/);
    if (!view) { if (lb.open && lbArtworkHash) lb.close(); return; } // closed (or Back): nothing to redraw
    if (lb.open && lbList[lbIndex]?.id === decode(view[1])) return; // the viewer is already showing it
  }
  const inGallery = route === "artwork" && showRoute.last === "artwork"; // moving between folders: stay at the gallery
  const inProject = route === "projects" && !!arg && showRoute.last === `projects/${arg}`; // between the albums of one project
  showRoute.last = route === "projects" && arg ? `projects/${arg}` : route;
  const page = $(`[data-page="${route}"]`);
  if (!page) return;
  // Switch pages before drawing gallery content so a rendering error cannot leave the old page visible.
  $$(".page").forEach((p) => (p.hidden = p.dataset.page !== route));
  renderProjects();
  const navRoute = ["service", "proofs", "queue"].includes(route) ? "commission"
    : route === "terms" && arg === "payment" ? "payment" : route;
  $$(".tab").forEach((t) => {
    const on = t.dataset.route === navRoute;
    t.classList.toggle("is-active", on);
    t.setAttribute("aria-current", on ? "page" : "false");
  });
  if (route === "artwork") {
    // #artwork/<category>/<folder, or "root">, then maybe /character/<name>, then maybe /view/<artwork>.
    // Also #artwork/view/<artwork> and #artwork/characters/<name> (wherever that character is).
    let category = CATEGORIES.includes(arg) ? arg : "all", folder = sub && sub !== "root" ? sub : "", viewId = "";
    routeCharacter = "";
    if (arg === "view") viewId = sub;
    else if (parts[3] === "view") viewId = parts[4];
    else if (parts[3] === "character" && parts[4]) {
      routeCharacter = decode(parts[4]);
      if (category === "all") category = "oc";
      if (parts[5] === "view") viewId = parts[6];
    } else if (arg === "characters" && sub) {
      routeCharacter = decode(sub);
      ({ category, folder } = characterPlacement(routeCharacter));
    }
    galleryFilter = category;
    galleryFolder = (category !== "all" && folder) || null;
    const base = routeCharacter ? `artwork/${category}/${folder || "root"}/character/${encodeURIComponent(routeCharacter)}`
      : category === "all" ? "artwork" : `artwork/${category}${folder ? `/${folder}` : ""}`;
    if (routeCharacter) resetRefineState();
    if (arg === "characters" && routeCharacter) setHash(base);
    try {
      renderGallery();
    } catch (error) {
      console.error("Could not render artwork gallery:", error);
      if (!$("#gallery .art")) {
        $("#gallery").innerHTML = `<div class="empty-state"><p class="muted">Gallery error: ${esc(error?.message || error)}. Check the browser console for details.</p></div>`;
      }
    }
    if (viewId) {
      const id = decode(viewId), art = shownArts().find((item) => item.id === id);
      if (art) {
        lbDeepBaseHash = `#${base}`;
        lbArtworkHash = location.hash;
        if (!lb.open || lbList[lbIndex]?.id !== art.id) openLightbox([art], 0);
      } else setHash(base);
    } else if (lb.open && lbArtworkHash) {
      lb.close();
    }
  } else {
    routeCharacter = "";
    if (lb.open && lbArtworkHash) lb.close();
  }
  if (!inGallery && !inProject) { page.style.animation = "none"; page.offsetHeight; page.style.animation = ""; }
  const bar = $(".art-bar").getBoundingClientRect().top + scrollY - 90;
  const termsSection = route === "terms" && arg ? document.getElementById(arg) : null;
  if (termsSection) window.scrollTo({ top: termsSection.getBoundingClientRect().top + scrollY - guideOffset(), behavior: "smooth" });
  else if (inProject && $("#project-gallery")) window.scrollTo({ top: $("#project-gallery").getBoundingClientRect().top + scrollY - 96 });
  else window.scrollTo({ top: inGallery ? Math.min(scrollY, bar) : 0 });
  requestAnimationFrame(refreshImageLoaders);
  requestAnimationFrame(syncGuideTabs);
  syncFilterUrl(); // the filters are in the address only on the Artwork page
  rendered();
}
window.addEventListener("hashchange", showRoute);

/* ---------- Guidelines shortcuts: the bar sticks under the header and lights up the section you're reading ---------- */
/** How far below the top of the window a section lands: under the header and the shortcuts bar. */
const guideOffset = () => $(".nav").offsetHeight + ($("#guide-tabs")?.offsetHeight || 0) + 20;
const GUIDE_IDS = ["art-usage", "terms-and-conditions", "payment"];
function syncGuideTabs() {
  const tabs = $("#guide-tabs");
  if (!tabs || tabs.closest("[hidden]")) return;
  const line = guideOffset() + 8;
  const atBottom = innerHeight + scrollY >= document.documentElement.scrollHeight - 4;
  // the last section whose top has passed under the bar (the last one too once you reach the bottom of the page)
  let current = GUIDE_IDS[0];
  GUIDE_IDS.forEach((id) => { const el = document.getElementById(id); if (el && el.getBoundingClientRect().top <= line) current = id; });
  if (atBottom) current = GUIDE_IDS[GUIDE_IDS.length - 1];
  $$("[data-guide]", tabs).forEach((a) => (a.dataset.guide === current ? a.setAttribute("aria-current", "true") : a.removeAttribute("aria-current")));
}
{
  let ticking = false;
  window.addEventListener("scroll", () => {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => { ticking = false; syncGuideTabs(); });
  }, { passive: true });
  // tapping the section you came from again still takes you there (the address doesn't change, so there's no hashchange)
  $("#guide-tabs")?.addEventListener("click", (e) => {
    const a = e.target.closest("[data-guide]");
    if (!a || location.hash !== a.getAttribute("href")) return;
    e.preventDefault();
    const el = document.getElementById(a.dataset.guide);
    if (el) window.scrollTo({ top: el.getBoundingClientRect().top + scrollY - guideOffset(), behavior: "smooth" });
  });
}

/** Redraws everything from DATA, staying where you are (used by the editor after each change). */
function refresh() {
  const y = scrollY;
  holdGalleryHeight();
  preparePics();
  renderSite();
  renderServices();
  renderGallery();
  renderQueue();
  const { route, arg } = currentRoute();
  if (route === "service" && !renderServiceDetail(arg)) location.replace("#commission");
  if (scrollY !== y) window.scrollTo({ top: y, behavior: "instant" });
  rendered();
}
/** While the gallery is redrawn its pictures reload and have no height for a moment, which would pull the page up:
 *  it keeps its old height until they're back (at most a few seconds). */
function holdGalleryHeight() {
  const g = $("#gallery"), h = g.offsetHeight;
  if (!h) return;
  g.style.minHeight = `${h}px`;
  clearTimeout(holdGalleryHeight.timer);
  const release = () => { clearTimeout(holdGalleryHeight.timer); g.style.minHeight = ""; };
  holdGalleryHeight.timer = setTimeout(release, 4000);
  requestAnimationFrame(() => Promise.all($$("#gallery img").filter((img) => !img.complete)
    .map((img) => new Promise((done) => { img.addEventListener("load", done, { once: true }); img.addEventListener("error", done, { once: true }); })))
    .then(() => { if (g.style.minHeight === `${h}px`) release(); }));
}

/* ---------------- render: site text ---------------- */
/** [item, index] pairs of a list: empty ones are skipped, except in the editor (so they can be filled in). */
const kept = (list, ok = Boolean) => (list || []).map((x, i) => [x, i]).filter(([x]) => EDITING || ok(x));
/** <li> items of a list of text (data-i lets the editor find each one). */
const listHtml = (items) => kept(items).map(([t, i]) => `<li data-i="${i}">${esc(t)}</li>`).join("");
const LOCK = `<svg class="lock" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path class="shackle" d="M7.5 10.5V8a4.5 4.5 0 0 1 9 0v2.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><rect x="4.5" y="10.5" width="15" height="10.5" rx="2.6" fill="currentColor"/><circle cx="12" cy="15.4" r="1.6" fill="#17181b"/></svg>`;

/** Which services a process card is for: "regular", "skeb" (Skeb / Surprise services) or "none". */
const flowKind = (f) => f.kind || (/skeb|surprise/i.test(f.title || "") ? "skeb" : "regular");
const FLOW_FOR = { regular: "Shown on regular services", skeb: "Shown on Skeb / Surprise services", none: "Not shown on service pages" };
/** Commission process cards: each step in order, payment steps locked until paid. */
function processHtml(site) {
  return kept(site.payment.flows, (f) => f.title || (f.steps || []).length).map(([f, fi]) => flowCard(f, fi, site)).join("");
}
/** One process card. plain: just to read (a service page), not editable there. */
function flowCard(f, fi, site, plain = false) {
  return `
    <article class="flow panel gloss" ${plain ? "" : `data-i="${fi}"`}>
      ${EDITING && !plain ? `<span class="flow-for">${FLOW_FOR[flowKind(f)]}</span>` : ""}
      <header class="flow-head">
        <h3 data-f="title" data-ph="Process name">${esc(f.title)}</h3>
        ${f.note || EDITING ? `<span class="flow-note" data-f="note" data-ph="Short note (optional)">${esc(f.note)}</span>` : ""}
      </header>
      <ol class="flow-steps" ${plain ? "" : `data-items="payment.flows.${fi}.steps" data-extra="pay"`}>${kept(f.steps, (s) => s.text).map(([s, si], n) => `
        <li class="flow-step ${s.pay ? "is-pay" : ""}" ${plain ? "" : `data-i="${si}"`} style="--d:${n * 90}ms">
          <span class="flow-num">${s.pay ? LOCK : n + 1}</span>
          <span class="flow-text" data-f="text" data-ph="Step">${esc(s.text)}</span>
          ${s.pay ? `<small class="flow-unlock">${esc(site.payment.unlock_label || "Unlocks the next step")}</small>` : ""}
        </li>`).join("")}
      </ol>
    </article>`;
}

function renderSite() {
  const site = DATA.site;
  $$("[data-bind]").forEach((el) => {
    const v = get(site, el.dataset.bind);
    el.textContent = v ?? "";
    if (el.tagName === "P") el.hidden = !v && !EDITING;
  });
  // fixed wording (headings, buttons…) that can be reworded in the editor; the page's own text is the default
  $$("[data-t]").forEach((el) => {
    el.dataset.def ??= el.textContent.trim();
    el.textContent = site.texts?.[el.dataset.t] || el.dataset.def;
  });
  document.title = `Art of ${site.profile.name}`;

  $("#stats").innerHTML = kept(site.profile.stats, (s) => s.value)
    .map(([s, i]) => `<div data-i="${i}"><dt data-f="value" data-ph="5.0★">${esc(s.value)}</dt><dd data-f="label" data-ph="label">${esc(s.label)}</dd></div>`).join("");

  // socials + platforms (both Home and Contact)
  const socials = kept(site.contact.socials, (s) => s.url).map(([s, i]) => `
    <a class="social gloss" href="${esc(s.url)}" target="_blank" rel="noopener" data-i="${i}">
      ${iconHtml(s.name, s.url)}
      <span><b>${esc(s.name)}</b><small>${esc(s.handle)}</small></span>
    </a>`).join("");
  $$("[data-socials]").forEach((el) => (el.innerHTML = socials));

  const email = site.contact.email;
  const platforms = kept(site.contact.platforms, (p) => p.url).map(([p, i]) => `
    <a class="platform gloss" href="${esc(p.url)}" target="_blank" rel="noopener" data-i="${i}">
      <span class="p-name">${iconHtml(p.name, p.url)}${esc(p.name)}</span>
      <span class="p-desc">${esc(p.desc)}</span>
      <span class="p-go">${esc((p.url || "").replace(/^https?:\/\/(www\.)?/, ""))} ↗</span>
    </a>`).join("") + (email ? `
    <a class="platform gloss" href="${gmailLink(email, "Commission inquiry")}" target="_blank" rel="noopener">
      <span class="p-name">${iconHtml("Gmail", "mailto:")}Gmail</span>
      <span class="p-desc">${esc(site.contact.note || "Send me an email.")}</span>
      <span class="p-go">${esc(email)} →</span>
    </a>` : "");
  $$("[data-platforms]").forEach((el) => (el.innerHTML = platforms));
  $("#mail-big").href = gmailLink(email, "Hello Rette!");

  // rules
  $("#cando").innerHTML = `
    <article class="panel gloss cando-col yes"><h2 class="panel-title"><span>✔</span> <span data-t="rules.can">Can do</span></h2><ul data-list="rules.can">${listHtml(site.rules.can)}</ul></article>
    <article class="panel gloss cando-col maybe"><h2 class="panel-title"><span>◐</span> <span data-t="rules.try">Will try</span></h2><ul data-list="rules.try">${listHtml(site.rules.try)}</ul></article>
    <article class="panel gloss cando-col no"><h2 class="panel-title"><span>✕</span> <span data-t="rules.cannot">Cannot do</span></h2><ul data-list="rules.cannot">${listHtml(site.rules.cannot)}</ul></article>`;
  $$("#cando [data-t]").forEach((el) => (el.textContent = site.texts?.[el.dataset.t] || el.textContent));

  // terms & conditions
  const sections = kept(site.rules.sections, (s) => s.title || (s.items || []).length);
  $("#terms-wrap").hidden = !sections.length && !EDITING;
  $("#terms").innerHTML = sections.map(([s, i]) => `
    <article class="panel gloss term ${s.tone === "yes" ? "yes" : s.tone === "no" ? "no" : ""}" data-i="${i}">
      <h3 class="term-title">${s.tone === "yes" ? "<span>✔</span>" : s.tone === "no" ? "<span>✕</span>" : ""}<span data-f="title" data-ph="Section title">${esc(s.title)}</span></h3>
      ${s.intro || EDITING ? `<p class="term-intro" data-f="intro" data-ph="Intro sentence (optional)">${esc(s.intro)}</p>` : ""}
      ${kept(s.items).length || EDITING ? `<ul data-list="rules.sections.${i}.items">${listHtml(s.items)}</ul>` : ""}
      ${s.note || EDITING ? `<p class="term-note" data-f="note" data-ph="Closing note (optional)">${esc(s.note)}</p>` : ""}
    </article>`).join("");

  $$('[data-list="payment.terms"]').forEach((el) => (el.innerHTML = listHtml(site.payment.terms)));

  // payment
  $$("[data-process]").forEach((el) => (el.innerHTML = processHtml(site)));
  $$("[data-process-wrap]").forEach((el) => (el.hidden = !el.querySelector(".flow")));
  const groups = methodGroups(site);
  const pesoOn = DATA.services.some((s) => localPrice(s) != null) && pesoMethods().length > 0; // peso prices are in use
  $("#pay-methods").innerHTML = groups.map((g) => `
    <div class="method-group" data-i="${g.i}">
      ${g.label || pesoOn ? `<h3>${esc(g.label)}${pesoOn ? `<span class="rate-tag ${g.peso ? "is-peso" : ""}">${g.peso ? "₱ peso price" : "$ dollar price"}</span>` : ""}</h3>` : ""}
      <div class="methods-chips">${g.methods.map((m) => `<span class="chip gloss">${iconFile(m) ? `<img src="icons/${iconFile(m)}" alt="" />` : ""}${esc(m)}</span>`).join("")}</div>
    </div>`).join("");
  const quickMethods = groups.flatMap((g) => g.methods).join(" · ");
  $$(".quick-methods").forEach((el) => (el.textContent = quickMethods));
  const others = otherMethods();
  $("#peso-note").hidden = !pesoOn;
  $("#peso-note").textContent = pesoOn ? `Peso (₱) prices are only for ${orList(pesoMethods())} payments.${others.length ? ` ${orList(others)} use${others.length === 1 ? "s" : ""} the dollar price, whoever is paying, because of transfer fees.` : ""} VGen commissions are paid on VGen.` : "";
  const rate = Number(site.payment.local_rate);
  $("#peso-rate").hidden = !EDITING;
  $("#peso-rate").textContent = rate > 0 ? `Peso rate: ₱${rate} for every $1 (so $10 = ₱${Math.round(10 * rate / 10) * 10}). Dollar prices convert by themselves, rounded to ₱10; a service can have its own peso price.`
    : "Peso prices are off. Set a peso rate to show them.";

  // support me: Ko-fi link + QR pop-ups
  const supportUrl = site.payment.support_url;
  const qrs = kept(site.payment.support_qr, (q) => q.name && q.image_path);
  const paypal = site.payment.paypal_email;
  $("#support-card").hidden = !supportUrl && !qrs.length && !paypal && !EDITING;
  $("#paypal-btn").hidden = !paypal && !EDITING;
  $("#paypal-btn").classList.toggle("is-empty", !paypal);
  $("#paypal-email").textContent = paypal || "";
  $("#kofi-btn").hidden = !supportUrl && !EDITING;
  $("#kofi-btn").classList.toggle("is-empty", !supportUrl);
  $("#kofi-btn").href = supportUrl || "#contact";
  $("#kofi-btn img").src = `icons/${(supportUrl && iconFile("", supportUrl)) || "kofi.svg"}`;
  $("#kofi-sub").textContent = supportUrl ? supportUrl.replace(/^https?:\/\/(www\.)?/, "") : "No link yet";
  $("#qr-btns").innerHTML = qrs.map(([q, i]) => `
    <button class="qr-btn gloss ${q.image_path ? "" : "is-empty"}" type="button" data-qr="${i}" data-i="${i}">${iconFile(q.name) ? `<img src="icons/${iconFile(q.name)}" alt="" />` : ""}${esc(q.name || "New QR")}</button>`).join("");
  $("#qr-btns").onclick = (e) => {
    const q = site.payment.support_qr[e.target.closest("[data-qr]")?.dataset.qr];
    if (q?.image_path) openQr(q);
  };

  renderProofs();
  renderProjects();
  rendered();
}

/* ---------------- projects: videos and books, their photo albums, and credits with link previews ---------------- */
const PROJECT_KIND = { video: "Video project", book: "Book / manga" };
const projectKind = (p) => (p?.kind === "book" ? "book" : "video");
const projectPhotos = (p) => (p?.photos || []).filter((photo) => photo?.path);
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const LOOSE_ALBUM = "more";
/** A project's photos sorted into its albums: named albums in order, then the photos that aren't in one. */
function projectAlbums(project) {
  const photos = projectPhotos(project);
  const named = (project.albums || []).filter((a) => a?.id).map((a) => ({ id: a.id, name: a.name || "Untitled album", photos: photos.filter((ph) => ph.album === a.id) }));
  const known = new Set(named.map((a) => a.id));
  const loose = photos.filter((ph) => !ph.album || !known.has(ph.album));
  return { named, loose, all: photos };
}
function safeProjectUrl(value) {
  try { const url = new URL(value); return /^https?:$/.test(url.protocol) ? url.href : ""; }
  catch { return ""; }
}
const URL_IN_TEXT = /https?:\/\/[^\s<>"]+/g;
const HAS_URL = /https?:[/][/]/i;
const trimUrl = (u) => u.replace(/[.,;:!?'"）)\]」』】>]+$/, "");
const prettyUrl = (u) => u.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "");
/* A character mentioned in a project's text is kept as an invisible mark, "@", the name, and a closing mark.
   Only picking a name from the editor's suggestions makes one, so typing "@someone" by hand stays plain text. */
const MENTION_OPEN = "\u2063", MENTION_CLOSE = "\u2064";
const MENTION_RE = /\u2063@([^\u2063\u2064\n]{1,60})\u2064/g;
const MENTION_SPLIT = /\u2063@([^\u2063\u2064\n]{1,60})\u2064/;
const mentionToken = (name) => `${MENTION_OPEN}@${name}${MENTION_CLOSE}`;
const stripMentionMarks = (text) => String(text || "").replace(/[\u2063\u2064]/g, "");
/** A mention as a highlighted name that opens a small card about the character (plain text if the character is gone). */
function mentionHtml(name, names = characterNameMap()) {
  const known = names.get(characterFolderKey(name));
  return known ? `<button type="button" class="mention" data-mention="${esc(known)}" aria-haspopup="dialog" aria-expanded="false">@${esc(known)}</button>` : esc(`@${name}`);
}
/** Text with its web addresses turned into links, and its character mentions highlighted. */
function linkifyText(text) {
  const names = characterNameMap();
  return String(text || "").split(MENTION_SPLIT).map((part, k) => (k % 2 ? mentionHtml(part, names) : linkifyUrls(stripMentionMarks(part)))).join("");
}
/** Web addresses turned into links. In an artwork's description (highlight) they stand out, and "www.…" counts too. */
const ART_URL_IN_TEXT = /\b(?:https?:\/\/|www\.)[^\s<>"]+/gi;
function linkifyUrls(text, highlight = false) {
  text = String(text || "");
  let out = "", last = 0;
  for (const m of text.matchAll(highlight ? ART_URL_IN_TEXT : URL_IN_TEXT)) {
    const raw = trimUrl(m[0]), href = safeProjectUrl(raw.replace(/^www\./i, "https://www."));
    out += esc(text.slice(last, m.index));
    out += href ? `<a${highlight ? ' class="desc-link"' : ""} href="${esc(href)}" target="_blank" rel="noopener${highlight ? " noreferrer" : ""}">${esc(prettyUrl(raw).replace(/^www\./i, ""))}</a>` : esc(raw);
    last = m.index + raw.length;
  }
  return out + esc(text.slice(last));
}

/* ----- what a link points to, and a picture for it ----- */
const SITE_NAMES = [[/youtu\.?be/, "YouTube"], [/nicovideo|nico\.ms/, "Niconico"], [/vimeo/, "Vimeo"], [/spotify/, "Spotify"], [/soundcloud/, "SoundCloud"],
  [/bandcamp/, "Bandcamp"], [/(^|\.)x\.com|twitter/, "X"], [/instagram/, "Instagram"], [/tiktok/, "TikTok"], [/pixiv/, "pixiv"], [/bilibili/, "bilibili"],
  [/vgen/, "VGen"], [/ko-?fi/, "Ko-fi"], [/deviantart/, "DeviantArt"], [/tumblr/, "Tumblr"], [/bsky/, "Bluesky"], [/twitch/, "Twitch"], [/patreon/, "Patreon"],
  [/webtoons/, "WEBTOON"], [/tapas/, "Tapas"], [/amazon/, "Amazon"], [/booth\.pm/, "BOOTH"], [/itch\.io/, "itch.io"], [/apple\.com/, "Apple"]];
function youtubeId(url) {
  const host = url.hostname.replace(/^(www|m|music)\./, "");
  const id = host === "youtu.be" ? url.pathname.split("/")[1]
    : ["youtube.com", "youtube-nocookie.com"].includes(host)
      ? url.pathname.match(/^\/watch\/?$/) ? url.searchParams.get("v") : url.pathname.match(/^\/(?:embed|shorts|live|v)\/([^/]+)/)?.[1]
      : "";
  return /^[\w-]{11}$/.test(id || "") ? id : "";
}
/** Everything we can tell about a link without asking anyone: its site, a picture, and a player if it has one. */
function linkInfo(href) {
  let url;
  try { url = new URL(href); } catch { return null; }
  if (!/^https?:$/.test(url.protocol)) return null;
  const host = url.hostname.replace(/^(www|m|sp)\./, "");
  const site = SITE_NAMES.find(([re]) => re.test(host))?.[1] || host;
  const base = { href: url.href, host, site, type: "web", thumb: "", embed: "", label: "", oembed: "" };
  const yt = youtubeId(url);
  if (yt) return { ...base, site: host.startsWith("music.") ? "YouTube Music" : "YouTube", type: "video", vertical: /^\/shorts\//.test(url.pathname), thumb: `https://i.ytimg.com/vi/${yt}/hqdefault.jpg`,
    embed: `https://www.youtube-nocookie.com/embed/${yt}`, label: "YouTube video", oembed: `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${yt}`)}` };
  if (/(^|\.)nicovideo\.jp$|^nico\.ms$/.test(url.hostname)) {
    const video = url.pathname.match(/^\/(?:watch\/)?((?:sm|nm|so)(\d+))/);
    if (video) return { ...base, type: "video", thumb: video[1].startsWith("so") ? "" : `https://nicovideo.cdn.nimg.jp/thumbnails/${video[2]}/${video[2]}`,
      embed: `https://embed.nicovideo.jp/watch/${video[1]}`, label: `Niconico video · ${video[1]}` };
    const user = url.pathname.match(/^\/user\/(\d+)/);
    if (user) return { ...base, type: "profile", thumb: `https://secure-dcdn.cdn.nimg.jp/nicoaccount/usericon/${Math.floor(user[1] / 10000)}/${user[1]}.jpg`, label: "Niconico profile" };
  }
  if (/(^|\.)tiktok\.com$/.test(url.hostname)) {
    const id = url.pathname.match(/\/(?:video|v)\/(\d+)/)?.[1];
    return { ...base, site: "TikTok", type: id ? "video" : "web", vertical: true, embed: id ? `https://www.tiktok.com/embed/v2/${id}` : "", label: id ? "TikTok video" : "" };
  }
  if (/(^|\.)instagram\.com$/.test(url.hostname)) {
    const [, kind, id] = url.pathname.match(/\/(reels?|p|tv)\/([\w-]+)/) || [];
    if (id) return { ...base, site: "Instagram", type: "video", vertical: kind !== "p", embed: `https://www.instagram.com/${kind === "reels" ? "reel" : kind}/${id}/embed/`, label: "Instagram post" };
  }
  if (/vimeo\.com$/.test(host)) {
    const id = url.pathname.match(/^\/(?:video\/)?(\d+)/)?.[1];
    return { ...base, type: id ? "video" : "web", embed: id ? `https://player.vimeo.com/video/${id}` : "", label: id ? "Vimeo video" : "",
      oembed: id ? `https://vimeo.com/api/oembed.json?url=${encodeURIComponent(url.href)}` : "" };
  }
  if (host === "open.spotify.com") return { ...base, type: "music", label: "Listen on Spotify", oembed: `https://open.spotify.com/oembed?url=${encodeURIComponent(url.href)}` };
  if (/soundcloud\.com$/.test(host)) return { ...base, type: "music", label: "Listen on SoundCloud", oembed: `https://soundcloud.com/oembed?format=json&url=${encodeURIComponent(url.href)}` };
  if (/bandcamp\.com$/.test(host)) return { ...base, type: "music" };
  return { ...base, oembed: `https://api.microlink.io/?url=${encodeURIComponent(url.href)}` }; // any other page: its preview picture and title
}
/* titles and pictures fetched for links, kept for a week so each visit doesn't ask again.
   Older ones are dropped, and only the newest 150 are kept, so the browser's storage stays small. */
const LINK_META_KEY = "rette-link-meta-v1", LINK_META_DAYS = 7 * 864e5;
const linkMetaCache = (() => {
  try {
    const fresh = Object.entries(JSON.parse(localStorage.getItem(LINK_META_KEY) || "{}"))
      .filter(([, m]) => Date.now() - m?.t < LINK_META_DAYS).sort((x, y) => y[1].t - x[1].t).slice(0, 150);
    return Object.fromEntries(fresh);
  } catch { return {}; }
})();
const linkMetaPending = new Map();
function fetchLinkMeta(info) {
  if (!info?.oembed) return Promise.resolve(null);
  const hit = linkMetaCache[info.href];
  if (hit && Date.now() - hit.t < LINK_META_DAYS) return Promise.resolve(hit);
  if (linkMetaPending.has(info.href)) return linkMetaPending.get(info.href);
  const job = fetch(info.oembed).then((r) => (r.ok ? r.json() : null)).then((j) => {
    const d = j?.data || j || {};
    const meta = { t: Date.now(), title: String(d.title || "").trim(), author: String(d.author_name || d.author || d.publisher || "").trim(),
      thumb: safeProjectUrl(d.thumbnail_url || d.image?.url || "") };
    linkMetaCache[info.href] = meta;
    try { localStorage.setItem(LINK_META_KEY, JSON.stringify(linkMetaCache)); } catch { /* storage full or off */ }
    return meta;
  }).catch(() => null).finally(() => linkMetaPending.delete(info.href));
  linkMetaPending.set(info.href, job);
  return job;
}
const faviconUrl = (host) => `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=128`;
/** The site's own icon on a soft tile: for links with no picture of their own. */
function linkFallback(info) {
  const file = iconFile(info.site, info.href);
  return `<span class="link-fallback"><img src="${file ? `icons/${file}` : esc(faviconUrl(info.host))}" alt="" data-image-loader-icon loading="lazy" /><small>${esc(info.site)}</small></span>`;
}
function linkThumbInner(info, thumb) {
  return thumb ? `<img class="link-thumb-img" src="${esc(thumb)}" alt="" loading="lazy" referrerpolicy="no-referrer" />` : linkFallback(info);
}
/** A link shown as a card with a picture: the role (Music, Vocals…), the title, and where it goes. */
function linkCard({ href, title = "", role = "" }) {
  const info = linkInfo(href);
  if (!info) return "";
  const cached = linkMetaCache[info.href];
  const shownTitle = title || cached?.title || info.label || prettyUrl(info.href);
  const thumb = info.thumb || cached?.thumb || "";
  const glyph = info.type === "video" ? "▶" : info.type === "music" ? "♪" : "";
  return `<a class="link-card gloss is-${info.type}" href="${esc(info.href)}" target="_blank" rel="noopener" data-link-card="${esc(info.href)}" ${title ? "data-titled" : ""}>
    <span class="link-thumb">${linkThumbInner(info, thumb)}${glyph ? `<span class="link-glyph" aria-hidden="true">${glyph}</span>` : ""}</span>
    <span class="link-copy">
      <small class="link-role">${esc(role || info.site)}</small>
      <b class="link-title">${esc(shownTitle)}</b>
      <span class="link-host">${esc(role ? info.site : info.host)} <span aria-hidden="true">↗</span></span>
    </span>
  </a>`;
}
/** Fill in titles and pictures that need asking the site (YouTube, Spotify, SoundCloud, Vimeo, other pages). */
function hydrateLinkCards(root) {
  $$("[data-link-card]", root).forEach((card) => {
    const info = linkInfo(card.dataset.linkCard);
    if (!info?.oembed) return;
    fetchLinkMeta(info).then((meta) => {
      if (!meta || !card.isConnected) return;
      if (!card.hasAttribute("data-titled") && meta.title) $(".link-title", card).textContent = meta.title;
      if (!info.thumb && meta.thumb && !$(".link-thumb-img", card)) $(".link-fallback", card)?.replaceWith(Object.assign(document.createElement("img"), { className: "link-thumb-img", src: meta.thumb, alt: "", loading: "lazy", referrerPolicy: "no-referrer" }));
    });
  });
}
// a picture that won't load becomes the site's icon tile
document.addEventListener("error", (e) => {
  const img = e.target;
  if (!(img instanceof HTMLImageElement)) return;
  if (img.matches(".link-thumb-img")) {
    const info = linkInfo(img.closest("[data-link-card]")?.dataset.linkCard || "");
    if (info) img.outerHTML = linkFallback(info);
  } else if (img.matches(".project-cover-img[data-fallback]")) img.closest(".project-card-cover, .project-media")?.classList.add("no-cover");
  else if (img.matches(".work-cover-img")) { img.closest(".work-cover")?.classList.add("no-cover"); img.remove(); }
}, true);

/* ----- descriptions and credits: paragraphs, "Role: name" rows, small headings, and link cards ----- */
const FACT = /^([^:：\n]{1,32}?)\s*[:：]\s*(.+)$/;
const ROLE_SEP = /\s+[—–|]\s+|\s+-\s+/;
function parseProjectText(text, credits = false) {
  const blocks = [];
  let open = null; // the block lines are being added to
  const add = (type, item) => {
    if (open?.type !== type || type === "heading") blocks.push(open = { type, items: [] });
    open.items.push(item);
  };
  String(text || "").replace(/\r/g, "").split("\n").forEach((raw) => {
    const line = raw.trim();
    if (!line) { open = null; return; }
    if (/^[\p{P}\p{S}\s]+$/u.test(line)) return; // a lone ":" or "---" between parts
    const urls = [...line.matchAll(URL_IN_TEXT)].map((m) => trimUrl(m[0])).filter(safeProjectUrl);
    const rest = urls.length === 1 ? line.replace(urls[0], " ").replace(/\s+/g, " ").replace(/^[\s:：—–|\-→>]+|[\s:：—–|\-→>]+$/g, "").trim() : "";
    if (urls.length === 1 && rest.length <= 90) { // a line that is a link: "url", "Role: url", "Role — Title — url"
      let role = "", title = rest;
      const fact = rest.match(FACT), parts = rest.split(ROLE_SEP).map((s) => s.trim()).filter(Boolean);
      if (fact) [, role, title] = fact;
      else if (parts.length > 1 && parts[0].length <= 32) { role = parts[0]; title = parts.slice(1).join(" — "); }
      if (!title && !role && open?.type === "para") { // the line right above names it
        const above = open.items[open.items.length - 1];
        if (!HAS_URL.test(above) && above.length <= 90) { title = above; open.items.pop(); if (!open.items.length) { blocks.pop(); open = null; } }
      }
      return add("links", { href: urls[0], title: title.trim(), role: role.trim() });
    }
    if (!urls.length && line.length <= 40 && /[:：]$/.test(line)) return add("heading", line.replace(/[:：]$/, "").trim());
    const fact = line.match(FACT);
    if (fact && !HAS_URL.test(fact[1]) && !/^(https?|d+)$/i.test(fact[1])) return add("facts", { label: fact[1], value: fact[2] });
    const parts = credits ? line.split(ROLE_SEP).map((s) => s.trim()).filter(Boolean) : [];
    if (parts.length > 1 && parts[0].length <= 32 && !HAS_URL.test(parts[0])) return add("facts", { label: parts[0], value: parts.slice(1).join(" — ") });
    add("para", line);
  });
  return blocks;
}
function projectRichText(text, credits = false) {
  return parseProjectText(text, credits).map((b) =>
    b.type === "heading" ? `<h3 class="rich-heading">${linkifyText(b.items[0])}</h3>`
      : b.type === "facts" ? `<dl class="credit-rows">${b.items.map((f) => `<div><dt>${linkifyText(f.label)}</dt><dd>${linkifyText(f.value)}</dd></div>`).join("")}</dl>`
        : b.type === "links" ? `<div class="link-cards">${b.items.map(linkCard).join("")}</div>`
          : `<p>${b.items.map(linkifyText).join("<br>")}</p>`).join("");
}
/** The first words of a description, for a card: no links, no "Role: name" rows. */
function projectSummary(project) {
  const para = parseProjectText(project.description).find((b) => b.type === "para");
  return para ? stripMentionMarks(para.items.join(" ")).replace(URL_IN_TEXT, "").replace(/\s+/g, " ").trim() : "";
}
/** The picture that stands for a project: its cover photo, or the thumbnail of its video. */
function projectCover(project) {
  const photo = projectPhotos(project)[0];
  if (photo && project.cover_source !== "video") return { url: Rette.publicUrl(photo.path), photo: true };
  const info = linkInfo(project.primary_url || "");
  const thumb = info?.thumb || linkMetaCache[info?.href]?.thumb || "";
  return thumb ? { url: thumb, photo: false } : photo ? { url: Rette.publicUrl(photo.path), photo: true } : null;
}
const KIND_GLYPH = { video: "▶", book: "▤" };
/** A project's posted date from the editor ("2026-03-05"): { year, text: "March 5, 2026" }, or null when it isn't set. */
function projectPosted(project) {
  const m = String(project.posted || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? { year: Number(m[1]), text: Rette.formatArtDate(m[1], m[2], m[3]) } : null;
}
function projectCard(project, i) {
  const kind = projectKind(project), cover = projectCover(project);
  const { named, all } = projectAlbums(project);
  const href = `#projects/${encodeURIComponent(project.id || "")}`;
  const summary = projectSummary(project);
  const site = linkInfo(project.primary_url || "")?.site;
  const meta = [all.length ? plural(all.length, "photo") : "", named.length ? plural(named.length, "album") : "", !all.length && site ? site : ""].filter(Boolean).join(" · ");
  const posted = projectPosted(project);
  return `<article class="project-card gloss is-${kind}" data-i="${i}">
    <a class="project-card-link" href="${href}" aria-label="${esc(project.title || "Untitled project")}">
      <span class="project-card-cover ${cover ? "" : "no-cover"}">
        ${cover ? `<img class="project-cover-img" src="${esc(cover.url)}" alt="" loading="lazy" ${cover.photo ? "" : 'referrerpolicy="no-referrer" data-fallback'} />` : ""}
        <span class="project-cover-empty" aria-hidden="true">${KIND_GLYPH[kind]}</span>
        <span class="project-kind-badge"><span aria-hidden="true">${KIND_GLYPH[kind]}</span>${kind === "book" ? "Book" : "Video"}</span>
      </span>
      <span class="project-card-copy">
        <b class="project-card-title">${esc(project.title || "Untitled project")}</b>
        ${summary ? `<span class="project-card-text">${esc(summary)}</span>` : ""}
        <span class="project-card-foot"><span>${posted ? `<time class="project-card-year" datetime="${esc(project.posted)}" title="Posted ${esc(posted.text)}">${posted.year}</time>` : ""}${esc(meta)}</span><span class="project-card-cta">View <span aria-hidden="true">→</span></span></span>
      </span>
    </a>
  </article>`;
}
function albumFolder(project, album) {
  const pics = album.photos.slice(0, 3);
  return `<a class="folder album-folder" href="#projects/${encodeURIComponent(project.id)}/${encodeURIComponent(album.id)}" data-album="${esc(album.id)}">
    <span class="folder-tab" aria-hidden="true"></span>
    <span class="folder-pics n${pics.length}">${pics.map((ph) => `<img src="${esc(Rette.publicUrl(ph.path))}" alt="" loading="lazy" />`).join("") || '<span class="folder-empty">Empty album</span>'}</span>
    <span class="folder-info">${FOLDER}<span><b>${esc(album.name)}</b><small>${plural(album.photos.length, "photo")}</small></span></span>
  </a>`;
}
function photoGrid(photos, albumName) {
  return `<div class="project-gallery">${photos.map((ph, n) => `<button type="button" class="project-photo gloss" data-photo="${n}" aria-label="View ${esc(ph.caption || `${albumName}, photo ${n + 1}`)}">
    <img src="${esc(Rette.publicUrl(ph.path))}" alt="${esc(ph.caption || "")}" loading="lazy" />${ph.caption ? `<span class="project-photo-caption">${esc(ph.caption)}</span>` : ""}</button>`).join("")}</div>`;
}
/** The gallery of a project: album folders, or one album open, or just the photos when there are no albums. */
function projectGallery(project, albumId) {
  const { named, loose } = projectAlbums(project);
  const albums = [...named, ...(loose.length && named.length ? [{ id: LOOSE_ALBUM, name: "More photos", photos: loose }] : [])];
  const open = albums.find((a) => a.id === albumId);
  const base = `#projects/${encodeURIComponent(project.id)}`;
  if (open) return { photos: open.photos, name: open.name, html: `
    <nav class="crumbs" aria-label="Album"><a class="crumb-back" href="${base}" aria-label="Back" title="Back">←</a><span class="crumb-trail"><a href="${base}">Gallery</a><span class="crumb-sep" aria-hidden="true">›</span><b aria-current="page">${esc(open.name)}</b></span></nav>
    ${open.photos.length ? photoGrid(open.photos, open.name) : '<p class="muted project-empty">This album has no photos yet.</p>'}` };
  if (!named.length) return { photos: loose, name: "Gallery", html: loose.length ? photoGrid(loose, "Gallery") : "" };
  return { photos: [], name: "", html: `<div class="folders album-folders">${albums.map((a) => albumFolder(project, a)).join("")}</div>` };
}
let projectsFilter = "all";
function renderProjects() {
  const items = DATA.site.projects?.items || [];
  const visible = items.map((project, i) => ({ project, i })).filter(({ project }) => EDITING || project.title || project.primary_url || projectPhotos(project).length);
  const featured = visible.filter(({ project }) => project.featured !== false).slice(0, 3);
  $("#home-projects-wrap").hidden = !featured.length;
  $("#home-project-grid").innerHTML = featured.map(({ project, i }) => projectCard(project, i)).join("");
  const works = { participation: workItems("participation"), videos: workItems("videos") };
  const anyWork = works.participation.length + works.videos.length > 0;
  $("#projects-tab").hidden = !visible.length && !anyWork && !EDITING;
  Object.entries(works).forEach(([kind, list]) => {
    const workGrid = $(`#${kind}-grid`);
    $(`#${kind}-wrap`).hidden = !list.length && !EDITING;
    workGrid.innerHTML = list.map(({ item, i }) => workCard(kind, item, i)).join("");
    hydrateWorkCards(workGrid);
  });
  const ofKind = (kind) => visible.filter(({ project }) => kind === "all" || projectKind(project) === kind);
  if (!ofKind(projectsFilter).length) projectsFilter = "all";
  const filters = $("#project-filters");
  filters.hidden = !ofKind("video").length || !ofKind("book").length || EDITING;
  filters.innerHTML = [["all", "All"], ["video", "Videos"], ["book", "Books"]]
    .map(([k, label]) => `<button class="filter gloss ${projectsFilter === k ? "is-active" : ""}" type="button" role="tab" aria-selected="${projectsFilter === k}" data-project-filter="${k}">${label} <span class="count">${ofKind(k).length}</span></button>`).join("");
  $("#projects-grid").innerHTML = ofKind(EDITING ? "all" : projectsFilter).map(({ project, i }) => projectCard(project, i)).join("")
    || (EDITING || anyWork ? "" : `<p class="muted project-empty">No projects have been added yet.</p>`);

  const { route, arg, sub } = currentRoute(), detail = $("#project-detail");
  const project = route === "projects" ? items.find((item) => item.id === decode(arg)) : null;
  $("#projects-index").hidden = !!project;
  detail.hidden = !project;
  if (project) renderProjectDetail(project, decode(sub));
  else detail.innerHTML = "";
}
function renderProjectDetail(project, albumId) {
  const detail = $("#project-detail");
  const kind = projectKind(project), cover = projectCover(project);
  const mediaUrl = safeProjectUrl(project.primary_url || ""), info = linkInfo(mediaUrl);
  const embed = kind === "video" ? info?.embed : "";
  const { named, all } = projectAlbums(project);
  const gallery = projectGallery(project, albumId);
  const about = projectRichText(project.description), credits = projectRichText(project.credits, true);
  const action = kind === "book" ? "Read" : info?.type === "music" ? "Listen" : "Watch";
  const posted = projectPosted(project);
  const postedLine = posted ? `<p class="project-posted">Posted <time datetime="${esc(project.posted)}">${esc(posted.text)}</time></p>` : "";
  const media = embed
    ? `<div class="project-media is-player ${info.vertical ? "is-vertical" : ""}"><iframe src="${esc(embed)}" title="${esc(project.title || "Project video")}" loading="lazy" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe></div>`
    : `<${mediaUrl ? `a href="${esc(mediaUrl)}" target="_blank" rel="noopener"` : "div"} class="project-media is-${kind} ${cover ? "" : "no-cover"}">
        ${cover ? `<img class="project-media-blur" src="${esc(cover.url)}" alt="" aria-hidden="true" ${cover.photo ? "" : 'referrerpolicy="no-referrer"'} /><img class="project-media-img project-cover-img" src="${esc(cover.url)}" alt="" ${cover.photo ? "" : 'referrerpolicy="no-referrer" data-fallback'} />` : ""}
        <span class="project-cover-empty" aria-hidden="true">${KIND_GLYPH[kind]}</span>
        ${mediaUrl ? `<span class="project-media-go">${action} on ${esc(info?.site || "the web")} <b aria-hidden="true">↗</b></span>` : ""}
      </${mediaUrl ? "a" : "div"}>`;
  const facts = [
    ["Format", kind === "book" ? "Book / manga" : "Video"],
    info ? ["Platform", info.site] : null,
    all.length ? ["Photos", plural(all.length, "photo")] : null,
    named.length ? ["Albums", named.map((a) => a.name).join(", ")] : null,
  ];
  detail.innerHTML = `<a class="back-link" href="#projects">← All projects</a>
    <header class="project-detail-head">
      <p class="eyebrow">${PROJECT_KIND[kind]}</p>
      <h1 class="project-title">${esc(project.title || "Untitled project")}</h1>
      ${about ? "" : postedLine}
      ${EDITING ? `<button type="button" class="ed-ui ed-add" data-act="project-edit" data-project-id="${esc(project.id)}">✎ Edit project, photos and albums</button>` : ""}
    </header>
    <div class="project-layout ${about ? "" : "no-about"}">
      ${media}
      <aside class="project-side">
        <section class="project-info panel" aria-labelledby="project-info-title">
          <h2 class="project-panel-title" id="project-info-title">Project info</h2>
          ${factRows(facts)}
          ${mediaUrl || all.length ? `<div class="project-info-actions">
            ${mediaUrl ? `<a class="btn btn-primary gloss" href="${esc(mediaUrl)}" target="_blank" rel="noopener">${action} on ${esc(info?.site || "the web")} ↗</a>` : ""}
            ${all.length ? `<a class="btn btn-ghost gloss" href="#project-gallery" data-jump-gallery>View gallery · ${all.length}</a>` : ""}
          </div>` : ""}
        </section>
        ${credits ? `<section class="project-credits panel" aria-labelledby="project-credits-title"><h2 class="project-panel-title" id="project-credits-title">Credits</h2><div class="project-rich">${credits}</div></section>` : ""}
      </aside>
      ${about ? `<section class="project-about" aria-labelledby="project-about-title"><h2 class="section-title" id="project-about-title">About</h2>${postedLine}<div class="project-rich">${about}</div></section>` : ""}
    </div>
    ${gallery.html ? `<section class="project-gallery-section" id="project-gallery"><h2 class="section-title">Gallery</h2>${gallery.html}</section>` : ""}`;
  hydrateLinkCards(detail);
  const list = gallery.photos.map((ph, n) => ({ projectPhoto: true, id: `${project.id}-${n}`, title: ph.caption || `${gallery.name} · ${n + 1} of ${gallery.photos.length}`,
    url: Rette.publicUrl(ph.path), description: "", albumHash: `#projects/${encodeURIComponent(project.id)}${albumId ? `/${encodeURIComponent(albumId)}` : ""}` }));
  detail.onclick = (e) => {
    const jump = e.target.closest("[data-jump-gallery]");
    if (jump) { e.preventDefault(); $("#project-gallery")?.scrollIntoView({ behavior: "smooth", block: "start" }); return; }
    const b = e.target.closest("[data-photo]");
    if (b) openLightbox(list, +b.dataset.photo);
  };
}
/* ----- Participation (projects I was part of) and Other videos (shorts and reels): cards that open a small window ----- */
const WORK_KIND = { participation: "Participation", videos: "Video" };
const workItems = (kind) => (DATA.site[kind]?.items || []).map((item, i) => ({ item, i })).filter(({ item }) => EDITING || item.title || item.primary_url);
const workLink = (item) => linkInfo(safeProjectUrl(item?.primary_url || ""));
const workThumb = (info) => info?.thumb || linkMetaCache[info?.href]?.thumb || "";
const workTitle = (kind, item, info) => item.title || linkMetaCache[info?.href]?.title || (kind === "videos" ? "Untitled video" : "Untitled project");
function workCard(kind, item, i) {
  const info = workLink(item), thumb = workThumb(info), posted = projectPosted(item);
  const sub = kind === "participation" ? [item.role, item.owner ? `for ${item.owner}` : ""].filter(Boolean).join(" · ") : "";
  return `<article class="work-card gloss is-${kind}" data-i="${i}">
    <button type="button" class="work-card-btn" data-work="${kind}" data-work-i="${i}" aria-haspopup="dialog">
      <span class="work-cover ${thumb ? "" : "no-cover"}" ${info ? `data-work-link="${esc(info.href)}"` : ""}>
        ${thumb ? `<img class="work-cover-img" src="${esc(thumb)}" alt="" loading="lazy" referrerpolicy="no-referrer" />` : ""}
        <span class="work-cover-empty" aria-hidden="true">${info ? linkFallback(info) : "▶"}</span>
        ${kind === "videos" ? '<span class="work-play" aria-hidden="true">▶</span>' : '<span class="project-kind-badge">Participation</span>'}
      </span>
      <span class="work-copy">
        <b class="work-title" ${item.title ? "" : "data-untitled"}>${esc(workTitle(kind, item, info))}</b>
        ${sub ? `<span class="work-role">${esc(sub)}</span>` : ""}
        <span class="work-foot">${posted ? `<time class="project-card-year" datetime="${esc(item.posted)}" title="${esc(posted.text)}">${posted.year}</time>` : ""}<span>${esc(info?.site || "")}</span></span>
      </span>
    </button>
  </article>`;
}
/** Pictures and titles that need asking the site (TikTok, Instagram, other pages). */
function hydrateWorkCards(root) {
  $$("[data-work-link]", root).forEach((cover) => {
    const title = $("[data-untitled]", cover.closest(".work-card"));
    if (!cover.classList.contains("no-cover") && !title) return;
    fetchLinkMeta(linkInfo(cover.dataset.workLink)).then((meta) => {
      if (!meta || !cover.isConnected) return;
      if (meta.thumb && cover.classList.contains("no-cover")) {
        cover.insertAdjacentHTML("afterbegin", `<img class="work-cover-img" src="${esc(meta.thumb)}" alt="" loading="lazy" referrerpolicy="no-referrer" />`);
        cover.classList.remove("no-cover");
      }
      if (title && meta.title) title.textContent = meta.title;
    });
  });
}
const workModal = $("#work-modal");
function openWork(kind, i) {
  const item = DATA.site[kind]?.items?.[i];
  if (!item) return;
  const isVideo = kind === "videos", url = safeProjectUrl(item.primary_url || ""), info = linkInfo(url);
  const thumb = workThumb(info), posted = projectPosted(item), title = workTitle(kind, item, info);
  const vertical = !!info?.vertical, playable = isVideo && !!info?.embed;
  const media = playable
    ? `<div class="work-player ${vertical ? "is-vertical" : ""}"><iframe src="${esc(info.embed)}" title="${esc(title)}" allow="autoplay; encrypted-media; picture-in-picture; fullscreen; clipboard-write; web-share" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe></div>`
    : thumb ? `<div class="work-shot"><img src="${esc(thumb)}" alt="" referrerpolicy="no-referrer" /></div>` : "";
  const facts = [
    !isVideo && item.role ? ["My role", item.role] : null,
    !isVideo && item.owner ? ["Made by", item.owner] : null,
    posted ? [isVideo ? "Posted" : "Date", posted.text] : null,
    info ? ["Platform", info.site] : null,
  ].filter(Boolean);
  const action = info?.type === "music" ? "Listen" : isVideo || info?.type === "video" ? "Watch" : kind === "participation" ? "See it" : "Open";
  $("#work-body").innerHTML = `
    <div class="modal-head"><p class="eyebrow">${WORK_KIND[kind]}</p><button class="lb-btn modal-close" type="button" data-work-close aria-label="Close">✕</button></div>
    ${media}
    <h2 class="work-modal-title" id="work-title">${esc(title)}</h2>
    ${facts.length ? factRows(facts) : ""}
    ${item.description ? `<p class="work-modal-text">${linkifyUrls(item.description, true)}</p>` : ""}
    ${url ? `<a class="btn btn-primary gloss work-modal-go" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${action} on ${esc(info?.site || "the web")} <span aria-hidden="true">↗</span></a>` : ""}`;
  workModal.classList.toggle("is-vertical", playable && vertical);
  workModal.showModal();
}
workModal.addEventListener("click", (e) => { if (e.target === workModal || e.target.closest("[data-work-close]")) workModal.close(); });
workModal.addEventListener("close", () => { $("#work-body").innerHTML = ""; }); // stops the video
document.addEventListener("click", (e) => {
  const card = e.target.closest("[data-work]");
  if (card) openWork(card.dataset.work, +card.dataset.workI);
});

/* ----- a character mentioned in a project: a small card about it, then "See character" for its page ----- */
let mentionPop = null, mentionFrom = null;
function closeMentionPop(refocus = false) {
  if (!mentionPop || mentionPop.hidden) return;
  mentionPop.hidden = true;
  mentionFrom?.setAttribute("aria-expanded", "false");
  if (refocus) mentionFrom?.focus();
  mentionFrom = null;
}
function openMentionPop(btn) {
  if (mentionFrom === btn && !mentionPop.hidden) return closeMentionPop();
  closeMentionPop();
  if (!mentionPop) {
    mentionPop = Object.assign(document.createElement("div"), { className: "mention-pop", id: "mention-pop", hidden: true });
    mentionPop.setAttribute("role", "dialog");
    mentionPop.setAttribute("aria-labelledby", "mention-pop-name");
    document.body.append(mentionPop);
  }
  const name = btn.dataset.mention, key = characterFolderKey(name);
  const profile = DATA.site.character_registry?.[key] || {};
  const credit = profile.creator_type === "me" ? "Original character" : profile.creator_type === "other" && profile.creator_name ? `Character by ${profile.creator_name}` : "";
  const { folder, category } = characterPlacement(name);
  const place = folder && (EDITING || !hiddenSub(folder)) ? `${TAB_LABEL[category]} › ${folderPath(folder).map((f) => f.name).join(" › ")}` : TAB_LABEL[category];
  const thumb = characterThumb(name);
  const works = thumb.tagged.slice(0, 4);
  mentionPop.innerHTML = `
    <div class="mention-pop-head">
      <span class="mention-pop-avatar" ${cropAttrs(thumb.crop)}>${thumb.url ? `<img src="${esc(thumb.url)}" alt="" />` : `<span aria-hidden="true">${esc(name.slice(0, 1).toLocaleUpperCase())}</span>`}</span>
      <span class="mention-pop-who"><small>Character</small><b id="mention-pop-name">${esc(name)}</b>${credit ? `<span>${esc(credit)}</span>` : ""}</span>
      <button type="button" class="mention-pop-x" data-mention-close aria-label="Close">✕</button>
    </div>
    <p class="mention-pop-meta">${thumb.tagged.length ? plural(thumb.tagged.length, "artwork") : "No artworks yet"} · ${esc(place || "Characters")}</p>
    ${works.length ? `<div class="mention-pop-works">${works.map((a) => `<img src="${esc(a.pics[0].url)}" alt="" loading="lazy" />`).join("")}</div>` : ""}
    <a class="btn btn-primary gloss mention-pop-go" href="#artwork/characters/${encodeURIComponent(name)}">See character <span aria-hidden="true">→</span></a>`;
  mentionPop.hidden = false;
  mentionFrom = btn;
  btn.setAttribute("aria-expanded", "true");
  applyThumbnailCrop($(".mention-pop-avatar", mentionPop));
  const r = btn.getBoundingClientRect(), w = mentionPop.offsetWidth, h = mentionPop.offsetHeight;
  let top = r.bottom + 8;
  if (top + h > innerHeight - 8 && r.top - h - 8 > 8) top = r.top - h - 8; // no room below: above the name
  const left = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), innerWidth - w - 8);
  mentionPop.style.top = `${top + scrollY}px`;
  mentionPop.style.left = `${left + scrollX}px`;
  $(".mention-pop-go", mentionPop).focus({ preventScroll: true });
}
document.addEventListener("click", (e) => {
  const mention = e.target.closest(".mention");
  if (mention) { e.preventDefault(); openMentionPop(mention); return; }
  if (!mentionPop || mentionPop.hidden) return;
  if (e.target.closest("[data-mention-close]")) closeMentionPop(true);
  else if (!e.target.closest("#mention-pop")) closeMentionPop();
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && mentionPop && !mentionPop.hidden) { e.preventDefault(); closeMentionPop(true); } });
addEventListener("hashchange", () => closeMentionPop());
addEventListener("resize", () => closeMentionPop());

document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-project-filter]");
  if (!b) return;
  projectsFilter = b.dataset.projectFilter;
  renderProjects();
  rendered();
});

/** Payment methods grouped by client type: [{ label, methods: [..], i }] */
function methodGroups(site) {
  return (site.payment.method_groups || [])
    .map((g, i) => ({ i, label: g.label || "", methods: splitMethods(g.methods), peso: isPesoGroup(g) }))
    .filter((g) => g.methods.length || EDITING);
}

/* ---------- support PayPal pop-up ---------- */
$("#paypal-btn").onclick = () => { $("#paypal-copy").textContent = "Copy email"; $("#paypal-modal").showModal(); };
closable("#paypal-modal", "#paypal-close");
$("#paypal-copy").onclick = async () => {
  const el = $("#paypal-email");
  try {
    await navigator.clipboard.writeText(el.textContent);
    $("#paypal-copy").textContent = "Copied ✓";
  } catch { // copying blocked by the browser: select it so it can be copied by hand
    getSelection().selectAllChildren(el);
    $("#paypal-copy").textContent = "Selected, now copy it";
  }
};

/* ---------- support QR pop-up ---------- */
let currentQr = null;
function openQr(q) {
  currentQr = q;
  $("#qr-title").textContent = q.name;
  $("#qr-img").src = Rette.publicUrl(q.image_path);
  $("#qr-img").alt = `${q.name} QR code`;
  $("#qr-note").textContent = q.note || ""; $("#qr-note").hidden = !q.note;
  $("#qr-modal").showModal();
}
closable("#qr-modal", "#qr-close");
$("#qr-download").addEventListener("click", () => {
  const name = `${DATA.site.profile.name}-${currentQr.name}-QR.${currentQr.image_path.split(".").pop()}`.replace(/\s+/g, "-");
  saveFile(Rette.publicUrl(currentQr.image_path), name, $("#qr-download"));
});

/* ---------- client proofs (own page, opened from Home and Commission) ---------- */
function renderProofs() {
  const items = kept(DATA.site.proofs?.items, (p) => p.image_path);
  const own = items.map(([p, i]) => ({ i, title: p.caption || "Client proof", caption: p.caption, url: Rette.publicUrl(p.image_path), description: "", artwork_id: p.artwork_id || null }));
  // proof of the conversation added to finished queue cards shows here too (newest first), linked to its artwork
  const fromQueue = (DATA.queue || []).filter((x) => x.status === "completed" && (x.proofs || []).length)
    .sort(byFinished)
    .flatMap((x) => x.proofs.map((path, k) => ({ queue: true, title: `${qName(x)}${x.proofs.length > 1 ? ` (${k + 1})` : ""}`, caption: qName(x),
      url: Rette.publicUrl(path), description: "", artwork_id: x.artwork_id || null })));
  const list = [...own, ...fromQueue];
  $$("[data-proofs-link]").forEach((a) => { a.hidden = !list.length && !EDITING; a.textContent = DATA.site.proofs?.title || "Client proofs"; });
  $("#proofs").innerHTML = list.map((p, n) => {
    const art = artById(p.artwork_id);
    return `
    <figure class="proof gloss ${p.queue ? "is-queue" : ""}" tabindex="0" role="button" data-proof="${n}" ${p.queue ? "" : `data-i="${p.i}"`} aria-label="View ${esc(p.title)}">
      <img src="${p.url}" alt="" loading="lazy" />${p.caption || EDITING ? `<span ${p.queue ? "" : 'data-f="caption" data-ph="Caption (optional)"'}>${esc(p.caption)}</span>` : ""}
      ${art ? `<button type="button" class="proof-art" data-proof-art="${esc(art.id)}" title="${esc(art.title)}"><img src="${art.url}" alt="" loading="lazy" /><b>View artwork</b></button>` : ""}
      ${p.queue && EDITING ? '<span class="ed-ui q-from" title="Change or remove it on the queue card">From the queue</span>' : ""}
    </figure>`;
  }).join("") || (EDITING ? "" : `<p class="muted">No proofs posted yet.</p>`);
  const open = (e) => {
    const go = e.target.closest("[data-proof-art]");
    if (go) return openLightbox([artById(go.dataset.proofArt)], 0); // straight to the finished artwork
    const b = e.target.closest("[data-proof]");
    if (b) openLightbox(list, +b.dataset.proof);
  };
  $("#proofs").onclick = open;
  $("#proofs").onkeydown = (e) => { if ((e.key === "Enter" || e.key === " ") && e.target.matches("[data-proof]")) { e.preventDefault(); open(e); } };
  rendered();
}

/* ---------------- render: services ---------------- */
const badge = (s) => `<span class="badge ${s.status}">${STATUS_LABEL[s.status] || s.status}</span>`;
/** The picture shown for a service's i-th example; k = where the viewer opens in that post. */
function svcPic(s, i) {
  const a = s.photos[i], imgs = imagesOf(a), want = a.images?.[s.photos.starts?.[i] || 0]?.url;
  const k = Math.max(0, imgs.findIndex((p) => p.url === want));
  return { url: imgs[k].url, title: imgs[k].title || a.title, k };
}
const coverOf = (s) => (s.photos.length ? svcPic(s, 0).url : undefined);

/** Art-preview cards linking to each service (Home + "Other services"). */
const previewCards = (list) => `<div class="svc-previews">${list.map((s, i) => `
  <a class="svc-preview gloss ${s.status === "closed" ? "is-closed" : ""}" href="#service/${s.id}" data-id="${s.id}" style="animation-delay:${i * 70}ms">
    ${coverOf(s) ? `<img src="${coverOf(s)}" alt="" loading="lazy" />` : `<span class="sp-empty">${esc(s.name.slice(0, 1))}</span>`}
    <span class="sp-top">
      <span class="sp-group">${esc(s.group_label)}</span>${badge(s)}
    </span>
    ${s.photos.length > 1 ? `<span class="sp-stack">${s.photos.slice(1, 4).map((_, k) => `<img src="${svcPic(s, k + 1).url}" alt="" loading="lazy" />`).join("")}
      ${s.photos.length > 4 ? `<b>+${s.photos.length - 4}</b>` : ""}</span>` : ""}
    <span class="sp-info">
      <b class="sp-name">${esc(s.name)}</b>
      <span class="sp-row"><span class="price">${priceText(s)}</span><span class="sp-go">${{ closed: "View", waitlist: "Join waitlist" }[s.status] || "Commission"} →</span></span>
      ${localText(s)}
    </span>
  </a>`).join("")}</div>`;

function renderServices() {
  $("#services").innerHTML = DATA.services.map((s) => `
    <a class="service gloss" href="#service/${s.id}" data-id="${s.id}">
      <div class="service-img">${coverOf(s) ? `<img src="${coverOf(s)}" alt="" loading="lazy" />` : `<span class="no-img">No photos yet</span>`}
        ${s.photos.length > 1 ? `<span class="photo-count">${s.photos.length} examples</span>` : ""}</div>
      <div class="service-body">
        <div class="service-top"><span class="group">${esc(s.group_label)}</span>${badge(s)}</div>
        <h3>${esc(s.name)}</h3>
        <div class="price">${priceText(s)}</div>
        ${localText(s)}
        <span class="btn btn-primary gloss">${s.status === "closed" ? "View" : "View & Commission"}</span>
      </div>
    </a>`).join("") || (EDITING ? "" : `<p class="muted">No services listed right now.</p>`);

  $("#status-list").innerHTML = previewCards(DATA.services);
  rendered();
}

/** The commission process for a service: Skeb / Surprise services get theirs, the others the regular one. */
function svcProcess(s, site) {
  const flows = site.payment.flows || [];
  const f = flows.find((x) => flowKind(x) === (s.no_revisions ? "skeb" : "regular") && (x.steps || []).some((st) => st.text));
  if (!f) return "";
  return `
    <section class="svc-process">
      <h2 class="section-title">${esc(site.payment.process_title || "Commission process")}</h2>
      ${site.payment.process_tagline ? `<p class="process-tag">${esc(site.payment.process_tagline)}</p>` : ""}
      <div class="flows">${flowCard(f, flows.indexOf(f), site, true)}</div>
      ${EDITING ? '<p class="ed-ui ed-hint">Edit the process cards in the Payment section of the <a href="#terms/payment">Guidelines page</a>. There, each card says which services it shows on.</p>' : ""}
    </section>`;
}
function renderServiceDetail(id) {
  const s = serviceById(id);
  if (!s) return false;
  const site = DATA.site;
  const closed = s.status === "closed";
  const groups = methodGroups(site);
  const vgen = (site.contact.platforms || []).find((p) => /vgen/i.test(p.name));

  $("#svc").innerHTML = `
    <div class="svc-top">
    <div class="svc-media">
      <button class="svc-main gloss" type="button" data-photo="0" ${s.photos.length ? "" : "disabled"}>
        ${s.photos.length ? `<img src="${svcPic(s, 0).url}" alt="${esc(svcPic(s, 0).title)}" />${multiIcon(s.photos[0])}` : `<span class="no-img">No photos yet</span>`}
      </button>
      ${s.photos.length > 1 ? `<div class="svc-thumbs">${s.photos.map((p, i) => `
        <button class="svc-thumb gloss" type="button" data-photo="${i}" aria-label="View ${esc(svcPic(s, i).title)}"><img src="${svcPic(s, i).url}" alt="" loading="lazy" />${multiIcon(p)}</button>`).join("")}</div>` : ""}
    </div>

    <div class="svc-info">
      <div class="service-top"><span class="group">${esc(s.group_label)}</span>${badge(s)}</div>
      <h1 class="display sm" data-edit="svc:${s.id}.name" data-ph="Service name">${esc(s.name)}</h1>
      <div class="price lg">${priceText(s)}</div>
      ${localText(s)}
      ${s.no_revisions ? `<p class="flag big">⚡ No sketch approval, no updates and no revisions for this service.</p>` : ""}
      <ul class="svc-includes" data-list="svc:${s.id}.includes">${listHtml(s.includes)}</ul>
      ${s.notes || EDITING ? `<p class="note" data-edit="svc:${s.id}.notes" data-ph="Notes for clients (optional)">${esc(s.notes)}</p>` : ""}
      <div class="svc-cta">
        <button class="btn btn-primary gloss" type="button" id="commission-now" ${closed ? "disabled" : ""}>${closed ? "Closed for now" : s.status === "waitlist" ? "Join waitlist" : "Commission now"}</button>
        ${vgen ? `<a class="btn btn-ghost gloss" href="${esc(vgen.url)}" target="_blank" rel="noopener">Request on VGen ↗</a>` : ""}
      </div>
      <p class="muted small">Please read the <a href="#terms/terms-and-conditions">Guidelines</a> first.</p>
    </div>
    </div>
    ${svcProcess(s, site)}

    <form class="inq-form inline-inq panel" id="inq-form" hidden
          action="https://formsubmit.co/${esc(site.contact.email)}" method="POST" enctype="multipart/form-data">
      <h2 class="panel-title">Commission inquiry · ${esc(s.name)}</h2>
      <p class="muted small">This goes straight to <span class="hl">${esc(site.contact.email)}</span>. I'll reply to the email you enter.</p>
      <input type="hidden" name="_subject" value="New commission inquiry: ${esc(s.name)}" />
      <input type="hidden" name="_template" value="table" />
      <input type="hidden" name="_url" id="inq-url" />
      <input type="hidden" name="_next" id="inq-next" />
      <input type="text" name="_honey" style="display:none" tabindex="-1" autocomplete="off" />
      <input type="hidden" name="Service" id="inq-service" value="${esc(s.name)} (${esc(s.currency)}${s.price ?? "?"}${s.price_prefix ? "+" : ""})" />
      <div class="row">
        <label>Your name<input type="text" name="name" required autocomplete="name" /></label>
        <label>Your email<input type="email" name="email" required autocomplete="email" /></label>
      </div>
      <div class="row">
        <label>Number of characters<input type="number" name="Characters" min="1" max="10" value="1" required /></label>
        <label>Payment method
          <select name="Payment method">${groups.map((g) => `<optgroup label="${esc(g.label)}">${g.methods.map((m) => `<option>${esc(m)}</option>`).join("")}</optgroup>`).join("")}</select>
        </label>
      </div>
      <p class="pay-price" id="pay-price" aria-live="polite" hidden></p>
      <label>Tell me about your commission
        <textarea name="Details" rows="5" required placeholder="Character, pose, expression, mood, background, deadline…"></textarea>
      </label>
      <div class="files">
        <label class="drop" id="drop">
          <input type="file" id="file-picker" accept="image/png, image/jpeg, image/webp, image/gif" multiple />
          <span class="drop-ui"><span class="drop-icon">⤓</span>
            <span><b>Attach reference pictures</b><br />Up to ${MAX_FILES} images, ${MAX_TOTAL_MB} MB in total</span></span>
        </label>
        ${Array.from({ length: MAX_FILES }, (_, i) => `<input type="file" name="attachment${i || ""}" class="hp" tabindex="-1" aria-hidden="true" disabled />`).join("")}
        <ul class="file-list" id="file-list"></ul>
      </div>
      <label class="check"><input type="checkbox" required />
        <span>I've read the rules and agree to the ${esc(site.payment.intro ? "payment terms" : "rules")}${s.no_revisions ? ", and I understand this service has <b>no sketch approval or revisions</b>" : ""}.</span></label>
      <p class="form-error" id="form-error" role="alert" hidden></p>
      <div class="modal-actions">
        <a class="btn btn-ghost gloss" target="_blank" rel="noopener"
           href="${gmailLink(site.contact.email, `Commission inquiry: ${s.name}`, `Hi ${site.profile.name}!\n\nService: ${s.name}\nNumber of characters: \nPayment method: \n\nDetails:\n\n(Reference pictures attached)\n`)}">Open in Gmail instead</a>
        <button class="btn btn-primary gloss" type="submit" id="inq-submit">Send inquiry</button>
      </div>
    </form>

    ${DATA.services.length > 1 ? `
    <div class="svc-others">
      <h2 class="section-title">Other services</h2>
      ${previewCards(DATA.services.filter((x) => x.id !== s.id))}
    </div>` : ""}`;

  const examples = [...s.photos];
  examples.starts = s.photos.map((_, i) => svcPic(s, i).k); // the viewer starts on the example picture
  $$("#svc [data-photo]").forEach((b) => b.addEventListener("click", () => openLightbox(examples, +b.dataset.photo, examples.starts[+b.dataset.photo])));
  $("#commission-now").addEventListener("click", () => {
    const form = $("#inq-form");
    form.hidden = false;
    form.scrollIntoView({ behavior: "smooth", block: "start" });
    setTimeout(() => form.querySelector("input[name=name]").focus({ preventScroll: true }), 400);
  });
  setupInquiry();
  setupPesoPrice(s);
  rendered();
  return true;
}

/** The inquiry form's price follows the payment method: the peso price for GCash / MariBank, the dollar price for the rest.
 *  The email you get says the same price. */
function setupPesoPrice(s) {
  const form = $("#inq-form"), sel = $('select[name="Payment method"]', form), out = $("#pay-price"), field = $("#inq-service");
  if (!sel || !hasPrice(s)) return;
  const lp = localPrice(s), peso = pesoMethods(), pre = s.price_prefix ? `${s.price_prefix} ` : "";
  const sync = () => {
    const isPeso = lp != null && peso.includes(sel.value);
    const amount = isPeso ? money(PESO, lp) : money(s.currency || "$", s.price);
    out.hidden = false;
    out.innerHTML = `Your price: <b>${esc(pre)}${amount}</b>` + (isPeso ? `<small>Peso price for ${esc(orList(peso))}.</small>`
      : lp != null ? `<small>${esc(sel.value)} uses the dollar price because of transfer fees. Paying from the Philippines? Choose ${esc(orList(peso))} for ${esc(pre)}${money(PESO, lp)}.</small>` : "");
    field.value = `${s.name} (${amount}${s.price_prefix ? "+" : ""}${isPeso ? `, peso price with ${sel.value}` : ""})`;
  };
  sel.addEventListener("change", sync);
  sync();
}

/* ---------------- inquiry form (FormSubmit → Gmail) ---------------- */
function setupInquiry() {
  const form = $("#inq-form");
  const picker = $("#file-picker");
  const slots = $$('input[name^="attachment"]', form);
  const errorEl = $("#form-error");
  let chosen = [];

  const totalMB = () => chosen.reduce((n, f) => n + f.size, 0) / 1048576;
  function sync() {
    slots.forEach((input, i) => {
      const dt = new DataTransfer();
      if (chosen[i]) dt.items.add(chosen[i]);
      input.files = dt.files;
      input.disabled = !chosen[i]; // empty attachment fields are not sent
    });
    $("#file-list").innerHTML = chosen.map((f, i) => `
      <li><img src="${URL.createObjectURL(f)}" alt="" /><span>${esc(f.name)}<small>${(f.size / 1048576).toFixed(2)} MB</small></span>
      <button type="button" class="lb-btn" data-remove="${i}" aria-label="Remove ${esc(f.name)}">✕</button></li>`).join("");
  }
  picker.addEventListener("change", () => {
    const incoming = [...picker.files].filter((f) => f.type.startsWith("image/"));
    picker.value = "";
    if (chosen.length + incoming.length > MAX_FILES) toast(`Only ${MAX_FILES} pictures fit. Send the rest when I reply!`);
    chosen = [...chosen, ...incoming].slice(0, MAX_FILES);
    sync();
  });
  $("#file-list").addEventListener("click", (e) => {
    const b = e.target.closest("[data-remove]");
    if (b) { chosen.splice(+b.dataset.remove, 1); sync(); }
  });
  const drop = $("#drop");
  ["dragenter", "dragover"].forEach((ev) => drop.addEventListener(ev, () => drop.classList.add("is-over")));
  ["dragleave", "drop"].forEach((ev) => drop.addEventListener(ev, () => drop.classList.remove("is-over")));

  form.addEventListener("submit", (e) => {
    const fail = (msg) => {
      e.preventDefault();
      errorEl.textContent = msg; errorEl.hidden = false;
      errorEl.scrollIntoView({ block: "center" });
    };
    errorEl.hidden = true;
    if (location.protocol === "file:") return fail("This page is opened as a file on a computer, so the form can't send. Use the live website, or press “Open in Gmail instead”.");
    if (!chosen.length) return fail("Please attach at least one reference picture.");
    if (totalMB() > MAX_TOTAL_MB) return fail(`Your pictures add up to ${totalMB().toFixed(1)} MB. Please keep them under ${MAX_TOTAL_MB} MB in total.`);
    // only the email goes out: you add the request to the queue yourself once you accept it
    const back = new URL(location.href);
    back.searchParams.set("sent", "1");
    $("#inq-next").value = back.href;
    $("#inq-url").value = location.href;
    $("#inq-submit").textContent = "Sending…";
    setTimeout(() => { $("#inq-submit").disabled = true; }); // after the browser has started sending
  });
}
// coming back with the browser's Back button: make the form usable again
window.addEventListener("pageshow", () => {
  const b = $("#inq-submit");
  if (b) { b.disabled = false; b.textContent = "Send inquiry"; }
});

/* ---------------- light / dark mode ---------------- */
const ART_TONES = ["dull", "light", "other"];
const toneOf = (a) => (ART_TONES.includes(a?.tone) ? a.tone : "dull");
/** How a color style reads: "Dull colored", "Light colored", or the words given for "Other" (sketch, line art…). */
const toneText = (tone, label = "") => (tone === "light" ? "Light colored" : tone === "other" ? label || "Other" : "Dull colored");
const isLight = () => document.documentElement.dataset.theme === "light";
const firstTone = () => (isLight() ? "light" : "dull"); // which artworks lead the gallery
/** Where a color style sorts: this mode's own first, then the other one, "Other" last. */
const toneRank = (tone) => (tone === firstTone() ? 0 : tone === "other" ? 2 : 1);
function syncThemeBtn() {
  const label = isLight() ? "Switch to dark mode" : "Switch to light mode";
  $("#theme-btn").setAttribute("aria-label", label);
  $("#theme-btn").title = label;
}
$("#theme-btn").addEventListener("click", () => {
  const light = !isLight();
  if (light) document.documentElement.dataset.theme = "light"; else delete document.documentElement.dataset.theme;
  try { localStorage.setItem("rette-theme", light ? "light" : "dark"); } catch { /* private mode */ }
  syncThemeBtn();
  if (DATA.artworks.length) renderGallery(); // reorders the gallery, Home pictures and commissioned works
});
syncThemeBtn();

/* ---------------- downloads ---------------- */
/** Saves a picture as a file. Falls back to the storage server's own download link. */
async function saveFile(url, name, btn) {
  const label = btn?.innerHTML;
  if (btn) { btn.disabled = true; btn.lastElementChild ? (btn.lastElementChild.textContent = "Downloading…") : null; }
  const a = document.createElement("a");
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(res.status);
    a.href = URL.createObjectURL(await res.blob());
    a.download = name;
  } catch {
    a.href = `${url}${url.includes("?") ? "&" : "?"}download=${encodeURIComponent(name)}`;
    a.target = "_blank"; a.rel = "noopener";
  }
  document.body.append(a); a.click(); a.remove();
  if (a.href.startsWith("blob:")) setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  if (btn) { btn.disabled = false; btn.innerHTML = label; }
}
/** File name for the picture showing in the viewer, e.g. Art-of-Rette_Night-Serenade_2.webp */
function currentFileName() {
  const a = lbList[lbIndex], pics = imagesOf(a);
  const ext = (pics[lbPic].url.split("?")[0].match(/\.(\w{3,4})$/) || [, "png"])[1];
  const clean = (s) => String(s).replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "");
  return `${clean(`Art of ${DATA.site.profile.name}`)}_${clean(pics[lbPic].title || a.title) || "artwork"}${pics.length > 1 ? `_${lbPic + 1}` : ""}.${ext}`;
}

/* ---------------- render: gallery ---------------- */
const COMM_PREVIEW = 8;                      // commissions shown on the Commission page before "See more"
const TAB_LABEL = { commission: "Commission", fanart: "Fanart", oc: "Characters" };
const characterFolderKey = (name) => String(name || "").trim().toLocaleLowerCase();
function characterPlacement(name) {
  const folder = DATA.site.character_folders?.[characterFolderKey(name)] || null;
  const placed = folderOf(folder);
  return { folder: placed?.id || null, category: placed?.category || "oc" };
}
const characterBelongsHere = (name, cat, galleryFolder) => {
  const placement = characterPlacement(name);
  // Category roots list every character assigned anywhere in that category; folders narrow to their own characters.
  return galleryFolder ? placement.folder === galleryFolder : cat === "all" || placement.category === cat;
};
/** Every character name there is (created ones and artwork tags), by lowercase key. */
function characterNameMap() {
  const names = new Map();
  [...Object.entries(DATA.site.character_registry || {}).map(([key, c]) => c?.name || key), ...Object.values(DATA.site.artwork_characters || {}).flat()]
    .map((name) => String(name || "").trim()).filter(Boolean)
    .forEach((name) => { if (!names.has(characterFolderKey(name))) names.set(characterFolderKey(name), name); });
  return names;
}
/** A character's picture in the current mode: dark mode shows its dull colored thumbnail, light mode its light colored one.
    Not chosen: its newest artwork of that color; then the other color's thumbnail; then its newest artwork of any color.
    Also gives its tagged artworks, newest first. */
function characterThumb(name, arts = shownArts()) {
  const key = characterFolderKey(name);
  const tone = firstTone(), otherTone = tone === "light" ? "dull" : "light";
  const chosen = { dull: DATA.site.character_thumbnails, light: DATA.site.character_thumbnails_light };
  const chosenFor = (t) => {
    const thumbnail = chosen[t]?.[key];
    const artworkId = typeof thumbnail === "string" ? thumbnail : thumbnail?.artwork_id;
    const art = DATA.artworks.find((item) => item.id === artworkId && item.pics?.length);
    return art && { art, thumbnail };
  };
  const tagged = Rette.newestFirst(arts.filter((art) => art.pics?.length && charactersOf(art).some((tag) => characterFolderKey(tag) === key)));
  const newestOf = (t) => { const art = tagged.find((item) => !t || toneOf(item) === t); return art && { art }; };
  const pick = chosenFor(tone) || newestOf(tone) || chosenFor(otherTone) || newestOf("");
  return { url: pick ? pick.art.pics[0].url : "", crop: cropOf(pick?.thumbnail), tagged };
}
/** How a thumbnail is cropped: its center (x and y, in %) and its zoom. In the middle at 1 where it isn't set. */
function cropOf(t) {
  const num = (value, fallback, min, max) => (Number.isFinite(Number(value)) ? Math.min(max, Math.max(min, Number(value))) : fallback);
  return { x: num(t?.x, 50, 0, 100), y: num(t?.y, 50, 0, 100), zoom: num(t?.zoom, 1, 1, 3) };
}
const cropAttrs = (c) => `data-thumb-crop data-crop-x="${c.x}" data-crop-y="${c.y}" data-crop-zoom="${c.zoom}"`; // read by applyThumbnailCrop
const refine = { framing: new Set(), tone: new Set(), bg: "", details: new Map() }; // bg: "" (any), "with" or "without"
const BG_LABEL = { with: "With background", without: "Without background" };
/* More filters. service: a service id; source: "vgen" | "other"; project: "any" or a project id;
   cast: "solo" | "group"; pics: "album" | "single"; quality: "hide" | "only" */
const advancedFilters = { client: "", service: "", source: "", project: "", cast: "", pics: "", quality: "", year: "", yearTo: "", month: "", day: "" };
/* More filters › Characters: artworks with any of these characters tagged, or (all) with every one of them together */
const charFilter = { names: [], all: false };
const sameName = (x, y) => characterFolderKey(x) === characterFolderKey(y);
function toggleCharFilter(name, on = !charFilter.names.some((n) => sameName(n, name))) {
  charFilter.names = charFilter.names.filter((n) => !sameName(n, name));
  if (on) charFilter.names.push(name);
}
/** A More filters chip: a menu's chosen words, or "Client: Ann" for a typed one. */
function advancedLabel(key, value) {
  const el = $(`[data-advanced-filter="${key}"]`), label = el?.dataset.label;
  const text = el?.tagName === "SELECT" ? [...el.options].find((o) => o.value === value)?.textContent || value : value;
  return label ? `${label}: ${text}` : text;
}
/** Month, day and year are one filter (any part can be left out): "March 5, 2026", "March 2026", "March" or "2026".
    With a second year it's a range: "2020–2022". */
const DATE_KEYS = ["month", "day", "year", "yearTo"];
function dateFilterText() {
  const { year, yearTo, month, day } = advancedFilters;
  const years = yearTo ? `${year}–${yearTo}` : year;
  if (!month) return years;
  return `${Rette.MONTHS[month - 1]}${day ? ` ${day}` : ""}${years ? `${day ? "," : ""} ${years}` : ""}`;
}
const advancedCount = () => Object.entries(advancedFilters).filter(([key, value]) => value && !DATE_KEYS.includes(key)).length + (dateFilterText() ? 1 : 0) + charFilter.names.length;
/* artworks with details not set yet (editor only) */
const edRefine = { missing: new Set() };
/* The gallery's order, and its headings. Each way to sort remembers its own "Group by": by date there's a heading for
   every color tone (or every year, if picked), by title one plain list (A–Z starting over would make a title harder to find). */
const GROUP_KEY = "rette-grouping";
const DEFAULT_GROUPS = { date: "tone", title: "none", uploaded: "none" };
const galleryView = { sort: "date", dir: "desc", groups: { ...DEFAULT_GROUPS, ...JSON.parse(sessionStorage.getItem(GROUP_KEY) || "{}") } };
const groupBy = () => galleryView.groups[galleryView.sort];
function setSort(sort = "date", dir = "desc") { galleryView.sort = sort; galleryView.dir = dir; }
/** Shows the current order in the Filter pop-up: one menu, "Newest first", "Title A–Z"… */
function syncSortControls() {
  const sel = $("[data-sort]");
  if (EDITING && !$('[value^="uploaded"]', sel)) sel.insertAdjacentHTML("beforeend", '<option value="uploaded-desc">Newest upload (editor)</option><option value="uploaded-asc">Oldest upload (editor)</option>');
  sel.value = `${galleryView.sort}-${galleryView.dir}`;
  $("[data-group-by]").value = groupBy();
}
const MISSING_LABEL = { framing: "No framing", folder: "No folder", month: "No month", day: "No day", character: "No character tagged", client: "No client name" };
/** "March 5, 2026" (or "March 2026", or "2026"): a picture's date with what was filled in. */
const picDate = (p, a) => Rette.formatArtDate(p.year || a?.year, p.month, p.day);
/* folders a visitor chose to hide from the gallery (their ⋯ menu, or More filters): the artworks in them,
   and/or the characters that belong to them. Kept while browsing. Not applied while you're inside that folder.
   tabs: whole categories hidden from the All tab (More filters › Hide from All); their own tab still shows them. */
const FOLDER_HIDE_KEY = "rette-folder-hide";
const folderHide = (() => {
  const saved = JSON.parse(sessionStorage.getItem(FOLDER_HIDE_KEY) || "{}");
  return { content: new Set(saved.content || []), characters: new Set(saved.characters || []), tabs: new Set(saved.tabs || []), chars: new Set(saved.chars || []) };
})();
const saveFolderHide = () => sessionStorage.setItem(FOLDER_HIDE_KEY, JSON.stringify({ content: [...folderHide.content], characters: [...folderHide.characters], tabs: [...folderHide.tabs], chars: [...folderHide.chars] }));
/** Every folder that can be hidden, in the order they're listed: { f, cat, depth }. */
function hideableFolders() {
  const out = [];
  const walk = (cat, parent, depth) => folderKids(cat, parent).forEach((f) => { out.push({ f, cat, depth }); walk(cat, f.id, depth + 1); });
  CATEGORIES.forEach((cat) => walk(cat, null, 0));
  return out;
}
const allFoldersHidden = (kind) => { const all = hideableFolders(); return all.length > 0 && all.every(({ f }) => folderHide[kind].has(f.id)); };
/** A whole column counts as one filter. */
const folderHideCount = () => ["content", "characters"].reduce((n, kind) => n + (allFoldersHidden(kind) ? 1 : folderHide[kind].size), folderHide.tabs.size + folderHide.chars.size);
/** Is folder `id` (or a folder it's inside) in this hidden set, seen from `place` (the folder you're in)? */
const hiddenBy = (set, id, place = galleryFolder) => !!id && [...set].some((h) => folderOf(h) && inFolder(id, h) && !(place && inFolder(place, h)));
function clearFolderHide() { folderHide.content.clear(); folderHide.characters.clear(); folderHide.tabs.clear(); folderHide.chars.clear(); saveFolderHide(); }
/* chars: characters hidden with their ⋯ menu (by characterFolderKey): every artwork they're tagged on leaves the gallery,
   except on that character's own page */
const hiddenCharsHere = () => [...folderHide.chars].filter((k) => !(routeCharacter && characterFolderKey(routeCharacter) === k));
/* The character circles start open on the Characters tab and closed on All, Commission and Fanart. Opening or
   closing them holds only until you go somewhere else (a character's page and back keeps it). */
let charactersFlippedAt = "";
sessionStorage.removeItem("rette-characters-v2"); // the old open/closed-per-tab memory
let searchQ = "";
function resetRefineState() {
  $$(".refine-pop input").forEach((input) => { input.checked = false; });
  refine.framing.clear();
  refine.tone.clear();
  refine.bg = "";
  refine.details.clear();
  clearAdvanced();
  edRefine.missing.clear();
  setSort();
  syncChoices();
  searchQ = $("#art-search").value = "";
}
function clearAdvanced() {
  for (const key in advancedFilters) advancedFilters[key] = "";
  charFilter.names = []; charFilter.all = false;
  $$("#refine-advanced [data-advanced-filter]").forEach((input) => { input.value = ""; });
}
/** "Minecraft › Season 2" */
const subName = (id) => folderPath(id).map((f) => f.name).join(" › ") || undefined;
const refineCount = () => refine.framing.size + refine.tone.size + (refine.bg ? 1 : 0) + (EDITING ? edRefine.missing.size : 0) + [...refine.details.values()].reduce((n, values) => n + values.size, 0) + advancedCount() + folderHideCount();
const refineActive = () => refineCount() > 0;
/** What was searched and filtered for, as text ("" = nothing). Hiding tabs or folders doesn't count: that isn't looking for something. */
const lookingFor = () => (searchQ || refineCount() > folderHideCount() ? JSON.stringify([searchQ, [...refine.framing], [...refine.tone], refine.bg,
  [...refine.details].map(([kind, values]) => [kind, [...values]]), advancedFilters, charFilter, [...edRefine.missing]]) : "");
/** place: the folder the list is seen from (a folder's own card counts what's inside it, even if hidden). */
function passesRefine(p, a, place = galleryFolder) {
  if (folderHide.content.size && hiddenBy(folderHide.content, p.subcategory_id, place)) return false;
  if (folderHide.chars.size) {
    const hid = hiddenCharsHere();
    if (hid.length && charactersOf(a).some((n) => hid.includes(characterFolderKey(n)))) return false;
  }
  if (refine.framing.size && !refine.framing.has(p.framing)) return false;
  if (refine.tone.size && !refine.tone.has(toneOf(p))) return false;
  if (refine.bg && !!p.has_background !== (refine.bg === "with")) return false;
  if (EDITING && edRefine.missing.size) { // shows artworks missing any of the ticked details
    const unset = { framing: !p.framing, folder: !p.subcategory_id, month: !p.month, day: !p.day,
      character: !charactersOf(a).length,
      // commissions only: no client name, Anonymous and Rather not say included
      client: p.cat === "commission" && !(p.client_type === "named" && String(p.client_name || "").trim()) };
    if (![...edRefine.missing].some((key) => unset[key])) return false;
  }
  const includes = (value, query) => !query || String(value || "").toLocaleLowerCase().includes(query.toLocaleLowerCase());
  const { cast, pics, quality, source, service, project } = advancedFilters;
  const taggedCharacters = charactersOf(a);
  if (routeCharacter && !taggedCharacters.includes(routeCharacter)) return false;
  if (charFilter.names.length) {
    const tagged = taggedCharacters.map(characterFolderKey), want = charFilter.names.map(characterFolderKey);
    if (!(charFilter.all ? want.every((k) => tagged.includes(k)) : want.some((k) => tagged.includes(k)))) return false;
  }
  const inProject = DATA.site.artwork_projects?.[a?.id];
  if (project && (project === "any" ? !inProject : inProject !== project)) return false;
  if (!includes(p.client_name || (p.client_type === "anonymous" ? "Anonymous" : ""), advancedFilters.client)) return false;
  if (service && p.service_id !== service) return false;
  if (source && (p.cat !== "commission" || (DATA.site.artwork_sources?.[a?.id] || "vgen") !== source)) return false;
  if (cast && (cast === "solo" ? taggedCharacters.length !== 1 : taggedCharacters.length < 2)) return false;
  if (pics && (a?.pics.length > 1) !== (pics === "album")) return false;
  if (quality && isLowQuality(a?.id) !== (quality === "only")) return false;
  if (advancedFilters.year) {
    const year = Number(p.year || a?.year) || 0, from = Number(advancedFilters.year);
    if (year < from || year > (Number(advancedFilters.yearTo) || from)) return false;
  }
  if (advancedFilters.month && String(p.month || "") !== advancedFilters.month) return false;
  if (advancedFilters.day && String(p.day || "") !== advancedFilters.day) return false;
  for (const [kind, values] of refine.details) {
    if (!values.size) continue;
    const value = kind === "client" ? `${p.client_type || ""}|${p.client_name || ""}` :
      kind === "source" ? (p.cat === "commission" ? DATA.site.artwork_sources?.[a?.id] || "vgen" : "") :
      kind === "description" ? (p.own ? p.description || "" : p.description || a?.description || "") : String(p[kind] ?? "");
    if (!values.has(value)) return false;
  }
  return true;
}
const filterButton = (kind, value, label, cls = "") => value == null || value === "" || label == null || label === "" ? "" :
  `<button type="button" class="art-filter-chip ${cls}" data-art-filter="${esc(kind)}" data-filter-value="${esc(value)}" aria-label="Filter artworks by ${esc(label)}">${esc(label)}</button>`;

/* search: every word must appear in the post's details or in one picture's details */
const postText = (a) => [a.title, a.description, a.year, a.pics?.[0] ? picDate(a.pics[0], a) : "", toneOf(a), ...charactersOf(a),
  serviceById(a.service_id)?.name].filter(Boolean).join(" ").toLowerCase();
const picText = (p) => [p.title, picDate(p), p.tone === "light" ? "light" : p.tone === "other" ? `other ${p.tone_label || ""}` : "", CAT_LABEL[p.cat], TAB_LABEL[p.cat], subName(p.subcategory_id), FRAMING_LABEL[p.framing],
  p.has_background ? "background" : "", p.cat === "commission" && p.client_type === "named" ? p.client_name : ""].filter(Boolean).join(" ").toLowerCase();

/**
 * Does this post belong in a tab, with the current filters and search? Returns which picture of it to show, or null.
 * byDesc = the search matched that picture's own description.
 */
function entryFor(a, cat, filtered = true, here = null, place = galleryFolder) {
  const hideTabs = filtered && cat === "all" && !routeCharacter; // a character's own page keeps all of its artworks
  const ok = a.pics.map((_, j) => j).filter((j) => (cat === "all" ? !(hideTabs && folderHide.tabs.has(a.pics[j].cat)) : a.pics[j].cat === cat) && (!here || here(a.pics[j])) && (!filtered || passesRefine(a.pics[j], a, place)));
  if (!ok.length) return null;
  const words = filtered && searchQ ? searchQ.split(/\s+/) : [];
  const base = postText(a);
  const has = (j, desc) => { const t = `${base} ${picText(a.pics[j])} ${desc ? a.pics[j].description.toLowerCase() : ""}`; return words.every((w) => t.includes(w)); };
  const plain = ok.find((j) => has(j, false));
  if (plain !== undefined) return { a, j: plain, byDesc: false };
  const found = ok.find((j) => has(j, true));
  return found === undefined ? null : { a, j: found, byDesc: true };
}
const entriesFor = (arts, cat, filtered, here, place) => arts.map((a) => entryFor(a, cat, filtered, here, place)).filter(Boolean);
/** The posts of some entries, remembering which picture each one should open on. */
function listOf(entries) { const l = entries.map((x) => x.a); l.starts = entries.map((x) => x.j); return l; }

const imagesOf = (a) => (a.pics?.length ? a.pics : [{ ...a, description: "" }]);
const STACK = `<svg viewBox="0 0 20 20" width="15" height="15" aria-hidden="true"><rect x="2" y="6" width="12" height="12" rx="2.5" fill="currentColor"/><path d="M7 2.8h8A2.2 2.2 0 0 1 17.2 5v8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`;
/** Stacked-squares icon for posts with more than one picture. */
const multiIcon = (a) => imagesOf(a).length < 2 ? "" : `<span class="multi" title="${imagesOf(a).length} pictures in this post">${STACK}<i>${imagesOf(a).length}</i></span>`;

/** Artworks kept only as a low-quality copy: what their broken-picture badge says (gallery card and viewer). */
const QUALITY_INFO = { title: "Low quality", text: "The original file of this artwork is lost, so this is the best copy that's left, from an old upload or screenshot. It may look blurry, small or compressed. I keep it here as a record of my work." };
/** Is it marked as low quality? (Saved as "low"; older ones may say "lost", which means the same.) */
const isLowQuality = (id) => !!DATA.site.artwork_quality?.[id];
const BROKEN_PIC = `<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M11.5 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h5.5l1-3.5-2-3 2.2-3-2.7-3.2z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M14.5 3H19a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-5.5l1-3.5-2-3 2.2-3-2.7-3.2z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><circle cx="7" cy="8" r="1.4" fill="currentColor"/></svg>`;
/** Broken-picture badge for artworks kept only as a low-quality copy (clicking it opens the viewer with the explanation). */
const qualityBadge = (a) => isLowQuality(a.id) ? `<span class="art-quality" title="${esc(QUALITY_INFO.title)}: click to read why" aria-label="${esc(QUALITY_INFO.title)}">${BROKEN_PIC}</span>` : "";
function artFigure({ a, j, byDesc }, i, tagOf, tagKind = "cat") {
  const p = a.pics[j], n = a.pics.length, tag = tagOf(p);
  const undated = EDITING && !a.offSite && !a.pics.some(hasMonth); // visitors don't see it in the gallery until it has a month
  return `
    <figure class="art gloss ${byDesc ? "has-hit" : ""} ${a.offSite || undated ? "is-off" : ""}" ${undated ? "data-undated" : ""} tabindex="0" data-index="${i}" data-pic="${j}" data-id="${esc(a.id)}" style="animation-delay:${Math.min(i, 20) * 45}ms">
      <img src="${p.url}" alt="${esc(p.title || a.title)} (${CAT_LABEL[p.cat]})" loading="lazy" onload="this.hidden=false; this.closest('.art')?.classList.remove('image-error')" onerror="this.hidden=true; this.closest('.art')?.classList.add('image-error')" />
      ${multiIcon(a)}${qualityBadge(a)}
      ${n > 1 ? `<button class="pic-nav prev" type="button" data-flip="-1" aria-label="Previous picture" ${j === 0 ? "hidden" : ""}>‹</button>
      <button class="pic-nav next" type="button" data-flip="1" aria-label="Next picture" ${j === n - 1 ? "hidden" : ""}>›</button>` : ""}
      <figcaption><span><b class="art-title">${esc(p.title || a.title)}</b>${byDesc ? `<small class="hit">${esc(p.description)}</small>` : p.year || a.year ? `<small class="art-year">${esc(picDate(p, a))}</small>` : ""}</span>${tag ? filterButton(tagKind, tagKind === "framing" ? p.framing : p.cat, tag, `tag ${p.cat}`) : ""}</figcaption>
    </figure>`;
}
/** Flip through an album right on its card. */
function flipCard(fig, a, d) {
  const n = a.pics.length, j = Math.min(Math.max(+fig.dataset.pic + d, 0), n - 1), img = $("img", fig);
  if (!img.style.aspectRatio && img.offsetHeight) { img.style.aspectRatio = `${img.offsetWidth} / ${img.offsetHeight}`; img.style.objectFit = "contain"; } // keep the card's size
  fig.dataset.pic = j;
  img.hidden = false;
  fig.classList.remove("image-error");
  img.src = a.pics[j].url;
  const title = $(".art-title", fig), year = $(".art-year", fig); // a picture can have its own title and year
  if (title) title.textContent = a.pics[j].title || a.title;
  if (year) year.textContent = picDate(a.pics[j], a);
  $(".multi i", fig).textContent = `${j + 1}/${n}`;
  $("[data-flip='-1']", fig).hidden = j === 0;
  $("[data-flip='1']", fig).hidden = j === n - 1;
}
function wireGallery(container, list) {
  container.onclick = (e) => {
    if (e.target.closest("[data-art-filter]")) return;
    const f = e.target.closest(".art");
    if (!f) return;
    const flip = e.target.closest("[data-flip]");
    if (flip) flipCard(f, list[+f.dataset.index], +flip.dataset.flip);
    else {
      openLightbox(list, +f.dataset.index, +f.dataset.pic);
      if (e.target.closest(".art-quality") && !$("#lb-quality").hidden) $("#lb-quality").click(); // straight to the explanation
    }
  };
  container.onkeydown = (e) => {
    const f = e.target.closest(".art");
    if (f && !e.target.closest("button") && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); openLightbox(list, +f.dataset.index, +f.dataset.pic); }
  };
}

const FOLDER = `<svg class="folder-ico" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M3 7.5A2.5 2.5 0 0 1 5.5 5h4l2 2.2h7A2.5 2.5 0 0 1 21 9.7v7.8a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5z" fill="currentColor"/></svg>`;
const PICTURE = `<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><rect x="1.5" y="2.5" width="13" height="11" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="m2.5 12 3.6-4 2.6 2.7 2-1.9 3 3.2z" fill="currentColor"/></svg>`;
const DOTS = `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><circle cx="5" cy="12" r="2" fill="currentColor"/><circle cx="12" cy="12" r="2" fill="currentColor"/><circle cx="19" cy="12" r="2" fill="currentColor"/></svg>`;
const EYE_OFF = `<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z" fill="none" stroke="currentColor" stroke-width="2"/><path d="M4 4l16 16" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>`;
/** Which folder of a category a picture lives in (null = loose in the category itself). */
const homeOf = (p, cat) => { const f = folderOf(p.subcategory_id); return f && f.category === cat ? f.id : null; };
const toneFirst = (list) => [...list].sort((x, y) => toneRank(toneOf(x.a.pics[x.j])) - toneRank(toneOf(y.a.pics[y.j])));
function applyThumbnailCrop(box) {
  const img = $("img", box);
  if (!img) return;
  const position = () => {
    const rect = box.getBoundingClientRect();
    if (!img.naturalWidth || !img.naturalHeight || !rect.width || !rect.height) return;
    const { cropX, cropY, cropZoom } = box.dataset;
    const { x, y, zoom } = cropOf({ x: cropX, y: cropY, zoom: cropZoom });
    const scale = Math.max(rect.width / img.naturalWidth, rect.height / img.naturalHeight) * zoom;
    const width = img.naturalWidth * scale, height = img.naturalHeight * scale;
    const panX = Math.max(0, (width - rect.width) / 2) * (x - 50) / 50;
    const panY = Math.max(0, (height - rect.height) / 2) * (y - 50) / 50;
    img.classList.add("thumb-crop-image");
    img.style.width = `${width}px`;
    img.style.height = `${height}px`;
    img.style.left = "50%";
    img.style.top = "50%";
    img.style.transform = `translate(calc(-50% + ${panX}px), calc(-50% + ${panY}px))`;
  };
  img.addEventListener("load", position, { once: true });
  if (img.complete) position();
}
window.addEventListener("resize", () => $$("[data-thumb-crop]").forEach(applyThumbnailCrop));
/* the folder row: one line that scrolls sideways, with a search by folder name */
const FOLDER_SEARCH_MIN = 5; // fewer folders than this don't need a search box
let folderQ = "", folderQKey = "", folderSearchOpen = false; // what's typed, the place it was typed in, and is the box open (it starts as a small icon)
const folderScroll = {}; // how far each place's row was scrolled
/** Every folder under a place, the ones inside folders too. */
const foldersUnder = (cat, parent) => folderKids(cat, parent).flatMap((f) => [f, ...foldersUnder(cat, f.id)]);
/** Every folder a search can find here. The All tab has the folders of every tab. */
const foldersToSearch = (cat) => (cat === "all" ? CATEGORIES.flatMap((c) => foldersUnder(c, null)) : foldersUnder(cat, galleryFolder));
/** The folders in the row: on the All tab every folder there is, elsewhere the ones right here. */
const foldersHere = (cat) => (cat === "all" ? foldersToSearch(cat) : folderKids(cat, galleryFolder));
/** The cards in the row: the folders here or, while searching, every folder under here with that name. */
function folderRow(arts, cat) {
  const list = folderQ ? foldersToSearch(cat).filter((f) => f.name.toLocaleLowerCase().includes(folderQ.toLocaleLowerCase())) : foldersHere(cat);
  // say where a folder is when it isn't right here
  const where = (f) => (cat === "all" ? folderOf(f.parent_id)?.name || TAB_LABEL[f.category]
    : (f.parent_id || null) === (galleryFolder || null) ? "" : folderOf(f.parent_id)?.name);
  if (!list.length && !folderQ) return "";
  return list.map((f) => folderCard(f, arts, f.category, where(f))).join("")
    || `<p class="folder-none">No folder has “${esc(folderQ)}” in its name.</p>`;
}
/** The row's arrows and faded edges: only toward a side with more folders. */
function syncFolderArrows() {
  const row = $("#gallery .folders");
  if (!row) return;
  const before = row.scrollLeft > 12, after = row.scrollLeft + row.clientWidth < row.scrollWidth - 12;
  $('[data-folder-step="-1"]').hidden = !before;
  $('[data-folder-step="1"]').hidden = !after;
  row.classList.toggle("has-before", before);
  row.classList.toggle("has-after", after);
}
/** Back to where the row was scrolled. */
function restoreFolderScroll() {
  const row = $("#gallery .folders");
  if (row) row.scrollLeft = folderScroll[row.dataset.key] || 0;
  syncFolderArrows();
}
$("#gallery").addEventListener("scroll", (e) => {
  if (!e.target.matches?.(".folders")) return;
  folderScroll[e.target.dataset.key] = e.target.scrollLeft;
  syncFolderArrows();
}, { capture: true, passive: true });
addEventListener("resize", syncFolderArrows);
document.addEventListener("rette:render", () => requestAnimationFrame(syncFolderArrows)); // the editor adds a tile at the end
$("#gallery").addEventListener("click", (e) => {
  const step = e.target.closest("[data-folder-step]");
  if (!step) return;
  const row = $("#gallery .folders");
  row.scrollBy({ left: Number(step.dataset.folderStep) * row.clientWidth * 0.85, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
});
/* the folder search: a small icon that opens into a text box, and closes again when it's left empty */
function setFolderSearch(open) {
  const box = $("#gallery .folder-search");
  if (!box) return;
  folderSearchOpen = open;
  box.classList.toggle("is-open", open);
  $("#folder-search-btn").setAttribute("aria-expanded", open);
}
$("#gallery").addEventListener("mousedown", (e) => { if (e.target.closest("#folder-search-btn")) e.preventDefault(); }); // keep the cursor in the box
$("#gallery").addEventListener("click", (e) => {
  if (!e.target.closest("#folder-search-btn")) return;
  setFolderSearch(!folderSearchOpen || !!folderQ);
  (folderSearchOpen ? $("#folder-search") : $("#folder-search-btn")).focus();
});
$("#gallery").addEventListener("focusout", (e) => {
  if (e.target.id !== "folder-search" || !e.target.isConnected || document.activeElement === e.target) return; // redrawn, or just another window
  if (!e.target.value.trim()) setFolderSearch(false);
});
$("#gallery").addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || e.target.id !== "folder-search") return;
  e.preventDefault();
  if (e.target.value) { e.target.value = ""; e.target.dispatchEvent(new Event("input", { bubbles: true })); }
  setFolderSearch(false);
  $("#folder-search-btn").focus();
});
$("#gallery").addEventListener("input", (e) => {
  if (!e.target.matches("#folder-search")) return;
  folderQ = e.target.value.trim();
  const row = $("#gallery .folders"); // only the cards are redrawn: you keep typing in the same box
  row.innerHTML = folderRow(galleryPool(), galleryFilter);
  row.classList.toggle("is-searching", !!folderQ);
  row.scrollLeft = 0;
  $$("[data-thumb-crop]", row).forEach(applyThumbnailCrop);
  $("#folder-search-count").textContent = folderQ ? `${$$(".folder", row).length} found` : "";
  rendered();
});
function folderCard(f, arts, cat, where = "") {
  const inside = newestDateFirst(entriesFor(arts, cat, true, (p) => inFolder(homeOf(p, cat), f.id), f.id)); // this folder and the folders in it
  const kids = folderKids(cat, f.id).length;
  const coverSetting = DATA.site.folder_thumbnails?.[f.id];
  const cover = typeof coverSetting === "string" ? coverSetting : coverSetting?.artwork_id;
  const coverEntry = cover && cover !== "none" ? entriesFor(arts, cat, false, (p) => inFolder(homeOf(p, cat), f.id)).find((x) => x.a.id === cover) : null;
  const pickedCover = coverEntry?.a.pics[coverEntry.j]?.url;
  const pics = cover === "none" ? [] : pickedCover ? [pickedCover] : toneFirst(inside).slice(0, 3).map((x) => x.a.pics[x.j].url);
  const crop = pickedCover && typeof coverSetting === "object" ? cropAttrs(cropOf(coverSetting)) : "";
  const picMarkup = pics.map((u) => `<img src="${esc(u)}" alt="" loading="lazy" ${crop} />`).join("");
  const hidContent = hiddenBy(folderHide.content, f.id) || (galleryFilter === "all" && folderHide.tabs.has(cat)), hidChars = hiddenBy(folderHide.characters, f.id);
  const hidNote = hidContent && hidChars ? "Artworks and characters hidden" : hidContent ? "Artworks hidden" : hidChars ? "Characters hidden" : "";
  return `
    <a class="folder ${f.hidden ? "is-off" : ""} ${hidContent ? "is-muted" : ""}" href="#artwork/${cat}/${f.id}" data-folder="${f.id}">
      <span class="folder-tab" aria-hidden="true"></span>
      <span class="folder-pics n${pics.length}">${picMarkup || `<span class="folder-empty">${cover === "none" ? "Thumbnail hidden" : "Empty folder"}</span>`}${hidNote ? `<span class="folder-hidden-tag">${EYE_OFF}${hidNote}</span>` : ""}</span>
      <span class="folder-info"><b title="${esc(f.name)}">${esc(f.name)}</b><small>${PICTURE}<span>${plural(inside.length, "artwork")}${kids ? ` · ${plural(kids, "folder")}` : ""}${where ? ` · in ${esc(where)}` : ""}${f.hidden ? " · hidden from visitors" : ""}</span></small>
        <span class="folder-more" role="button" tabindex="0" data-folder-menu="${f.id}" aria-haspopup="menu" aria-label="Options for ${esc(f.name)}" title="Folder options">${DOTS}</span></span>
    </a>`;
}

/** Gallery entries newest date first (year-only ones after the dated ones), for lists that have no sort choice of their own. */
const newestDateFirst = (list) => sortEntries(list, "date", "desc");
const yearOfEntry = (x) => Number(x.a.pics[x.j].year || x.a.year) || 0;
/** The gallery by date (year, then month, then day), by title, or by upload time (a choice only the editor has). */
function sortEntries(list, by = galleryView.sort, dir = galleryView.dir) {
  const uploaded = (x) => String(x.a.created_at || "");
  const dated = (x) => { const p = x.a.pics[x.j]; return (Number(p.year || x.a.year) || 0) * 10000 + (Number(p.month) || 0) * 100 + (Number(p.day) || 0); };
  // like Home's "Recent art": artworks with only a year aren't ranked among dated ones; they come after them (by year)
  const yearOnly = (x) => !Number(x.a.pics[x.j].month);
  const newer = (x, y) => dated(y) - dated(x) || uploaded(y).localeCompare(uploaded(x));
  const titleOf = (x) => String(x.a.pics[x.j].title || x.a.title || "").trim();
  const flip = dir === "asc" ? -1 : 1;
  return [...list].sort((x, y) => by === "uploaded" ? flip * uploaded(y).localeCompare(uploaded(x))
    : by === "title" ? flip * titleOf(y).localeCompare(titleOf(x), undefined, { numeric: true, sensitivity: "base" }) || newer(x, y)
    : yearOnly(x) - yearOnly(y) || flip * newer(x, y));
}
/** The gallery's sections, from entries already in order: { id, name, cls, items }.
    By color tone, this mode's own comes first (dull in dark mode, light in light mode) and "Other" (sketches, line art…) last. */
function groupEntries(sorted) {
  const by = groupBy(), first = firstTone();
  if (by === "none") return sorted.length ? [{ id: "all", name: "", cls: "", items: sorted }] : [];
  if (by === "tone") {
    return [first, first === "dull" ? "light" : "dull", "other"]
      .map((tone) => ({ id: `__${tone}`, name: toneText(tone), cls: `${tone === first ? "" : "is-light"} is-tone-${tone}`, items: sorted.filter((x) => toneOf(x.a.pics[x.j]) === tone) }))
      .filter((g) => g.items.length);
  }
  const oldestFirst = galleryView.sort === "date" && galleryView.dir === "asc";
  return [...new Set(sorted.map(yearOfEntry))].sort((a, b) => !a - !b || (oldestFirst ? a - b : b - a)) // no year: last
    .map((year) => ({ id: `y${year}`, name: year ? String(year) : "No year", cls: "is-year", year: true, items: sorted.filter((x) => yearOfEntry(x) === year) }));
}
/* Year headings: only the first one starts open, so the page stays short. They all start open when there's little to show, when
   something is searched or filtered (nothing found stays hidden), and in the editor. What's opened or folded is remembered while
   you browse; for a search or filter, only until it changes. */
const YEARS_ALL_OPEN = 30; // this many artworks or fewer
const YEARS_KEY = "rette-years";
const yearsOpen = JSON.parse(sessionStorage.getItem(YEARS_KEY) || "{}");
let foundYears = {}, foundFor = "";

/* Side characters: drawn on only a few artworks, so they're tagged (artwork details, search, filters, mentions)
   but get no circle in "See characters". Automatic at SIDE_MAX artworks or fewer; Edit character can set
   "Always" (circle: "show") or "Never" (circle: "hide"). The editor still shows them, dimmed, so they can be edited. */
const SIDE_MAX = 3;
/** How many artworks visitors can see this character tagged on. */
const characterArtCount = (name) => datedOnly(galleryArts()).filter((a) => charactersOf(a).some((tag) => sameName(tag, name))).length;
function isSideCharacter(name, count = characterArtCount(name)) {
  const circle = DATA.site.character_registry?.[characterFolderKey(name)]?.circle;
  return circle === "hide" || (circle !== "show" && count <= SIDE_MAX);
}
/** The characters listed in a place, by name: the ones tagged on its artworks, and the ones just created.
    Each with its picture for the current mode (see characterThumb). Side characters only in the editor. */
function charactersHere(arts, cat) {
  const registry = DATA.site.character_registry || {}, found = new Map();
  entriesFor(arts, cat, false).flatMap(({ a }) => charactersOf(a)).forEach((name) => {
    const key = characterFolderKey(name);
    if (!found.has(key)) found.set(key, { name, profile: registry[key] });
  });
  Object.entries(registry).forEach(([key, profile]) => {
    const name = String(profile?.name || key).trim();
    if (name) found.set(characterFolderKey(name), { name, profile });
  });
  const counts = new Map(); // artworks visitors see, per character
  datedOnly(galleryArts()).forEach((a) => new Set(charactersOf(a).map(characterFolderKey)).forEach((k) => counts.set(k, (counts.get(k) || 0) + 1)));
  return [...found.values()].filter((c) => characterBelongsHere(c.name, cat, galleryFolder))
    .map((c) => ({ ...c, side: isSideCharacter(c.name, counts.get(characterFolderKey(c.name)) || 0) }))
    .filter((c) => EDITING || !c.side)
    .map((c) => ({ ...c, ...characterPlacement(c.name) }))
    .filter((c) => !hiddenBy(folderHide.characters, c.folder)) // "Hide characters from this folder"
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((c) => ({ ...c, ...characterThumb(c.name, arts) }));
}
function characterCard({ name, url, crop, profile, category, folder, side }) {
  const hid = folderHide.chars.has(characterFolderKey(name));
  const credit = side ? "Side character · no circle for visitors" : profile?.creator_type === "me" ? "Original Character"
    : profile?.creator_type === "other" ? String(profile.creator_name || "").trim() : "";
  const avatar = url ? `<img src="${esc(url)}" alt="" loading="lazy" />` : `<span class="character-avatar-empty" aria-hidden="true">${esc(name.slice(0, 1).toLocaleUpperCase())}</span>`;
  return `<div class="character-card ${side ? "is-side" : ""} ${hid ? "is-muted" : ""}" data-character-card="${esc(characterFolderKey(name))}" data-character-name="${esc(name)}"><button type="button" class="character-main" data-character="${esc(name)}" data-character-category="${esc(category)}" data-character-folder="${esc(folder || "")}" aria-label="Show artwork tagged ${esc(name)}"><span class="character-avatar" ${cropAttrs(crop)}>${avatar}</span><span class="character-name">${esc(name)}</span>${credit ? `<small>${esc(credit)}</small>` : ""}${hid ? `<small class="character-hidden-tag">${EYE_OFF}Artworks hidden</small>` : ""}</button>` +
    `<button type="button" class="character-more" data-char-menu="${esc(name)}" aria-haspopup="menu" aria-expanded="false" aria-label="Options for ${esc(name)}" title="Character options">${DOTS}</button></div>`;
}

/** The posts the Artwork page can show: the editor still shows year-only ones (dimmed), to add a month. */
const galleryPool = () => (EDITING ? shownArts() : datedOnly(shownArts()));
/** What the gallery lists right now, with every filter and the search: a category shows all of its artworks;
 *  a folder shows everything in it, folders inside it included (folders only sort); a character page, its artworks. */
function galleryEntries(arts) {
  const cat = galleryFilter;
  return routeCharacter
    ? entriesFor(arts, "all", true).filter(({ a }) => charactersOf(a).some((name) => sameName(name, routeCharacter)))
    : entriesFor(arts, cat, true, galleryFolder ? (p) => inFolder(homeOf(p, cat), galleryFolder) : null);
}
/* A choice that would show no artworks, with everything else as it is, is greyed out.
   Checked only while the Filter pop-up or More filters is open. */
function syncFacetCounts() {
  if ($("#refine-pop").hidden && !$("#refine-advanced-dialog").open) return;
  const arts = galleryPool();
  const anyWith = (obj, key, value) => { const old = obj[key]; obj[key] = value; const n = galleryEntries(arts).length; obj[key] = old; return n > 0; };
  $$("[data-tone], [data-framing], [data-bg]").forEach((input) => {
    const kind = "tone" in input.dataset ? "tone" : "framing" in input.dataset ? "framing" : "bg";
    input.disabled = !input.checked && !anyWith(refine, kind, kind === "bg" ? input.value : new Set([input.value]));
    input.parentElement.classList.toggle("is-empty", input.disabled);
  });
  if (EDITING) $$("[data-ed-quality]").forEach((input) => {
    input.disabled = !input.checked && input.value !== "" && !anyWith(advancedFilters, "quality", input.value);
    input.parentElement.classList.toggle("is-empty", input.disabled);
  });
  $$("#refine-advanced select[data-advanced-filter]").forEach((sel) => {
    const key = sel.dataset.advancedFilter;
    if (DATE_KEYS.includes(key)) return;
    [...sel.options].forEach((o) => { o.disabled = o.value !== "" && o.value !== advancedFilters[key] && !anyWith(advancedFilters, key, o.value); });
  });
}
/* The filters are kept in the address (?tone=dull&char=Ann…), so a filtered gallery can be shared and survives a reload.
   Only on the Artwork page; hidden folders and the editor's own filters stay out of it. */
const FILTER_PARAMS = ["search", "sort", "group", "tone", "framing", "bg", "char", "match", "d", ...Object.keys(advancedFilters)];
function syncFilterUrl() {
  const params = new URLSearchParams(location.search);
  FILTER_PARAMS.forEach((k) => params.delete(k));
  if (currentRoute().route === "artwork") {
    const set = (k, v) => v && params.set(k, v);
    set("search", searchQ);
    if (`${galleryView.sort}-${galleryView.dir}` !== "date-desc") set("sort", `${galleryView.sort}-${galleryView.dir}`);
    if (groupBy() !== DEFAULT_GROUPS[galleryView.sort]) set("group", groupBy());
    set("tone", [...refine.tone].join(","));
    set("framing", [...refine.framing].join(","));
    set("bg", refine.bg);
    charFilter.names.forEach((name) => params.append("char", name));
    if (charFilter.all && charFilter.names.length > 1) set("match", "all");
    Object.entries(advancedFilters).forEach(([k, v]) => set(k, v));
    refine.details.forEach((values, kind) => values.forEach((v) => params.append("d", `${kind}:${v}`)));
  }
  const query = params.toString(), url = `${location.pathname}${query ? `?${query}` : ""}${location.hash}`;
  if (url !== location.pathname + location.search + location.hash) history.replaceState(history.state, "", url);
}
/** On page load: the filters from the address. */
function readFilterUrl() {
  const params = new URLSearchParams(location.search), list = (k) => (params.get(k) || "").split(",").filter(Boolean);
  const search = (params.get("search") || "").trim();
  if (search) { $("#art-search").value = search; searchQ = search.toLowerCase(); }
  const [sort, dir] = (params.get("sort") || "").split("-");
  if (["date", "title"].includes(sort) && ["asc", "desc"].includes(dir)) setSort(sort, dir);
  if (["tone", "year", "none"].includes(params.get("group"))) galleryView.groups[galleryView.sort] = params.get("group");
  refine.tone = new Set(list("tone").filter((v) => ART_TONES.includes(v)));
  refine.framing = new Set(list("framing").filter((v) => FRAMING_LABEL[v]));
  if (["with", "without"].includes(params.get("bg"))) refine.bg = params.get("bg");
  charFilter.names = params.getAll("char").map((n) => n.trim()).filter(Boolean);
  charFilter.all = params.get("match") === "all";
  Object.keys(advancedFilters).forEach((k) => { advancedFilters[k] = (params.get(k) || "").trim(); });
  params.getAll("d").forEach((d) => {
    const at = d.indexOf(":"), kind = d.slice(0, at);
    if (at > 0) (refine.details.get(kind) || refine.details.set(kind, new Set()).get(kind)).add(d.slice(at + 1));
  });
  syncChoices();
}

function renderGallery() {
  const arts = galleryPool();
  const cat = galleryFilter, byFolder = cat !== "all" && !routeCharacter;
  const open = folderOf(galleryFolder);
  if (galleryFolder && (!open || open.category !== cat || (!EDITING && hiddenSub(galleryFolder)))) galleryFolder = null; // gone or hidden
  const visible = galleryEntries(arts);
  const kids = routeCharacter ? [] : foldersHere(cat);
  const place = `${cat}|${galleryFolder || ""}`; // what's folded away is remembered for each place
  const characters = routeCharacter ? [] : charactersHere(arts, cat);
  const cShut = (cat !== "oc") !== (charactersFlippedAt === place); // open at first only on the Characters tab
  const canCreateCharacter = !routeCharacter && EDITING && (cat === "all" || cat === "oc");
  const characterBrowse = characters.length || canCreateCharacter ? `
    <section class="folder-block character-block ${cShut ? "is-collapsed" : ""}">
      <h2 class="sub-heading folders-heading"><button type="button" class="sub-toggle folders-toggle characters-toggle" data-characters="${esc(place)}" aria-expanded="${!cShut}">
        <span class="sub-name">${cShut ? "See characters" : "Hide characters"}</span>
        <span class="sub-line"></span><small>${characters.length}</small>
        ${CHEVRON}
      </button></h2>
      <div class="character-list">${characters.map(characterCard).join("")
        || '<p class="muted small">Create a character here, or tag its name on an artwork.</p>'}</div>
    </section>` : "";

  // the artworks, in sections that fold away: by year, by color tone, or all together ("Group by")
  const groups = groupEntries(sortEntries(visible));
  const looking = lookingFor();
  if (looking !== foundFor) { foundFor = looking; foundYears = {}; } // another search or filter: every year open again
  const flat = groups.flatMap((g) => g.items); // viewer follows on-screen order
  const tagOf = (p) => (byFolder ? FRAMING_LABEL[p.framing] : CAT_LABEL[p.cat]);

  // where you are: Fanart › Folder › Folder inside (or › Character), in its own bar with a back button
  const SEP = `<span class="crumb-sep" aria-hidden="true">›</span>`;
  const trail = folderPath(galleryFolder).filter((f) => f.category === cat);
  const crumbBar = (kind, back, links, current) => `<nav class="crumbs" aria-label="${kind}">
    <a class="crumb-back" href="${back}" aria-label="Back" title="Back">←</a>
    <span class="crumb-trail">${links.map(([href, name]) => `<a href="${href}">${esc(name)}</a>${SEP}`).join("")}<b aria-current="page">${esc(current)}</b></span>
  </nav>`;
  const tabLink = [cat === "all" ? "#artwork" : `#artwork/${cat}`, TAB_LABEL[cat] || "Artworks"];
  const folderLinks = (list) => list.map((f) => [`#artwork/${cat}/${f.id}`, f.name]);
  const crumbs = routeCharacter
    ? crumbBar("Character", trail.length ? `#artwork/${cat}/${trail.at(-1).id}` : tabLink[0], [tabLink, ...folderLinks(trail)], routeCharacter)
    : byFolder && trail.length
      ? crumbBar("Folders", trail.length > 1 ? `#artwork/${cat}/${trail.at(-2).id}` : tabLink[0], [tabLink, ...folderLinks(trail.slice(0, -1))], trail.at(-1).name)
      : "";
  // the folders start open; their heading folds them away (remembered while you browse)
  const fShut = !!foldersShut[place];
  if (folderQKey !== place) { folderQ = ""; folderSearchOpen = false; folderQKey = place; } // another place: a new search
  const folderGrid = !routeCharacter && (kids.length || EDITING) ? `
    <section class="folder-block ${fShut ? "is-collapsed" : ""}">
      <div class="folders-top"><h2 class="sub-heading folders-heading"><button type="button" class="sub-toggle folders-toggle" data-folders="${esc(place)}" aria-expanded="${!fShut}">
        ${FOLDER}<span class="sub-name">${galleryFolder ? "Gallery inside" : "Gallery"}</span>
        <span class="sub-line"></span><small>${kids.length}</small>
        ${CHEVRON}
      </button></h2>
        ${foldersToSearch(cat).length >= FOLDER_SEARCH_MIN ? `<div class="folder-search ${folderSearchOpen ? "is-open" : ""}">
          <button type="button" id="folder-search-btn" aria-label="Search folders" title="Search folders" aria-expanded="${folderSearchOpen}" aria-controls="folder-search"><svg viewBox="0 0 20 20" width="17" height="17" aria-hidden="true"><circle cx="8.5" cy="8.5" r="6" stroke="currentColor" stroke-width="2" fill="none"/><path d="M13 13l5 5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></button>
          <input type="search" id="folder-search" value="${esc(folderQ)}" placeholder="Search folders" aria-label="Search folders by name" autocomplete="off" />
          <small id="folder-search-count" aria-live="polite"></small>
        </div>` : ""}
      </div>
      <div class="folders-body">
        <div class="folders ${folderQ ? "is-searching" : ""}" data-parent="${galleryFolder || ""}" data-key="${esc(place)}">${folderRow(arts, cat)}</div>
        <button type="button" class="folder-step is-prev" data-folder-step="-1" aria-label="Earlier folders" hidden><svg viewBox="0 0 12 22" width="15" height="28" aria-hidden="true"><path d="M10.5 1.5 1.5 11l9 9.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
        <button type="button" class="folder-step is-next" data-folder-step="1" aria-label="More folders" hidden><svg viewBox="0 0 12 22" width="15" height="28" aria-hidden="true"><path d="m1.5 1.5 9 9.5-9 9.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
      </div>
    </section>` : "";
  let i = 0;
  const content = flat.length ? groups.map((g, nth) => {
    const key = `${place}|${g.year && routeCharacter ? `${routeCharacter}|` : ""}${g.id}`;
    const shut = g.year ? !((looking ? foundYears : yearsOpen)[key] ?? (nth === 0 || !!looking || EDITING || flat.length <= YEARS_ALL_OPEN))
      : !!g.name && collapsedGroups.has(key);
    return `
    <section class="art-group ${shut ? "is-collapsed" : ""} ${g.cls}">
      ${g.name ? `<h2 class="sub-heading"><button type="button" class="sub-toggle" data-group="${esc(key)}" ${g.year ? "data-year-group" : ""} aria-expanded="${!shut}">
        <span class="sub-name">${esc(g.name)}</span><span class="sub-line"></span><small>${g.items.length}</small>
        ${CHEVRON}
      </button></h2>` : ""}
      <div class="gallery">${g.items.map((x) => artFigure(x, i++, tagOf, byFolder ? "framing" : "cat")).join("")}</div>
    </section>`;
  }).join("")
    : kids.length && byFolder ? "" : `<div class="empty-state"><p class="muted">${routeCharacter
      ? `No artwork has been added for ${esc(routeCharacter)} yet.`
      : searchQ ? `Nothing matches “${esc(searchQ)}”${refineActive() ? " with these filters" : ""}.`
      : refineActive() ? "No artworks match these filters." : galleryFolder ? "This folder is empty." : "Nothing here yet."}</p>
       ${routeCharacter && EDITING ? `<button class="ed-ui btn btn-primary gloss" type="button" data-act="character-photos" data-character-name="${esc(routeCharacter)}">Select or add photos</button>`
        : refineActive() || searchQ ? `<button class="btn btn-ghost gloss" type="button" data-clear-refine>Clear search &amp; filters</button>` : ""}</div>`;
  $("#gallery").innerHTML = crumbs + folderGrid + characterBrowse + content;
  const trailEl = $("#gallery .crumb-trail");
  if (trailEl) trailEl.scrollLeft = trailEl.scrollWidth; // phones: a long trail scrolls sideways; show where you are
  restoreFolderScroll();
  if (folderQ && $("#folder-search-count")) $("#folder-search-count").textContent = `${$$("#gallery .folder").length} found`;
  $$("#gallery [data-thumb-crop]").forEach(applyThumbnailCrop);
  wireGallery($("#gallery"), listOf(flat));

  $$("[data-filter]").forEach((btn) => {
    const f = btn.dataset.filter;
    btn.querySelector(".count").textContent = entriesFor(arts, f).length;
    btn.classList.toggle("is-active", f === galleryFilter);
    btn.setAttribute("aria-selected", f === galleryFilter);
  });
  const n = refineCount();
  $("#refine-count").textContent = n; $("#refine-count").hidden = !n;
  $("#refine-btn").classList.toggle("is-on", n > 0);
  const activeFilters = [], advancedActiveFilters = [];
  const showChips = (box, list) => { $(box).innerHTML = list.join(""); $(box).hidden = !list.length; };
  const addActive = (list, type, key, value, label) => list.push(`<button type="button" class="refine-chip" data-remove-filter="${esc(type)}" data-filter-key="${esc(key)}" data-filter-value="${esc(value)}"><span>${esc(label)}</span><b aria-hidden="true">×</b></button>`);
  refine.framing.forEach((value) => addActive(activeFilters, "framing", "framing", value, FRAMING_LABEL[value] || value));
  refine.tone.forEach((value) => addActive(activeFilters, "tone", "tone", value, toneText(value)));
  if (refine.bg) addActive(activeFilters, "background", "background", refine.bg, BG_LABEL[refine.bg]);
  if (EDITING) edRefine.missing.forEach((key) => addActive(activeFilters, "missing", key, key, MISSING_LABEL[key]));
  $("#refine-ed").hidden = !EDITING;
  $$("[data-missing]").forEach((input) => { input.checked = edRefine.missing.has(input.value); });
  $$("[data-ed-quality]").forEach((input) => { input.checked = input.value === (advancedFilters.quality || ""); });
  syncSortControls();
  $("#refine-advanced-done").textContent = flat.length ? `Show ${plural(flat.length, "artwork")}` : "No artworks match"; // it closes the window
  const detailNames = { year: "Date", cat: "Category", character: "Character", subcategory_id: "Folder", client: "Client", service_id: "Service", source: "Commission source", description: "Description" };
  refine.details.forEach((values, kind) => values.forEach((value) => {
    let label = value;
    if (kind === "cat") label = CAT_LABEL[value] || value;
    else if (kind === "subcategory_id") label = subName(value) || value;
    else if (kind === "client") label = value.split("|")[1] || "Anonymous";
    else if (kind === "service_id") label = serviceById(value)?.name || value;
    const list = ["year", "character", "client", "service_id", "description"].includes(kind) ? advancedActiveFilters : activeFilters;
    addActive(list, "detail", kind, value, `${detailNames[kind] || kind}: ${label}`);
  }));
  const allPics = arts.flatMap((a) => a.pics.map((p) => ({ p, a })));
  const options = (values) => [...new Set(values.filter(Boolean))].sort((a, b) => String(a).localeCompare(String(b), undefined, { numeric: true }));
  Object.entries({
    client: allPics.filter(({ p }) => p.client_type === "named").map(({ p }) => p.client_name),
    character: [...characterNameMap().values()].filter((name) => !charFilter.names.some((n) => sameName(n, name))), // the ones not picked yet
  }).forEach(([key, names]) => { $(`#refine-${key}-options`).innerHTML = options(names).map((name) => `<option value="${esc(name)}"></option>`).join(""); });
  // menus filled from the content: only redrawn when they change (one may be open)
  const fill = (key, list) => {
    const sel = $(`[data-advanced-filter="${key}"]`), html = list.map(([v, text]) => `<option value="${esc(v)}">${esc(text)}</option>`).join("");
    if (sel._html !== html) sel.innerHTML = sel._html = html;
  };
  fill("service", [["", "Any service"], ...DATA.services.map((s) => [s.id, s.name])]);
  const linked = new Set(Object.values(DATA.site.artwork_projects || {}));
  const projects = (DATA.site.projects?.items || []).filter((pr) => linked.has(pr.id));
  fill("project", [["", "Any"], ["any", "In a project"], ...projects.map((pr) => [pr.id, pr.title || "Untitled project"])]);
  $("#refine-project-field").hidden = !projects.length && !advancedFilters.project;
  $("#refine-char-chips").innerHTML = charFilter.names.map((name) => `<button type="button" class="refine-chip" data-remove-filter="chars" data-filter-value="${esc(name)}" aria-label="Remove ${esc(name)}"><span>${esc(name)}</span><b aria-hidden="true">×</b></button>`).join("");
  $("#refine-char-mode").hidden = charFilter.names.length < 2;
  $("#refine-char-mode").value = charFilter.all ? "all" : "any";
  Object.entries(advancedFilters).forEach(([key, value]) => { if (value && !DATE_KEYS.includes(key)) addActive(advancedActiveFilters, "advanced", key, value, advancedLabel(key, value)); });
  if (dateFilterText()) addActive(advancedActiveFilters, "advanced", "date", dateFilterText(), `Date: ${dateFilterText()}`);
  [["content", "Hidden artworks"], ["characters", "Hidden characters"]].forEach(([kind, what]) => {
    if (allFoldersHidden(kind)) addActive(advancedActiveFilters, "folderhide", kind, "*", `${what}: all folders`);
    else folderHide[kind].forEach((id) => { if (folderOf(id)) addActive(advancedActiveFilters, "folderhide", kind, id, `${what}: ${subName(id)}`); });
  });
  folderHide.tabs.forEach((tab) => addActive(advancedActiveFilters, "folderhide", "tabs", tab, `Hidden tab: ${TAB_LABEL[tab]}`));
  if (folderHide.chars.size) { const names = characterNameMap(); folderHide.chars.forEach((k) => addActive(advancedActiveFilters, "folderhide", "chars", k, `Hidden: art with ${names.get(k) || k}`)); }
  $$("[data-hide-tab]").forEach((box) => { box.checked = folderHide.tabs.has(box.value); });
  renderFolderHideList();
  showChips("#refine-active", activeFilters);
  showChips("#refine-advanced-active", advancedActiveFilters);
  const advancedN = advancedActiveFilters.length + charFilter.names.length; // the characters show as chips by their box
  $("#refine-advanced-count").textContent = advancedN;
  $("#refine-advanced-count").hidden = !advancedN;
  $("#refine-advanced-toggle").classList.toggle("is-on", advancedN > 0);
  renderDateFilter(options(allPics.map(({ p, a }) => p.year || a.year).filter(Boolean).map(String)).reverse());
  $$("#refine-advanced [data-advanced-filter]").forEach((input) => {
    const value = advancedFilters[input.dataset.advancedFilter] || "";
    if (input !== document.activeElement) input.value = value;
    if (input.tagName === "SELECT") input.classList.toggle("is-set", !!value);
  });
  $("#art-search-count").hidden = !searchQ;
  $("#art-search-count").textContent = plural(flat.length, "result");
  syncFacetCounts();
  syncFilterUrl();

  renderBanner(Rette.pickFeatured(galleryArts(), DATA.site.featured, firstTone()));
  try { renderCommissionWorks(); }
  catch (error) { console.error("Could not render commissioned artwork previews:", error); }
  try { renderHomeRecent(); }
  catch (error) { console.error("Could not render Home artwork previews:", error); }
  rendered();
}

/* ---------- the Home banner: featured artworks that fade into each other, each cropped as chosen in the editor ---------- */
const BANNER_EVERY = 3000; // ms each picture stays
const banner = { key: "", at: 0, timer: 0, paused: false };
const calmMotion = matchMedia("(prefers-reduced-motion: reduce)");
/** How a picture is cropped in the banner: its center and zoom (see cropOf), set in the editor's Home pictures window. */
const bannerCrop = (id) => cropOf(DATA.site.banner_crops?.[id]);
function renderBanner(picks) {
  const key = JSON.stringify(picks.map((a) => [a.id, a.url, DATA.site.banner_crops?.[a.id]]));
  if (key === banner.key) return; // the same pictures: keep the slideshow going where it is
  banner.key = key;
  banner.at = 0;
  $("#banner-slides").innerHTML = picks.map((a, j) => `<div class="banner-slide ${j ? "" : "is-on"}" ${cropAttrs(bannerCrop(a.id))}><img src="${esc(a.url)}" alt="" /></div>`).join("");
  $$("#banner-slides [data-thumb-crop]").forEach(applyThumbnailCrop);
  $("#banner-dots").hidden = picks.length < 2;
  $("#banner-dots").innerHTML = picks.map((a, j) => `<button type="button" data-banner="${j}" aria-label="Picture ${j + 1} of ${picks.length}: ${esc(a.title)}" ${j ? "" : 'aria-current="true"'}></button>`).join("");
  startBanner();
}
function showBannerSlide(j) {
  const slides = $$("#banner-slides .banner-slide");
  if (!slides.length) return;
  banner.at = (j + slides.length) % slides.length;
  slides.forEach((s, k) => s.classList.toggle("is-on", k === banner.at));
  $$("#banner-dots button").forEach((b, k) => (k === banner.at ? b.setAttribute("aria-current", "true") : b.removeAttribute("aria-current")));
}
/** Moves on by itself only while the banner can be seen and no one is pointing at it (and not for people who turned motion off). */
function startBanner() {
  clearInterval(banner.timer);
  if ($$("#banner-slides .banner-slide").length < 2 || calmMotion.matches) return;
  banner.timer = setInterval(() => {
    if (!banner.paused && !document.hidden && currentRoute().route === "home") showBannerSlide(banner.at + 1);
  }, BANNER_EVERY);
}
$("#banner-dots").addEventListener("click", (e) => {
  const dot = e.target.closest("[data-banner]");
  if (!dot) return;
  showBannerSlide(Number(dot.dataset.banner));
  startBanner(); // a full turn for the one picked
});
["pointerenter", "focusin"].forEach((t) => $("#banner").addEventListener(t, () => (banner.paused = true)));
["pointerleave", "focusout"].forEach((t) => $("#banner").addEventListener(t, () => (banner.paused = false)));
calmMotion.addEventListener("change", startBanner);
// drawn while Home was hidden (no size yet), or the window changed: place the cropped pictures again
new ResizeObserver(() => $$("#banner-slides [data-thumb-crop]").forEach(applyThumbnailCrop)).observe($("#banner"));
/** The banner runs from one edge of the window to the other: it needs the width without the scrollbar. */
const setPageWidth = () => document.documentElement.style.setProperty("--page-w", `${document.documentElement.clientWidth}px`);
setPageWidth();
addEventListener("resize", setPageWidth);

/* commissioned works on the Commission page */
function renderCommissionWorks() {
  const all = newestDateFirst(entriesFor(shownArts(), "commission", false));
  const list = toneFirst(all);
  $("#comm-works-wrap").hidden = !list.length;
  $("#comm-works").innerHTML = list.slice(0, COMM_PREVIEW).map((x, j) => artFigure(x, j, (p) => FRAMING_LABEL[p.framing], "framing")).join("");
  wireGallery($("#comm-works"), listOf(list));
  $("#comm-more").parentElement.hidden = list.length <= COMM_PREVIEW;
  $("#comm-more").textContent = `See all ${list.length} commissions →`;
}

/* the newest artworks on Home */
function renderHomeRecent() {
  const entries = entriesFor(galleryArts(), "all", false).filter((x) => hasMonth(x.a.pics[x.j])); // a year alone isn't "recent" enough to tell
  const recent = toneFirst(newestDateFirst(entries)).slice(0, 4);
  $("#home-recent-wrap").hidden = !recent.length;
  $("#home-recent-grid").innerHTML = recent.map((x, i) => artFigure(x, i, (p) => CAT_LABEL[p.cat])).join("");
  wireGallery($("#home-recent-grid"), listOf(recent));
}

/* category tabs and folders (kept in the address: #artwork/oc/<folder>, so links and Back work) */
$$('[data-filter]').forEach((btn) => btn.addEventListener("click", () => {
  routeCharacter = "";
  galleryFilter = btn.dataset.filter;
  galleryFolder = null;
  setHash(galleryFilter === "all" ? "artwork" : `artwork/${galleryFilter}`);
  renderGallery();
}));

/* collapsible sub-category headings (remembered while you browse) */
const collapsedGroups = new Set(JSON.parse(sessionStorage.getItem("rette-collapsed") || "[]"));
/* the folders heading: opened or closed per place, remembered while you browse */
const foldersShut = JSON.parse(sessionStorage.getItem("rette-folders") || "{}");
/* a folder's ⋯ menu: hide the artworks in it, or the characters that belong to it (a filter, for anyone) */
document.body.insertAdjacentHTML("beforeend", `<div class="folder-menu" id="folder-menu" role="menu" hidden>
  <p class="folder-menu-title" id="folder-menu-title"></p>
  <button type="button" role="menuitemcheckbox" data-hide-kind="content"></button>
  <button type="button" role="menuitemcheckbox" data-hide-kind="characters"></button>
</div>`);
const folderMenu = $("#folder-menu");
let folderMenuFor = null, folderMenuBtn = null;
function closeFolderMenu(focusBack = false) {
  if (folderMenu.hidden) return;
  folderMenu.hidden = true;
  folderMenuBtn?.setAttribute("aria-expanded", "false");
  if (focusBack) folderMenuBtn?.focus();
  folderMenuFor = folderMenuBtn = null;
}
function openFolderMenu(btn) {
  const f = folderOf(btn.dataset.folderMenu);
  if (!f) return;
  if (folderMenuFor === f.id && !folderMenu.hidden) return closeFolderMenu();
  closeFolderMenu();
  folderMenuFor = f.id; folderMenuBtn = btn;
  $("#folder-menu-title").textContent = f.name;
  $$("[data-hide-kind]", folderMenu).forEach((b) => {
    const on = folderHide[b.dataset.hideKind].has(f.id);
    b.setAttribute("aria-checked", on);
    b.innerHTML = `${on ? EYE_OFF : `<span class="folder-menu-box" aria-hidden="true"></span>`}<span>${b.dataset.hideKind === "content"
      ? (on ? "Show folder content" : "Hide folder content")
      : (on ? "Show characters from this folder" : "Hide characters from this folder")}</span>`;
  });
  folderMenu.hidden = false;
  btn.setAttribute("aria-expanded", "true");
  // fixed to the screen (the folder row scrolls sideways on phones and would cut it off)
  const r = btn.getBoundingClientRect(), w = folderMenu.offsetWidth, h = folderMenu.offsetHeight;
  const left = Math.min(Math.max(8, r.right - w), innerWidth - w - 8);
  const top = r.bottom + 6 + h > innerHeight - 8 ? Math.max(8, r.top - h - 6) : r.bottom + 6;
  folderMenu.style.left = `${left}px`;
  folderMenu.style.top = `${top}px`;
  $("[data-hide-kind]", folderMenu).focus({ preventScroll: true });
}
function toggleFolderHide(kind, id, on = !folderHide[kind].has(id)) {
  on ? folderHide[kind].add(id) : folderHide[kind].delete(id);
  saveFolderHide();
  renderGallery();
}
folderMenu.addEventListener("click", (e) => {
  const b = e.target.closest("[data-hide-kind]");
  if (!b || !folderMenuFor) return;
  const id = folderMenuFor, name = folderOf(id)?.name || "this folder", kind = b.dataset.hideKind;
  closeFolderMenu();
  toggleFolderHide(kind, id);
  const on = folderHide[kind].has(id);
  toast(kind === "content"
    ? (on ? `Artworks in “${name}” are hidden. Undo it here or in Filter › More filters.` : `Artworks in “${name}” are shown again.`)
    : (on ? `Characters from “${name}” are hidden. Undo it here or in Filter › More filters.` : `Characters from “${name}” are shown again.`));
});
folderMenu.addEventListener("keydown", (e) => {
  const items = $$("[data-hide-kind]", folderMenu), k = items.indexOf(document.activeElement);
  if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); items[(k + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length].focus(); }
});
/* a character's ⋯ menu: hide every artwork it's tagged on from the gallery (a filter, for anyone; kept while browsing) */
document.body.insertAdjacentHTML("beforeend", `<div class="folder-menu" id="char-menu" role="menu" hidden>
  <p class="folder-menu-title" id="char-menu-title"></p>
  <button type="button" role="menuitemcheckbox" id="char-menu-hide"></button>
</div>`);
const charMenu = $("#char-menu");
let charMenuFor = "", charMenuBtn = null;
function closeCharMenu(focusBack = false) {
  if (charMenu.hidden) return;
  charMenu.hidden = true;
  charMenuBtn?.setAttribute("aria-expanded", "false");
  if (focusBack) charMenuBtn?.focus();
  charMenuFor = ""; charMenuBtn = null;
}
function openCharMenu(btn) {
  const name = btn.dataset.charMenu;
  if (charMenuFor === name && !charMenu.hidden) return closeCharMenu();
  closeCharMenu(); closeFolderMenu();
  charMenuFor = name; charMenuBtn = btn;
  const on = folderHide.chars.has(characterFolderKey(name)), b = $("#char-menu-hide");
  $("#char-menu-title").textContent = name;
  b.setAttribute("aria-checked", on);
  b.innerHTML = `${on ? EYE_OFF : `<span class="folder-menu-box" aria-hidden="true"></span>`}<span>${on ? "Show artworks with this character" : "Hide artworks with this character"}</span>`;
  charMenu.hidden = false;
  btn.setAttribute("aria-expanded", "true");
  const r = btn.getBoundingClientRect(), w = charMenu.offsetWidth, h = charMenu.offsetHeight;
  charMenu.style.left = `${Math.min(Math.max(8, r.right - w), innerWidth - w - 8)}px`;
  charMenu.style.top = `${r.bottom + 6 + h > innerHeight - 8 ? Math.max(8, r.top - h - 6) : r.bottom + 6}px`;
  b.focus({ preventScroll: true });
}
$("#char-menu-hide").addEventListener("click", () => {
  const name = charMenuFor, key = characterFolderKey(name);
  if (!name) return;
  closeCharMenu();
  folderHide.chars.has(key) ? folderHide.chars.delete(key) : folderHide.chars.add(key);
  saveFolderHide();
  renderGallery();
  toast(folderHide.chars.has(key)
    ? `Artworks with ${name} are hidden. Undo it from ${name}’s ⋯ menu or in Filter › More filters.`
    : `Artworks with ${name} are shown again.`);
});
document.addEventListener("click", (e) => { if (!e.target.closest("#char-menu, [data-char-menu]")) closeCharMenu(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !charMenu.hidden) closeCharMenu(true); });
addEventListener("resize", () => closeCharMenu());
addEventListener("scroll", () => closeCharMenu(), { passive: true });
document.addEventListener("click", (e) => { if (!e.target.closest("#folder-menu, [data-folder-menu]")) closeFolderMenu(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !folderMenu.hidden) closeFolderMenu(true); });
addEventListener("resize", () => closeFolderMenu());
addEventListener("scroll", () => closeFolderMenu(), { passive: true });
$("#gallery").addEventListener("scroll", () => closeFolderMenu(), { capture: true, passive: true }); // the folder row scrolling sideways
$("#gallery").addEventListener("keydown", (e) => {
  const btn = e.target.closest("[data-folder-menu]");
  if (btn && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); e.stopPropagation(); openFolderMenu(btn); }
});

$("#gallery").addEventListener("click", (e) => {
  const menuBtn = e.target.closest("[data-folder-menu]");
  if (menuBtn) { // the ⋯ sits inside the folder's link: don't open the folder
    e.preventDefault();
    e.stopPropagation();
    openFolderMenu(menuBtn);
    return;
  }
  const charDots = e.target.closest("[data-char-menu]");
  if (charDots) { e.preventDefault(); e.stopPropagation(); openCharMenu(charDots); return; }
  const characterToggle = e.target.closest("[data-characters]");
  if (characterToggle) {
    const key = characterToggle.dataset.characters;
    charactersFlippedAt = charactersFlippedAt === key ? "" : key;
    renderGallery();
    return;
  }
  const character = e.target.closest("[data-character]");
  if (character) {
    // Every character has a stable gallery route, including characters with no tagged art yet.
    e.preventDefault();
    e.stopPropagation();
    routeCharacter = character.dataset.character;
    const category = character.dataset.characterCategory || "oc";
    const folder = character.dataset.characterFolder || "root";
    const characterHash = `#artwork/${category}/${folder}/character/${encodeURIComponent(routeCharacter)}`;
    if (location.hash === characterHash) renderGallery();
    else location.hash = characterHash;
    return;
  }
  const t = e.target.closest(".folders-toggle:not(.characters-toggle)");
  if (!t) return;
  const block = t.closest(".folder-block");
  const shut = !block.classList.contains("is-collapsed");
  block.classList.toggle("is-collapsed", shut);
  if (!shut) { block.querySelectorAll("[data-thumb-crop]").forEach(applyThumbnailCrop); restoreFolderScroll(); }
  t.setAttribute("aria-expanded", !shut);
  foldersShut[t.dataset.folders] = shut;
  sessionStorage.setItem("rette-folders", JSON.stringify(foldersShut));
});
$("#gallery").addEventListener("click", (e) => {
  const t = e.target.closest(".sub-toggle:not(.folders-toggle)");
  if (!t) return;
  const group = t.closest(".art-group");
  const shut = !group.classList.contains("is-collapsed");
  group.classList.toggle("is-collapsed", shut);
  t.setAttribute("aria-expanded", !shut);
  refreshImageLoaders(); // what's below moved
  if ("yearGroup" in t.dataset) {
    if (foundFor) foundYears[t.dataset.group] = !shut;
    else { yearsOpen[t.dataset.group] = !shut; sessionStorage.setItem(YEARS_KEY, JSON.stringify(yearsOpen)); }
    return;
  }
  shut ? collapsedGroups.add(t.dataset.group) : collapsedGroups.delete(t.dataset.group);
  sessionStorage.setItem("rette-collapsed", JSON.stringify([...collapsedGroups]));
});

/* the Filter pop-up (grouping, sorting, color tone, framing, background) */
function setPop(open) {
  $("#refine-pop").hidden = !open;
  $("#refine-btn").setAttribute("aria-expanded", open);
  if (open) syncFacetCounts();
}
$("#refine-btn").addEventListener("click", (e) => { e.stopPropagation(); setPop($("#refine-pop").hidden); });
document.addEventListener("click", (e) => { if (!e.target.closest(".refine")) setPop(false); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") setPop(false); });
$("#refine-pop").addEventListener("change", (e) => {
  if (e.target.matches("select")) return; // sorting and grouping: below
  if (e.target.matches("[data-ed-quality]")) { advancedFilters.quality = e.target.value; return renderGallery(); } // the same choice as More filters › Quality
  refine.framing = new Set($$("[data-framing]:checked").map((c) => c.value));
  refine.tone = new Set($$("[data-tone]:checked").map((c) => c.value));
  refine.bg = $("[data-bg]:checked")?.value || "";
  edRefine.missing = new Set($$("[data-missing]:checked").map((c) => c.value));
  renderGallery();
});
/* sorting ("date-desc", "title-asc"…) and grouping */
$("[data-sort]").addEventListener("change", (e) => { setSort(...e.target.value.split("-")); renderGallery(); });
$("[data-group-by]").addEventListener("change", (e) => {
  galleryView.groups[galleryView.sort] = e.target.value;
  sessionStorage.setItem(GROUP_KEY, JSON.stringify(galleryView.groups));
  renderGallery();
});
function clearRefine() {
  resetRefineState();
  galleryView.groups = { ...DEFAULT_GROUPS };
  sessionStorage.removeItem(GROUP_KEY);
  renderGallery();
}
$("#refine-advanced-toggle").addEventListener("click", () => {
  setPop(false);
  $("#refine-advanced-dialog").showModal();
  $("#refine-advanced-toggle").setAttribute("aria-expanded", "true");
  syncFacetCounts();
});
/* More filters › Characters: pick a name from the suggestions (or type it and press Enter) to add it as a chip */
const charInput = $("#refine-char-input");
function addTypedCharacter() {
  const typed = charInput.value.trim(), name = typed && [...characterNameMap().values()].find((n) => sameName(n, typed));
  if (!name) return false;
  toggleCharFilter(name, true);
  charInput.value = "";
  renderGallery();
  return true;
}
charInput.addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || !charInput.value.trim()) return;
  e.preventDefault();
  if (!addTypedCharacter()) { charInput.setCustomValidity("No character has that name. Pick one from the list."); charInput.reportValidity(); }
});
charInput.addEventListener("input", (e) => {
  charInput.setCustomValidity("");
  if (e.inputType !== "insertText" && !e.inputType?.startsWith("delete")) addTypedCharacter(); // picked from the suggestions
});
$("#refine-char-mode").addEventListener("change", (e) => { charFilter.all = e.target.value === "all"; renderGallery(); });
$("#refine-char-chips").addEventListener("click", removeFilterChip);
closable("#refine-advanced-dialog", "#refine-advanced-close, #refine-advanced-done");
$("#refine-advanced-dialog").addEventListener("close", () => $("#refine-advanced-toggle").setAttribute("aria-expanded", "false"));
$("#refine-advanced").addEventListener("input", (e) => {
  const field = e.target.dataset.advancedFilter;
  if (!field || !(field in advancedFilters)) return;
  advancedFilters[field] = e.target.value.trim();
  if (Number(advancedFilters.yearTo) <= Number(advancedFilters.year) || !advancedFilters.year) advancedFilters.yearTo = ""; // a range needs a later year
  const { month, day } = advancedFilters; // a day needs a month that has it
  if (day && (!month || Number(day) > Rette.daysInMonth(oneYear(), month))) advancedFilters.day = "";
  renderGallery();
});
$("#refine-advanced-clear").addEventListener("click", () => {
  clearAdvanced();
  clearFolderHide();
  renderGallery();
});
/** The year picked under Date, when it's a single one (a range may have leap years in it). */
const oneYear = () => (advancedFilters.yearTo ? "" : advancedFilters.year);
/** More filters › Date: the choices in Month, Day, Year and To year (the years there are artworks from, newest first). */
function renderDateFilter(years) {
  const { year, yearTo, month, day } = advancedFilters;
  if (year && !years.includes(year)) years.unshift(year);
  const fill = (key, any, list, value) => {
    const sel = $(`[data-advanced-filter="${key}"]`);
    const html = [["", any], ...list].map(([v, label]) => `<option value="${esc(v)}">${esc(label)}</option>`).join("");
    if (sel._html !== html) sel.innerHTML = sel._html = html; // only when they change: it may be open
    sel.value = value;
    sel.classList.toggle("is-set", !!value);
  };
  fill("month", "Month", Rette.MONTHS.map((name, i) => [String(i + 1), name]), month);
  fill("day", "Day", Array.from({ length: month ? Rette.daysInMonth(oneYear(), month) : 31 }, (_, i) => [String(i + 1), String(i + 1)]), day);
  fill("year", "Year", years.map((y) => [y, y]), year);
  const later = years.filter((y) => Number(y) > Number(year));
  fill("yearTo", "To year", later.map((y) => [y, `to ${y}`]), yearTo);
  const until = $('[data-advanced-filter="yearTo"]');
  until.disabled = !year || !later.length;
  until.title = !year ? "Pick a year first" : later.length ? "" : "There's nothing after this year";
  const days = $('[data-advanced-filter="day"]');
  days.disabled = !month;
  days.title = month ? "" : "Pick a month first";
}
/** More filters › Hide by folder: every folder visitors can see, by tab, with its two switches; "All folders" ticks a whole column. */
function renderFolderHideList() {
  const list = $("#refine-folder-list");
  const all = hideableFolders();
  const row = (cls, depth, name, boxes) => `<div class="refine-folder-row ${cls}" style="--depth:${depth}"><span class="refine-folder-name">${name}</span>${boxes}</div>`;
  const kinds = [["content", "artworks"], ["characters", "characters"]];
  const boxes = (attr, value, checked, where) => kinds.map(([kind, what]) =>
    `<label class="refine-folder-opt" title="Hide ${what} ${esc(where)}"><input type="checkbox" ${attr}="${kind}" value="${esc(value)}" aria-label="Hide ${what} ${esc(where)}" ${checked(kind) ? "checked" : ""} /></label>`).join("");
  let cat = "";
  $("#refine-folders").hidden = !all.length;
  list.innerHTML = `<div class="refine-folder-head">
      <div class="refine-folder-cols" aria-hidden="true"><span>Artworks</span><span>Characters</span></div>
      ${row("is-all", 0, "<span>All folders</span>", boxes("data-folder-all", "", allFoldersHidden, "in all folders"))}
    </div>` + all.map(({ f, cat: c, depth }) => {
    const head = c === cat ? "" : `<p class="refine-folder-cat">${esc(TAB_LABEL[c])}</p>`;
    cat = c;
    return head + row("", depth, `${FOLDER}<span>${esc(f.name)}</span>`, boxes("data-folder-hide", f.id, (kind) => folderHide[kind].has(f.id), `in ${f.name}`));
  }).join("");
  $$("[data-folder-all]", list).forEach((b) => { // some but not all: a dash
    b.indeterminate = !b.checked && all.some(({ f }) => folderHide[b.dataset.folderAll].has(f.id));
  });
}
$("#refine-tabs").addEventListener("change", (e) => {
  const box = e.target.closest("[data-hide-tab]");
  if (box) toggleFolderHide("tabs", box.value, box.checked);
});
$("#refine-folders-toggle").addEventListener("click", (e) => {
  const body = $("#refine-folders-body");
  body.hidden = !body.hidden;
  e.currentTarget.setAttribute("aria-expanded", String(!body.hidden));
});
$("#refine-folder-list").addEventListener("change", (e) => {
  const every = e.target.closest("[data-folder-all]");
  if (every) {
    const kind = every.dataset.folderAll;
    if (every.checked) hideableFolders().forEach(({ f }) => folderHide[kind].add(f.id));
    else folderHide[kind].clear();
    saveFolderHide();
    renderGallery();
    $(`#refine-folder-list [data-folder-all="${kind}"]`)?.focus();
    return;
  }
  const box = e.target.closest("[data-folder-hide]");
  if (!box) return;
  const kind = box.dataset.folderHide, id = box.value;
  toggleFolderHide(kind, id, box.checked); // redraws the list: keep the keyboard where it was
  $(`#refine-folder-list [data-folder-hide="${kind}"][value="${CSS.escape(id)}"]`)?.focus();
});
/** Ticks the Filter pop-up's boxes to match what's chosen. */
function syncChoices() {
  $$("[data-framing]").forEach((input) => { input.checked = refine.framing.has(input.value); });
  $$("[data-tone]").forEach((input) => { input.checked = refine.tone.has(input.value); });
  $$("[data-bg]").forEach((input) => { input.checked = input.value === refine.bg; });
}
function removeFilterChip(e) {
  const button = e.target.closest("[data-remove-filter]");
  if (!button) return;
  const { removeFilter: type, filterKey: key, filterValue: value } = button.dataset;
  if (type === "framing") refine.framing.delete(value);
  else if (type === "tone") refine.tone.delete(value);
  else if (type === "background") refine.bg = "";
  else if (type === "missing") edRefine.missing.delete(key);
  else if (type === "chars") toggleCharFilter(value, false);
  else if (type === "detail") {
    const values = refine.details.get(key);
    values?.delete(value);
    if (!values?.size) refine.details.delete(key);
  } else if (type === "advanced") {
    (key === "date" ? DATE_KEYS : [key]).forEach((k) => {
      advancedFilters[k] = "";
      const input = $(`[data-advanced-filter="${k}"]`);
      if (input) input.value = "";
    });
  } else if (type === "folderhide") {
    value === "*" ? folderHide[key]?.clear() : folderHide[key]?.delete(value);
    saveFolderHide();
  }
  syncChoices();
  renderGallery();
}
$("#refine-active").addEventListener("click", removeFilterChip);
$("#refine-advanced-active").addEventListener("click", removeFilterChip);

// Clicking a detail anywhere on an artwork takes the visitor to all matching works.
document.addEventListener("click", (e) => {
  const button = e.target.closest("[data-art-filter]");
  if (!button) return;
  e.preventDefault();
  e.stopPropagation();
  const kind = button.dataset.artFilter, value = button.dataset.filterValue;
  routeCharacter = "";
  if (kind === "cat" && folderHide.tabs.delete(value)) saveFolderHide(); // asking for a hidden tab's artworks shows them again
  if (kind === "character") toggleCharFilter(value);
  else if (kind === "framing" || kind === "tone") {
    refine[kind].has(value) ? refine[kind].delete(value) : refine[kind].add(value);
  } else if (kind === "has_background") {
    const bg = value === "true" ? "with" : "without";
    refine.bg = refine.bg === bg ? "" : bg;
  } else {
    let values = refine.details.get(kind);
    if (!values) refine.details.set(kind, values = new Set());
    values.has(value) ? values.delete(value) : values.add(value);
    if (!values.size) refine.details.delete(kind);
  }
  syncChoices();
  searchQ = $("#art-search").value = "";
  galleryFilter = "all"; galleryFolder = null;
  if (lb.open) lb.close();
  if (currentRoute().route === "artwork") {
    if (location.hash !== "#artwork") setHash("artwork");
    renderGallery();
  } else location.hash = "#artwork";
});

/* search bar */
let searchTimer;
$("#art-search").addEventListener("input", (e) => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    const q = e.target.value.trim().toLowerCase();
    if (q && !searchQ && galleryFilter !== "all") { // a new search looks through everything
      galleryFilter = "all";
      galleryFolder = null;
      setHash("artwork");
    }
    searchQ = q;
    renderGallery();
  }, 150);
});
const clearAllFilters = () => { clearFolderHide(); clearRefine(); }; // the Clear buttons also show hidden folders again
$("#refine-clear").addEventListener("click", clearAllFilters);
$("#gallery").addEventListener("click", (e) => { if (e.target.closest("[data-clear-refine]")) clearAllFilters(); });

/* ---------------- lightbox (scrolls through a list) ---------------- */
const lb = $("#lightbox");
let lbList = [], lbIndex = 0, lbPic = 0;
function artworkBaseHash(a, p) {
  if (currentRoute().route === "artwork") {
    if (routeCharacter) return `#artwork/${galleryFilter}/${galleryFolder || "root"}/character/${encodeURIComponent(routeCharacter)}`;
    if (galleryFilter === "all" && !galleryFolder) return "#artwork";
    return `#artwork/${galleryFilter}/${galleryFolder || "root"}`;
  }
  const category = CATEGORIES.includes(p?.cat) ? p.cat : CATEGORIES.includes(a?.category) ? a.category : "all";
  if (category === "all") return "#artwork";
  const folder = p?.subcategory_id || a?.subcategory_id;
  return folderOf(folder)?.category === category ? `#artwork/${category}/${folder}` : `#artwork/${category}/root`;
}
/* the broken-picture badge in the viewer opens its explanation (QUALITY_INFO, near artFigure) */
$("#lb-quality").addEventListener("click", () => {
  const info = $("#lb-quality-info"), open = info.hidden;
  info.hidden = !open;
  $("#lb-quality").setAttribute("aria-expanded", String(open));
});
lb.addEventListener("click", (e) => { // a click anywhere else closes the note
  if (!$("#lb-quality-info").hidden && !e.target.closest("#lb-quality, #lb-quality-info")) {
    $("#lb-quality-info").hidden = true;
    $("#lb-quality").setAttribute("aria-expanded", "false");
  }
});
/** The low-quality badge of the artwork in the viewer (and the editor's buttons that switch it on and off). */
function syncLbQuality() {
  const a = lbList[lbIndex], isArt = !!a?.cat && !a.projectPhoto, low = isArt && isLowQuality(a.id);
  $("#zoom").classList.toggle("is-artwork", isArt);
  $("#lb-quality").hidden = !low;
  $("#lb-quality-info").hidden = true;
  $("#lb-quality").setAttribute("aria-expanded", "false");
  $("#lb-quality .lb-quality-label").textContent = $("#lb-quality").title = $("#lb-quality-title").textContent = QUALITY_INFO.title;
  $("#lb-quality").setAttribute("aria-label", `${QUALITY_INFO.title}: why this picture looks this way`);
  $("#lb-quality-text").textContent = QUALITY_INFO.text;
  $$('[data-act="low-quality"]').forEach((b) => b.setAttribute("aria-pressed", String(low)));
}
/** "Dimensions" in the details: the picture's real size, known once it has loaded. */
function syncLbSize() {
  const el = $("#lb-size"), img = $("#lb-img");
  if (el) el.textContent = img.complete && img.naturalWidth ? `${img.naturalWidth} × ${img.naturalHeight} px` : "…";
}
$("#lb-img").addEventListener("load", syncLbSize);
$("#lb-img").addEventListener("error", () => { if ($("#lb-size")) $("#lb-size").textContent = "Unknown"; });
function openLightbox(list, i, pic = 0) {
  if (!list.length) return;
  if (list !== lbList) {
    lbList = list;
    $("#lb-strip").innerHTML = list.length > 1 ? list.map((a, j) =>
      `<button type="button" data-j="${j}" aria-label="${esc(a.title)}"><img src="${imagesOf(a)[list.starts?.[j] || 0].url}" alt="" loading="lazy" /></button>`).join("") : "";
  }
  lbIndex = (i + list.length) % list.length;
  const a = list[lbIndex];
  const isProjectPhoto = !!a.projectPhoto; // a photo from a project album: none of the artwork details apply
  lb.classList.toggle("is-project", isProjectPhoto);
  lb.classList.toggle("is-artwork", !!a.cat && !isProjectPhoto); // an artwork post (not a proof or project photo): the editor can edit it
  $("#lb-collection-head h3").textContent = isProjectPhoto ? "More from this album" : "More from this collection";
  const pics = imagesOf(a);
  lbPic = pic < 0 ? pics.length - 1 : Math.min(pic, pics.length - 1);
  $("#lb-img").src = pics[lbPic].url;
  const title = pics[lbPic].title || a.title;
  $("#lb-img").alt = pics.length > 1 ? `${title} (${lbPic + 1} of ${pics.length})` : title;
  const multi = pics.length > 1;
  lb.classList.toggle("has-multi", multi);
  $("#lb-count").hidden = $("#lb-dots").hidden = !multi;
  $("#lb-count").textContent = `${lbPic + 1} / ${pics.length}`;
  $("#lb-dots").innerHTML = multi ? pics.map((_, j) =>
    `<button type="button" data-pic="${j}" class="${j === lbPic ? "is-active" : ""}" aria-label="Picture ${j + 1} of ${pics.length}"></button>`).join("") : "";
  $("#lb-pic-prev").hidden = !multi || lbPic === 0;
  $("#lb-pic-next").hidden = !multi || lbPic === pics.length - 1;
  const p = pics[lbPic];
  if (DATA.artworks.some((art) => art.id === a.id)) {
    if (!lbDeepBaseHash) lbDeepBaseHash = artworkBaseHash(a, p);
    const baseParts = lbDeepBaseHash.slice(1).split("/");
    const routeBase = baseParts.length === 2 && CATEGORIES.includes(baseParts[1])
      ? `${lbDeepBaseHash}/root`
      : lbDeepBaseHash;
    lbArtworkHash = `${routeBase}/view/${encodeURIComponent(a.id)}`;
    if (location.hash !== lbArtworkHash) location.hash = lbArtworkHash;
  } else if (lbArtworkHash) lbArtworkHash = lbDeepBaseHash = "";
  if (multi && pics[lbPic + 1]) new Image().src = pics[lbPic + 1].url; // get the next picture ready
  const serviceName = serviceById(p.service_id)?.name;
  $("#lb-collection").hidden = $("#lb-collection-head").hidden = lbList.length < 2;
  $("#lb-view-all").href = a.albumHash || artworkBaseHash(a, p);
  $("#lb-title").textContent = title;
  const detailRow = (label, kind, value, text) => {
    const answer = filterButton(kind, value, text, "lb-detail-value");
    return answer ? `<div class="lb-detail"><dt>${esc(label)}</dt><dd>${answer}</dd></div>` : "";
  };
  const commissionedBy = p.client_type === "named" && p.client_name ? p.client_name : p.client_type === "anonymous" ? "Anonymous" : "Rather not say";
  const source = DATA.site.artwork_sources?.[a.id] || "vgen";
  const toneFrom = p.tone ? p : a, tone = toneOf(toneFrom), toneLabel = toneFrom.tone_label || "";
  const desc = (p.own ? p.description : p.description || a.description) || "";
  const characters = charactersOf(a);
  const meta = isProjectPhoto ? [] : [
    characters.length ? `<div class="lb-detail"><dt>Character</dt><dd>${characters.map((name) => filterButton("character", name, name, "lb-detail-value")).join(", ")}</dd></div>` : "", // left out when none is tagged
    p.year || a.year ? `<div class="lb-detail lb-detail-date"><dt>Created</dt><dd><span class="lb-detail-plain lb-date">${esc(Rette.formatArtDate(p.year || a.year, p.month, p.day))}</span></dd></div>` : "",
  ].filter(Boolean);
  const extraMeta = isProjectPhoto ? [] : [
    '<div class="lb-detail"><dt>Dimensions</dt><dd><span class="lb-detail-plain" id="lb-size"></span></dd></div>',
    detailRow("Framing", "framing", p.framing, FRAMING_LABEL[p.framing]),
    detailRow("Color tone", "tone", tone, toneText(tone, toneLabel)),
    p.cat === "commission" ? detailRow("Commissioned by", "client", `${p.client_type || ""}|${p.client_name || ""}`, commissionedBy) : "",
    detailRow("Folder", "subcategory_id", p.subcategory_id, subName(p.subcategory_id)),
    detailRow("Background", "has_background", String(!!p.has_background), p.has_background ? "With background" : "No background"),
    detailRow("Service", "service_id", p.service_id, serviceName),
    p.cat === "commission" ? detailRow("Commission source", "source", source, source === "other" ? "Outside VGen" : "VGen") : "",
    p.cat === "oc" && DATA.site.oc_credits?.[a.id]?.by === "other" ? `<div class="lb-detail"><dt>OC created by</dt><dd><span class="lb-detail-value">${esc(DATA.site.oc_credits[a.id].credit || "Someone else")}</span></dd></div>` : "",
  ].filter(Boolean);
  $("#lb-meta").innerHTML = meta.join("");
  $("#lb-extra").innerHTML = extraMeta.join("");
  syncLbSize();
  if (isProjectPhoto) $("#lb-desc").textContent = desc; // project albums keep their own way of showing links
  else $("#lb-desc").innerHTML = linkifyUrls(desc, true);
  $("#lb-description-card").hidden = !desc;
  const cta = ctaLink(a, pics[lbPic]);
  $("#lb-cta").hidden = !cta;
  if (cta) { $("#lb-cta").setAttribute("href", cta.href); $("#lb-cta").title = cta.name; }
  // a proof leads to its finished artwork; an artwork leads to its proof of the conversation
  const goArt = !a.cat && artById(a.artwork_id), goProofs = a.cat ? proofsOf(a.id) : [];
  $("#lb-goto").hidden = !goArt && !goProofs.length;
  $("#lb-goto span").textContent = goArt ? "View the artwork" : "See proof";
  $("#lb-goto").onclick = () => (goArt ? openLightbox([goArt], 0) : openLightbox(goProofs, 0));
  const linkedProjectId = DATA.site.artwork_projects?.[a.id];
  const linkedProject = (DATA.site.projects?.items || []).find((project) => project.id === linkedProjectId);
  syncLbQuality();
  $("#lb-project").hidden = !linkedProject;
  $("#lb-project").onclick = () => { if (linkedProject) { lb.close(); location.hash = `#projects/${encodeURIComponent(linkedProject.id)}`; } };
  $("#lb-actions").hidden = $("#lb-cta").hidden;
  $("#lb-meta").hidden = !meta.length;
  $$("#lb-strip button").forEach((b, j) => b.classList.toggle("is-active", j === lbIndex));
  $(`#lb-strip button[data-j="${lbIndex}"]`)?.scrollIntoView({ block: "nearest", inline: "center", behavior: "smooth" });
  $$("[data-art]", lb).forEach((b) => (b.hidden = list.length < 2));
  if (!lb.open) lb.showModal();
}
lb.addEventListener("close", () => {
  const shouldRestore = lbArtworkHash && location.hash === lbArtworkHash, returnHash = lbDeepBaseHash;
  lbArtworkHash = lbDeepBaseHash = "";
  if (shouldRestore && returnHash && location.hash !== returnHash) location.hash = returnHash;
});
/** Where "Commission something like this" goes: the service picked in the editor, else the one it's an example of. */
function ctaLink(a, p = a) {
  const cta = p.cta ?? a.cta, sid = p.service_id !== undefined ? p.service_id : a.service_id;
  if (!a.cat || cta === "none") return null; // client proofs have no category
  const s = serviceById(cta) || serviceById(sid);
  return s ? { href: `#service/${s.id}`, name: s.name } : null; // not linked to a service: no button
}
$("#lb-cta").addEventListener("click", (e) => {
  e.preventDefault();
  const href = $("#lb-cta").getAttribute("href");
  lb.close();
  if (location.hash === href) $("#commission-now:not([disabled])")?.click(); // already on that service: open its form
  else location.hash = href;
});
$("#lb-strip").addEventListener("click", (e) => { const b = e.target.closest("[data-j]"); if (b) openLightbox(lbList, +b.dataset.j, lbList.starts?.[+b.dataset.j] || 0); });
closable("#lightbox", ".lb-close");
/* ---------------- full quality view: zoom + pan, then back to the viewer ---------------- */
const zoom = $("#zoom"), zStage = $("#zoom-stage"), zImg = $("#zoom-img");
const Z = { s: 1, x: 0, y: 0, w: 0, h: 0, fit: 1 };
const Z_MAX = 5;
function zApply() {
  const W = zStage.clientWidth, H = zStage.clientHeight, w = Z.w * Z.s, h = Z.h * Z.s;
  Z.x = w <= W ? (W - w) / 2 : Math.min(0, Math.max(W - w, Z.x)); // never drag the picture off screen
  Z.y = h <= H ? (H - h) / 2 : Math.min(0, Math.max(H - h, Z.y));
  zImg.style.transform = `translate(${Z.x}px, ${Z.y}px) scale(${Z.s})`;
  $("#zoom-label").textContent = `${Math.round(Z.s * 100)}%`;
}
/** Zoom while keeping the point (cx, cy) of the screen in place. */
function zTo(s, cx = zStage.clientWidth / 2, cy = zStage.clientHeight / 2) {
  s = Math.min(Z_MAX, Math.max(Math.min(Z.fit, 1), s));
  Z.x = cx - ((cx - Z.x) * s) / Z.s;
  Z.y = cy - ((cy - Z.y) * s) / Z.s;
  Z.s = s;
  zApply();
}
const zFit = () => { Z.fit = Math.min(zStage.clientWidth / Z.w, zStage.clientHeight / Z.h); };
let zSrc = "", zName = ""; // the picture shown, and its file name for Download (none: the viewer's own)
/** Opens a picture in full quality: the viewer's own, or another one (the editor's artwork window opens its picture here too). */
async function openZoom(src = $("#lb-img").src, alt = $("#lb-img").alt, name = "") {
  zSrc = src; zName = name;
  zImg.style.visibility = "hidden";
  zImg.alt = alt;
  zImg.src = src;
  $("#zoom-label").textContent = "…"; $("#zoom-size").textContent = "Loading full quality…";
  zoom.showModal();
  try { await zImg.decode(); } catch { $("#zoom-size").textContent = "Couldn't load this picture."; return; }
  if (!zoom.open) return;
  Object.assign(Z, { w: zImg.naturalWidth, h: zImg.naturalHeight, s: 1 });
  zImg.style.width = `${Z.w}px`; zImg.style.height = `${Z.h}px`;
  zFit();
  Z.x = (zStage.clientWidth - Z.w) / 2; Z.y = (zStage.clientHeight - Z.h) / 2; // start at 100%, every pixel of the file
  zApply();
  $("#zoom-size").textContent = `${Z.w} × ${Z.h} px`;
  zImg.style.visibility = "";
}
$("#lb-full").onclick = () => openZoom();
$("#lb-dl").onclick = () => saveFile($("#lb-img").src, currentFileName(), $("#lb-dl"));
$("#zoom-dl").onclick = () => saveFile(zSrc, zName || currentFileName());
$("#lb-img").onclick = () => openZoom();
$("#zoom-close").onclick = () => zoom.close();
zoom.addEventListener("close", () => zImg.removeAttribute("src"));
zoom.addEventListener("click", (e) => {
  const z = e.target.closest("[data-z]")?.dataset.z;
  if (z === "in") zTo(Z.s * 1.4);
  if (z === "out") zTo(Z.s / 1.4);
  if (z === "full") zTo(1);
  if (z === "fit") zTo(Z.fit);
});
zoom.addEventListener("keydown", (e) => {
  if (e.key === "+" || e.key === "=") zTo(Z.s * 1.4);
  if (e.key === "-") zTo(Z.s / 1.4);
  if (e.key === "0") zTo(Z.fit);
  if (e.key === "1") zTo(1);
});
zStage.addEventListener("wheel", (e) => { e.preventDefault(); zTo(Z.s * Math.exp(-e.deltaY * 0.0016), e.clientX, e.clientY); }, { passive: false });
zStage.addEventListener("dblclick", (e) => zTo(Math.abs(Z.s - Z.fit) < 0.01 ? Math.max(1, Z.fit * 2) : Z.fit, e.clientX, e.clientY));
const zPts = new Map(); // fingers / mouse on the picture
zStage.addEventListener("pointerdown", (e) => { zPts.set(e.pointerId, e); try { zStage.setPointerCapture(e.pointerId); } catch { /* synthetic event */ } zStage.classList.add("is-drag"); });
zStage.addEventListener("pointermove", (e) => {
  const old = zPts.get(e.pointerId);
  if (!old) return;
  if (zPts.size === 1) { Z.x += e.clientX - old.clientX; Z.y += e.clientY - old.clientY; zPts.set(e.pointerId, e); return zApply(); }
  const [a, b] = [...zPts.values()];
  zPts.set(e.pointerId, e);
  const [c, d] = [...zPts.values()];
  const dist = (p, q) => Math.hypot(p.clientX - q.clientX, p.clientY - q.clientY) || 1;
  Z.x += ((c.clientX + d.clientX) - (a.clientX + b.clientX)) / 2; Z.y += ((c.clientY + d.clientY) - (a.clientY + b.clientY)) / 2;
  zTo(Z.s * (dist(c, d) / dist(a, b)), (c.clientX + d.clientX) / 2, (c.clientY + d.clientY) / 2);
});
["pointerup", "pointercancel"].forEach((ev) => zStage.addEventListener(ev, (e) => { zPts.delete(e.pointerId); if (!zPts.size) zStage.classList.remove("is-drag"); }));
window.addEventListener("resize", () => { if (zoom.open && Z.w) { zFit(); zTo(Z.s); } });

/** Straight to another artwork, skipping the rest of the album. */
function goArt(d) {
  const n = lbList.length, next = (lbIndex + d + n) % n;
  openLightbox(lbList, next, lbList.starts?.[next] || 0);
}
/** Swipe and ← → keys: through the pictures of this album first, then on to the next artwork. */
function stepLightbox(d) {
  const next = lbPic + d;
  if (next >= 0 && next < imagesOf(lbList[lbIndex]).length) openLightbox(lbList, lbIndex, next);
  else if (lbList.length > 1) openLightbox(lbList, lbIndex + d, d < 0 ? -1 : 0);
}
$("#lb-dots").addEventListener("click", (e) => { const b = e.target.closest("[data-pic]"); if (b) openLightbox(lbList, lbIndex, +b.dataset.pic); });
$$("[data-art]", lb).forEach((b) => (b.onclick = () => goArt(+b.dataset.art)));
$$("[data-step]", lb).forEach((b) => (b.onclick = () => openLightbox(lbList, lbIndex, lbPic + +b.dataset.step)));
lb.addEventListener("keydown", (e) => {
  if (e.key === "ArrowLeft") stepLightbox(-1);
  if (e.key === "ArrowRight") stepLightbox(1);
  if (lbList.length > 1 && (e.key === "ArrowUp" || e.key === "ArrowDown")) { e.preventDefault(); goArt(e.key === "ArrowUp" ? -1 : 1); }
});
// swipe sideways on phones for the next/previous picture. Scrolling the details, the thumbnails or
// pinch-zooming is not a swipe: it has to go clearly sideways, and nothing may have scrolled meanwhile.
let swipe = null;
lb.addEventListener("touchstart", (e) => {
  swipe = e.touches.length > 1 || e.target.closest(".lb-strip, .lb-dots") ? null : { x: e.touches[0].clientX, y: e.touches[0].clientY };
}, { passive: true });
lb.addEventListener("scroll", () => { swipe = null; }, { capture: true, passive: true });
lb.addEventListener("touchend", (e) => {
  if (!swipe) return;
  const dx = e.changedTouches[0].clientX - swipe.x, dy = e.changedTouches[0].clientY - swipe.y;
  swipe = null;
  if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 2) stepLightbox(dx < 0 ? 1 : -1);
});

/* ---------------- footer fish: blows bubbles ---------------- */
$("#sign").addEventListener("click", () => {
  const fish = $(".sign-fish"), box = fish.getBoundingClientRect();
  if (!box.width) return;
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const rand = (a, b) => a + Math.random() * (b - a);
  fish.animate([{ rotate: "0deg" }, { rotate: "-14deg" }, { rotate: "9deg" }, { rotate: "-4deg" }, { rotate: "0deg" }], { duration: 600, easing: "ease-out" });
  for (let i = 0; i < (calm ? 4 : 9); i++) {
    const b = document.createElement("span");
    const size = rand(6, 17);
    b.className = "bubble";
    // the fish faces right: bubbles come out of its mouth, then float up
    Object.assign(b.style, { width: `${size}px`, height: `${size}px`, left: `${box.width - size / 2 + rand(-3, 4)}px`, top: `${box.height / 2 - size / 2 + rand(-5, 3)}px` });
    fish.append(b);
    const rise = calm ? rand(25, 45) : rand(110, 210), sway = rand(8, 20) * (Math.random() < .5 ? -1 : 1), ahead = calm ? 0 : rand(10, 30);
    const wobble = (t) => (calm ? 0 : Math.sin(t * Math.PI * 2.5) * sway + ahead * Math.min(1, t * 2.5));
    b.animate([
      { transform: "translate(0, 0) scale(.4)", opacity: 0 },
      { transform: `translate(${wobble(.15)}px, ${-rise * .15}px) scale(1)`, opacity: .95, offset: .15 },
      { transform: `translate(${wobble(.45)}px, ${-rise * .45}px) scale(1)`, opacity: .9, offset: .45 },
      { transform: `translate(${wobble(.8)}px, ${-rise * .85}px) scale(1.05)`, opacity: .8, offset: .85 },
      { transform: `translate(${wobble(1)}px, ${-rise}px) scale(1.5)`, opacity: 0 }, // pop
    ], { duration: rand(1300, 2300), delay: i * rand(60, 120), easing: "cubic-bezier(.3,.6,.4,1)", fill: "both" })
      .finished.then(() => b.remove(), () => b.remove());
  }
});

/* ---------------- commission queue (its own page, opened from the Commission page) ---------------- */
const Q_STAGES = [["new", "New"], ["paid", "Paid"], ["wip", "In progress"], ["completed", "Completed"]];
const Q_DONE_SHOWN = 3; // the newest finished ones; the rest open in a popup
/** The next queue number: one more than the highest still waiting or in progress (1 when nobody is). */
const nextQueueNumber = (q) => 1 + Math.max(0, ...(q || []).filter((x) => x.status !== "completed" && /^\d+$/.test(x.code)).map((x) => +x.code));
const qDate = (d) => (d ? new Date(d).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "");
/** Commissions you're handling on VGen sit in the same table, marked via "vgen". They get their own popup. */
const isVgen = (x) => x.via === "vgen";
const VGEN_STAGES = [["new", "Accepted"], ["wip", "Work in progress"]];
/** Waiting in line: paid ones first, then new ones, oldest first. In progress / done: their own lists. */
function queueParts(vgen = false) {
  const q = (DATA.queue || []).filter((x) => isVgen(x) === vgen);
  const of = (status) => q.filter((x) => x.status === status).sort((a, b) => String(a.created_at || "").localeCompare(String(b.created_at || "")));
  return { line: [...of("paid"), ...of("new")], wip: of("wip"), done: of("completed").sort(byFinished) };
}
/** Newest finished first. */
const byFinished = (a, b) => String(b.completed_at || b.created_at).localeCompare(String(a.completed_at || a.created_at));
const qName = (x) => x.service_name || serviceById(x.service_id)?.name || "Commission";
const artById = (id) => (id ? DATA.artworks.find((a) => a.id === id) : null);
/** Client proofs (from the Client proofs page) linked to an artwork. */
const clientProofsFor = (artId) => (artId ? (DATA.site.proofs?.items || []).filter((p) => p.image_path && p.artwork_id === artId)
  .map((p) => ({ title: p.caption || "Client proof", url: Rette.publicUrl(p.image_path), description: "", artwork_id: artId })) : []);
/** A queue card's proof: its own screenshots, then the client proofs linked to its artwork. */
const ownProofs = (x) => (x.proofs || []).map((path, k) => ({ title: `Proof of the conversation (${k + 1})`, url: Rette.publicUrl(path), description: "", artwork_id: x.artwork_id || null }));
const qProofs = (x) => [...ownProofs(x), ...clientProofsFor(x.artwork_id)];
/** Every proof for an artwork: from finished queue cards and from the Client proofs page. */
const proofsOf = (artId) => (artId ? [
  ...(DATA.queue || []).filter((x) => x.status === "completed" && x.artwork_id === artId).flatMap(ownProofs),
  ...clientProofsFor(artId),
] : []);
function qCard(x, pos) {
  const done = x.status === "completed", art = done && artById(x.artwork_id);
  const artworkOnly = !!x.artwork_only;
  const hasProof = artworkOnly ? proofsOf(x.artwork_id).length > 0 : done && qProofs(x).length > 0;
  return `
    <article class="q-card is-${x.status}" data-qid="${esc(x.id)}">
      ${done ? "" : `<div class="q-top"><b class="q-code" title="Place in the queue">#${pos}</b></div>`}
      ${art ? `<button class="q-art" type="button" data-q-art="${esc(art.id)}" aria-label="View the finished artwork"><img src="${art.url}" alt="" loading="lazy" /></button>` : ""}
      <span class="q-svc">${esc(qName(x))}</span>
      <span class="q-dates">${(artworkOnly ? [] : [["Requested", x.created_at], [done ? "Started" : "Starts", x.started_at], done ? ["Finished", x.completed_at || x.created_at] : ["Deadline", x.completed_at, "is-deadline"]])
        .filter(([, d]) => d).map(([label, d, cls]) => `<small class="${cls || ""}"><span>${label}</span>${qDate(d)}</small>`).join("")}</span>
      ${x.status === "wip" ? '<span class="q-pos is-wip">Being drawn now</span>' : pos ? `<span class="q-pos">${pos === 1 ? "Next up" : `${pos - 1} ahead`}</span>` : ""}
      ${hasProof ? `<button class="q-proof" type="button" ${artworkOnly ? `data-q-proof-art="${esc(x.artwork_id)}"` : `data-q-proof="${esc(x.id)}"`}>Proof of the conversation</button>` : ""}
    </article>`;
}
function renderQueue() {
  const box = $("#queue");
  const on = !!DATA.queue;
  const { line, wip, done: queuedDone } = queueParts();
  const linkedArtworkIds = new Set((DATA.queue || []).map((x) => x.artwork_id).filter(Boolean));
  // finished commissions with no queue card: ones made outside VGen, and any artwork a client proof is linked to
  const artworkDone = DATA.artworks.filter((a) => !a.offSite && !linkedArtworkIds.has(a.id)
    && ((a.cat === "commission" && DATA.site.artwork_sources?.[a.id] === "other") || clientProofsFor(a.id).length))
    .map((a) => ({ id: `art-${a.id}`, artwork_id: a.id, artwork_only: true, service_name: a.title, status: "completed", created_at: a.created_at || "" }));
  const done = [...queuedDone, ...artworkDone].sort(byFinished);
  $$("[data-queue-link]").forEach((a) => {
    a.hidden = !on;
    const n = line.length + wip.length;
    $(".q-count", a).textContent = n ? n : "";
  });
  if (!on) { box.innerHTML = ""; return rendered(); } // the queue couldn't be loaded
  const more = !EDITING && done.length > Q_DONE_SHOWN; // in the editor every card stays on the board, so you can edit it
  const lists = { new: line.filter((x) => x.status === "new"), paid: line.filter((x) => x.status === "paid"), wip, completed: more ? done.slice(0, Q_DONE_SHOWN) : done };
  const order = [...wip, ...line]; // being drawn first, then paid, then new (oldest first)
  const posOf = (x) => order.indexOf(x) + 1; // so when #1 is done, everyone moves up one
  const vgen = queueParts(true), vgenBusy = vgen.line.length + vgen.wip.length; // you're busy on VGen too
  // the one VGen queue button: next to "Commission now" (always there in the editor, so you can add to it)
  const vgenBtn = vgenBusy || EDITING ? `<button class="btn btn-ghost gloss vgen-link" type="button" data-open-vgen><img src="icons/vgen.png" alt="" />See VGen queue <span class="q-count">${vgenBusy || ""}</span></button>` : "";
  const commNow = `<a class="btn btn-primary gloss" href="#commission">Commission now →</a>`;
  const vgenText = `Currently handling ${plural(vgenBusy, "commission")} on VGen right now ~`;
  box.innerHTML = `
    ${line.length + wip.length
      ? vgenBusy || EDITING ? `<div class="q-first panel gloss q-vgen-note">
      <div><p class="muted">${vgenBusy ? `${vgenText} too.` : "Nothing on your VGen queue right now."}</p></div>
      <span class="q-first-btns">${vgenBtn}${commNow}</span></div>` : ""
      : `<div class="q-first panel gloss">
      <div>${vgenBusy ? `<b>Nobody waiting here</b><p class="muted">${vgenText}, so yours starts once ${vgenBusy === 1 ? "it's" : "they're"} done.</p>`
        : `<b>You're first in line!</b><p class="muted">Nobody is waiting right now, so your commission can start right away.</p>`}</div>
      <span class="q-first-btns">${vgenBtn}${commNow}</span></div>`}
    <div class="q-board">${Q_STAGES.map(([st, label]) => `
      <section class="q-col is-${st}">
        <header class="q-head"><b>${label}</b><small>${st === "completed" ? done.length : lists[st].length}</small></header>
        <div class="q-list" data-status="${st}">${lists[st].map((x) => qCard(x, st === "completed" ? 0 : posOf(x))).join("")}</div>
        ${lists[st].length ? "" : `<p class="q-empty">${{ new: "No new requests", paid: "Nobody waiting", wip: "Nothing in progress", completed: "Nothing finished yet" }[st]}</p>`}
        ${st === "completed" && more ? `<button class="q-more" type="button" data-q-more>See more <small>(${done.length})</small></button>` : ""}
      </section>`).join("")}
    </div>`;
  // a finished artwork or its proof: from the board or from the popup
  const open = (e) => {
    const art = e.target.closest("[data-q-art]"), proof = e.target.closest("[data-q-proof]"), proofArt = e.target.closest("[data-q-proof-art]");
    if (art) return openLightbox([artById(art.dataset.qArt)], 0);
    if (proof) return openLightbox(qProofs(DATA.queue.find((x) => x.id === proof.dataset.qProof)), 0);
    if (proofArt) return openLightbox(proofsOf(proofArt.dataset.qProofArt), 0);
  };
  box.onclick = (e) => {
    if (e.target.closest("[data-open-vgen]")) return $("#vgen-modal").showModal();
    if (!e.target.closest("[data-q-more]")) return open(e);
    $("#q-done-grid").innerHTML = done.map((x) => qCard(x, 0)).join("");
    $("#q-done-grid").onclick = open;
    $("#q-done-modal").showModal();
    $("#q-done-grid").scrollTop = 0;
  };
  renderVgenQueue();
  rendered();
}
/** The VGen popup: the same board, with only Accepted and Work in progress. */
function renderVgenQueue() {
  const box = $("#vgen-queue");
  const { line, wip } = queueParts(true);
  // "Go to VGen": the VGen link from your platforms ("Also on")
  const vgenSite = (DATA.site.contact?.platforms || []).find((p) => /vgen/i.test(p.name) && p.url);
  $("#vgen-go").hidden = !vgenSite;
  if (vgenSite) $("#vgen-go").href = vgenSite.url;
  if (!DATA.queue) { box.innerHTML = ""; return; }
  const lists = { new: line, wip };
  const order = [...wip, ...line];
  box.innerHTML = `
    <div class="q-board vgen-board">${VGEN_STAGES.map(([st, label]) => `
      <section class="q-col is-${st === "new" ? "paid" : st}">
        <header class="q-head"><b>${label}</b><small>${lists[st].length}</small></header>
        <div class="q-list" data-status="${st}">${lists[st].map((x) => qCard(x, order.indexOf(x) + 1)).join("")}</div>
        ${lists[st].length ? "" : `<p class="q-empty">${st === "new" ? "Nothing accepted right now" : "Nothing in progress"}</p>`}
      </section>`).join("")}
    </div>`;
}
closable("#vgen-modal", "#vgen-close");
closable("#q-done-modal", "#q-done-close");

/* ---------------- editor: loaded only when needed ---------------- */
/** Loads the editor (editor.js) and opens it. Visitors never download it. */
function loadEditor() {
  if (window.RetteEditor) return window.RetteEditor.start();
  if (loadEditor.busy) return;
  loadEditor.busy = true;
  document.head.append(Object.assign(document.createElement("link"), { rel: "stylesheet", href: "editor.css" }));
  const add = (src) => new Promise((ok, no) => document.body.append(Object.assign(document.createElement("script"), { src, onload: ok, onerror: no })));
  Promise.all([ // the editor's libraries: Supabase (saving, signing in, uploads) and Sortable (drag to reorder)
    window.supabase || add("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"),
    window.Sortable || add("https://cdn.jsdelivr.net/npm/sortablejs@1.15.6/Sortable.min.js"),
  ])
    .then(() => add("editor.js"))
    .then(() => window.RetteEditor.start())
    .catch(() => toast("Couldn't load the editor. Check your internet connection and try again."))
    .finally(() => (loadEditor.busy = false));
}
/** The pencil button shows only when you're signed in. After a reload you go straight back to editing. */
function setupEditShortcut() {
  if (!Rette.hasSession()) return;
  const fab = $("#edit-fab");
  fab.hidden = false;
  fab.addEventListener("click", (e) => { e.preventDefault(); loadEditor(); });
  if (sessionStorage.getItem("rette-editing")) loadEditor();
}

/* ---------------- scroll memory: a reload comes back to the same spot of the same page ---------------- */
const SCROLL_KEY = "rette-scroll";
if ("scrollRestoration" in history) history.scrollRestoration = "manual"; // the content loads later: we put it back ourselves
let scrollTarget = null; // while coming back after a reload: where we're heading
function saveScroll() {
  try { sessionStorage.setItem(SCROLL_KEY, JSON.stringify({ hash: location.hash, y: scrollTarget ?? Math.round(scrollY) })); } catch {}
}
let scrollSaveTimer;
addEventListener("scroll", () => { clearTimeout(scrollSaveTimer); scrollSaveTimer = setTimeout(saveScroll, 200); }, { passive: true });
addEventListener("pagehide", saveScroll);
addEventListener("hashchange", () => setTimeout(saveScroll, 0)); // e.g. an artwork opened: a reload reopens it over the same spot
/** After a reload: scrolls back to where you were. Pictures load lazily and the page grows as they come in,
 *  so it keeps going for a few seconds, and stops as soon as you scroll yourself. */
function restoreScroll() {
  let saved;
  try { saved = JSON.parse(sessionStorage.getItem(SCROLL_KEY) || "null"); } catch {}
  if (!saved || saved.hash !== location.hash || !(saved.y > 0)) return;
  scrollTarget = saved.y;
  const until = Date.now() + 6000;
  const stop = () => {
    scrollTarget = null;
    ["wheel", "touchstart", "keydown", "pointerdown"].forEach((t) => removeEventListener(t, stop));
  };
  ["wheel", "touchstart", "keydown", "pointerdown"].forEach((t) => addEventListener(t, stop, { passive: true }));
  const step = () => {
    if (scrollTarget === null) return;
    window.scrollTo({ top: scrollTarget, behavior: "instant" });
    if (Math.abs(scrollY - scrollTarget) <= 2 || Date.now() > until) return stop();
    requestAnimationFrame(step);
  };
  step();
}

/* ---------------- init ---------------- */
initImageLoading();
$("#year").textContent = new Date().getFullYear();
Rette.listenForSecret(loadEditor);

(async () => {
  DATA = await Rette.loadContent();
  DATA.artworks = Rette.byYear(DATA.artworks);
  preparePics();
  readFilterUrl();
  renderSite();
  renderServices();
  try { renderGallery(); }
  catch (error) { console.error("Could not render initial artwork gallery:", error); }
  renderQueue();
  showRoute();
  restoreScroll();
  setupEditShortcut();
  const params = new URLSearchParams(location.search);
  if (params.get("sent")) {
    toast("Inquiry sent! I'll reply to your email soon. Thank you ♡");
    params.delete("sent"); params.delete("q");
    history.replaceState(null, "", location.pathname + (params.toString() ? "?" + params : "") + location.hash);
  }
})();
