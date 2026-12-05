// Trích dữ liệu tĩnh từ src/data/*.js ra JSON (chạy 1 lần): node scripts/buildSeedData.mjs
import fs from "fs";
import path from "path";
import { fileURLToPath, pathToFileURL } from "url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = (f) => import(pathToFileURL(path.join(root, "src", "data", f)).href);
const { moviesData } = await src("moviesData.js");
const { theatersSeedData } = await src("cinemasData.js");

const toArr = (v) => Array.isArray(v) ? v : String(v || "").split(/[,;]/).map((s) => s.trim()).filter(Boolean);
const toISO = (s) => { const m = String(s || "").match(/^(\d{2})\/(\d{2})\/(\d{4})$/); return m ? `${m[3]}-${m[2]}-${m[1]}` : undefined; };
const ageCode = (s) => String(s || "P").split(" - ")[0].trim();

const movies = moviesData.map((m) => ({
  legacyId: m.id,
  title: m.title,
  originalTitle: m.originalTitle,
  status: m.status === "coming" ? "coming" : "now",
  rating: Number(m.rating) || 0,
  releaseDate: toISO(m.releaseDate),
  duration: parseInt(m.duration) || undefined,
  genres: toArr(m.genre),
  country: m.origin,
  formats: [String(m.format || "2D").toUpperCase()],
  ageRating: String(m.ageRating || "P"),
  director: m.director,
  cast: toArr(m.cast),
  trailer: m.trailerUrl,
  poster: m.poster,
  backdrop: m.backdrop,
  description: m.description,
  tags: toArr(m.tags).map((t) => t.replace(/^#/, "")),
  cinemas: m.cinemas || [],
  screenings: m.screenings || [],
  cinemaScreenings: m.cinemaScreenings || {},
}));

const cinemas = theatersSeedData.map((c) => ({ id: c.id, name: c.name, cityId: c.cityId, city: c.city, address: c.address, rooms: c.rooms }));

const w = (n, d) => fs.writeFileSync(path.join(root, "seed-data", n), JSON.stringify(d, null, 2) + "\n");
w("movies.json", movies);
w("cinemas.json", cinemas);
console.log("movies:", movies.length, "| now:", movies.filter(m=>m.status==="now").length, "| coming:", movies.filter(m=>m.status==="coming").length, "| cinemas:", cinemas.length, "| rooms:", cinemas.reduce((a,c)=>a+c.rooms.length,0));
