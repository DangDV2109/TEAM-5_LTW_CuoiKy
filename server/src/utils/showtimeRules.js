import Cinema from "../models/Cinema.js";
import Movie from "../models/Movie.js";
import { ROOM_FORMATS } from "../models/Cinema.js";
import { ApiError, showtimeStart } from "./helpers.js";
import { findRoomIn, rowLetters } from "./cinemaRules.js";

export const SHOWTIME_LIMITS = { minPrice: 1000, maxPrice: 1_000_000 };
export const DEFAULT_PRICE = 80000;
export const DEFAULT_VIP_PRICE = 110000;

export const parseTimeMin = (t = "") => {
  const m = String(t).trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const h = Number(m[1]);
  const mi = Number(m[2]);
  if (h > 23 || mi > 59) return null;
  return h * 60 + mi;
};

export const formatTime = (min) => `${String(Math.floor(min / 60) % 24).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

/** Nhận YYYY-MM-DD hoặc DD-MM-YYYY, trả về YYYY-MM-DD (hoặc null nếu không phải ngày có thật). */
export function normalizeDate(input) {
  const s = String(input ?? "").trim();
  let y, m, d;
  let r;
  if ((r = s.match(/^(\d{4})-(\d{2})-(\d{2})$/))) [, y, m, d] = r;
  else if ((r = s.match(/^(\d{2})-(\d{2})-(\d{4})$/))) [, d, m, y] = r;
  else return null;
  const dt = new Date(Date.UTC(+y, +m - 1, +d));
  if (dt.getUTCFullYear() !== +y || dt.getUTCMonth() !== +m - 1 || dt.getUTCDate() !== +d) return null;
  return `${y}-${m}-${d}`;
}

const parsePrice = (v, label) => {
  const n = Number(v);
  const { minPrice, maxPrice } = SHOWTIME_LIMITS;
  if (!Number.isInteger(n) || n < minPrice || n > maxPrice) {
    throw new ApiError(400, `${label} phải là số nguyên từ ${minPrice.toLocaleString("vi-VN")} đến ${maxPrice.toLocaleString("vi-VN")} đồng`);
  }
  return n;
};

/**
 * Chuẩn hoá + kiểm tra 1 suất chiếu.
 * - `body`: dữ liệu admin gửi lên
 * - `current`: suất hiện tại (khi sửa), dùng cho các trường không gửi lên
 * Kiểm tra rạp/phòng có thật trong MongoDB, giá, số hàng/ghế (không vượt kích thước phòng).
 */
export async function resolveShowtimeInput(body = {}, { current = null } = {}) {
  const has = (k) => body[k] !== undefined && body[k] !== null && body[k] !== "";

  const cinemaId = String(has("cinemaId") ? body.cinemaId : current?.cinemaId ?? "").trim();
  const roomRef = String(has("room") ? body.room : current?.room ?? "").trim();
  if (!cinemaId || !roomRef) throw new ApiError(400, "Vui lòng nhập đầy đủ rạp, phòng chiếu, ngày chiếu và giờ chiếu");

  const cinema = await Cinema.findOne({ id: cinemaId }).lean();
  if (!cinema) throw new ApiError(400, `Rạp "${cinemaId}" không tồn tại`);
  const room = findRoomIn(cinema, roomRef);
  if (!room) throw new ApiError(400, `Phòng "${roomRef}" không tồn tại trong rạp ${cinema.name}`);

  const date = normalizeDate(has("date") ? body.date : current?.date);
  if (!date) throw new ApiError(400, "Ngày chiếu không hợp lệ (định dạng YYYY-MM-DD)");
  const startMin = parseTimeMin(has("time") ? body.time : current?.time);
  if (startMin === null) throw new ApiError(400, "Giờ chiếu không hợp lệ (định dạng HH:mm)");

  const format = String(has("format") ? body.format : current?.format ?? room.format).toUpperCase();
  if (!ROOM_FORMATS.includes(format)) throw new ApiError(400, `Định dạng chỉ nhận: ${ROOM_FORMATS.join(", ")}`);

  const price = parsePrice(has("price") ? body.price : current?.price ?? DEFAULT_PRICE, "Giá vé");
  const vipPrice = parsePrice(has("vipPrice") ? body.vipPrice : current?.vipPrice ?? DEFAULT_VIP_PRICE, "Giá ghế VIP");

  // Sơ đồ ghế: mặc định lấy theo phòng. Đổi phòng mà không gửi sơ đồ mới -> lấy sơ đồ của phòng mới.
  const roomChanged = !!current && (current.cinemaId !== cinema.id || String(current.room).toLowerCase() !== room.name.toLowerCase());
  const keepCurrentLayout = !!current && !roomChanged;

  let rows = keepCurrentLayout ? current.rows : rowLetters(room.rowCount);
  if (has("rows")) {
    if (!Array.isArray(body.rows) || !body.rows.length) throw new ApiError(400, "rows phải là mảng chữ cái hàng ghế, ví dụ [\"A\",\"B\"]");
    const given = body.rows.map((r) => String(r).trim().toUpperCase());
    const expected = rowLetters(given.length);
    if (given.length > room.rowCount || given.some((r, i) => r !== expected[i])) {
      throw new ApiError(400, `rows phải là các hàng liên tiếp từ A, tối đa ${room.rowCount} hàng (theo phòng ${room.name})`);
    }
    rows = given;
  }

  let seatsPerRow = keepCurrentLayout ? current.seatsPerRow : room.seatsPerRow;
  if (has("seatsPerRow")) {
    const n = Number(body.seatsPerRow);
    if (!Number.isInteger(n) || n < 1 || n > room.seatsPerRow) {
      throw new ApiError(400, `seatsPerRow phải là số nguyên từ 1 đến ${room.seatsPerRow} (theo phòng ${room.name})`);
    }
    seatsPerRow = n;
  }

  let vipRows = keepCurrentLayout ? current.vipRows ?? [] : room.vipRows;
  if (has("vipRows")) {
    if (!Array.isArray(body.vipRows)) throw new ApiError(400, "vipRows phải là mảng");
    vipRows = [...new Set(body.vipRows.map((r) => String(r).trim().toUpperCase()).filter(Boolean))];
  }
  vipRows = vipRows.filter((r) => rows.includes(r));

  const hasCoupleRow = has("hasCoupleRow") ? Boolean(body.hasCoupleRow) : keepCurrentLayout ? Boolean(current.hasCoupleRow) : Boolean(room.hasCoupleRow);
  const couplePriceRaw = has("couplePrice") ? body.couplePrice : current?.couplePrice;
  const couplePrice = couplePriceRaw === undefined || couplePriceRaw === null ? undefined : parsePrice(couplePriceRaw, "Giá ghế đôi");
  if (has("vipRows") && vipRows.length !== new Set(body.vipRows.map((r) => String(r).trim().toUpperCase()).filter(Boolean)).size) {
    throw new ApiError(400, "vipRows chứa hàng không nằm trong sơ đồ ghế của suất chiếu");
  }

  return { cinema, room, value: { cinemaId: cinema.id, cinemaName: cinema.name, room: room.name, date, time: formatTime(startMin), format, price, vipPrice, rows, seatsPerRow, vipRows, hasCoupleRow, ...(couplePrice !== undefined ? { couplePrice } : {}) }, startMin };
}

export function assertNotInPast(value) {
  const start = showtimeStart(value);
  if (start && start <= new Date()) throw new ApiError(400, "Không thể tạo/chuyển suất chiếu về thời điểm đã qua");
}

/** Chặn 2 suất chồng giờ trong cùng phòng, cùng ngày (so sánh theo ngày đã chuẩn hoá). */
export async function assertNoOverlap({ cinemaId, room, date, startMin, duration, excludeShowtimeId = null }) {
  const endMin = startMin + (Number(duration) || 120);
  const movies = await Movie.find({ showtimes: { $elemMatch: { cinemaId, room } } })
    .select("title duration showtimes")
    .lean();

  for (const m of movies) {
    const mDur = Number(m.duration) || 120;
    for (const st of m.showtimes || []) {
      if (st.cinemaId !== cinemaId || st.room !== room) continue;
      if (excludeShowtimeId && String(st._id) === String(excludeShowtimeId)) continue;
      if (normalizeDate(st.date) !== date) continue;
      const s1 = parseTimeMin(st.time);
      if (s1 === null) continue;
      if (startMin < s1 + mDur && s1 < endMin) {
        throw new ApiError(409, `Không thể tạo hai suất chồng giờ trong cùng phòng ${room}! Đã có phim "${m.title}" chiếu lúc ${st.time} ngày ${st.date}.`);
      }
    }
  }
}
