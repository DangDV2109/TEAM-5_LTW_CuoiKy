import Movie from "../models/Movie.js";
import Review from "../models/Review.js";
import { getActiveReviewFilter, sweepExpiredAndDeletedReviews } from "./reviewController.js";
import { ApiError, asyncHandler, escapeRegex, ok } from "../utils/helpers.js";

const SORTS = {
  rating: { rating: -1, ratingCount: -1 },
  newest: { releaseDate: -1, createdAt: -1 },
  title: { title: 1 },
};

const ALLOWED_MOVIE_FIELDS = [
  "title", "originalTitle", "slug", "poster", "backdrop", "trailer", "description",
  "genres", "director", "cast", "duration", "releaseDate", "country", "language",
  "ageRating", "formats", "tags", "status", "cinemas", "showtimes", "rating",
  "screenings", "cinemaScreenings",
];
const URL_FIELDS = new Set(["poster", "backdrop", "trailer"]);

function pickMovieFields(body = {}) {
  const out = {};
  for (const key of ALLOWED_MOVIE_FIELDS) {
    if (body[key] === undefined) continue;
    if (URL_FIELDS.has(key)) {
      const u = typeof body[key] === "string" ? body[key].trim() : "";
      if (u && !u.startsWith("/") && !/^https?:\/\//i.test(u)) {
        throw new ApiError(400, `Đường dẫn ${key} không hợp lệ (chỉ chấp nhận http/https hoặc đường dẫn tương đối)`);
      }
      out[key] = u;
      continue;
    }
    out[key] = body[key];
  }
  return out;
}

export const listMovies = asyncHandler(async (req, res) => {
  const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
  const status = typeof req.query.status === "string" ? req.query.status.trim() : "";
  const genre = typeof req.query.genre === "string" ? req.query.genre.trim() : "";
  const tag = typeof req.query.tag === "string" ? req.query.tag.trim() : "";
  const cinema = typeof req.query.cinema === "string" ? req.query.cinema.trim() : "";
  const sort = typeof req.query.sort === "string" ? req.query.sort : "newest";
  const page = Math.max(parseInt(req.query.page) || 1, 1);
  const limit = Math.min(Math.max(parseInt(req.query.limit) || 12, 1), 100);

  const includeUnscheduled = req.query.includeUnscheduled === "true" && req.user?.role === "ADMIN";
  const filter = {};
  // Chỉ ADMIN mới được phép xem phim đã gỡ tag schedule
  if (!includeUnscheduled) {
    filter.tags = { $in: ["schedule", "#schedule"] };
  }
  if (status) {
    if (!["now", "coming"].includes(status)) throw new ApiError(400, "status chỉ nhận now hoặc coming");
    filter.status = status;
  }
  if (genre) filter.genres = genre;
  if (tag) {
    const cleanTag = tag.replace(/^#/, "");
    filter.tags = !includeUnscheduled
      ? { $all: [cleanTag, "schedule"] }
      : cleanTag;
  }
  if (cinema) filter.cinemas = cinema;
  if (search) {
    const rx = new RegExp(escapeRegex(search.slice(0, 100)), "i");
    filter.$or = [{ title: rx }, { originalTitle: rx }, { director: rx }, { cast: rx }];
  }

  const [data, total] = await Promise.all([
    Movie.find(filter)
      .select("-showtimes")
      .sort(SORTS[sort] || SORTS.newest)
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    Movie.countDocuments(filter),
  ]);

  ok(res, data, { pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } });
});

export const getMovie = asyncHandler(async (req, res) => {
  await sweepExpiredAndDeletedReviews();
  const movie = await Movie.findById(req.params.id).lean();
  if (!movie) throw new ApiError(404, "Không tìm thấy phim");
  const reviews = await Review.find(getActiveReviewFilter({ movie: movie._id }))
    .sort({ createdAt: -1 })
    .limit(50)
    .select("-likedBy -user")
    .lean();
  ok(res, { ...movie, reviews });
});

export const createMovie = asyncHandler(async (req, res) => {
  // legacyId: id số tăng dần để frontend giữ nguyên URL /phim/:id
  const last = await Movie.findOne({ legacyId: { $exists: true } }).sort({ legacyId: -1 }).select("legacyId").lean();
  const movie = await Movie.create({ ...pickMovieFields(req.body), legacyId: (last?.legacyId || 0) + 1 });
  ok(res, movie, {}, 201);
});

export const updateMovie = asyncHandler(async (req, res) => {
  const movie = await Movie.findByIdAndUpdate(
    req.params.id,
    { $set: pickMovieFields(req.body) },
    { new: true, runValidators: true }
  );
  if (!movie) throw new ApiError(404, "Không tìm thấy phim");
  ok(res, movie);
});

export const deleteMovie = asyncHandler(async (req, res) => {
  const movie = await Movie.findByIdAndDelete(req.params.id);
  if (!movie) throw new ApiError(404, "Không tìm thấy phim");
  await Review.deleteMany({ movie: movie._id });
  ok(res, { deleted: true });
});

const parseTimeMin = (t = "") => {
  const m = String(t).trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
};

// Thêm suất chiếu vào phim (chặn 2 suất chồng giờ trong cùng phòng chiếu & cùng ngày)
export const addShowtime = asyncHandler(async (req, res) => {
  const movie = await Movie.findById(req.params.id);
  if (!movie) throw new ApiError(404, "Không tìm thấy phim");

  const { cinemaId, room, date, time, format = "2D", price = 80000, vipPrice = 110000, rows, seatsPerRow, vipRows } = req.body;
  if (!cinemaId || !room || !date || !time) {
    throw new ApiError(400, "Vui lòng nhập đầy đủ rạp, phòng chiếu, ngày chiếu và giờ chiếu");
  }
  const startMin = parseTimeMin(time);
  if (startMin === null) throw new ApiError(400, "Giờ chiếu không hợp lệ (định dạng HH:mm)");
  const dur = Number(movie.duration) || 120;
  const endMin = startMin + dur;

  const sameRoomMovies = await Movie.find({
    "showtimes.cinemaId": cinemaId,
    "showtimes.room": room,
    "showtimes.date": date,
  })
    .select("title duration showtimes")
    .lean();

  for (const m of sameRoomMovies) {
    const mDur = Number(m.duration) || 120;
    for (const st of m.showtimes || []) {
      if (st.cinemaId === cinemaId && st.room === room && st.date === date) {
        const s1 = parseTimeMin(st.time);
        if (s1 === null) continue;
        const e1 = s1 + mDur;
        if (startMin < e1 && s1 < endMin) {
          throw new ApiError(
            409,
            `Không thể tạo hai suất chồng giờ trong cùng phòng ${room}! Đã có phim "${m.title}" chiếu lúc ${st.time} ngày ${date}.`
          );
        }
      }
    }
  }

  movie.showtimes.push({
    cinemaId,
    room,
    date,
    time,
    format,
    price: Number(price),
    vipPrice: Number(vipPrice),
    ...(Array.isArray(rows) && rows.length ? { rows } : {}),
    ...(seatsPerRow ? { seatsPerRow: Number(seatsPerRow) } : {}),
    ...(Array.isArray(vipRows) ? { vipRows } : {}),
  });
  await movie.save();
  ok(res, movie.showtimes[movie.showtimes.length - 1], {}, 201);
});
