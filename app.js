/* BRODYAGO — приложение: соцсеть + музыка + виниловый проигрыватель (Web Audio API) */
(function () {
  "use strict";
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmt = (n) => n >= 1e6 ? (n / 1e6).toFixed(1).replace(".0", "") + " млн" : n >= 1e3 ? (n / 1e3).toFixed(1).replace(".0", "") + " тыс." : String(n);
  const fmtTime = (s) => { s = Math.max(0, Math.floor(s)); return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); };
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
  };

  const D = window.MC_DATA;
  let tracks = D.tracks.concat(store.get("mc_tracks", []));
  let posts = store.get("mc_posts", D.posts.slice());
  let likes = new Set(store.get("mc_likes", []));
  let follows = new Set(store.get("mc_follows", ["brodyago"]));
  let votes = store.get("mc_votes", {});
  let volume = store.get("mc_volume", 0.8);
  let feedMode = "all";

  const artistById = (id) => D.rappers.find((r) => r.id === id) || { name: "Неизвестный", tag: "@unknown", hue: 0, emoji: "🎤" };
  const trackById = (id) => tracks.find((t) => t.id === id);
  const hueColor = (h) => `hsl(${h} 90% 60%)`;

  /* ---------- Аудиодвижок: синтезатор хип-хоп битов ---------- */
  const Engine = {
    ctx: null, master: null, analyser: null, noiseBuf: null,
    playing: false, timer: null, step: 0, nextTime: 0, track: null,
    pos: 0, startedAt: 0, scratching: false,
    ensure() {
      if (this.ctx) { if (this.ctx.state === "suspended") this.ctx.resume(); return; }
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AC();
      this.master = this.ctx.createGain(); this.master.gain.value = volume;
      this.analyser = this.ctx.createAnalyser(); this.analyser.fftSize = 256; this.analyser.smoothingTimeConstant = 0.82;
      const comp = this.ctx.createDynamicsCompressor();
      this.master.connect(comp); comp.connect(this.analyser); this.analyser.connect(this.ctx.destination);
      const len = this.ctx.sampleRate * 1;
      this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    },
    rng(seed) { let a = seed >>> 0; return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; },
    freq(root, semi) { return root * Math.pow(2, semi / 12); },
    kick(t) {
      const o = this.ctx.createOscillator(), g = this.ctx.createGain();
      o.type = "sine"; o.frequency.setValueAtTime(150, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.12);
      g.gain.setValueAtTime(0.9, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
      o.connect(g); g.connect(this.master); o.start(t); o.stop(t + 0.26);
    },
    snare(t) {
      const src = this.ctx.createBufferSource(); src.buffer = this.noiseBuf;
      const f = this.ctx.createBiquadFilter(); f.type = "bandpass"; f.frequency.value = 1800; f.Q.value = 0.8;
      const g = this.ctx.createGain(); g.gain.setValueAtTime(0.5, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
      src.connect(f); f.connect(g); g.connect(this.master); src.start(t, Math.random()); src.stop(t + 0.2);
      const o = this.ctx.createOscillator(), og = this.ctx.createGain();
      o.type = "triangle"; o.frequency.value = 190; og.gain.setValueAtTime(0.25, t); og.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
      o.connect(og); og.connect(this.master); o.start(t); o.stop(t + 0.12);
    },
    hat(t, open) {
      const src = this.ctx.createBufferSource(); src.buffer = this.noiseBuf;
      const f = this.ctx.createBiquadFilter(); f.type = "highpass"; f.frequency.value = 7500;
      const g = this.ctx.createGain(); const dur = open ? 0.3 : 0.05;
      g.gain.setValueAtTime(open ? 0.22 : 0.16, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      src.connect(f); f.connect(g); g.connect(this.master); src.start(t, Math.random()); src.stop(t + dur + 0.02);
    },
    bass(t, freq, dur) {
      const o = this.ctx.createOscillator(), g = this.ctx.createGain(), f = this.ctx.createBiquadFilter();
      o.type = "sawtooth"; o.frequency.value = freq; f.type = "lowpass"; f.frequency.setValueAtTime(700, t); f.frequency.exponentialRampToValueAtTime(160, t + dur);
      g.gain.setValueAtTime(0.34, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      o.connect(f); f.connect(g); g.connect(this.master); o.start(t); o.stop(t + dur + 0.02);
    },
    keys(t, freq, dur) {
      const o = this.ctx.createOscillator(), g = this.ctx.createGain();
      o.type = "triangle"; o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.16, t + 0.02); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      o.connect(g); g.connect(this.master); o.start(t); o.stop(t + dur + 0.02);
    },
    crackle(t) {
      if (Math.random() > 0.35) return;
      const src = this.ctx.createBufferSource(); src.buffer = this.noiseBuf;
      const f = this.ctx.createBiquadFilter(); f.type = "highpass"; f.frequency.value = 3000;
      const g = this.ctx.createGain(); g.gain.setValueAtTime(0.02, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.03);
      src.connect(f); f.connect(g); g.connect(this.master); src.start(t, Math.random(), 0.04);
    },
    schedule() {
      const tr = this.track; if (!tr) return;
      const spb = 60 / tr.bpm / 4; // длительность 16-й
      const rand = this.rng(tr.seed * 1000 + Math.floor(this.step / 64));
      const prog = [0, 8, 3, 10]; // полутона аккордов i–VI–III–VII
      const bar = Math.floor(this.step / 16) % 4;
      const chord = prog[bar];
      const s = this.step % 16;
      const t = this.nextTime;
      // барабаны
      if (s === 0 || s === 7 || s === 10 || (s === 14 && rand() > 0.5)) this.kick(t);
      if (s === 4 || s === 12) this.snare(t);
      if (s % 2 === 0) this.hat(t, s === 14);
      if (s % 4 === 2 && rand() > 0.4) this.hat(t, false);
      // бас
      if ([0, 3, 6, 10, 11].includes(s)) this.bass(t, this.freq(tr.root / 2, chord), spb * 3);
      // клавиши / арпеджио
      const scale = tr.scale;
      if (s % 2 === 0 && rand() > 0.25) {
        const deg = scale[Math.floor(rand() * scale.length)];
        this.keys(t, this.freq(tr.root * 2, chord + deg), spb * 2.5);
      }
      if (s === 0) this.keys(t, this.freq(tr.root * 2, chord), spb * 14);
      this.crackle(t);
      this.step++; this.nextTime += spb;
    },
    stopTimer() { if (this.timer) { clearInterval(this.timer); this.timer = null; } },
    pause() { this.pos = this.position(); this.playing = false; this.stopTimer(); },
    tick() {
      if (!this.track || !this.ctx) return;
      const spb = 60 / this.track.bpm / 4;
      // после фоновой вкладки не отматываем тысячи шагов разом
      if (this.nextTime < this.ctx.currentTime - 0.3) {
        const skip = Math.floor((this.ctx.currentTime - this.nextTime) / spb);
        this.step += Math.max(0, skip);
        this.nextTime += Math.max(0, skip) * spb;
      }
      let guard = 0;
      while (this.nextTime < this.ctx.currentTime + 0.14 && guard++ < 32) this.schedule();
    },
    resume() {
      this.ensure(); if (!this.track || !this.ctx) return;
      this.stopTimer();
      this.startedAt = this.ctx.currentTime - this.pos;
      this.nextTime = this.ctx.currentTime + 0.08;
      this.timer = setInterval(() => this.tick(), 30);
      this.playing = true;
    },
    position() { if (!this.track) return 0; if (!this.playing) return this.pos; return Math.min(this.track.duration, this.pos + (this.ctx.currentTime - this.startedAt)); },
    seek(sec) { this.pos = Math.max(0, Math.min(this.track ? this.track.duration : 0, sec)); if (this.playing) { this.startedAt = this.ctx.currentTime - this.pos; this.nextTime = this.ctx.currentTime + 0.08; this.step = Math.floor(this.pos / (60 / (this.track ? this.track.bpm : 90) / 4)); } },
    setVolume(v) { volume = v; store.set("mc_volume", v); if (this.master) this.master.gain.value = v; },
    scratchSound() {
      if (!this.ctx) return;
      const t = this.ctx.currentTime;
      const src = this.ctx.createBufferSource(); src.buffer = this.noiseBuf;
      const f = this.ctx.createBiquadFilter(); f.type = "bandpass"; f.frequency.value = 900 + Math.random() * 1200; f.Q.value = 1.2;
      const g = this.ctx.createGain(); g.gain.setValueAtTime(0.25, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.07);
      src.connect(f); f.connect(g); g.connect(this.master); src.start(t, Math.random(), 0.08);
    },
  };

  /* ---------- Состояние плеера ---------- */
  const P = {
    idx: 0, queue: tracks.map((t) => t.id), shuffle: false, repeat: false,
    angle: 0, lastTs: 0,
    get track() { return trackById(this.queue[this.idx]) || tracks[0]; },
  };

  function toast(msg) { const el = $("#toast"); el.textContent = msg; el.classList.add("show"); clearTimeout(toast._t); toast._t = setTimeout(() => el.classList.remove("show"), 2600); }
  let accentColor = "#ffd60a";
  function setAccent(h) {
    accentColor = hueColor(h);
    document.documentElement.style.setProperty("--accent", accentColor);
    document.documentElement.style.setProperty("--accent2", `hsl(${h} 95% 52%)`);
  }
  function coverStyle(h) { return `background:linear-gradient(135deg,hsl(${h} 85% 55%),hsl(${(h + 60) % 360} 80% 38%))`; }

  function loadTrack(id, autoplay) {
    const qi = P.queue.indexOf(id); if (qi >= 0) P.idx = qi;
    const tr = P.track; if (!tr) return;
    const a = artistById(tr.artistId);
    const changed = !Engine.track || Engine.track.id !== tr.id;
    if (changed) Engine.pos = 0;
    Engine.track = tr;
    setAccent(tr.hue);
    $("#npTitle").textContent = tr.title; $("#npArtist").textContent = a.name;
    $("#npBpm").textContent = tr.bpm + " BPM"; $("#npGenre").textContent = tr.genres[0] || "";
    $("#labelEmoji").textContent = tr.emoji;
    $("#labelTitle").textContent = tr.title.toUpperCase();
    $("#labelTitle").title = tr.title;
    $("#miniLabel").style.background = hueColor(tr.hue);
    $("#miniTitle").textContent = tr.title; $("#miniArtist").textContent = a.name;
    $("#pbCover").textContent = tr.emoji; $("#pbCover").style.cssText = coverStyle(tr.hue);
    $("#pbTitle").textContent = tr.title; $("#pbArtist").textContent = a.name;
    $("#durTime").textContent = fmtTime(tr.duration); $("#pbDur").textContent = fmtTime(tr.duration);
    updateLikeButton();
    renderLyrics(); renderQueue(); renderTrackList(); updatePlayUI();
    if (autoplay) play();
  }
  function play() { Engine.ensure(); if (!Engine.track) Engine.track = P.track; Engine.resume(); updatePlayUI(); }
  function pause() { Engine.pause(); updatePlayUI(); }
  function toggle() { Engine.playing ? pause() : play(); }
  function updateLikeButton() {
    const tr = P.track; if (!tr) return;
    const on = likes.has(tr.id);
    $("#likeBtn").textContent = (on ? "❤️ " : "🤍 ") + fmt(tr.likes + (on ? 1 : 0));
    $("#likeBtn").setAttribute("aria-pressed", on);
  }
  function updatePlayUI() {
    const on = Engine.playing;
    document.body.classList.toggle("playing", on);
    $("#playBtn").textContent = on ? "⏸" : "▶"; $("#pbPlay").textContent = on ? "⏸" : "▶";
    $("#npState").textContent = on ? "▶ Играет" : "⏸ Пауза";
  }
  function next(auto) {
    if (auto && P.repeat) { Engine.seek(0); play(); return; }
    if (P.shuffle) { let n; do { n = Math.floor(Math.random() * P.queue.length); } while (n === P.idx && P.queue.length > 1); P.idx = n; }
    else P.idx = (P.idx + 1) % P.queue.length;
    Engine.pos = 0; loadTrack(P.queue[P.idx], true);
  }
  function prev() {
    if (Engine.position() > 3) { Engine.seek(0); return; }
    P.idx = (P.idx - 1 + P.queue.length) % P.queue.length; Engine.pos = 0; loadTrack(P.queue[P.idx], true);
  }

  /* ---------- Визуализатор + цикл ---------- */
  const viz = $("#viz"), vctx = viz.getContext("2d");
  let vizData = null;
  function drawViz() {
    const w = viz.width, h = viz.height; vctx.clearRect(0, 0, w, h);
    const accent = accentColor;
    if (Engine.analyser && Engine.playing) {
      const data = vizData || (vizData = new Uint8Array(Engine.analyser.frequencyBinCount));
      Engine.analyser.getByteFrequencyData(data);
      const bars = 56, bw = w / bars;
      for (let i = 0; i < bars; i++) {
        const v = data[Math.floor(Math.pow(i / bars, 1.4) * data.length * 0.75)] / 255;
        const bh = Math.max(3, v * (h - 8));
        vctx.fillStyle = i % 7 === 0 ? "#ffffff" : accent;
        vctx.globalAlpha = 0.35 + v * 0.65;
        vctx.fillRect(i * bw + 1, h - bh, bw - 2, bh);
      }
      vctx.globalAlpha = 1;
    } else {
      vctx.strokeStyle = accent; vctx.lineWidth = 2; vctx.beginPath();
      const t = performance.now() / 600;
      for (let x = 0; x <= w; x += 6) { const y = h / 2 + Math.sin(x / 40 + t) * 8; x === 0 ? vctx.moveTo(x, y) : vctx.lineTo(x, y); }
      vctx.stroke();
    }
  }
  function loop(ts) {
    const dt = Math.min(0.05, (ts - (P.lastTs || ts)) / 1000); P.lastTs = ts;
    if (Engine.playing && !Engine.scratching) P.angle = (P.angle + 200 * dt) % 360; // 33⅓ rpm
    $("#disc").style.transform = `rotate(${P.angle}deg)`;
    const pos = Engine.position(), dur = P.track ? P.track.duration : 0;
    const pct = dur ? Math.round((pos / dur) * 1000) : 0;
    if (document.activeElement !== $("#progress")) $("#progress").value = pct;
    if (document.activeElement !== $("#pbProgress")) $("#pbProgress").value = pct;
    $("#curTime").textContent = fmtTime(pos); $("#pbCur").textContent = fmtTime(pos);
    $("#disc").setAttribute("aria-valuenow", Math.round(dur ? (pos / dur) * 100 : 0));
    if (dur && pos >= dur && Engine.playing) next(true);
    renderLyricsActive(pos);
    drawViz();
    requestAnimationFrame(loop);
  }

  let lyricEls = [], lyricLines = [], lyricCur = -1, lyricSpan = 60;
  function renderLyrics() {
    const box = $("#lyricsBox");
    lyricLines = D.lyrics[P.track.id] || [];
    lyricSpan = lyricLines.length ? lyricLines[lyricLines.length - 1].t + 12 : 60;
    lyricCur = -1;
    box.innerHTML = lyricLines.length ? lyricLines.map((l, i) => `<p data-i="${i}" data-t="${l.t}">${esc(l.text)}</p>`).join("") : `<p>🎤 Текст скоро появится. Слушайте бит и подпевайте!</p>`;
    lyricEls = $$("p", box);
    lyricEls.forEach((p) => p.addEventListener("click", () => { Engine.seek(Number(p.dataset.t)); }));
  }
  function renderLyricsActive(pos) {
    if (!lyricLines.length) return;
    const local = pos % lyricSpan;
    let cur = 0;
    for (let i = 0; i < lyricLines.length; i++) if (local >= lyricLines[i].t) cur = i;
    if (cur === lyricCur) return;
    lyricCur = cur;
    lyricEls.forEach((p, i) => p.classList.toggle("on", i === cur));
  }
  function renderQueue() {
    $("#queueCount").textContent = `(${P.queue.length})`;
    $("#queueList").innerHTML = P.queue.map((id, i) => { const t = trackById(id); if (!t) return ""; return `<li class="${i === P.idx ? "on" : ""}"><button data-q="${i}">${esc(t.title)}</button> — ${esc(artistById(t.artistId).name)}</li>`; }).join("");
    $$("#queueList button").forEach((b) => b.addEventListener("click", () => { P.idx = Number(b.dataset.q); Engine.pos = 0; loadTrack(P.queue[P.idx], true); }));
  }

  /* ---------- Рендеры ---------- */
  function waveHTML(seed) {
    const r = Engine.rng(seed * 77); let s = "";
    for (let i = 0; i < 42; i++) s += `<i style="height:${4 + Math.floor(r() * 30)}px"></i>`;
    return `<div class="wave" aria-hidden="true">${s}</div>`;
  }
  function trackCardHTML(tr) {
    const a = artistById(tr.artistId);
    return `<div class="track-card">
      <div class="cover" style="${coverStyle(tr.hue)}">${tr.emoji}</div>
      <div class="meta"><strong>${esc(tr.title)}</strong><small>${esc(a.name)} · ${tr.bpm} BPM · ${fmtTime(tr.duration)}</small>${waveHTML(tr.seed)}</div>
      <button class="btn btn-gold" data-play="${tr.id}">▶ Играть</button>
    </div>`;
  }
  function renderFeed() {
    let list = posts.slice();
    if (feedMode === "crew") list = list.filter((p) => follows.has(p.authorId) || p.authorId === "brodyago");
    if (feedMode === "trending") list = list.slice().sort((a, b) => b.reposts - a.reposts);
    if (!list.length) { $("#feedList").innerHTML = `<div class="panel empty">Пока пусто. Подпишитесь на рэперов или опубликуйте первый пост!</div>`; return; }
    $("#feedList").innerHTML = list.map((p) => {
      const a = artistById(p.authorId); const tr = trackById(p.trackId);
      const liked = likes.has("post:" + p.id);
      return `<article class="panel post" data-post="${p.id}">
        <div class="post-head"><div class="avatar" style="background:linear-gradient(135deg,hsl(${a.hue} 85% 60%),hsl(${(a.hue + 50) % 360} 80% 45%))">${a.emoji}</div>
        <div><strong>${esc(a.name)} ${a.verified ? "✓" : ""}</strong><small>${esc(a.tag)} · ${esc(p.time)}</small></div></div>
        <p>${esc(p.text)}</p>
        ${tr ? trackCardHTML(tr) : ""}
        <div class="post-actions">
          <button class="action-btn ${liked ? "liked" : ""}" data-like-post="${p.id}">${liked ? "❤️" : "🤍"} ${fmt(p.likes + (liked ? 1 : 0))}</button>
          <button class="action-btn" data-repost="${p.id}">🔁 ${fmt(p.reposts)}</button>
          <button class="action-btn" data-focus-comment="${p.id}">💬 ${p.comments.length}</button>
        </div>
        <div class="comments">${p.comments.map((c) => `<p><strong>${esc(c.user)}</strong> ${esc(c.text)}<span class="time">${esc(c.time)}</span></p>`).join("")}
        <form class="comment-form" data-comment-form="${p.id}"><input type="text" placeholder="Комментарий к моменту трека…" aria-label="Комментарий"><button class="btn btn-ghost">➤</button></form></div>
      </article>`;
    }).join("");
    bindFeed();
  }
  function bindFeed() {
    $$("[data-play]").forEach((b) => b.addEventListener("click", () => { P.queue = tracks.map((t) => t.id); loadTrack(b.dataset.play, true); toast("▶ Играет: " + trackById(b.dataset.play).title); }));
    $$("[data-like-post]").forEach((b) => b.addEventListener("click", () => {
      const k = "post:" + b.dataset.likePost;
      likes.has(k) ? likes.delete(k) : likes.add(k); store.set("mc_likes", [...likes]); renderFeed();
    }));
    $$("[data-repost]").forEach((b) => b.addEventListener("click", () => {
      const p = posts.find((x) => x.id === b.dataset.repost); if (p) { p.reposts++; store.set("mc_posts", posts); renderFeed(); toast("🔁 Репост в ленту!"); }
    }));
    $$("[data-focus-comment]").forEach((b) => b.addEventListener("click", () => { const inp = $(`[data-comment-form="${b.dataset.focusComment}"] input`); if (inp) inp.focus(); }));
    $$("[data-comment-form]").forEach((f) => f.addEventListener("submit", (e) => {
      e.preventDefault(); const inp = $("input", f); const v = inp.value.trim(); if (!v) return;
      const p = posts.find((x) => x.id === f.dataset.commentForm);
      if (p) { p.comments.push({ user: "Вы", text: v, time: fmtTime(Engine.position()) }); store.set("mc_posts", posts); renderFeed(); toast("💬 Комментарий добавлен"); }
    }));
  }
  function currentFilter() {
    const q = $("#searchInput").value.trim().toLowerCase();
    const g = $("#genreFilter").value, m = $("#moodFilter").value, s = $("#sortFilter").value;
    let list = tracks.filter((t) => {
      const a = artistById(t.artistId);
      const okQ = !q || t.title.toLowerCase().includes(q) || a.name.toLowerCase().includes(q) || t.genres.join(" ").toLowerCase().includes(q);
      const okG = !g || t.genres.includes(g); const okM = !m || t.mood === m;
      return okQ && okG && okM;
    });
    list.sort((a, b) => s === "likes" ? b.likes - a.likes : s === "title" ? a.title.localeCompare(b.title, "ru") : b.plays - a.plays);
    return list;
  }
  function renderTrackList() {
    const list = currentFilter();
    $("#trackList").innerHTML = list.length ? list.map((t) => {
      const a = artistById(t.artistId);
      return `<div class="track-row ${P.track && P.track.id === t.id ? "on" : ""}">
        <div class="cover" style="${coverStyle(t.hue)}">${t.emoji}</div>
        <div class="meta"><strong>${esc(t.title)}</strong><small>${esc(a.name)} · ${t.genres.join(", ")} · ${t.bpm} BPM</small></div>
        <div class="track-stats"><span>▶ ${fmt(t.plays)}</span><span>❤️ ${fmt(t.likes)}</span><span>⏱ ${fmtTime(t.duration)}</span></div>
        <button class="play-sm" data-play="${t.id}" aria-label="Играть ${esc(t.title)}">▶</button>
      </div>`;
    }).join("") : `<div class="panel empty">Ничего не нашлось. Попробуйте другой запрос или сбросьте фильтры.</div>`;
    $$("#trackList [data-play]").forEach((b) => b.addEventListener("click", () => { P.queue = tracks.map((t) => t.id); loadTrack(b.dataset.play, true); }));
  }
  function renderCharts() {
    const top = tracks.slice().sort((a, b) => b.plays - a.plays).slice(0, 10);
    $("#topTracks").innerHTML = top.map((t, i) => `<li><button data-play="${t.id}">${i + 1}. ${esc(t.title)}<small>${esc(artistById(t.artistId).name)}</small></button><span>▶ ${fmt(t.plays)}</span></li>`).join("");
    const tops = D.rappers.slice().sort((a, b) => b.followers - a.followers).slice(0, 8);
    $("#topArtists").innerHTML = tops.map((a, i) => `<li><span>${i + 1}. ${a.emoji} ${esc(a.name)}<small>${esc(a.city)}</small></span><span>${fmt(a.followers)}</span></li>`).join("");
    $$("#topTracks [data-play]").forEach((b) => b.addEventListener("click", () => { P.queue = tracks.map((t) => t.id); loadTrack(b.dataset.play, true); }));
  }
  function renderBattles() {
    $("#battleList").innerHTML = D.battles.map((b) => {
      const ta = trackById(b.a), tb = trackById(b.b); if (!ta || !tb) return "";
      const va = b.votesA + (votes[b.id + ":a"] || 0), vb = b.votesB + (votes[b.id + ":b"] || 0);
      const pct = Math.round((va / (va + vb)) * 100);
      return `<div class="panel battle"><h3>⚔️ ${esc(b.title)}</h3>
        <div class="vs">
          <div class="vs-card"><div class="cover" style="${coverStyle(ta.hue)}">${ta.emoji}</div><strong>${esc(ta.title)}</strong><p class="muted">${esc(artistById(ta.artistId).name)}</p><button class="btn btn-gold" data-vote="${b.id}:a">Голосовать</button><div class="vote-bar"><div class="vote-fill" style="width:${pct}%"></div></div><small>${fmt(va)} голосов · ${pct}%</small></div>
          <div class="vs-mid">VS</div>
          <div class="vs-card"><div class="cover" style="${coverStyle(tb.hue)}">${tb.emoji}</div><strong>${esc(tb.title)}</strong><p class="muted">${esc(artistById(tb.artistId).name)}</p><button class="btn btn-ghost" data-vote="${b.id}:b">Голосовать</button><div class="vote-bar"><div class="vote-fill" style="width:${100 - pct}%"></div></div><small>${fmt(vb)} голосов · ${100 - pct}%</small></div>
        </div></div>`;
    }).join("");
    $$("[data-vote]").forEach((btn) => btn.addEventListener("click", () => {
      const k = btn.dataset.vote;
      Object.keys(votes).forEach((x) => { if (x.startsWith(k.split(":")[0] + ":")) delete votes[x]; });
      votes[k] = 1; store.set("mc_votes", votes); renderBattles(); toast("⚔️ Голос засчитан!");
    }));
  }
  function renderArtists() {
    $("#artistGrid").innerHTML = D.rappers.map((a) => {
      const f = follows.has(a.id);
      return `<div class="panel artist-card">
        <div class="avatar" style="background:linear-gradient(135deg,hsl(${a.hue} 85% 60%),hsl(${(a.hue + 50) % 360} 80% 45%))">${a.emoji}</div>
        <strong>${esc(a.name)} ${a.verified ? "✓" : ""}</strong><p>${esc(a.tag)} · ${esc(a.city)}<br>${fmt(a.followers)} подписчиков</p>
        <p>${esc(a.bio)}</p>
        <div class="tags">${a.genres.map((g) => `<span class="tag">${esc(g)}</span>`).join("")}</div>
        <button class="btn ${f ? "btn-ghost" : "btn-gold"} btn-block" data-follow="${a.id}">${f ? "✓ Вы подписаны" : "＋ Подписаться"}</button>
      </div>`;
    }).join("");
    $$("[data-follow]").forEach((b) => b.addEventListener("click", () => {
      const id = b.dataset.follow;
      follows.has(id) ? follows.delete(id) : follows.add(id); store.set("mc_follows", [...follows]); renderArtists(); renderSuggest();
      toast(follows.has(id) ? "🎤 Вы подписались!" : "Отписка оформлена");
    }));
  }
  function renderSide() {
    $("#playlistList").innerHTML = D.playlists.map((p) => `<button class="pl-item" data-pl="${p.id}"><span class="pl-cover" style="${coverStyle(p.hue)}">🎵</span><span><strong>${esc(p.name)}</strong><small>${esc(p.desc)} · ${p.tracks.length} треков</small></span></button>`).join("");
    $$("[data-pl]").forEach((b) => b.addEventListener("click", () => {
      const p = D.playlists.find((x) => x.id === b.dataset.pl);
      P.queue = p.tracks.filter((id) => trackById(id)); P.idx = 0; loadTrack(P.queue[0], true); toast("🎵 Плейлист: " + p.name);
    }));
    $("#crewList").innerHTML = D.crew.map((c) => `<li><strong>${esc(c.user)}</strong> ${esc(c.action)} «${esc(c.track)}»<small>${esc(c.time)} назад</small></li>`).join("");
    const trend = tracks.slice().sort((a, b) => b.plays - a.plays).slice(0, 5);
    $("#trendList").innerHTML = trend.map((t, i) => `<li><button data-play="${t.id}" style="font-weight:700">${i + 1}. ${esc(t.title)}</button><small>${esc(artistById(t.artistId).name)} · ▶ ${fmt(t.plays)}</small></li>`).join("");
    $$("#trendList [data-play]").forEach((b) => b.addEventListener("click", () => { P.queue = tracks.map((t) => t.id); loadTrack(b.dataset.play, true); }));
    renderSuggest();
  }
  function renderSuggest() {
    const sug = D.rappers.filter((a) => !follows.has(a.id)).slice(0, 3);
    $("#suggestList").innerHTML = sug.length ? sug.map((a) => `<div class="suggest"><div class="avatar" style="background:linear-gradient(135deg,hsl(${a.hue} 85% 60%),hsl(${(a.hue + 50) % 360} 80% 45%))">${a.emoji}</div><div class="grow"><strong>${esc(a.name)}</strong><small>${esc(a.tag)}</small></div><button class="btn btn-gold" data-follow="${a.id}">＋</button></div>`).join("") : `<p class="muted">Вы подписаны на всех!</p>`;
    $$("#suggestList [data-follow]").forEach((b) => b.addEventListener("click", () => { follows.add(b.dataset.follow); store.set("mc_follows", [...follows]); renderSuggest(); renderArtists(); toast("🎤 Подписка добавлена"); }));
  }
  function renderStories() {
    $("#stories").innerHTML = D.rappers.map((a) => {
      const top = tracks.filter((t) => t.artistId === a.id).sort((x, y) => y.plays - x.plays)[0];
      return `<button class="story" data-story="${top ? top.id : ""}" aria-label="Сторис ${esc(a.name)}"><span class="story-ring"><span class="story-face">${a.emoji}</span></span><small>${esc(a.name.split(" ")[0])}</small></button>`;
    }).join("");
    $$("[data-story]").forEach((b) => b.addEventListener("click", () => { if (b.dataset.story) { P.queue = tracks.map((t) => t.id); loadTrack(b.dataset.story, true); toast("📸 Сторис + трек играет!"); } }));
  }

  /* ---------- Навигация ---------- */
  function showView(name) {
    ["feed", "music", "charts", "battles", "artists"].forEach((v) => $("#view-" + v).classList.toggle("hidden", v !== name));
    $$("[data-nav]").forEach((b) => b.classList.toggle("active", b.dataset.nav === name));
    if (name === "music") renderTrackList(); if (name === "charts") renderCharts(); if (name === "battles") renderBattles(); if (name === "artists") renderArtists();
    try { history.replaceState(null, "", "#" + name); } catch (e) { /* file:// */ }
  }
  $$("[data-nav]").forEach((b) => b.addEventListener("click", () => showView(b.dataset.nav)));
  $$(".tab").forEach((b) => b.addEventListener("click", () => { $$(".tab").forEach((x) => x.classList.remove("active")); b.classList.add("active"); feedMode = b.dataset.feed; renderFeed(); }));

  /* ---------- События плеера ---------- */
  $("#playBtn").addEventListener("click", toggle); $("#pbPlay").addEventListener("click", toggle);
  $("#nextBtn").addEventListener("click", () => next(false)); $("#pbNext").addEventListener("click", () => next(false));
  $("#prevBtn").addEventListener("click", prev); $("#pbPrev").addEventListener("click", prev);
  $("#shuffleBtn").addEventListener("click", (e) => { P.shuffle = !P.shuffle; e.currentTarget.setAttribute("aria-pressed", P.shuffle); toast(P.shuffle ? "🔀 Шаффл включён" : "🔀 Шаффл выключен"); });
  $("#repeatBtn").addEventListener("click", (e) => { P.repeat = !P.repeat; e.currentTarget.setAttribute("aria-pressed", P.repeat); toast(P.repeat ? "🔁 Повтор включён" : "🔁 Повтор выключен"); });
  $("#volume").value = Math.round(volume * 100);
  $("#volume").addEventListener("input", (e) => Engine.setVolume(Number(e.target.value) / 100));
  const seekTo = (el) => { const dur = P.track ? P.track.duration : 0; Engine.seek((Number(el.value) / 1000) * dur); };
  $("#progress").addEventListener("input", (e) => seekTo(e.target)); $("#pbProgress").addEventListener("input", (e) => seekTo(e.target));
  $("#likeBtn").addEventListener("click", () => {
    const id = P.track.id; const on = !likes.has(id);
    on ? likes.add(id) : likes.delete(id);
    store.set("mc_likes", [...likes]); updateLikeButton(); renderFeed();
    toast(on ? "❤️ Лайк!" : "Лайк убран");
  });
  $("#repostBtn").addEventListener("click", () => toast("🔁 Репост! Трек ушёл в ленту подписчиков"));
  $("#goPlayerBtn").addEventListener("click", () => $("#turntable").scrollIntoView({ behavior: "smooth" }));
  $("#pbUp").addEventListener("click", () => $("#turntable").scrollIntoView({ behavior: "smooth" }));

  /* Скретч: тяните диск */
  const disc = $("#disc");
  let scratch = null;
  function discAngle(e) { const r = disc.getBoundingClientRect(); return Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2)) * 180 / Math.PI; }
  disc.addEventListener("pointerdown", (e) => { Engine.ensure(); scratch = { a: discAngle(e), moved: 0, t: performance.now() }; disc.setPointerCapture(e.pointerId); Engine.scratching = true; });
  disc.addEventListener("pointermove", (e) => {
    if (!scratch) return;
    const a = discAngle(e); let d = a - scratch.a; if (d > 180) d -= 360; if (d < -180) d += 360;
    scratch.a = a; scratch.moved += Math.abs(d); P.angle = (P.angle + d) % 360;
    Engine.seek(Engine.position() + d / 200 * 1.8); // 200° = 1 оборот = 1.8 c
    Engine.scratchSound();
  });
  disc.addEventListener("pointerup", (e) => {
    const wasClick = scratch && scratch.moved < 8 && performance.now() - scratch.t < 350;
    scratch = null; Engine.scratching = false;
    if (wasClick) toggle();
  });
  disc.addEventListener("keydown", (e) => { if (e.code === "Space" || e.code === "Enter") { e.preventDefault(); toggle(); } });

  /* Поиск / фильтры */
  $("#searchInput").addEventListener("input", () => { if ($("#searchInput").value.trim()) showView("music"); renderTrackList(); });
  $("#searchInput").addEventListener("keydown", (e) => { if (e.key === "Enter") showView("music"); });
  ["genreFilter", "moodFilter", "sortFilter"].forEach((id) => $("#" + id).addEventListener("change", renderTrackList));

  /* Композер */
  $("#postBtn").addEventListener("click", () => {
    const v = $("#composerInput").value.trim(); if (!v) return;
    posts.unshift({ id: "p" + Date.now(), authorId: "brodyago", trackId: P.track.id, text: v, likes: 0, reposts: 0, comments: [], time: "только что" });
    store.set("mc_posts", posts); $("#composerInput").value = ""; renderFeed(); toast("📝 Пост опубликован!");
  });

  $("#composerInput").addEventListener("keydown", (e) => { if (e.key === "Enter") $("#postBtn").click(); });

  /* Загрузка трека */
  const modal = $("#uploadModal");
  $("#uploadBtn").addEventListener("click", () => modal.classList.remove("hidden"));
  $("#uploadClose").addEventListener("click", () => modal.classList.add("hidden"));
  modal.addEventListener("click", (e) => { if (e.target === modal) modal.classList.add("hidden"); });
  $("#upSubmit").addEventListener("click", () => {
    const title = $("#upTitle").value.trim() || "Без названия";
    const artistId = $("#upArtist").value, genre = $("#upGenre").value, mood = $("#upMood").value;
    const bpm = Math.max(60, Math.min(180, Number($("#upBpm").value) || 95));
    const emoji = $("#upEmoji").value.trim() || "🎤";
    const id = "u" + Date.now();
    const tr = { id, title, artistId, bpm, duration: 180, hue: Math.floor(Math.random() * 360), emoji, genres: [genre], mood, plays: 0, likes: 0, root: 87.3 + Math.random() * 30, scale: [0, 3, 5, 7, 10], seed: Math.floor(Math.random() * 900) + 10, desc: "Новый трек от " + artistById(artistId).name };
    tracks.unshift(tr);
    store.set("mc_tracks", tracks.filter((t) => t.id.startsWith("u")));
    P.queue = tracks.map((t) => t.id);
    posts.unshift({ id: "p" + Date.now(), authorId: artistId, trackId: id, text: "Новый трек «" + title + "» уже на BRODYAGO! Слушайте 🎧", likes: 0, reposts: 0, comments: [], time: "только что" });
    store.set("mc_posts", posts);
    modal.classList.add("hidden"); $("#upTitle").value = "";
    loadTrack(id, true); renderFeed(); renderTrackList(); renderCharts();
    toast("🎉 Трек «" + title + "» опубликован и играет!");
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") modal.classList.add("hidden"); });
  $("#notifBtn").addEventListener("click", () => { $("#notifDot").style.display = "none"; toast("🔔 Grafitti Queen лайкнула «Восток» · Neon Flow слушает «Неон»"); });
  $("#meBtn").addEventListener("click", () => toast("👤 Вы — слушатель BRODYAGO. Подписывайтесь на рэперов и загружайте треки!"));

  /* Клавиатура */
  document.addEventListener("keydown", (e) => {
    const tag = (e.target.tagName || "").toLowerCase();
    if (tag === "input" || tag === "select" || tag === "textarea") return;
    if (e.code === "Space") { e.preventDefault(); toggle(); }
    if (e.key === "/") { e.preventDefault(); $("#searchInput").focus(); }
    if (e.key === "ArrowRight") Engine.seek(Engine.position() + 5);
    if (e.key === "ArrowLeft") Engine.seek(Engine.position() - 5);
  });

  /* ---------- Инициализация ---------- */
  (function init() {
    const genres = [...new Set(tracks.flatMap((t) => t.genres))].sort();
    const moods = [...new Set(tracks.map((t) => t.mood))].sort();
    $("#genreFilter").innerHTML = `<option value="">Все жанры</option>` + genres.map((g) => `<option>${esc(g)}</option>`).join("");
    $("#moodFilter").innerHTML = `<option value="">Любое настроение</option>` + moods.map((m) => `<option>${esc(m)}</option>`).join("");
    $("#upArtist").innerHTML = D.rappers.map((a) => `<option value="${a.id}">${esc(a.name)}</option>`).join("");
    renderStories(); renderSide(); renderFeed(); renderTrackList(); renderCharts(); renderBattles(); renderArtists();
    loadTrack("t1", false);
    const h = (location.hash || "#feed").slice(1);
    showView(["feed", "music", "charts", "battles", "artists"].includes(h) ? h : "feed");
    requestAnimationFrame(loop);
  })();
})();
