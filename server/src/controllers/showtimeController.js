import mongoose from "mongoose";
import Movie from "../models/Movie.js";
import { CINEMAS } from "../config/cinemas.js";
import { getRoomConfig } from "../data/cinemasData.js";
import { ApiError, asyncHandler, escapeRegex, ok, showtimeStart } from "../utils/helpers.js";
import { buildSeatMap, findShowtime, getTakenSeats, cinemaName } from "../utils/seats.js";

const MAX_DAYS_AHEAD = 30;

// Chuẩn hoá ngày về YYYY-MM-DD (frontend gửi DD-MM-YYYY hoặc YYYY-MM-DD)
function normalizeDate(raw) {
  const v = String(raw || "").trim();
  const dmy = v.match(/^(\d{2})-(\d{2})-(\d{4})$/);
  if (dmy) return `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  return null;
}

// Giá do server quyết định theo khung giờ, không tin giá từ client
function priceByTime(time) {
  const h = Number(time.split(":")[0]);
  if (h < 12) return 70000;
  if (h < 17) return 80000;
  return 95000;
}

/**
 * POST /api/showtimes/resolve
 * Frontend gửi thông tin suất chiếu người dùng đã chọn (phim, rạp, ngày, giờ, định dạng, phòng),
 * backend tìm suất tương ứng trong Mongo (hoặc tạo mới nếu chưa có) và trả về _id thật (ObjectId)
 * để dùng cho /showtimes/:id/seats và /bookings/hold.
 */
export const resolveShowtime = asyncHandler(async (req, res) => {
  const { movieId, movieTitle, cinemaId, date, time, format = "2D", roomId, roomName } = req.body || {};
  if ((!movieId && !movieTitle) || !cinemaId || !date || !time) throw new ApiError(400, "Thiếu thông tin suất chiếu");

  const isoDate = normalizeDate(date);
  if (!isoDate) throw new ApiError(400, "Ngày chiếu không hợp lệ");
  if (!/^\d{1,2}:\d{2}$/.test(String(time))) throw new ApiError(400, "Giờ chiếu không hợp lệ (HH:mm)");
  const hhmm = String(time).padStart(5, "0");
  const fmt = String(format).toUpperCase();
  if (!["2D", "3D", "IMAX"].includes(fmt)) throw new ApiError(400, "Định dạng chiếu không hợp lệ");
  if (!CINEMAS.some((c) => c.id === cinemaId)) throw new ApiError(400, "Rạp không tồn tại");

  const start = showtimeStart({ date: isoDate, time: hhmm });
  if (!start) throw new ApiError(400, "Ngày giờ chiếu không hợp lệ");
  if (start <= new Date()) throw new ApiError(400, "Suất chiếu này đã bắt đầu hoặc đã kết thúc");
  if (start.getTime() - Date.now() > MAX_DAYS_AHEAD * 86400e3) throw new ApiError(400, `Chỉ mở đặt vé trong ${MAX_DAYS_AHEAD} ngày tới`);

  const movie = mongoose.isValidObjectId(movieId)
    ? await Movie.findById(movieId)
    : await Movie.findOne({ title: new RegExp(`^${escapeRegex(String(movieTitle || "").trim())}$`, "i") });
  if (!movie) throw new ApiError(404, "Không tìm thấy phim trong cơ sở dữ liệu (đã chạy npm run seed chưa?)");
  if (movie.status !== "now") throw new ApiError(400, "Phim này chưa mở bán vé");

  const room = String(roomName || roomId || "Phòng 01").trim().slice(0, 60);
  const sameSlot = (st) =>
    st.cinemaId === cinemaId && st.date === isoDate && st.time === hhmm &&
    st.format === fmt && st.room === room;

  let showtime = movie.showtimes.find(sameSlot);
  if (!showtime) {
    const cfg = getRoomConfig(cinemaId, roomId || roomName);
    const price = priceByTime(hhmm);
    movie.showtimes.push({
      cinemaId, room, date: isoDate, time: hhmm, format: fmt, price,
      vipPrice: Math.round((price * 1.25) / 1000) * 1000,
      ...(cfg
        ? {
            rows: Array.from({ length: cfg.rowCount }, (_, i) => String.fromCharCode(65 + i)),
            seatsPerRow: cfg.seatsPerRow,
            vipRows: cfg.vipRows,
          }
        : {}),
    });
    await movie.save();
    showtime = movie.showtimes.find(sameSlot);
  }
  ok(res, { showtimeId: String(showtime._id) });
});

export const getSeats = asyncHandler(async (req, res) => {
  const { movie, showtime } = await findShowtime(req.params.id);
  const taken = await getTakenSeats(showtime._id);
  const seats = buildSeatMap(showtime).map((s) => {
    const lock = taken.get(s.seat);
    const typeMap = { standard: "NORMAL", vip: "VIP", couple: "COUPLE" };
    return {
      ...s,
      id: s.seat,
      type: typeMap[s.type] || String(s.type).toUpperCase(),
      status: !lock ? "available" : lock.status === "SOLD" ? "sold" : "holding",
    };
  });
  ok(res, {
    showtime: {
      id: showtime._id,
      movieId: movie._id,
      movieTitle: movie.title,
      poster: movie.poster,
      cinemaId: showtime.cinemaId,
      cinemaName: cinemaName(showtime.cinemaId),
      room: showtime.room,
      date: showtime.date,
      time: showtime.time,
      format: showtime.format,
      rows: showtime.rows,
      seatsPerRow: showtime.seatsPerRow,
    },
    seats,
    summary: {
      total: seats.length,
      available: seats.filter((s) => s.status === "available").length,
      sold: seats.filter((s) => s.status === "sold").length,
      holding: seats.filter((s) => s.status === "holding").length,
    },
  });
});
