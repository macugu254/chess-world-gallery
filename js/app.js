// =====================================================================
// Chess World Gallery: page logic.
// All database/sign-in calls go through `data` (one file to swap later).
// =====================================================================
import * as data from "./data-supabase.js";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "../config.js";

const PROMPTS = {
  younger: { heading: "Tell Your Younger Self Something", placeholder: "Dear younger me…" },
  older: { heading: "Tell Your Older Self Something", placeholder: "Dear future me…" },
};
const MAX_NOTE = 280;
const MAX_NOTES_PER_PHOTO = 8;
const PAGE = 24;
const FILES = "abcdefgh";

const $ = (id) => document.getElementById(id);
const statusEl = $("status"), grid = $("grid"), emptyEl = $("empty");

let user = null;            // { id, name, isAdmin } or null
let photos = [];            // loaded photos, newest first
let hasMore = false;
const cards = new Map();    // photoId -> card refs

const setStatus = (t) => { statusEl.textContent = t || ""; };
const square = (seq) => { const i = Math.max(0, (Number(seq) || 1) - 1); return FILES[i % 8] + (Math.floor(i / 8) % 8 + 1); };
const fmtDate = (iso) => { try { return new Date(iso).toLocaleDateString(undefined, { month: "short", year: "numeric" }); } catch { return ""; } };
const nameFor = (userId, name) => (user && userId === user.id ? "You" : name || "A member");

const MESSAGES = {
  not_signed_in: "Sign in with Google first.",
  wrong_password: "Wrong password.",
  not_allowed: "You don't have permission to do that.",
  not_found: "That photo is no longer in the gallery.",
  daily_photo_limit: "You've reached today's limit of 20 photos. Try again tomorrow.",
  daily_note_limit: "You've reached today's limit of 100 notes. Try again tomorrow.", 
  daily_like_limit: "You've reached today's limit of 500 likes. Try again tomorrow.",
  photo_note_limit: "This photo already has 8 notes, so its back is full.",
  too_large: "That photo is too large. Choose a smaller one.",
  unsupported_type: "That file type isn't supported. Choose a JPG, PNG or WebP photo.",
  network: "Couldn't reach the gallery. Check your connection and try again.",
  unknown: "Something went wrong. Try again.",
};
const msg = (e) => MESSAGES[e?.code] || MESSAGES.unknown;

// ---- Club handle: "nairobi chess club" -> "NairobiChessClub" ----------
function clubHandle(raw) {
  const words = String(raw || "").replace(/^@+/, "").split(/\s+/).filter(Boolean);
  const joined = words.length > 1 ? words.map((w) => w[0].toUpperCase() + w.slice(1)).join("") : (words[0] || "");
  return joined.replace(/[^\p{L}\p{N}_.-]/gu, "").slice(0, 40);
}
let lastClub = "";
try { lastClub = localStorage.getItem("chess-gallery-club") || ""; } catch {}
function rememberClub(c) {
  lastClub = c;
  try { localStorage.setItem("chess-gallery-club", c); } catch {}
  for (const r of cards.values()) if (!r.club.value) r.club.value = c;
  const dl = $("club-list");
  if (![...dl.options].some((o) => o.value === c)) { const o = document.createElement("option"); o.value = c; dl.appendChild(o); }
}
async function loadClubs() {
  const clubs = await data.listClubs();
  const dl = $("club-list"); dl.textContent = "";
  clubs.forEach((c) => { const o = document.createElement("option"); o.value = c; dl.appendChild(o); });
}

// ---- Cards ------------------------------------------------------------
function makeCard(p) {
  const el = document.createElement("article");
  el.className = "card";
  el.innerHTML = `
    <div class="flip">
      <div class="face front">
        <button class="photo-btn" type="button" aria-label="Turn photo over"></button>
        <div class="meta">
          <p class="caption"></p>
          <div class="row">
            <span class="sq"></span>
            <span class="by"></span>
            <a class="full-link" target="_blank" rel="noopener">Full size</a>
          </div>
          <div class="row actions-row">
            <button class="link-btn flip-btn" type="button"></button>
            <span class="spacer"></span>
            <button class="link-btn danger remove-btn" type="button" hidden>Remove</button>
          </div>
          <form class="pw-form" hidden>
            <input type="password" class="pw-input" placeholder="Password to remove" aria-label="Password to remove this photo" autocomplete="off">
            <div class="pw-row">
              <span class="pw-err" role="alert"></span>
              <button class="link-btn quiet pw-cancel" type="button">Cancel</button>
              <button class="link-btn danger" type="submit">Remove photo</button>
            </div>
          </form>
        </div>
      </div>
      <div class="face back" inert>
        <div class="back-head">
          <span class="sq"></span>
          <button class="link-btn turn-btn" type="button">Turn over</button>
        </div>
        <h2></h2>
        <ol class="notes"></ol>
        <form class="note-form" hidden>
          <div class="club-field">
            <span class="at" aria-hidden="true">@</span>
            <input type="text" class="club-input" maxlength="40" list="club-list" placeholder="YourChessClub" aria-label="Your chess club" autocomplete="off" spellcheck="false">
          </div>
          <textarea maxlength="${MAX_NOTE}" aria-label="Your note"></textarea>
          <div class="form-row">
            <span class="count">0/${MAX_NOTE}</span>
            <button class="btn" type="submit" disabled>Add note</button>
          </div>
        </form>
        <p class="full-note" hidden>The back of this photo is full (8 notes). Try another photo.</p>
        <div class="signin-note" hidden>
          <span>Sign in to add a note.</span>
          <button class="btn sign-in-btn" type="button">Sign in with Google</button>
        </div>
      </div>
    </div>`;

  const q = (s) => el.querySelector(s);
  const r = {
    el, p, notesLoaded: false, list: [],
    photoBtn: q(".photo-btn"), caption: q(".caption"), sqs: el.querySelectorAll(".sq"), by: q(".row .by"),
    full: q(".full-link"), flipBtn: q(".flip-btn"), removeBtn: q(".remove-btn"),
    front: q(".front"), back: q(".back"), turnBtn: q(".turn-btn"), h2: q("h2"), notes: q(".notes"),
    form: q(".note-form"), club: q(".club-input"), ta: q("textarea"), count: q(".count"), submit: q(".note-form .btn"),
   signin: q(".signin-note"), fullNote: q(".full-note"),
  };
  r.h2.id = "h-" + p.id;
  r.back.setAttribute("aria-labelledby", r.h2.id);
  r.club.value = lastClub;

  const img = document.createElement("img");
  img.loading = "lazy"; img.decoding = "async"; img.src = p.thumbUrl;
  img.addEventListener("error", () => {
    if (img.src !== p.imageUrl) { img.src = p.imageUrl; return; }
    r.photoBtn.textContent = "";
    const m = document.createElement("div"); m.className = "missing"; m.textContent = "This photo couldn't be loaded.";
    r.photoBtn.appendChild(m);
  });
  r.photoBtn.appendChild(img);
  r.img = img;

  // Flip
  const flip = async (on) => {
    el.classList.toggle("flipped", on);
    r.front.inert = on; r.back.inert = !on;
    if (on) {
      if (!r.notesLoaded) loadNotes(r);
      setTimeout(() => (!r.form.hidden ? r.ta : r.turnBtn).focus({ preventScroll: true }), 350);
    } else setTimeout(() => r.flipBtn.focus({ preventScroll: true }), 350);
  };
  r.photoBtn.addEventListener("click", () => flip(true));
  r.flipBtn.addEventListener("click", () => flip(true));
  r.turnBtn.addEventListener("click", () => flip(false));
  el.addEventListener("keydown", (e) => { if (e.key === "Escape" && el.classList.contains("flipped")) flip(false); });
  q(".sign-in-btn").addEventListener("click", startSignIn);

  // Note form
  const sync = () => {
    r.count.textContent = r.ta.value.length + "/" + MAX_NOTE;
    r.submit.disabled = !r.ta.value.trim() || !clubHandle(r.club.value);
  };
  r.ta.addEventListener("input", sync);
  r.club.addEventListener("input", sync);
  r.club.addEventListener("blur", () => { const h = clubHandle(r.club.value); if (h) r.club.value = h; });
  r.form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const text = r.ta.value.trim().slice(0, MAX_NOTE);
    const club = clubHandle(r.club.value);
    if (!club) { r.club.focus(); return; }
    if (!text) return;
    r.club.value = club; rememberClub(club);
    r.submit.disabled = true; r.submit.textContent = "Adding…";
    try {
      const note = await data.addNote(r.p.id, { club, text });
      r.p.noteCount++;
      r.ta.value = ""; sync();
      if (r.notesLoaded) { r.list.push(note); renderNotes(r); } else await loadNotes(r);
      setStatus("");
    } catch (err) { setStatus(msg(err)); r.submit.disabled = false; }
    r.submit.textContent = "Add note";
  });

  // Remove photo (password checked by the database)
  const pwForm = q(".pw-form"), pwInput = q(".pw-input"), pwErr = q(".pw-err"), pwSubmit = pwForm.querySelector('button[type="submit"]');
  const closePw = () => { pwForm.hidden = true; pwInput.value = ""; pwErr.textContent = ""; r.removeBtn.hidden = false; r.removeBtn.focus({ preventScroll: true }); };
  r.removeBtn.addEventListener("click", () => { r.removeBtn.hidden = true; pwForm.hidden = false; pwErr.textContent = ""; pwInput.focus(); });
  q(".pw-cancel").addEventListener("click", closePw);
  pwInput.addEventListener("input", () => { pwErr.textContent = ""; });
  pwForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!pwInput.value) { pwErr.textContent = "Enter the password."; return; }
    pwSubmit.disabled = true; pwSubmit.textContent = "Removing…";
    try {
      await data.removePhoto(r.p.id, pwInput.value);
      photos = photos.filter((x) => x.id !== r.p.id);
      cards.delete(r.p.id); el.remove();
      emptyEl.hidden = photos.length > 0;
      setStatus("Photo removed.");
    } catch (err) {
      pwErr.textContent = msg(err);
      pwSubmit.disabled = false; pwSubmit.textContent = "Remove photo";
      if (err.code === "wrong_password") pwInput.select();
    }
  });

  return r;
}

function updateCard(r) {
  const p = r.p;
  r.img.alt = p.caption || "Chess photo";
  r.caption.textContent = p.caption;
  r.sqs.forEach((s) => { const sq = square(p.seq); s.textContent = sq; s.title = "Square " + sq; });
  const date = p.createdAt ? " · " + fmtDate(p.createdAt) : "";
  r.by.textContent = nameFor(p.userId, p.authorName) + date;
  r.full.href = p.imageUrl;
  r.h2.textContent = p.prompt === "custom" && p.heading ? p.heading : PROMPTS[p.prompt === "older" ? "older" : "younger"].heading;
  r.ta.placeholder = p.prompt === "custom" ? "Write your note…" : PROMPTS[p.prompt === "older" ? "older" : "younger"].placeholder;
  r.removeBtn.hidden = !(user && (user.id === p.userId || user.isAdmin));
  r.form.hidden = !user;
  r.signin.hidden = !!user;
  updateFlipLabel(r);
  if (r.notesLoaded) renderNotes(r);
}

function updateFlipLabel(r) {
  const n = r.notesLoaded ? r.list.length : r.p.noteCount;
  r.flipBtn.textContent = n ? (n === 1 ? "Read 1 note" : `Read ${n} notes`) : "Write on the back";
  const full = n >= MAX_NOTES_PER_PHOTO;
  r.form.hidden = !user || full;
  r.signin.hidden = !!user;
  r.fullNote.hidden = !(user && full);}

async function loadNotes(r) {
  r.notes.textContent = "";
  const li = document.createElement("li"); li.className = "none"; li.textContent = "Loading notes…";
  r.notes.appendChild(li);
  try {
    r.list = await data.listNotes(r.p.id);
    r.notesLoaded = true;
    renderNotes(r);
  } catch (err) { li.textContent = msg(err); }
}

function makeLikeButton(r, n) {
  const btn = document.createElement("button");
  btn.type = "button"; btn.className = "like-btn";
  btn.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg><span class="like-n"></span>';
  const num = btn.querySelector(".like-n");
  const paint = () => {
    const c = n.likes || 0;
    num.textContent = c ? String(c) : "";
    btn.classList.toggle("has-likes", c > 0);
    btn.setAttribute("aria-label", c === 1 ? "Like this note (1 like)" : `Like this note (${c} likes)`);
  };
  paint();
  let pending = 0, timer = null;
  async function flush() {
    const count = pending; pending = 0; timer = null;
    if (!count) return;
    try {
      const total = await data.likeNote(n.id, count);
      n.likes = total + pending;
    } catch (err) {
      n.likes = Math.max(0, (n.likes || 0) - count);
      setStatus(msg(err));
    }
    paint();
  }
  btn.addEventListener("click", () => {
    if (!user) { setStatus("Sign in with Google to like notes."); return; }
    n.likes = (n.likes || 0) + 1; pending++; paint();
    btn.classList.remove("pop"); void btn.offsetWidth; btn.classList.add("pop");
    clearTimeout(timer);
    if (pending >= 20) flush(); else timer = setTimeout(flush, 600);
  });
  return btn;
}
function renderNotes(r) {
  const list = r.list || [];
  updateFlipLabel(r);
  r.notes.textContent = "";
  if (!list.length) {
    const li = document.createElement("li"); li.className = "none";
    li.textContent = "Nothing written yet. Be the first.";
    r.notes.appendChild(li);
  }
  for (const n of list) {
    const li = document.createElement("li");
    const t = document.createElement("span"); t.className = "text";
    if (n.club) { const c = document.createElement("span"); c.className = "club-tag"; c.textContent = "@" + n.club; t.append(c, " "); }
    t.append(n.text);
    const sig = document.createElement("span"); sig.className = "sig";
    const who = document.createElement("span"); who.textContent = "— " + nameFor(n.userId, n.authorName);
    sig.appendChild(who);
    sig.appendChild(makeLikeButton(r, n));
    if (user && (n.userId === user.id || user.isAdmin)) {
      const del = document.createElement("button");
      del.type = "button"; del.className = "link-btn quiet"; del.textContent = "Delete";
      del.addEventListener("click", async () => {
        del.disabled = true;
        try {
          await data.deleteNote(n.id);
          r.list = r.list.filter((x) => x.id !== n.id);
          r.p.noteCount = Math.max(0, r.p.noteCount - 1);
          renderNotes(r);
        } catch (err) { setStatus(msg(err)); del.disabled = false; }
      });
      sig.appendChild(del);
    }
    li.append(t, sig);
    r.notes.appendChild(li);
  }
}

function addCards(list, { atStart = false } = {}) {
  const frag = document.createDocumentFragment();
  for (const p of list) {
    if (cards.has(p.id)) continue;
    const r = makeCard(p);
    cards.set(p.id, r);
    updateCard(r);
    frag.appendChild(r.el);
  }
  if (atStart) grid.prepend(frag); else grid.appendChild(frag);
  emptyEl.hidden = photos.length > 0;
}

async function loadPage() {
  const before = photos.length ? photos[photos.length - 1].createdAt : null;
  const res = await data.listPhotos({ before, limit: PAGE });
  photos.push(...res.photos);
  hasMore = res.hasMore;
  addCards(res.photos);
  $("more-wrap").hidden = !hasMore;
}

$("more").addEventListener("click", async () => {
  const b = $("more"); b.disabled = true; b.textContent = "Loading…";
  try { await loadPage(); } catch (err) { setStatus(msg(err)); }
  b.disabled = false; b.textContent = "Show more photos";
});

// ---- Sign-in ------------------------------------------------------------
async function startSignIn() {
  try { await data.signIn(); } catch (err) { setStatus("Sign-in didn't start. " + msg(err)); }
}
$("sign-out").addEventListener("click", () => data.signOut());

function applyUser(u) {
  user = u;
  $("account").hidden = !u;
  $("account-name").textContent = u ? u.name : "";
  $("add-btn").hidden = false;
  if (!u) { $("upload").hidden = true; }
  for (const r of cards.values()) updateCard(r);
}

// ---- Upload ---------------------------------------------------------------
const up = {
  form: $("upload"), file: $("up-file"), choose: $("up-choose"), preview: $("up-preview"), caption: $("up-caption"),
  err: $("up-err"), submit: $("up-submit"), cancel: $("up-cancel"), full: null, thumb: null, url: null,
};

async function resize(file, max, quality) {
  const bmp = await createImageBitmap(file);
  const s = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height); // transparent PNGs get a white background
  ctx.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.();
  return await new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("encode"))), "image/jpeg", quality));
}

function resetUpload() {
  if (up.url) URL.revokeObjectURL(up.url);
  up.full = up.thumb = up.url = null;
  up.file.value = ""; up.caption.value = "";
  $("up-prompt-younger").checked = true;
  $("up-heading").value = ""; $("up-heading").hidden = true;
  $("up-agree").checked = false;
  up.preview.textContent = "No photo chosen";
  up.err.hidden = true;
  up.submit.disabled = true; up.submit.textContent = "Add to gallery";
}
function syncUpload() {
  const custom = $("up-prompt-custom").checked;
  $("up-heading").hidden = !custom;
  up.submit.disabled = !up.full || (custom && !$("up-heading").value.trim()) || !$("up-agree").checked;
}
const showUpErr = (t) => { up.err.textContent = t; up.err.hidden = false; };

$("add-btn").addEventListener("click", () => {
  if (!user) { startSignIn(); return; }
  up.form.hidden = false; up.choose.focus();
});
up.cancel.addEventListener("click", () => { resetUpload(); up.form.hidden = true; });
up.choose.addEventListener("click", () => up.file.click());
document.querySelectorAll('input[name="up-prompt"]').forEach((el) => el.addEventListener("change", () => {
  syncUpload();
  if ($("up-prompt-custom").checked) $("up-heading").focus();
}));
$("up-heading").addEventListener("input", syncUpload);
$("up-agree").addEventListener("change", syncUpload);
$("up-rules-link").addEventListener("click", () => {
  const d = $("rules"); d.open = true;
  d.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
  d.querySelector("summary").focus({ preventScroll: true });
});

up.file.addEventListener("change", async () => {
  const f = up.file.files && up.file.files[0];
  if (!f) return;
  up.err.hidden = true;
  if (!f.type.startsWith("image/")) { showUpErr("Choose a photo (JPG, PNG or WebP)."); return; }
  if (f.size > 30 * 1024 * 1024) { showUpErr("That photo is over 30 MB. Choose a smaller one."); return; }
  up.preview.textContent = "Preparing…";
  try {
    up.full = await resize(f, 1600, 0.85);   // about 200–400 KB
    up.thumb = await resize(f, 600, 0.78);   // about 40–80 KB, shown in the grid
  } catch {
    up.full = up.thumb = null;
    up.preview.textContent = "No photo chosen";
    showUpErr("This photo couldn't be read. Try a JPG or PNG.");
    return;
  }
  if (up.url) URL.revokeObjectURL(up.url);
  up.url = URL.createObjectURL(up.thumb);
  up.preview.textContent = "";
  const img = document.createElement("img"); img.src = up.url; img.alt = "Selected photo";
  up.preview.appendChild(img);
  syncUpload();
});

up.form.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!up.full || !user) return;
  up.submit.disabled = true; up.submit.textContent = "Uploading…"; up.err.hidden = true;
  const custom = $("up-prompt-custom").checked;
  try {
    const p = await data.addPhoto({
      full: up.full, thumb: up.thumb,
      caption: up.caption.value.trim().slice(0, 80),
      prompt: custom ? "custom" : ($("up-prompt-older").checked ? "older" : "younger"),
      heading: custom ? $("up-heading").value.trim().slice(0, 60) : null,
    });
    photos.unshift(p);
    addCards([p], { atStart: true });
    resetUpload(); up.form.hidden = true;
    setStatus("Photo added.");
  } catch (err) {
    showUpErr(err.code === "unknown" ? "The upload didn't go through. Try again." : msg(err));
    up.submit.disabled = false; up.submit.textContent = "Add to gallery";
  }
});

// ---- Start --------------------------------------------------------------
function showSetupNeeded() {
  setStatus("");
  const box = document.createElement("div");
  box.className = "setup";
  box.innerHTML = `<h2>Almost there</h2><p>This gallery isn't connected to a database yet. Add your Supabase project URL and public key to <code>config.js</code>, then reload. The setup guide (README.md) walks through it.</p>`;
  grid.before(box);
}

async function start() {
  try { data.init({ url: SUPABASE_URL, anonKey: SUPABASE_ANON_KEY }); }
  catch (err) {
    if (err.code === "not_configured") { showSetupNeeded(); return; }
    if (err.code === "secret_key") { setStatus("config.js contains a secret key. Replace it with the publishable key; the gallery won't run with a secret key."); return; }
    throw err;
  }

  data.onAuthChange(applyUser);
  const slow = setTimeout(() => setStatus("Still loading… the gallery may be waking up."), 8000);
  try {
    await loadPage();
    setStatus("");
  } catch (err) {
    setStatus(msg(err));
  } finally { clearTimeout(slow); }
  emptyEl.hidden = photos.length > 0;
  loadClubs();
}
start();
