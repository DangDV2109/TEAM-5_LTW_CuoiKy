// Nạp dữ liệu tĩnh trong seed-data/*.json lên MongoDB (MONGO_URI trong .env).
//
//   node scripts/importData.js                  -> upsert: thêm mới / cập nhật, KHÔNG xoá dữ liệu cũ
//   node scripts/importData.js --showtimes      -> thêm cả suất chiếu cho 5 ngày tới (--days=7 để đổi)
//   node scripts/importData.js --reset          -> xoá các collection được nạp rồi nạp lại (cần gõ thêm --yes)
//   node scripts/importData.js --only=movies,cinemas,combos,users,reviews
import "dotenv/config";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import mongoose from "mongoose";
import { connectDB } from "../src/config/db.js";
import Movie from "../src/models/Movie.js";
import Cinema from "../src/models/Cinema.js";
import Combo from "../src/models/Combo.js";
import User from "../src/models/User.js";
import Review from "../src/models/Review.js";

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "seed-data");
const read = (f) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));

const args = process.argv.slice(2);
const flag = (n) => args.includes(`--${n}`);
const opt = (n, d) => (args.find((a) => a.startsWith(`--${n}=`)) || "").split("=")[1] || d;
const only = new Set(opt("only", "cinemas,combos,users,movies,reviews").split(","));
const DAYS = Number(opt("days", 5));

const pad = (n) => String(n).padStart(2, "0");
const vnDate = (offset) => new Date(Date.now() + 7 * 3600e3 + offset * 86400e3).toISOString().slice(0, 10);
const toMin = (t) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
const priceByTime = (t) => (toMin(t) < 12 * 60 ? 70000 : toMin(t) < 17 * 60 ? 80000 : 95000);

// Tạo suất chiếu hợp lệ cho TẤT CẢ phim đang chiếu: phòng có thật, không chồng giờ cùng phòng
// (kể cả giữa các phim khác nhau). Chia vòng tròn từng lượt để phim nào cũng có suất,
// mỗi lượt mỗi phim lấy 1 suất, tối đa PASSES lượt/ngày/rạp, thứ tự phim xoay theo ngày.
const PASSES = 3;
function buildAllShowtimes(movies, cinemas) {
  const result = new Map(movies.map((m) => [m.legacyId, []]));
  const now = movies.filter((m) => m.status === "now");
  for (const cin of cinemas) {
    const cinMovies = now.filter((m) => (m.cinemas || []).includes(cin.id));
    for (let d = 0; d < DAYS; d++) {
      const date = vnDate(d);
      const busy = new Map(); // roomId -> [[start,end]]
      const order = cinMovies.map((_, i) => cinMovies[(i + d * 5) % cinMovies.length]);
      for (let pass = 0; pass < PASSES; pass++) {
        order.forEach((movie, mi) => {
          const fmt = movie.formats?.[0] || "2D";
          const dur = (movie.duration || 120) + 15;
          const base = movie.screenings?.length ? movie.screenings : ["10:00", "14:00", "18:30", "21:00"];
          const rooms = (fmt === "2D" ? [...cin.rooms] : cin.rooms.filter((r) => r.format === fmt))
            .sort((a, b) => (b.format === fmt) - (a.format === fmt));
          for (let k = 0; k < base.length; k++) {
            const time = base[(pass + mi + k) % base.length];
            const start = toMin(time);
            if (new Date(`${date}T${time}:00+07:00`) <= new Date()) continue;
            const room = rooms.find((r) => (busy.get(r.id) || []).every(([a, b]) => start + dur <= a || start >= b));
            if (!room) continue;
            busy.set(room.id, [...(busy.get(room.id) || []), [start, start + dur]]);
            const price = priceByTime(time);
            result.get(movie.legacyId).push({
              cinemaId: cin.id, room: room.name, date, time, format: fmt, price,
              vipPrice: Math.round((price * 1.25) / 1000) * 1000,
              rows: Array.from({ length: room.rowCount }, (_, i) => String.fromCharCode(65 + i)),
              seatsPerRow: room.seatsPerRow, vipRows: room.vipRows,
            });
            break;
          }
        });
      }
    }
  }
  return result;
}

async function main() {
  if (flag("reset") && !flag("yes")) {
    throw new Error("--reset sẽ XOÁ dữ liệu. Nếu chắc chắn, chạy lại với: --reset --yes");
  }
  await connectDB();
  const stats = {};

  if (flag("reset")) {
    const map = { cinemas: Cinema, combos: Combo, users: User, movies: Movie, reviews: Review };
    for (const k of only) if (map[k]) await map[k].deleteMany({});
    console.log("🧹 Đã xoá:", [...only].join(", "));
  }

  const cinemas = read("cinemas.json");
  if (only.has("cinemas")) {
    const r = await Cinema.bulkWrite(cinemas.map((c) => ({ updateOne: { filter: { id: c.id }, update: { $set: c }, upsert: true } })));
    stats.cinemas = `${r.upsertedCount} mới, ${r.modifiedCount} cập nhật`;
  }

  if (only.has("combos")) {
    const combos = read("combos.json");
    const r = await Combo.bulkWrite(combos.map((c) => ({ updateOne: { filter: { name: c.name }, update: { $set: c }, upsert: true } })));
    stats.combos = `${r.upsertedCount} mới, ${r.modifiedCount} cập nhật`;
  }

  if (only.has("users")) {
    let created = 0, skipped = 0;
    for (const u of read("users.json")) {
      if (await User.findOne({ email: u.email.toLowerCase() })) { skipped++; continue; } // không ghi đè mật khẩu
      await User.create(u); created++;
    }
    stats.users = `${created} mới, ${skipped} đã tồn tại (giữ nguyên)`;
  }

  if (only.has("movies")) {
    const movies = read("movies.json");
    const showtimes = flag("showtimes") ? buildAllShowtimes(movies, cinemas) : null;
    const ops = movies.map((m) => {
      const doc = { ...m };
      if (showtimes) doc.showtimes = showtimes.get(m.legacyId);
      return { updateOne: { filter: { legacyId: m.legacyId }, update: { $set: doc }, upsert: true } };
    });
    const r = await Movie.bulkWrite(ops);
    stats.movies = `${r.upsertedCount} mới, ${r.modifiedCount} cập nhật${flag("showtimes") ? `, kèm suất chiếu ${DAYS} ngày` : ""}`;
  }

  if (only.has("reviews")) {
    const [movies, users] = await Promise.all([Movie.find({}).select("_id legacyId").lean(), User.find({}).select("_id name email").lean()]);
    const mById = new Map(movies.map((m) => [m.legacyId, m._id]));
    const uByEmail = new Map(users.map((u) => [u.email, u]));
    let ok = 0, miss = 0;
    for (const r of read("reviews.json")) {
      const movie = mById.get(r.movieLegacyId), user = uByEmail.get(r.userEmail.toLowerCase());
      if (!movie || !user) { miss++; continue; }
      await Review.updateOne({ movie, user: user._id }, { $set: { movie, user: user._id, userName: user.name, rating: r.rating, comment: r.comment, purgeAt: new Date(Date.now() + 14 * 86400e3), expiredAt: null, deletedAt: null } }, { upsert: true });
      ok++;
    }
    stats.reviews = `${ok} đã nạp${miss ? `, ${miss} bỏ qua (thiếu phim/user)` : ""}`;
  }

  console.log("✅ Hoàn tất:"); console.table(stats);
  console.log(`   DB: ${mongoose.connection.host}/${mongoose.connection.name}`);
  await mongoose.disconnect();
}

main().catch(async (e) => { console.error("❌", e.message); await mongoose.disconnect().catch(() => {}); process.exit(1); });
