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
  const { esc, CAT_LABEL, STATUS_LABEL, FRAMING_LABEL, CATEGORIES, MONTHS, daysInMonth, formatArtDate } = Rette;
  const MAX_SIDE = 2560;          // uploads are resized to this longest side
  const MAX_UPLOAD_MB = 25;
  const THIS_YEAR = new Date().getFullYear();
  // Android's photo picker renames files to numbers ("1000012345.jpg"), which loses dates written in their names (see openRealFiles).
  // For browsers without that, one extra type that isn't a picture at least avoids the photo picker (usableImages still refuses non-pictures).
  const ANDROID = /Android/i.test(navigator.userAgent);
  const IMG_TYPES = "image/png, image/jpeg, image/webp, image/gif" + (ANDROID ? ", android/allowCamera" : "");
  /** Old artworks kept only as a low-quality copy (kept in site.artwork_quality: id → "low"; "lost" on older ones means the same). */
  const qualityOf = (id) => (E.site.artwork_quality?.[id] ? "low" : "");
  function setQuality(id, low) {
    E.site.artwork_quality ??= {};
    if (!low) delete E.site.artwork_quality[id];
    else E.site.artwork_quality[id] ||= "low";
  }

  let E = null;     // the draft: { arts, services, subcats, site }, database rows as they will be saved
  let ORIG = null;  // the last saved state, to compare with and to go back to
  let saving = "";  // what's happening while saving, or ""
  let leaving = false;

  /* ---------------- small helpers ---------------- */
  const uid = () => (crypto.randomUUID ? crypto.randomUUID()
    : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16)));
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const lines = (text) => text.split("\n").map((l) => l.trim()).filter(Boolean);
  const titleFromName = (name) => name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim().replace(/^\d{6,}$/, "").slice(0, 120) || "Untitled"; // only a long number: a phone's own file number
  /* ---- dates in file names: "apr 19 2022 2", "nov 12, 2018", "jan 10 21 1", "7 3 2022", "2022-07-03", "IMG_20220703" ---- */
  const MONTH_RE = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
  const monthNo = (w) => ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"].indexOf(w.slice(0, 3).toLowerCase()) + 1;
  const fullYear = (y) => (y.length === 2 ? (Number(y) <= (THIS_YEAR % 100) + 1 ? 2000 : 1900) + Number(y) : Number(y)); // "21" → 2021, "98" → 1998
  const NAME_DATES = [ // tried in this order; each gives [year, month, day ("" if none)]
    [new RegExp(`(?<![a-z])${MONTH_RE}\\s?(\\d{1,2})(?:st|nd|rd|th)?\\s(\\d{4}|\\d{2})(?!\\d)`, "i"), (m) => [fullYear(m[3]), monthNo(m[1]), m[2]]], // apr 19 2022, jan 10 21
    [/(?<!\d)((?:19|20)\d{2})\s(\d{1,2})\s(\d{1,2})(?!\d)/, (m) => [Number(m[1]), Number(m[2]), m[3]]], // 2022 07 03
    [/(?<!\d)((?:19|20)\d{2})(\d{2})(\d{2})(?:(?:[01]\d|2[0-3])[0-5]\d(?:[0-5]\d(?:\d{3})?)?)?(?!\d)/, (m) => [Number(m[1]), Number(m[2]), m[3]]], // 20220703, or with the time stuck on: 20260901105928 (ibisPaint)
    [/(?<!\d)(\d{1,2})\s(\d{1,2})\s((?:19|20)\d{2})(?!\d)/, (m) => (Number(m[1]) > 12 ? [Number(m[3]), Number(m[2]), m[1]] : [Number(m[3]), Number(m[1]), m[2]])], // 7 3 2022 (month first; 25 12 2020 → day first)
    [new RegExp(`(?<![a-z])${MONTH_RE}\\s((?:19|20)\\d{2})(?!\\d)`, "i"), (m) => [Number(m[2]), monthNo(m[1]), ""]], // apr 2022 (no day)
  ];
  /** Is this date (its month and day optional) after today, on this device's clock? */
  function isFuture(year, month, day) {
    const t = new Date(), now = [t.getFullYear(), t.getMonth() + 1, t.getDate()], d = [year, month, day].map(Number);
    for (let k = 0; k < 3 && d[k]; k++) if (d[k] !== now[k]) return d[k] > now[k];
    return false;
  }
  /** The date written in a file's name, and the words left over: { year, month, day (or null), rest }, or null. */
  function dateFromName(name) {
    const s = name.replace(/\.[^.]+$/, "").replace(/[_\-.,/\\]+/g, " ").replace(/\s+/g, " ").trim();
    for (const [re, parts] of NAME_DATES) {
      const m = s.match(re);
      if (!m) continue;
      const [year, month, d] = parts(m), day = d ? Number(d) : null;
      if (!(year >= 1900 && year <= THIS_YEAR + 1 && month >= 1 && month <= 12) || (day && (day < 1 || day > daysInMonth(year, month))) || isFuture(year, month, day)) continue;
      const rest = (s.slice(0, m.index) + " " + s.slice(m.index + m[0].length))
        .replace(/\(\s*\d*\s*\)/g, " ").replace(/(?<!\S)\d{1,3}(?!\S)/g, " ") // "(2)" and " 2" are just copy numbers
        .replace(/(?<!\S)\d{4,}(?!\S)/g, " ").replace(/^\s*(img|image|screenshot|photo|pxl|dsc)(?!\S)/i, " ") // camera names: "IMG_20220703_101010"
        .replace(/\s+/g, " ").trim().replace(/^untitled\s?\d*$/i, ""); // "Untitled190": the drawing app's own numbering
      return { year, month, day, rest };
    }
    return null;
  }
  /** A new post's title and date from its file name: "apr 7 2021, gozenzeu7" → "gozenzeu7", April 7, 2021. */
  function fromFileName(name) {
    const d = dateFromName(name);
    return d ? { title: d.rest.slice(0, 120) || "Untitled", date: d, dateFrom: "name" } : { title: titleFromName(name) };
  }

  /* ---- the date a picture was made, written inside the file by the camera, phone or drawing app ----
     Browsers never get a file's "Date created" from the computer (only "Date modified", the last resort below),
     so this reads what's stored in the picture: EXIF "date taken" (JPG, PNG, WebP), XMP "create date"
     (Photoshop, Clip Studio and others) and PNG "Creation Time"; then EXIF "DateTime", which some phones and apps write alone. */
  const okDate = (year, month, day) => year >= 1900 && month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month)
    && !isFuture(year, month, day) ? { year, month, day } : null;
  const exifText = (s) => { const m = /^\s*(\d{4})[:-](\d{2})[:-](\d{2})/.exec(s || ""); return m ? okDate(+m[1], +m[2], +m[3]) : null; };
  /** EXIF block (TIFF layout) → made: "date taken", else "date digitized"; saved: the plain "DateTime". Each a date or null. */
  function exifDates(v, start) {
    const out = { made: null, saved: null };
    try {
      const le = v.getUint16(start) === 0x4949;
      const u16 = (o) => v.getUint16(start + o, le), u32 = (o) => v.getUint32(start + o, le);
      const tags = (ifd) => { const out = {}; const n = u16(ifd); for (let k = 0; k < n && k < 400; k++) { const e = ifd + 2 + k * 12; out[u16(e)] = e; } return out; };
      const ascii = (e) => { const len = u32(e + 4), off = len > 4 ? u32(e + 8) : e + 8; let s = ""; for (let k = 0; k < len - 1 && k < 40; k++) s += String.fromCharCode(v.getUint8(start + off + k)); return s; };
      const ifd0 = tags(u32(4));
      if (ifd0[0x0132]) out.saved = exifText(ascii(ifd0[0x0132]));
      const sub = ifd0[0x8769] ? tags(u32(ifd0[0x8769] + 8)) : {};
      for (const t of [0x9003, 0x9004]) if (sub[t] && !out.made) out.made = exifText(ascii(sub[t]));
    } catch { /* a broken or cut-off block: what was read so far */ }
    return out;
  }
  /** Where the EXIF block starts in a JPG, PNG or WebP (as far as the bytes we read go), or -1. */
  function exifStart(v) {
    const n = v.byteLength, str = (o, len) => { let s = ""; for (let k = 0; k < len && o + k < n; k++) s += String.fromCharCode(v.getUint8(o + k)); return s; };
    const tiff = (o) => (str(o, 6) === "Exif\0\0" ? o + 6 : o);
    if (v.getUint16(0) === 0xffd8) { // JPG: markers until the picture data
      for (let o = 2; o + 4 < n;) {
        if (v.getUint8(o) !== 0xff) break;
        const marker = v.getUint8(o + 1), len = v.getUint16(o + 2);
        if (marker === 0xe1 && str(o + 4, 6) === "Exif\0\0") return o + 10;
        if (marker === 0xda) break;
        o += 2 + len;
      }
    } else if (str(0, 8) === "\x89PNG\r\n\x1a\n") { // PNG: chunks
      for (let o = 8; o + 8 < n;) {
        const len = v.getUint32(o), type = str(o + 4, 4);
        if (type === "eXIf") return tiff(o + 8);
        if (type === "IEND") break;
        o += 12 + len;
      }
    } else if (str(0, 4) === "RIFF" && str(8, 4) === "WEBP") { // WebP: chunks
      for (let o = 12; o + 8 < n;) {
        const type = str(o, 4), len = v.getUint32(o + 4, true);
        if (type === "EXIF") return tiff(o + 8);
        o += 8 + len + (len & 1);
      }
    }
    return -1;
  }
  /** XMP and PNG text: "xmp:CreateDate", "photoshop:DateCreated", "exif:DateTimeOriginal", PNG "Creation Time". */
  function textDate(s) {
    const xmp = /(?:xmp:CreateDate|photoshop:DateCreated|exif:DateTimeOriginal)\s*(?:=\s*["']|>)\s*(\d{4})-(\d{2})-(\d{2})/.exec(s);
    if (xmp) { const d = okDate(+xmp[1], +xmp[2], +xmp[3]); if (d) return d; }
    const png = /Creation Time\0([^\0]{6,60})/.exec(s);
    if (png) {
      const d = exifText(png[1]);
      if (d) return d;
      const t = new Date(png[1].trim()); // "Wed, 7 Apr 2021 10:00:00 +0800"
      if (!isNaN(t)) return okDate(t.getFullYear(), t.getMonth() + 1, t.getDate());
    }
    return null;
  }
  /** The date a picture was made, from inside the file: { year, month, day } or null. */
  async function dateInFile(file) {
    try {
      const HEAD = 768 * 1024, TAIL = 256 * 1024;
      const head = await file.slice(0, HEAD).arrayBuffer();
      const v = new DataView(head);
      const at = head.byteLength > 12 ? exifStart(v) : -1;
      const exif = at >= 0 ? exifDates(v, at) : {};
      if (exif.made) return exif.made;
      const latin = (buf) => new TextDecoder("latin1").decode(buf);
      return textDate(latin(head)) || (file.size > HEAD ? textDate(latin(await file.slice(Math.max(HEAD, file.size - TAIL)).arrayBuffer())) : null) || exif.saved || null;
    } catch { return null; }
  }
  /** The file's "Date modified" (the only file date a browser gets), or null if there's none or it's today:
      phones often hand over a copy stamped today, which says nothing about when it was made. */
  function modifiedDate(file) {
    const t = new Date(file.lastModified || NaN);
    if (isNaN(t) || t.toDateString() === new Date().toDateString()) return null;
    return okDate(t.getFullYear(), t.getMonth() + 1, t.getDate());
  }
  /** Title and date for a new post: the date in the name, else the date inside the file, else the file's modified date, else none (today). */
  async function newPostInfo(file) {
    const named = fromFileName(file.name);
    if (named.date) return named;
    const made = await dateInFile(file);
    if (made) return { ...named, date: made, dateFrom: "file" };
    const modified = modifiedDate(file);
    return modified ? { ...named, date: modified, dateFrom: "modified" } : named;
  }
  /* A new post remembers where its date came from until the page is reloaded: shown under Date in its window,
     with what the device really sent (phones may rename a file or restamp it). */
  const dateNotes = new Map(); // post id → { from, name, modified, via, set }
  let pickedWith = "";         // how the last picture was chosen
  function noteDate(row, file, from) {
    const d = file.lastModified ? new Date(file.lastModified) : null, own = E.site.artwork_dates?.[row.id] || {};
    dateNotes.set(row.id, { from: from || "", name: file.name, via: pickedWith, set: [row.year, own.month || "", own.day || ""].join("-"),
      modified: d ? formatArtDate(d.getFullYear(), d.getMonth() + 1, d.getDate()) : "none" });
  }
  const DATE_HINT = {
    name: "Filled from the file name. Please check it.", file: "Filled from the date inside the picture. Please check it.",
    modified: "Filled from the file date. Please check it.", "": "No earlier date came with this file, so it's set to today. Tap the date to change it.",
  };
  const DATED_FROM = {
    name: ["from its file name", "from their file names"],
    file: ["from the date saved inside the picture", "from the dates saved inside the pictures"],
    modified: ["from the file's modified date", "from the files' modified dates"],
  };
  /** "Dated: 3 from their file names, 1 from the date saved inside the picture, 2 from the files' modified dates." */
  function datedNote(infos) {
    if (infos.length === 1) return infos[0].dateFrom ? ` It's dated ${DATED_FROM[infos[0].dateFrom][0]}.` : " No date was found in it, so it's dated today.";
    const parts = Object.entries(DATED_FROM).map(([k, [one, many]]) => {
      const n = infos.filter((i) => i.dateFrom === k).length;
      return n && `${n === infos.length ? "all" : n} ${n === 1 ? one : many}`;
    }).filter(Boolean);
    if (!parts.length) return " No dates were found in them, so they're dated today.";
    const rest = infos.filter((i) => !i.dateFrom).length;
    return ` Dated: ${parts.join(", ")}${rest ? `; ${rest === 1 ? "1 has" : `${rest} have`} no date, so ${rest === 1 ? "it's" : "they're"} dated today` : ""}.`;
  }
  const photosIn = (a) => (a.photos?.length > 1 ? a.photos : [{ path: a.image_path, description: "" }]);
  /** A picture of an album that is an example for this service on its own (its own details). */
  const ownPicFor = (a, svcId) => (a.photos?.length > 1 ? a.photos : []).find((p) => p.own && p.service_id === svcId);
  const photosOf = (svcId) => E.arts.filter((a) => a.service_id === svcId || ownPicFor(a, svcId)).sort((x, y) => x.service_position - y.service_position);
  const src = (path) => Rette.publicUrl(path);
  /** A post's full date for lists: "March 5, 2026", "March 2026" or "2026". */
  const artDate = (r) => formatArtDate(r.year ?? "", E.site.artwork_dates?.[r.id]?.month, E.site.artwork_dates?.[r.id]?.day);
  /** Today on this device: { year, month, day } and as "2026-12-15" (what a date box holds). */
  const today = () => { const d = new Date(); return { year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate() }; };
  const todayISO = () => { const t = today(); return `${t.year}-${String(t.month).padStart(2, "0")}-${String(t.day).padStart(2, "0")}`; };
  const ICON = {
    pencil: `<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M4 20l.9-4.3L16.2 4.4a2 2 0 0 1 2.8 0l.6.6a2 2 0 0 1 0 2.8L8.3 19.1 4 20z" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/></svg>`,
    eye: `<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="3" fill="currentColor"/></svg>`,
    folder: `<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M3 7.5A2.5 2.5 0 0 1 5.5 5h4l2 2.2h7A2.5 2.5 0 0 1 21 9.7v7.8a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5z" fill="currentColor"/></svg>`,
    move: `<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M3 7.5A2.5 2.5 0 0 1 5.5 5h4l2 2.2h7A2.5 2.5 0 0 1 21 9.7v7.8a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5z" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8.5 13.6h6.5m-2.6-2.6 2.6 2.6-2.6 2.6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
    eyeOff: `<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z" fill="none" stroke="currentColor" stroke-width="2"/><path d="M4 4l16 16" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>`,
  };

  /* ---------------- the editor's own windows and bar ---------------- */
  document.body.insertAdjacentHTML("beforeend", `
  <div class="ed-bar" id="ed-bar" role="region" aria-label="Editor" hidden>
    <span class="ed-bar-tag">${ICON.pencil}Editing</span>
    <button type="button" class="ed-bar-status" id="ed-status" aria-live="polite" aria-haspopup="dialog" aria-expanded="false" aria-controls="ed-changes" disabled></button>
    <button class="btn btn-ghost gloss ed-finish" type="button" id="ed-finish" title="Posts from Quick post that are still hidden: add their details, then tick Show to visitors" hidden></button>
    <span class="ed-ui ed-bar-select" id="ed-select-bar" role="group" aria-label="Selected artworks" hidden>
      <span class="ed-select-count" id="sel-count" aria-live="polite"></span>
      <button class="btn btn-primary gloss" type="button" data-act="sel-edit" id="sel-edit">Edit selected</button>
      <button class="btn btn-ghost gloss" type="button" data-act="sel-all">Select all</button>
      <button class="btn btn-ghost gloss" type="button" data-act="sel-clear" id="sel-clear">Clear</button>
      <button class="btn btn-ghost gloss" type="button" data-act="select-mode">Done</button>
    </span>
    <button class="btn gloss ed-quick-btn" type="button" id="ed-quick" title="Post pictures fast (the tablet app opens here): they stay hidden until you finish them">＋ Quick post</button>
    <span class="ed-bar-actions">
      <button class="btn btn-ghost gloss" type="button" id="ed-cancel" disabled>Cancel</button>
      <button class="btn btn-primary gloss" type="button" id="ed-save" disabled>Save page</button>
    </span>
    <span class="ed-bar-links">
      <button type="button" class="ed-ui" id="ed-select-btn" data-act="select-mode" title="Select several artworks to change their framing, color tone, service, background or quality at once, move them to a folder, or delete them (all in Edit selected)">Select artworks</button>
      <button type="button" id="ed-usage" title="How much of your free Supabase space is used">Space used</button>
      <button type="button" id="ed-exit" title="Close the editor (you stay signed in)">Exit</button>
      <button type="button" id="ed-signout" title="Close the editor and sign out">Sign out</button>
    </span>
  </div>
  <div class="toast ed-toast" id="ed-toast" role="status" popover="manual"></div>

  <dialog class="gate-modal" id="ed-gate" aria-label="Editor login">
    <div class="gate-card gloss" id="gate-who">
      <div class="gate-avatar is-logo"><img class="only-dark" src="icons/fishbone-white.png" alt="" /><img class="only-light" src="icons/fishbone-black.png" alt="" /></div>
      <p class="eyebrow">Hidden door found</p>
      <h1 class="gate-title">Is that you,<br />rettesu?</h1>
      <div class="gate-actions">
        <button class="btn btn-primary gloss" id="gate-yes" type="button">Yes, it's me</button>
        <button class="btn btn-ghost gloss" type="button" data-gate-close>No, take me back</button>
      </div>
    </div>
    <form class="gate-card gloss" id="gate-pass" hidden>
      <div class="gate-avatar is-logo"><img class="only-dark" src="icons/fishbone-white.png" alt="" /><img class="only-light" src="icons/fishbone-black.png" alt="" /></div>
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
          <div class="art-stage"><img id="art-preview" alt="" title="Click to view in full quality" /><span class="art-stage-badge" id="art-stage-badge" hidden>Cover</span></div>
          <div class="art-strip" id="art-strip" aria-label="Pictures in this post"></div>
          <p class="muted small" id="art-pics-hint"></p>
          <div class="art-pic-panel" id="art-pic-panel"></div>
          <input type="file" id="art-replace" accept="${IMG_TYPES}" hidden />
          <input type="file" id="art-add" accept="${IMG_TYPES}" multiple hidden />
        </div>
        <div class="ed-fields" id="art-fields">
          <div class="client-box finish-box" id="finish-box" hidden>
            <label class="check"><input type="checkbox" id="f-publish" /><span><b>Show to visitors</b><small>Posted with Quick post, so it's hidden until it's finished. Tick this once the details are done.</small></span></label>
          </div>
          <div class="pic-target" id="pic-target" hidden>
            <label class="check"><input type="checkbox" id="pic-same" /><span><b id="pic-same-label"></b><small id="pic-target-note"></small></span></label>
          </div>
          <label>Title<input type="text" id="f-title" required maxlength="120" /></label>
          <div class="row">
            <div class="date-field" id="f-date">
              <span class="date-field-label" id="f-date-label">Date</span>
              <button type="button" class="date-trigger" id="f-date-btn" aria-haspopup="dialog" aria-expanded="false" aria-controls="f-date-pop" aria-describedby="f-date-label f-date-hint"></button>
              <div class="date-pop" id="f-date-pop" role="dialog" aria-label="Date" hidden>
                <p class="form-error date-pop-error" id="f-date-error" role="alert" hidden></p>
                <label>Year<input type="text" id="f-year" inputmode="numeric" maxlength="4" autocomplete="off" aria-required="true" aria-describedby="f-date-error" /></label>
                <div class="date-pop-row">
                  <label>Month<span class="month-combo">
                    <input type="text" id="f-month-text" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="f-month-list" aria-describedby="f-date-error" placeholder="Type a month" autocomplete="off" spellcheck="false" />
                    <ul class="month-list" id="f-month-list" role="listbox" aria-label="Months" hidden></ul>
                  </span><input type="hidden" id="f-month" /></label>
                  <label>Day<input type="text" id="f-day" inputmode="numeric" maxlength="2" placeholder="1–31" autocomplete="off" /></label>
                </div>
                <p class="muted small date-pop-hint">Only the year is required. Month and day are optional; a day needs a month.</p>
                <button type="button" class="btn btn-ghost gloss date-pop-done" id="f-date-done">Done</button>
              </div>
            </div>
            <label>Category
              <select id="f-cat"><option value="commission">Commission</option><option value="fanart">Fanart</option><option value="oc">Character</option></select>
            </label>
          </div>
          <p class="date-hint" id="f-date-hint" hidden></p>
          <div class="row">
            <label>Folder<select id="f-sub"></select></label>
            <label>Framing
              <select id="f-framing"><option value="">— Not set —</option><option value="headshot">Headshot</option><option value="halfbody">Half body</option><option value="fullbody">Full body</option></select>
            </label>
          </div>
          <section class="art-character-tools">
            <button class="btn btn-ghost gloss" type="button" id="character-tag-toggle" aria-haspopup="dialog">＋ Tag character</button>
            <input type="hidden" id="f-characters" />
          </section>
          <section class="client-box oc-credit-box" id="oc-credit-box" hidden>
            <label>OC created by
              <select id="f-oc-owner"><option value="me">By me</option><option value="other">Someone else</option></select>
            </label>
            <label id="oc-credit-wrap" hidden>Credit the creator<input type="text" id="f-oc-credit" maxlength="100" placeholder="Name or @username" /></label>
          </section>
          <div class="row">
            <label>Color style
              <select id="f-tone"><option value="dull">Dull / dark</option><option value="light">Light (own section)</option><option value="other">Other (section at the very bottom)</option></select>
            </label>
            <label class="check toggle"><input type="checkbox" id="f-bg" /><span>Has a background</span></label>
          </div>
          <div class="client-box tone-other-box" id="tone-other-box" hidden>
            <label>What kind of artwork is it?<input type="text" id="f-tone-other" maxlength="40" list="tone-other-options" placeholder="e.g. Sketch, Line art, Unfinished" autocomplete="off" /></label>
            <datalist id="tone-other-options"></datalist>
            <div class="tone-other-saved" id="tone-other-saved"></div>
            <p class="muted small">Shown as its color style on the artwork. What you type is saved here for your next “Other” artworks.</p>
          </div>
          <div class="quality-field">
            <label class="check toggle"><input type="checkbox" id="f-quality" /><span>Low quality <small class="muted">(the original file is lost)</small></span></label>
            <small class="muted">Low-quality copies get a broken-picture badge in the viewer that explains why.</small>
          </div>
          <div class="client-box" id="client-box" hidden>
            <div class="row">
              <label>Commission source
                <select id="f-via"><option value="vgen">VGen</option><option value="other">Outside VGen</option></select>
              </label>
              <label>Commissioned by
                <select id="f-client-type"><option value="named">Client name</option><option value="anonymous">Anonymous</option><option value="private">Rather not say</option></select>
              </label>
            </div>
            <div class="row client-name-row">
              <label id="client-name-wrap">Client name<input type="text" id="f-client-name" maxlength="80" placeholder="e.g. @username" /></label>
              <button class="btn btn-ghost gloss client-proof-action" type="button" id="art-proof">Add proof</button>
            </div>
            <p class="muted small" id="client-hint"></p>
          </div>
          <label><span id="f-desc-label">Description</span><textarea id="f-desc" rows="5" maxlength="2000" placeholder="Story, character, tools…"></textarea></label>
        </div>
        <div class="ed-fields art-more">
          <div class="ed-fields" id="art-more-own">
            <label>Service example for<select id="f-service"></select></label>
            <label>“Commission something like this” button goes to<select id="f-cta"></select></label>
          </div>
          <label>Linked project<select id="f-project"><option value="">None</option></select></label>
        </div>
      </div>
      <p class="muted small ed-modal-note">You'll see it on the page right away. Visitors see it after you press <b>Save page</b>.</p>
      <div class="ed-float">
        <p class="form-error" id="art-error" role="alert" hidden></p>
        <div class="modal-actions ed-actions">
          <button class="btn btn-danger gloss" type="button" id="art-delete">Delete post</button>
          <span class="spacer"></span>
          <button class="btn btn-ghost gloss" type="button" data-close>Cancel</button>
          <button class="btn btn-primary gloss" type="submit">Done</button>
        </div>
      </div>
    </form>
  </dialog>

  <dialog class="modal ed-modal queue-modal" id="art-proof-modal" aria-labelledby="art-proof-title">
    <div class="inq-form">
      <div class="modal-head"><h2 id="art-proof-title">Client proof</h2><button class="lb-btn modal-close" type="button" data-close aria-label="Close">×</button></div>
      <p class="muted small">Add screenshots of the conversation with this client. Hide names, emails and other private details before uploading. Proofs appear on the Client proofs page.</p>
      <div class="q-proof-thumbs" id="art-proof-grid"></div>
      <label class="btn btn-ghost gloss">Add proof photos<input type="file" id="art-proof-add" accept="image/png, image/jpeg, image/webp" multiple hidden /></label>
      <div class="modal-actions"><span class="spacer"></span><button class="btn btn-ghost gloss" type="button" data-close>Done</button></div>
    </div>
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
          <label>Peso price <small class="muted">(GCash / MariBank; optional)</small><input type="number" id="s-local" min="0" step="1" /></label>
          <p class="muted small s-local-hint" id="s-local-hint"></p>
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
      <p class="muted small ed-modal-note">You'll see it on the page right away. Visitors see it after you press <b>Save page</b>.</p>
      <div class="ed-float">
        <p class="form-error" id="svc-error" role="alert" hidden></p>
        <div class="modal-actions ed-actions">
          <button class="btn btn-danger gloss" type="button" id="svc-delete">Delete service</button>
          <span class="spacer"></span>
          <button class="btn btn-ghost gloss" type="button" data-close>Cancel</button>
          <button class="btn btn-primary gloss" type="submit">Done</button>
        </div>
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

  <dialog class="modal ed-modal quick-modal" id="quick-modal" aria-labelledby="quick-title">
    <form class="inq-form ed-form" id="quick-form">
      <div class="modal-head"><h2 id="quick-title">Quick post</h2><button class="lb-btn modal-close" type="button" data-close aria-label="Close">✕</button></div>
      <p class="muted small ed-modal-note">Saved right away and hidden from visitors until you finish them with <b>To finish</b> in the editor bar.</p>
      <label class="quick-pick">
        <input type="file" id="quick-file" accept="${IMG_TYPES}" multiple hidden />
        <span class="quick-pick-plus" aria-hidden="true">＋</span>
        <b id="quick-pick-label">Choose pictures</b>
        <small>Dates, category and client are read from the file names</small>
      </label>
      <details class="quick-codes">
        <summary>How to name files</summary>
        <div class="quick-codes-body">
          <div class="quick-anatomy" role="img" aria-label="Example: aug-6-2022-v-azira-2, that is date, type, client or title, and a count that's ignored">
            <span class="is-date"><code>aug-6-2022</code><small>date</small></span><i>-</i>
            <span class="is-type"><code>v</code><small>type</small></span><i>-</i>
            <span class="is-name"><code>azira</code><small>client or title</small></span><i>-</i>
            <span class="is-count"><code>2</code><small>count, ignored</small></span>
          </div>
          <dl class="quick-code-list">
            <div><dt>v</dt><dd>VGen commission</dd></div>
            <div><dt>o</dt><dd>Non-VGen commission</dd></div>
            <div><dt>f</dt><dd>Fanart</dd></div>
            <div><dt>c</dt><dd>Character</dd></div>
            <div><dt>anon</dt><dd>Anonymous client</dd></div>
            <div><dt>secret</dt><dd>Client: rather not say</dd></div>
          </dl>
          <p>Hyphens or spaces both work. Names without a code are posted as usual, with the category chosen below.</p>
        </div>
      </details>
      <ul class="quick-list" id="quick-list"></ul>
      <label class="check toggle" id="quick-album-wrap" hidden><input type="checkbox" id="quick-album" /><span>Post them together as one album</span></label>
      <div class="row">
        <label>Category<select id="quick-cat"><option value="commission">Commission</option><option value="fanart">Fanart</option><option value="oc">Character</option></select></label>
        <label>Color style<select id="quick-tone"><option value="dull">Dull / dark</option><option value="light">Light</option><option value="other">Other</option></select></label>
      </div>
      <label id="quick-other-wrap" hidden>What kind of artwork is it?<input type="text" id="quick-other" maxlength="40" list="tone-other-options" placeholder="e.g. Sketch, Line art, Unfinished" autocomplete="off" /></label>
      <div class="ed-float">
        <p class="form-error" id="quick-error" role="alert" hidden></p>
        <div class="modal-actions"><span class="muted small quick-status" id="quick-status" aria-live="polite"></span><span class="spacer"></span><button class="btn btn-ghost gloss" type="button" data-close>Close</button><button class="btn btn-primary gloss" type="submit" id="quick-post" disabled>Post</button></div>
      </div>
    </form>
  </dialog>

  <dialog class="modal ed-modal bulk-modal" id="bulk-modal" aria-labelledby="bulk-title">
    <form class="inq-form ed-form" id="bulk-form">
      <div class="modal-head"><h2 id="bulk-title">Edit selected artworks</h2><button class="lb-btn modal-close" type="button" data-close aria-label="Close">✕</button></div>
      <div class="how-thumbs" id="bulk-thumbs"></div>
      <p class="muted small" id="bulk-note" hidden></p>
      <div class="bulk-place">
        <span class="muted small">Folder: <b id="bulk-place"></b></span>
        <button class="btn btn-ghost gloss" type="button" id="bulk-move">Move to folder</button>
      </div>
      <div class="row">
        <label>Framing<select id="b-framing"></select></label>
        <label>Color tone<select id="b-tone"></select></label>
      </div>
      <div class="client-box" id="b-tone-other-box" hidden>
        <label>What kind of artwork is it?<input type="text" id="b-tone-other" maxlength="40" list="tone-other-options" autocomplete="off" /></label>
      </div>
      <label>Service example for<select id="b-service"></select></label>
      <div class="row bulk-toggles">
        <label class="check toggle"><input type="checkbox" id="b-bg" data-tri /><span>Has a background <small class="bulk-mixed-note">some do, some don't</small></span></label>
        <label class="check toggle"><input type="checkbox" id="b-quality" data-tri /><span>Low quality <small class="muted">(the original file is lost)</small> <small class="bulk-mixed-note">some are, some aren't</small></span></label>
      </div>
      <div class="client-box" id="b-client-box" hidden>
        <div class="row">
          <label>Commissioned by<select id="b-client-type"></select></label>
          <label id="b-client-name-wrap">Client name<input type="text" id="b-client-name" maxlength="80" list="b-client-names" autocomplete="off" aria-describedby="b-client-error" /></label>
        </div>
        <datalist id="b-client-names"></datalist>
        <p class="form-error" id="b-client-error" role="alert" hidden></p>
      </div>
      <section class="art-character-tools bulk-characters" id="b-characters-box">
        <button class="btn btn-ghost gloss" type="button" id="b-characters" aria-haspopup="dialog">＋ Tag characters</button>
        <p class="muted small" id="b-characters-note"></p>
      </section>
      <p class="muted small">A field that says “Different…” (or a box showing a dash) keeps each artwork's own value. Pick something there, or tick the box, to give them all the same one. Clicking a dashed box again brings the dash back.</p>
      <div class="ed-float">
        <div class="modal-actions ed-actions">
          <button class="btn btn-danger gloss" type="button" id="bulk-del">Delete selected</button>
          <span class="spacer"></span>
          <button class="btn btn-ghost gloss" type="button" data-close>Cancel</button>
          <button class="btn btn-primary gloss" type="submit">Apply</button>
        </div>
      </div>
    </form>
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
      <div class="tone-switch" id="feat-tone" role="tablist" aria-label="Which pictures you're choosing">
        <button type="button" role="tab" data-feat-tone="dull">Dull colored <small>dark mode</small></button>
        <button type="button" role="tab" data-feat-tone="light">Light colored <small>light mode</small></button>
      </div>
      <p class="muted small" id="feat-count"></p>
      <div class="pick-grid" id="feat-grid"></div>
      <div class="ed-float">
        <p class="form-error" id="feat-error" role="alert" hidden></p>
        <div class="modal-actions ed-actions">
          <span class="spacer"></span>
          <button class="btn btn-ghost gloss" type="button" data-close>Cancel</button>
          <button class="btn btn-primary gloss" type="button" id="feat-done">Done</button>
        </div>
      </div>
    </div>
  </dialog>

  <dialog class="modal ed-modal queue-modal" id="queue-modal" aria-labelledby="queue-title">
    <form class="inq-form" id="queue-form" novalidate>
      <div class="modal-head"><h2 id="queue-title">Queue entry</h2><button class="lb-btn modal-close" type="button" data-close aria-label="Close">✕</button></div>
      <div class="row">
        <label>Where<select id="q-via"><option value="other">Outside VGen (Gmail, Twitter…)</option><option value="vgen">VGen</option></select></label>
      </div>
      <div class="row">
        <label>Service<select id="q-service"></select></label>
        <label>Status<select id="q-status"></select></label>
      </div>
      <div class="row" id="q-other-box" hidden>
        <label>Service name<input type="text" id="q-service-other" maxlength="80" placeholder="e.g. Chibi emote pack, VTuber model…" /></label>
      </div>
      <p class="muted small" id="q-via-hint">Its number on the queue page counts itself: whoever is first in line is #1.</p>
      <div class="row q-dates-row">
        <label>Date starts<input type="date" id="q-start" /></label>
        <label><span id="q-finish-label">Deadline</span><input type="date" id="q-finish" /></label>
      </div>
      <p class="muted small q-dates-hint">Shown on the queue, so people know when you'll start and when you'll surely deliver. Left empty, the start date fills in by itself when you move a card to In progress. Once it's Completed, the deadline becomes the date it was finished.</p>
      <div class="q-edit-box" id="q-art-box">
        <b>Finished artwork</b>
        <div class="q-edit-art" id="q-art-now"></div>
        <button class="btn btn-ghost gloss" type="button" id="q-art-pick">Choose artwork</button>
      </div>
      <div class="q-edit-box" id="q-proof-box">
        <b>Proof of the conversation</b>
        <p class="muted small">Screenshots of your chat with the client. Cover private details such as names, emails and numbers first. Visitors open them from the completed card, and they show on the Client proofs page too.</p>
        <div class="q-proof-thumbs" id="q-proof-thumbs"></div>
        <label class="btn btn-ghost gloss">Add screenshots<input type="file" id="q-proof-file" accept="image/png, image/jpeg, image/webp" multiple hidden /></label>
      </div>
      <label class="q-note-field">Private notes <small class="muted">(only you see these: who it's for, where you talked, what to remember)</small>
        <textarea id="q-note" rows="3" maxlength="2000" placeholder="e.g. @client on Twitter, wants it by the 20th, paid half via GCash"></textarea></label>
      <div class="ed-float">
        <p class="form-error" id="q-error" role="alert" hidden></p>
        <div class="modal-actions ed-actions">
          <button class="btn btn-danger gloss" type="button" id="q-delete">Remove from queue</button>
          <span class="spacer"></span>
          <button class="btn btn-ghost gloss" type="button" data-close>Cancel</button>
          <button class="btn btn-primary gloss" type="submit">Done</button>
        </div>
      </div>
    </form>
  </dialog>

  <dialog class="modal ed-modal" id="qart-modal" aria-labelledby="qart-title">
    <div class="inq-form">
      <div class="modal-head"><h2 id="qart-title">Finished artwork</h2><button class="lb-btn modal-close" type="button" data-close aria-label="Close">✕</button></div>
      <p class="muted small" id="qart-hint">A completed commission shows its artwork. Not posted yet? Post it on the Artwork page first, then choose it here.</p>
      <input type="search" class="qart-search" id="qart-search" placeholder="Search by title…" aria-label="Search artworks" autocomplete="off" />
      <div class="pick-grid" id="qart-grid"></div>
      <div class="modal-actions"><button class="btn btn-danger gloss" type="button" id="qart-none" hidden>Unlink artwork</button><span class="spacer"></span><button class="btn btn-ghost gloss" type="button" data-close>Cancel</button></div>
    </div>
  </dialog>

  <dialog class="modal folder-modal" id="folder-modal" aria-labelledby="folder-title">
    <div class="inq-form">
      <div class="modal-head"><h2 id="folder-title">Move to folder</h2><button class="lb-btn modal-close" type="button" data-close aria-label="Close">✕</button></div>
      <p class="muted small" id="folder-note"></p>
      <div class="folder-tree" id="folder-tree"></div>
      <div class="modal-actions"><button class="btn btn-ghost gloss" type="button" data-close>Cancel</button></div>
    </div>
  </dialog>

  <dialog class="modal item-modal" id="item-modal" aria-labelledby="item-title">
    <form class="inq-form" id="item-form" novalidate>
      <div class="modal-head"><h2 id="item-title"></h2><button class="lb-btn modal-close" type="button" data-close aria-label="Close">✕</button></div>
      <div class="ed-fields" id="item-fields"></div>
      <div class="ed-float">
        <p class="form-error" id="item-error" role="alert" hidden></p>
        <div class="modal-actions ed-actions">
          <span class="spacer"></span>
          <button class="btn btn-ghost gloss" type="button" data-close>Cancel</button>
          <button class="btn btn-primary gloss" type="submit">Done</button>
        </div>
      </div>
    </form>
  </dialog>

  <dialog class="modal ed-modal" id="pick-modal" aria-labelledby="pick-title">
    <div class="inq-form">
      <div class="modal-head"><h2 id="pick-title">Add from gallery</h2><button class="lb-btn modal-close" type="button" data-close aria-label="Close">✕</button></div>
      <p class="muted small">Pick artworks to use as examples for this service.</p>
      <div class="pick-grid" id="pick-grid"></div>
      <label class="btn btn-ghost gloss" id="pick-character-upload" hidden>＋ Upload new photos<input type="file" id="pick-character-files" accept="${IMG_TYPES}" multiple hidden /></label>
      <div class="ed-float">
        <div class="modal-actions ed-actions">
          <span class="spacer"></span>
          <button class="btn btn-ghost gloss" type="button" data-close>Cancel</button>
          <button class="btn btn-primary gloss" type="button" id="pick-add">Add selected</button>
        </div>
      </div>
    </div>
  </dialog>

  <dialog class="modal ed-modal character-art-modal" id="character-art-modal" aria-labelledby="character-art-title">
    <div class="inq-form">
      <div class="modal-head"><h2 id="character-art-title">Choose a character thumbnail</h2><button class="lb-btn modal-close" type="button" data-close aria-label="Close">✕</button></div>
      <p class="muted small" id="character-art-for"></p>
      <input type="search" id="character-art-search" placeholder="Search gallery by title" aria-label="Search gallery artworks" autocomplete="off" />
      <button type="button" class="btn btn-ghost gloss character-thumb-auto" id="character-thumb-auto">Use automatic thumbnail</button>
      <button type="button" class="btn btn-ghost gloss" id="folder-thumb-remove" hidden>Remove thumbnail</button>
      <div class="pick-grid" id="character-art-grid"></div>
      <div class="modal-actions"><button class="btn btn-ghost gloss" type="button" data-close>Cancel</button></div>
    </div>
  </dialog>

  <dialog class="modal ed-modal character-crop-modal" id="character-crop-modal" aria-labelledby="character-crop-title">
    <div class="inq-form">
      <div class="modal-head"><h2 id="character-crop-title">Crop character thumbnail</h2><button class="lb-btn modal-close" type="button" data-close aria-label="Close">✕</button></div>
      <p class="muted small">Drag the artwork inside the frame, then adjust the zoom.</p>
      <div class="character-crop-stage" id="character-crop-stage"><img id="character-crop-image" alt="Thumbnail crop preview" draggable="false" /></div>
      <div class="banner-crop-phone" id="banner-crop-phone" hidden><div class="character-crop-stage" id="banner-crop-phone-stage"><img alt="" draggable="false" /></div>On a phone</div>
      <label class="character-crop-zoom">Zoom<input type="range" id="character-crop-zoom" min="1" max="3" step="0.01" value="1" /></label>
      <div class="modal-actions"><button type="button" class="btn btn-ghost gloss" id="character-crop-reset">Reset crop</button><span class="spacer"></span><button class="btn btn-ghost gloss" type="button" data-close>Cancel</button><button class="btn btn-primary gloss" type="button" id="character-crop-save">Use thumbnail</button></div>
    </div>
  </dialog>

  <dialog class="modal ed-modal character-edit-modal" id="character-edit-modal" aria-labelledby="character-edit-title">
    <form class="inq-form" id="character-edit-form">
      <div class="modal-head"><h2 id="character-edit-title">Edit character</h2><button class="lb-btn modal-close" type="button" data-close aria-label="Close">✕</button></div>
      <label>Character name<input type="text" id="character-edit-name" maxlength="120" required placeholder="Character name" /></label>
      <label>Character created by<select id="character-edit-creator"><option value="unknown">Rather not say</option><option value="me">Me</option><option value="other">Someone else</option></select></label>
      <label id="character-edit-credit-wrap" hidden>Creator name<input type="text" id="character-edit-credit" maxlength="120" placeholder="Name or handle" /></label>
      <label>Character folder<select id="character-edit-folder"></select></label>
      <div class="character-edit-thumbs">
        <div class="character-edit-thumb"><span class="character-edit-thumb-label">Dull colored thumbnail <small>dark mode</small></span><button type="button" class="btn btn-ghost gloss" id="character-edit-thumbnail" data-thumb-tone="dull">Choose thumbnail</button><small class="muted" id="character-edit-thumbnail-summary">Automatic thumbnail</small></div>
        <div class="character-edit-thumb"><span class="character-edit-thumb-label">Light colored thumbnail <small>light mode</small></span><button type="button" class="btn btn-ghost gloss" id="character-edit-thumbnail-light" data-thumb-tone="light">Choose thumbnail</button><small class="muted" id="character-edit-thumbnail-light-summary">Automatic thumbnail</small></div>
      </div>
      <small class="muted">Not chosen: the newest artwork of that color tagged with this character.</small>
      <small class="muted">Characters can belong to someone else. They appear in All and in their assigned category or folder, and you can tag them on any artwork.</small>
      <div class="ed-float"><div class="modal-actions ed-actions"><span class="spacer"></span><button type="button" class="btn btn-ghost gloss" data-close>Cancel</button><button type="submit" class="btn btn-primary gloss" id="character-edit-save">Save character</button></div></div>
    </form>
  </dialog>

  <dialog class="modal ed-modal character-tags-modal" id="character-tags-modal" aria-labelledby="character-tags-title">
    <div class="inq-form">
      <div class="modal-head"><h2 id="character-tags-title">Tag characters</h2><button class="lb-btn modal-close" type="button" data-close aria-label="Close">✕</button></div>
      <p class="muted small">Select as many characters as you like. Search the list or add a new name.</p>
      <input type="search" id="character-tag-search" placeholder="Search characters" aria-label="Search characters" autocomplete="off" />
      <div class="character-tag-add"><input type="text" id="character-tag-new-name" maxlength="120" placeholder="Add a character name" aria-label="New character name" /><button type="button" class="btn btn-ghost gloss" id="character-tag-add-name">Add</button></div>
      <p class="muted small" id="character-tag-selected-count"></p>
      <div class="character-tag-list" id="character-tag-list"></div>
      <div class="ed-float"><div class="modal-actions ed-actions"><button type="button" class="btn btn-ghost gloss" id="character-tag-clear">Clear characters</button><span class="spacer"></span><button type="button" class="btn btn-ghost gloss" data-close>Cancel</button><button type="button" class="btn btn-primary gloss" id="character-tag-apply">Apply selection</button></div></div>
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
      <form class="confirm-pass" id="confirm-pass" hidden>
        <label>Type your password to delete<input type="password" id="confirm-pass-input" autocomplete="current-password" placeholder="Password" /></label>
        <p class="form-error" id="confirm-pass-error" role="alert" hidden></p>
      </form>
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
  /** "Are you sure?" window. Deleting (forever) needs your password, so a stray click can't remove anything. */
  function ask({ title, text = "", yes = "Delete", no = "Cancel", danger = true, forever = false, imgs = [] }) {
    const d = $("#confirm-modal"), btn = $("#confirm-yes"), pass = $("#confirm-pass-input"), err = $("#confirm-pass-error");
    $("#confirm-title").textContent = title;
    $("#confirm-text").textContent = text; $("#confirm-text").hidden = !text;
    $("#confirm-warn").hidden = !forever;
    $("#confirm-pass").hidden = !forever;
    pass.value = ""; err.hidden = true;
    $("#confirm-imgs").innerHTML = imgs.slice(0, 5).map((u) => `<img src="${esc(u)}" alt="" />`).join("") + (imgs.length > 5 ? `<b>+${imgs.length - 5}</b>` : "");
    btn.textContent = yes; $("#confirm-no").textContent = no;
    btn.className = `btn gloss ${danger ? "btn-danger-solid" : "btn-primary"}`;
    btn.disabled = forever; // until the password is typed
    pass.oninput = () => { btn.disabled = !pass.value; err.hidden = true; };
    const confirm = async () => {
      if (!forever) return d.close("yes");
      if (!pass.value || btn.dataset.busy) return;
      btn.dataset.busy = "1"; btn.disabled = true; btn.textContent = "Checking…";
      const { error } = await sb.auth.signInWithPassword({ email: cfg.ADMIN_EMAIL, password: pass.value });
      delete btn.dataset.busy; btn.textContent = yes;
      if (!error) return d.close("yes");
      btn.disabled = !pass.value;
      err.textContent = /invalid/i.test(error.message) ? "That's not your password, so nothing was deleted." : `Couldn't check it: ${error.message}`;
      err.hidden = false;
      $("#confirm-pass").classList.remove("shake"); $("#confirm-pass").offsetWidth; $("#confirm-pass").classList.add("shake");
      pass.select();
    };
    btn.onclick = confirm;
    $("#confirm-pass").onsubmit = (e) => { e.preventDefault(); confirm(); }; // Enter in the password box
    $("#confirm-no").onclick = () => d.close();
    d.returnValue = "";
    d.showModal();
    (forever ? pass : $("#confirm-no")).focus(); // otherwise pressing Enter by accident cancels
    return new Promise((done) => d.addEventListener("close", () => { pass.value = ""; done(d.returnValue === "yes"); }, { once: true }));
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
  /* Android: the buttons that date a post from its file open the device's own file browser, which keeps the file's real name
     and modified date. (The usual button can end up in the gallery, which renames the file and gives today's date.) */
  const PICTURE_EXT = { "image/png": [".png"], "image/jpeg": [".jpg", ".jpeg"], "image/webp": [".webp"], "image/gif": [".gif"] };
  let plainPicker = false; // the file browser couldn't open: use the usual button from then on
  async function openRealFiles(input) {
    let handles;
    try {
      handles = await window.showOpenFilePicker({ multiple: input.multiple, types: [{ description: "Pictures", accept: PICTURE_EXT }] });
    } catch (err) {
      if (err?.name === "AbortError") return; // closed without choosing
      console.warn("File browser unavailable:", err);
      plainPicker = true;
      return setTimeout(() => input.click()); // once this tap is over: a click during a click is ignored
    }
    try {
      const picked = new DataTransfer();
      for (const h of handles) {
        const f = await h.getFile();
        const type = f.type || Object.keys(PICTURE_EXT).find((t) => PICTURE_EXT[t].some((x) => f.name.toLowerCase().endsWith(x))) || "";
        picked.items.add(f.type ? f : new File([f], f.name, { type, lastModified: f.lastModified }));
      }
      input.files = picked.files;
      pickedWith = "file browser";
      input.dispatchEvent(new Event("change", { bubbles: true })); // from here it's an ordinary upload
    } catch (err) { fail(err, "Couldn't open that picture: "); }
  }
  document.addEventListener("click", (e) => {
    if (!e.target.matches?.("#ed-post-file, #quick-file, #svc-upload, #pick-character-files")) return;
    pickedWith = "usual button";
    if (!ANDROID || plainPicker || !window.showOpenFilePicker) return;
    e.preventDefault();
    openRealFiles(e.target);
  }, true);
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
    if (E.site.to_finish) { // a Quick post leaves "To finish" once it's shown to visitors (or deleted)
      for (const id of Object.keys(E.site.to_finish)) if (!E.arts.some((a) => a.id === id && !a.show_in_gallery)) delete E.site.to_finish[id];
    }
    E.arts.sort((a, b) => a.position - b.position);
    E.services.sort((a, b) => a.position - b.position);
    E.subcats.sort((a, b) => a.position - b.position);
    DATA.artworks = Rette.byYear(E.arts.map(Rette.fromDbArtwork));
    DATA.subcategories = E.subcats;
    DATA.queue = E.queue;
    DATA.site = E.site;
    DATA.services = E.services.map((s) => ({
      ...s, includes: s.includes || [],
      photos: Rette.servicePhotos(DATA.artworks, s.id),
    }));
  }
  /** Draws the page again from the draft (keeps your scroll position). */
  function redraw() { applyDraft(); refresh(); touch(); }

  /* ---------------- unsaved changes ---------------- */
  function snapshot() { ORIG = clone(E); }

  /* what changed since the last save, in words (the list behind "3 unsaved changes") */
  const ROW_KIND = { arts: "Artwork", services: "Service", subcats: "Folder", queue: "Queue request", notes: "Private note" };
  const ROW_FIELD = {
    title: "title", description: "description", year: "year", category: "category", subcategory_id: "folder", framing: "framing",
    tone: "color tone", has_background: "background", service_id: "service", service_position: "order in its service", position: "order",
    image_path: "picture", photos: "pictures", show_in_gallery: "shown in the gallery", client_type: "client", client_name: "client",
    cta_service: "button", created_at: "upload date", name: "name", parent_id: "place (moved)", hidden: "hidden from visitors",
    price: "price", price_prefix: "price", currency: "price", includes: "what's included", notes: "notes", status: "status", group_label: "group",
    note: "note", proofs: "proofs", artwork_id: "linked artwork", started_at: "start date", completed_at: "finish date", code: "number", via: "where it came from",
  };
  /** site settings kept per artwork id: shown on that artwork's line */
  const SITE_PER_ART = { artwork_dates: "date", artwork_other_tones: "color tone", artwork_sources: "commission source", artwork_projects: "project",
    artwork_characters: "characters", artwork_quality: "picture quality", oc_credits: "OC credit", banner_crops: "banner crop", to_finish: "“to finish” mark" };
  const SITE_LABEL = { texts: "Page wording", featured: "Featured on Home", projects: "Projects", proofs: "Progress proofs", payment: "Payment details",
    contact: "Contact details", profile: "Profile", rules: "Guidelines", character_registry: "Characters", character_folders: "Where characters are placed",
    character_thumbnails: "Character pictures (dark mode)", character_thumbnails_light: "Character pictures (light mode)", folder_thumbnails: "Folder thumbnails",
    other_tone_labels: "Saved “Other” kinds", ...Object.fromEntries(Object.entries(SITE_PER_ART).map(([k, v]) => [k, `Artwork ${v}s`])) };
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  /** null for nothing, an empty list or an empty box (made in passing, not a real change) */
  const norm = (v) => (v == null || (typeof v === "object" && !Object.keys(v).length) ? null : v);
  const keysOf = (a, b) => [...new Set([...Object.keys(a || {}), ...Object.keys(b || {})])];
  const human = (k) => k.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
  function changeList() {
    if (!E || !ORIG) return [];
    const out = [], byKey = new Map();
    const add = (c) => { out.push(c); byKey.set(`${c.key}:${c.id}`, c); return c; };
    const rowName = {
      arts: (r) => r.title || "Untitled", services: (r) => r.name || "Untitled service", subcats: (r) => r.name || "Untitled folder",
      queue: (r) => `#${r.code || "?"}${r.service_name ? ` · ${r.service_name}` : ""}`,
      notes: (r) => { const q = E.queue.find((x) => x.id === r.id) || ORIG.queue.find((x) => x.id === r.id); return q ? `on request #${q.code}` : "on a request"; },
    };
    for (const key of Object.keys(ROW_KIND)) {
      const before = new Map(ORIG[key].map((r) => [r.id, r])), now = new Set();
      E[key].forEach((r) => {
        now.add(r.id);
        const o = before.get(r.id);
        if (!o) return add({ key, id: r.id, kind: ROW_KIND[key], name: rowName[key](r), status: "added", fields: new Set() });
        const fields = keysOf(o, r).filter((k) => !same(norm(o[k]), norm(r[k])));
        if (fields.length) add({ key, id: r.id, kind: ROW_KIND[key], name: rowName[key](r), status: "edited", fields: new Set(fields.map((k) => ROW_FIELD[k] || human(k).toLowerCase())) });
      });
      before.forEach((r, id) => { if (!now.has(id)) add({ key, id, kind: ROW_KIND[key], name: rowName[key](r), status: "removed", fields: new Set() }); });
    }
    for (const k of keysOf(ORIG.site, E.site)) {
      const was = norm(ORIG.site[k]), is = norm(E.site[k]);
      if (same(was, is)) continue;
      if (SITE_PER_ART[k]) { // put it on the artwork's own line
        const loose = keysOf(was, is).filter((id) => !same(was?.[id] ?? null, is?.[id] ?? null)).filter((id) => {
          const art = E.arts.find((a) => a.id === id);
          if (!art) return !byKey.has(`arts:${id}`); // a deleted artwork already has its own line
          const line = byKey.get(`arts:${id}`) || add({ key: "arts", id, kind: "Artwork", name: art.title || "Untitled", status: "edited", fields: new Set() });
          if (line.status === "edited") line.fields.add(SITE_PER_ART[k]);
          return false;
        });
        if (!loose.length) continue; // otherwise it belongs to no artwork: listed on its own below
      }
      if (k === "texts") {
        const n = keysOf(was, is).filter((t) => !same(was?.[t] ?? null, is?.[t] ?? null)).length;
        add({ key: "site", id: k, kind: "Page", name: SITE_LABEL[k], status: "edited", fields: new Set([plural(n, "place")]) });
      } else if (k === "character_registry") {
        keysOf(was, is).filter((c) => !same(was?.[c] ?? null, is?.[c] ?? null)).forEach((c) => add({
          key: "character", id: c, kind: "Character", name: is?.[c]?.name || was?.[c]?.name || c,
          status: !was?.[c] ? "added" : !is?.[c] ? "removed" : "edited", fields: new Set() }));
      } else add({ key: "site", id: k, kind: "Page", name: SITE_LABEL[k] || human(k), status: "edited", fields: new Set() });
    }
    return out;
  }
  const changeCount = () => changeList().length;

  /* the list itself: click "N unsaved changes" in the bar */
  document.body.insertAdjacentHTML("beforeend", `<section class="ed-changes" id="ed-changes" role="dialog" aria-label="Unsaved changes" hidden>
    <header><b id="ed-changes-title">Unsaved changes</b><button type="button" class="lb-btn" id="ed-changes-close" aria-label="Close">✕</button></header>
    <ul id="ed-changes-list"></ul>
    <p class="muted small">Visitors see these after you press <b>Save page</b>. <b>Cancel</b> undoes all of them.</p>
  </section>`);
  const STATUS_WORD = { added: "Added", removed: "Deleted", edited: "Changed" };
  function renderChanges() {
    const list = changeList();
    $("#ed-changes-title").textContent = plural(list.length, "unsaved change");
    const order = { Page: 0, Artwork: 1, Folder: 2, Character: 3, Service: 4, "Queue request": 5, "Private note": 6 };
    $("#ed-changes-list").innerHTML = list.sort((a, b) => (order[a.kind] ?? 9) - (order[b.kind] ?? 9)).map((c) => {
      const art = c.key === "arts" && c.status !== "removed" && E.arts.find((a) => a.id === c.id);
      const pic = art ? `<img src="${esc(src(art.image_path))}" alt="" loading="lazy" />` : `<span class="ed-change-ico" aria-hidden="true">${c.kind === "Folder" ? ICON.folder : c.status === "removed" ? "✕" : "•"}</span>`;
      const go = c.status === "removed" ? "" : ["arts", "services", "subcats", "queue"].includes(c.key)
        ? `<button type="button" class="ed-change-go" data-change-go="${esc(c.key)}" data-id="${esc(c.id)}">${c.key === "subcats" ? "Go to" : "Open"}</button>` : "";
      const what = c.status === "edited" && c.fields.size ? `: ${[...c.fields].join(", ")}` : "";
      return `<li class="is-${c.status}">${pic}<span class="ed-change-text"><small>${esc(c.kind)} · ${STATUS_WORD[c.status]}${esc(what)}</small><b>${esc(c.name)}</b></span>${go}</li>`;
    }).join("") || `<li class="ed-change-none">Nothing to save.</li>`;
  }
  function placeChanges() {
    const bar = $("#ed-bar").getBoundingClientRect();
    $("#ed-changes").style.bottom = `${Math.max(8, innerHeight - bar.top + 10)}px`;
  }
  function toggleChanges(open = $("#ed-changes").hidden) {
    if (open && !changeCount()) return;
    $("#ed-changes").hidden = !open;
    $("#ed-status").setAttribute("aria-expanded", open);
    if (open) { renderChanges(); placeChanges(); }
  }
  $("#ed-status").addEventListener("click", () => toggleChanges());
  $("#ed-changes-close").addEventListener("click", () => toggleChanges(false));
  document.addEventListener("click", (e) => { if (!$("#ed-changes").hidden && !e.target.closest("#ed-changes, #ed-status")) toggleChanges(false); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("#ed-changes").hidden && !$("dialog[open]")) toggleChanges(false); });
  addEventListener("resize", () => { if (!$("#ed-changes").hidden) placeChanges(); });
  $("#ed-changes-list").addEventListener("click", (e) => {
    const b = e.target.closest("[data-change-go]");
    if (!b) return;
    const { changeGo: key, id } = b.dataset;
    toggleChanges(false);
    if (key === "arts") { const r = E.arts.find((a) => a.id === id); if (r) openArt(r); }
    else if (key === "services") { const s = E.services.find((x) => x.id === id); if (s) openService(s); }
    else if (key === "subcats") { const f = E.subcats.find((x) => x.id === id); if (f) location.hash = `#artwork/${f.category}/${f.id}`; }
    else if (key === "queue") { const q = E.queue.find((x) => x.id === id); if (q) openQueueEntry(q); }
  });

  function updateBar() {
    if (!E) return;
    const n = changeCount();
    $("#ed-status").textContent = saving || (n ? `${plural(n, "unsaved change")}` : "Everything is saved");
    $("#ed-status").disabled = !n || !!saving;
    $("#ed-status").title = n && !saving ? "See what you changed" : "";
    $("#ed-save").disabled = $("#ed-cancel").disabled = !n || !!saving;
    $("#ed-bar").classList.toggle("is-dirty", n > 0 && !saving);
    const fin = finishIds().length;
    $("#ed-finish").hidden = !fin;
    $("#ed-finish").textContent = `To finish · ${fin}`;
    if (!n || saving) toggleChanges(false);
    else if (!$("#ed-changes").hidden) { renderChanges(); placeChanges(); } // keeps up while it's open
  }
  let barTimer;
  function touch() { clearTimeout(barTimer); barTimer = setTimeout(updateBar, 150); }

  /* =========================================================
     OPENING: gate → load → edit mode
     ========================================================= */
  let afterLogin = null;
  function openGate(passwordOnly = false, then = enter) {
    afterLogin = then;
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
  /** quick: straight to Quick post (the tablet app), asking only for the password if you're signed out */
  async function start(quick = false) {
    if (E) return quick && openQuick();
    if (starting) return;
    if (!sb) return say("The editor isn't connected yet: fill in config.js first.", true);
    starting = true;
    const then = quick ? async () => { await enter(); if (E) openQuick(); } : enter;
    try {
      const { data } = await sb.auth.getSession();
      if (data.session) await then(); else openGate(quick, then);
    } finally { starting = false; }
  }

  async function enter() {
    say("Opening the editor…");
    const [a, s, c, sub, queue, qNotes] = await Promise.all([
      sb.from("artworks").select("*").order("position").order("created_at", { ascending: false }),
      sb.from("services").select("*").order("position"),
      sb.from("site_content").select("value").eq("key", "site").maybeSingle(),
      sb.from("subcategories").select("*").order("position"),
      sb.from("queue").select("*").order("created_at"),
      sb.from("queue_notes").select("*"),
    ]);
    const bad = [a, s, c, sub, queue, qNotes].find((r) => r.error);
    if (bad) return fail(bad.error, "Couldn't load your content: "); // never edit on top of something that didn't load
    E = {
      arts: a.data,
      services: s.data.map((r) => ({ ...r, includes: r.includes || [] })),
      subcats: sub.data,
      queue: queue.data,
      notes: qNotes.data.map((r) => ({ id: r.queue_id, note: r.note || "" })), // private: never sent to visitors
      site: Rette.mergeSite(c.data?.value),
    };
    snapshot();
    EDITING = true;
    document.documentElement.classList.add("is-editing");
    sessionStorage.setItem("rette-editing", "1");
    if (!$('link[rel="manifest"]')) document.head.append(Object.assign(document.createElement("link"), { rel: "manifest", href: "manifest.webmanifest" })); // Chrome on the tablet can install Quick post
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
    decorateFolders();
    decorateCharacters();
    decorateQueue();
    decorateExtras();
    syncSelect();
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
    if (selecting) {
      const f = e.target.closest?.("#gallery .art[data-id]");
      if (f && e.target === f && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); e.stopPropagation(); pickFig(f, e.shiftKey); return; }
      if (e.key === "Escape" && !el && !document.querySelector("dialog[open]")) { e.preventDefault(); setSelecting(false); return; }
    }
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
    if (selecting && !e.target.closest(".ed-art-tools, [data-flip]")) { // selecting: a click ticks the artwork instead of opening it
      const f = e.target.closest("#gallery .art[data-id]");
      if (f) { e.preventDefault(); e.stopPropagation(); pickFig(f, e.shiftKey); return; }
    }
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
    "payment.flows": { title: "", kind: "regular", note: "", steps: [{ text: "You send your request", pay: false }, { text: "Pay", pay: true }, { text: "You get the final artwork", pay: false }] },
    "payment.flows.#.steps": { text: "", pay: false },
    "projects.items": { title: "", kind: "video", posted: "", primary_url: "", description: "", credits: "", photos: [], albums: [], featured: true },
    "participation.items": { title: "", role: "", owner: "", posted: "", primary_url: "", description: "" },
    "videos.items": { title: "", posted: "", primary_url: "", description: "" },
  };
  const ADD_LABEL = {
    "profile.stats": "Add stat", "contact.socials": "Add social link", "contact.platforms": "Add platform",
    "rules.sections": "Add section", "payment.method_groups": "Add group", "payment.support_qr": "Add QR code",
    "payment.flows": "Add process", "payment.flows.#.steps": "Add step",
    "projects.items": "Add project",
    "participation.items": "Add participation", "videos.items": "Add video",
  };
  const fieldsOf = (box) => (box.dataset.fields || "").split("|").filter(Boolean).map((f) => {
    const [key, label, type = "text"] = f.split(":");
    return type === "projectkind" ? { key, label, type: "select", options: [["video", "Video"], ["book", "Book / manga"]] } : { key, label, type };
  });
  const TEXT_HINTS = {
    description: "What the project is, who it was for…\n\nOriginal song\nhttps://www.nicovideo.jp/watch/sm…",
    credits: "music, lyrics: niki\nvocals: Namine Ritsu\nillust / video: rette\nOriginal — https://youtu.be/…",
  };
  const TEXT_TIPS = {
    description: "Type @ to mention a character, then pick it from the list. Links on their own line show as a card with a thumbnail; the line above a link becomes its title.",
    credits: "One per line. “Role: name” lines line up as a credit list. Add a link to any line to show it as a card with a thumbnail.",
  };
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
          ? `<span class="ed-btn ${obj.pay ? "is-on" : ""}" role="button" tabindex="0" data-act="pay" title="${obj.pay ? "Payment step (locked until paid). Click to make it a normal step" : "Click to make this a payment step"}">${obj.pay ? "🔒" : "🔓"}</span>`
          : box.dataset.extra === "peso"
            ? `<span class="ed-btn ed-wide ${isPesoGroup(obj) ? "is-on" : ""}" role="button" tabindex="0" data-act="peso" title="${isPesoGroup(obj) ? "These methods pay the peso (₱) price. Click to make them pay the dollar price" : "These methods pay the dollar price. Click to make them pay the peso (₱) price"}">${isPesoGroup(obj) ? "₱ peso price" : "$ dollar price"}</span>`
          : box.dataset.extra === "artlink"
            ? `<span class="ed-btn ${obj.artwork_id ? "is-on" : ""}" role="button" tabindex="0" data-act="proof-link" title="${obj.artwork_id ? "Linked to an artwork. Click to change or unlink" : "Link to its artwork, so visitors can go from one to the other (and it shows on the queue)"}">🔗</span>`
          : box.dataset.extra === "kind"
            ? `<span class="ed-btn ed-wide" role="button" tabindex="0" data-act="kind" title="Which service pages show this process">For: ${{ regular: "regular services", skeb: "Skeb / Surprise", none: "no service" }[flowKind(obj)]}</span>`
          : box.dataset.extra === "project"
            ? `<span class="ed-btn ed-wide ${obj.featured === false ? "" : "is-on"}" role="button" tabindex="0" data-act="project-feature" title="${obj.featured === false ? "Show this project on Home" : "Remove this project from Home features"}">${obj.featured === false ? "☆ Home" : "★ Featured"}</span>` : "";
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
        <span class="ed-btn" role="button" tabindex="0" data-act="art-edit" title="Edit this artwork">${ICON.pencil}</span>
        <span class="ed-btn" role="button" tabindex="0" data-act="art-move" title="Move to another folder or category">${ICON.move}</span>
        <span class="ed-btn" role="button" tabindex="0" data-act="art-hide" title="${row.show_in_gallery ? "Hide from visitors" : "Show to visitors again"}">${row.show_in_gallery ? ICON.eye : ICON.eyeOff}</span>
        <span class="ed-btn ed-x" role="button" tabindex="0" data-act="art-del" title="Delete this post">✕</span></span>
        ${inGallery ? `<span class="ed-pick-mark" aria-hidden="true"></span>` : ""}
        ${fig.classList.contains("is-off") ? `<span class="ed-ui ed-off-badge">${fig.hasAttribute("data-undated") ? "Hidden: only a year. Add a month to show it" : row.show_in_gallery ? "Hidden with its folder" : E.site.to_finish?.[row.id] ? "To finish: hidden from visitors" : "Hidden from visitors"}</span>` : ""}`);
    });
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
      $(".art-bar").insertAdjacentHTML("afterend", `
        <div class="ed-ui ed-gallery-tools" id="ed-gallery-tools">
          <label class="btn btn-primary gloss">＋ Post new artwork<input type="file" id="ed-post-file" accept="${IMG_TYPES}" multiple hidden /></label>
          <button class="btn btn-ghost gloss" type="button" data-act="folder-new">＋ New folder</button>
          <span class="muted small">New posts and folders go into the folder you're in. Drop pictures anywhere on this page to post them. ${ICON.move} move to a folder · ${ICON.eye} hide from visitors.</span>
        </div>`);
    }
    if (!$("#ed-feat")) $(".hero").insertAdjacentHTML("beforeend", `<button type="button" class="ed-ui ed-add ed-feat" id="ed-feat" data-act="feat"></button>`);
    $("#ed-feat").innerHTML = `★ Home pictures: ${FEAT_NAME[E.site.featured?.mode || "order"]} · change`;
    if (!$("#lb-edit")) $("#lightbox .lb-stage").insertAdjacentHTML("beforeend", // a pencil on the picture in the viewer: edit this artwork
      `<button type="button" class="ed-ui ed-btn lb-edit" id="lb-edit" data-act="lb-edit" title="Edit this artwork" aria-label="Edit this artwork">${ICON.pencil}<span>Edit</span></button>`);
    if (!$("#lb-low")) { // one tap marks it as low quality, in the viewer and in the full quality view
      const low = (id) => `<button type="button" class="ed-ui ed-btn ed-low" id="${id}" data-act="low-quality" aria-pressed="false" title="Mark as low quality, or take the mark off">${BROKEN_PIC}<span>Low quality</span></button>`;
      $("#lightbox .lb-stage").insertAdjacentHTML("beforeend", low("lb-low"));
      $("#zoom").insertAdjacentHTML("beforeend", low("zoom-low"));
      syncLbQuality();
    }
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
      case "project-feature": {
        const project = listAt(path)[item.dataset.i];
        project.featured = project.featured === false;
        return redraw();
      }
      case "project-edit": {
        const at = (E.site.projects?.items || []).findIndex((p) => p.id === b.dataset.projectId);
        if (at < 0) return;
        return editItem($("#projects-grid"), "projects.items", at); // its arrows go through all your projects
      }
      case "tone": {
        const o = listAt(path)[item.dataset.i];
        o.tone = TONES[(TONES.findIndex(([t]) => t === (o.tone || "")) + 1) % TONES.length][0];
        return redraw();
      }
      case "proof-link": {
        const o = listAt(path)[item.dataset.i];
        const id = await pickArtwork(o, { title: "Link this proof to an artwork", none: !!o.artwork_id,
          hint: "Visitors can open the artwork from this proof, and the proof from the artwork. If a completed queue card has the same artwork, its proof button shows this too." });
        if (id === null) return; // cancelled
        o.artwork_id = id || null;
        say(id ? "Linked. Press Save page to keep it." : "Unlinked.");
        return redraw();
      }
      case "pay": { const o = listAt(path)[item.dataset.i]; o.pay = !o.pay; return redraw(); }
      case "peso": { const o = listAt(path)[item.dataset.i]; o.peso = !isPesoGroup(o); return redraw(); }
      case "kind": { const o = listAt(path)[item.dataset.i], order = ["regular", "skeb", "none"]; o.kind = order[(order.indexOf(flowKind(o)) + 1) % 3]; return redraw(); }
      case "prop": return editProp(b._for);
      case "art-edit": return openArt(artOf(b));
      case "art-hide": return toggleHidden(artOf(b));
      case "art-del": return deleteArt(artOf(b));
      case "svc-edit": return openService(E.services.find((s) => s.id === b.closest("[data-id]").dataset.id));
      case "svc-edit-here": return openService(E.services.find((s) => s.id === currentRoute().arg));
      case "svc-del": return deleteService(E.services.find((s) => s.id === b.closest("[data-id]").dataset.id));
      case "svc-new": return openService(null);
      case "feat": return openFeatured();
      case "art-move": return moveArt(artOf(b));
      case "select-mode": return setSelecting(b.id === "ed-select-btn"); // "Select artworks" starts (or goes back to it), "Done" ends
      case "sel-all": openFigs().forEach((f) => picked.add(f.dataset.id)); return syncSelect();
      case "sel-clear": picked.clear(); lastPicked = null; return syncSelect();
      case "sel-edit": return openBulk();
      case "folder-new": return newFolder();
      case "q-add": return openQueueEntry(null, "other");
      case "q-add-vgen": return openQueueEntry(null, "vgen");
      case "q-edit": return openQueueEntry(qRow(b));
      case "q-del": return deleteQueueEntry(qRow(b));
      case "q-next": case "q-back": { const x = qRow(b), order = qOrder(x); return setStatus(x, order[order.indexOf(x.status) + (kind === "q-next" ? 1 : -1)]); }
      case "folder-rename": return renameFolder(folderOfCard(b));
      case "folder-thumbnail": return chooseFolderThumbnail(folderOfCard(b));
      case "character-edit": return openCharacterEditor(b.dataset.characterKey, b.dataset.characterName);
      case "character-new": return openCharacterEditor("", "");
      case "character-photos": return openCharacterPhotoPicker(b.dataset.characterName || routeCharacter);
      case "folder-hide": return toggleFolder(folderOfCard(b));
      case "folder-move": return moveFolder(folderOfCard(b));
      case "folder-del": return deleteFolder(folderOfCard(b));
      case "lb-edit": {
        const row = E.arts.find((a) => a.id === lbList[lbIndex]?.id);
        if (!row) return say("This picture isn't an artwork post. Client proofs are edited on their own page.");
        $("#lightbox").close();
        return openArt(row, false, [...new Set(lbList.map((x) => x?.id).filter(Boolean))]); // the arrows go through what the viewer was showing
      }
      case "low-quality": {
        if (zoom.classList.contains("is-edit-view")) { // opened from the artwork window: this is that window's switch (kept with Done)
          const low = ($("#f-quality").checked = !$("#f-quality").checked);
          $("#zoom-low").setAttribute("aria-pressed", String(low));
          return say(`${low ? "Marked as low quality" : "No longer marked as low quality"}. Press Done, then Save page to keep it.`);
        }
        const row = E.arts.find((a) => a.id === lbList[lbIndex]?.id);
        if (!row) return;
        const low = !qualityOf(row.id);
        setQuality(row.id, low);
        redraw();
        syncLbQuality();
        return say(`${low ? "Marked as low quality" : "No longer marked as low quality"}. Press Save page to keep it.`);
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
    const fresh = clone(NEW[shape(path)] || Object.fromEntries(fieldsOf(box).map((f) => [f.key, ""])));
    if (shape(path) === "projects.items") { fresh.id = uid(); fresh.posted = todayISO(); } // a new project is posted today (changeable)
    if (shape(path) === "participation.items" || shape(path) === "videos.items") fresh.posted = todayISO();
    arr.push(fresh);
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
  /* the item window's arrows: set up the first time it opens (its markup is made with the editor) */
  let itemStepper = null;
  /** A list item's name, for the arrows' tooltips. */
  const itemName = (o) => String(o?.title || o?.name || o?.label || o?.handle || o?.value || "").trim();
  /**
   * Opens the item window. Resolves to the new values, or null if cancelled.
   * nav (optional): { at, total, title(dir) } shows ‹ › arrows. Pressing one checks the fields like Done and resolves without closing the window;
   * the result then has .step (-1 or 1), and no values when nothing was changed. The caller opens the next item in the same window.
   */
  function itemWindow(title, fields, values, nav = null) {
    const d = $("#item-modal");
    itemStepper ??= addStepper(d, "item");
    $("#item-title").textContent = title;
    $("#item-error").hidden = true;
    const staged = {};
    const albumField = fields.find((f) => f.type === "albums");
    const draft = albumField ? { albums: (values.albums || []).map((a) => ({ ...a })), photos: (values[albumField.key] || []).map((p) => ({ ...p })) } : null;
    const albumOf = (ph) => (ph.album && draft.albums.some((a) => a.id === ph.album) ? ph.album : "");
    const paintAlbums = () => {
      const body = $("[data-albums-body]", d);
      if (!body) return;
      const groups = [{ id: "", name: draft.albums.length ? "Not in an album" : "Photos" }, ...draft.albums];
      const moveTo = (ph, i) => draft.albums.length ? `<select class="album-move" data-photo-album="${i}" aria-label="Album for photo ${i + 1}">${groups.map((g) => `<option value="${esc(g.id)}" ${albumOf(ph) === g.id ? "selected" : ""}>${esc(g.id ? g.name || "Untitled album" : "No album")}</option>`).join("")}</select>` : "";
      const photoTile = (ph, i, n, count) => `<figure><span class="ed-photo">
          ${i === 0 ? '<span class="project-image-cover">Cover</span>' : `<button type="button" class="image-cover" data-photo-cover="${i}" title="Use as the project's cover" aria-label="Use photo ${i + 1} as the cover">★</button>`}
          <img src="${esc(src(ph.path))}" alt="" />
          <button type="button" class="image-remove" data-photo-remove="${i}" aria-label="Remove photo ${i + 1}">×</button>
          <span class="image-order"><button type="button" data-photo-move="-1" data-photo-index="${i}" aria-label="Move earlier" ${n === 0 ? "disabled" : ""}>←</button><button type="button" data-photo-move="1" data-photo-index="${i}" aria-label="Move later" ${n === count - 1 ? "disabled" : ""}>→</button></span></span>
          ${moveTo(ph, i)}
        </figure>`;
      body.innerHTML = groups.map((g, gi) => {
        const inside = draft.photos.map((ph, i) => [ph, i]).filter(([ph]) => albumOf(ph) === g.id);
        if (!g.id && !inside.length && draft.albums.length) return "";
        return `<section class="ed-album ${g.id ? "" : "is-loose"}" data-album-id="${esc(g.id)}">
          <header class="ed-album-head">${g.id ? `${FOLDER}<input type="text" data-album-name="${esc(g.id)}" value="${esc(g.name || "")}" placeholder="Album name" aria-label="Album name" />
            <span class="ed-album-tools"><button type="button" data-album-shift="-1" data-album-index="${gi - 1}" aria-label="Move album up" ${gi === 1 ? "disabled" : ""}>↑</button><button type="button" data-album-shift="1" data-album-index="${gi - 1}" aria-label="Move album down" ${gi === draft.albums.length ? "disabled" : ""}>↓</button><button type="button" class="is-danger" data-album-delete="${esc(g.id)}" title="Delete this album (its photos are kept, outside any album)">Delete</button></span>`
            : `<b>${esc(g.name)}</b>`}<small>${inside.length} photo${inside.length === 1 ? "" : "s"}</small></header>
          <div class="project-image-edit-grid">${inside.map(([ph, i], n) => photoTile(ph, i, n, inside.length)).join("")}
            <label class="image-add" title="Add photos${g.id ? " to this album" : ""}">＋<span>Add photos</span><input type="file" data-album-upload="${esc(g.id)}" accept="${IMG_TYPES}" multiple hidden /></label></div>
        </section>`;
      }).join("");
    };
    $("#item-fields").innerHTML = fields.map((f) => f.type === "qr" ? `
      <div class="qr-row" data-key="${f.key}">
        <span class="qr-thumb">${values[f.key] ? `<img src="${esc(src(values[f.key]))}" alt="" />` : "No QR yet"}</span>
        <div class="qr-fields"><span class="muted small">${esc(f.label)}. It's kept exactly as you upload it, so banking apps can read it.</span>
          <label class="btn btn-ghost gloss">${values[f.key] ? "Replace QR" : "Upload QR"}<input type="file" data-qr-file accept="image/png, image/jpeg, image/webp" hidden /></label></div>
      </div>` : f.type === "albums" ? `
      <fieldset class="ed-project-images"><legend>${esc(f.label)}</legend>
        <label>Project thumbnail<select data-key="cover_source"><option value="photo" ${values.cover_source !== "video" ? "selected" : ""}>Photo cover</option><option value="video" ${values.cover_source === "video" ? "selected" : ""}>Video thumbnail</option></select></label>
        <p class="muted small ed-hint">The first photo is the project's cover (★ picks another). Albums show as folders in the project's gallery: sketches, pages, behind the scenes…</p>
        <div data-albums-body></div>
        <button type="button" class="btn btn-ghost gloss ed-album-new" data-album-new>＋ New album</button>
      </fieldset>` : f.type === "select" ? `
      <label>${esc(f.label)}<select data-key="${f.key}">${f.options.map(([value, label]) => `<option value="${esc(value)}" ${String(values[f.key] ?? "") === String(value) ? "selected" : ""}>${esc(label)}</option>`).join("")}</select></label>` : `
      <label>${esc(f.label)}${f.type === "textarea"
        ? `<textarea data-key="${f.key}" rows="${albumField && ["credits", "description"].includes(f.key) ? 6 : 3}" ${albumField ? `placeholder="${esc(TEXT_HINTS[f.key] || "")}"` : ""}>${esc(values[f.key] || "")}</textarea>${albumField && TEXT_TIPS[f.key] ? `<small class="ed-hint muted">${TEXT_TIPS[f.key]}</small>` : ""}`
        : f.type === "date" ? `<input data-key="${f.key}" type="date" value="${esc(/^\d{4}-\d{2}-\d{2}$/.test(values[f.key] || "") ? values[f.key] : "")}" max="${todayISO()}" />`
        : `<input data-key="${f.key}" type="${f.type === "email" ? "email" : "text"}" value="${esc(values[f.key] || "")}" ${f.type === "url" ? 'inputmode="url" placeholder="https://"' : ""} />`}</label>`).join("");
    paintAlbums();
    if (albumField) { const about = $('textarea[data-key="description"]', d); if (about) attachMentions(about); } // a project's description can @mention characters
    $("#item-fields").onclick = (e) => {
      const b = e.target.closest("button");
      if (!b || !draft) return;
      const rows = draft.photos;
      if (b.hasAttribute("data-album-new")) {
        draft.albums.push({ id: uid(), name: `Album ${draft.albums.length + 1}` });
        paintAlbums();
        const last = $$("[data-album-name]", d).pop();
        last?.focus(); last?.select();
      } else if (b.dataset.albumDelete) {
        draft.albums = draft.albums.filter((a) => a.id !== b.dataset.albumDelete);
        rows.forEach((ph) => { if (ph.album === b.dataset.albumDelete) ph.album = ""; });
      } else if (b.dataset.albumShift) {
        const from = +b.dataset.albumIndex, to = from + +b.dataset.albumShift;
        [draft.albums[from], draft.albums[to]] = [draft.albums[to], draft.albums[from]];
      } else if (b.dataset.photoRemove) rows.splice(+b.dataset.photoRemove, 1);
      else if (b.dataset.photoCover) rows.unshift(...rows.splice(+b.dataset.photoCover, 1));
      else if (b.dataset.photoMove) { // swap with the next or previous photo of the same album
        const from = +b.dataset.photoIndex, step = +b.dataset.photoMove, here = albumOf(rows[from]);
        let to = from + step;
        while (to >= 0 && to < rows.length && albumOf(rows[to]) !== here) to += step;
        if (to >= 0 && to < rows.length) [rows[from], rows[to]] = [rows[to], rows[from]];
      } else return;
      if (!b.hasAttribute("data-album-new")) paintAlbums();
    };
    $("#item-fields").onchange = (e) => {
      const el = e.target;
      if (!draft) return;
      if (el.matches("[data-album-upload]")) {
        const good = usableImages(el.files);
        el.value = "";
        draft.photos.push(...good.map((file) => ({ path: stage(file), caption: "", album: el.dataset.albumUpload })));
        paintAlbums();
      } else if (el.matches("[data-photo-album]")) {
        draft.photos[+el.dataset.photoAlbum].album = el.value;
        paintAlbums();
      } else if (el.matches("[data-album-name]")) paintAlbums(); // the album pickers show the new name
    };
    $("#item-fields").oninput = (e) => {
      const el = e.target;
      if (!draft || !el.matches("[data-album-name]")) return;
      const album = draft.albums.find((a) => a.id === el.dataset.albumName);
      if (album) album.name = el.value;
    };
    $$("[data-qr-file]", d).forEach((input) => input.addEventListener("change", () => {
      const [file] = usableImages(input.files, ["png", "jpeg", "webp"]);
      input.value = "";
      if (!file) return;
      const row = input.closest(".qr-row");
      staged[row.dataset.key] = stage(file, true);
      $(".qr-thumb", row).innerHTML = `<img src="${esc(src(staged[row.dataset.key]))}" alt="" />`;
    }));
    d.returnValue = "";
    if (!d.open) d.showModal(); // already open when stepping to the next item
    d.scrollTop = 0;
    $("input:not([type=file]), textarea", d)?.focus();
    const itemState = () => formState($("#item-form")) + JSON.stringify([draft, staged]);
    const snap = itemState();
    return new Promise((done) => {
      /** The fields' values, checked. Null (with the reason shown) when one is wrong. */
      const collect = () => {
        $("#item-error").hidden = true;
        const out = { ...values, ...staged };
        $$("[data-key]:is(input, textarea, select)", d).forEach((el) => (out[el.dataset.key] = el.value.trim()));
        for (const f of fields) {
          if (f.type === "albums") {
            out.albums = draft.albums.map((a) => ({ id: a.id, name: (a.name || "").trim() || "Untitled album" }));
            out[f.key] = draft.photos.map((ph) => ({ ...ph, album: albumOf(ph) }));
            continue;
          }
          const v = out[f.key];
          const wrong = f.type === "url" && v && !webLink(v) ? `“${v}” doesn't look like a link.`
            : f.type === "email" && v && !isEmail(v) ? `“${v}” doesn't look like an email address.`
            : f.type === "date" && v && !/^\d{4}-\d{2}-\d{2}$/.test(v) ? "Pick the date from the calendar, or clear it." : "";
          if (wrong) { $("#item-error").textContent = wrong; $("#item-error").hidden = false; return null; }
          if (f.type === "url" && v) out[f.key] = webLink(v);
        }
        return out;
      };
      $("#item-form").onsubmit = (e) => {
        e.preventDefault();
        const out = collect();
        if (!out) return;
        done(out);
        d.close("done");
      };
      itemStepper.show(nav, async (dir) => {
        const out = itemState() === snap ? {} : collect(); // unchanged: nothing to keep
        if (!out) return;
        Object.defineProperty(out, "step", { value: dir }); // not copied onto the item
        done(out);
      });
      d.addEventListener("close", () => { if (d.returnValue !== "done") done(null); }, { once: true });
    });
  }
  /* ---------- @mentions of characters in a project's description, like tagging someone in a chat ----------
     Only a name picked from the suggestions becomes a mention. A mention then acts as one piece: Backspace removes it whole,
     the arrow keys jump over it, and changing a letter inside it turns it back into plain text. */
  let mentionEscape = false;
  function attachMentions(ta) {
    const d = ta.closest("dialog");
    if (d && !d._mentionCancel) { // Esc closes the suggestions, not the window
      d._mentionCancel = true;
      d.addEventListener("cancel", (e) => { if (mentionEscape) { mentionEscape = false; e.preventDefault(); e.stopImmediatePropagation(); } }, true);
    }
    const wrap = Object.assign(document.createElement("span"), { className: "mention-field" });
    const mirror = Object.assign(document.createElement("div"), { className: "mention-mirror" });
    const list = Object.assign(document.createElement("ul"), { className: "mention-list", id: "mention-list", hidden: true });
    mirror.setAttribute("aria-hidden", "true");
    list.setAttribute("role", "listbox");
    list.setAttribute("aria-label", "Characters");
    ta.before(wrap);
    wrap.append(mirror, ta, list);
    ta.setAttribute("aria-autocomplete", "list");
    ta.setAttribute("aria-controls", "mention-list");
    let matches = [], active = 0, at = -1;
    const tokens = () => [...ta.value.matchAll(MENTION_RE)].map((m) => ({ start: m.index, end: m.index + m[0].length, name: m[1] }));
    // the highlight behind the text: a copy of it with the same font and size, mentions marked
    const paint = () => {
      mirror.innerHTML = ta.value.split(MENTION_SPLIT).map((part, k) => (k % 2 ? `<mark>${esc(mentionToken(part))}</mark>` : esc(part))).join("") + " ";
      mirror.scrollTop = ta.scrollTop;
    };
    const fit = () => {
      const cs = getComputedStyle(ta);
      Object.assign(mirror.style, {
        top: `${ta.offsetTop + ta.clientTop}px`, left: `${ta.offsetLeft + ta.clientLeft}px`, width: `${ta.clientWidth}px`, height: `${ta.clientHeight}px`,
        paddingTop: cs.paddingTop, paddingRight: cs.paddingRight, paddingBottom: cs.paddingBottom, paddingLeft: cs.paddingLeft,
        fontFamily: cs.fontFamily, fontSize: cs.fontSize, fontWeight: cs.fontWeight, fontStyle: cs.fontStyle,
        lineHeight: cs.lineHeight, letterSpacing: cs.letterSpacing, wordSpacing: cs.wordSpacing, tabSize: cs.tabSize,
      });
      mirror.scrollTop = ta.scrollTop;
    };
    const resized = new ResizeObserver(fit);
    resized.observe(ta);
    d?.addEventListener("close", () => resized.disconnect(), { once: true });
    // a mention that no longer names a character (a letter changed, or half of it deleted) becomes plain text
    const clean = () => {
      const names = characterNameMap(), keep = new Set(), v = ta.value;
      tokens().forEach((t) => { if (names.has(characterFolderKey(t.name))) keep.add(t.start).add(t.end - 1); });
      let out = "", from = ta.selectionStart, to = ta.selectionEnd;
      const [a, b] = [from, to];
      for (let i = 0; i < v.length; i++) {
        if ((v[i] === MENTION_OPEN || v[i] === MENTION_CLOSE) && !keep.has(i)) { if (i < a) from--; if (i < b) to--; continue; }
        out += v[i];
      }
      if (out !== v) { ta.value = out; ta.setSelectionRange(from, to); }
    };
    const replaceRange = (start, end, text) => {
      ta.focus();
      ta.setSelectionRange(start, end);
      const ok = text ? document.execCommand("insertText", false, text) : document.execCommand("delete"); // keeps Ctrl+Z working
      if (!ok) { ta.setRangeText(text, start, end, "end"); ta.dispatchEvent(new Event("input", { bubbles: true })); }
    };
    const hide = () => { list.hidden = true; matches = []; ta.removeAttribute("aria-activedescendant"); };
    // "@" at the start of a word, and what's typed after it
    const query = () => {
      if (ta.selectionStart !== ta.selectionEnd) return null;
      const c = ta.selectionStart, m = ta.value.slice(0, c).match(/(?:^|[\s([{"'“‘「（])@([^\n@\u2063\u2064]{0,30})$/u);
      return m ? { at: c - m[1].length - 1, q: m[1].toLocaleLowerCase() } : null;
    };
    const place = () => { // the list opens under the "@"
      const v = ta.value;
      mirror.innerHTML = `${esc(v.slice(0, at))}<span data-caret>@</span>${esc(v.slice(at + 1))} `;
      mirror.scrollTop = ta.scrollTop;
      const r = $("[data-caret]", mirror).getBoundingClientRect(), box = wrap.getBoundingClientRect();
      paint();
      list.style.left = `${Math.max(0, Math.min(r.left - box.left, box.width - list.offsetWidth))}px`;
      list.style.top = `${r.bottom - box.top + 4}px`;
    };
    const suggest = () => {
      const found = query();
      if (!found) return hide();
      const names = [...characterNameMap().values()].sort((x, y) => x.localeCompare(y));
      const q = found.q, low = (n) => n.toLocaleLowerCase();
      const starts = names.filter((n) => low(n).startsWith(q));
      const words = names.filter((n) => !starts.includes(n) && low(n).split(/\s+/).some((w) => w.startsWith(q)));
      const inside = names.filter((n) => !starts.includes(n) && !words.includes(n) && low(n).includes(q));
      const next = [...starts, ...words, ...inside].slice(0, 8);
      if (!next.length) return hide();
      if (at !== found.at || next.join("|") !== matches.join("|")) active = 0;
      matches = next;
      at = found.at;
      list.innerHTML = matches.map((name, k) => {
        const thumb = characterThumb(name);
        const hit = q ? low(name).indexOf(q) : -1;
        const label = hit < 0 ? esc(name) : `${esc(name.slice(0, hit))}<b>${esc(name.slice(hit, hit + q.length))}</b>${esc(name.slice(hit + q.length))}`;
        return `<li role="option" id="mention-opt-${k}" data-mention-pick="${k}" aria-selected="${k === active}" class="${k === active ? "is-active" : ""}">
          <span class="mention-list-avatar">${thumb.url ? `<img src="${esc(thumb.url)}" alt="" />` : esc(name.slice(0, 1).toLocaleUpperCase())}</span>
          <span class="mention-list-name">${label}</span><small>${thumb.tagged.length ? plural(thumb.tagged.length, "artwork") : ""}</small></li>`;
      }).join("");
      list.hidden = false;
      ta.setAttribute("aria-activedescendant", `mention-opt-${active}`);
      place();
      $(".is-active", list)?.scrollIntoView({ block: "nearest" });
    };
    const pick = (k) => {
      const name = matches[k];
      if (!name) return;
      const c = ta.selectionStart;
      replaceRange(at, c, mentionToken(name) + (/^[\s.,!?;:)）]/.test(ta.value.slice(c)) ? "" : " "));
      hide();
    };
    // the caret never stops inside a mention
    const snap = () => {
      if (ta.selectionStart !== ta.selectionEnd) return;
      const c = ta.selectionStart, t = tokens().find((x) => x.start < c && c < x.end);
      if (t) { const to = c - t.start < t.end - c ? t.start : t.end; ta.setSelectionRange(to, to); }
    };
    ta.addEventListener("input", () => { clean(); paint(); suggest(); });
    ta.addEventListener("scroll", () => { mirror.scrollTop = ta.scrollTop; if (!list.hidden) place(); });
    ta.addEventListener("click", () => { snap(); suggest(); });
    ta.addEventListener("keyup", (e) => { if (list.hidden && ["ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"].includes(e.key)) snap(); });
    ta.addEventListener("blur", hide);
    ta.addEventListener("keydown", (e) => {
      if (!list.hidden && matches.length) {
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          active = (active + (e.key === "ArrowDown" ? 1 : -1) + matches.length) % matches.length;
          $$("[data-mention-pick]", list).forEach((li, k) => { li.classList.toggle("is-active", k === active); li.setAttribute("aria-selected", k === active); });
          ta.setAttribute("aria-activedescendant", `mention-opt-${active}`);
          $(".is-active", list)?.scrollIntoView({ block: "nearest" });
          return;
        }
        if ((e.key === "Enter" || e.key === "Tab") && !e.shiftKey) { e.preventDefault(); return pick(active); }
        if (e.key === "Escape") { e.preventDefault(); mentionEscape = true; setTimeout(() => (mentionEscape = false)); return hide(); }
      }
      if (e.shiftKey || e.altKey || e.ctrlKey || e.metaKey || ta.selectionStart !== ta.selectionEnd) return;
      const c = ta.selectionStart, all = tokens();
      const ending = all.find((t) => t.start < c && c <= t.end), starting = all.find((t) => t.start <= c && c < t.end);
      if (e.key === "Backspace" && ending) { e.preventDefault(); replaceRange(ending.start, ending.end, ""); }
      else if (e.key === "Delete" && starting) { e.preventDefault(); replaceRange(starting.start, starting.end, ""); }
      else if (e.key === "ArrowLeft" && ending) { e.preventDefault(); ta.setSelectionRange(ending.start, ending.start); }
      else if (e.key === "ArrowRight" && starting) { e.preventDefault(); ta.setSelectionRange(starting.end, starting.end); }
    });
    list.addEventListener("pointerdown", (e) => { // picking keeps the typing where it was
      e.preventDefault();
      const li = e.target.closest("[data-mention-pick]");
      if (li) pick(+li.dataset.mentionPick);
    });
    list.addEventListener("click", (e) => e.preventDefault()); // it sits inside a <label>
    clean();
    paint();
  }
  async function editItem(box, path, i, isNew = false) {
    const label = (ADD_LABEL[shape(path)] || "Edit").replace(/^Add /, "");
    for (;;) { // once per item: the arrows move on to the previous or next one in the same window
      const arr = listAt(path);
      const nav = isNew ? null : { at: i, total: arr.length, title: (dir) => (arr[i + dir] ? itemName(arr[i + dir]) : null) };
      const out = await itemWindow(isNew ? `New ${label}` : `Edit ${label}`, fieldsOf(box), arr[i], nav);
      if (out) Object.assign(arr[i], out);
      else if (isNew) arr.splice(i, 1);
      else return;
      redraw();
      if (!out.step) return;
      if (Object.keys(out).length) keptChanges(itemName(arr[i]));
      i += out.step;
      if (!listAt(path)[i]) { $("#item-modal").close(); return; } // gone meanwhile
    }
  }
  async function editProp(el) {
    const path = el.dataset.prop, key = path.split(".").pop();
    const [o] = target(path);
    const out = await itemWindow(el.dataset.propLabel, [{ key, label: `${el.dataset.propLabel} (${el.dataset.propHint || "leave empty to hide this button"})`, type: el.dataset.propType }], { [key]: o[key] ?? "" });
    if (!out) return;
    if (el.dataset.propType === "number") {
      const v = String(out[key] ?? "").trim().replace(",", ".");
      if (v !== "" && !(Number(v) > 0)) return say("Please enter a number above 0, or leave it empty.", true);
      out[key] = v === "" ? null : Number(v);
    }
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
  /** A new post, dated the day it's uploaded (year, month and day: all can be changed in its window). */
  function newArtRow(path, { date, ...extra } = {}) { // date: from the file's name (see fromFileName), else today
    const top = E.arts.length ? Math.min(...E.arts.map((a) => a.position)) - 1 : 0;
    const t = date || today(), id = uid();
    E.site.artwork_dates ??= {};
    E.site.artwork_dates[id] = { month: t.month, day: t.day || null };
    return {
      id, title: "Untitled", year: t.year, description: "", category: "oc", image_path: path, position: top,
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
  async function postFiles(fileList, forCharacter = routeCharacter) {
    const files = usableImages(fileList);
    if (!files.length) return;
    const how = files.length > 1 ? await askHow(files) : "one";
    if (!how) return;
    const category = CATEGORIES.includes(galleryFilter) ? galleryFilter : "oc"; // the tab you're on…
    const subcategory_id = CATEGORIES.includes(galleryFilter) ? galleryFolder : null; // …and the folder
    if (currentRoute().route !== "artwork") location.hash = "#artwork";
    if (how === "one") {
      const info = await newPostInfo(files[0]); // the first picture dates the post
      const keys = files.map((f) => stage(f));
      const { dateFrom, ...named } = info;
      const row = newArtRow(keys[0], { ...named, category, subcategory_id, photos: keys.length > 1 ? keys.map((path) => ({ path, description: "" })) : [] });
      E.arts.push(row);
      if (forCharacter) tagCharacterOnArtwork(row, forCharacter);
      noteDate(row, files[0], dateFrom);
      redraw();
      return openArt(row, true); // its Date says where the date came from
    }
    const infos = await Promise.all(files.map(newPostInfo));
    files.forEach((f, k) => {
      const { dateFrom, ...named } = infos[k];
      const row = newArtRow(stage(f), { ...named, category, subcategory_id });
      E.arts.push(row);
      noteDate(row, f, dateFrom);
      if (forCharacter) tagCharacterOnArtwork(row, forCharacter);
    });
    redraw();
    say(`${files.length} artworks added.${datedNote(infos)} Use ✎ on each one to add its details, then press Save page.`);
  }

  async function toggleHidden(row) {
    if (row.show_in_gallery && !await ask({ title: `Hide “${row.title}” from visitors?`, yes: "Hide it", no: "Keep it visible", danger: false, imgs: [src(row.image_path)],
      text: "It disappears from the gallery and Home for visitors once you save. Nothing is deleted, it stays here (dimmed) so you can show it again, and it can still be a service example." })) return;
    row.show_in_gallery = !row.show_in_gallery;
    redraw();
  }
  /** Takes one post out of the page, with everything that points to it. */
  function dropArt(row) {
    E.arts = E.arts.filter((a) => a.id !== row.id);
    if (E.site.artwork_characters) delete E.site.artwork_characters[row.id];
    if (E.site.artwork_dates) delete E.site.artwork_dates[row.id];
    if (E.site.artwork_other_tones) delete E.site.artwork_other_tones[row.id];
    if (E.site.artwork_quality) delete E.site.artwork_quality[row.id];
    if (E.site.oc_credits) delete E.site.oc_credits[row.id];
    if (E.site.banner_crops) delete E.site.banner_crops[row.id];
    Object.keys(E.site.folder_thumbnails || {}).forEach((folderId) => {
      const value = E.site.folder_thumbnails[folderId];
      if ((typeof value === "string" ? value : value?.artwork_id) === row.id) delete E.site.folder_thumbnails[folderId];
    });
    ["character_thumbnails", "character_thumbnails_light"].forEach((map) => Object.keys(E.site[map] || {}).forEach((key) => { const value = E.site[map][key]; if ((typeof value === "string" ? value : value?.artwork_id) === row.id) delete E.site[map][key]; }));
    E.queue.forEach((q) => { if (q.artwork_id === row.id) q.artwork_id = null; }); // a completed request loses its artwork
    (E.site.proofs?.items || []).forEach((p) => { if (p.artwork_id === row.id) p.artwork_id = null; }); // so does a linked client proof
  }
  async function deleteArt(row) {
    const n = photosIn(row).length, svc = E.services.find((s) => s.id === row.service_id);
    if (!await ask({ title: `Delete “${row.title}”?`, yes: n > 1 ? `Delete all ${n} pictures` : "Delete post", forever: true, imgs: photosIn(row).map((p) => src(p.path)),
      text: `${n > 1 ? `This whole album of ${n} pictures` : "This artwork"} is removed from your site and storage when you press Save page.${svc ? ` It's also an example for ${svc.name}.` : ""} To only hide it, use the eye button instead.` })) return false;
    dropArt(row);
    redraw();
    return true;
  }

  /* ---------------- artwork window ---------------- */
  const artModal = $("#art-modal");
  let editingArt = null, artIsNew = false;
  let pics = []; // pictures of the post being edited, cover first: { key, path, description, o }
  let proofDraft = [];
  const artSource = (id) => E.site.artwork_sources?.[id] || "vgen";
  const proofItemsFor = (id) => (E.site.proofs?.items || []).filter((p) => p.artwork_id === id);
  const queueProofsFor = (id) => (E.queue || []).filter((q) => q.status === "completed" && q.artwork_id === id).flatMap((q) => q.proofs || []);
  function syncProofButton() {
    const outside = $("#f-cat").value === "commission" && $("#f-via").value === "other";
    const button = $("#art-proof");
    button.hidden = !outside;
    const count = proofDraft.length + queueProofsFor(editingArt.id).length;
    button.textContent = count ? `See proof (${count})` : "Add proof";
  }
  function renderProofModal() {
    const grid = $("#art-proof-grid");
    const own = proofDraft.map((p, i) => `<figure><img src="${esc(src(p.image_path))}" alt="Client conversation proof ${i + 1}" /><button class="lb-btn" type="button" data-proof-remove="${i}" aria-label="Remove proof ${i + 1}">✕</button></figure>`).join("");
    const fromQueue = queueProofsFor(editingArt.id).map((path) => `<figure><img src="${esc(src(path))}" alt="Proof attached to a completed queue entry" /><small class="muted">From completed queue</small></figure>`).join("");
    grid.innerHTML = own + fromQueue || `<p class="muted small">No proof added yet.</p>`;
  }
  function openProofModal() {
    renderProofModal();
    $("#art-proof-modal").showModal();
  }
  function artProofRow(file) { return { image_path: stage(file), caption: "", artwork_id: editingArt.id }; }
  $("#art-proof").addEventListener("click", openProofModal);
  $("#art-proof-add").addEventListener("change", (e) => {
    const files = usableImages(e.target.files, ["png", "jpeg", "webp"]);
    e.target.value = "";
    if (!files.length) return;
    proofDraft.push(...files.map(artProofRow));
    syncProofButton(); renderProofModal();
  });
  $("#art-proof-grid").addEventListener("click", (e) => {
    const b = e.target.closest("[data-proof-remove]");
    if (!b) return;
    proofDraft.splice(+b.dataset.proofRemove, 1);
    syncProofButton(); renderProofModal();
  });
  let artSnap = "";

  /* ---- "Other" color style: its words (sketch, line art, unfinished…), with the ones used before to pick from ---- */
  const savedToneLabels = () => (Array.isArray(E.site.other_tone_labels) ? E.site.other_tone_labels : []);
  /** Keeps new words for the next "Other" artworks (same words in another case aren't added twice). */
  function rememberToneLabels(labels) {
    const list = [...savedToneLabels()];
    labels.map((l) => String(l || "").trim()).filter(Boolean).forEach((l) => {
      if (!list.some((x) => x.toLocaleLowerCase() === l.toLocaleLowerCase())) list.push(l);
    });
    E.site.other_tone_labels = list;
  }
  function syncToneOther() {
    const on = $("#f-tone").value === "other";
    $("#tone-other-box").hidden = !on;
    if (!on) return;
    const labels = savedToneLabels(), now = $("#f-tone-other").value.trim().toLocaleLowerCase();
    $("#tone-other-options").innerHTML = labels.map((l) => `<option value="${esc(l)}"></option>`).join("");
    $("#tone-other-saved").innerHTML = labels.length ? `<span class="muted small">Saved:</span>${labels.map((l) => `
      <span class="tone-chip ${l.toLocaleLowerCase() === now ? "is-on" : ""}"><button type="button" data-tone-label="${esc(l)}">${esc(l)}</button><button type="button" class="tone-chip-x" data-forget-tone-label="${esc(l)}" aria-label="Remove “${esc(l)}” from the saved list" title="Remove from the saved list">×</button></span>`).join("")}` : "";
  }
  $("#f-tone").addEventListener("change", () => { syncToneOther(); if ($("#f-tone").value === "other" && !$("#f-tone-other").value.trim()) $("#f-tone-other").focus(); });
  $("#f-tone-other").addEventListener("input", syncToneOther);
  $("#tone-other-saved").addEventListener("click", (e) => {
    const use = e.target.closest("[data-tone-label]"), forget = e.target.closest("[data-forget-tone-label]");
    if (use) {
      $("#f-tone-other").value = use.dataset.toneLabel;
      $("#f-tone-other").dispatchEvent(new Event("input", { bubbles: true }));
      $("#f-tone-other").dispatchEvent(new Event("change", { bubbles: true }));
    }
    if (forget) {
      // only the suggestion goes: artworks already marked with these words keep them
      E.site.other_tone_labels = savedToneLabels().filter((l) => l !== forget.dataset.forgetToneLabel);
      syncToneOther();
      touch();
    }
  });
  function syncClientBox() {
    $("#client-box").hidden = $("#f-cat").value !== "commission";
    const type = $("#f-client-type").value;
    $("#client-name-wrap").hidden = type !== "named";
    $("#art-proof").hidden = $("#f-cat").value !== "commission" || $("#f-via").value !== "other";
    $("#oc-credit-box").hidden = $("#f-cat").value !== "oc";
    $("#oc-credit-wrap").hidden = $("#f-oc-owner").value !== "other";
    $("#client-hint").textContent = { named: "Shown as “Commissioned by …” on the artwork.", anonymous: "Shown as “Commissioned by Anonymous”.", private: "Nothing about the client is shown." }[type];
  }
  function fillSubOptions(category, selected = "") {
    const opts = [];
    const walk = (parent, depth) => kidsOf(category, parent).forEach((f) => {
      opts.push([f.id, `${"\u00a0\u00a0\u00a0".repeat(depth)}${depth ? "↳ " : ""}${f.name}${f.hidden ? " (hidden)" : ""}`]);
      walk(f.id, depth + 1);
    });
    walk(null, 0);
    $("#f-sub").innerHTML = `<option value="">${opts.length ? `None Selected` : "No folders yet"}</option>` +
      opts.map(([v, t]) => `<option value="${v}">${esc(t)}</option>`).join("");
    $("#f-sub").value = opts.some(([v]) => v === selected) ? selected : "";
  }
  const characterTagsModal = $("#character-tags-modal");
  let characterTagDraft = new Map();
  // "art": tags of the artwork being edited; "bulk": tags of the selected artworks.
  // In bulk, characterTagSome holds names only some of them have (left as they are unless you tick or untick them).
  let characterTagMode = "art", characterTagSome = new Map();
  function knownCharacterNames() {
    const names = new Map();
    [
      ...Object.values(E.site.character_registry || {}).map((character) => character?.name),
      ...Object.values(E.site.artwork_characters || {}).flat(),
    ].map((name) => String(name || "").trim()).filter(Boolean).forEach((name) => { if (!names.has(characterFolderKey(name))) names.set(characterFolderKey(name), name); });
    return names;
  }
  function syncCharacterTagSummary(names) {
    const button = $("#character-tag-toggle");
    button.textContent = names.length ? `＋ Edit characters (${names.length})` : "＋ Tag character";
    // red while no character is tagged, so it stands out; plain once one is
    button.classList.toggle("btn-primary", !names.length);
    button.classList.toggle("btn-ghost", !!names.length);
  }
  function syncCharacterTagSummaryFromField() {
    const names = [...new Map($("#f-characters").value.split(",").map((name) => name.trim()).filter(Boolean).map((name) => [characterFolderKey(name), name])).values()];
    syncCharacterTagSummary(names);
  }
  function renderCharacterTagChoices() {
    const query = $("#character-tag-search").value.trim().toLocaleLowerCase();
    const names = knownCharacterNames();
    [...characterTagDraft, ...characterTagSome].forEach(([key, name]) => { if (!names.has(key)) names.set(key, name); });
    const visible = [...names.entries()].filter(([, name]) => !query || name.toLocaleLowerCase().includes(query)).sort((a, b) => a[1].localeCompare(b[1]));
    syncCharacterTagCount();
    $("#character-tag-list").innerHTML = visible.length ? visible.map(([key, name]) => {
      const some = !characterTagDraft.has(key) && characterTagSome.has(key);
      return `<label class="character-tag-option ${some ? "is-some" : ""}" ${some ? `title="On some of the selected artworks"` : ""}><input type="checkbox" data-character-tag-key="${esc(key)}" data-character-tag-name="${esc(name)}" ${characterTagDraft.has(key) ? "checked" : ""} /><span>${esc(name)}${some ? ` <small>(some)</small>` : ""}</span></label>`;
    }).join("") : `<p class="muted small">No character names found. Add a new name above.</p>`;
    $$("#character-tag-list .is-some input").forEach((input) => (input.indeterminate = true));
  }
  function syncCharacterTagCount() {
    $("#character-tag-selected-count").textContent = characterTagMode === "bulk"
      ? `${characterTagDraft.size} on all of them${characterTagSome.size ? ` · ${characterTagSome.size} on some (kept as they are)` : ""}`
      : `${characterTagDraft.size} selected`;
  }
  function openCharacterTagPicker() {
    characterTagMode = "art";
    characterTagSome = new Map();
    characterTagDraft = new Map();
    const names = knownCharacterNames();
    $("#f-characters").value.split(",").map((name) => name.trim()).filter(Boolean).forEach((name) => {
      const key = characterFolderKey(name);
      characterTagDraft.set(key, names.get(key) || name);
    });
    $("#character-tag-search").value = "";
    $("#character-tag-new-name").value = "";
    renderCharacterTagChoices();
    characterTagsModal.showModal();
  }
  function applyCharacterTags() {
    if (characterTagMode === "bulk") {
      bulkTags = { all: new Map(characterTagDraft), some: new Map(characterTagSome) };
      syncBulkTags();
      characterTagsModal.close();
      return;
    }
    const names = [...characterTagDraft.values()];
    $("#f-characters").value = names.join(", ");
    syncCharacterTagSummaryFromField();
    characterTagsModal.close();
    touch();
  }
  const characterArtModal = $("#character-art-modal"), characterCropModal = $("#character-crop-modal"), characterEditModal = $("#character-edit-modal");
  /* a character's thumbnails while its window is open: dull (dark mode, kept in character_thumbnails) and light (light mode, character_thumbnails_light) */
  const THUMB_MAP = { dull: "character_thumbnails", light: "character_thumbnails_light" };
  let thumbDrafts = { dull: null, light: null }, editingThumbTone = "dull";
  let editingCharacterName = "", selectedCharacterArt = null, characterCrop = { x: 50, y: 50, zoom: 1 }, cropDrag = null;
  const cropClamp = (value, min, max) => Math.min(max, Math.max(min, Number(value)));
  let characterBeingEdited = "";
  function updateCharacterEditThumbnailSummary() {
    [["dull", "#character-edit-thumbnail"], ["light", "#character-edit-thumbnail-light"]].forEach(([tone, sel]) => {
      const value = thumbDrafts[tone];
      const id = typeof value === "string" ? value : value?.artwork_id;
      const art = E.arts.find((row) => row.id === id);
      $(sel).textContent = art ? "Change thumbnail" : "Choose thumbnail";
      $(`${sel}-summary`).textContent = art?.title || `Automatic: newest ${tone} colored artwork`;
    });
  }
  /* the arrows go through the character cards shown on the page, in their order */
  let charStepper = null, charNav = [], charSnap = "";
  const charState = () => formState($("#character-edit-form")) + JSON.stringify(thumbDrafts);
  const characterOrder = () => {
    const seen = new Set();
    return $$("[data-act=character-edit][data-character-key]").map((b) => ({ key: b.dataset.characterKey, name: b.dataset.characterName }))
      .filter((c) => c.key && !seen.has(c.key) && seen.add(c.key));
  };
  function syncCharacterNav() {
    const at = characterBeingEdited ? charNav.findIndex((c) => c.key === characterBeingEdited) : -1;
    charStepper.show(at < 0 ? null : { at, total: charNav.length, title: (dir) => charNav[at + dir]?.name ?? null }, stepCharacter);
  }
  async function stepCharacter(dir) {
    if (!characterEditModal.open || !characterBeingEdited) return;
    const at = charNav.findIndex((c) => c.key === characterBeingEdited), next = charNav[at + dir];
    if (at < 0 || !next) return;
    if (charState() !== charSnap) {
      const name = $("#character-edit-name").value.trim(), key = characterFolderKey(name);
      if (!applyCharacter()) return;
      charNav[at] = { key, name }; // renamed: it keeps its place in the list
      redraw();
      keptChanges(name);
    }
    openCharacterEditor(next.key, next.name, charNav);
    characterEditModal.scrollTop = 0;
  }
  function openCharacterEditor(key, name, nav = null) {
    charStepper ??= addStepper(characterEditModal, "character");
    charNav = nav || characterOrder();
    characterBeingEdited = key;
    editingCharacterName = name || "";
    thumbDrafts = { dull: key ? clone(E.site.character_thumbnails?.[key] ?? null) : null, light: key ? clone(E.site.character_thumbnails_light?.[key] ?? null) : null };
    const profile = E.site.character_registry?.[key] || {};
    const nameInput = $("#character-edit-name");
    nameInput.value = name || "";
    $("#character-edit-title").textContent = key ? "Edit character" : "Create character";
    $("#character-edit-save").textContent = key ? "Save character" : "Create character";
    $("#character-edit-creator").value = profile.creator_type || "unknown";
    $("#character-edit-credit").value = profile.creator_name || "";
    $("#character-edit-credit-wrap").hidden = profile.creator_type !== "other";
    $("#character-edit-creator").onchange = (e) => { $("#character-edit-credit-wrap").hidden = e.target.value !== "other"; };
    const select = $("#character-edit-folder");
    const options = E.subcats.map((folder) => [folder.id, `${placeName(folder.category, folder.id)}${folder.hidden ? " (hidden)" : ""}`]);
    select.innerHTML = `<option value="">Not selected (root)</option>${options.map(([id, label]) => `<option value="${esc(id)}">${esc(label)}</option>`).join("")}`;
    select.value = E.site.character_folders?.[key] || "";
    updateCharacterEditThumbnailSummary();
    syncCharacterNav();
    if (!characterEditModal.open) characterEditModal.showModal(); // already open when stepping to the next one
    charSnap = charState();
    nameInput.focus();
  }
  $$("#character-edit-thumbnail, #character-edit-thumbnail-light").forEach((btn) => btn.addEventListener("click", () => {
    editingThumbTone = btn.dataset.thumbTone;
    editingCharacterName = $("#character-edit-name").value.trim();
    editingThumbnailType = "character";
    editingThumbnailKey = characterBeingEdited || characterFolderKey(editingCharacterName);
    editingThumbnailName = editingCharacterName;
    const toneName = editingThumbTone === "light" ? "light" : "dull";
    $("#character-art-title").textContent = `Choose a ${toneName} colored thumbnail for ${editingCharacterName}`;
    $("#character-art-for").textContent = `Shown in ${editingThumbTone === "light" ? "light" : "dark"} mode. Choose an artwork tagged ${editingCharacterName} (${toneName} colored ones first). You can position and crop it next.`;
    $("#character-thumb-auto").textContent = `Use the newest ${toneName} colored artwork`;
    $("#folder-thumb-remove").hidden = true;
    $("#character-art-search").value = "";
    renderCharacterArtChoices();
    characterArtModal.showModal();
  }));
  /** Checks the window and puts its changes on the character (Save, or stepping to the next one). False when something needs fixing first. */
  function applyCharacter() {
    const name = $("#character-edit-name").value.trim(), newKey = characterFolderKey(name), oldKey = characterBeingEdited;
    if (!name) { say("Enter a character name.", true); return false; }
    const registry = E.site.character_registry ??= {};
    const duplicate = newKey !== oldKey && (registry[newKey] || Object.values(E.site.artwork_characters || {}).flat().some((tag) => characterFolderKey(tag) === newKey));
    if (duplicate) { say(`“${name}” is already in your character tags. Edit that character instead.`, true); return false; }
    if (oldKey && oldKey !== newKey) {
      Object.values(E.site.artwork_characters || {}).forEach((tags) => tags.forEach((tag, index) => { if (characterFolderKey(tag) === oldKey) tags[index] = name; }));
      E.site.character_folders ??= {};
      E.site.character_folders[newKey] = $("#character-edit-folder").value || null;
      delete E.site.character_folders[oldKey];
      Object.values(THUMB_MAP).forEach((map) => {
        if (E.site[map]?.[oldKey] === undefined) return;
        E.site[map][newKey] = E.site[map][oldKey];
        delete E.site[map][oldKey];
      });
      (E.site.projects?.items || []).forEach((p) => ["description", "credits"].forEach((k) => {
        if (p[k]) p[k] = p[k].replace(MENTION_RE, (whole, tag) => (characterFolderKey(tag) === oldKey ? mentionToken(name) : whole));
      }));
      delete registry[oldKey];
    }
    const creatorType = $("#character-edit-creator").value;
    registry[newKey] = { ...(registry[newKey] || {}), name, creator_type: creatorType, creator_name: creatorType === "other" ? $("#character-edit-credit").value.trim() : "" };
    E.site.character_folders ??= {};
    E.site.character_folders[newKey] = $("#character-edit-folder").value || null;
    Object.entries(THUMB_MAP).forEach(([tone, map]) => {
      E.site[map] ??= {};
      if (thumbDrafts[tone]) E.site[map][newKey] = clone(thumbDrafts[tone]);
      else delete E.site[map][newKey];
    });
    thumbDrafts = { dull: null, light: null };
    return true;
  }
  $("#character-edit-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const name = $("#character-edit-name").value.trim(), oldKey = characterBeingEdited;
    if (!applyCharacter()) return;
    const assignedFolder = E.site.character_folders[characterFolderKey(name)];
    const assignedCategory = E.subcats.find((folder) => folder.id === assignedFolder)?.category || "oc";
    const returnToCharacterGallery = currentRoute().route === "artwork";
    if (returnToCharacterGallery) {
      routeCharacter = name;
      galleryFilter = assignedCategory;
      galleryFolder = assignedFolder;
      resetRefineState();
    }
    characterEditModal.close();
    redraw();
    const characterRoute = `#artwork/${assignedCategory}/${assignedFolder || "root"}/character/${encodeURIComponent(name)}`;
    if (returnToCharacterGallery && location.hash !== characterRoute) location.hash = characterRoute;
    say(`${oldKey ? "Character updated" : "Character created"}. You can tag it on any artwork. Press Save page to publish it.`);
  });
  function renderCharacterArtChoices() {
    const query = $("#character-art-search").value.trim().toLocaleLowerCase();
    const arts = (editingThumbnailType === "folder" ? artsIn(editingThumbnailKey) : E.arts).filter((art) => {
      const eligible = editingThumbnailType === "folder" || (art.id === editingArt?.id
        ? $("#f-characters").value.split(",").some((name) => characterFolderKey(name) === editingThumbnailKey)
        : (E.site.artwork_characters?.[art.id] || []).some((name) => characterFolderKey(name) === editingThumbnailKey));
      return eligible && (!query || String(art.title || "").toLocaleLowerCase().includes(query));
    });
    if (editingThumbnailType === "character") { // that tone's artworks first
      const tone = (art) => (art.tone === "light" ? "light" : "dull");
      arts.sort((a, b) => (tone(b) === editingThumbTone) - (tone(a) === editingThumbTone));
    }
    $("#character-art-grid").innerHTML = arts.length ? arts.map((art) => `
      <button type="button" class="pick-item" data-character-art="${esc(art.id)}">
        <img src="${esc(src(art.image_path))}" alt="" loading="lazy" /><span>${esc(art.title || "Untitled artwork")}</span><small>${esc(artDate(art))}</small>
      </button>`).join("") : `<p class="muted small">${editingThumbnailType === "folder" ? "No artwork in this folder matches that search." : "No tagged artwork matches that search."}</p>`;
  }
  let editingThumbnailType = "character", editingThumbnailKey = "", editingThumbnailName = "";
  function openCharacterCrop(art) {
    selectedCharacterArt = art;
    const banner = editingThumbnailType === "banner";
    const current = banner ? (E.site.banner_crops?.[art.id] ? { artwork_id: art.id, ...E.site.banner_crops[art.id] } : null)
      : editingThumbnailType === "folder" ? E.site.folder_thumbnails?.[editingThumbnailKey]
      : thumbDrafts[editingThumbTone];
    const currentId = typeof current === "string" ? current : current?.artwork_id;
    characterCrop = currentId === art.id && typeof current === "object"
      ? { x: cropClamp(current.x ?? 50, 0, 100), y: cropClamp(current.y ?? 50, 0, 100), zoom: cropClamp(current.zoom ?? 1, 1, 3) }
      : { x: 50, y: 50, zoom: 1 };
    const label = editingThumbnailType === "folder" ? editingThumbnailName : editingCharacterName;
    $("#character-crop-title").textContent = banner ? `Crop “${art.title || "Untitled artwork"}” for the banner` : `Crop thumbnail for ${label}`;
    $("#character-crop-stage").classList.toggle("folder-crop", editingThumbnailType === "folder");
    $("#character-crop-stage").classList.toggle("banner-crop", banner);
    $("#banner-crop-phone").hidden = !banner;
    $("#character-crop-save").textContent = banner ? "Use this crop" : "Use thumbnail";
    $("#character-crop-image").onload = updateCharacterCropPreview;
    $("#character-crop-image").src = src(art.image_path);
    $("#banner-crop-phone-stage img").onload = updateCharacterCropPreview;
    $("#banner-crop-phone-stage img").src = src(art.image_path);
    updateCharacterCropPreview();
    characterCropModal.showModal();
    requestAnimationFrame(updateCharacterCropPreview);
  }
  function updateCharacterCropPreview() {
    [$("#character-crop-stage"), $("#banner-crop-phone-stage")].forEach(cropPreviewIn); // the banner crop is also shown at a phone's shape
    $("#character-crop-zoom").value = characterCrop.zoom;
  }
  function cropPreviewIn(stage) {
    const image = $("img", stage), rect = stage.getBoundingClientRect();
    if (image.naturalWidth && image.naturalHeight && rect.width && rect.height) {
      const coverScale = Math.max(rect.width / image.naturalWidth, rect.height / image.naturalHeight) * characterCrop.zoom;
      const width = image.naturalWidth * coverScale, height = image.naturalHeight * coverScale;
      const panX = Math.max(0, (width - rect.width) / 2) * (characterCrop.x - 50) / 50;
      const panY = Math.max(0, (height - rect.height) / 2) * (characterCrop.y - 50) / 50;
      stage.style.setProperty("--crop-image-width", `${width}px`);
      stage.style.setProperty("--crop-image-height", `${height}px`);
      stage.style.setProperty("--crop-pan-x", `${panX}px`);
      stage.style.setProperty("--crop-pan-y", `${panY}px`);
    }
  }
  $("#character-art-search").addEventListener("input", renderCharacterArtChoices);
  $("#character-art-grid").addEventListener("click", (e) => {
    const button = e.target.closest("[data-character-art]");
    if (!button) return;
    const art = E.arts.find((item) => item.id === button.dataset.characterArt);
    if (!art) return;
    characterArtModal.close();
    openCharacterCrop(art);
  });
  $("#character-thumb-auto").addEventListener("click", () => {
    if (editingThumbnailType === "folder") {
      E.site.folder_thumbnails ??= {};
      delete E.site.folder_thumbnails[editingThumbnailKey];
    } else {
      thumbDrafts[editingThumbTone] = null;
      updateCharacterEditThumbnailSummary();
    }
    characterArtModal.close();
    if (editingThumbnailType === "folder") redraw();
  });
  $("#folder-thumb-remove").addEventListener("click", () => {
    E.site.folder_thumbnails ??= {};
    E.site.folder_thumbnails[editingThumbnailKey] = "none";
    characterArtModal.close();
    redraw();
    say(`Thumbnail removed from ${editingThumbnailName}. Press Save page to publish it.`);
  });
  $("#character-crop-stage").addEventListener("pointerdown", (e) => {
    cropDrag = { x: e.clientX, y: e.clientY, cropX: characterCrop.x, cropY: characterCrop.y };
    e.currentTarget.setPointerCapture(e.pointerId);
  });
  $("#character-crop-stage").addEventListener("pointermove", (e) => {
    if (!cropDrag) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const image = $("#character-crop-image");
    const coverScale = image.naturalWidth && image.naturalHeight
      ? Math.max(rect.width / image.naturalWidth, rect.height / image.naturalHeight) * characterCrop.zoom : 0;
    const maxPanX = Math.max(0, (image.naturalWidth * coverScale - rect.width) / 2);
    const maxPanY = Math.max(0, (image.naturalHeight * coverScale - rect.height) / 2);
    characterCrop.x = maxPanX ? cropClamp(cropDrag.cropX + (e.clientX - cropDrag.x) / maxPanX * 50, 0, 100) : 50;
    characterCrop.y = maxPanY ? cropClamp(cropDrag.cropY + (e.clientY - cropDrag.y) / maxPanY * 50, 0, 100) : 50;
    updateCharacterCropPreview();
  });
  ["pointerup", "pointercancel", "lostpointercapture"].forEach((type) => $("#character-crop-stage").addEventListener(type, () => { cropDrag = null; }));
  $("#character-crop-zoom").addEventListener("input", (e) => { characterCrop.zoom = cropClamp(e.target.value, 1, 3); updateCharacterCropPreview(); });
  $("#character-crop-reset").addEventListener("click", () => { characterCrop = { x: 50, y: 50, zoom: 1 }; updateCharacterCropPreview(); });
  $("#character-crop-save").addEventListener("click", () => {
    if (editingThumbnailType === "banner") {
      E.site.banner_crops ??= {};
      if (characterCrop.x === 50 && characterCrop.y === 50 && characterCrop.zoom === 1) delete E.site.banner_crops[selectedCharacterArt.id]; // the middle: nothing to keep
      else E.site.banner_crops[selectedCharacterArt.id] = { ...characterCrop };
      characterCropModal.close();
      redraw();
      syncFeatured();
      return say(`Banner crop set for “${selectedCharacterArt.title || "Untitled artwork"}”. Press Save page to publish it.`);
    }
    if (editingThumbnailType === "folder") {
      E.site.folder_thumbnails ??= {};
      E.site.folder_thumbnails[editingThumbnailKey] = { artwork_id: selectedCharacterArt.id, ...characterCrop };
    } else {
      thumbDrafts[editingThumbTone] = { artwork_id: selectedCharacterArt.id, ...characterCrop };
      updateCharacterEditThumbnailSummary();
    }
    characterCropModal.close();
    if (editingThumbnailType === "folder") redraw();
    else say(`${editingThumbTone === "light" ? "Light" : "Dull"} colored thumbnail updated for ${editingCharacterName}. Save the character to keep it.`);
  });
  $("#f-cat").addEventListener("change", () => { syncClientBox(); fillSubOptions($("#f-cat").value, $("#f-sub").value); });
  $("#f-client-type").addEventListener("change", syncClientBox);
  $("#f-via").addEventListener("change", syncClientBox);
  $("#f-oc-owner").addEventListener("change", syncClientBox);
  $("#character-tag-toggle").addEventListener("click", openCharacterTagPicker);
  $("#character-tag-search").addEventListener("input", renderCharacterTagChoices);
  $("#character-tag-list").addEventListener("change", (e) => {
    const input = e.target.closest("[data-character-tag-key]");
    if (!input) return;
    const key = input.dataset.characterTagKey;
    characterTagSome.delete(key); // you decided: now on all of them, or on none
    input.closest(".character-tag-option").classList.remove("is-some");
    input.closest(".character-tag-option").querySelector("small")?.remove();
    if (input.checked) characterTagDraft.set(key, input.dataset.characterTagName);
    else characterTagDraft.delete(key);
    syncCharacterTagCount();
  });
  function addCharacterTagName() {
    const name = $("#character-tag-new-name").value.trim();
    if (!name) return say("Enter a character name first.", true);
    const key = characterFolderKey(name), canonical = knownCharacterNames().get(key) || name;
    characterTagDraft.set(key, canonical);
    characterTagSome.delete(key);
    $("#character-tag-new-name").value = "";
    $("#character-tag-search").value = "";
    renderCharacterTagChoices();
    $("#character-tag-new-name").focus();
  }
  $("#character-tag-add-name").addEventListener("click", addCharacterTagName);
  $("#character-tag-new-name").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); addCharacterTagName(); } });
  $("#character-tag-clear").addEventListener("click", () => {
    characterTagDraft.clear();
    characterTagSome.clear();
    const bulk = characterTagMode === "bulk";
    applyCharacterTags();
    say(bulk ? "Characters will be removed from the selected artworks when you press Apply." : "Character tags cleared. Press Done, then Save page to publish it.");
  });
  $("#character-tag-apply").addEventListener("click", applyCharacterTags);
  let characterPhotoTarget = "";
  function tagCharacterOnArtwork(art, name) {
    const key = characterFolderKey(name);
    E.site.artwork_characters ??= {};
    const tags = E.site.artwork_characters[art.id] || [];
    if (!tags.some((tag) => characterFolderKey(tag) === key)) tags.push(name);
    E.site.artwork_characters[art.id] = tags;
    E.site.character_registry ??= {};
    E.site.character_registry[key] ||= { name, creator_type: "unknown", creator_name: "" };
  }
  function openCharacterPhotoPicker(name) {
    const target = String(name || "").trim();
    if (!target) return say("Open a character gallery first.", true);
    characterPhotoTarget = target;
    const key = characterFolderKey(target);
    const tagged = new Set(E.arts.filter((art) => (E.site.artwork_characters?.[art.id] || []).some((tag) => characterFolderKey(tag) === key)).map((art) => art.id));
    const options = Rette.byYear(E.arts);
    $("#pick-title").textContent = `Photos for ${target}`;
    $("#pick-modal > .inq-form > p").textContent = "Select existing artwork to add it to this character, or upload new photos.";
    $("#pick-add").textContent = "Add selected photos";
    $("#pick-character-upload").hidden = false;
    $("#pick-grid").innerHTML = options.map((art) => `
      <label class="pick-item">
        <input type="checkbox" value="${esc(art.id)}" ${tagged.has(art.id) ? "checked" : ""} />
        <img src="${esc(src(art.image_path))}" alt="" loading="lazy" />
        <span>${esc(art.title)}<small>${CAT_LABEL[art.category]} · ${esc(artDate(art))}</small></span>
      </label>`).join("") || `<p class="muted">No existing artworks to select yet. Upload photos below.</p>`;
    $("#pick-modal").showModal();
  }
  function resetPickModal() {
    $("#pick-title").textContent = "Add from gallery";
    $("#pick-modal > .inq-form > p").textContent = "Pick artworks to use as examples for this service.";
    $("#pick-add").textContent = "Add selected";
    $("#pick-character-upload").hidden = true;
  }
  $("#pick-modal").addEventListener("close", () => {
    characterPhotoTarget = "";
    resetPickModal();
  });
  $("#pick-character-files").addEventListener("change", (e) => {
    const files = [...e.target.files]; // a copy: clearing the button below empties the original list
    const target = characterPhotoTarget;
    e.target.value = "";
    characterPhotoTarget = "";
    resetPickModal();
    $("#pick-modal").close();
    if (target) postFiles(files, target);
  });
  function fillCtaOptions(selected) {
    const example = E.services.find((s) => s.id === $("#f-service").value);
    $("#f-cta").innerHTML = `<option value="auto">Automatic: ${esc(example ? example.name : "no button (not linked to a service)")}</option>` +
      E.services.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join("") + `<option value="none">Don't show the button</option>`;
    $("#f-cta").value = selected;
    if (!$("#f-cta").value) $("#f-cta").value = "auto"; // that service was deleted
  }
  $("#f-service").addEventListener("change", () => fillCtaOptions($("#f-cta").value));

  /* =========================================================
     ‹ › IN AN EDITING WINDOW: step to the previous / next item of the list it was opened from,
     without closing the window. Arrows at the sides of the screen (or in the bottom bar where there's no room), and the ← → keys.
     ========================================================= */
  function addStepper(d, name) {
    d.classList.add("has-stepper");
    const h2 = $(".modal-head h2", d), head = document.createElement("div");
    head.className = "ed-head-title";
    h2.replaceWith(head);
    head.append(h2);
    head.insertAdjacentHTML("beforeend", '<small class="ed-nav-count" hidden></small>');
    d.insertAdjacentHTML("afterbegin", '<button class="lb-btn ed-side-nav is-prev" type="button" data-ed-step="-1" hidden>‹</button><button class="lb-btn ed-side-nav is-next" type="button" data-ed-step="1" hidden>›</button>');
    $(".ed-float .modal-actions [data-close]", d).insertAdjacentHTML("beforebegin",
      '<span class="ed-bar-nav" hidden><button class="btn btn-ghost gloss" type="button" data-ed-step="-1">‹</button><button class="btn btn-ghost gloss" type="button" data-ed-step="1">›</button></span>');
    let onStep = null, busy = false;
    const go = async (dir) => {
      if (busy || !onStep) return;
      busy = true;
      try { await onStep(dir); } finally { busy = false; }
    };
    d.addEventListener("click", (e) => { const b = e.target.closest("[data-ed-step]"); if (b && !b.disabled) go(+b.dataset.edStep); });
    d.addEventListener("keydown", (e) => { // ← → step through, unless you're typing or choosing in a field
      if ((e.key !== "ArrowLeft" && e.key !== "ArrowRight") || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (!onStep || $(".ed-bar-nav", d).hidden || e.target.closest("input, textarea, select, [contenteditable], .date-pop, .art-strip") || $("dialog[open].confirm-modal")) return;
      e.preventDefault();
      go(e.key === "ArrowLeft" ? -1 : 1);
    });
    return {
      /**
       * Shows the arrows for this item, or hides them (nav null, e.g. something new that isn't in a list yet).
       * nav: { at (0-based), total, title(dir) → the neighbor's name, or null at either end }; step(dir) does the switching.
       */
      show(nav, step) {
        const on = !!nav && nav.at >= 0 && nav.total > 1;
        onStep = on ? step : null;
        $$(".ed-side-nav", d).forEach((b) => (b.hidden = !on));
        $(".ed-bar-nav", d).hidden = !on;
        $$("[data-ed-step]", d).forEach((b) => {
          const dir = +b.dataset.edStep, to = on ? nav.title(dir) : null, word = dir < 0 ? "Previous" : "Next";
          b.disabled = to == null;
          b.setAttribute("aria-label", `${word} ${name}`);
          b.title = to != null ? `${word}: “${to || "Untitled"}” (← → keys)` : dir < 0 ? "This is the first one" : "This is the last one";
        });
        $(".ed-nav-count", d).hidden = !on;
        $(".ed-nav-count", d).textContent = on ? `${nav.at + 1} of ${nav.total}` : "";
      },
    };
  }
  /** What the arrows say after keeping your changes. */
  const keptChanges = (title) => say(`Kept your changes to “${title || "Untitled"}”. Visitors see them after you press Save page.`);

  /* the artworks the arrows step through: the order you saw them in where you opened the window (gallery, service photos, viewer) */
  const artStepper = addStepper(artModal, "artwork");
  let artNav = [];
  const galleryOrder = () => [...new Set($$("#gallery .art[data-id]").map((f) => f.dataset.id))];
  const navIds = () => artNav.filter((id) => E.arts.some((a) => a.id === id));
  function syncArtNav() {
    const ids = artIsNew ? [] : navIds(), at = editingArt ? ids.indexOf(editingArt.id) : -1;
    artStepper.show({ at, total: ids.length, title: (dir) => E.arts.find((a) => a.id === ids[at + dir])?.title ?? null }, stepArt);
  }
  /** The previous (-1) or next (1) artwork, without closing the window. Changes made here are kept first, as with Done. */
  async function stepArt(dir) {
    if (!artModal.open || artIsNew || !editingArt) return;
    const ids = navIds(), i = ids.indexOf(editingArt.id), next = i >= 0 && E.arts.find((a) => a.id === ids[i + dir]);
    if (!next) return;
    closeDatePop(false);
    if (artState() !== artSnap) {
      const title = $("#f-title").value.trim();
      if (!await applyArt()) return; // something needs fixing first: the message says what
      redraw();
      if (svcModal.open) refreshSvcPhotos();
      keptChanges(title);
    }
    openArt(next, false, artNav);
    artModal.scrollTop = 0;
  }

  function openArt(item, isNew = false, nav = null) {
    if (!item) return;
    editingArt = item; artIsNew = isNew;
    artNav = nav || galleryOrder();
    pics = photosIn(item).map((p) => ({ key: uid(), path: p.path, description: p.description || "", o: ownDetails(p, item) }));
    proofDraft = proofItemsFor(item.id).map((p) => ({ ...p }));
    const tags = E.site.artwork_characters?.[item.id] || [];
    $("#f-characters").value = tags.join(", ");
    syncCharacterTagSummaryFromField();
    const credit = E.site.oc_credits?.[item.id] || { by: "me", credit: "" };
    $("#f-oc-owner").value = credit.by === "other" ? "other" : "me";
    $("#f-oc-credit").value = credit.credit || "";
    selKey = pics[0].key;
    $("#art-modal-title").textContent = isNew ? "New post: add details" : "Edit artwork";
    $("#art-delete").hidden = isNew;
    postV = toVals(item);
    postDesc = item.description || "";
    if (pics.length > 1) pics.forEach((p) => { if (p.o.same && p.description.trim() && p.description !== postDesc) p.o = { ...postV, same: false }; });
    $("#f-service").innerHTML = `<option value="">— Not a service example —</option>` + E.services.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join("");
    const projects = E.site.projects?.items || [];
    $("#f-project").innerHTML = `<option value="">None</option>` + projects.map((p) => `<option value="${esc(p.id)}">${esc(p.title || "Untitled project")}</option>`).join("");
    $("#f-project").value = E.site.artwork_projects?.[item.id] || "";
    $("#f-quality").checked = !!qualityOf(item.id);
    $("#finish-box").hidden = !E.site.to_finish?.[item.id];
    $("#f-publish").checked = false;
    $("#art-error").hidden = true;
    renderPics(); // fills the main fields with the post's details
    syncArtNav();
    if (!artModal.open) artModal.showModal(); // already open when stepping to the next one
    artSnap = artState();
    $("#f-title").select();
  }
  /* A picture's own details: either "same as the post" (o.same), or a full set of its own
     (title, year, category, sub-category, framing, color style, background, client). */
  const OWN_KEYS = ["own", "title", "year", "month", "day", "category", "subcategory_id", "framing", "tone", "has_background", "client_type"];
  let postV = null; // the post's own details while its window is open
  let postDesc = ""; // the post's description: every picture that follows the post shows it
  /** A post's optional month and day (kept beside the site text, so the artworks table needs no new columns). */
  const postDay = (id) => E.site.artwork_dates?.[id] || {};
  /** A post's color style: "Other" and its words are kept beside the site text too (the table's tone column stays dull or light). */
  const postTone = (r) => (E.site.artwork_other_tones?.[r.id] != null ? "other" : r.tone === "light" ? "light" : "dull");
  const postToneLabel = (r) => String(E.site.artwork_other_tones?.[r.id] ?? "");
  const toVals = (r) => ({
    title: r.title || "", year: String(r.year ?? THIS_YEAR), month: String(postDay(r.id).month || ""), day: String(postDay(r.id).day || ""), cat: r.category, sub: r.subcategory_id || "", framing: r.framing || "",
    tone: postTone(r), toneLabel: postToneLabel(r), bg: !!r.has_background, ct: r.client_type || "named", cn: r.client_name || "",
    via: artSource(r.id),
    svc: r.service_id || "", show: r.show_in_gallery !== false, cta: r.cta_service || "auto",
  });
  /** What the main fields are editing right now: the selected picture's own details, or the whole post's. */
  const editTarget = () => { const p = selPic(); return pics.length > 1 && p && !p.o.same ? p.o : postV; };
  const isDetailField = (el) => el.matches?.("#f-title, #f-year, #f-month, #f-day, #f-cat, #f-sub, #f-framing, #f-tone, #f-tone-other, #f-bg, #f-via, #f-client-type, #f-client-name, #f-service, #f-cta");
  function readFields() {
    Object.assign(editTarget(), {
      title: $("#f-title").value, year: $("#f-year").value, month: $("#f-month").value, day: $("#f-day").value,
      cat: $("#f-cat").value, sub: $("#f-sub").value, framing: $("#f-framing").value,
      tone: $("#f-tone").value, toneLabel: $("#f-tone-other").value, bg: $("#f-bg").checked, ct: $("#f-client-type").value, cn: $("#f-client-name").value,
      svc: $("#f-service").value, cta: $("#f-cta").value,
    });
    postV.via = $("#f-via").value;
    syncDateButton();
  }
  /* ---- Date: a small pop-up with Year (required), Month and Day (both optional) ---- */
  function syncDateButton() {
    const y = $("#f-year").value.trim(), m = $("#f-month").value, d = $("#f-day").value;
    const btn = $("#f-date-btn");
    btn.textContent = y ? formatArtDate(y, m, m ? d : "") : "Pick a year";
    btn.classList.toggle("is-empty", !y);
    const bad = dateError();
    btn.classList.toggle("is-bad", !!bad);
    const typingYear = y.length < 4 && document.activeElement === $("#f-year"); // not finished: nothing to complain about yet
    showDateError(dateRefused || (bad && !typingYear ? bad[1] : ""));
    const n = dateNotes.get(editingArt?.id), hint = $("#f-date-hint");
    hint.hidden = !n || editTarget() !== postV || n.set !== [y, m, d].join("-"); // gone once you change the date yourself
    if (!hint.hidden) {
      hint.classList.toggle("is-missing", !n.from);
      hint.innerHTML = `${esc(DATE_HINT[n.from])}<small>Received: ${esc(n.name)} · file date: ${esc(n.modified)}${n.via ? ` · ${esc(n.via)}` : ""}</small>`;
    }
  }
  /** What's wrong with the date in the pop-up: [the box to fix, why], or null. (An empty year is checked when the artwork is saved.) */
  function dateError() {
    const o = { year: $("#f-year").value.trim(), month: $("#f-month").value, day: $("#f-day").value }, y = Number(o.year);
    if (o.year && !(y >= 1900 && y <= THIS_YEAR)) return ["#f-year", `Enter a year between 1900 and ${THIS_YEAR}.`];
    if (o.year && isFuture(o.year, o.month, o.day)) return [isFuture(o.year, o.month) ? "#f-month-text" : "#f-day", "That date hasn't happened yet. Pick today or earlier."];
    const why = dayProblem(o);
    return why ? [o.month ? "#f-day" : "#f-month-text", why] : null;
  }
  let dateRefused = ""; // why the last thing typed wasn't let in
  function showDateError(msg) {
    const el = $("#f-date-error");
    if (el.textContent !== msg) el.textContent = msg;
    el.hidden = !msg;
  }
  /** A box that refuses wrong typing: `why(text)` says what's wrong, and then the box goes back to what it had. */
  function refuses(el, why) {
    let before = el.value, from = 0, to = 0;
    el.addEventListener("beforeinput", () => { before = el.value; from = el.selectionStart; to = el.selectionEnd; });
    el.addEventListener("input", () => {
      dateRefused = why(el.value);
      if (dateRefused) {
        el.value = before;
        el.setSelectionRange(from, to);
        el.classList.remove("shake"); el.offsetWidth; el.classList.add("shake");
      }
      syncDateButton();
    });
  }
  const datePopOpen = () => !$("#f-date-pop").hidden;
  /** Done, Enter or the date button: only closes on a date that can be right. */
  function finishDate() {
    const bad = dateError();
    if (!bad) return closeDatePop();
    dateRefused = "";
    showDateError(bad[1]);
    $(bad[0]).focus();
  }
  function openDatePop(focus = "#f-year") {
    dateRefused = "";
    syncDateButton();
    $("#f-date-pop").hidden = false;
    $("#f-date-btn").setAttribute("aria-expanded", "true");
    $(focus)?.focus();
  }
  function closeDatePop(refocus = true) {
    if (!datePopOpen()) return;
    $("#f-date-pop").hidden = true;
    $("#f-date-btn").setAttribute("aria-expanded", "false");
    if (refocus) $("#f-date-btn").focus();
  }
  $("#f-date-btn").addEventListener("click", () => (datePopOpen() ? finishDate() : openDatePop()));
  $("#f-date-done").addEventListener("click", finishDate);
  // the year: numbers only, and never after this one
  refuses($("#f-year"), (v) => (/\D/.test(v) ? "The year can only have numbers." : Number(v) > THIS_YEAR ? `${v} hasn't happened yet. The latest year is ${THIS_YEAR}.` : ""));
  $("#f-year").addEventListener("keydown", (e) => { // arrow keys step through the years
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    e.preventDefault();
    const n = Number(e.target.value) || THIS_YEAR;
    e.target.value = String(Math.max(1900, Math.min(THIS_YEAR, n + (e.key === "ArrowUp" ? 1 : -1))));
    dateRefused = "";
    readFields();
  });
  // the day can only be typed as a number from 1 to 31
  $("#f-day").addEventListener("input", (e) => {
    const el = e.target;
    let v = el.value.replace(/\D/g, "").slice(0, 2);
    if (Number(v) > 31) v = v.slice(0, 1); // "45" → "4"
    if (v === "00") v = "0";
    if (el.value !== v) el.value = v;
    dateRefused = "";
  });
  $("#f-day").addEventListener("change", (e) => { if (!Number(e.target.value)) e.target.value = ""; else e.target.value = String(Number(e.target.value)); readFields(); });
  $("#f-day").addEventListener("keydown", (e) => { // arrow keys step through 1-31
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    e.preventDefault();
    const n = Number(e.target.value) || 0;
    e.target.value = String(e.key === "ArrowUp" ? (n >= 31 ? 1 : n + 1) : (n <= 1 ? 31 : n - 1));
    readFields();
  });
  /* the month is typed as text: matching months are suggested right away (Enter, Tab or a click picks one) */
  const monthText = $("#f-month-text"), monthList = $("#f-month-list");
  let monthHits = [], monthActive = -1;
  /** Months that start with what's typed. "3" or "03" means March. */
  function monthMatches(text) {
    const q = text.trim().toLocaleLowerCase();
    if (!q) return MONTHS.map((_, i) => i + 1);
    if (/^\d{1,2}$/.test(q)) return Number(q) >= 1 && Number(q) <= 12 ? [Number(q)] : [];
    return MONTHS.map((_, i) => i + 1).filter((m) => MONTHS[m - 1].toLocaleLowerCase().startsWith(q));
  }
  function drawMonthList() {
    monthList.innerHTML = monthHits.map((m, k) => `<li role="option" id="f-month-opt-${m}" data-month="${m}" class="${k === monthActive ? "is-active" : ""}" aria-selected="${k === monthActive}">${MONTHS[m - 1]}</li>`).join("")
      || '<li class="month-none" aria-disabled="true">No month matches</li>';
    monthText.setAttribute("aria-activedescendant", monthActive >= 0 ? `f-month-opt-${monthHits[monthActive]}` : "");
    monthList.querySelector(".is-active")?.scrollIntoView({ block: "nearest" });
  }
  function showMonthList() {
    const typed = monthText.value.trim();
    const isPicked = typed && typed === MONTHS[Number($("#f-month").value) - 1]; // the full name is in: offer every month
    monthHits = monthMatches(isPicked ? "" : typed);
    monthActive = isPicked ? monthHits.indexOf(Number($("#f-month").value)) : typed && monthHits.length ? 0 : -1;
    monthList.hidden = false;
    monthText.setAttribute("aria-expanded", "true");
    drawMonthList();
  }
  function hideMonthList() {
    monthList.hidden = true;
    monthText.setAttribute("aria-expanded", "false");
    monthText.removeAttribute("aria-activedescendant");
  }
  /** Keeps a month (1-12, or "" for none) and shows its full name in the box. */
  function setMonth(m) {
    $("#f-month").value = m ? String(m) : "";
    monthText.value = m ? MONTHS[m - 1] : "";
    dateRefused = "";
    hideMonthList();
    readFields();
  }
  /** When leaving the box: the highlighted suggestion, or the only match; empty clears it; anything else goes back. */
  function commitMonth() {
    const typed = monthText.value.trim();
    if (!typed) return setMonth("");
    const hits = monthMatches(typed);
    const pick = !monthList.hidden && monthActive >= 0 ? monthHits[monthActive] : hits.length === 1 ? hits[0] : null;
    setMonth(pick ?? $("#f-month").value);
  }
  // letters that no month starts with aren't let in ("0" is, on the way to "03")
  refuses(monthText, (v) => (!v.trim() || v.trim() === "0" || monthMatches(v).length ? "" : `No month starts with “${v.trim()}”. Type one like March, or 3.`));
  monthText.addEventListener("focus", () => { showMonthList(); monthText.select(); });
  monthText.addEventListener("click", () => { if (monthList.hidden) showMonthList(); monthText.select(); }); // selected: typing replaces the month that's in
  monthText.addEventListener("input", showMonthList);
  monthText.addEventListener("blur", () => { if (!monthList.hidden || monthText.value.trim() !== (MONTHS[Number($("#f-month").value) - 1] || "")) commitMonth(); });
  monthText.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (monthList.hidden) return showMonthList();
      if (!monthHits.length) return;
      monthActive = (monthActive + (e.key === "ArrowDown" ? 1 : -1) + monthHits.length) % monthHits.length;
      drawMonthList();
    } else if (e.key === "Enter") {
      e.preventDefault(); e.stopPropagation(); // picks the month; a second Enter closes the date pop-up
      if (monthList.hidden) { finishDate(); return; }
      commitMonth();
    } else if (e.key === "Escape" && !monthList.hidden) {
      e.preventDefault(); e.stopPropagation(); // only closes the suggestions
      monthText.value = MONTHS[Number($("#f-month").value) - 1] || "";
      hideMonthList();
    }
  });
  monthList.addEventListener("pointerdown", (e) => {
    e.preventDefault(); // keep the focus in the box
    const li = e.target.closest("[data-month]");
    if (li) setMonth(Number(li.dataset.month));
  });
  monthList.addEventListener("click", (e) => e.preventDefault()); // the list sits in the label: don't let the click reopen it
  // click outside the pop-up (or Esc) closes it, without closing the whole artwork window
  document.addEventListener("pointerdown", (e) => { if (datePopOpen() && !e.target.closest("#f-date")) closeDatePop(false); });
  /* the picture in the artwork window opens in the full quality view; its ✕ brings you back here */
  zoom.addEventListener("close", () => { if (zoom.classList.contains("is-edit-view")) { zoom.classList.remove("is-edit-view"); syncLbQuality(); } });
  $("#art-preview").addEventListener("click", () => {
    const path = selPic().path, clean = (s) => String(s).replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "");
    const ext = (src(path).split("?")[0].match(/\.(\w{3,4})$/) || [, "png"])[1];
    zoom.classList.add("is-edit-view", "is-artwork"); // is-artwork shows the low-quality switch
    $("#zoom-low")?.setAttribute("aria-pressed", String($("#f-quality").checked));
    openZoom(src(path), $("#f-title").value, `${clean($("#f-title").value) || "artwork"}.${ext}`);
  });
  artModal.addEventListener("cancel", (e) => { if (datePopOpen()) { e.preventDefault(); e.stopImmediatePropagation(); closeDatePop(); } }, true);
  $("#f-date-pop").addEventListener("keydown", (e) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeDatePop(); }
    if (e.key === "Enter" && e.target.tagName !== "BUTTON") { e.preventDefault(); finishDate(); } // don't submit the whole form
  });
  function loadFields() {
    const v = editTarget(), p = selPic(), i = pics.indexOf(p), album = pics.length > 1, own = album && !p.o.same;
    $("#f-title").value = v.title; $("#f-year").value = v.year; $("#f-cat").value = v.cat;
    $("#f-month").value = v.month || ""; $("#f-day").value = v.day || "";
    monthText.value = MONTHS[Number(v.month) - 1] || ""; hideMonthList(); dateRefused = "";
    syncDateButton();
    fillSubOptions(v.cat, v.sub);
    syncCharacterTagSummaryFromField();
    $("#f-framing").value = v.framing || ""; $("#f-tone").value = v.tone; $("#f-bg").checked = !!v.bg;
    $("#f-tone-other").value = v.tone === "other" ? v.toneLabel || "" : "";
    syncToneOther();
    $("#f-via").value = postV.via || "vgen";
    $("#f-client-type").value = v.ct || "named"; $("#f-client-name").value = v.cn || "";
    syncClientBox();
    syncProofButton();
    $("#f-service").value = v.svc || "";
    fillCtaOptions(v.cta || "auto");
    $("#f-desc-label").textContent = own ? `Description of picture ${i + 1}` : "Description";
    $("#f-desc").placeholder = own ? "What's in this picture? (optional)" : "Story, character, tools…";
    $("#f-desc").value = own ? p.description : postDesc;
    $("#pic-target").hidden = !album;
    ["#art-fields", "#art-more-own"].forEach((sel) => $(sel).classList.toggle("is-pic", own));
    if (!album) return;
    $("#pic-same").checked = p.o.same;
    $("#pic-same-label").textContent = `Picture ${i + 1} uses the post's details`;
    $("#pic-target-note").textContent = p.o.same
      ? `These fields (description, service and button too) are the whole post's. Untick to give picture ${i + 1} its own.`
      : `These fields are now picture ${i + 1}'s own. Tick the box to make it follow the post again.`;
  }
  $("#f-desc").addEventListener("input", (e) => { const p = selPic(); if (pics.length > 1 && !p.o.same) p.description = e.target.value; else postDesc = e.target.value; });
  $("#f-desc").addEventListener("change", () => renderStrip()); // the dot shows which pictures have their own words
  $("#pic-same").addEventListener("change", (e) => {
    const p = selPic();
    p.o = e.target.checked ? { same: true } : { ...postV, same: false }; // untick: starts as a copy of the post
    p.description = e.target.checked ? "" : postDesc;
    loadFields();
    renderStrip();
    if (!e.target.checked) $("#f-title").select();
  });
  ["input", "change"].forEach((type) => $("#art-form").addEventListener(type, (e) => { if (isDetailField(e.target)) { readFields(); if (type === "change") renderStrip(); } }));
  /** A saved picture → its details (older albums saved only some fields: the rest come from the post). */
  function ownDetails(p = {}, post = null) {
    if (!post || !OWN_KEYS.some((k) => p[k] !== undefined)) return { same: true };
    const otherCat = p.category && p.category !== post.category;
    return {
      same: false,
      title: p.title ?? post.title ?? "", year: String(p.year ?? post.year ?? ""),
      month: String((p.own ? p.month : postDay(post.id).month) || ""), day: String((p.own ? p.day : postDay(post.id).day) || ""),
      cat: p.category || post.category,
      sub: p.subcategory_id !== undefined ? p.subcategory_id || "" : otherCat ? "" : post.subcategory_id || "",
      framing: p.framing !== undefined ? p.framing || "" : post.framing || "", tone: p.tone || postTone(post),
      toneLabel: p.tone ? String(p.tone_label || "") : postToneLabel(post),
      bg: p.has_background ?? !!post.has_background,
      ct: p.client_type || (otherCat ? "named" : post.client_type || "named"), cn: p.client_type ? p.client_name || "" : otherCat ? "" : post.client_name || "",
      svc: p.service_id !== undefined ? p.service_id || "" : post.service_id || "", show: (p.show_in_gallery ?? post.show_in_gallery) !== false,
      cta: p.cta_service || post.cta_service || "auto",
    };
  }
  /** The month and day to keep: { month, day }, either one null when not selected (no day without a month). */
  function monthDay(o) {
    const m = Number(o.month), d = Number(o.day);
    const month = m >= 1 && m <= 12 ? m : null;
    return { month, day: month && d >= 1 && d <= 31 ? d : null };
  }
  /** What's wrong with a date's month and day, if anything (the year is checked on its own). */
  function dayProblem(o) {
    const m = Number(o.month), d = Number(o.day);
    if (!o.day) return "";
    if (!m) return "Pick a month for that day, or clear the day.";
    if (d > daysInMonth(o.year, m)) return `${MONTHS[m - 1]} ${Number(o.year) || ""} only has ${daysInMonth(o.year, m)} days.`.replace("  ", " ");
    return "";
  }
  function detailsToSave(o) {
    if (o.same) return {};
    const yr = Number(o.year);
    return {
      own: true, title: o.title.trim(), year: Number.isInteger(yr) && yr > 0 ? yr : null, ...monthDay(o), category: o.cat, subcategory_id: o.sub || null,
      framing: o.framing || null, tone: o.tone === "light" || o.tone === "other" ? o.tone : "dull", has_background: !!o.bg,
      ...(o.tone === "other" ? { tone_label: String(o.toneLabel || "").trim() } : {}),
      service_id: o.svc || null, show_in_gallery: o.show !== false, cta_service: o.cta || "auto",
      ...(o.cat === "commission" ? { client_type: o.ct, client_name: o.ct === "named" ? o.cn.trim() : "" } : {}),
    };
  }
  /* pictures of the post: one big preview; click a thumbnail to edit that picture */
  let selKey = null;
  const selPic = () => pics.find((p) => p.key === selKey) || pics[0];
  const hasOwn = (p) => !p.o.same;
  function renderStrip() {
    const p = selPic(), many = pics.length > 1;
    $("#art-strip").innerHTML = pics.map((x, k) => `
      <button type="button" class="art-thumb ${x === p ? "is-on" : ""}" data-key="${x.key}" aria-pressed="${x === p}"
        aria-label="Picture ${k + 1}${k === 0 && many ? " (cover)" : ""}" title="${many ? "Click to edit · drag to reorder" : ""}">
        <img src="${esc(src(x.path))}" alt="" draggable="false" />
        ${k === 0 && many ? "<span>Cover</span>" : ""}${many && hasOwn(x) ? '<i title="Has its own description or details"></i>' : ""}
      </button>`).join("") +
      `<label class="art-thumb art-thumb-add" for="art-add" title="Add pictures to this post" aria-label="Add pictures">＋</label>`;
  }
  function renderPanel() {
    const p = selPic(), i = pics.indexOf(p), many = pics.length > 1;
    $("#art-preview").src = src(p.path);
    $("#art-stage-badge").hidden = !many || i !== 0;
    $("#art-pics-hint").textContent = many
      ? `${pics.length} pictures. Click one to edit it, drag to reorder. The first is the cover.`
      : "Press ＋ to add more pictures and make this post an album.";
    $("#art-pic-panel").innerHTML = `
      <div class="art-pic-bar">
        <b>${many ? `Picture ${i + 1} of ${pics.length}` : "This picture"}</b>
        <span>
          ${many && i > 0 ? '<button type="button" class="btn btn-ghost gloss" data-pic-cover>★ Make cover</button>' : ""}
          <label class="btn btn-ghost gloss" for="art-replace">Replace</label>
          ${many ? '<button type="button" class="btn btn-danger gloss" data-pic-del>Remove</button>' : ""}
        </span>
      </div>
      ${many ? '<p class="muted small">Its description, title and the rest are in the main fields on the right.</p>' : ""}`;
  }
  function renderPics() { selKey = selPic().key; renderStrip(); renderPanel(); loadFields(); }

  const newPic = (file, description = "", o = ownDetails()) => ({ key: uid(), path: stage(file), description, o });
  $("#art-add").addEventListener("change", (e) => {
    const added = usableImages(e.target.files).map((f) => newPic(f));
    e.target.value = "";
    if (!added.length) return;
    pics.push(...added);
    selKey = added[0].key;
    renderPics();
  });
  $("#art-strip").addEventListener("click", (e) => {
    const t = e.target.closest(".art-thumb[data-key]");
    if (!t || t.dataset.key === selKey) return;
    selKey = t.dataset.key;
    renderPics();
  });
  $("#art-pic-panel").addEventListener("input", (e) => {
    const p = selPic();
    if (e.target.matches("[data-pic-desc]")) p.description = e.target.value;
  });
  $("#art-pic-panel").addEventListener("change", () => renderStrip()); // shows which pictures have their own description
  $("#art-pic-panel").addEventListener("click", async (e) => {
    const p = selPic(), i = pics.indexOf(p);
    if (e.target.closest("[data-pic-cover]")) { pics.unshift(...pics.splice(i, 1)); return renderPics(); }
    if (!e.target.closest("[data-pic-del]")) return;
    if (!p.path.startsWith("new/") && !await ask({ title: `Remove picture ${i + 1} from the post?`, yes: "Remove", forever: true, imgs: [src(p.path)],
      text: "It's deleted for good when you press Save page. Until then you can still cancel." })) return;
    pics.splice(i, 1);
    selKey = (pics[i] || pics[i - 1]).key;
    renderPics();
  });
  $("#art-replace").addEventListener("change", async (e) => {
    const [f] = usableImages(e.target.files);
    e.target.value = "";
    if (!f) return;
    const p = selPic(), i = pics.indexOf(p);
    if (!p.path.startsWith("new/") && !await ask({ title: pics.length > 1 ? `Replace picture ${i + 1}?` : "Replace this image?", yes: "Replace", imgs: [src(p.path)],
      text: "The current picture is deleted for good when you press Save page. Until then you can still cancel." })) return;
    pics[i] = newPic(f, p.description, p.o);
    selKey = pics[i].key;
    renderPics();
  });
  new Sortable($("#art-strip"), {
    draggable: ".art-thumb[data-key]", filter: ".art-thumb-add", animation: 200, ghostClass: "is-ghost", delay: 120, delayOnTouchOnly: true,
    onEnd: (ev) => {
      if (ev.oldIndex === ev.newIndex) return;
      const keys = $$("#art-strip .art-thumb[data-key]").map((el) => el.dataset.key);
      pics.sort((x, y) => keys.indexOf(x.key) - keys.indexOf(y.key));
      renderPics();
    },
  });

  const formState = (form, skip) => JSON.stringify($$("input:not([type=file]), select, textarea", form).filter((el) => !skip || !el.closest(skip)).map((el) => (el.type === "checkbox" ? el.checked : el.value)));
  const artState = () => formState($("#art-form"), "#art-pic-panel, #pic-target, #f-desc, #f-title, #f-year, #f-month, #f-month-text, #f-day, #f-cat, #f-sub, #f-framing, #f-tone, #f-tone-other, #f-bg, #f-via, #f-client-type, #f-client-name, #f-service, #f-cta, #f-project") + JSON.stringify([postV, postDesc, $("#f-characters").value, $("#f-oc-owner").value, $("#f-oc-credit").value, pics.map((p) => [p.path, p.description, p.o]), proofDraft]);
  const askDiscard = () => ask({ title: "Close without keeping these changes?", text: "What you changed in this window will be lost.", yes: "Discard", no: "Keep editing" });
  function closeArt() {
    closeDatePop(false);
    artModal.close();
    if (artIsNew) { // cancelled: never posted
      E.arts = E.arts.filter((a) => a !== editingArt);
      if (E.site.artwork_dates) delete E.site.artwork_dates[editingArt.id];
      redraw();
    }
    editingArt = null; artIsNew = false; pics = [];
  }
  async function tryCloseArt() { if (!artModal.open) return; if (artState() === artSnap || await askDiscard()) closeArt(); }

  /** Checks the window and puts its changes on the artwork (Done, or stepping to the next one). False when something needs fixing first. */
  async function applyArt() {
    const err = $("#art-error");
    err.hidden = true;
    readFields();
    const P = postV, isCommission = P.cat === "commission";
    const problem = (sel, msg) => {
      err.textContent = msg; err.hidden = false;
      if ($(sel).closest("#f-date-pop")) openDatePop(sel); else $(sel).focus();
      return false;
    };
    /** Shows the post's details in the main fields (an album may be showing a picture's own). */
    const toPost = () => { const p = pics.find((x) => x.o.same); if (p) { selKey = p.key; renderPics(); } };
    const yr = Number(P.year);
    if (!P.title.trim()) { toPost(); return problem("#f-title", "Please give the post a title."); }
    if (!Number.isInteger(yr) || yr < 1900 || yr > THIS_YEAR) { toPost(); return problem("#f-year", `Enter a year between 1900 and ${THIS_YEAR}; an exact date isn't needed.`); }
    if (isFuture(P.year, P.month, P.day)) { toPost(); return problem("#f-year", "That date is in the future. Pick today or earlier."); }
    if (dayProblem(P)) { toPost(); return problem(P.month ? "#f-day" : "#f-month-text", dayProblem(P)); }
    const noName = isCommission && P.ct === "named" && !P.cn.trim();
    if (noName && !await ask({ title: "Keep it without a client name?", danger: false, yes: "Yes, keep it", no: "Add a name",
      text: "“Client name” is selected but empty, so no client will be shown. You can also choose Anonymous or Rather not say." })) { toPost(); $("#f-client-name").focus(); return false; }
    if (P.cat === "oc" && $("#f-oc-owner").value === "other" && !$("#f-oc-credit").value.trim()) {
      toPost(); return problem("#f-oc-credit", "Add a creator name for this OC, or choose By me.");
    }
    const badYear = pics.findIndex((p) => !p.o.same && p.o.year !== "" && !(Number(p.o.year) >= 1900 && Number(p.o.year) <= THIS_YEAR));
    if (badYear >= 0) { selKey = pics[badYear].key; renderPics(); return problem("#f-year", `Picture ${badYear + 1}: enter a year between 1900 and ${THIS_YEAR}; an exact date isn't needed.`); }
    const ahead = pics.findIndex((p) => !p.o.same && isFuture(p.o.year, p.o.month, p.o.day));
    if (ahead >= 0) { selKey = pics[ahead].key; renderPics(); return problem("#f-year", `Picture ${ahead + 1}: that date is in the future. Pick today or earlier.`); }
    const badDay = pics.findIndex((p) => !p.o.same && dayProblem(p.o));
    if (badDay >= 0) { const o = pics[badDay].o; selKey = pics[badDay].key; renderPics(); return problem(o.month ? "#f-day" : "#f-month-text", `Picture ${badDay + 1}: ${dayProblem(o)}`); }
    const row = editingArt;
    const serviceId = P.svc || null;
    if (serviceId && serviceId !== row.service_id) row.service_position = photosOf(serviceId).length + 1;
    Object.assign(row, {
      title: P.title.trim(),
      year: yr,
      category: P.cat,
      description: postDesc.trim(),
      client_type: isCommission ? P.ct : null,
      client_name: isCommission && P.ct === "named" ? P.cn.trim() : "",
      service_id: serviceId,
      show_in_gallery: P.show,
      subcategory_id: P.sub || null,
      framing: P.framing || null,
      has_background: !!P.bg,
      tone: P.tone === "light" ? "light" : "dull", // "Other" is kept in artwork_other_tones below
      cta_service: P.cta,
      image_path: pics[0].path,
      photos: pics.length > 1 ? pics.map((p) => ({ path: p.path, description: p.o.same ? "" : p.description.trim(), ...detailsToSave(p.o) })) : [],
    });
    if (!$("#finish-box").hidden && $("#f-publish").checked) row.show_in_gallery = true; // finished: leaves "To finish"
    E.site.artwork_dates ??= {};
    const md = monthDay(P);
    if (md.month) E.site.artwork_dates[row.id] = md;
    else delete E.site.artwork_dates[row.id];
    E.site.artwork_other_tones ??= {};
    if (P.tone === "other") E.site.artwork_other_tones[row.id] = String(P.toneLabel || "").trim();
    else delete E.site.artwork_other_tones[row.id];
    rememberToneLabels([P, ...pics.filter((p) => !p.o.same).map((p) => p.o)].filter((o) => o.tone === "other").map((o) => o.toneLabel));
    E.site.artwork_sources ??= {};
    if (isCommission) E.site.artwork_sources[row.id] = P.via === "other" ? "other" : "vgen";
    else delete E.site.artwork_sources[row.id];
    E.site.artwork_projects ??= {};
    if ((E.site.projects?.items || []).some((p) => p.id === $("#f-project").value)) E.site.artwork_projects[row.id] = $("#f-project").value;
    else delete E.site.artwork_projects[row.id];
    setQuality(row.id, $("#f-quality").checked);
    E.site.proofs ??= {};
    E.site.proofs.items = [...(E.site.proofs.items || []).filter((p) => p.artwork_id !== row.id), ...proofDraft];
    E.site.artwork_characters ??= {};
    const characterTags = [...new Set($("#f-characters").value.split(",").map((name) => name.trim()).filter(Boolean))];
    if (characterTags.length) E.site.artwork_characters[row.id] = characterTags;
    else delete E.site.artwork_characters[row.id];
    E.site.character_registry ??= {};
    characterTags.forEach((name) => {
      const key = characterFolderKey(name);
      if (!E.site.character_registry[key]) E.site.character_registry[key] = { name, creator_type: "unknown", creator_name: "" };
    });
    E.site.character_folders ??= {};
    E.site.oc_credits ??= {};
    if (P.cat === "oc" && $("#f-oc-owner").value === "other" && $("#f-oc-credit").value.trim()) {
      E.site.oc_credits[row.id] = { by: "other", credit: $("#f-oc-credit").value.trim() };
    } else if (P.cat === "oc") E.site.oc_credits[row.id] = { by: "me", credit: "" };
    else delete E.site.oc_credits[row.id];
    artIsNew = false;
    return true;
  }
  $("#art-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!await applyArt()) return;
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
  /* the arrows go through the services in their order on the Commission page */
  const svcStepper = addStepper(svcModal, "service");
  let svcNav = [];
  const serviceOrder = () => [...new Set($$("#services .service[data-id]").map((c) => c.dataset.id))];
  const svcNavIds = () => svcNav.filter((id) => E.services.some((x) => x.id === id));
  function syncSvcNav() {
    const ids = svcIsNew ? [] : svcNavIds(), at = editingSvc ? ids.indexOf(editingSvc.id) : -1;
    svcStepper.show({ at, total: ids.length, title: (dir) => E.services.find((x) => x.id === ids[at + dir])?.name ?? null }, stepSvc);
  }
  async function stepSvc(dir) {
    if (!svcModal.open || svcIsNew || !editingSvc) return;
    const ids = svcNavIds(), i = ids.indexOf(editingSvc.id), next = i >= 0 && E.services.find((x) => x.id === ids[i + dir]);
    if (!next) return;
    if (svcState() !== svcSnap) {
      const name = $("#s-name").value.trim();
      if (!await applySvc()) return;
      redraw();
      keptChanges(name);
    }
    openService(next, svcNav);
    svcModal.scrollTop = 0;
  }

  function openService(s, nav = null) {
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
    $("#s-local").value = E.site.payment.local_prices?.[editingSvc.id] ?? "";
    syncLocalHint();
    $("#s-includes").value = (editingSvc.includes || []).join("\n");
    $("#s-notes").value = editingSvc.notes || "";
    $("#s-norev").checked = !!editingSvc.no_revisions;
    $("#svc-delete").hidden = svcIsNew;
    $("#svc-error").hidden = true;
    refreshSvcPhotos();
    svcNav = nav || serviceOrder();
    syncSvcNav();
    if (!svcModal.open) svcModal.showModal(); // already open when stepping to the next one
    svcSnap = svcState();
    if (svcIsNew) $("#s-name").focus();
  }
  function refreshSvcPhotos() {
    if (!editingSvc) return;
    const photos = photosOf(editingSvc.id);
    $("#svc-photo-grid").innerHTML = photos.map((p, i) => `
      <figure class="svc-photo" data-id="${p.id}" title="Click to edit · drag to reorder">
        <img src="${esc(src(p.service_id === editingSvc.id ? p.image_path : ownPicFor(p, editingSvc.id).path))}" alt="" draggable="false" />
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
      if (art.service_id === editingSvc.id) art.service_id = null;
      (art.photos || []).forEach((p) => { if (p.service_id === editingSvc.id) p.service_id = null; });
      refreshSvcPhotos(); redraw();
      return;
    }
    const fig = e.target.closest(".svc-photo");
    if (fig) openArt(E.arts.find((a) => a.id === fig.dataset.id), false, [...new Set($$("#svc-photo-grid .svc-photo[data-id]").map((f) => f.dataset.id))]); // the arrows go through this service's photos
  });
  new Sortable($("#svc-photo-grid"), {
    animation: 220, ghostClass: "is-ghost", delay: 150, delayOnTouchOnly: true,
    onEnd: (ev) => {
      if (ev.oldIndex === ev.newIndex) return;
      $$("#svc-photo-grid .svc-photo").forEach((el, i) => { const a = E.arts.find((x) => x.id === el.dataset.id); if (a) a.service_position = i + 1; });
      refreshSvcPhotos(); redraw();
    },
  });
  $("#svc-upload").addEventListener("change", async (e) => {
    const files = usableImages(e.target.files);
    e.target.value = "";
    const svc = editingSvc;
    const infos = await Promise.all(files.map(newPostInfo));
    let pos = photosOf(svc.id).length;
    files.forEach((f, k) => {
      const { dateFrom, ...named } = infos[k];
      const row = newArtRow(stage(f), { ...named, category: "commission", service_id: svc.id, service_position: ++pos });
      E.arts.push(row);
      noteDate(row, f, dateFrom);
    });
    refreshSvcPhotos(); redraw();
    if (files.length) say(`${plural(files.length, "photo")} added.${datedNote(infos)} They also show in your gallery as commissions; open one to change its details.`);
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
    if (characterPhotoTarget) {
      const target = characterPhotoTarget;
      ids.forEach((id) => {
        const art = E.arts.find((row) => row.id === id);
        if (art) tagCharacterOnArtwork(art, target);
      });
      characterPhotoTarget = "";
      $("#pick-modal").close();
      redraw();
      say(ids.length ? `${plural(ids.length, "artwork")} added to ${target}. Press Save page to publish.` : `No photos selected for ${target}.`);
      return;
    }
    let pos = photosOf(editingSvc.id).length;
    ids.forEach((id) => Object.assign(E.arts.find((a) => a.id === id), { service_id: editingSvc.id, service_position: ++pos }));
    $("#pick-modal").close();
    refreshSvcPhotos(); redraw();
  });
  /** Checks the window and puts its changes on the service (Done, or stepping to the next one). False when something needs fixing first. */
  async function applySvc() {
    const err = $("#svc-error");
    err.hidden = true;
    const priceRaw = $("#s-price").value;
    const problem = (sel, msg) => { err.textContent = msg; err.hidden = false; $(sel).focus(); return false; };
    if (!$("#s-name").value.trim()) return problem("#s-name", "Please give the service a name.");
    if (priceRaw !== "" && !(Number(priceRaw) >= 0)) return problem("#s-price", "The price can't be negative.");
    const localRaw = $("#s-local").value;
    if (localRaw !== "" && !(Number(localRaw) >= 0)) return problem("#s-local", "The peso price can't be negative.");
    if (priceRaw === "" && !await ask({ title: "No price?", text: "Clients won't see any price for this service.", danger: false, yes: "Keep it without a price", no: "Add a price" })) { $("#s-price").focus(); return false; }
    if (!svcIsNew && editingSvc.status !== "closed" && $("#s-status").value === "closed" && !await ask({ title: `Close “${editingSvc.name}”?`, yes: "Close service", danger: false,
      text: "Clients won't be able to send inquiries for it until you reopen it." })) return false;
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
    const own = (E.site.payment.local_prices ??= {});
    if (localRaw === "") delete own[editingSvc.id]; else own[editingSvc.id] = Number(localRaw);
    if (svcIsNew) E.services.push(editingSvc);
    return true;
  }
  $("#svc-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!await applySvc()) return;
    const id = editingSvc.id;
    closeService();
    redraw();
    if (svcIsNew) location.hash = `#service/${id}`;
    say("Done. Visitors see it after you press Save page.");
  });
  /** Under the peso price: what it will be if you leave it empty. */
  function syncLocalHint() {
    const rate = Number(E.site.payment.local_rate), price = $("#s-price").value, cur = $("#s-currency").value.trim() || "$";
    const auto = rate > 0 && price !== "" && cur === "$" ? Math.round((Number(price) * rate) / 10) * 10 : null;
    $("#s-local").placeholder = auto != null ? `auto: ₱${auto.toLocaleString()}` : "";
    $("#s-local-hint").textContent = auto != null ? `Leave it empty to use your peso rate (₱${rate} per $1): ₱${auto.toLocaleString()}. Type a number to set this service's own peso price.`
      : rate > 0 ? "Only dollar ($) prices convert by themselves. Type a peso price to show one."
      : "Clients paying with GCash or MariBank see this price. Or set one peso rate for every service in Guidelines.";
  }
  ["#s-price", "#s-currency"].forEach((sel) => $(sel).addEventListener("input", syncLocalHint));

  async function deleteService(svc) {
    if (!svc) return false;
    const ex = photosOf(svc.id);
    if (!await ask({ title: `Delete the service “${svc.name}”?`, yes: "Delete service", forever: true, imgs: ex.map((p) => src(p.image_path)),
      text: `Its page, price and details are removed from your site when you press Save page.${ex.length ? ` Its ${plural(ex.length, "example photo")} ${ex.length === 1 ? "stays" : "stay"} in your gallery.` : ""} To only pause it, set its status to Closed instead.` })) return false;
    delete E.site.payment.local_prices?.[svc.id]; // its own peso price goes too
    E.arts.forEach((a) => {
      if (a.service_id === svc.id) a.service_id = null;
      if (a.cta_service === svc.id) a.cta_service = "auto";
      (a.photos || []).forEach((p) => {
        if (p.service_id === svc.id) p.service_id = null;
        if (p.cta_service === svc.id) p.cta_service = "auto";
      });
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
  /* the pictures chosen for each tone: dull ones show in dark mode, light ones in light mode */
  let featSel = { dull: [], light: [] }, featTone = "dull";
  const FEAT_MAX = 6; // pictures in the Home banner
  const visibleArts = () => galleryArts();
  const toneOfArt = (a) => (a.tone === "light" || a.tone === "other" ? a.tone : "dull"); // "Other" (sketches…) is in neither tab
  function openFeatured() {
    const cfgNow = E.site.featured || { mode: "order", ids: [] };
    const keep = (ids, tone) => (ids || []).filter((id) => visibleArts().some((a) => a.id === id && toneOfArt(a) === tone)).slice(0, FEAT_MAX);
    featSel = { dull: keep(cfgNow.ids, "dull"), light: keep(cfgNow.ids_light, "light") };
    featTone = firstTone();
    $("#feat-mode").value = cfgNow.mode || "order";
    $("#feat-error").hidden = true;
    drawFeatGrid();
    $("#feat-modal").showModal();
  }
  function drawFeatGrid() {
    const arts = Rette.newestFirst(visibleArts().filter((a) => toneOfArt(a) === featTone));
    $("#feat-grid").innerHTML = arts.map((a) => `
      <label class="pick-item" data-id="${a.id}"><input type="checkbox" value="${a.id}" />
        <img src="${esc(a.url)}" alt="" loading="lazy" /><span>${esc(a.title)}</span><b class="feat-n"></b></label>`).join("")
      || `<p class="muted small">No ${featTone === "light" ? "light" : "dull"} colored artworks yet. Set an artwork's color style in its window.</p>`;
    syncFeatured();
  }
  function syncFeatured() {
    const mode = $("#feat-mode").value, picking = mode === "pick";
    const toneName = featTone === "light" ? "light" : "dull", modeName = featTone === "light" ? "light mode" : "dark mode";
    $("#feat-hint").textContent = {
      order: "The first 6 dull artworks on your Artwork page (newest year first). In light mode, light ones first.",
      pick: "Choose up to 6 dull colored pictures for dark mode and up to 6 light colored ones for light mode. Any spot you leave open shows the newest artworks of that color.",
      recent: "The 6 newest posts. Dull ones come first (light ones in light mode).",
      daily: "6 random artworks, the same for everyone, changing at midnight (Philippine time).",
    }[mode] + " Click a picture below to choose how it's cropped in the banner.";
    $("#feat-grid").hidden = $("#feat-count").hidden = $("#feat-tone").hidden = !picking;
    $$("#feat-tone [data-feat-tone]").forEach((b) => {
      const on = b.dataset.featTone === featTone;
      b.classList.toggle("is-active", on);
      b.setAttribute("aria-selected", on);
    });
    const preview = Rette.pickFeatured(visibleArts(), { mode, ids: featSel.dull, ids_light: featSel.light }, picking ? featTone : firstTone());
    const sel = featSel[featTone];
    // the ones you chose can be dragged into a new order; the newest artworks filling the open spots stay after them
    const chosen = (a) => picking && sel.includes(a.id);
    $("#feat-now").innerHTML = `<span class="muted small">${picking ? `In the banner in ${modeName}${sel.length > 1 ? " (drag your picks to change the order)" : ""}:` : "Today:"}</span>` +
      preview.map((a) => `<button type="button" class="feat-crop ${E.site.banner_crops?.[a.id] ? "is-set" : ""} ${chosen(a) ? "is-picked" : ""}" data-banner-crop="${esc(a.id)}"
        title="${chosen(a) ? `Drag to move “${esc(a.title)}”, or click to crop it for the banner` : `Crop “${esc(a.title)}” for the banner`}">
        ${chosen(a) ? `<b class="feat-n">${sel.indexOf(a.id) + 1}</b>` : ""}<img src="${esc(a.url)}" alt="${esc(a.title)}" draggable="false" /><span>${E.site.banner_crops?.[a.id] ? "Cropped" : "Crop"}</span></button>`).join("");
    $$("#feat-grid .pick-item").forEach((el) => {
      const i = sel.indexOf(el.dataset.id);
      $("input", el).checked = i >= 0;
      $(".feat-n", el).textContent = i >= 0 ? i + 1 : "";
    });
    $("#feat-count").textContent = `Up to ${FEAT_MAX} ${toneName} colored pictures for ${modeName}. The numbers are their order in the banner; drag them in the strip above to change it. ${sel.length} of ${FEAT_MAX} chosen${sel.length < FEAT_MAX ? `: the rest are your newest ${toneName} colored artworks` : ""}.`;
  }
  $("#feat-mode").addEventListener("change", syncFeatured);
  let featDragged = false; // a drag just ended: don't treat its release as a click (which opens the crop)
  new Sortable($("#feat-now"), {
    draggable: ".feat-crop.is-picked", animation: 180, ghostClass: "is-ghost", delay: 120, delayOnTouchOnly: true,
    onEnd: (ev) => {
      featDragged = true;
      setTimeout(() => { featDragged = false; }, 50);
      if (ev.oldIndex === ev.newIndex) return;
      const ids = $$("#feat-now .feat-crop.is-picked").map((el) => el.dataset.bannerCrop);
      featSel[featTone] = ids.filter((id) => featSel[featTone].includes(id));
      syncFeatured();
    },
  });
  $("#feat-now").addEventListener("click", (e) => { // a picture in the banner: choose its crop
    if (featDragged) return;
    const b = e.target.closest("[data-banner-crop]");
    const art = b && E.arts.find((a) => a.id === b.dataset.bannerCrop);
    if (!art) return;
    editingThumbnailType = "banner";
    openCharacterCrop(art);
  });
  $("#feat-tone").addEventListener("click", (e) => {
    const b = e.target.closest("[data-feat-tone]");
    if (!b || b.dataset.featTone === featTone) return;
    featTone = b.dataset.featTone;
    $("#feat-error").hidden = true;
    drawFeatGrid();
  });
  $("#feat-grid").addEventListener("change", (e) => {
    const id = e.target.value, sel = featSel[featTone];
    $("#feat-error").hidden = true;
    if (!e.target.checked) featSel[featTone] = sel.filter((x) => x !== id);
    else if (sel.length < FEAT_MAX) sel.push(id);
    else { e.target.checked = false; $("#feat-error").textContent = `You can only choose ${FEAT_MAX} for each color. Unselect one first.`; $("#feat-error").hidden = false; }
    syncFeatured();
  });
  $("#feat-done").addEventListener("click", () => {
    const mode = $("#feat-mode").value, old = E.site.featured || {};
    E.site.featured = mode === "pick"
      ? { mode, ids: featSel.dull, ids_light: featSel.light }
      : { mode, ids: old.ids || [], ...(old.ids_light ? { ids_light: old.ids_light } : {}) };
    $("#feat-modal").close();
    redraw();
  });

  /* =========================================================
     FOLDERS: Commission, Fanart and OCs hold folders, folders can hold folders
     ========================================================= */
  const folderById = (id) => (id ? E.subcats.find((f) => f.id === id) : null);
  const folderOfCard = (b) => folderById(b.closest("[data-folder]")?.dataset.folder);
  const kidsOf = (cat, parent) => E.subcats.filter((f) => f.category === cat && (f.parent_id || null) === (parent || null)).sort((x, y) => x.position - y.position);
  /** This folder and every folder inside it. */
  function subtree(id) {
    const out = [id];
    for (let k = 0; k < out.length; k++) E.subcats.forEach((f) => { if (f.parent_id === out[k]) out.push(f.id); });
    return out;
  }
  const pathName = (id) => { const names = []; for (let f = folderById(id), n = 0; f && n < 50; f = folderById(f.parent_id), n++) names.unshift(f.name); return names.join(" › "); };
  const placeName = (cat, id) => (id ? `${TAB_LABEL[cat]} › ${pathName(id)}` : TAB_LABEL[cat]);
  /** Posts with a picture in this folder, or in a folder inside it. */
  const artsIn = (id) => { const ids = new Set(subtree(id)); return E.arts.filter((a) => ids.has(a.subcategory_id) || (a.photos || []).some((p) => ids.has(p.subcategory_id))); };

  function decorateFolders() {
    const grid = $("#gallery .folders");
    if (!grid) return;
    $$(".folder[data-folder]", grid).forEach((card) => {
      const f = folderById(card.dataset.folder);
      if (card.dataset.dec || !f) return;
      card.dataset.dec = "1";
      card.insertAdjacentHTML("beforeend", `<span class="ed-ui ed-art-tools ed-folder-tools">
        ${folderQ || galleryFilter === "all" ? "" : `<span class="ed-btn ed-folder-grip" title="Drag to reorder" aria-hidden="true">⠿</span>`}
        <span class="ed-btn" role="button" tabindex="0" data-act="folder-rename" title="Rename">${ICON.pencil}</span>
        <span class="ed-btn" role="button" tabindex="0" data-act="folder-thumbnail" title="Choose or remove thumbnail">▧</span>
        <span class="ed-btn" role="button" tabindex="0" data-act="folder-move" title="Move into another folder">${ICON.move}</span>
        <span class="ed-btn" role="button" tabindex="0" data-act="folder-hide" title="${f.hidden ? "Show to visitors again" : "Hide from visitors (with everything in it)"}">${f.hidden ? ICON.eyeOff : ICON.eye}</span>
        <span class="ed-btn ed-x" role="button" tabindex="0" data-act="folder-del" title="Delete folder">✕</span></span>`);
    });
    // while searching, only some folders show: no dragging (it would mix up the order) and no new-folder tile.
    // The All tab mixes the folders of every tab: no dragging there either
    if (!folderQ && !$(":scope > .ed-new-tile", grid)) grid.insertAdjacentHTML("beforeend", `<button type="button" class="ed-ui ed-new-tile folder-new-tile" data-act="folder-new">${ICON.folder} ＋ New folder</button>`);
    if (!grid._sortable) {
      grid._sortable = new Sortable(grid, {
        handle: ".ed-folder-grip", draggable: ".folder", animation: 200, ghostClass: "is-ghost",
        onEnd: (ev) => {
          if (ev.oldIndex === ev.newIndex) return;
          $$(".folder[data-folder]", grid).forEach((c, k) => { const f = folderById(c.dataset.folder); if (f) f.position = k + 1; });
          redraw();
        },
      });
    }
  }

  function decorateCharacters() {
    const block = $("#gallery .character-block");
    $$("#gallery .character-card[data-character-card]").forEach((card) => {
      if ($(".character-edit-btn", card)) return;
      card.insertAdjacentHTML("beforeend", `<button type="button" class="ed-ui ed-btn character-edit-btn" data-act="character-edit" data-character-key="${esc(card.dataset.characterCard)}" data-character-name="${esc(card.dataset.characterName)}" aria-label="Edit ${esc(card.dataset.characterName)} folder" title="Edit character folder">${ICON.pencil}</button>`);
    });
    const scope = (block && $(".characters-toggle", block))?.dataset.characters || "";
    if (block && /^(all|oc)\|/.test(scope) && !$(".character-create-btn", block)) {
      $(".character-list", block)?.insertAdjacentHTML("beforebegin", `<button type="button" class="ed-ui ed-add character-create-btn" data-act="character-new">＋ Create character</button>`);
    }
  }

  /** The folder picker. Resolves to { cat, id } (id null = no folder) or null when cancelled. */
  function pickFolder({ title, note = "", cats, current, skip = [] }) {
    const d = $("#folder-modal");
    $("#folder-title").textContent = title;
    $("#folder-note").textContent = note;
    const row = (cat, f, depth) => `
      <button type="button" class="folder-row ${current?.cat === cat && (current.id || null) === (f ? f.id : null) ? "is-on" : ""}" data-cat="${cat}" data-id="${f ? f.id : ""}"
        style="--depth:${depth}" ${f && skip.includes(f.id) ? "disabled" : ""}>${f ? ICON.folder : '<span class="folder-root">▾</span>'}
        <span>${f ? esc(f.name) : `<b>${TAB_LABEL[cat]}</b> <small>(not in a folder)</small>`}${f?.hidden ? " <small>(hidden)</small>" : ""}${current?.cat === cat && (current.id || null) === (f ? f.id : null) ? " <small>· it's here now</small>" : ""}</span></button>`;
    const tree = (cat, parent, depth) => kidsOf(cat, parent).map((f) => row(cat, f, depth) + (skip.includes(f.id) ? "" : tree(cat, f.id, depth + 1))).join("");
    $("#folder-tree").innerHTML = cats.map((cat) => row(cat, null, 0) + tree(cat, null, 1)).join("");
    d.returnValue = "";
    d.showModal();
    return new Promise((done) => {
      $("#folder-tree").onclick = (e) => {
        const b = e.target.closest(".folder-row:not([disabled])");
        if (!b) return;
        done({ cat: b.dataset.cat, id: b.dataset.id || null });
        d.close("picked");
      };
      d.addEventListener("close", () => { if (d.returnValue !== "picked") done(null); }, { once: true });
    });
  }

  async function newFolder() {
    // on the All tab, first ask where it goes
    const at = CATEGORIES.includes(galleryFilter) ? { cat: galleryFilter, id: galleryFolder }
      : await pickFolder({ title: "Where should the new folder go?", note: "Pick a category, or a folder to put it inside.", cats: CATEGORIES });
    if (!at) return;
    const where = placeName(at.cat, at.id);
    const out = await itemWindow(`New folder in ${where}`, [{ key: "name", label: "Folder name, e.g. Minecraft" }], { name: "" });
    if (!out?.name) return;
    const sibs = kidsOf(at.cat, at.id);
    if (sibs.some((f) => f.name.toLowerCase() === out.name.toLowerCase())) return say(`${where} already has a folder called “${out.name}”.`, true);
    const row = { id: uid(), category: at.cat, name: out.name, position: Math.max(0, ...sibs.map((f) => f.position)) + 1, created_at: new Date().toISOString(), hidden: false, parent_id: at.id || null };
    E.subcats.push(row);
    redraw();
    say(`Folder “${out.name}” added. Open it to post straight into it, or use the folder-arrow button on any artwork to move it in.`);
  }
  async function renameFolder(f) {
    const out = await itemWindow("Rename folder", [{ key: "name", label: "Folder name" }], { name: f.name });
    if (!out?.name || out.name === f.name) return;
    f.name = out.name;
    redraw();
  }
  function chooseFolderThumbnail(f) {
    editingThumbnailType = "folder";
    editingThumbnailKey = f.id;
    editingThumbnailName = f.name;
    $("#character-art-title").textContent = `Choose a thumbnail for ${f.name}`;
    $("#character-art-for").textContent = `Choose an artwork inside ${f.name}. You can position and crop it next.`;
    $("#character-thumb-auto").textContent = "Use automatic collage";
    $("#folder-thumb-remove").hidden = false;
    $("#character-art-search").value = "";
    renderCharacterArtChoices();
    characterArtModal.showModal();
  }
  async function toggleFolder(f) {
    const inside = artsIn(f.id);
    if (!f.hidden && !await ask({ title: `Hide the folder “${f.name}”?`, yes: "Hide it", danger: false, imgs: inside.map((a) => src(a.image_path)),
      text: `Visitors won't see it${inside.length ? `, or the ${plural(inside.length, "artwork")} in it` : ""}, until you show it again. Folders inside it are hidden too. Nothing is deleted.` })) return;
    f.hidden = !f.hidden;
    redraw();
  }
  async function moveFolder(f) {
    const to = await pickFolder({ title: `Move “${f.name}” into…`, note: "A folder stays in its own category.", cats: [f.category], current: { cat: f.category, id: f.parent_id || null }, skip: subtree(f.id) });
    if (!to || (to.id || null) === (f.parent_id || null)) return;
    f.parent_id = to.id;
    f.position = Math.max(0, ...kidsOf(f.category, to.id).filter((x) => x !== f).map((x) => x.position)) + 1;
    redraw();
    say(`“${f.name}” is now in ${placeName(f.category, to.id)}.`);
  }
  async function deleteFolder(f) {
    const arts = E.arts.filter((a) => a.subcategory_id === f.id || (a.photos || []).some((p) => p.subcategory_id === f.id)).length;
    const kids = E.subcats.filter((x) => x.parent_id === f.id).length;
    const up = f.parent_id || null, upName = placeName(f.category, up);
    if (!await ask({ title: `Delete the folder “${f.name}”?`, yes: "Delete folder", forever: true,
      text: arts || kids ? `What's in it (${[arts ? plural(arts, "artwork") : "", kids ? plural(kids, "folder") : ""].filter(Boolean).join(" and ")}) moves up to ${upName}. No artwork is deleted.` : "It's empty." })) return;
    E.subcats.forEach((x) => { if (x.parent_id === f.id) x.parent_id = up; });
    E.arts.forEach((a) => {
      if (a.subcategory_id === f.id) a.subcategory_id = up;
      (a.photos || []).forEach((p) => { if (p.subcategory_id === f.id) p.subcategory_id = up; });
    });
    E.subcats = E.subcats.filter((x) => x.id !== f.id);
    if (E.site.folder_thumbnails) delete E.site.folder_thumbnails[f.id];
    Object.keys(E.site.character_folders || {}).forEach((key) => { if (E.site.character_folders[key] === f.id) E.site.character_folders[key] = null; });
    if (galleryFolder === f.id) location.hash = up ? `#artwork/${f.category}/${up}` : `#artwork/${f.category}`;
    redraw();
  }
  async function moveArt(row) {
    const to = await pickFolder({ title: `Move “${row.title}” to…`, note: "Pick a category, or a folder inside one.", cats: CATEGORIES, current: { cat: row.category, id: row.subcategory_id || null } });
    if (!to || (to.cat === row.category && (to.id || null) === (row.subcategory_id || null))) return;
    row.category = to.cat;
    row.subcategory_id = to.id;
    redraw();
    say(`Moved to ${placeName(to.cat, to.id)}.`);
  }

  /* =========================================================
     SELECTING SEVERAL ARTWORKS: give them all the same framing,
     color tone, service or background at once, or delete them
     ========================================================= */
  let selecting = false, lastPicked = null;
  const picked = new Set(); // ids of the selected posts
  const shownFigs = () => $$("#gallery .art[data-id]");
  /** The ones you can see: not in a folded section (Select all and Shift-click leave those alone). */
  const openFigs = () => shownFigs().filter((f) => !f.closest(".art-group.is-collapsed"));
  function syncSelect() {
    if (!E) return;
    picked.forEach((id) => { if (!E.arts.some((a) => a.id === id)) picked.delete(id); }); // deleted since
    document.documentElement.classList.toggle("ed-selecting", selecting);
    shownFigs().forEach((f) => f.classList.toggle("is-picked", selecting && picked.has(f.dataset.id)));
    const shown = selecting && currentRoute().route === "artwork"; // the artworks are only on the Artwork page
    $("#ed-select-bar").hidden = !shown;
    $("#ed-select-btn").hidden = shown; // its "Done" button ends it
    $("#ed-bar").classList.toggle("is-selecting", shown);
    $("#sel-count").textContent = picked.size ? `${plural(picked.size, "artwork")} selected` : "Click artworks to select them";
    $("#sel-edit").disabled = $("#sel-clear").disabled = !picked.size;
  }
  window.addEventListener("hashchange", () => setTimeout(syncSelect)); // leaving the Artwork page hides the selection row
  function setSelecting(on) {
    selecting = on;
    if (!on) { picked.clear(); lastPicked = null; }
    if (on && currentRoute().route !== "artwork") location.hash = "#artwork"; // pressed on another page: go to the artworks
    syncSelect();
    if (on) say("Click artworks to select them (Shift-click selects a range), then press Edit selected to change, move or delete them.");
  }
  /** Ticks or unticks one artwork; with Shift, everything between it and the last one clicked. */
  function pickFig(f, range) {
    const id = f.dataset.id, figs = openFigs();
    const from = range && lastPicked ? figs.findIndex((x) => x.dataset.id === lastPicked) : -1;
    if (from >= 0) {
      const to = figs.indexOf(f);
      figs.slice(Math.min(from, to), Math.max(from, to) + 1).forEach((x) => picked.add(x.dataset.id));
    } else if (picked.has(id)) picked.delete(id);
    else picked.add(id);
    lastPicked = id;
    syncSelect();
  }

  /** Moves every selected post into one category or folder. */
  async function movePicked() {
    const rows = E.arts.filter((a) => picked.has(a.id));
    if (!rows.length) return say("Select some artworks first.");
    const at = (r) => `${r.category}|${r.subcategory_id || ""}`, together = rows.every((r) => at(r) === at(rows[0]));
    const to = await pickFolder({ title: `Move ${plural(rows.length, "artwork")} to…`, note: "Pick a category, or a folder inside one.", cats: CATEGORIES,
      current: together ? { cat: rows[0].category, id: rows[0].subcategory_id || null } : null });
    if (!to) return;
    const moving = rows.filter((r) => at(r) !== `${to.cat}|${to.id || ""}`);
    if (!moving.length) return say(`They're already in ${placeName(to.cat, to.id)}.`);
    moving.forEach((r) => { r.category = to.cat; r.subcategory_id = to.id; });
    redraw();
    say(`${plural(moving.length, "artwork")} moved to ${placeName(to.cat, to.id)}. Press Save page to publish it.`);
  }

  /** Deletes every selected post after one confirmation (with the password, like deleting a single one). */
  async function deletePicked() {
    const rows = E.arts.filter((a) => picked.has(a.id));
    if (!rows.length) return say("Select some artworks first.");
    if (rows.length === 1) return deleteArt(rows[0]);
    const pics = rows.flatMap((r) => photosIn(r).map((p) => src(p.path)));
    const examples = rows.filter((r) => E.services.some((s) => s.id === r.service_id)).length;
    const unseen = rows.length - openFigs().filter((f) => picked.has(f.dataset.id)).length; // ticked in another tab or folder, before filtering, or in a folded section
    if (!await ask({ title: `Delete ${plural(rows.length, "artwork")}?`, yes: `Delete ${plural(rows.length, "artwork")}`, forever: true, imgs: rows.map((r) => src(r.image_path)),
      text: `They are removed from your site and storage when you press Save page${pics.length > rows.length ? ` (${plural(pics.length, "picture")} in all, with the albums)` : ""}.`
        + (unseen > 0 ? ` ${unseen} of them ${unseen === 1 ? "isn't" : "aren't"} on the screen right now (selected in another tab, folder or filter, or in a folded section).` : "")
        + (examples ? ` ${examples} of them ${examples === 1 ? "is a service example" : "are service examples"}.` : "") })) return;
    rows.forEach(dropArt);
    picked.clear(); lastPicked = null;
    redraw();
    say(`${plural(rows.length, "artwork")} deleted. Press Save page to publish it, or Cancel to bring them back.`);
  }

  const bulkModal = $("#bulk-modal");
  const KEEP = "__keep"; // "Different …": each artwork keeps its own
  let bulkRows = [];
  const albumPics = (r) => (r.photos?.length > 1 ? r.photos : []);
  /** What each selected post has, and each album picture with its own details (those change too). */
  function bulkUnits(rows) {
    const one = (o, tone, label) => ({ framing: o.framing || "", tone, label: String(label || "").trim(), bg: o.has_background ? "yes" : "no", svc: o.service_id || "",
      commission: o.category === "commission", ct: o.client_type || "named", cn: (o.client_type || "named") === "named" ? String(o.client_name || "").trim() : "" });
    return rows.flatMap((r) => [
      one(r, postTone(r), postToneLabel(r)),
      ...albumPics(r).filter((p) => p.own).map((p) => one(p, p.tone === "light" || p.tone === "other" ? p.tone : "dull", p.tone_label)),
    ]);
  }
  /** One field's choices. If the artworks don't all have the same value, it starts on "Different …". */
  function fillBulkSelect(sel, values, options, mixedLabel) {
    const same = new Set(values).size === 1;
    sel.innerHTML = (same ? "" : `<option value="${KEEP}">${esc(mixedLabel)}</option>`) +
      options.map(([v, label]) => `<option value="${esc(v)}">${esc(label)}</option>`).join("");
    sel.value = same ? values[0] : KEEP;
    if (sel.selectedIndex < 0) sel.selectedIndex = 0; // e.g. a service that was deleted
    sel.dataset.start = sel.value;
    sel.closest("label").classList.toggle("is-mixed", !same);
    sel.classList.toggle("is-mixed", sel.value === KEEP);
  }
  /**
   * An on/off box for the selected artworks. If only some of them have it, it starts with a dash (each keeps its own);
   * clicking it then goes: ticked for all → off for all → back to the dash.
   */
  function fillBulkCheck(box, values) {
    const same = new Set(values).size === 1;
    box.indeterminate = !same;
    box.checked = same && values[0];
    box.dataset.start = same ? String(box.checked) : "mixed";
    box.dataset.was = same ? "" : "mixed";
  }
  $$("#bulk-form [data-tri]").forEach((box) => box.addEventListener("click", () => {
    if (box.dataset.start !== "mixed") return;
    if (box.dataset.was === "off") { box.checked = false; box.indeterminate = true; box.dataset.was = "mixed"; }
    else box.dataset.was = box.checked ? "on" : "off";
  }));
  /** null: leave each artwork as it is; true / false: give them all that. */
  const bulkCheck = (box) => (box.indeterminate || String(box.checked) === box.dataset.start ? null : box.checked);
  function syncBulkTone() {
    $("#b-tone-other-box").hidden = $("#b-tone").value !== "other";
    $("#b-client-name-wrap").hidden = $("#b-client-type").value !== "named";
    $("#b-client-error").hidden = true;
    $$("#bulk-form select").forEach((s) => s.classList.toggle("is-mixed", s.value === KEEP));
    $$("#bulk-form [data-tri]").forEach((b) => b.closest("label").classList.toggle("is-mixed", b.indeterminate));
  }
  $("#bulk-form").addEventListener("change", syncBulkTone);
  $("#b-client-name").addEventListener("input", () => { $("#b-client-error").hidden = true; });
  /** Every client name used so far, to pick from while typing. */
  const clientNames = () => [...new Set(bulkUnits(E.arts).filter((u) => u.commission && u.cn).map((u) => u.cn))].sort((a, b) => a.localeCompare(b));

  /* characters on the selected artworks: "all" are on every one, "some" only on a few (left alone unless changed) */
  let bulkTags = { all: new Map(), some: new Map() }, bulkTagsStart = "";
  const tagsKey = (t) => JSON.stringify([[...t.all.keys()].sort(), [...t.some.keys()].sort()]);
  function readBulkTags(rows) {
    const per = rows.map((r) => new Map((E.site.artwork_characters?.[r.id] || []).map((n) => [characterFolderKey(n), n])));
    const all = new Map(), some = new Map();
    per.forEach((m) => m.forEach((name, key) => {
      if (all.has(key) || some.has(key)) return;
      (per.every((o) => o.has(key)) ? all : some).set(key, name);
    }));
    return { all, some };
  }
  function syncBulkTags() {
    const { all, some } = bulkTags, n = all.size + some.size;
    const btn = $("#b-characters");
    btn.textContent = n ? `＋ Edit characters (${n})` : "＋ Tag characters";
    const list = (m) => [...m.values()].sort((a, b) => a.localeCompare(b)).join(", ");
    $("#b-characters-note").textContent = !n ? "No characters tagged."
      : [all.size && `On all: ${list(all)}`, some.size && `On some (each keeps its own): ${list(some)}`].filter(Boolean).join(" · ");
    $("#b-characters-box").classList.toggle("is-mixed", some.size > 0);
  }
  $("#b-characters").addEventListener("click", () => {
    characterTagMode = "bulk";
    characterTagDraft = new Map(bulkTags.all);
    characterTagSome = new Map(bulkTags.some);
    $("#character-tag-search").value = "";
    $("#character-tag-new-name").value = "";
    renderCharacterTagChoices();
    characterTagsModal.showModal();
  });

  /** Where the selected artworks are: one place, or how many different ones. */
  function showBulkPlace() {
    const places = new Set(bulkRows.map((r) => placeName(r.category, r.subcategory_id || null)));
    $("#bulk-place").textContent = places.size === 1 ? [...places][0] : `${places.size} different places`;
  }
  // Move and Delete happen right away (not with Apply), like the buttons on each artwork
  $("#bulk-move").addEventListener("click", async () => { await movePicked(); if (bulkModal.open) showBulkPlace(); });
  $("#bulk-del").addEventListener("click", async () => {
    await deletePicked();
    if (!bulkRows.some((r) => E.arts.includes(r))) bulkModal.close(); // deleted: nothing left to edit
  });
  function openBulk() {
    bulkRows = E.arts.filter((a) => picked.has(a.id));
    if (!bulkRows.length) return say("Select some artworks first.");
    const units = bulkUnits(bulkRows), ownPics = units.length - bulkRows.length;
    $("#bulk-title").textContent = `Edit ${plural(bulkRows.length, "artwork")}`;
    $("#bulk-thumbs").innerHTML = bulkRows.slice(0, 6).map((r) => `<img src="${esc(src(r.image_path))}" alt="" title="${esc(r.title)}" />`).join("") +
      (bulkRows.length > 6 ? `<b>+${bulkRows.length - 6} more</b>` : "");
    $("#bulk-note").textContent = ownPics ? `${plural(ownPics, "album picture")} with ${ownPics === 1 ? "its" : "their"} own details change${ownPics === 1 ? "s" : ""} too.` : "";
    $("#bulk-note").hidden = !ownPics;
    showBulkPlace();
    fillBulkSelect($("#b-framing"), units.map((u) => u.framing), [["", "— Not set —"], ...Object.entries(FRAMING_LABEL)], "Different framing");
    fillBulkSelect($("#b-tone"), units.map((u) => u.tone), [["dull", "Dull / dark"], ["light", "Light (own section)"], ["other", "Other (section at the very bottom)"]], "Different tone");
    fillBulkSelect($("#b-service"), units.map((u) => u.svc), [["", "— Not a service example —"], ...E.services.map((s) => [s.id, s.name])], "Different service");
    fillBulkCheck($("#b-bg"), units.map((u) => u.bg === "yes"));
    fillBulkCheck($("#b-quality"), bulkRows.map((r) => !!qualityOf(r.id))); // the whole post, albums included
    // who commissioned them: only when every selected artwork is a commission
    $("#b-client-box").hidden = !bulkRows.every((r) => r.category === "commission");
    const comms = units.filter((u) => u.commission);
    fillBulkSelect($("#b-client-type"), comms.map((u) => u.ct), [["named", "Client name"], ["anonymous", "Anonymous"], ["private", "Rather not say"]], "Different clients");
    const names = [...new Set(comms.filter((u) => u.ct === "named").map((u) => u.cn))], nameBox = $("#b-client-name");
    nameBox.value = names.length === 1 ? names[0] : "";
    nameBox.placeholder = names.length > 1 ? "Different names (each keeps its own)" : "e.g. @username";
    nameBox.dataset.start = nameBox.value;
    $("#b-client-names").innerHTML = clientNames().map((n) => `<option value="${esc(n)}"></option>`).join("");
    const labels = [...new Set(units.filter((u) => u.tone === "other").map((u) => u.label))];
    const lab = $("#b-tone-other");
    lab.value = labels.length === 1 ? labels[0] : "";
    lab.placeholder = labels.length > 1 ? "Different kinds (each keeps its own)" : "e.g. Sketch, Line art, Unfinished";
    lab.dataset.start = lab.value;
    $("#tone-other-options").innerHTML = savedToneLabels().map((l) => `<option value="${esc(l)}"></option>`).join("");
    bulkTags = readBulkTags(bulkRows);
    bulkTagsStart = tagsKey(bulkTags);
    syncBulkTags();
    syncBulkTone();
    bulkModal.showModal();
  }

  $("#bulk-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const chosen = (sel) => { const v = $(sel).value; return v === KEEP || v === $(sel).dataset.start ? null : v; }; // null: leave as is
    const framing = chosen("#b-framing"), tone = chosen("#b-tone"), svc = chosen("#b-service");
    const hasBg = bulkCheck($("#b-bg")), low = bulkCheck($("#b-quality"));
    const bg = hasBg === null ? null : hasBg ? "yes" : "no", quality = low === null ? null : low ? "low" : "";
    const lab = $("#b-tone-other"), labNow = lab.value.trim();
    const label = $("#b-tone").value === "other" && (tone !== null || labNow !== lab.dataset.start.trim()) ? labNow : null;
    const tagsChanged = tagsKey(bulkTags) !== bulkTagsStart;
    const nameBox = $("#b-client-name"), nameNow = nameBox.value.trim(), forClients = !$("#b-client-box").hidden, ct = $("#b-client-type").value;
    const client = forClients && (chosen("#b-client-type") !== null || (ct === "named" && nameNow !== nameBox.dataset.start))
      ? { client_type: ct, client_name: ct === "named" ? nameNow : "" } : null;
    if (client?.client_type === "named" && !nameNow) { // would wipe the names they have
      $("#b-client-error").textContent = "Type the client's name, or pick Anonymous or Rather not say.";
      $("#b-client-error").hidden = false;
      return nameBox.focus();
    }
    if ([framing, tone, svc, bg, label, quality, client].every((v) => v === null) && !tagsChanged) { bulkModal.close(); return say("Nothing changed."); }
    E.site.artwork_other_tones ??= {};
    E.site.artwork_characters ??= {};
    E.site.character_registry ??= {};
    if (tagsChanged) bulkTags.all.forEach((name, key) => { E.site.character_registry[key] ||= { name, creator_type: "unknown", creator_name: "" }; });
    bulkRows.forEach((r) => {
      if (quality !== null) setQuality(r.id, quality);
      if (tagsChanged) {
        // keep the ones still ticked or still "on some", then add the ones ticked for all
        const tags = (E.site.artwork_characters[r.id] || []).filter((n) => bulkTags.all.has(characterFolderKey(n)) || bulkTags.some.has(characterFolderKey(n)));
        bulkTags.all.forEach((name, key) => { if (!tags.some((n) => characterFolderKey(n) === key)) tags.push(name); });
        if (tags.length) E.site.artwork_characters[r.id] = tags;
        else delete E.site.artwork_characters[r.id];
      }
      const pics = albumPics(r), own = pics.filter((p) => p.own), older = pics.filter((p) => !p.own);
      if (framing !== null) {
        r.framing = framing || null;
        own.forEach((p) => (p.framing = framing || null));
        older.forEach((p) => delete p.framing); // older albums: these follow the post again
      }
      if (bg !== null) {
        r.has_background = bg === "yes";
        own.forEach((p) => (p.has_background = bg === "yes"));
        older.forEach((p) => delete p.has_background);
      }
      if (client) {
        Object.assign(r, client);
        own.forEach((p) => { if (p.category === "commission") Object.assign(p, client); });
        older.forEach((p) => { delete p.client_type; delete p.client_name; });
      }
      if (svc !== null) {
        if (svc && svc !== r.service_id) r.service_position = photosOf(svc).length + 1; // joins the end of that service's examples
        r.service_id = svc || null;
        own.forEach((p) => (p.service_id = svc || null));
      }
      if (tone !== null) {
        r.tone = tone === "light" ? "light" : "dull"; // "Other" is kept in artwork_other_tones
        if (tone === "other") E.site.artwork_other_tones[r.id] = label ?? "";
        else delete E.site.artwork_other_tones[r.id];
        own.forEach((p) => { p.tone = tone; if (tone === "other") p.tone_label = label ?? ""; else delete p.tone_label; });
      } else if (label !== null) { // all were "Other": only their words change
        if (postTone(r) === "other") E.site.artwork_other_tones[r.id] = label;
        own.forEach((p) => { if (p.tone === "other") p.tone_label = label; });
      }
    });
    if (label) rememberToneLabels([label]);
    const what = [framing !== null && "framing", (tone !== null || label !== null) && "color tone", svc !== null && "service", bg !== null && "background", client && "client", quality !== null && "picture quality", tagsChanged && "characters"].filter(Boolean);
    bulkModal.close();
    redraw();
    if (svcModal.open) refreshSvcPhotos();
    say(`Changed the ${what.join(", ").replace(/, ([^,]*)$/, " and $1")} of ${plural(bulkRows.length, "artwork")}. Visitors see it after you press Save page.`);
  });

  /* =========================================================
     COMMISSION QUEUE: you add each request yourself and move it along
     ========================================================= */
  const Q_ORDER = ["new", "paid", "wip", "completed"];
  const noteOf = (id) => E.notes.find((n) => n.id === id)?.note || "";
  function setNote(id, text) {
    const n = E.notes.find((x) => x.id === id);
    if (n) n.note = text; else if (text) E.notes.push({ id, note: text });
  }
  /** Private notes live in their own table that only your login can read. */
  async function saveNotes(before, after) {
    const old = new Map(before.map((n) => [n.id, n.note]));
    const keep = after.filter((n) => n.note.trim());
    const changed = keep.filter((n) => old.get(n.id) !== n.note).map((n) => ({ queue_id: n.id, note: n.note, updated_at: new Date().toISOString() }));
    const gone = before.filter((n) => !keep.some((k) => k.id === n.id)).map((n) => n.id);
    if (changed.length) { const { error } = await sb.from("queue_notes").upsert(changed); if (error) throw error; }
    if (gone.length) { const { error } = await sb.from("queue_notes").delete().in("queue_id", gone); if (error) throw error; }
  }
  const dayOf = (iso) => (iso ? new Date(iso).toLocaleDateString("en-CA") : ""); // yyyy-mm-dd, your own time zone
  const fromDay = (day) => (day ? new Date(`${day}T12:00:00`).toISOString() : null);
  const Q_LABEL = { new: "New", paid: "Paid", wip: "In progress", completed: "Completed" };
  /** VGen ones only go Accepted → Work in progress. Once done on VGen, you remove them. */
  const VGEN_ORDER = ["new", "wip"];
  const VGEN_LABEL = { new: "Accepted", wip: "Work in progress" };
  const qOrder = (x) => (isVgen(x) ? VGEN_ORDER : Q_ORDER);
  const qLabel = (x, st) => (isVgen(x) ? VGEN_LABEL : Q_LABEL)[st];
  const qRow = (b) => E.queue.find((x) => x.id === b.closest("[data-qid]")?.dataset.qid);
  // 1, 2, 3… (1 when nobody is waiting or in progress), counted apart for VGen
  const newCode = (via) => String(nextQueueNumber(E.queue.filter((x) => isVgen(x) === (via === "vgen"))));
  function decorateQueue() {
    decorateBoard($("#queue"), false);
    decorateBoard($("#vgen-queue"), true);
  }
  function decorateBoard(box, vgen) {
    if (!box || !box.firstElementChild) return;
    if (!$(".ed-queue-tools", box)) box.insertAdjacentHTML("afterbegin", vgen ? `<div class="ed-ui ed-gallery-tools ed-queue-tools">
      <button class="btn btn-primary gloss" type="button" data-act="q-add-vgen">＋ Add VGen commission</button>
      <span class="muted small">Commissions you're handling on VGen, so visitors know you're busy there too. Only Accepted and Work in progress show. Remove a card (✕) once it's finished on VGen.</span></div>`
      : `<div class="ed-ui ed-gallery-tools ed-queue-tools">
      <button class="btn btn-primary gloss" type="button" data-act="q-add">＋ Add to queue</button>
      <span class="muted small">Add a request here once you accept it (from Gmail, Twitter, anywhere outside VGen). Visitors only see the service; the numbers count themselves. Drag a card to another column or use ‹ › to move it. A completed one needs its finished artwork, and can have proof of the conversation. VGen commissions go in the VGen queue button above.</span></div>`);
    $$(".q-card[data-qid]", box).forEach((card) => {
      const x = E.queue.find((r) => r.id === card.dataset.qid);
      if (card.dataset.dec || !x) return;
      card.dataset.dec = "1";
      const order = qOrder(x), k = order.indexOf(x.status);
      card.insertAdjacentHTML("beforeend", `<span class="ed-ui ed-tools ed-q-tools">
        ${k > 0 ? `<span class="ed-btn" role="button" tabindex="0" data-act="q-back" title="Move back to ${qLabel(x, order[k - 1])}">‹</span>` : ""}
        ${k < order.length - 1 ? `<span class="ed-btn" role="button" tabindex="0" data-act="q-next" title="Move on to ${qLabel(x, order[k + 1])}">›</span>` : ""}
        <span class="ed-btn" role="button" tabindex="0" data-act="q-edit" title="Edit">${ICON.pencil}</span>
        <span class="ed-btn ed-x" role="button" tabindex="0" data-act="q-del" title="Remove from the queue">✕</span></span>
        ${x.status === "completed" && !x.artwork_id ? '<span class="ed-ui q-warn">Choose its finished artwork (✎)</span>' : ""}
        ${noteOf(x.id) ? `<p class="ed-ui q-note" title="Private: only you see this">🔒 ${esc(noteOf(x.id))}</p>` : ""}`);
    });
    $$(".q-list", box).forEach((list) => {
      if (list._sortable) return;
      list._sortable = new Sortable(list, {
        group: vgen ? "vgen-queue" : "queue", draggable: ".q-card", animation: 180, ghostClass: "is-ghost", delay: 120, delayOnTouchOnly: true,
        filter: ".ed-ui, button", preventOnFilter: false,
        onAdd: (ev) => { const x = E.queue.find((r) => r.id === ev.item.dataset.qid); x ? setStatus(x, ev.to.dataset.status) : redraw(); },
      });
    });
  }
  /** Moves a request to another column. Completed needs the finished artwork. */
  async function setStatus(x, status) {
    if (!x || !qOrder(x).includes(status) || status === x.status) return redraw();
    if (status === "completed" && !x.artwork_id) {
      const id = await pickArtwork(x);
      if (!id) return redraw(); // no artwork chosen: the card goes back
      x.artwork_id = id;
    }
    // before it's done the date is its deadline; done, it's the day it was finished (today)
    if (status === "completed") x.completed_at = new Date().toISOString();
    else if (x.status === "completed") x.completed_at = null; // back from Completed: no deadline yet
    x.status = status;
    if (status === "wip" || status === "completed") x.started_at ||= new Date().toISOString(); // work has begun
    redraw();
  }
  /** Choose the finished artwork. Resolves to its id, "" for "Unlink" (when opts.none), or null when cancelled. */
  function pickArtwork(x, opts = {}) {
    const d = $("#qart-modal");
    const arts = [...Rette.byYear(E.arts)].sort((a, b) => (b.category === "commission") - (a.category === "commission")); // commissions first
    const draw = (q = "") => {
      const list = arts.filter((a) => !q || a.title.toLowerCase().includes(q));
      $("#qart-grid").innerHTML = list.map((a) => `
        <button type="button" class="pick-item qart-item ${a.id === x.artwork_id ? "is-on" : ""}" data-id="${a.id}">
          <img src="${esc(src(a.image_path))}" alt="" loading="lazy" /><span>${esc(a.title)}<small>${CAT_LABEL[a.category]} · ${esc(artDate(a))}</small></span></button>`).join("")
        || '<p class="muted">No artwork matches.</p>';
    };
    $("#qart-title").textContent = opts.title || `Finished artwork: ${x.service_name || "commission"}`;
    $("#qart-hint").textContent = opts.hint || "A completed commission shows its artwork. Not posted yet? Post it on the Artwork page first, then choose it here.";
    $("#qart-none").hidden = !opts.none;
    $("#qart-search").value = "";
    $("#qart-search").oninput = (e) => draw(e.target.value.trim().toLowerCase());
    draw();
    d.returnValue = "";
    d.showModal();
    return new Promise((done) => {
      $("#qart-grid").onclick = (e) => { const b = e.target.closest("[data-id]"); if (!b) return; done(b.dataset.id); d.close("picked"); };
      $("#qart-none").onclick = () => { done(""); d.close("picked"); };
      d.addEventListener("close", () => { if (d.returnValue !== "picked") done(null); }, { once: true });
    });
  }

  let qEditing = null, qDraft = null, qSnap = "";
  const qState = () => formState($("#queue-form")) + JSON.stringify(qDraft);
  /* the arrows go through the cards of the board it was opened from (the queue, or the VGen queue), column by column */
  const qStepper = addStepper($("#queue-modal"), "request");
  let qNav = [];
  function boardOrder(x) {
    const card = x && $$(".q-card[data-qid]").find((c) => c.dataset.qid === x.id), board = card?.closest("#queue, #vgen-queue");
    return board ? [...new Set($$(".q-card[data-qid]", board).map((c) => c.dataset.qid))] : [];
  }
  const qNavIds = () => qNav.filter((id) => E.queue.some((r) => r.id === id));
  function syncQueueNav() {
    const ids = qEditing ? qNavIds() : [], at = qEditing ? ids.indexOf(qEditing.id) : -1;
    qStepper.show({ at, total: ids.length, title: (dir) => { const r = E.queue.find((q) => q.id === ids[at + dir]); return r ? r.service_name || "Commission" : null; } }, stepQueue);
  }
  async function stepQueue(dir) {
    const d = $("#queue-modal");
    if (!d.open || !qEditing) return;
    const ids = qNavIds(), i = ids.indexOf(qEditing.id), next = i >= 0 && E.queue.find((r) => r.id === ids[i + dir]);
    if (!next) return;
    if (qState() !== qSnap) {
      if (!applyQueue()) return;
      redraw();
      keptChanges(qEditing.service_name || "this request");
    }
    openQueueEntry(next, undefined, qNav);
    d.scrollTop = 0;
  }
  function openQueueEntry(x, via = "other", nav = null) {
    qEditing = x;
    qNav = nav || boardOrder(x);
    qDraft = x ? clone(x) : {
      id: uid(), code: newCode(via), service_id: E.services[0]?.id || null, service_name: E.services[0]?.name || "", via,
      status: "new", artwork_id: null, proofs: [], created_at: new Date().toISOString(), completed_at: null, started_at: null,
    };
    qDraft.proofs ||= [];
    $("#queue-title").textContent = x ? "Edit request" : via === "vgen" ? "Add a VGen commission" : "Add to the queue";
    $("#q-via").value = isVgen(qDraft) ? "vgen" : "other";
    setStatusOptions(qDraft.status);
    $("#q-start").value = dayOf(qDraft.started_at);
    $("#q-finish").value = dayOf(qDraft.completed_at);
    $("#q-note").value = noteOf(qDraft.id);
    setServiceOptions(qDraft.service_id, qDraft.service_name);
    $("#q-delete").hidden = !x;
    $("#q-error").hidden = true;
    syncQueueForm();
    syncQueueNav();
    if (!$("#queue-modal").open) $("#queue-modal").showModal(); // already open when stepping to the next one
    qSnap = qState();
  }
  /** The Status choices follow Where: VGen ones only have Accepted and Work in progress. */
  function setStatusOptions(want) {
    const vgen = $("#q-via").value === "vgen";
    const order = vgen ? VGEN_ORDER : Q_ORDER, labels = vgen ? VGEN_LABEL : Q_LABEL;
    $("#q-status").innerHTML = order.map((st) => `<option value="${st}">${labels[st]}</option>`).join("");
    $("#q-status").value = order.includes(want) ? want : want === "paid" || !vgen ? "new" : "wip"; // paid / completed have no VGen column
    $("#q-via-hint").textContent = vgen ? "Shown in the VGen queue popup, numbered by itself. Remove it once it's finished on VGen."
      : "Its number on the queue page counts itself: whoever is first in line is #1.";
  }
  /** Your services, plus "Other", where you type the service yourself. */
  function setServiceOptions(id, name) {
    const known = E.services.some((sv) => sv.id === id);
    $("#q-service").innerHTML = E.services.map((sv) => `<option value="${sv.id}">${esc(sv.name)}</option>`).join("") +
      '<option value="__other">Other: type the service…</option>';
    $("#q-service").value = known ? id : "__other";
    $("#q-service-other").value = known ? "" : name || "";
    syncOtherService();
  }
  const syncOtherService = () => { $("#q-other-box").hidden = $("#q-service").value !== "__other"; };
  $("#q-service").addEventListener("change", () => { syncOtherService(); if ($("#q-service").value === "__other") $("#q-service-other").focus(); });
  $("#q-via").addEventListener("change", () => {
    const cur = $("#q-service").value; // keep what you picked or typed
    qDraft.via = $("#q-via").value;
    qDraft.code = newCode(qDraft.via); // its own line, its own number
    setServiceOptions(cur, $("#q-service-other").value.trim());
    const was = qDraft.status;
    setStatusOptions(was);
    if (was === "completed" && $("#q-status").value !== "completed") $("#q-finish").value = ""; // a finished date isn't a deadline
    syncQueueForm();
  });
  function syncQueueForm() {
    qDraft.status = $("#q-status").value;
    $("#q-art-box").hidden = $("#q-proof-box").hidden = qDraft.status !== "completed"; // only finished ones have these
    $("#q-finish-label").textContent = qDraft.status === "completed" ? "Date finished" : "Deadline";
    if (qDraft.status === "completed" && !$("#q-finish").value) $("#q-finish").value = dayOf(new Date().toISOString());
    if ((qDraft.status === "wip" || qDraft.status === "completed") && !$("#q-start").value) $("#q-start").value = dayOf(new Date().toISOString());
    const art = E.arts.find((a) => a.id === qDraft.artwork_id);
    $("#q-art-now").innerHTML = art ? `<img src="${esc(src(art.image_path))}" alt="" /><span>${esc(art.title)}</span>`
      : '<span class="muted small">None yet. Post it on the Artwork page first, then choose it here.</span>';
    $("#q-art-pick").textContent = art ? "Change artwork" : "Choose artwork";
    $("#q-proof-thumbs").innerHTML = qDraft.proofs.map((p, k) => `<figure><img src="${esc(src(p))}" alt="" /><button type="button" class="lb-btn" data-q-unproof="${k}" aria-label="Remove this screenshot">✕</button></figure>`).join("");
  }
  $("#q-status").addEventListener("change", () => {
    const was = qDraft.status, now = $("#q-status").value;
    if (now === "completed" && was !== "completed") $("#q-finish").value = dayOf(new Date().toISOString()); // finished today
    else if (was === "completed" && now !== "completed") $("#q-finish").value = ""; // set a new deadline
    syncQueueForm();
  });
  $("#q-art-pick").addEventListener("click", async () => { const id = await pickArtwork(qDraft); if (id) { qDraft.artwork_id = id; syncQueueForm(); } });
  $("#q-proof-file").addEventListener("change", (e) => {
    const files = usableImages(e.target.files, ["png", "jpeg", "webp"]);
    e.target.value = "";
    qDraft.proofs.push(...files.map((file) => stage(file)));
    syncQueueForm();
  });
  $("#q-proof-thumbs").addEventListener("click", async (e) => {
    const b = e.target.closest("[data-q-unproof]");
    if (!b) return;
    const p = qDraft.proofs[+b.dataset.qUnproof];
    if (!p.startsWith("new/") && !await ask({ title: "Remove this proof screenshot?", yes: "Remove", forever: true, imgs: [src(p)],
      text: "It's deleted for good when you press Save page. Until then, Cancel in the bottom bar brings it back." })) return;
    qDraft.proofs.splice(+b.dataset.qUnproof, 1);
    syncQueueForm();
  });
  /** Checks the window and puts its changes on the request (Done, or stepping to the next one). False when something needs fixing first. */
  function applyQueue() {
    syncQueueForm();
    $("#q-error").hidden = true;
    const problem = (msg) => { $("#q-error").textContent = msg; $("#q-error").hidden = false; return false; };
    const code = qDraft.code || newCode(qDraft.via); // kept behind the scenes; the queue page shows the live place in line
    if (qDraft.status === "completed" && !qDraft.artwork_id) return problem("A completed commission needs its finished artwork. Choose it above.");
    const start = $("#q-start").value, finish = $("#q-finish").value;
    if (start && finish && finish < start) return problem(qDraft.status === "completed" ? "The finish date is before the start date." : "The deadline is before the start date.");
    const pick = $("#q-service").value, typed = $("#q-service-other").value.trim();
    if (pick === "__other" && !typed) return problem("Type the service name, or choose one from the list.");
    const sid = pick && pick !== "__other" ? pick : null;
    Object.assign(qDraft, {
      code, service_id: sid, service_name: sid ? E.services.find((sv) => sv.id === sid).name : typed || qDraft.service_name,
      completed_at: qDraft.status === "completed" ? fromDay(finish) || qDraft.completed_at || new Date().toISOString() : fromDay(finish), // or its deadline
      started_at: qDraft.status === "new" || qDraft.status === "paid" ? fromDay(start) : fromDay(start) || qDraft.started_at || null,
    });
    setNote(qDraft.id, $("#q-note").value.trim());
    if (qEditing) Object.assign(qEditing, qDraft); else E.queue.push(qDraft);
    return true;
  }
  $("#queue-form").addEventListener("submit", (e) => {
    e.preventDefault();
    if (!applyQueue()) return;
    $("#queue-modal").close();
    redraw();
  });
  $("#q-delete").addEventListener("click", async () => { if (await deleteQueueEntry(qEditing)) $("#queue-modal").close(); });
  async function deleteQueueEntry(x) {
    if (!x || !await ask(isVgen(x)
      ? { title: "Remove this from the VGen queue?", yes: "Remove", forever: true,
        text: `${x.service_name || "This commission"}. Finished or cancelled on VGen? It leaves the VGen queue once you press Save page.` }
      : { title: "Remove this request from the queue?", yes: "Remove", forever: true,
        text: `${x.service_name || "This request"}. Visitors won't see it any more once you press Save page. Its artwork stays in your gallery.` })) return false;
    E.queue = E.queue.filter((r) => r !== x);
    E.notes = E.notes.filter((n) => n.id !== x.id);
    redraw();
    return true;
  }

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
    site.projects ??= {};
    site.projects.items = (site.projects.items || []).filter((p) => p.title?.trim() || p.primary_url?.trim() || p.photos?.length);
    site.projects.items.forEach((p) => {
      p.title = (p.title || "").trim(); p.primary_url = (p.primary_url || "").trim();
      p.description = (p.description || "").trim(); p.credits = (p.credits || "").trim();
      p.albums = (p.albums || []).filter((a) => a?.id).map((a) => ({ id: a.id, name: (a.name || "").trim() || "Untitled album" }));
      const albumIds = new Set(p.albums.map((a) => a.id));
      p.photos = (p.photos || []).filter((photo) => photo.path).map((photo) => ({ ...photo, album: albumIds.has(photo.album) ? photo.album : "" }));
    });
    ["participation", "videos"].forEach((k) => {
      if (!site[k]) return;
      site[k].items = (site[k].items || []).filter((x) => x.title?.trim() || x.primary_url?.trim())
        .map((x) => ({ ...x, title: (x.title || "").trim(), primary_url: (x.primary_url || "").trim(), description: (x.description || "").trim() }));
    });
    delete site.payment.steps; delete site.payment.steps_title; // replaced by the process cards
  }
  /* =========================================================
     QUICK POST (what the tablet app opens): pick pictures, check their dates, choose category and color style, Post.
     They're saved at once, hidden from visitors and marked in site.to_finish (id → true) until you finish them.
     ========================================================= */
  const quickModal = $("#quick-modal");
  const QUICK_KEY = "rette-quick"; // the last category and color style, picked again next time
  let quickItems = []; // { file, url, info (title, date, dateFrom), start: the date box's first value, date: what you set there }
  const finishIds = () => E.arts.filter((a) => E.site.to_finish?.[a.id]).map((a) => a.id);
  /* Codes in a file name, right after its date: "aug-6-2022-v-azira-2" → VGen commission for azira, titled "azira".
     (The last lone number is only a copy count: dateFromName drops it.) A name without a code gets the usual title and the chosen category. */
  const NAME_CODES = { v: ["commission", "vgen"], o: ["commission", "other"], f: ["fanart"], c: ["oc"] };
  function nameCode(info) {
    const m = info.dateFrom === "name" && /^([vofc])(?:\s+(.+))?$/i.exec(info.title);
    if (!m) return null;
    const [category, source] = NAME_CODES[m[1].toLowerCase()], name = (m[2] || "").trim();
    if (!source) return { category, title: name || "Untitled", label: CAT_LABEL[category] };
    const client_type = { anon: "anonymous", secret: "private" }[name.toLowerCase()] || "named";
    const who = client_type === "anonymous" ? "Anonymous" : client_type === "private" ? "Rather not say" : name || "no client name";
    return { category, source, client_type, client_name: client_type === "named" ? name : "", title: client_type === "named" && name ? name : "Commission",
      label: `${source === "vgen" ? "VGen" : "Outside VGen"} commission · ${who}` };
  }
  const isoDate = (d) => [d.year, d.month, d.day || 1].map((n, k) => String(n).padStart(k ? 2 : 4, "0")).join("-");
  function drawQuick() {
    $("#quick-list").innerHTML = quickItems.map((q, i) => `<li>
      <img src="${q.url}" alt="" />
      <span class="quick-info"><b>${esc(q.code?.title ?? q.info.title)}</b>
        <input type="date" data-quick-date="${i}" value="${q.date || q.start}" max="${todayISO()}" aria-label="Date" />
        <small>${q.info.dateFrom ? "Dated " + DATED_FROM[q.info.dateFrom][0] + (q.info.date.day ? "" : " (it has no day)") : "No date found, so it's today"}${q.code ? ` · ${esc(q.code.label)}` : ""}</small></span>
      <button type="button" class="lb-btn" data-quick-del="${i}" aria-label="Remove this picture">✕</button></li>`).join("");
    $("#quick-album-wrap").hidden = quickItems.length < 2;
    quickModal.classList.toggle("has-pics", quickItems.length > 0);
    $("#quick-pick-label").textContent = quickItems.length ? "Add more pictures" : "Choose pictures";
    $("#quick-post").disabled = !quickItems.length || !!saving;
    $("#quick-post").textContent = quickItems.length > 1 && !$("#quick-album").checked ? `Post ${quickItems.length}` : "Post";
  }
  async function addQuick(list) {
    const files = usableImages(list);
    const infos = await Promise.all(files.map(newPostInfo));
    files.forEach((file, k) => quickItems.push({ file, url: URL.createObjectURL(file), info: infos[k], code: nameCode(infos[k]), start: isoDate(infos[k].date || today()), date: "" }));
    $("#quick-error").hidden = true;
    drawQuick();
  }
  function clearQuick() { quickItems.forEach((q) => URL.revokeObjectURL(q.url)); quickItems = []; $("#quick-album").checked = false; drawQuick(); }
  function syncQuickTone() {
    const on = $("#quick-tone").value === "other";
    $("#quick-other-wrap").hidden = !on;
    if (on) $("#tone-other-options").innerHTML = savedToneLabels().map((l) => `<option value="${esc(l)}"></option>`).join("");
  }
  function openQuick() {
    let last = {};
    try { last = JSON.parse(localStorage.getItem(QUICK_KEY) || "{}"); } catch { /* none yet */ }
    $("#quick-cat").value = CATEGORIES.includes(last.cat) ? last.cat : "oc";
    $("#quick-tone").value = ["dull", "light", "other"].includes(last.tone) ? last.tone : "dull";
    $("#quick-other").value = last.other || "";
    $("#quick-error").hidden = true;
    $("#quick-status").textContent = "";
    syncQuickTone();
    drawQuick();
    if (!quickModal.open) quickModal.showModal();
  }
  async function tryCloseQuick() {
    if (saving) return; // posting: stays open until it's done
    if (quickItems.length && !await ask({ title: "Close without posting?", text: "The pictures you chose aren't posted yet.", yes: "Close", no: "Keep them", danger: false })) return;
    clearQuick();
    quickModal.close();
  }
  $("#ed-quick").addEventListener("click", openQuick);
  $("#ed-finish").addEventListener("click", () => { // through all of them with the window's arrows
    const ids = finishIds();
    openArt(E.arts.find((a) => a.id === ids[0]), false, ids);
  });
  $("#quick-file").addEventListener("change", (e) => { addQuick(e.target.files); e.target.value = ""; });
  $("#quick-tone").addEventListener("change", () => { syncQuickTone(); if ($("#quick-tone").value === "other") $("#quick-other").focus(); });
  $("#quick-album").addEventListener("change", drawQuick);
  $("#quick-list").addEventListener("input", (e) => { const i = e.target.dataset.quickDate; if (i != null) quickItems[i].date = e.target.value; });
  $("#quick-list").addEventListener("click", (e) => {
    const b = e.target.closest("[data-quick-del]");
    if (!b) return;
    URL.revokeObjectURL(quickItems[b.dataset.quickDel].url);
    quickItems.splice(b.dataset.quickDel, 1);
    drawQuick();
  });
  $("#quick-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!quickItems.length || saving) return;
    const err = $("#quick-error"), cat = $("#quick-cat").value, tone = $("#quick-tone").value, other = $("#quick-other").value.trim();
    const problem = (msg, el) => { err.textContent = msg; err.hidden = false; el?.focus(); };
    if (tone === "other" && !other) return problem("Say what kind of artwork it is (e.g. Sketch), or pick another color style.", $("#quick-other"));
    if (quickItems.some((q) => q.date > todayISO())) return problem("One of the dates is in the future. Pick today or earlier.");
    const before = changeCount();
    if (before && !await ask({ title: "Save your other changes too?", danger: false, yes: "Post and save all", no: "Cancel",
      text: `Posting saves the whole page, including ${plural(before, "unsaved change")} you made before.` })) return;
    err.hidden = true;
    try { localStorage.setItem(QUICK_KEY, JSON.stringify({ cat, tone, other })); } catch { /* fine */ }
    /** The date box as you left it, else what was found (a date from the name may have no day). */
    const dateOf = (q) => (q.date && q.date !== q.start ? (([year, month, day]) => ({ year, month, day }))(q.date.split("-").map(Number)) : q.info.date);
    const extra = { category: cat, show_in_gallery: false, tone: tone === "light" ? "light" : "dull" };
    const album = quickItems.length > 1 && $("#quick-album").checked, n = quickItems.length;
    const posts = album ? [quickItems] : quickItems.map((q) => [q]); // the first picture names and dates the post
    E.site.to_finish ??= {};
    posts.forEach((group) => {
      const keys = group.map((q) => stage(q.file));
      const code = group[0].code; // its file name's codes win over the chosen category
      const client = code?.source ? { client_type: code.client_type, client_name: code.client_name } : {};
      const row = newArtRow(keys[0], { ...extra, category: code?.category || cat, ...client, title: code?.title || group[0].info.title, date: dateOf(group[0]),
        photos: keys.length > 1 ? keys.map((path) => ({ path, description: "" })) : [] });
      E.arts.push(row);
      if (code?.source) (E.site.artwork_sources ??= {})[row.id] = code.source;
      E.site.to_finish[row.id] = true;
      if (tone === "other") (E.site.artwork_other_tones ??= {})[row.id] = other;
    });
    if (tone === "other") rememberToneLabels([other]);
    clearQuick(); // they're in the page now: if saving fails, Save page tries again
    $("#quick-post").disabled = true;
    if (!await savePage()) return quickModal.close(); // the message says what went wrong
    drawQuick();
    $("#quick-status").textContent = `Posted ${album ? `an album of ${n} pictures` : plural(n, "artwork")} ✓`;
    say(`Posted, hidden from visitors. Finish ${posts.length > 1 ? "them" : "it"} with “To finish” in the editor bar.`);
  });

  function filesIn(st) {
    const out = new Set();
    st.arts.forEach((a) => { if (a.image_path) out.add(a.image_path); photosIn(a).forEach((p) => p.path && out.add(p.path)); });
    (st.site.payment?.support_qr || []).forEach((q) => q.image_path && out.add(q.image_path));
    (st.site.proofs?.items || []).forEach((p) => p.image_path && out.add(p.image_path));
    (st.site.projects?.items || []).forEach((p) => (p.photos || []).forEach((photo) => photo.path && out.add(photo.path)));
    (st.queue || []).forEach((q) => (q.proofs || []).forEach((p) => p && out.add(p)));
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
  function setSaving(msg) { saving = msg; updateBar(); $("#quick-status").textContent = msg; }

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
      await writeRows("queue", ORIG.queue, next.queue);
      await removeRows("queue", ORIG.queue, next.queue);
      await saveNotes(ORIG.notes, next.notes);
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
    return true;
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
  [artModal, svcModal, $("#art-proof-modal"), $("#how-modal"), $("#feat-modal"), $("#folder-modal"), $("#queue-modal"), $("#qart-modal"), $("#item-modal"), $("#pick-modal"), $("#character-art-modal"), $("#character-crop-modal"), characterEditModal, characterTagsModal, $("#usage-modal"), bulkModal, quickModal].forEach((d) => {
    const close = () => (d === artModal ? tryCloseArt() : d === svcModal ? tryCloseService() : d === quickModal ? tryCloseQuick() : d.close());
    $$("[data-close]", d).forEach((b) => (b.onclick = close));
    d.addEventListener("click", (e) => { if (e.target === d) close(); });
    d.addEventListener("cancel", (e) => { e.preventDefault(); close(); });
  });

  window.RetteEditor = { start };
})();
