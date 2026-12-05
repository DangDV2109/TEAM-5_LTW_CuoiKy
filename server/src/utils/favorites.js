import Movie from "../models/Movie.js";
import User from "../models/User.js";

export const isObjectIdString = (v) => /^[0-9a-fA-F]{24}$/.test(String(v));
const isLegacyId = (v) => /^\d+$/.test(String(v));

/**
 * Đổi các mục yêu thích còn lưu id số cũ ("1", "2"...) sang ObjectId chuẩn của phim (theo legacyId).
 * - Mục nào không tìm thấy phim tương ứng thì giữ nguyên (không làm mất dữ liệu).
 * - Gộp các mục trùng nhau sau khi đổi.
 * Trả về true nếu user.favorites có thay đổi (người gọi tự save).
 */
export async function canonicalizeFavorites(user) {
  const legacy = user.favorites.filter((f) => isLegacyId(f.movieId));
  if (!legacy.length) return false;

  const movies = await Movie.find({ legacyId: { $in: legacy.map((f) => Number(f.movieId)) } })
    .select("legacyId title poster")
    .lean();
  const byLegacy = new Map(movies.map((m) => [String(m.legacyId), m]));

  const seen = new Set();
  const next = [];
  let changed = false;
  for (const f of user.favorites) {
    let item = f;
    if (isLegacyId(f.movieId)) {
      const m = byLegacy.get(String(Number(f.movieId)));
      if (m) {
        item = { movieId: String(m._id), title: m.title, poster: m.poster, addedAt: f.addedAt };
        changed = true;
      }
    }
    if (seen.has(item.movieId)) { changed = true; continue; }
    seen.add(item.movieId);
    next.push(item);
  }
  if (changed) user.favorites = next;
  return changed;
}

/** Chạy một lần khi khởi động server để đổi toàn bộ dữ liệu yêu thích cũ sang ObjectId. */
export async function migrateLegacyFavorites() {
  const users = await User.find({ "favorites.movieId": /^\d+$/ });
  let migrated = 0;
  for (const u of users) {
    if (await canonicalizeFavorites(u)) { await u.save(); migrated += 1; }
  }
  return migrated;
}
