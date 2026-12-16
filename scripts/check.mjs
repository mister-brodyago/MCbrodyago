#!/usr/bin/env node
/**
 * BRODYAGO — статическая проверка целостности без зависимостей.
 * Запуск: node scripts/check.mjs
 */
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const fail = [];
const ok = (name, cond, extra = "") => {
  if (cond) console.log("PASS · " + name);
  else { console.log("FAIL · " + name + (extra ? " — " + extra : "")); fail.push(name); }
};

/* 1. Обязательные файлы */
for (const f of ["index.html", "styles.css", "app.js", "data.js", "favicon.svg", ".nojekyll", "README.md", "docs/PROJECT.md", "docs/blueprint.svg"]) {
  ok("файл " + f, fs.existsSync(path.join(root, f)));
}

const html = read("index.html");
const css = read("styles.css");
const js = read("app.js");

/* 2. Разметка */
ok("html: lang=ru", /<html[^>]+lang="ru"/.test(html));
ok("html: viewport", /name="viewport"/.test(html));
ok("html: skip-link", /class="skip"/.test(html));
ok("html: подключены стили", html.includes('href="styles.css"'));
ok("html: подключены данные", html.includes('src="data.js"'));
ok("html: подключено приложение", html.includes('src="app.js"'));
ok("html: пять экранов", ["feed", "music", "charts", "battles", "artists"].every((v) => html.includes(`id="view-${v}"`)));

/* 3. Все статические id, которые ищет app.js, существуют в HTML */
const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
const refs = new Set([...js.matchAll(/\$\("#([A-Za-z][\w-]*)"/g)].map((m) => m[1]));
const missing = [...refs].filter((id) => !id.endsWith("-") && !ids.has(id));
ok("app.js: все id на месте", missing.length === 0, missing.join(", "));

/* 4. CSS-классы из разметки определены (эвристика для статических классов) */
const cssClasses = new Set([...css.matchAll(/\.([a-zA-Z][\w-]*)/g)].map((m) => m[1]));
const htmlClasses = new Set([...html.matchAll(/class="([^"]+)"/g)].flatMap((m) => m[1].split(/\s+/)).filter(Boolean));
const undefinedClasses = [...htmlClasses].filter((c) => !cssClasses.has(c));
ok("css: все классы разметки описаны", undefinedClasses.length === 0, undefinedClasses.join(", "));

/* 5. Данные */
const sandbox = { window: {} };
vm.createContext(sandbox);
vm.runInContext(read("data.js"), sandbox, { filename: "data.js" });
const D = sandbox.window.MC_DATA;
ok("data: каталог загружен", !!D);
const artists = new Set(D.rappers.map((r) => r.id));
const tracks = new Map(D.tracks.map((t) => [t.id, t]));
ok("data: 8 рэперов", D.rappers.length === 8);
ok("data: 12 треков", D.tracks.length === 12);
ok("data: уникальные id рэперов", artists.size === D.rappers.length);
ok("data: уникальные id треков", tracks.size === D.tracks.length);
ok("data: у каждого трека есть артист", D.tracks.every((t) => artists.has(t.artistId)));
ok("data: корректный BPM", D.tracks.every((t) => t.bpm >= 60 && t.bpm <= 180));
ok("data: длительность положительная", D.tracks.every((t) => t.duration > 30 && t.duration < 600));
ok("data: посты ссылаются на треки", D.posts.every((p) => !p.trackId || tracks.has(p.trackId)));
ok("data: плейлисты ссылаются на треки", D.playlists.every((p) => p.tracks.every((id) => tracks.has(id))));
ok("data: баттлы ссылаются на треки", D.battles.every((b) => tracks.has(b.a) && tracks.has(b.b)));
for (const [id, lines] of Object.entries(D.lyrics)) {
  ok(`lyrics: ${id} — трек существует`, tracks.has(id));
  ok(`lyrics: ${id} — время по возрастанию`, lines.every((l, i) => i === 0 || l.t > lines[i - 1].t));
  ok(`lyrics: ${id} — в пределах трека`, lines.every((l) => l.t < tracks.get(id).duration));
}

/* 6. Аудиодвижок и ключевые механики присутствуют */
for (const [name, re] of [
  ["Web Audio API", /AudioContext/],
  ["анализатор спектра", /createAnalyser/],
  ["скретч", /scratchSound/],
  ["перетаскивание диска", /pointerdown/],
  ["localStorage", /localStorage/],
  ["синхронный текст", /renderLyricsActive/],
  ["голосование", /data-vote/],
  ["загрузка трека", /upSubmit/],
]) ok("app: " + name, re.test(js));

/* 7. Доступность и адаптив */
ok("a11y: aria-label", (html.match(/aria-label=/g) || []).length >= 20);
ok("a11y: role status у тоста", /id="toast"[^>]*role="status"/.test(html));
ok("a11y: reduced-motion", css.includes("prefers-reduced-motion"));
ok("ui: адаптив <=820px", css.includes("@media (max-width:820px)"));
ok("ui: фиксированный мини-плеер", css.includes(".playerbar{position:fixed"));

if (fail.length) {
  console.error(`\n${fail.length} проверок не прошло.`);
  process.exit(1);
}
console.log("\nВсе проверки пройдены ✓");
