/* =========================================================
   Art of Rette — on-page editor
   Opens on top of the real site: type the secret phrase anywhere
   (→ "Is that you, rettesu?" → password), or press the pencil button
   once you're signed in. The page stays exactly what visitors see,
   with extra gold buttons. Changes show right away, but visitors
   only get them after "Save page". "Cancel" throws them away.
   Loaded only when needed (see loadEditor in script.js).
   ========================================================= */
(() => {
  const cfg = Rette.cfg;
  const sb = Rette.getSupabase();
  const pending = Rette.pending; // pictures added but not uploaded yet
  const { esc, CAT_LABEL, STATUS_LABEL, FRAMING_LABEL, CATEGORIES } = Rette;
  const MAX_SIDE = 2560;          // uploads are resized to this longest side
  const MAX_UPLOAD_MB = 25;
  const THIS_YEAR = new Date().getFullYear();
  const TAB_LABEL = { commission: "Commission", fanart: "Fanart", oc: "OCs" };
  const IMG_TYPES = "image/png, image/jpeg, image/webp, image/gif";

  let E = null;     // the draft: { arts, services, subcats, site }, database rows as they will be saved
  let ORIG = null;  // the last saved state, to compare with and to go back to
  let saving = "";  // what's happening while saving, or ""
  let leaving = false;

  /* ---------------- small helpers ---------------- */
  const uid = () => (crypto.randomUUID ? crypto.randomUUID()
    : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16)));
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const lines = (text) => text.split("\n").map((l) => l.trim()).filter(Boolean);
  const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const titleFromName = (name) => name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120) || "Untitled";
  const photosIn = (a) => (a.photos?.length > 1 ? a.photos : [{ path: a.image_path, description: "" }]);
  const photosOf = (svcId) => E.arts.filter((a) => a.service_id === svcId).sort((x, y) => x.service_position - y.service_position);
  const subcatName = (id) => E.subcats.find((s) => s.id === id)?.name;
  const src = (path) => Rette.publicUrl(path);
  const ICON = {
    pencil: `<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M4 20l.9-4.3L16.2 4.4a2 2 0 0 1 2.8 0l.6.6a2 2 0 0 1 0 2.8L8.3 19.1 4 20z" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/></svg>`,
    eye: `<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="3" fill="currentColor"/></svg>`,
    eyeOff: `<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z" fill="none" stroke="currentColor" stroke-width="2"/><path d="M4 4l16 16" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>`,
  };

  /* ---------------- the editor's own windows and bar ---------------- */
  document.body.insertAdjacentHTML("beforeend", `
  <div class="ed-bar" id="ed-bar" role="region" aria-label="Editor" hidden>
    <span class="ed-bar-tag">${ICON.pencil}Editing</span>
    <span class="ed-bar-status" id="ed-status" aria-live="polite"></span>
    <span class="ed-bar-actions">
      <button class="btn btn-ghost gloss" type="button" id="ed-cancel" disabled>Cancel</button>
      <button class="btn btn-primary gloss" type="button" id="ed-save" disabled>Save page</button>
    </span>
    <span class="ed-bar-links">
      <button type="button" id="ed-usage" title="How much of your free Supabase space is used">Space used</button>
      <button type="button" id="ed-exit" title="Close the editor (you stay signed in)">Exit</button>
      <button type="button" id="ed-signout" title="Close the editor and sign out">Sign out</button>
    </span>
  </div>
  <div class="toast ed-toast" id="ed-toast" role="status" popover="manual"></div>

  <dialog class="gate-modal" id="ed-gate" aria-label="Editor login">
    <div class="gate-card gloss" id="gate-who">
      <img src="min.png" alt="" class="gate-avatar" />
      <p class="eyebrow">Hidden door found</p>
      <h1 class="gate-title">Is that you,<br />rettesu?</h1>
      <div class="gate-actions">
        <button class="btn btn-primary gloss" id="gate-yes" type="button">Yes, it's me</button>
        <button class="btn btn-ghost gloss" type="button" data-gate-close>No, take me back</button>
      </div>
    </div>
    <form class="gate-card gloss" id="gate-pass" hidden>
      <img src="min.png" alt="" class="gate-avatar" />
      <p class="eyebrow">One more thing</p>
      <h1 class="gate-title sm">Confirm your password</h1>
      <input type="email" autocomplete="username" id="pass-user" hidden />
      <input class="gate-input" type="password" id="pass-input" autocomplete="current-password" placeholder="Password" required />
      <p class="form-error" id="pass-error" role="alert" hidden></p>
      <div class="gate-actions">
        <button class="btn btn-primary gloss" type="submit" id="pass-submit">Unlock editor</button>
        <button class="btn btn-ghost gloss" type="button" data-gate-close>Cancel</button>
      </div>
    </form>
  </dialog>

  <dialog class="modal ed-modal" id="art-modal" aria-labelledby="art-modal-title">
    <form class="inq-form ed-form" id="art-form">
      <div class="modal-head">
        <h2 id="art-modal-title">Edit artwork</h2>
        <button class="lb-btn modal-close" type="button" data-close aria-label="Close">✕</button>
      </div>
      <div class="ed-form-body">
        <div class="ed-preview">
          <img id="art-preview" alt="" />
          <label class="btn btn-ghost gloss ed-replace"><span id="art-replace-label">Replace image</span>
            <input type="file" id="art-replace" accept="${IMG_TYPES}" hidden />
          </label>
          <div class="art-pics" id="art-pics"></div>
          <label class="btn btn-ghost gloss ed-replace">＋ Add pictures to this post
            <input type="file" id="art-add" accept="${IMG_TYPES}" multiple hidden />
          </label>
          <p class="muted small" id="art-pics-hint"></p>
        </div>
        <div class="ed-fields">
          <label>Title<input type="text" id="f-title" required maxlength="120" /></label>
          <div class="row">
            <label>Year<input type="number" id="f-year" min="1900" max="2200" required /></label>
            <label>Category
              <select id="f-cat"><option value="commission">Commission</option><option value="fanart">Fanart</option><option value="oc">OC</option></select>
            </label>
          </div>
          <div class="row">
            <label>Sub-category<select id="f-sub"></select></label>
            <label>Framing
              <select id="f-framing"><option value="">— Not set —</option><option value="headshot">Headshot</option><option value="halfbody">Half body</option><option value="fullbody">Full body</option></select>
            </label>
          </div>
          <div class="row">
            <label>Color style
              <select id="f-tone"><option value="dull">Dull / dark</option><option value="light">Light (own section)</option></select>
            </label>
            <label class="check toggle"><input type="checkbox" id="f-bg" /><span>Has a background</span></label>
          </div>
          <div class="client-box" id="client-box" hidden>
            <div class="row">
              <label>Commissioned by
                <select id="f-client-type"><option value="named">Client name</option><option value="anonymous">Anonymous</option><option value="private">Rather not say</option></select>
              </label>
              <label id="client-name-wrap">Client name<input type="text" id="f-client-name" maxlength="80" placeholder="e.g. @username" /></label>
            </div>
            <p class="muted small" id="client-hint"></p>
          </div>
          <label>Description <small class="muted">(general, for the whole post)</small><textarea id="f-desc" rows="5" maxlength="2000" placeholder="Story, character, tools…"></textarea></label>
          <div class="row">
            <label>Service example for<select id="f-service"></select></label>
            <label class="check toggle"><input type="checkbox" id="f-gallery" /><span>Show on the Artwork page</span></label>
          </div>
          <label>“Commission something like this” button goes to<select id="f-cta"></select></label>
        </div>
      </div>
      <p class="form-error" id="art-error" role="alert" hidden></p>
      <p class="muted small ed-modal-note">You'll see it on the page right away. Visitors see it after you press <b>Save page</b>.</p>
      <div class="modal-actions ed-actions">
        <button class="btn btn-danger gloss" type="button" id="art-delete">Delete post</button>
        <span class="spacer"></span>
        <button class="btn btn-ghost gloss" type="button" data-close>Cancel</button>
        <button class="btn btn-primary gloss" type="submit">Done</button>
      </div>
    </form>
  </dialog>

  <dialog class="modal ed-modal svc-modal" id="svc-modal" aria-labelledby="svc-modal-title">
    <form class="inq-form ed-form" id="svc-form">
      <div class="modal-head">
        <h2 id="svc-modal-title">Edit service</h2>
        <button class="lb-btn modal-close" type="button" data-close aria-label="Close">✕</button>
      </div>
      <div class="svc-form-body">
        <div class="ed-fields">
          <label>Service name<input type="text" id="s-name" required maxlength="80" /></label>
          <div class="row">
            <label>Group label<input type="text" id="s-group" maxlength="40" placeholder="e.g. Dull Colored" /></label>
            <label>Status
              <select id="s-status"><option value="open">Open</option><option value="waitlist">Waitlist</option><option value="closed">Closed</option></select>
            </label>
          </div>
          <div class="row three">
            <label>Price label<input type="text" id="s-prefix" maxlength="12" placeholder="from" /></label>
            <label>Currency<input type="text" id="s-currency" maxlength="4" placeholder="$" /></label>
            <label>Price<input type="number" id="s-price" min="0" step="0.01" /></label>
          </div>
          <label>What's included <small class="muted">(one per line)</small><textarea id="s-includes" rows="5"></textarea></label>
          <label>Notes for clients<textarea id="s-notes" rows="3"></textarea></label>
          <label class="check toggle"><input type="checkbox" id="s-norev" />
            <span><b>Skeb / surprise:</b> no sketch approval, updates or revisions for clients</span></label>
        </div>
        <div class="svc-photos">
          <div class="svc-photos-head"><b>Example photos</b><span class="muted small">Drag to reorder. The first one is the cover.</span></div>
          <div class="svc-photo-grid" id="svc-photo-grid"></div>
          <p class="muted small" id="svc-photo-hint"></p>
          <div class="svc-photo-actions">
            <label class="btn btn-ghost gloss">Upload photos<input type="file" id="svc-upload" accept="${IMG_TYPES}" multiple hidden /></label>
            <button class="btn btn-ghost gloss" type="button" id="svc-pick">Add from gallery</button>
          </div>
        </div>
      </div>
      <p class="form-error" id="svc-error" role="alert" hidden></p>
      <p class="muted small ed-modal-note">You'll see it on the page right away. Visitors see it after you press <b>Save page</b>.</p>
      <div class="modal-actions ed-actions">
        <button class="btn btn-danger gloss" type="button" id="svc-delete">Delete service</button>
        <span class="spacer"></span>
        <button class="btn btn-ghost gloss" type="button" data-close>Cancel</button>
        <button class="btn btn-primary gloss" type="submit">Done</button>
      </div>
    </form>
  </dialog>

  <dialog class="modal how-modal" id="how-modal" aria-labelledby="how-title">
    <div class="inq-form">
      <div class="modal-head"><h2 id="how-title">Post pictures</h2><button class="lb-btn modal-close" type="button" data-close aria-label="Cancel">✕</button></div>
      <div class="how-thumbs" id="how-thumbs"></div>
      <button class="btn btn-primary gloss" type="button" data-how="one">One post (carousel)</button>
      <button class="btn btn-ghost gloss" type="button" data-how="separate">Separate posts</button>
      <p class="muted small">In one post, the first picture is the cover. You can change the order and cover afterwards.</p>
    </div>
  </dialog>

  <dialog class="modal ed-modal" id="feat-modal" aria-labelledby="feat-title">
    <div class="inq-form">
      <div class="modal-head"><h2 id="feat-title">Featured on Home</h2><button class="lb-btn modal-close" type="button" data-close aria-label="Close">✕</button></div>
      <label>How the 3 Home pictures are chosen
        <select id="feat-mode">
          <option value="order">First 3 on the Artwork page</option>
          <option value="pick">I choose them</option>
          <option value="recent">Most recently posted</option>
          <option value="daily">Random, new set every day</option>
        </select>
      </label>
      <p class="muted small" id="feat-hint"></p>
      <div class="feat-thumbs" id="feat-now"></div>
      <p class="muted small" id="feat-count"></p>
      <div class="pick-grid" id="feat-grid"></div>
      <p class="form-error" id="feat-error" role="alert" hidden></p>
      <div class="modal-actions">
        <button class="btn btn-ghost gloss" type="button" data-close>Cancel</button>
        <button class="btn btn-primary gloss" type="button" id="feat-done">Done</button>
      </div>
    </div>
  </dialog>

  <dialog class="modal ed-modal" id="subs-modal" aria-labelledby="subs-title">
    <div class="inq-form">
      <div class="modal-head"><h2 id="subs-title">Sub-categories</h2><button class="lb-btn modal-close" type="button" data-close aria-label="Close">✕</button></div>
      <p class="muted small">Groups inside a tab, e.g. “Minecraft OCs”. They show as collapsible headings on the Artwork page.
        ⠿ drag to reorder · ◉ hide from visitors (with its artworks) · ✕ delete. Put an artwork in one from its ✎ window.</p>
      <div class="subcat-cols" id="subcat-cols"></div>
      <div class="modal-actions"><button class="btn btn-primary gloss" type="button" data-close>Done</button></div>
    </div>
  </dialog>

  <dialog class="modal item-modal" id="item-modal" aria-labelledby="item-title">
    <form class="inq-form" id="item-form" novalidate>
      <div class="modal-head"><h2 id="item-title"></h2><button class="lb-btn modal-close" type="button" data-close aria-label="Close">✕</button></div>
      <div class="ed-fields" id="item-fields"></div>
      <p class="form-error" id="item-error" role="alert" hidden></p>
      <div class="modal-actions">
        <button class="btn btn-ghost gloss" type="button" data-close>Cancel</button>
        <button class="btn btn-primary gloss" type="submit">Done</button>
      </div>
    </form>
  </dialog>

  <dialog class="modal ed-modal" id="pick-modal" aria-labelledby="pick-title">
    <div class="inq-form">
      <div class="modal-head"><h2 id="pick-title">Add from gallery</h2><button class="lb-btn modal-close" type="button" data-close aria-label="Close">✕</button></div>
      <p class="muted small">Pick artworks to use as examples for this service.</p>
      <div class="pick-grid" id="pick-grid"></div>
      <div class="modal-actions">
        <button class="btn btn-ghost gloss" type="button" data-close>Cancel</button>
        <button class="btn btn-primary gloss" type="button" id="pick-add">Add selected</button>
      </div>
    </div>
  </dialog>

  <dialog class="modal usage-modal" id="usage-modal" aria-labelledby="usage-title">
    <div class="inq-form">
      <div class="modal-head"><h2 id="usage-title">Space used</h2><button class="lb-btn modal-close" type="button" data-close aria-label="Close">✕</button></div>
      <p class="muted small">Your free Supabase plan. Checked just now.</p>
      <div id="usage-body"></div>
      <div class="modal-actions">
        <a class="btn btn-ghost gloss" id="usage-dash" target="_blank" rel="noopener">Open Supabase usage ↗</a>
        <button class="btn btn-primary gloss" type="button" data-close>Done</button>
      </div>
    </div>
  </dialog>

  <dialog class="modal confirm-modal" id="confirm-modal" aria-labelledby="confirm-title" aria-describedby="confirm-text">
    <div class="inq-form">
      <div class="confirm-imgs" id="confirm-imgs"></div>
      <h2 id="confirm-title"></h2>
      <p id="confirm-text"></p>
      <p class="confirm-warn" id="confirm-warn" hidden>⚠ This can't be undone after you save.</p>
      <div class="modal-actions">
        <button class="btn btn-ghost gloss" type="button" id="confirm-no">Cancel</button>
        <button class="btn gloss" type="button" id="confirm-yes"></button>
      </div>
    </div>
  </dialog>`);

  /* ---------------- messages ---------------- */
  function say(msg, isError = false) {
    const t = $("#ed-toast");
    t.textContent = msg;
    t.classList.toggle("is-error", isError);
    try { t.hidePopover(); } catch { /* wasn't showing */ }
    try { t.showPopover(); } catch { /* old browser */ } // floats above any open window
    clearTimeout(say.timer);
    say.timer = setTimeout(() => { try { t.hidePopover(); } catch { /* fine */ } }, isError ? 7000 : 4200);
  }
  function fail(err, prefix = "") {
    console.error(err);
    say(prefix + (err?.message || "Something went wrong."), true);
  }
  /** "Are you sure?" window. Resolves to true only if the confirm button is pressed. */
  function ask({ title, text = "", yes = "Delete", no = "Cancel", danger = true, forever = false, imgs = [] }) {
    const d = $("#confirm-modal");
    $("#confirm-title").textContent = title;
    $("#confirm-text").textContent = text; $("#confirm-text").hidden = !text;
    $("#confirm-warn").hidden = !forever;
    $("#confirm-imgs").innerHTML = imgs.slice(0, 5).map((u) => `<img src="${esc(u)}" alt="" />`).join("") + (imgs.length > 5 ? `<b>+${imgs.length - 5}</b>` : "");
    $("#confirm-yes").textContent = yes; $("#confirm-no").textContent = no;
    $("#confirm-yes").className = `btn gloss ${danger ? "btn-danger-solid" : "btn-primary"}`;
    $("#confirm-yes").onclick = () => d.close("yes");
    $("#confirm-no").onclick = () => d.close();
    d.returnValue = "";
    d.showModal();
    $("#confirm-no").focus(); // pressing Enter by accident cancels
    return new Promise((done) => d.addEventListener("close", () => done(d.returnValue === "yes"), { once: true }));
  }
  /** Keeps the usable pictures and says clearly why any others were refused. */
  function usableImages(list, types = ["png", "jpeg", "webp", "gif"]) {
    const bad = [];
    const good = [...list].filter((f) => {
      const why = !types.some((t) => f.type === `image/${t}`) ? `can't be used here (allowed: ${types.map((t) => t.toUpperCase().replace("JPEG", "JPG")).join(", ")})`
        : f.size > MAX_UPLOAD_MB * 1048576 ? `is too big (${(f.size / 1048576).toFixed(0)} MB, the limit is ${MAX_UPLOAD_MB} MB)` : f.size === 0 ? "is empty" : "";
      if (why) bad.push(`“${f.name}” ${why}`);
      return !why;
    });
    if (bad.length) say(bad.slice(0, 3).join(". ") + (bad.length > 3 ? `, and ${bad.length - 3} more.` : "."), true);
    return good;
  }
  /** Keeps a picture in the browser until Save page; returns the name it goes by until then. */
  function stage(file, raw = false) {
    const key = `new/${uid()}`;
    pending.set(key, { file, url: URL.createObjectURL(file), raw });
    return key;
  }

  /* ---------------- where an editable thing lives ----------------
     "t:<key>"          fixed wording (headings, buttons…), saved in site.texts
     "svc:<id>.<field>" a service
     anything else      a path in the site text, e.g. "rules.sections.2.items.0" */
  function target(path) {
    if (path.startsWith("t:")) { E.site.texts ??= {}; return [E.site.texts, path.slice(2)]; }
    let root = E.site;
    if (path.startsWith("svc:")) {
      const [id, ...rest] = path.slice(4).split(".");
      root = E.services.find((s) => s.id === id);
      path = rest.join(".");
    }
    const keys = path.split(".");
    const last = keys.pop();
    return [keys.reduce((o, k) => (o ? (o[k] ??= {}) : o), root), last];
  }
  const setVal = (path, v) => { const [o, k] = target(path); if (o) o[k] = v; };
  const listAt = (path) => { const [o, k] = target(path); return Array.isArray(o[k]) ? o[k] : (o[k] = []); };

  /* ---------------- draft → page ---------------- */
  function applyDraft() {
    E.arts.sort((a, b) => a.position - b.position);
    E.services.sort((a, b) => a.position - b.position);
    E.subcats.sort((a, b) => a.position - b.position);
    DATA.artworks = Rette.byYear(E.arts.map(Rette.fromDbArtwork));
    DATA.subcategories = E.subcats;
    DATA.site = E.site;
    DATA.services = E.services.map((s) => ({
      ...s, includes: s.includes || [],
      photos: DATA.artworks.filter((a) => a.service_id === s.id).sort((x, y) => x.service_position - y.service_position),
    }));
  }
  /** Draws the page again from the draft (keeps your scroll position). */
  function redraw() { applyDraft(); refresh(); touch(); }

  /* ---------------- unsaved changes ---------------- */
  function snapshot() { ORIG = clone(E); }
  function changeCount() {
    if (!E) return 0;
    let n = 0;
    for (const key of ["arts", "services", "subcats"]) {
      const before = new Map(ORIG[key].map((r) => [r.id, JSON.stringify(r)]));
      const now = new Set();
      E[key].forEach((r) => { now.add(r.id); if (before.get(r.id) !== JSON.stringify(r)) n++; });
      before.forEach((_, id) => { if (!now.has(id)) n++; });
    }
    for (const k of new Set([...Object.keys(ORIG.site), ...Object.keys(E.site)])) {
      if (JSON.stringify(ORIG.site[k] ?? null) !== JSON.stringify(E.site[k] ?? null)) n++;
    }
    return n;
  }
  function updateBar() {
    if (!E) return;
    const n = changeCount();
    $("#ed-status").textContent = saving || (n ? `${plural(n, "unsaved change")}` : "Everything is saved");
    $("#ed-save").disabled = $("#ed-cancel").disabled = !n || !!saving;
    $("#ed-bar").classList.toggle("is-dirty", n > 0 && !saving);
  }
  let barTimer;
  function touch() { clearTimeout(barTimer); barTimer = setTimeout(updateBar, 150); }

  /* =========================================================
     OPENING: gate → load → edit mode
     ========================================================= */
  let afterLogin = null;
  function openGate(passwordOnly = false, then = enter) {
    afterLogin = then;
    const avatar = DATA.site.profile.avatar_path;
    $$("#ed-gate .gate-avatar").forEach((img) => (img.src = avatar ? src(avatar) : "min.png"));
    $("#gate-who").hidden = passwordOnly;
    $("#gate-pass").hidden = !passwordOnly;
    $("#pass-error").hidden = true;
    $("#ed-gate").showModal();
    if (passwordOnly) $("#pass-input").focus();
  }
  $("#gate-yes").onclick = () => { $("#gate-who").hidden = true; $("#gate-pass").hidden = false; $("#pass-input").focus(); };
  $$("[data-gate-close]").forEach((b) => (b.onclick = () => $("#ed-gate").close()));
  $("#pass-user").value = cfg.ADMIN_EMAIL;
  $("#gate-pass").addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = $("#pass-submit"), err = $("#pass-error");
    btn.disabled = true; btn.textContent = "Checking…"; err.hidden = true;
    const { error } = await sb.auth.signInWithPassword({ email: cfg.ADMIN_EMAIL, password: $("#pass-input").value });
    btn.disabled = false; btn.textContent = "Unlock editor";
    if (error) {
      err.textContent = /invalid/i.test(error.message) ? "That's not it. Try again." : error.message;
      err.hidden = false;
      const card = $("#gate-pass");
      card.classList.remove("shake"); card.offsetWidth; card.classList.add("shake");
      $("#pass-input").select();
      return;
    }
    $("#pass-input").value = "";
    $("#ed-gate").close();
    afterLogin?.();
  });

  let starting = false;
  async function start() {
    if (E || starting) return;
    if (!sb) return say("The editor isn't connected yet: fill in config.js first.", true);
    starting = true;
    try {
      const { data } = await sb.auth.getSession();
      if (data.session) await enter(); else openGate();
    } finally { starting = false; }
  }

  async function enter() {
    say("Opening the editor…");
    const [a, s, c, sub] = await Promise.all([
      sb.from("artworks").select("*").order("position").order("created_at", { ascending: false }),
      sb.from("services").select("*").order("position"),
      sb.from("site_content").select("value").eq("key", "site").maybeSingle(),
      sb.from("subcategories").select("*").order("position"),
    ]);
    const bad = [a, s, c, sub].find((r) => r.error);
    if (bad) return fail(bad.error, "Couldn't load your content: "); // never edit on top of something that didn't load
    E = {
      arts: a.data,
      services: s.data.map((r) => ({ ...r, includes: r.includes || [] })),
      subcats: sub.data,
      site: Rette.mergeSite(c.data?.value),
    };
    snapshot();
    EDITING = true;
    document.documentElement.classList.add("is-editing");
    sessionStorage.setItem("rette-editing", "1");
    $("#edit-fab").hidden = true;
    $("#ed-bar").hidden = false;
    redraw();
    updateBar();
    say("Welcome back! Click any text to change it. The gold buttons add, edit or remove things. Press Save page when you're done.");
  }

  /* =========================================================
     DECORATING THE PAGE: after every redraw, the editor adds its
     buttons and makes the text editable.
     ========================================================= */
  document.addEventListener("rette:render", () => { if (E) decorate(); });

  function decorate() {
    $$("[data-bind], [data-t], [data-edit]").forEach((el) => {
      if (el.closest("dialog, .ed-ui, .nav-menu")) return;
      editable(el, el.dataset.bind || (el.dataset.t ? "t:" + el.dataset.t : el.dataset.edit));
    });
    $$("[data-list]").forEach(decorateList);
    $$("[data-items]").forEach(decorateItems);
    $$("[data-prop]").forEach(decorateProp);
    decorateArts();
    decorateServices();
    decorateExtras();
  }

  function editable(el, path) {
    if (el.dataset.path === path && el.isContentEditable) return;
    el.dataset.path = path;
    try { el.contentEditable = "plaintext-only"; } catch { el.contentEditable = "true"; } // pasting keeps only the words
    el.classList.add("ed-text");
    el.spellcheck = true;
    el.dataset.ph ||= "Click to type…";
  }

  /* typing: every copy of the same text (e.g. your name) changes together */
  document.addEventListener("input", (e) => {
    const el = e.target.closest?.(".ed-text[data-path]");
    if (!el || !E) return;
    let v = el.textContent.replace(/\s*\n\s*/g, " "); // what you typed (not how it's styled, e.g. in capitals)
    if (!v.trim()) { v = ""; if (el.innerHTML) el.textContent = ""; } // shows the hint again
    setVal(el.dataset.path, v);
    $$(".ed-text[data-path]").forEach((o) => { if (o !== el && o.dataset.path === el.dataset.path) o.textContent = v; });
    touch();
  }, true);
  document.addEventListener("keydown", (e) => {
    if (!E) return;
    const el = e.target.closest?.(".ed-text");
    if (el && (e.key === "Enter" || e.key === "Escape")) { e.preventDefault(); el.blur(); }
    const b = e.target.closest?.("[data-act]");
    if (b && b.getAttribute("role") === "button" && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); act(b); }
  }, true);
  document.addEventListener("focusout", (e) => { // tidy spaces at the ends once you're done typing
    const el = e.target.closest?.(".ed-text[data-path]");
    if (!el || !E) return;
    const v = el.textContent.replace(/\s*\n\s*/g, " ").trim();
    setVal(el.dataset.path, v);
    if (el.textContent !== v) el.textContent = v;
    touch();
  }, true);
  /* clicks on editor buttons, and on text you're editing, don't open links or pop-ups */
  document.addEventListener("click", (e) => {
    if (!E) return;
    const b = e.target.closest("[data-act]");
    if (b && b.closest(".ed-ui, .ed-gallery-tools")) { e.preventDefault(); e.stopPropagation(); act(b); return; }
    if (e.target.closest(".ed-ui") && !e.target.closest("label, input")) { e.preventDefault(); e.stopPropagation(); return; }
    if (e.target.closest(".ed-text")) { e.preventDefault(); e.stopPropagation(); return; }
    if (e.target.closest("[data-items] a[href]")) e.preventDefault(); // social / platform cards stay on the page while editing
  }, true);

  /* ---------- lists of short texts (rules, terms, what's included…) ---------- */
  let sortId = 0;
  /** Drag to reorder the items of a list, by their ⠿ handle. */
  function sortable(box, path) {
    box._path = path;
    if (box._sortable) return;
    const sid = String(++sortId);
    box.dataset.sid = sid;
    box._sortable = new Sortable(box, {
      handle: `[data-grip="${sid}"]`, draggable: "[data-i]", animation: 180, ghostClass: "is-ghost",
      onEnd: (ev) => {
        if (ev.oldIndex === ev.newIndex) return;
        const arr = listAt(box._path);
        const order = $$(":scope > [data-i]", box).map((c) => +c.dataset.i);
        const moved = order.map((i) => arr[i]);
        arr.splice(0, arr.length, ...moved, ...arr.filter((_, i) => !order.includes(i)));
        redraw();
      },
    });
  }
  const grip = (box) => `<span class="ed-grip" data-grip="${box.dataset.sid}" title="Drag to reorder" aria-hidden="true">⠿</span>`;
  function addButton(box, label) {
    const next = box.nextElementSibling;
    if (next?._for === box) return;
    const b = document.createElement("button");
    b.type = "button";
    b.className = "ed-ui ed-add";
    b.dataset.act = "add";
    b.textContent = `＋ ${label}`;
    b._for = box;
    box.after(b);
  }

  function decorateList(box) {
    const path = box.dataset.list;
    sortable(box, path);
    $$(":scope > [data-i]", box).forEach((li) => {
      if (li.dataset.dec) return;
      li.dataset.dec = "1";
      const span = document.createElement("span");
      span.textContent = li.textContent;
      li.textContent = "";
      li.append(span);
      span.dataset.ph = "New point";
      editable(span, `${path}.${li.dataset.i}`);
      li.insertAdjacentHTML("beforeend", `<span class="ed-ui ed-li-tools">${grip(box)}<span class="ed-btn ed-x" role="button" tabindex="0" data-act="del" title="Remove this point">✕</span></span>`);
    });
    addButton(box, "Add point");
  }

  /* ---------- lists of things (socials, terms sections, process steps…) ---------- */
  const shape = (path) => path.replace(/^svc:[^.]+/, "svc").replace(/\.\d+\./g, ".#.");
  const NEW = {
    "profile.stats": { value: "", label: "" },
    "contact.socials": { name: "", handle: "", url: "" },
    "contact.platforms": { name: "", url: "", desc: "" },
    "rules.sections": { title: "", tone: "", intro: "", items: [""], note: "" },
    "payment.method_groups": { label: "", methods: "" },
    "payment.support_qr": { name: "", note: "", image_path: "" },
    "payment.flows": { title: "", note: "", steps: [{ text: "You send your request", pay: false }, { text: "Pay", pay: true }, { text: "You get the final artwork", pay: false }] },
    "payment.flows.#.steps": { text: "", pay: false },
  };
  const ADD_LABEL = {
    "profile.stats": "Add stat", "contact.socials": "Add social link", "contact.platforms": "Add platform",
    "rules.sections": "Add section", "payment.method_groups": "Add group", "payment.support_qr": "Add QR code",
    "payment.flows": "Add process", "payment.flows.#.steps": "Add step",
  };
  const fieldsOf = (box) => (box.dataset.fields || "").split("|").filter(Boolean).map((f) => { const [key, label, type = "text"] = f.split(":"); return { key, label, type }; });
  const TONES = [["", "• Plain list"], ["yes", "✔ Allowed list"], ["no", "✕ Not-allowed list"]];

  function decorateItems(box) {
    const path = box.dataset.items;
    const fields = fieldsOf(box);
    sortable(box, path);
    $$(":scope > [data-i]", box).forEach((item) => {
      if (item.dataset.dec) return;
      item.dataset.dec = "1";
      const i = item.dataset.i;
      const inline = $$("[data-f]", item).filter((f) => f.closest("[data-i]") === item);
      inline.forEach((f) => editable(f, `${path}.${i}.${f.dataset.f}`));
      const obj = listAt(path)[i] || {};
      const extra = box.dataset.extra === "tone"
        ? `<span class="ed-btn ed-wide" role="button" tabindex="0" data-act="tone" title="Change the list style">${(TONES.find(([t]) => t === (obj.tone || "")) || TONES[0])[1]}</span>`
        : box.dataset.extra === "pay"
          ? `<span class="ed-btn ${obj.pay ? "is-on" : ""}" role="button" tabindex="0" data-act="pay" title="${obj.pay ? "Payment step (locked until paid). Click to make it a normal step" : "Click to make this a payment step"}">${obj.pay ? "🔒" : "🔓"}</span>` : "";
      item.insertAdjacentHTML("beforeend", `<span class="ed-ui ed-tools">${grip(box)}${extra}
        ${fields.length ? `<span class="ed-btn" role="button" tabindex="0" data-act="edit" title="Edit">${ICON.pencil}</span>` : ""}
        <span class="ed-btn ed-x" role="button" tabindex="0" data-act="del" title="Remove">✕</span></span>`);
    });
    if (box.dataset.add === "proofs") {
      if (!$(":scope > .ed-new-tile", box)) box.insertAdjacentHTML("beforeend", `<label class="ed-ui ed-new-tile">＋ Add proof photos<input type="file" accept="image/png, image/jpeg, image/webp" multiple hidden data-upload="proofs" /></label>`);
    } else addButton(box, ADD_LABEL[shape(path)] || "Add");
  }

  /* ---------- single settings shown as a button (Ko-fi link, PayPal email) ---------- */
  function decorateProp(el) {
    if (el.nextElementSibling?._for === el) return;
    const b = document.createElement("button");
    b.type = "button";
    b.className = "ed-ui ed-add ed-prop";
    b.dataset.act = "prop";
    b.innerHTML = `${ICON.pencil} ${esc(el.dataset.propLabel)}`;
    b._for = el;
    el.after(b);
  }

  /* ---------- artworks on the page ---------- */
  function decorateArts() {
    $$(".art[data-id]").forEach((fig) => {
      if (fig.dataset.dec) return;
      const row = E.arts.find((a) => a.id === fig.dataset.id);
      if (!row) return;
      fig.dataset.dec = "1";
      const inGallery = !!fig.closest("#gallery");
      fig.insertAdjacentHTML("beforeend", `<span class="ed-ui ed-art-tools">
        ${inGallery ? `<span class="ed-btn ed-art-grip" title="Drag to reorder (within the same year)" aria-hidden="true">⠿</span>` : ""}
        <span class="ed-btn" role="button" tabindex="0" data-act="art-edit" title="Edit this artwork">${ICON.pencil}</span>
        <span class="ed-btn" role="button" tabindex="0" data-act="art-hide" title="${row.show_in_gallery ? "Hide from visitors" : "Show to visitors again"}">${row.show_in_gallery ? ICON.eye : ICON.eyeOff}</span>
        <span class="ed-btn ed-x" role="button" tabindex="0" data-act="art-del" title="Delete this post">✕</span></span>
        ${fig.classList.contains("is-off") ? `<span class="ed-ui ed-off-badge">${row.show_in_gallery ? "Hidden with its sub-category" : "Hidden from visitors"}</span>` : ""}`);
    });
    $$("#gallery .gallery").forEach((grid) => {
      if (grid._sortable) return;
      grid._sortable = new Sortable(grid, {
        handle: ".ed-art-grip", draggable: ".art", animation: 200, ghostClass: "is-ghost",
        onEnd: (ev) => { if (ev.oldIndex !== ev.newIndex) reorderArts(grid, ev.item.dataset.id); },
      });
    });
  }
  /** The posts of one group, in their new order, take the places those posts had. */
  function reorderArts(grid, movedId) {
    const ids = $$(".art[data-id]", grid).map((f) => f.dataset.id);
    const pos = E.arts.map((a) => a.position);
    if (new Set(pos).size !== pos.length) E.arts.forEach((a, k) => (a.position = k + 1)); // make every place unique first
    const rows = ids.map((id) => E.arts.find((a) => a.id === id)).filter(Boolean);
    const slots = rows.map((r) => r.position).sort((a, b) => a - b);
    rows.forEach((r, k) => (r.position = slots[k]));
    const k = ids.indexOf(movedId), me = rows[k];
    const prev = rows[k - 1], next = rows[k + 1];
    if ((prev && (prev.year || 0) < (me.year || 0)) || (next && (next.year || 0) > (me.year || 0))) {
      say(`“${me.title}” is from ${me.year}. Artworks are sorted by year, newest first, so it stays with ${me.year}. Change its year (✎) to move it further.`);
    }
    redraw();
  }

  /* ---------- services on the page ---------- */
  function decorateServices() {
    $$("#services .service[data-id]").forEach((card) => {
      if (card.dataset.dec) return;
      card.dataset.dec = "1";
      card.insertAdjacentHTML("beforeend", `<span class="ed-ui ed-art-tools">
        <span class="ed-btn ed-svc-grip" title="Drag to reorder" aria-hidden="true">⠿</span>
        <span class="ed-btn" role="button" tabindex="0" data-act="svc-edit" title="Edit this service">${ICON.pencil}</span>
        <span class="ed-btn ed-x" role="button" tabindex="0" data-act="svc-del" title="Delete this service">✕</span></span>`);
    });
    const grid = $("#services");
    if (!$(":scope > .ed-new-tile", grid)) grid.insertAdjacentHTML("beforeend", `<button type="button" class="ed-ui ed-new-tile" data-act="svc-new">＋ New service</button>`);
    if (!grid._sortable) {
      grid._sortable = new Sortable(grid, {
        handle: ".ed-svc-grip", draggable: ".service", animation: 200, ghostClass: "is-ghost",
        onEnd: (ev) => {
          if (ev.oldIndex === ev.newIndex) return;
          $$(".service[data-id]", grid).forEach((c, k) => { const s = E.services.find((x) => x.id === c.dataset.id); if (s) s.position = k + 1; });
          redraw();
        },
      });
    }
    $$("#status-list .svc-preview[data-id]").forEach((card) => {
      if (card.dataset.dec) return;
      card.dataset.dec = "1";
      card.insertAdjacentHTML("beforeend", `<span class="ed-ui ed-art-tools"><span class="ed-btn" role="button" tabindex="0" data-act="svc-edit" title="Edit this service">${ICON.pencil}</span></span>`);
    });
    const info = $("#svc .svc-info");
    if (info && !$(".ed-svc-more", info)) {
      info.insertAdjacentHTML("afterbegin", `<button type="button" class="ed-ui ed-add ed-svc-more" data-act="svc-edit-here">${ICON.pencil} Price, status, group &amp; example photos</button>`);
    }
  }

  /* ---------- the rest: gallery tools, featured, viewer ---------- */
  const FEAT_NAME = { order: "first 3 on the Artwork page", pick: "chosen by you", recent: "most recent", daily: "random every day" };
  function decorateExtras() {
    if (!$("#ed-gallery-tools")) {
      $(".art-search").insertAdjacentHTML("afterend", `
        <div class="ed-ui ed-gallery-tools" id="ed-gallery-tools">
          <label class="btn btn-primary gloss">＋ Post new artwork<input type="file" id="ed-post-file" accept="${IMG_TYPES}" multiple hidden /></label>
          <button class="btn btn-ghost gloss" type="button" data-act="subs">Sub-categories</button>
          <span class="muted small">You can also drop pictures anywhere on this page. Drag ⠿ to reorder artworks of the same year; ${ICON.eye} hides one from visitors.</span>
        </div>`);
    }
    if (!$("#ed-feat")) $(".hero").insertAdjacentHTML("beforeend", `<button type="button" class="ed-ui ed-add ed-feat" id="ed-feat" data-act="feat"></button>`);
    $("#ed-feat").innerHTML = `★ Home pictures: ${FEAT_NAME[E.site.featured?.mode || "order"]} · change`;
    if (!$("#lb-edit")) $("#lb-cta").insertAdjacentHTML("afterend", `<button type="button" class="ed-ui ed-add lb-edit" id="lb-edit" data-act="lb-edit">${ICON.pencil} Edit this artwork</button>`);
  }

  /* =========================================================
     WHAT THE GOLD BUTTONS DO
     ========================================================= */
  async function act(b) {
    const kind = b.dataset.act;
    const item = b.closest("[data-i]");
    const box = b._for || item?.parentElement;
    const path = box?._path || box?.dataset?.list || box?.dataset?.items;
    switch (kind) {
      case "add": return addItem(box, path);
      case "del": return delItem(box, path, +item.dataset.i);
      case "edit": return editItem(box, path, +item.dataset.i);
      case "tone": {
        const o = listAt(path)[item.dataset.i];
        o.tone = TONES[(TONES.findIndex(([t]) => t === (o.tone || "")) + 1) % TONES.length][0];
        return redraw();
      }
      case "pay": { const o = listAt(path)[item.dataset.i]; o.pay = !o.pay; return redraw(); }
      case "prop": return editProp(b._for);
      case "art-edit": return openArt(artOf(b));
      case "art-hide": return toggleHidden(artOf(b));
      case "art-del": return deleteArt(artOf(b));
      case "svc-edit": return openService(E.services.find((s) => s.id === b.closest("[data-id]").dataset.id));
      case "svc-edit-here": return openService(E.services.find((s) => s.id === currentRoute().arg));
      case "svc-del": return deleteService(E.services.find((s) => s.id === b.closest("[data-id]").dataset.id));
      case "svc-new": return openService(null);
      case "feat": return openFeatured();
      case "subs": return openSubs();
      case "lb-edit": {
        const row = E.arts.find((a) => a.id === lbList[lbIndex]?.id);
        if (!row) return say("This picture isn't an artwork post. Client proofs are edited on their own page.");
        $("#lightbox").close();
        return openArt(row);
      }
    }
  }
  const artOf = (b) => E.arts.find((a) => a.id === b.closest("[data-id]").dataset.id);

  function focusFirst(prefix) {
    setTimeout(() => {
      const el = $$(".ed-text[data-path]").find((x) => (x.dataset.path === prefix || x.dataset.path.startsWith(prefix + ".")) && x.getClientRects().length);
      if (!el) return;
      el.scrollIntoView({ block: "center", behavior: "smooth" });
      el.focus({ preventScroll: true });
    }, 40);
  }
  function addItem(box, path) {
    const arr = listAt(path);
    if (box.dataset.list !== undefined) {
      arr.push("");
      redraw();
      return focusFirst(`${path}.${arr.length - 1}`);
    }
    arr.push(clone(NEW[shape(path)] || Object.fromEntries(fieldsOf(box).map((f) => [f.key, ""]))));
    redraw();
    const i = arr.length - 1;
    if (fieldsOf(box).length) editItem(box, path, i, true);
    else focusFirst(`${path}.${i}`);
  }
  async function delItem(box, path, i) {
    const arr = listAt(path), o = arr[i];
    const pic = o?.image_path;
    if (pic && !await ask({ title: "Remove this picture?", yes: "Remove", forever: !pic.startsWith("new/"), imgs: [src(pic)],
      text: "It leaves your site when you press Save page. Until then, Cancel brings it back." })) return;
    arr.splice(i, 1);
    redraw();
  }

  /* ---------- small window for one item (a social link, a QR code…) ---------- */
  const isEmail = (x) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x);
  /** A proper web link, adding https:// if it's missing. "" if it can't be one. */
  function webLink(x) {
    try {
      const u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(x) ? x : `https://${x}`);
      return /^https?:$/.test(u.protocol) && u.hostname.includes(".") ? u.href : "";
    } catch { return ""; }
  }
  /** Opens the item window. Resolves to the new values, or null if cancelled. */
  function itemWindow(title, fields, values) {
    const d = $("#item-modal");
    $("#item-title").textContent = title;
    $("#item-error").hidden = true;
    const staged = {};
    $("#item-fields").innerHTML = fields.map((f) => f.type === "qr" ? `
      <div class="qr-row" data-key="${f.key}">
        <span class="qr-thumb">${values[f.key] ? `<img src="${esc(src(values[f.key]))}" alt="" />` : "No QR yet"}</span>
        <div class="qr-fields"><span class="muted small">${esc(f.label)}. It's kept exactly as you upload it, so banking apps can read it.</span>
          <label class="btn btn-ghost gloss">${values[f.key] ? "Replace QR" : "Upload QR"}<input type="file" data-qr-file accept="image/png, image/jpeg, image/webp" hidden /></label></div>
      </div>` : `
      <label>${esc(f.label)}${f.type === "textarea"
        ? `<textarea data-key="${f.key}" rows="3">${esc(values[f.key] || "")}</textarea>`
        : `<input data-key="${f.key}" type="${f.type === "email" ? "email" : "text"}" value="${esc(values[f.key] || "")}" ${f.type === "url" ? 'inputmode="url" placeholder="https://"' : ""} />`}</label>`).join("");
    $$("[data-qr-file]", d).forEach((input) => input.addEventListener("change", () => {
      const [file] = usableImages(input.files, ["png", "jpeg", "webp"]);
      input.value = "";
      if (!file) return;
      const row = input.closest(".qr-row");
      staged[row.dataset.key] = stage(file, true);
      $(".qr-thumb", row).innerHTML = `<img src="${esc(src(staged[row.dataset.key]))}" alt="" />`;
    }));
    d.returnValue = "";
    d.showModal();
    $("input:not([type=file]), textarea", d)?.focus();
    return new Promise((done) => {
      $("#item-form").onsubmit = (e) => {
        e.preventDefault();
        const out = { ...values, ...staged };
        $$("[data-key]:is(input, textarea)", d).forEach((el) => (out[el.dataset.key] = el.value.trim()));
        for (const f of fields) {
          const v = out[f.key];
          const wrong = f.type === "url" && v && !webLink(v) ? `“${v}” doesn't look like a link.`
            : f.type === "email" && v && !isEmail(v) ? `“${v}” doesn't look like an email address.` : "";
          if (wrong) { $("#item-error").textContent = wrong; $("#item-error").hidden = false; return; }
          if (f.type === "url" && v) out[f.key] = webLink(v);
        }
        done(out);
        d.close("done");
      };
      d.addEventListener("close", () => { if (d.returnValue !== "done") done(null); }, { once: true });
    });
  }
  async function editItem(box, path, i, isNew = false) {
    const arr = listAt(path);
    const label = (ADD_LABEL[shape(path)] || "Edit").replace(/^Add /, "");
    const out = await itemWindow(isNew ? `New ${label}` : `Edit ${label}`, fieldsOf(box), arr[i]);
    if (out) Object.assign(arr[i], out);
    else if (isNew) arr.splice(i, 1);
    else return;
    redraw();
  }
  async function editProp(el) {
    const path = el.dataset.prop, key = path.split(".").pop();
    const [o] = target(path);
    const out = await itemWindow(el.dataset.propLabel, [{ key, label: `${el.dataset.propLabel} (leave empty to hide this button)`, type: el.dataset.propType }], { [key]: o[key] || "" });
    if (!out) return;
    o[key] = out[key];
    redraw();
  }

  /* ---------- pictures dropped or chosen on the page ---------- */
  document.addEventListener("change", (e) => {
    if (!E) return;
    if (e.target.matches("[data-upload=proofs]")) { addProofs(e.target.files); e.target.value = ""; }
    if (e.target.id === "ed-post-file") { postFiles(e.target.files); e.target.value = ""; }
  });
  function addProofs(files) {
    const good = usableImages(files, ["png", "jpeg", "webp"]);
    if (!good.length) return;
    E.site.proofs ??= {};
    (E.site.proofs.items ??= []).push(...good.map((f) => ({ image_path: stage(f), caption: "" })));
    redraw();
    say(`${plural(good.length, "proof")} added. Cover private details (names, emails, numbers) before you save.`);
  }
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
  const dropOk = () => E && !document.querySelector("dialog[open]") && ["artwork", "proofs"].includes(currentRoute().route);
  document.addEventListener("dragover", (e) => {
    if (!hasFiles(e) || !dropOk()) return;
    e.preventDefault();
    document.documentElement.classList.add("ed-drop-over");
  });
  document.addEventListener("dragleave", (e) => { if (!e.relatedTarget) document.documentElement.classList.remove("ed-drop-over"); });
  document.addEventListener("drop", (e) => {
    document.documentElement.classList.remove("ed-drop-over");
    if (!hasFiles(e) || !dropOk()) return;
    e.preventDefault();
    if (currentRoute().route === "proofs") addProofs(e.dataTransfer.files);
    else postFiles(e.dataTransfer.files);
  });

  /* =========================================================
     ARTWORKS
     ========================================================= */
  function newArtRow(path, extra = {}) {
    const top = E.arts.length ? Math.min(...E.arts.map((a) => a.position)) - 1 : 0;
    return {
      id: uid(), title: "Untitled", year: THIS_YEAR, description: "", category: "oc", image_path: path, position: top,
      created_at: new Date().toISOString(), service_id: null, service_position: 0, show_in_gallery: true,
      client_type: null, client_name: "", framing: null, has_background: false, subcategory_id: null,
      tone: "dull", cta_service: "auto", photos: [], ...extra,
    };
  }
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
  async function postFiles(fileList) {
    const files = usableImages(fileList);
    if (!files.length) return;
    const how = files.length > 1 ? await askHow(files) : "one";
    if (!how) return;
    const category = CATEGORIES.includes(galleryFilter) ? galleryFilter : "oc"; // the tab you're on
    if (currentRoute().route !== "artwork") location.hash = "#artwork";
    if (how === "one") {
      const keys = files.map((f) => stage(f));
      const row = newArtRow(keys[0], { title: titleFromName(files[0].name), category, photos: keys.length > 1 ? keys.map((path) => ({ path, description: "" })) : [] });
      E.arts.push(row);
      redraw();
      return openArt(row, true);
    }
    files.forEach((f) => E.arts.push(newArtRow(stage(f), { title: titleFromName(f.name), category })));
    redraw();
    say(`${files.length} artworks added at the top. Use ✎ on each one to add its details, then press Save page.`);
  }

  async function toggleHidden(row) {
    if (row.show_in_gallery && !await ask({ title: `Hide “${row.title}” from visitors?`, yes: "Hide it", no: "Keep it visible", danger: false, imgs: [src(row.image_path)],
      text: "It disappears from the gallery and Home for visitors once you save. Nothing is deleted, it stays here (dimmed) so you can show it again, and it can still be a service example." })) return;
    row.show_in_gallery = !row.show_in_gallery;
    redraw();
  }
  async function deleteArt(row) {
    const n = photosIn(row).length, svc = E.services.find((s) => s.id === row.service_id);
    if (!await ask({ title: `Delete “${row.title}”?`, yes: n > 1 ? `Delete all ${n} pictures` : "Delete post", forever: true, imgs: photosIn(row).map((p) => src(p.path)),
      text: `${n > 1 ? `This whole album of ${n} pictures` : "This artwork"} is removed from your site and storage when you press Save page.${svc ? ` It's also an example for ${svc.name}.` : ""} To only hide it, use the eye button instead.` })) return false;
    E.arts = E.arts.filter((a) => a.id !== row.id);
    redraw();
    return true;
  }

  /* ---------------- artwork window ---------------- */
  const artModal = $("#art-modal");
  let editingArt = null, artIsNew = false;
  let pics = []; // pictures of the post being edited, cover first: { key, path, description, o }
  let artSnap = "";

  function syncClientBox() {
    $("#client-box").hidden = $("#f-cat").value !== "commission";
    const type = $("#f-client-type").value;
    $("#client-name-wrap").hidden = type !== "named";
    $("#client-hint").textContent = { named: "Shown as “Commissioned by …” on the artwork.", anonymous: "Shown as “Commissioned by Anonymous”.", private: "Nothing about the client is shown." }[type];
  }
  function fillSubOptions(category, selected = "") {
    const list = E.subcats.filter((s) => s.category === category);
    $("#f-sub").innerHTML = `<option value="">${list.length ? "— None —" : "— None yet (Sub-categories button on the Artwork page) —"}</option>` +
      list.map((s) => `<option value="${s.id}">${esc(s.name)}${s.hidden ? " (hidden)" : ""}</option>`).join("");
    $("#f-sub").value = list.some((s) => s.id === selected) ? selected : "";
  }
  $("#f-cat").addEventListener("change", () => { syncClientBox(); fillSubOptions($("#f-cat").value, $("#f-sub").value); renderPics(); });
  $("#f-client-type").addEventListener("change", syncClientBox);
  function fillCtaOptions(selected) {
    const example = E.services.find((s) => s.id === $("#f-service").value);
    $("#f-cta").innerHTML = `<option value="auto">Automatic: ${esc(example ? example.name : "no button (not linked to a service)")}</option>` +
      E.services.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join("") + `<option value="none">Don't show the button</option>`;
    $("#f-cta").value = selected;
    if (!$("#f-cta").value) $("#f-cta").value = "auto"; // that service was deleted
  }
  $("#f-service").addEventListener("change", () => fillCtaOptions($("#f-cta").value));

  function openArt(item, isNew = false) {
    if (!item) return;
    editingArt = item; artIsNew = isNew;
    pics = photosIn(item).map((p) => ({ key: uid(), path: p.path, description: p.description || "", o: ownDetails(p) }));
    $("#art-modal-title").textContent = isNew ? "New post: add details" : "Edit artwork";
    $("#art-delete").hidden = isNew;
    renderPics();
    $("#f-title").value = item.title;
    $("#f-year").value = item.year ?? THIS_YEAR;
    $("#f-cat").value = item.category;
    $("#f-client-type").value = item.client_type || "named";
    $("#f-client-name").value = item.client_name || "";
    $("#f-desc").value = item.description || "";
    $("#f-service").innerHTML = `<option value="">— Not a service example —</option>` + E.services.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join("");
    $("#f-service").value = item.service_id || "";
    $("#f-gallery").checked = item.show_in_gallery !== false;
    fillSubOptions(item.category, item.subcategory_id || "");
    $("#f-framing").value = item.framing || "";
    $("#f-bg").checked = !!item.has_background;
    $("#f-tone").value = item.tone === "light" ? "light" : "dull";
    fillCtaOptions(item.cta_service || "auto");
    $("#art-error").hidden = true;
    syncClientBox();
    artModal.showModal();
    artSnap = artState();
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
    const o = p.o, cat = picCat(o), other = o.cat && o.cat !== $("#f-cat").value;
    const sel = (k, label, opts) => `<label>${label}<select data-o="${k}">${opts.map(([v, t]) => `<option value="${v}" ${o[k] === v ? "selected" : ""}>${esc(t)}</option>`).join("")}</select></label>`;
    return `<details class="pic-details" ${p.open ? "open" : ""}><summary>${esc(detailsLabel(o))}</summary>
      <div class="pic-details-grid">
        ${sel("cat", "Type", [["", "Same as post"], ["commission", "Commission"], ["fanart", "Fanart"], ["oc", "OC"]])}
        ${sel("framing", "Framing", [["", "Same as post"], ["headshot", "Headshot"], ["halfbody", "Half body"], ["fullbody", "Full body"]])}
        ${sel("sub", "Sub-category", [["same", other ? "None" : "Same as post"], ...(other ? [] : [["", "None"]]), ...E.subcats.filter((s) => s.category === cat).map((s) => [s.id, s.name])])}
        ${sel("bg", "Background", [["", "Same as post"], ["yes", "With background"], ["no", "No background"]])}
        ${cat === "commission" ? sel("ct", "Commissioned by", [["", other ? "Not shown" : "Same as post"], ["named", "Client name"], ["anonymous", "Anonymous"], ["private", "Rather not say"]]) : ""}
        ${cat === "commission" && o.ct === "named" ? `<label>Client name<input data-o="cn" maxlength="80" value="${esc(o.cn)}" placeholder="e.g. @username" /></label>` : ""}
      </div></details>`;
  }
  function renderPics() {
    $("#art-preview").src = src(pics[0].path);
    $("#art-replace-label").textContent = pics.length > 1 ? "Replace cover" : "Replace image";
    $("#art-pics").innerHTML = pics.length < 2 ? "" : pics.map((p, i) => `
      <div class="art-pic" data-key="${p.key}" title="Drag to reorder">
        <img src="${esc(src(p.path))}" alt="Picture ${i + 1}" draggable="false" />
        <textarea data-pic-desc rows="2" maxlength="500" placeholder="Description of this picture (optional)" aria-label="Description of picture ${i + 1}">${esc(p.description)}</textarea>
        ${i === 0 ? `<span class="art-pic-cover">Cover</span>` : `<button type="button" class="lb-btn pic-star" data-pic-cover aria-label="Make cover" title="Make cover">★</button>`}
        <button type="button" class="lb-btn pic-del" data-pic-del aria-label="Remove picture" title="Remove picture">✕</button>
        ${detailsHtml(p)}
      </div>`).join("");
    $("#art-pics-hint").textContent = pics.length > 1 ? `${pics.length} pictures. Drag to reorder, ★ makes it the cover. Open a picture's details to give it its own type, framing and so on.` : "";
  }
  const newPic = (file, description = "", o = ownDetails()) => ({ key: uid(), path: stage(file), description, o });
  $("#art-add").addEventListener("change", (e) => {
    pics.push(...usableImages(e.target.files).map((f) => newPic(f)));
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
  $("#art-pics").addEventListener("click", async (e) => {
    const i = pics.findIndex((p) => p.key === e.target.closest(".art-pic")?.dataset.key);
    if (i < 0) return;
    if (e.target.closest("[data-pic-cover]")) pics.unshift(...pics.splice(i, 1));
    else if (e.target.closest("[data-pic-del]")) {
      const p = pics[i];
      if (!p.path.startsWith("new/") && !await ask({ title: "Remove this picture from the post?", yes: "Remove", imgs: [src(p.path)],
        text: "It's deleted for good when you press Save page. Until then you can still cancel." })) return;
      pics.splice(i, 1);
    } else return;
    renderPics();
  });
  $("#art-replace").addEventListener("change", async (e) => {
    const [f] = usableImages(e.target.files);
    e.target.value = "";
    if (!f) return;
    if (!pics[0].path.startsWith("new/") && !await ask({ title: pics.length > 1 ? "Replace the cover?" : "Replace this image?", yes: "Replace", imgs: [src(pics[0].path)],
      text: "The current picture is deleted for good when you press Save page. Until then you can still cancel." })) return;
    pics[0] = newPic(f, pics[0].description, pics[0].o);
    renderPics();
  });
  new Sortable($("#art-pics"), {
    animation: 220, filter: "button, textarea, details", preventOnFilter: false, ghostClass: "is-ghost", delay: 150, delayOnTouchOnly: true,
    onEnd: () => {
      const keys = $$("#art-pics .art-pic").map((el) => el.dataset.key);
      pics.sort((x, y) => keys.indexOf(x.key) - keys.indexOf(y.key));
      renderPics();
    },
  });

  const formState = (form, skip) => JSON.stringify($$("input:not([type=file]), select, textarea", form).filter((el) => !skip || !el.closest(skip)).map((el) => (el.type === "checkbox" ? el.checked : el.value)));
  const artState = () => formState($("#art-form"), "#art-pics") + JSON.stringify(pics.map((p) => [p.key, p.path, p.description, p.o]));
  const askDiscard = () => ask({ title: "Close without keeping these changes?", text: "What you changed in this window will be lost.", yes: "Discard", no: "Keep editing" });
  function closeArt() {
    artModal.close();
    if (artIsNew) { E.arts = E.arts.filter((a) => a !== editingArt); redraw(); } // cancelled: never posted
    editingArt = null; artIsNew = false; pics = [];
  }
  async function tryCloseArt() { if (!artModal.open) return; if (artState() === artSnap || await askDiscard()) closeArt(); }

  $("#art-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const err = $("#art-error");
    err.hidden = true;
    const isCommission = $("#f-cat").value === "commission";
    const problem = (sel, msg) => { err.textContent = msg; err.hidden = false; $(sel).focus(); err.scrollIntoView({ block: "nearest" }); };
    const yr = Number($("#f-year").value);
    if (!$("#f-title").value.trim()) return problem("#f-title", "Please add a title.");
    if (!Number.isInteger(yr) || yr < 1900 || yr > THIS_YEAR + 1) return problem("#f-year", `The year should be between 1900 and ${THIS_YEAR + 1}.`);
    const noName = isCommission && $("#f-client-type").value === "named" && !$("#f-client-name").value.trim();
    if (noName && !await ask({ title: "Keep it without a client name?", danger: false, yes: "Yes, keep it", no: "Add a name",
      text: "“Client name” is selected but empty, so no client will be shown. You can also choose Anonymous or Rather not say." })) return $("#f-client-name").focus();
    if (editingArt.show_in_gallery !== false && !$("#f-gallery").checked && !await ask({ title: "Hide from the Artwork page?", yes: "Hide it", no: "Keep it visible", danger: false,
      text: "Visitors won't find it in the gallery or on Home. Nothing is deleted, and it can still show as a service example.", imgs: [src(pics[0].path)] })) return;
    const row = editingArt;
    const serviceId = $("#f-service").value || null;
    if (serviceId && serviceId !== row.service_id) row.service_position = photosOf(serviceId).length + 1;
    Object.assign(row, {
      title: $("#f-title").value.trim(),
      year: yr,
      category: $("#f-cat").value,
      description: $("#f-desc").value.trim(),
      client_type: isCommission ? $("#f-client-type").value : null,
      client_name: isCommission && $("#f-client-type").value === "named" ? $("#f-client-name").value.trim() : "",
      service_id: serviceId,
      show_in_gallery: $("#f-gallery").checked,
      subcategory_id: $("#f-sub").value || null,
      framing: $("#f-framing").value || null,
      has_background: $("#f-bg").checked,
      tone: $("#f-tone").value,
      cta_service: $("#f-cta").value,
      image_path: pics[0].path,
      photos: pics.length > 1 ? pics.map((p) => ({ path: p.path, description: p.description.trim(), ...detailsToSave(p.o) })) : [],
    });
    artIsNew = false;
    closeArt();
    redraw();
    if (svcModal.open) refreshSvcPhotos();
    say("Done. Visitors see it after you press Save page.");
  });
  $("#art-delete").addEventListener("click", async () => {
    if (await deleteArt(editingArt)) { closeArt(); if (svcModal.open) refreshSvcPhotos(); }
  });

  /* =========================================================
     SERVICES
     ========================================================= */
  const svcModal = $("#svc-modal");
  let editingSvc = null, svcIsNew = false, svcSnap = "", svcArtsBefore = "";
  const svcState = () => formState($("#svc-form")) + JSON.stringify(E.arts.map((a) => [a.id, a.service_id, a.service_position]));

  function openService(s) {
    svcIsNew = !s;
    editingSvc = s || {
      id: uid(), name: "", group_label: "", status: "open", price: null, price_prefix: "from", currency: "$", includes: [], notes: "",
      no_revisions: false, position: E.services.length ? Math.max(...E.services.map((x) => x.position)) + 1 : 1, created_at: new Date().toISOString(),
    };
    svcArtsBefore = JSON.stringify(E.arts); // Cancel puts the example photos back too
    $("#svc-modal-title").textContent = svcIsNew ? "New service" : "Edit service";
    $("#s-name").value = editingSvc.name;
    $("#s-group").value = editingSvc.group_label || "";
    $("#s-status").value = editingSvc.status || "open";
    $("#s-prefix").value = editingSvc.price_prefix ?? "";
    $("#s-currency").value = editingSvc.currency || "$";
    $("#s-price").value = editingSvc.price ?? "";
    $("#s-includes").value = (editingSvc.includes || []).join("\n");
    $("#s-notes").value = editingSvc.notes || "";
    $("#s-norev").checked = !!editingSvc.no_revisions;
    $("#svc-delete").hidden = svcIsNew;
    $("#svc-error").hidden = true;
    refreshSvcPhotos();
    svcModal.showModal();
    svcSnap = svcState();
    if (svcIsNew) $("#s-name").focus();
  }
  function refreshSvcPhotos() {
    if (!editingSvc) return;
    const photos = photosOf(editingSvc.id);
    $("#svc-photo-grid").innerHTML = photos.map((p, i) => `
      <figure class="svc-photo" data-id="${p.id}" title="Click to edit · drag to reorder">
        <img src="${esc(src(p.image_path))}" alt="" draggable="false" />
        ${i === 0 ? `<span class="ed-featured">Cover</span>` : ""}
        <figcaption>${esc(p.title)}${p.description ? `<small>${esc(p.description)}</small>` : ""}</figcaption>
        <button type="button" class="lb-btn svc-unlink" data-unlink="${p.id}" aria-label="Remove from this service" title="Remove from this service">✕</button>
      </figure>`).join("");
    $("#svc-photo-hint").textContent = photos.length ? "Click a photo to edit its title or description." : "No photos yet. Upload new ones or pick from your gallery.";
  }
  function closeService() {
    svcModal.close();
    editingSvc = null;
  }
  async function tryCloseService() {
    if (!svcModal.open) return;
    if (svcState() !== svcSnap && !await askDiscard()) return;
    if (JSON.stringify(E.arts) !== svcArtsBefore) { E.arts = JSON.parse(svcArtsBefore); redraw(); }
    closeService();
  }
  $("#svc-photo-grid").addEventListener("click", async (e) => {
    const unlink = e.target.closest("[data-unlink]");
    if (unlink) {
      e.stopPropagation();
      const art = E.arts.find((a) => a.id === unlink.dataset.unlink);
      if (!await ask({ title: "Remove this photo from the service?", yes: "Remove", danger: false, imgs: [src(art.image_path)],
        text: `“${art.title}” stays in your gallery. It just won't be an example for ${editingSvc.name || "this service"} anymore.` })) return;
      art.service_id = null;
      refreshSvcPhotos(); redraw();
      return;
    }
    const fig = e.target.closest(".svc-photo");
    if (fig) openArt(E.arts.find((a) => a.id === fig.dataset.id));
  });
  new Sortable($("#svc-photo-grid"), {
    animation: 220, ghostClass: "is-ghost", delay: 150, delayOnTouchOnly: true,
    onEnd: (ev) => {
      if (ev.oldIndex === ev.newIndex) return;
      $$("#svc-photo-grid .svc-photo").forEach((el, i) => { const a = E.arts.find((x) => x.id === el.dataset.id); if (a) a.service_position = i + 1; });
      refreshSvcPhotos(); redraw();
    },
  });
  $("#svc-upload").addEventListener("change", (e) => {
    const files = usableImages(e.target.files);
    e.target.value = "";
    let pos = photosOf(editingSvc.id).length;
    files.forEach((f) => E.arts.push(newArtRow(stage(f), { title: titleFromName(f.name), category: "commission", service_id: editingSvc.id, service_position: ++pos })));
    refreshSvcPhotos(); redraw();
    if (files.length) say(`${plural(files.length, "photo")} added. They also show in your gallery as commissions; open one to change its details.`);
  });
  $("#svc-pick").addEventListener("click", () => {
    const options = Rette.byYear(E.arts).filter((a) => a.service_id !== editingSvc.id);
    $("#pick-grid").innerHTML = options.map((a) => `
      <label class="pick-item">
        <input type="checkbox" value="${a.id}" />
        <img src="${esc(src(a.image_path))}" alt="" loading="lazy" />
        <span>${esc(a.title)}${a.service_id ? `<small>in ${esc(E.services.find((s) => s.id === a.service_id)?.name || "another service")}</small>` : ""}</span>
      </label>`).join("") || `<p class="muted">Every artwork is already in this service.</p>`;
    $("#pick-modal").showModal();
  });
  $("#pick-add").addEventListener("click", () => {
    const ids = $$("#pick-grid input:checked").map((i) => i.value);
    let pos = photosOf(editingSvc.id).length;
    ids.forEach((id) => Object.assign(E.arts.find((a) => a.id === id), { service_id: editingSvc.id, service_position: ++pos }));
    $("#pick-modal").close();
    refreshSvcPhotos(); redraw();
  });
  $("#svc-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const err = $("#svc-error");
    err.hidden = true;
    const priceRaw = $("#s-price").value;
    const problem = (sel, msg) => { err.textContent = msg; err.hidden = false; $(sel).focus(); };
    if (!$("#s-name").value.trim()) return problem("#s-name", "Please give the service a name.");
    if (priceRaw !== "" && !(Number(priceRaw) >= 0)) return problem("#s-price", "The price can't be negative.");
    if (priceRaw === "" && !await ask({ title: "No price?", text: "Clients won't see any price for this service.", danger: false, yes: "Keep it without a price", no: "Add a price" })) return $("#s-price").focus();
    if (!svcIsNew && editingSvc.status !== "closed" && $("#s-status").value === "closed" && !await ask({ title: `Close “${editingSvc.name}”?`, yes: "Close service", danger: false,
      text: "Clients won't be able to send inquiries for it until you reopen it." })) return;
    Object.assign(editingSvc, {
      name: $("#s-name").value.trim(),
      group_label: $("#s-group").value.trim(),
      status: $("#s-status").value,
      price_prefix: $("#s-prefix").value.trim(),
      currency: $("#s-currency").value.trim() || "$",
      price: priceRaw === "" ? null : Number(priceRaw),
      includes: lines($("#s-includes").value),
      notes: $("#s-notes").value.trim(),
      no_revisions: $("#s-norev").checked,
    });
    if (svcIsNew) E.services.push(editingSvc);
    const id = editingSvc.id;
    closeService();
    redraw();
    if (svcIsNew) location.hash = `#service/${id}`;
    say("Done. Visitors see it after you press Save page.");
  });
  async function deleteService(svc) {
    if (!svc) return false;
    const ex = photosOf(svc.id);
    if (!await ask({ title: `Delete the service “${svc.name}”?`, yes: "Delete service", forever: true, imgs: ex.map((p) => src(p.image_path)),
      text: `Its page, price and details are removed from your site when you press Save page.${ex.length ? ` Its ${plural(ex.length, "example photo")} ${ex.length === 1 ? "stays" : "stay"} in your gallery.` : ""} To only pause it, set its status to Closed instead.` })) return false;
    E.arts.forEach((a) => {
      if (a.service_id === svc.id) a.service_id = null;
      if (a.cta_service === svc.id) a.cta_service = "auto";
    });
    E.services = E.services.filter((s) => s.id !== svc.id);
    if (currentRoute().arg === svc.id) location.hash = "#commission";
    redraw();
    return true;
  }
  $("#svc-delete").addEventListener("click", async () => {
    const svc = editingSvc;
    if (await deleteService(svc)) { svcArtsBefore = JSON.stringify(E.arts); closeService(); }
  });

  /* =========================================================
     FEATURED ON HOME
     ========================================================= */
  let featSel = [];
  const visibleArts = () => galleryArts();
  function openFeatured() {
    const cfgNow = E.site.featured || { mode: "order", ids: [] };
    featSel = (cfgNow.ids || []).filter((id) => visibleArts().some((a) => a.id === id));
    $("#feat-mode").value = cfgNow.mode || "order";
    $("#feat-grid").innerHTML = visibleArts().map((a) => `
      <label class="pick-item" data-id="${a.id}"><input type="checkbox" value="${a.id}" />
        <img src="${esc(a.url)}" alt="" loading="lazy" /><span>${esc(a.title)}</span><b class="feat-n"></b></label>`).join("");
    $("#feat-error").hidden = true;
    syncFeatured();
    $("#feat-modal").showModal();
  }
  function syncFeatured() {
    const mode = $("#feat-mode").value, picking = mode === "pick";
    $("#feat-hint").textContent = {
      order: "The first 3 dull artworks on your Artwork page (newest year first). In light mode, light ones first.",
      pick: "The artworks you choose, in the order you choose them.",
      recent: "The 3 newest posts. Dull ones come first (light ones in light mode).",
      daily: "3 random artworks, the same for everyone, changing at midnight (Philippine time).",
    }[mode];
    $("#feat-grid").hidden = $("#feat-count").hidden = !picking;
    $("#feat-now").hidden = picking;
    $("#feat-now").innerHTML = picking ? "" : `<span class="muted small">Today:</span>` +
      Rette.pickFeatured(visibleArts(), { mode, ids: featSel }, firstTone()).map((a) => `<img src="${esc(a.url)}" alt="${esc(a.title)}" title="${esc(a.title)}" />`).join("");
    $$("#feat-grid .pick-item").forEach((el) => {
      const i = featSel.indexOf(el.dataset.id);
      $("input", el).checked = i >= 0;
      $(".feat-n", el).textContent = i >= 0 ? i + 1 : "";
    });
    $("#feat-count").textContent = `Choose 3. The numbers are their spots on Home: 1 left, 2 right, 3 front. ${featSel.length} of 3 chosen.`;
  }
  $("#feat-mode").addEventListener("change", syncFeatured);
  $("#feat-grid").addEventListener("change", (e) => {
    const id = e.target.value;
    $("#feat-error").hidden = true;
    if (!e.target.checked) featSel = featSel.filter((x) => x !== id);
    else if (featSel.length < 3) featSel.push(id);
    else { $("#feat-error").textContent = "You can only feature 3. Unselect one first."; $("#feat-error").hidden = false; }
    syncFeatured();
  });
  $("#feat-done").addEventListener("click", () => {
    const mode = $("#feat-mode").value;
    if (mode === "pick" && featSel.length !== 3 && visibleArts().length >= 3) {
      $("#feat-error").textContent = `Please choose 3 artworks (${featSel.length} chosen).`; $("#feat-error").hidden = false;
      return;
    }
    E.site.featured = { mode, ids: mode === "pick" ? featSel : E.site.featured?.ids || [] };
    $("#feat-modal").close();
    redraw();
  });

  /* =========================================================
     SUB-CATEGORIES
     ========================================================= */
  const inSub = (id) => E.arts.filter((a) => a.subcategory_id === id || photosIn(a).some((p) => p.subcategory_id === id));
  function openSubs() { renderSubcats(); $("#subs-modal").showModal(); }
  function renderSubcats() {
    $("#subcat-cols").innerHTML = CATEGORIES.map((cat) => `
      <div class="subcat-col">
        <h3>${TAB_LABEL[cat]}</h3>
        <ul class="subcat-list" data-cat="${cat}">${E.subcats.filter((s) => s.category === cat).map((s) => `
          <li data-id="${s.id}" class="${s.hidden ? "is-off" : ""}">
            <span class="ed-handle-sm" title="Drag to reorder">⠿</span>
            <input value="${esc(s.name)}" data-rename aria-label="Sub-category name" maxlength="60" />
            <small>${inSub(s.id).length}</small>
            <button type="button" class="lb-btn eye" data-toggle-sub aria-pressed="${!s.hidden}"
              title="${s.hidden ? "Hidden from visitors. Click to show" : "Shown to visitors. Click to hide"}">${s.hidden ? "◌" : "◉"}</button>
            <button type="button" class="lb-btn" data-del-sub aria-label="Delete ${esc(s.name)}">✕</button>
          </li>`).join("")}</ul>
        <form class="subcat-add" data-cat="${cat}">
          <input placeholder="New ${TAB_LABEL[cat]} sub-category" maxlength="60" required />
          <button class="btn btn-ghost gloss" type="submit">Add</button>
        </form>
      </div>`).join("");
    $$("#subcat-cols .subcat-list").forEach((ul) => new Sortable(ul, {
      handle: ".ed-handle-sm", animation: 180, ghostClass: "is-ghost",
      onEnd: (ev) => {
        if (ev.oldIndex === ev.newIndex) return;
        $$("li", ul).forEach((li, i) => { const s = E.subcats.find((x) => x.id === li.dataset.id); if (s) s.position = i + 1; });
        redraw();
      },
    }));
  }
  $("#subcat-cols").addEventListener("submit", (e) => {
    e.preventDefault();
    const form = e.target.closest(".subcat-add"), input = $("input", form);
    const name = input.value.trim(), cat = form.dataset.cat;
    if (!name) return;
    if (E.subcats.some((s) => s.category === cat && s.name.toLowerCase() === name.toLowerCase())) return say(`${TAB_LABEL[cat]} already has a sub-category called “${name}”.`, true);
    const position = Math.max(0, ...E.subcats.filter((s) => s.category === cat).map((s) => s.position)) + 1;
    E.subcats.push({ id: uid(), category: cat, name, position, created_at: new Date().toISOString(), hidden: false });
    renderSubcats(); redraw();
    $(`.subcat-add[data-cat="${cat}"] input`).focus();
  });
  $("#subcat-cols").addEventListener("change", (e) => {
    if (!e.target.matches("[data-rename]")) return;
    const s = E.subcats.find((x) => x.id === e.target.closest("li").dataset.id);
    const name = e.target.value.trim();
    if (!name) { e.target.value = s.name; return; }
    s.name = name;
    redraw();
  });
  $("#subcat-cols").addEventListener("click", async (e) => {
    const li = e.target.closest("li");
    const s = li && E.subcats.find((x) => x.id === li.dataset.id);
    if (!s) return;
    if (e.target.closest("[data-toggle-sub]")) {
      const inside = inSub(s.id);
      if (!s.hidden && inside.length && !await ask({ title: `Hide “${s.name}”?`, yes: "Hide it", danger: false, imgs: inside.map((a) => src(a.image_path)),
        text: `${plural(inside.length, "artwork")} in it will disappear for visitors until you show it again. Nothing is deleted.` })) return;
      s.hidden = !s.hidden;
      renderSubcats(); redraw();
      return;
    }
    if (!e.target.closest("[data-del-sub]")) return;
    const used = inSub(s.id).length;
    if (!await ask({ title: `Delete the sub-category “${s.name}”?`, yes: "Delete sub-category", forever: true,
      text: `${used ? `Its ${plural(used, "artwork")} stay on your site, just no longer grouped under it.` : "It has no artworks."}${s.hidden && used ? " Since it's hidden now, they will become visible." : ""}` })) return;
    E.subcats = E.subcats.filter((x) => x.id !== s.id);
    E.arts.forEach((a) => {
      if (a.subcategory_id === s.id) a.subcategory_id = null;
      (a.photos || []).forEach((p) => { if (p.subcategory_id === s.id) delete p.subcategory_id; });
    });
    renderSubcats(); redraw();
  });

  /* =========================================================
     SAVE PAGE / CANCEL / EXIT
     ========================================================= */
  /** Checks the site text before saving, fixing links that only miss https://. Returns what's wrong, or "". */
  function checkSite(v) {
    if (!v.profile.name?.trim()) return "Your name can't be empty.";
    if (!isEmail(v.contact.email || "")) return "Please enter a valid contact email (Contact page). Inquiries are sent there.";
    if (v.payment.paypal_email && !isEmail(v.payment.paypal_email)) return "The PayPal email doesn't look right.";
    for (const [list, what] of [[v.contact.socials, "Social media"], [v.contact.platforms, "Commission platforms"]]) {
      for (const r of list || []) {
        if (!r.name && !r.url) continue;
        if (!r.name) return `${what}: one link has no name.`;
        if (!r.url) return `${what}: “${r.name}” has no link.`;
        if (!webLink(r.url)) return `${what}: the link for “${r.name}” doesn't look right.`;
        r.url = webLink(r.url);
      }
    }
    if (v.payment.support_url) {
      if (!webLink(v.payment.support_url)) return "The Ko-fi link doesn't look right.";
      v.payment.support_url = webLink(v.payment.support_url);
    }
    return "";
  }
  /** Leaves out list items you added but left empty. */
  function tidy(site) {
    const strings = (a) => (Array.isArray(a) ? a.map((x) => (typeof x === "string" ? x.trim() : x)).filter((x) => x !== "") : []);
    site.rules.can = strings(site.rules.can); site.rules.try = strings(site.rules.try); site.rules.cannot = strings(site.rules.cannot);
    site.rules.general = strings(site.rules.general); site.payment.terms = strings(site.payment.terms);
    (site.rules.sections || []).forEach((s) => (s.items = strings(s.items)));
    site.rules.sections = (site.rules.sections || []).filter((s) => s.title || s.intro || s.items.length || s.note);
    site.profile.stats = (site.profile.stats || []).filter((s) => s.value || s.label);
    site.contact.socials = (site.contact.socials || []).filter((s) => s.name || s.url);
    site.contact.platforms = (site.contact.platforms || []).filter((s) => s.name || s.url);
    site.payment.method_groups = (site.payment.method_groups || []).filter((g) => g.label || g.methods);
    (site.payment.flows || []).forEach((f) => (f.steps = (f.steps || []).filter((s) => s.text?.trim())));
    site.payment.flows = (site.payment.flows || []).filter((f) => f.title || f.steps.length);
    delete site.payment.steps; delete site.payment.steps_title; // replaced by the process cards
  }
  function filesIn(st) {
    const out = new Set();
    st.arts.forEach((a) => { if (a.image_path) out.add(a.image_path); photosIn(a).forEach((p) => p.path && out.add(p.path)); });
    (st.site.payment?.support_qr || []).forEach((q) => q.image_path && out.add(q.image_path));
    (st.site.proofs?.items || []).forEach((p) => p.image_path && out.add(p.image_path));
    if (st.site.profile?.avatar_path) out.add(st.site.profile.avatar_path);
    return out;
  }
  /** Resize big images and convert to WebP (keeps transparency) to save storage. GIFs and QR codes are kept as they are. */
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
      if (blob && (scale < 1 || blob.size < file.size)) return { blob, type: blob.type, ext: "webp" };
    } catch { /* upload the original */ }
    return fallback;
  }
  async function upload(file, raw) {
    const img = raw ? { blob: file, type: file.type, ext: (file.type.split("/")[1] || "png").replace("jpeg", "jpg") } : await prepareImage(file);
    const path = `${uid()}.${img.ext}`;
    const { error } = await sb.storage.from(cfg.BUCKET).upload(path, img.blob, { contentType: img.type, cacheControl: "31536000" });
    if (error) throw error;
    return path;
  }
  const removeFiles = (paths) => paths.length && sb.storage.from(cfg.BUCKET).remove(paths);
  async function writeRows(table, before, after) {
    const old = new Map(before.map((r) => [r.id, JSON.stringify(r)]));
    const rows = after.filter((r) => old.get(r.id) !== JSON.stringify(r));
    if (!rows.length) return;
    const { error } = await sb.from(table).upsert(rows);
    if (error) throw error;
  }
  async function removeRows(table, before, after) {
    const keep = new Set(after.map((r) => r.id));
    const ids = before.filter((r) => !keep.has(r.id)).map((r) => r.id);
    if (!ids.length) return;
    const { error } = await sb.from(table).delete().in("id", ids);
    if (error) throw error;
  }
  function setSaving(msg) { saving = msg; updateBar(); }

  async function savePage() {
    if (saving || !changeCount()) return;
    document.activeElement?.blur?.();
    tidy(E.site);
    const wrong = checkSite(E.site);
    if (wrong) { redraw(); return say(wrong, true); }
    if (E.site.contact.email !== ORIG.site.contact.email && !await ask({ title: "Change where inquiries go?", yes: "Change email", danger: false,
      text: `New inquiries will be sent to ${E.site.contact.email}. They won't arrive until you click Activate in the email FormSubmit sends there.` })) return;
    const { data } = await sb.auth.getSession();
    if (!data.session) { // logged out meanwhile: sign in again, the changes stay
      say("Your login expired. Enter your password again; your changes are still here.", true);
      return openGate(true, savePage);
    }
    // 1. upload the new pictures
    setSaving("Saving…");
    let json = JSON.stringify(E), next;
    const fresh = [];
    try {
      const keys = [...new Set(json.match(/new\/[0-9a-f-]{36}/g) || [])];
      for (const [k, key] of keys.entries()) {
        setSaving(keys.length > 1 ? `Uploading picture ${k + 1} of ${keys.length}…` : "Uploading picture…");
        const p = pending.get(key);
        if (!p) throw new Error("A new picture went missing. Please add it again.");
        const path = await upload(p.file, p.raw);
        fresh.push(path);
        json = json.split(key).join(path);
      }
      next = JSON.parse(json);
    } catch (err) {
      removeFiles(fresh);
      setSaving("");
      return fail(err, "Not saved, a picture didn't upload: ");
    }
    // 2. the database (new rows first, then removals, so links between them never break)
    setSaving("Saving…");
    try {
      await writeRows("subcategories", ORIG.subcats, next.subcats);
      await writeRows("services", ORIG.services, next.services);
      await writeRows("artworks", ORIG.arts, next.arts);
      await removeRows("artworks", ORIG.arts, next.arts);
      await removeRows("services", ORIG.services, next.services);
      await removeRows("subcategories", ORIG.subcats, next.subcats);
      if (JSON.stringify(ORIG.site) !== JSON.stringify(next.site)) {
        const { error } = await sb.from("site_content").upsert({ key: "site", value: next.site, updated_at: new Date().toISOString() });
        if (error) throw error;
      }
    } catch (err) {
      E = next; // pictures are uploaded already; pressing Save page again finishes the rest
      setSaving("");
      redraw();
      return fail(err, "Not everything was saved. Press Save page to try again. ");
    }
    // 3. pictures nothing uses any more
    const used = filesIn(next);
    removeFiles([...filesIn(ORIG)].filter((p) => !used.has(p) && !p.startsWith("new/")));
    pending.forEach((p) => URL.revokeObjectURL(p.url));
    pending.clear();
    E = next;
    snapshot();
    setSaving("");
    redraw();
    say("Saved! Visitors now see your changes.");
  }
  async function cancelChanges() {
    const n = changeCount();
    if (!n || saving) return;
    if (!await ask({ title: `Discard ${plural(n, "unsaved change")}?`, text: "The page goes back to how it was when you last saved.", yes: "Discard changes", no: "Keep editing" })) return;
    E = clone(ORIG);
    pending.forEach((p) => URL.revokeObjectURL(p.url));
    pending.clear();
    redraw();
    say("Changes discarded");
  }
  async function exit(signOut) {
    if (saving) return;
    const n = changeCount();
    if (n && !await ask({ title: "Leave without saving?", text: `You have ${plural(n, "unsaved change")}. They'll be lost.`, yes: "Discard & leave", no: "Keep editing" })) return;
    sessionStorage.removeItem("rette-editing");
    leaving = true;
    if (signOut) await sb.auth.signOut();
    location.reload(); // back to exactly what visitors see
  }
  $("#ed-save").addEventListener("click", savePage);
  $("#ed-cancel").addEventListener("click", cancelChanges);
  $("#ed-exit").addEventListener("click", () => exit(false));
  $("#ed-signout").addEventListener("click", () => exit(true));
  document.addEventListener("keydown", (e) => { // Ctrl+S saves
    if (E && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); savePage(); }
  });
  window.addEventListener("beforeunload", (e) => {
    if (E && !leaving && (changeCount() || saving)) { e.preventDefault(); e.returnValue = ""; }
  });

  /* =========================================================
     SPACE USED (free plan: 1 GB for pictures, 500 MB database, 5 GB bandwidth a month)
     ========================================================= */
  const LIMITS = { storage: 1024 ** 3, db: 500 * 1024 ** 2 };
  const size = (b) => (b >= 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(2)} GB` : b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
  function meter(label, used, limit, note) {
    const pct = Math.min(100, (used / limit) * 100);
    const level = pct >= 90 ? "is-full" : pct >= 70 ? "is-high" : "";
    return `<div class="usage-row ${level}">
      <div class="usage-top"><b>${label}</b><span>${size(used)} of ${size(limit)} · ${pct < 1 ? pct.toFixed(1) : Math.round(pct)}%</span></div>
      <div class="usage-bar"><i style="width:${Math.max(pct, .8)}%"></i></div>
      <p class="muted small">${note}</p></div>`;
  }
  /** Pictures in storage, counted file by file (works without any setup). */
  async function storageBytes() {
    let bytes = 0, files = 0;
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await sb.storage.from(cfg.BUCKET).list("", { limit: 1000, offset });
      if (error) throw error;
      data.forEach((o) => { bytes += o.metadata?.size || 0; files += o.metadata ? 1 : 0; });
      if (data.length < 1000) return { bytes, files };
    }
  }
  async function openUsage() {
    const ref = (cfg.SUPABASE_URL.match(/https:\/\/([^.]+)\./) || [])[1];
    $("#usage-dash").href = `https://supabase.com/dashboard/org/_/usage?projectRef=${ref}`; // usage lives on the organization page ("_" = your organization)
    $("#usage-body").innerHTML = `<p class="muted">Checking…</p>`;
    $("#usage-modal").showModal();
    try {
      const [st, db] = await Promise.all([storageBytes(), sb.rpc("site_usage")]);
      const waiting = [...new Set((JSON.stringify(E).match(/new\/[0-9a-f-]{36}/g) || []))].reduce((n, k) => n + (pending.get(k)?.file.size || 0), 0);
      $("#usage-body").innerHTML =
        meter("Pictures", st.bytes, LIMITS.storage, `${plural(st.files, "file")} in storage.${waiting ? ` About ${size(waiting)} more is waiting for Save page (uploads are made smaller first).` : ""}`) +
        (db.error ? `<div class="usage-row"><div class="usage-top"><b>Database</b><span>not set up yet</span></div>
            <p class="muted small">To see this one too, run the short <b>site_usage</b> SQL in Supabase → SQL Editor once.</p></div>`
          : meter("Database", db.data.db_bytes, LIMITS.db, "Your text, artwork details and settings. Supabase's own system tables are counted too, so it never starts at zero.")) +
        `<div class="usage-row"><div class="usage-top"><b>Bandwidth</b><span>5 GB a month</span></div>
          <p class="muted small">How much visitors download when they look at your pictures. Supabase only shows this in its dashboard.</p></div>`;
    } catch (err) {
      $("#usage-body").innerHTML = `<p class="form-error">Couldn't check: ${esc(err.message || "unknown error")}</p>`;
    }
  }
  $("#ed-usage").addEventListener("click", openUsage);

  /* ---------------- closing the editor's windows ---------------- */
  [artModal, svcModal, $("#how-modal"), $("#feat-modal"), $("#subs-modal"), $("#item-modal"), $("#pick-modal"), $("#usage-modal")].forEach((d) => {
    const close = () => (d === artModal ? tryCloseArt() : d === svcModal ? tryCloseService() : d.close());
    $$("[data-close]", d).forEach((b) => (b.onclick = close));
    d.addEventListener("click", (e) => { if (e.target === d) close(); });
    d.addEventListener("cancel", (e) => { e.preventDefault(); close(); });
  });

  window.RetteEditor = { start };
})();
