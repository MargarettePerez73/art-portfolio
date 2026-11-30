/* =========================================================
   Rette — editor (admin.html)
   Gate → password (Supabase Auth) → Artworks / Services / Site text
   ========================================================= */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const { esc, CAT_LABEL, STATUS_LABEL } = Rette;
const MAX_SIDE = 2560;            // uploads are resized to this longest side
const THIS_YEAR = new Date().getFullYear();

const cfg = Rette.cfg;
const sb = Rette.getSupabase();
let arts = [];                    // artworks rows, gallery order
let services = [];                // services rows, display order
let hasNewFields = true;           // false until the database has the tone + cta_service columns
let subcats = [];                 // sub-categories (e.g. "Minecraft OCs"), display order
const { FRAMING_LABEL, CATEGORIES } = Rette;
const subcatName = (id) => subcats.find((s) => s.id === id)?.name;
let site = Rette.mergeSite(null); // site text
let editingArt = null;
let pics = [];                    // pictures of the post being edited, cover first: { key, description, path } or { key, description, file, url }
let hasMulti = true;              // false until the database has the photos column
const photosIn = (a) => (a.photos?.length > 1 ? a.photos : [{ path: a.image_path, description: "" }]);
let editingSvc = null;            // service row, or {} while creating a new one

/* ---------------- small helpers ---------------- */
const SCREENS = ["gate-who", "gate-pass", "gate-setup", "editor"];
const show = (id) => SCREENS.forEach((s) => ($("#" + s).hidden = s !== id));
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const lines = (text) => text.split("\n").map((l) => l.trim()).filter(Boolean);
const photosOf = (svcId) => arts.filter((a) => a.service_id === svcId).sort((a, b) => a.service_position - b.service_position);
const titleFromName = (name) => name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120) || "Untitled";

function toast(msg, isError = false) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.toggle("is-error", isError);
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.hidden = true), isError ? 7000 : 3500);
}
function fail(err, prefix = "") {
  console.error(err);
  toast(prefix + (err?.message || "Something went wrong."), true);
}

/* ---------------- gate ---------------- */
function initGate() {
  if (!Rette.gateIsOpen()) { location.replace("index.html"); return; }
  if (!sb) { show("gate-setup"); return; }
  show("gate-who");
  $("#gate-yes").onclick = () => { show("gate-pass"); $("#pass-input").focus(); };
  $("#pass-user").value = cfg.ADMIN_EMAIL;
  $("#pass-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = $("#pass-submit"), err = $("#pass-error");
    btn.disabled = true; btn.textContent = "Checking…"; err.hidden = true;
    const { error } = await sb.auth.signInWithPassword({ email: cfg.ADMIN_EMAIL, password: $("#pass-input").value });
    btn.disabled = false; btn.textContent = "Unlock editor";
    if (error) {
      err.textContent = /invalid/i.test(error.message) ? "That's not it. Try again." : error.message;
      err.hidden = false;
      const card = $("#pass-form");
      card.classList.remove("shake"); card.offsetWidth; card.classList.add("shake");
      $("#pass-input").select();
      return;
    }
    $("#pass-input").value = "";
    enterEditor();
  });
}

/* ---------------- editor shell ---------------- */
const TABS = ["artworks", "services", "proofs", "site"];
function showTab() {
  const tab = TABS.includes(location.hash.slice(1)) ? location.hash.slice(1) : "artworks";
  $$("[data-panel]").forEach((p) => (p.hidden = p.dataset.panel !== tab));
  $$("[data-tab]").forEach((t) => t.classList.toggle("is-active", t.dataset.tab === tab));
  window.scrollTo({ top: 0 });
}
window.addEventListener("hashchange", showTab);

async function enterEditor() {
  show("editor");
  showTab();
  $("#ed-grid").classList.toggle("is-list", localStorage.getItem("rette-view") === "list");
  syncViewButtons();
  await loadAll();
  const common = { animation: 220, easing: "cubic-bezier(.2,.7,.2,1)", delay: 180, delayOnTouchOnly: true,
    ghostClass: "is-ghost", chosenClass: "is-chosen", dragClass: "is-drag" };
  artSortable = new Sortable($("#ed-grid"), { ...common, onEnd: (ev) => ev.oldIndex !== ev.newIndex && saveArtOrder() });
  $("#ed-search").addEventListener("input", (e) => {
    artQuery = e.target.value.trim().toLowerCase();
    renderArts();
  });
  new Sortable($("#art-pics"), { ...common, filter: "button, textarea, details", preventOnFilter: false, onEnd: () => {
    const keys = $$("#art-pics .art-pic").map((el) => el.dataset.key);
    pics.sort((x, y) => keys.indexOf(x.key) - keys.indexOf(y.key));
    renderPics();
  } });
  new Sortable($("#proofs-grid"), { ...common, filter: "input, button", preventOnFilter: false,
    onEnd: (ev) => ev.oldIndex !== ev.newIndex && saveProofOrder() });
  new Sortable($("#svc-grid"), { ...common, onEnd: (ev) => ev.oldIndex !== ev.newIndex && saveServiceOrder() });
  new Sortable($("#svc-photo-grid"), { ...common, onEnd: (ev) => ev.oldIndex !== ev.newIndex && savePhotoOrder() });
}

async function loadAll() {
  const [a, s, c, sub, probe, probeMulti] = await Promise.all([
    sb.from("artworks").select("*").order("position").order("created_at", { ascending: false }),
    sb.from("services").select("*").order("position"),
    sb.from("site_content").select("value").eq("key", "site").maybeSingle(),
    sb.from("subcategories").select("*").order("position"),
    sb.from("artworks").select("tone,cta_service").limit(1),
    sb.from("artworks").select("photos").limit(1),
  ]);
  hasMulti = !probeMulti.error;
  hasNewFields = !probe.error;
  if (a.error) return fail(a.error, "Couldn't load artworks: ");
  if (s.error) return fail(s.error, "Couldn't load services. Did you re-run supabase-setup.sql? ");
  if (c.error) return fail(c.error, "Couldn't load site text: "); // never edit on top of text that didn't load
  if (sub.error) toast("Sub-categories need the latest supabase-setup.sql. Run it again in Supabase.", true);
  subcats = sub.error ? [] : sub.data;
  arts = a.data;
  services = s.data.map((r) => ({ ...r, includes: r.includes || [] }));
  site = Rette.mergeSite(c.data?.value);
  renderArts();
  renderServices();
  renderSubcats();
  fillSiteForm();
  renderQrEdit();
  renderProofsEdit();
  applyAvatar();
}

function applyAvatar() {
  const url = site.profile.avatar_path ? Rette.publicUrl(site.profile.avatar_path) : "min.png";
  $$("[data-avatar]").forEach((img) => (img.src = url));
}

/* =========================================================
   ARTWORKS
   ========================================================= */
let artQuery = "";
let artSortable = null;
const artMatches = (a) => !artQuery || artQuery.split(/\s+/).every((w) =>
  [a.title, a.description, a.year, CAT_LABEL[a.category], subcatName(a.subcategory_id), FRAMING_LABEL[a.framing],
   ...photosIn(a).flatMap((p) => [p.description, CAT_LABEL[p.category], subcatName(p.subcategory_id), FRAMING_LABEL[p.framing], p.client_name]), a.tone === "light" ? "light" : "dull", a.client_name, services.find((s) => s.id === a.service_id)?.name].filter(Boolean).join(" ").toLowerCase().includes(w));

function renderArts() {
  const svcName = (id) => services.find((s) => s.id === id)?.name;
  const shown = arts.filter(artMatches);
  const subHidden = (a) => subcats.some((s) => s.id === a.subcategory_id && s.hidden);
  const featured = arts.filter((a) => a.show_in_gallery && !subHidden(a) && a.tone !== "light").slice(0, 3);
  artSortable?.option("disabled", !!artQuery); // reorder only when looking at everything
  $("#ed-grid").innerHTML = (artQuery && !shown.length ? `<p class="muted">No artworks match “${esc(artQuery)}”.</p>` : "") +
    shown.map((a) => `
    <article class="ed-card gloss ${a.show_in_gallery ? "" : "is-hidden"}" data-id="${a.id}" tabindex="0" title="Click to edit · drag to reorder">
      <div class="ed-thumb">
        <img src="${Rette.publicUrl(a.image_path)}" alt="" loading="lazy" draggable="false" />
        <span class="ed-handle" aria-hidden="true">⠿</span>
        ${photosIn(a).length > 1 ? `<span class="ed-multi" title="${photosIn(a).length} pictures in this post">❐ ${photosIn(a).length}</span>` : ""}
        ${featured.includes(a) ? `<span class="ed-featured">★ Featured</span>` : ""}
        ${a.tone === "light" ? `<span class="ed-light">☀ Light</span>` : ""}
        ${!a.show_in_gallery ? `<span class="ed-featured off">Hidden from gallery</span>`
          : subHidden(a) ? `<span class="ed-featured off">Hidden with its sub-category</span>` : ""}
      </div>
      <div class="ed-info">
        <b>${esc(a.title)}</b>
        <span class="ed-meta">${a.year ?? ""} · <span class="tag ${a.category}">${CAT_LABEL[a.category]}</span>
          ${subcatName(a.subcategory_id) ? `<span class="ed-sub">${esc(subcatName(a.subcategory_id))}</span>` : ""}</span>
        ${a.framing || a.has_background ? `<span class="ed-meta">${[FRAMING_LABEL[a.framing], a.has_background ? "with background" : ""].filter(Boolean).join(" · ")}</span>` : ""}
        ${svcName(a.service_id) ? `<span class="ed-svc">◆ ${esc(svcName(a.service_id))}</span>` : ""}
        <p>${a.description ? esc(a.description) : '<i class="muted">No description</i>'}</p>
      </div>
    </article>`).join("");
  $("#ed-import").hidden = arts.length > 0;
  const count = (c) => arts.filter((a) => a.category === c).length;
  $("#ed-stats").textContent =
    `${arts.length} artwork${arts.length === 1 ? "" : "s"} · ${count("commission")} commissions · ${count("fanart")} fanart · ${count("oc")} OCs`;
}

async function saveArtOrder() {
  const ids = $$("#ed-grid .ed-card").map((el) => el.dataset.id);
  arts = ids.map((id) => arts.find((a) => a.id === id));
  arts.forEach((a, i) => (a.position = i + 1));
  renderArts();
  const { error } = await sb.rpc("reorder_artworks", { ids });
  if (error) { fail(error, "Order not saved: "); return loadAll(); }
  toast("Order saved");
}

function syncViewButtons() {
  const list = $("#ed-grid").classList.contains("is-list");
  $$("[data-view]").forEach((b) => {
    const on = (b.dataset.view === "list") === list;
    b.classList.toggle("is-active", on); b.setAttribute("aria-pressed", on);
  });
}
$$("[data-view]").forEach((b) => b.addEventListener("click", () => {
  $("#ed-grid").classList.toggle("is-list", b.dataset.view === "list");
  localStorage.setItem("rette-view", b.dataset.view);
  syncViewButtons();
}));

/* ---------------- images ---------------- */
/** Resize big images and convert to WebP (keeps transparency) to save storage. GIFs are kept as-is. */
async function prepareImage(file) {
  const fallback = { blob: file, type: file.type || "image/png", ext: (file.type.split("/")[1] || "png").replace("jpeg", "jpg") };
  if (file.type === "image/gif") return fallback;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext("2d").drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((r) => canvas.toBlob(r, "image/webp", 0.92));
    if (blob && (scale < 1 || blob.size < file.size)) return { blob, type: blob.type, ext: blob.type.split("/")[1].replace("jpeg", "jpg") };
  } catch { /* upload the original */ }
  return fallback;
}
async function uploadImage(file) {
  const img = await prepareImage(file);
  const path = `${uid()}.${img.ext}`;
  const { error } = await sb.storage.from(cfg.BUCKET).upload(path, img.blob, { contentType: img.type, cacheControl: "31536000" });
  if (error) throw error;
  return path;
}
const removeFile = (path) => path && sb.storage.from(cfg.BUCKET).remove([path]);

/** Upload one image and create its artwork row. `extra` overrides the defaults. */
async function createArtwork(file, extra = {}) {
  const path = await uploadImage(file);
  const top = arts.length ? Math.min(...arts.map((a) => a.position)) - 1 : 0;
  const { data, error } = await sb.from("artworks").insert({
    title: titleFromName(file.name), year: THIS_YEAR, category: "oc", description: "",
    image_path: path, position: top, ...extra,
  }).select().single();
  if (error) { removeFile(path); throw error; }
  arts.unshift(data);
  return data;
}

function progressRow(listSel, label) {
  const li = document.createElement("li");
  li.innerHTML = `<span class="ed-up-name">${esc(label)}</span><span class="ed-up-state">Uploading…</span>`;
  $(listSel).prepend(li);
  return {
    done(msg = "Posted ✓") { li.classList.add("ok"); li.lastChild.textContent = msg; setTimeout(() => li.remove(), 4000); },
    fail(msg) { li.classList.add("err"); li.lastChild.textContent = msg; },
  };
}

/* ---------------- post new artwork ---------------- */
/** Several files chosen: one carousel post, or separate posts? Resolves to "one", "separate" or "" (cancelled). */
function askHow(files) {
  const d = $("#how-modal");
  const urls = files.map((f) => URL.createObjectURL(f));
  $("#how-title").textContent = `Post ${files.length} pictures`;
  $("#how-thumbs").innerHTML = urls.slice(0, 6).map((u) => `<img src="${u}" alt="" />`).join("") + (urls.length > 6 ? `<b>+${urls.length - 6}</b>` : "");
  $$("[data-how]", d).forEach((b) => (b.onclick = () => d.close(b.dataset.how)));
  d.returnValue = "";
  d.showModal();
  return new Promise((done) => d.addEventListener("close", () => { urls.forEach((u) => URL.revokeObjectURL(u)); done(d.returnValue); }, { once: true }));
}
/** All files become one post: the first is the cover. Nothing is posted unless every picture uploads. */
async function postAsOne(files) {
  const row = progressRow("#ed-uploads", `${files.length} pictures, one post`);
  const extra = [];
  try {
    for (const f of files.slice(1)) extra.push(await uploadImage(f));
    let post = await createArtwork(files[0]);
    const photos = [post.image_path, ...extra].map((path) => ({ path, description: "" }));
    const { data, error } = await sb.from("artworks").update({ photos }).eq("id", post.id).select().single();
    if (error) { // don't leave a half-made post behind
      await sb.from("artworks").delete().eq("id", post.id);
      removeFile(post.image_path);
      arts = arts.filter((a) => a.id !== post.id);
      throw error;
    }
    arts = arts.map((a) => (a.id === data.id ? data : a));
    post = data;
    renderArts(); row.done();
    openArt(post, true);
  } catch (err) {
    extra.forEach(removeFile);
    row.fail(err.message || "Upload failed");
  }
}

async function postFiles(fileList) {
  const files = [...fileList].filter((f) => f.type.startsWith("image/"));
  if (!files.length) return toast("Those aren't images.", true);
  if (files.length > 1 && hasMulti) {
    const how = await askHow(files);
    if (!how) return;
    if (how === "one") return postAsOne(files);
  }
  const posted = [];
  for (const file of files) {
    const row = progressRow("#ed-uploads", file.name);
    try { posted.push(await createArtwork(file)); renderArts(); row.done(); }
    catch (err) { row.fail(err.message || "Upload failed"); }
  }
  if (posted.length === 1) openArt(posted[0], true);
  else if (posted.length > 1) toast(`${posted.length} artworks posted. Click each one to add its details.`);
}
$("#ed-file").addEventListener("change", (e) => { postFiles(e.target.files); e.target.value = ""; });
const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
document.addEventListener("dragover", (e) => {
  if (hasFiles(e) && !$("[data-panel=artworks]").hidden && !document.querySelector("dialog[open]")) { e.preventDefault(); $("#ed-drop").classList.add("is-over"); }
});
document.addEventListener("dragleave", (e) => { if (!e.relatedTarget) $("#ed-drop").classList.remove("is-over"); });
document.addEventListener("drop", (e) => {
  $("#ed-drop").classList.remove("is-over");
  if (!hasFiles(e) || $("#editor").hidden || $("[data-panel=artworks]").hidden || document.querySelector("dialog[open]")) return;
  e.preventDefault();
  postFiles(e.dataTransfer.files);
});

/* import the artworks that ship with the site */
$("#import-btn").addEventListener("click", async () => {
  const btn = $("#import-btn");
  btn.disabled = true; btn.textContent = "Importing…";
  for (const [i, s] of (window.STARTER_ARTWORKS || []).entries()) {
    const row = progressRow("#ed-uploads", s.title);
    try {
      const res = await fetch(encodeURI(s.src));
      if (!res.ok) throw new Error(`couldn't read ${s.src}`);
      const blob = await res.blob();
      const data = await createArtwork(new File([blob], s.src, { type: blob.type }),
        { title: s.title, year: s.year, category: s.cat, description: s.description || "", position: i + 1 });
      arts = [...arts.filter((a) => a.id !== data.id), data];
      renderArts(); row.done("Imported ✓");
    } catch (err) {
      row.fail(err.message === "Failed to fetch" ? "Open the editor from your hosted site to import" : err.message);
    }
  }
  btn.disabled = false; btn.textContent = "Import starter artworks";
});

/* ---------------- artwork dialog ---------------- */
const artModal = $("#art-modal");
function syncClientBox() {
  const isCommission = $("#f-cat").value === "commission";
  $("#client-box").hidden = !isCommission;
  const type = $("#f-client-type").value;
  $("#client-name-wrap").hidden = type !== "named";
  $("#client-hint").textContent = {
    named: "Shown as “Commissioned by …” on the artwork.",
    anonymous: "Shown as “Commissioned by Anonymous”.",
    private: "Nothing about the client is shown.",
  }[type];
}
function fillSubOptions(category, selected = "") {
  const list = subcats.filter((s) => s.category === category);
  $("#f-sub").innerHTML = `<option value="">${list.length ? "— None —" : "— None yet (add them above the grid) —"}</option>` +
    list.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join("");
  $("#f-sub").value = list.some((s) => s.id === selected) ? selected : "";
}
$("#f-cat").addEventListener("change", () => { syncClientBox(); fillSubOptions($("#f-cat").value, $("#f-sub").value); renderPics(); });
$("#f-client-type").addEventListener("change", syncClientBox);

function fillCtaOptions(selected) {
  const example = services.find((s) => s.id === $("#f-service").value);
  $("#f-cta").innerHTML = `<option value="auto">Automatic: ${esc(example ? example.name : "no button (not linked to a service)")}</option>` +
    services.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join("") + `<option value="none">Don't show the button</option>`;
  $("#f-cta").value = selected;
  if (!$("#f-cta").value) $("#f-cta").value = "auto"; // that service was deleted
}
$("#f-service").addEventListener("change", () => fillCtaOptions($("#f-cta").value));

function openArt(item, isNew = false) {
  editingArt = item;
  pics = photosIn(item).map((p) => ({ key: uid(), path: p.path, description: p.description || "", o: ownDetails(p) }));
  $("#art-modal-title").textContent = isNew ? "Add details" : "Edit artwork";
  renderPics();
  $("#f-title").value = item.title;
  $("#f-year").value = item.year ?? THIS_YEAR;
  $("#f-cat").value = item.category;
  $("#f-client-type").value = item.client_type || "named";
  $("#f-client-name").value = item.client_name || "";
  $("#f-desc").value = item.description || "";
  $("#f-service").innerHTML = `<option value="">— Not a service example —</option>` +
    services.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join("");
  $("#f-service").value = item.service_id || "";
  $("#f-gallery").checked = item.show_in_gallery !== false;
  fillSubOptions(item.category, item.subcategory_id || "");
  $("#f-framing").value = item.framing || "";
  $("#f-bg").checked = !!item.has_background;
  $("#f-tone").value = item.tone === "light" ? "light" : "dull";
  fillCtaOptions(item.cta_service || "auto");
  $("#f-tone").disabled = $("#f-cta").disabled = !hasNewFields;
  $("#f-new-hint").hidden = hasNewFields;
  $("#art-error").hidden = true;
  syncClientBox();
  artModal.showModal();
  $("#f-title").select();
}
/* A picture's own details. Empty ("same as post") means general; anything set is individual. */
const ownDetails = (p = {}) => ({
  cat: p.category || "", sub: p.subcategory_id === undefined ? "same" : p.subcategory_id || "", framing: p.framing || "",
  bg: p.has_background === undefined ? "" : p.has_background ? "yes" : "no", ct: p.client_type || "", cn: p.client_name || "",
});
const picCat = (o) => o.cat || $("#f-cat").value;
function detailsToSave(o) {
  const d = {};
  if (o.cat) d.category = o.cat;
  if (o.sub !== "same") d.subcategory_id = o.sub || null;
  if (o.framing) d.framing = o.framing;
  if (o.bg) d.has_background = o.bg === "yes";
  if (o.ct && picCat(o) === "commission") { d.client_type = o.ct; d.client_name = o.ct === "named" ? o.cn.trim() : ""; }
  return d;
}
function detailsLabel(o) {
  const t = [CAT_LABEL[o.cat], o.sub === "same" ? "" : subcatName(o.sub) || "No sub-category", FRAMING_LABEL[o.framing],
    { yes: "Background", no: "No background" }[o.bg], o.ct && picCat(o) === "commission" ? { named: o.cn || "Client", anonymous: "Anonymous", private: "Private client" }[o.ct] : ""].filter(Boolean);
  return t.length ? `Individual: ${t.join(" · ")}` : "General: same as the post";
}
function detailsHtml(p) {
  const o = p.o, cat = picCat(o);
  const sel = (k, label, opts) => `<label>${label}<select data-o="${k}">${opts.map(([v, t]) => `<option value="${v}" ${o[k] === v ? "selected" : ""}>${esc(t)}</option>`).join("")}</select></label>`;
  return `<details class="pic-details" ${p.open ? "open" : ""}><summary>${esc(detailsLabel(o))}</summary>
    <div class="pic-details-grid">
      ${sel("cat", "Type", [["", "Same as post"], ["commission", "Commission"], ["fanart", "Fanart"], ["oc", "OC"]])}
      ${sel("framing", "Framing", [["", "Same as post"], ["headshot", "Headshot"], ["halfbody", "Half body"], ["fullbody", "Full body"]])}
      ${sel("sub", "Sub-category", [["same", o.cat && o.cat !== $("#f-cat").value ? "None" : "Same as post"], ...(o.cat && o.cat !== $("#f-cat").value ? [] : [["", "None"]]), ...subcats.filter((s) => s.category === cat).map((s) => [s.id, s.name])])}
      ${sel("bg", "Background", [["", "Same as post"], ["yes", "With background"], ["no", "No background"]])}
      ${cat === "commission" ? sel("ct", "Commissioned by", [["", o.cat && o.cat !== $("#f-cat").value ? "Not shown" : "Same as post"], ["named", "Client name"], ["anonymous", "Anonymous"], ["private", "Rather not say"]]) : ""}
      ${cat === "commission" && o.ct === "named" ? `<label>Client name<input data-o="cn" maxlength="80" value="${esc(o.cn)}" placeholder="e.g. @username" /></label>` : ""}
    </div></details>`;
}

/* pictures of the post: nothing is uploaded or removed until Save */
const picSrc = (p) => p.url || Rette.publicUrl(p.path);
function renderPics() {
  $("#art-preview").src = picSrc(pics[0]);
  $("#art-replace-label").textContent = pics.length > 1 ? "Replace cover" : "Replace image";
  $("#art-pics").innerHTML = pics.length < 2 ? "" : pics.map((p, i) => `
    <div class="art-pic" data-key="${p.key}" title="Drag to reorder">
      <img src="${picSrc(p)}" alt="Picture ${i + 1}" draggable="false" />
      <textarea data-pic-desc rows="2" maxlength="500" placeholder="Description of this picture (optional)" aria-label="Description of picture ${i + 1}">${esc(p.description)}</textarea>
      ${i === 0 ? `<span class="art-pic-cover">Cover</span>` : `<button type="button" class="lb-btn pic-star" data-pic-cover aria-label="Make cover" title="Make cover">★</button>`}
      <button type="button" class="lb-btn pic-del" data-pic-del aria-label="Remove picture" title="Remove picture">✕</button>
      ${detailsHtml(p)}
    </div>`).join("");
  $("#art-add").disabled = !hasMulti;
  $("#art-add-label").classList.toggle("is-disabled", !hasMulti);
  $("#art-pics-hint").textContent = !hasMulti ? "Posts with several pictures need one more database field. Run the short SQL in Supabase, then reload this page."
    : pics.length > 1 ? `${pics.length} pictures. Drag to reorder, ★ makes it the cover. Open a picture's details to give it its own type, framing and so on. Press Save to keep changes.` : "";
}
const newPic = (file, description = "", o = ownDetails()) => ({ key: uid(), description, o, file, url: URL.createObjectURL(file) });
const dropPic = (p) => p.url && URL.revokeObjectURL(p.url);
$("#art-add").addEventListener("change", (e) => {
  pics.push(...[...e.target.files].filter((f) => f.type.startsWith("image/")).map((f) => newPic(f)));
  e.target.value = "";
  renderPics();
});
$("#art-pics").addEventListener("input", (e) => {
  const p = pics.find((x) => x.key === e.target.closest(".art-pic")?.dataset.key);
  if (p && e.target.matches("[data-pic-desc]")) p.description = e.target.value;
  if (p && e.target.matches("input[data-o]")) { p.o[e.target.dataset.o] = e.target.value; $("summary", e.target.closest("details")).textContent = detailsLabel(p.o); }
});
$("#art-pics").addEventListener("change", (e) => {
  if (!e.target.matches("select[data-o]")) return;
  const p = pics.find((x) => x.key === e.target.closest(".art-pic").dataset.key);
  p.o[e.target.dataset.o] = e.target.value;
  if (e.target.dataset.o === "cat") { p.o.sub = "same"; p.o.ct = ""; } // those lists depend on the type
  const at = $("#art-pics").scrollTop;
  renderPics();
  $("#art-pics").scrollTop = at;
});
$("#art-pics").addEventListener("toggle", (e) => { // remember which details are open
  const p = pics.find((x) => x.key === e.target.closest?.(".art-pic")?.dataset.key);
  if (p) p.open = e.target.open;
}, true);
$("#art-pics").addEventListener("click", (e) => {
  const i = pics.findIndex((p) => p.key === e.target.closest(".art-pic")?.dataset.key);
  if (i < 0) return;
  if (e.target.closest("[data-pic-cover]")) pics.unshift(...pics.splice(i, 1));
  else if (e.target.closest("[data-pic-del]")) dropPic(pics.splice(i, 1)[0]);
  else return;
  renderPics();
});
function closeArt() {
  pics.forEach(dropPic);
  artModal.close();
  editingArt = null; pics = [];
}
const cardOpen = (e) => {
  const card = e.target.closest(".ed-card");
  if (card && (e.type === "click" || e.key === "Enter")) openArt(arts.find((a) => a.id === card.dataset.id));
};
$("#ed-grid").addEventListener("click", cardOpen);
$("#ed-grid").addEventListener("keydown", cardOpen);

$("#art-replace").addEventListener("change", (e) => {
  const f = e.target.files[0];
  e.target.value = "";
  if (!f || !f.type.startsWith("image/")) return;
  dropPic(pics[0]);
  pics[0] = newPic(f, pics[0].description, pics[0].o);
  renderPics();
});

$("#art-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = $("#art-save"), err = $("#art-error");
  btn.disabled = true; btn.textContent = "Saving…"; err.hidden = true;
  const isCommission = $("#f-cat").value === "commission";
  const serviceId = $("#f-service").value || null;
  const changes = {
    title: $("#f-title").value.trim() || "Untitled",
    year: Number($("#f-year").value) || null,
    category: $("#f-cat").value,
    description: $("#f-desc").value.trim(),
    client_type: isCommission ? $("#f-client-type").value : null,
    client_name: isCommission && $("#f-client-type").value === "named" ? $("#f-client-name").value.trim() : "",
    service_id: serviceId,
    show_in_gallery: $("#f-gallery").checked,
    subcategory_id: $("#f-sub").value || null,
    framing: $("#f-framing").value || null,
    has_background: $("#f-bg").checked,
    ...(hasNewFields ? { tone: $("#f-tone").value, cta_service: $("#f-cta").value } : {}),
  };
  const item = editingArt, chosen = [...pics];
  if (serviceId && serviceId !== item.service_id) changes.service_position = photosOf(serviceId).length + 1;
  const uploaded = [];
  try {
    const paths = [], total = chosen.filter((p) => p.file).length;
    for (const p of chosen) {
      if (p.file) {
        btn.textContent = total > 1 ? `Uploading ${uploaded.length + 1}/${total}…` : "Uploading…";
        uploaded.push(await uploadImage(p.file));
        paths.push(uploaded.at(-1));
      } else paths.push(p.path);
    }
    btn.textContent = "Saving…";
    changes.image_path = paths[0];
    if (hasMulti) changes.photos = paths.length > 1 ? paths.map((path, i) => ({ path, description: chosen[i].description.trim(), ...detailsToSave(chosen[i].o) })) : [];
    const { data, error } = await sb.from("artworks").update(changes).eq("id", item.id).select().single();
    if (error) throw error;
    photosIn(item).map((p) => p.path).filter((p) => !paths.includes(p)).forEach(removeFile);
    arts = arts.map((a) => (a.id === data.id ? data : a));
    renderArts(); renderServices(); refreshSvcPhotos(); renderSubcats();
    if (editingArt === item) closeArt();
    toast("Saved");
  } catch (ex) {
    uploaded.forEach(removeFile);
    err.textContent = ex.message || "Couldn't save."; err.hidden = false;
  } finally {
    btn.disabled = false; btn.textContent = "Save";
  }
});

$("#art-delete").addEventListener("click", async () => {
  if (!editingArt || !confirm(`Delete “${editingArt.title}”? This removes it from the site and can't be undone.`)) return;
  const { error } = await sb.from("artworks").delete().eq("id", editingArt.id);
  if (error) { $("#art-error").textContent = error.message; $("#art-error").hidden = false; return; }
  photosIn(editingArt).forEach((p) => removeFile(p.path));
  arts = arts.filter((a) => a.id !== editingArt.id);
  renderArts(); renderServices(); refreshSvcPhotos(); renderSubcats();
  closeArt();
  toast("Deleted");
});

/* ---------------- sub-categories (e.g. "Minecraft OCs") ---------------- */
const TAB_LABEL = { commission: "Commission", fanart: "Fanart", oc: "OCs" };
function renderSubcats() {
  $("#subcat-cols").innerHTML = CATEGORIES.map((cat) => `
    <div class="subcat-col">
      <h3>${TAB_LABEL[cat]}</h3>
      <ul class="subcat-list" data-cat="${cat}">${subcats.filter((s) => s.category === cat).map((s) => `
        <li data-id="${s.id}" class="${s.hidden ? "is-off" : ""}">
          <span class="ed-handle-sm" title="Drag to reorder">⠿</span>
          <input value="${esc(s.name)}" data-rename aria-label="Sub-category name" maxlength="60" />
          <small>${arts.filter((a) => a.subcategory_id === s.id || photosIn(a).some((p) => p.subcategory_id === s.id)).length}</small>
          <button type="button" class="lb-btn eye" data-toggle-sub aria-pressed="${!s.hidden}"
            title="${s.hidden ? "Hidden on the site. Click to show" : "Shown on the site. Click to hide"}">${s.hidden ? "◌" : "◉"}</button>
          <button type="button" class="lb-btn" data-del-sub aria-label="Delete ${esc(s.name)}">✕</button>
        </li>`).join("")}</ul>
      <form class="subcat-add" data-cat="${cat}">
        <input placeholder="New ${TAB_LABEL[cat]} sub-category" maxlength="60" required />
        <button class="btn btn-ghost gloss" type="submit">Add</button>
      </form>
    </div>`).join("");
  $$("#subcat-cols .subcat-list").forEach((ul) => new Sortable(ul, {
    handle: ".ed-handle-sm", animation: 180, ghostClass: "is-ghost",
    onEnd: async (ev) => {
      if (ev.oldIndex === ev.newIndex) return;
      const ids = $$("li", ul).map((li) => li.dataset.id);
      ids.forEach((id, i) => { const s = subcats.find((x) => x.id === id); if (s) s.position = i + 1; });
      subcats.sort((x, y) => x.position - y.position);
      const { error } = await sb.rpc("reorder_subcategories", { ids });
      error ? fail(error, "Order not saved: ") : toast("Order saved");
    },
  }));
}
$("#subcat-cols").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.target.closest(".subcat-add");
  const input = $("input", form);
  const name = input.value.trim();
  if (!name) return;
  const cat = form.dataset.cat;
  const position = Math.max(0, ...subcats.filter((s) => s.category === cat).map((s) => s.position)) + 1;
  const { data, error } = await sb.from("subcategories").insert({ category: cat, name, position }).select().single();
  if (error) return fail(error);
  subcats.push(data);
  renderSubcats();
  $(`.subcat-add[data-cat="${cat}"] input`).focus();
  toast(`Added “${name}”. Assign artworks to it from their edit window.`);
});
$("#subcat-cols").addEventListener("change", async (e) => {
  if (!e.target.matches("[data-rename]")) return;
  const li = e.target.closest("li");
  const name = e.target.value.trim();
  const s = subcats.find((x) => x.id === li.dataset.id);
  if (!name) { e.target.value = s.name; return; }
  const { error } = await sb.from("subcategories").update({ name }).eq("id", s.id);
  if (error) return fail(error);
  s.name = name;
  renderArts();
  toast("Renamed");
});
$("#subcat-cols").addEventListener("click", async (e) => {
  const eye = e.target.closest("[data-toggle-sub]");
  if (eye) {
    const s = subcats.find((x) => x.id === eye.closest("li").dataset.id);
    const { error } = await sb.from("subcategories").update({ hidden: !s.hidden }).eq("id", s.id);
    if (error) return fail(error, /hidden/.test(error.message) ? "Run the latest supabase-setup.sql first: " : "");
    s.hidden = !s.hidden;
    renderSubcats(); renderArts();
    return toast(s.hidden ? `“${s.name}” is hidden on the site (its artworks too)` : `“${s.name}” is visible again`);
  }
  const btn = e.target.closest("[data-del-sub]");
  if (!btn) return;
  const id = btn.closest("li").dataset.id;
  const s = subcats.find((x) => x.id === id);
  if (!confirm(`Delete the sub-category “${s.name}”? Its artworks stay, they just won't be grouped under it.`)) return;
  const { error } = await sb.from("subcategories").delete().eq("id", id);
  if (error) return fail(error);
  subcats = subcats.filter((x) => x.id !== id);
  arts = arts.map((a) => (a.subcategory_id === id ? { ...a, subcategory_id: null } : a));
  renderSubcats(); renderArts();
  toast("Sub-category deleted");
});

/* =========================================================
   SERVICES
   ========================================================= */
function renderServices() {
  $("#svc-grid").innerHTML = services.map((s) => {
    const cover = photosOf(s.id)[0];
    return `
    <article class="ed-card svc-card gloss" data-id="${s.id}" tabindex="0" title="Click to edit · drag to reorder">
      <div class="ed-thumb">
        ${cover ? `<img src="${Rette.publicUrl(cover.image_path)}" alt="" loading="lazy" draggable="false" />` : `<span class="no-img">No photos yet</span>`}
        <span class="ed-handle" aria-hidden="true">⠿</span>
        <span class="badge ${s.status} ed-badge">${STATUS_LABEL[s.status]}</span>
      </div>
      <div class="ed-info">
        <b>${esc(s.name)}</b>
        <span class="ed-meta">${esc(s.group_label)}${s.price != null ? ` · ${esc(s.price_prefix)} ${esc(s.currency)}${Number(s.price)}` : ""}</span>
        <span class="ed-svc">${photosOf(s.id).length} photo${photosOf(s.id).length === 1 ? "" : "s"}${s.no_revisions ? " · no revisions" : ""}</span>
      </div>
    </article>`;
  }).join("");
  $("#svc-import").hidden = services.length > 0;
}

async function saveServiceOrder() {
  const ids = $$("#svc-grid .svc-card").map((el) => el.dataset.id);
  services = ids.map((id) => services.find((s) => s.id === id));
  services.forEach((s, i) => (s.position = i + 1));
  const { error } = await sb.rpc("reorder_services", { ids });
  if (error) { fail(error, "Order not saved: "); return loadAll(); }
  toast("Order saved");
}

$("#svc-grid").addEventListener("click", (e) => {
  const card = e.target.closest(".svc-card");
  if (card) openService(services.find((s) => s.id === card.dataset.id));
});
$("#svc-grid").addEventListener("keydown", (e) => {
  const card = e.target.closest(".svc-card");
  if (card && e.key === "Enter") openService(services.find((s) => s.id === card.dataset.id));
});
$("#new-service").addEventListener("click", () => openService(null));

/* import the 4 services that ship with the site, linking their example photos by title */
$("#svc-import-btn").addEventListener("click", async () => {
  const btn = $("#svc-import-btn");
  btn.disabled = true; btn.textContent = "Importing…";
  try {
    for (const [i, s] of (window.STARTER_SERVICES || []).entries()) {
      const { samples = [], ...fields } = s;
      const { data, error } = await sb.from("services").insert({ ...fields, position: i + 1 }).select().single();
      if (error) throw error;
      services.push({ ...data, includes: data.includes || [] });
      for (const [j, title] of samples.entries()) {
        const art = arts.find((a) => a.title === title && !a.service_id);
        if (!art) continue;
        const { data: upd, error: e2 } = await sb.from("artworks").update({ service_id: data.id, service_position: j + 1 }).eq("id", art.id).select().single();
        if (!e2) arts = arts.map((a) => (a.id === upd.id ? upd : a));
      }
    }
    renderServices(); renderArts();
    toast("Services imported");
  } catch (err) { fail(err, "Import stopped: "); }
  btn.disabled = false; btn.textContent = "Import starter services";
});

/* ---------------- service dialog ---------------- */
const svcModal = $("#svc-modal");
function openService(s) {
  editingSvc = s || {};
  const isNew = !s;
  $("#svc-modal-title").textContent = isNew ? "New service" : "Edit service";
  $("#s-name").value = s?.name || "";
  $("#s-group").value = s?.group_label || "";
  $("#s-status").value = s?.status || "open";
  $("#s-prefix").value = s ? s.price_prefix : "from";
  $("#s-currency").value = s?.currency || "$";
  $("#s-price").value = s?.price ?? "";
  $("#s-includes").value = (s?.includes || []).join("\n");
  $("#s-notes").value = s?.notes || "";
  $("#s-norev").checked = !!s?.no_revisions;
  $("#svc-delete").hidden = isNew;
  $("#svc-error").hidden = true;
  $("#svc-uploads").innerHTML = "";
  refreshSvcPhotos();
  svcModal.showModal();
  if (isNew) $("#s-name").focus();
}
function refreshSvcPhotos() {
  if (!svcModal.open && !editingSvc) return;
  const id = editingSvc?.id;
  const photos = id ? photosOf(id) : [];
  $("#svc-photo-grid").innerHTML = photos.map((p, i) => `
    <figure class="svc-photo" data-id="${p.id}" title="Click to edit · drag to reorder">
      <img src="${Rette.publicUrl(p.image_path)}" alt="" draggable="false" />
      ${i === 0 ? `<span class="ed-featured">Cover</span>` : ""}
      <figcaption>${esc(p.title)}${p.description ? `<small>${esc(p.description)}</small>` : ""}</figcaption>
      <button type="button" class="lb-btn svc-unlink" data-unlink="${p.id}" aria-label="Remove from this service" title="Remove from this service">✕</button>
    </figure>`).join("");
  const disabled = !id;
  $("#svc-photo-hint").textContent = disabled ? "Save the service first, then add photos."
    : photos.length ? "Click a photo to edit its title or description." : "No photos yet. Upload new ones or pick from your gallery.";
  $("#svc-upload-label").classList.toggle("is-disabled", disabled);
  $("#svc-upload").disabled = disabled;
  $("#svc-pick").disabled = disabled;
}
function closeService() { svcModal.close(); editingSvc = null; }

$("#svc-photo-grid").addEventListener("click", async (e) => {
  const unlink = e.target.closest("[data-unlink]");
  if (unlink) {
    e.stopPropagation();
    const { data, error } = await sb.from("artworks").update({ service_id: null }).eq("id", unlink.dataset.unlink).select().single();
    if (error) return fail(error);
    arts = arts.map((a) => (a.id === data.id ? data : a));
    refreshSvcPhotos(); renderServices(); renderArts();
    return toast("Removed from this service (still in your gallery)");
  }
  const fig = e.target.closest(".svc-photo");
  if (fig) openArt(arts.find((a) => a.id === fig.dataset.id));
});

async function savePhotoOrder() {
  const ids = $$("#svc-photo-grid .svc-photo").map((el) => el.dataset.id);
  ids.forEach((id, i) => { const a = arts.find((x) => x.id === id); if (a) a.service_position = i + 1; });
  refreshSvcPhotos(); renderServices();
  const { error } = await sb.rpc("reorder_service_photos", { ids });
  if (error) { fail(error, "Order not saved: "); return loadAll(); }
  toast("Photo order saved");
}

$("#svc-upload").addEventListener("change", async (e) => {
  const files = [...e.target.files].filter((f) => f.type.startsWith("image/"));
  e.target.value = "";
  const svcId = editingSvc?.id;
  if (!svcId) return;
  for (const file of files) {
    const row = progressRow("#svc-uploads", file.name);
    try {
      await createArtwork(file, { category: "commission", service_id: svcId, service_position: photosOf(svcId).length + 1 });
      row.done("Added ✓");
      refreshSvcPhotos(); renderServices(); renderArts();
    } catch (err) { row.fail(err.message || "Upload failed"); }
  }
});

$("#svc-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = $("#svc-save"), err = $("#svc-error");
  btn.disabled = true; btn.textContent = "Saving…"; err.hidden = true;
  const priceRaw = $("#s-price").value;
  const fields = {
    name: $("#s-name").value.trim() || "Untitled service",
    group_label: $("#s-group").value.trim(),
    status: $("#s-status").value,
    price_prefix: $("#s-prefix").value.trim(),
    currency: $("#s-currency").value.trim() || "$",
    price: priceRaw === "" ? null : Number(priceRaw),
    includes: lines($("#s-includes").value),
    notes: $("#s-notes").value.trim(),
    no_revisions: $("#s-norev").checked,
  };
  try {
    if (editingSvc.id) {
      const { data, error } = await sb.from("services").update(fields).eq("id", editingSvc.id).select().single();
      if (error) throw error;
      services = services.map((s) => (s.id === data.id ? { ...data, includes: data.includes || [] } : s));
      renderServices(); renderArts();
      closeService();
      toast("Service saved");
    } else {
      const position = services.length ? Math.max(...services.map((s) => s.position)) + 1 : 1;
      const { data, error } = await sb.from("services").insert({ ...fields, position }).select().single();
      if (error) throw error;
      const row = { ...data, includes: data.includes || [] };
      services.push(row);
      renderServices();
      editingSvc = row;              // stay open so photos can be added
      $("#svc-modal-title").textContent = "Edit service";
      $("#svc-delete").hidden = false;
      refreshSvcPhotos();
      toast("Service created. Now add some photos!");
    }
  } catch (ex) {
    err.textContent = ex.message || "Couldn't save."; err.hidden = false;
  } finally {
    btn.disabled = false; btn.textContent = "Save";
  }
});

$("#svc-delete").addEventListener("click", async () => {
  if (!editingSvc?.id || !confirm(`Delete the service “${editingSvc.name}”? Its photos stay in your gallery.`)) return;
  const { error } = await sb.from("services").delete().eq("id", editingSvc.id);
  if (error) { $("#svc-error").textContent = error.message; $("#svc-error").hidden = false; return; }
  arts = arts.map((a) => (a.service_id === editingSvc.id ? { ...a, service_id: null } : a));
  services = services.filter((s) => s.id !== editingSvc.id);
  renderServices(); renderArts();
  closeService();
  toast("Service deleted");
});

/* ---------------- pick photos from gallery ---------------- */
const pickModal = $("#pick-modal");
$("#svc-pick").addEventListener("click", () => {
  const svcId = editingSvc?.id;
  const options = arts.filter((a) => a.service_id !== svcId);
  $("#pick-grid").innerHTML = options.map((a) => `
    <label class="pick-item">
      <input type="checkbox" value="${a.id}" />
      <img src="${Rette.publicUrl(a.image_path)}" alt="" loading="lazy" />
      <span>${esc(a.title)}${a.service_id ? `<small>in ${esc(services.find((s) => s.id === a.service_id)?.name || "another service")}</small>` : ""}</span>
    </label>`).join("") || `<p class="muted">Every artwork is already in this service.</p>`;
  pickModal.showModal();
});
$("#pick-add").addEventListener("click", async () => {
  const svcId = editingSvc?.id;
  const ids = $$("#pick-grid input:checked").map((i) => i.value);
  if (!ids.length) return pickModal.close();
  let pos = photosOf(svcId).length;
  for (const id of ids) {
    const { data, error } = await sb.from("artworks").update({ service_id: svcId, service_position: ++pos }).eq("id", id).select().single();
    if (error) { fail(error); break; }
    arts = arts.map((a) => (a.id === data.id ? data : a));
  }
  pickModal.close();
  refreshSvcPhotos(); renderServices(); renderArts();
  toast(`${ids.length} photo${ids.length === 1 ? "" : "s"} added`);
});

/* =========================================================
   SITE TEXT
   ========================================================= */
const getPath = (obj, path) => path.split(".").reduce((o, k) => o?.[k], obj);
function setPath(obj, path, value) {
  const keys = path.split(".");
  const last = keys.pop();
  keys.reduce((o, k) => (o[k] ??= {}), obj)[last] = value;
}

function rowHtml(cols, item = {}) {
  return `<div class="rep-row">${cols.map(([key, label]) =>
    `<input data-k="${key}" placeholder="${esc(label)}" aria-label="${esc(label)}" value="${esc(item[key] ?? "")}" />`).join("")}
    <button type="button" class="lb-btn" data-del-row aria-label="Remove">✕</button></div>`;
}
const colsOf = (el) => el.dataset.cols.split("|").map((c) => c.split(":"));

function fillSiteForm() {
  $$("#site-form [data-f]").forEach((el) => {
    const v = getPath(site, el.dataset.f);
    el.value = el.hasAttribute("data-lines") ? (v || []).join("\n") : (v ?? "");
  });
  $$("#site-form [data-rows]").forEach((box) => {
    const cols = colsOf(box);
    box.innerHTML = (getPath(site, box.dataset.rows) || []).map((item) => rowHtml(cols, item)).join("") +
      `<button type="button" class="btn btn-ghost gloss add-row" data-add-row>＋ Add</button>`;
  });
  $$("#site-form [data-sections]").forEach((box) => {
    box.innerHTML = (getPath(site, box.dataset.sections) || []).map(sectionHtml).join("") +
      `<button type="button" class="btn btn-ghost gloss add-row" data-add-section>＋ Add section</button>`;
  });
  $("#site-status").textContent = "";
}

/* one editable terms section: title, list style, intro, points, closing note */
function sectionHtml(s = {}) {
  const tone = s.tone || "";
  return `<div class="sec-block">
    <div class="sec-top">
      <input data-k="title" placeholder="Section title, e.g. Refunds" value="${esc(s.title || "")}" />
      <select data-k="tone" aria-label="List style">
        <option value="" ${tone === "" ? "selected" : ""}>• Plain list</option>
        <option value="yes" ${tone === "yes" ? "selected" : ""}>✔ Allowed list</option>
        <option value="no" ${tone === "no" ? "selected" : ""}>✕ Not-allowed list</option>
      </select>
      <button type="button" class="lb-btn" data-sec-move="-1" aria-label="Move up" title="Move up">↑</button>
      <button type="button" class="lb-btn" data-sec-move="1" aria-label="Move down" title="Move down">↓</button>
      <button type="button" class="lb-btn" data-del-section aria-label="Remove section" title="Remove section">✕</button>
    </div>
    <input data-k="intro" placeholder="Intro sentence (optional)" value="${esc(s.intro || "")}" />
    <textarea data-k="items" rows="3" placeholder="Points, one per line">${esc((s.items || []).join("\n"))}</textarea>
    <input data-k="note" placeholder="Closing note (optional)" value="${esc(s.note || "")}" />
  </div>`;
}
$("#site-form").addEventListener("click", (e) => {
  const addSec = e.target.closest("[data-add-section]");
  if (addSec) { addSec.insertAdjacentHTML("beforebegin", sectionHtml()); markDirty(); addSec.previousElementSibling.querySelector("input").focus(); return; }
  if (e.target.closest("[data-del-section]")) {
    const block = e.target.closest(".sec-block");
    const title = $("[data-k=title]", block).value || "this section";
    if (confirm(`Remove “${title}”? (It's only gone for good after you press Save.)`)) { block.remove(); markDirty(); }
    return;
  }
  const move = e.target.closest("[data-sec-move]");
  if (move) {
    const block = move.closest(".sec-block");
    const sib = move.dataset.secMove === "-1" ? block.previousElementSibling : block.nextElementSibling;
    if (sib?.classList.contains("sec-block")) { move.dataset.secMove === "-1" ? sib.before(block) : sib.after(block); markDirty(); }
    return;
  }
  if (e.target.closest("[data-del-row]")) { e.target.closest(".rep-row").remove(); markDirty(); }
  const add = e.target.closest("[data-add-row]");
  if (add) { add.insertAdjacentHTML("beforebegin", rowHtml(colsOf(add.parentElement))); markDirty(); add.previousElementSibling.querySelector("input").focus(); }
});
const markDirty = () => ($("#site-status").textContent = "Unsaved changes");
$("#site-form").addEventListener("input", markDirty);

function readSiteForm() {
  const out = structuredClone(site);
  $$("#site-form [data-f]").forEach((el) => setPath(out, el.dataset.f, el.hasAttribute("data-lines") ? lines(el.value) : el.value.trim()));
  $$("#site-form [data-rows]").forEach((box) => {
    const items = $$(".rep-row", box).map((row) => Object.fromEntries($$("input", row).map((i) => [i.dataset.k, i.value.trim()])))
      .filter((item) => Object.values(item).some(Boolean));
    setPath(out, box.dataset.rows, items);
  });
  $$("#site-form [data-sections]").forEach((box) => {
    const secs = $$(".sec-block", box).map((b) => ({
      title: $("[data-k=title]", b).value.trim(),
      tone: $("[data-k=tone]", b).value,
      intro: $("[data-k=intro]", b).value.trim(),
      items: lines($("[data-k=items]", b).value),
      note: $("[data-k=note]", b).value.trim(),
    })).filter((s) => s.title || s.items.length || s.intro);
    setPath(out, box.dataset.sections, secs);
  });
  return out;
}
async function saveSite(value) {
  const { error } = await sb.from("site_content").upsert({ key: "site", value, updated_at: new Date().toISOString() });
  if (error) throw error;
  site = Rette.mergeSite(value);
}
$("#site-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = $("#site-save");
  btn.disabled = true; btn.textContent = "Saving…";
  try {
    await queueSave(async () => {
      const value = readSiteForm();
      if (value.contact.email !== site.contact.email) {
        toast("Heads up: inquiries to a new email need a one-time FormSubmit activation from that inbox.");
      }
      await saveSite(value);
    });
    $("#site-status").textContent = "Saved ✓";
    toast("Site text saved");
  } catch (err) { fail(err, "Not saved: "); }
  btn.disabled = false; btn.textContent = "Save site text";
});

/* Saves run one after another, so quick edits can't overwrite each other. */
let saveQueue = Promise.resolve();
const queueSave = (job) => (saveQueue = saveQueue.catch(() => {}).then(job));
/** Change one part of the saved site text right away (unsaved form edits are left alone). */
const updateSite = (change) => queueSave(async () => {
  const value = structuredClone(site);
  change(value);
  await saveSite(value);
});

/* ---------- support QR codes (Site text → Payment) ---------- */
const qrList = () => site.payment.support_qr || [];
function renderQrEdit() {
  $("#qr-edit").innerHTML = qrList().map((q, i) => `
    <div class="qr-row" data-i="${i}">
      <span class="qr-thumb">${q.image_path ? `<img src="${Rette.publicUrl(q.image_path)}" alt="" />` : "No QR"}</span>
      <div class="qr-fields">
        <input data-q="name" value="${esc(q.name)}" placeholder="Name, e.g. GCash" aria-label="Name" maxlength="40" />
        <input data-q="note" value="${esc(q.note || "")}" placeholder="Note under the QR (optional), e.g. account name" aria-label="Note" maxlength="120" />
        <div class="qr-actions">
          <label class="btn btn-ghost gloss">${q.image_path ? "Replace QR" : "Upload QR"}<input type="file" data-qr-file accept="image/png, image/jpeg, image/webp" hidden /></label>
          <button type="button" class="btn btn-danger gloss" data-qr-del>Remove</button>
        </div>
      </div>
    </div>`).join("");
}
$("#qr-edit").addEventListener("input", (e) => e.stopPropagation()); // these save by themselves
$("#qr-edit").addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.matches("input")) { e.preventDefault(); e.target.blur(); } });
$("#qr-edit").addEventListener("change", async (e) => {
  const i = +e.target.closest(".qr-row").dataset.i;
  if (e.target.matches("[data-qr-file]")) {
    const f = e.target.files[0];
    if (!f) return;
    if (!/^image\/(png|jpeg|webp)$/.test(f.type)) return toast("Please use a PNG, JPG or WebP picture.", true);
    const label = e.target.parentElement;
    label.firstChild.textContent = "Uploading… ";
    let path;
    try { // kept exactly as uploaded, so the QR stays sharp and banking apps can read the downloaded file
      path = `${uid()}.${f.type.split("/")[1].replace("jpeg", "jpg")}`;
      const { error } = await sb.storage.from(cfg.BUCKET).upload(path, f, { contentType: f.type, cacheControl: "31536000" });
      if (error) { path = null; throw error; }
      const old = qrList()[i]?.image_path;
      await updateSite((v) => { v.payment.support_qr[i].image_path = path; });
      removeFile(old);
      toast("QR saved");
    } catch (err) { removeFile(path); fail(err, "QR not saved: "); }
    return renderQrEdit();
  }
  const key = e.target.dataset.q;
  if (!key) return;
  const val = e.target.value.trim();
  try { await updateSite((v) => { v.payment.support_qr[i][key] = val; }); toast("Saved"); }
  catch (err) { fail(err, "Not saved: "); renderQrEdit(); }
});
$("#qr-edit").addEventListener("click", async (e) => {
  if (!e.target.closest("[data-qr-del]")) return;
  const i = +e.target.closest(".qr-row").dataset.i;
  const q = qrList()[i];
  if (!confirm(`Remove “${q.name || "this QR"}” from your support options?`)) return;
  try {
    await updateSite((v) => v.payment.support_qr.splice(i, 1));
    removeFile(q.image_path);
    renderQrEdit();
    toast("Removed");
  } catch (err) { fail(err); }
});
$("#qr-add").addEventListener("click", async () => {
  try {
    await updateSite((v) => { (v.payment.support_qr ??= []).push({ name: "", note: "", image_path: "" }); });
    renderQrEdit();
    $("#qr-edit .qr-row:last-child input").focus();
  } catch (err) { fail(err); }
});

/* ---------- client proofs ---------- */
const proofs = () => site.proofs?.items || [];
function renderProofsEdit() {
  $("#proofs-title").value = site.proofs?.title || "";
  $("#proofs-intro").value = site.proofs?.intro || "";
  $("#proofs-hint").textContent = proofs().length
    ? `${proofs().length} photo${proofs().length === 1 ? "" : "s"}. Drag to reorder. Everything here saves by itself.`
    : "No proofs yet. The section stays hidden on your site until you add one.";
  $("#proofs-grid").innerHTML = proofs().map((p) => `
    <figure class="proof-edit" data-id="${esc(p.image_path)}">
      <img src="${Rette.publicUrl(p.image_path)}" alt="" loading="lazy" draggable="false" />
      <button type="button" class="lb-btn" data-proof-del aria-label="Delete" title="Delete">✕</button>
      <input value="${esc(p.caption || "")}" placeholder="Caption (optional)" aria-label="Caption" maxlength="120" />
    </figure>`).join("");
}
["title", "intro"].forEach((key) => $(`#proofs-${key}`).addEventListener("change", async (e) => {
  const val = e.target.value.trim();
  try { await updateSite((v) => { (v.proofs ??= {})[key] = val; }); toast("Saved"); } catch (err) { fail(err, "Not saved: "); }
}));
$("#proofs-file").addEventListener("change", async (e) => {
  const files = [...e.target.files].filter((f) => f.type.startsWith("image/"));
  e.target.value = "";
  for (const file of files) {
    const row = progressRow("#proofs-uploads", file.name);
    let path = null;
    try {
      path = await uploadImage(file);
      await updateSite((v) => { ((v.proofs ??= {}).items ??= []).push({ image_path: path, caption: "" }); });
      renderProofsEdit();
      row.done("Added ✓");
    } catch (err) { removeFile(path); row.fail(err.message || "Upload failed"); }
  }
});
$("#proofs-grid").addEventListener("change", async (e) => {
  const id = e.target.closest(".proof-edit").dataset.id;
  const val = e.target.value.trim();
  try {
    await updateSite((v) => { const p = v.proofs.items.find((x) => x.image_path === id); if (p) p.caption = val; });
    toast("Caption saved");
  } catch (err) { fail(err, "Not saved: "); }
});
$("#proofs-grid").addEventListener("click", async (e) => {
  if (!e.target.closest("[data-proof-del]")) return;
  const id = e.target.closest(".proof-edit").dataset.id;
  if (!confirm("Delete this proof photo? This can't be undone.")) return;
  try {
    await updateSite((v) => { v.proofs.items = v.proofs.items.filter((x) => x.image_path !== id); });
    removeFile(id);
    renderProofsEdit();
    toast("Deleted");
  } catch (err) { fail(err); }
});
async function saveProofOrder() {
  const ids = $$("#proofs-grid .proof-edit").map((el) => el.dataset.id);
  try {
    await updateSite((v) => v.proofs.items.sort((a, b) => ids.indexOf(a.image_path) - ids.indexOf(b.image_path)));
    toast("Order saved");
  } catch (err) { fail(err, "Order not saved: "); renderProofsEdit(); }
}

$("#avatar-file").addEventListener("change", async (e) => {
  const f = e.target.files[0];
  e.target.value = "";
  if (!f) return;
  try {
    const old = site.profile.avatar_path;
    const path = await uploadImage(f);
    const value = readSiteForm();
    value.profile.avatar_path = path;
    await saveSite(value);
    removeFile(old);
    applyAvatar();
    toast("Profile picture updated");
  } catch (err) { fail(err); }
});
$("#avatar-reset").addEventListener("click", async () => {
  try {
    const old = site.profile.avatar_path;
    const value = readSiteForm();
    value.profile.avatar_path = "";
    await saveSite(value);
    removeFile(old);
    applyAvatar();
    toast("Using the default picture");
  } catch (err) { fail(err); }
});

/* ---------------- dialogs + sign out ---------------- */
$$("dialog").forEach((d) => {
  const close = () => (d === artModal ? closeArt() : d === svcModal ? closeService() : d.close());
  $$("[data-close]", d).forEach((b) => (b.onclick = close));
  d.addEventListener("click", (e) => { if (e.target === d) close(); });
  d.addEventListener("cancel", (e) => { e.preventDefault(); close(); });
});
$("#sign-out").addEventListener("click", async () => {
  await sb.auth.signOut();
  Rette.closeGate();
  location.href = "index.html";
});
window.addEventListener("beforeunload", (e) => {
  if ($("#site-status").textContent === "Unsaved changes") { e.preventDefault(); e.returnValue = ""; }
});

initGate();
