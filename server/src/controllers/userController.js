import User from "../models/User.js";
import Movie from "../models/Movie.js";
import { canonicalizeFavorites, migrateLegacyFavorites, isObjectIdString } from "../utils/favorites.js";
import Review from "../models/Review.js";
import Order from "../models/Order.js";
import Transaction from "../models/Transaction.js";
import SupportTicket from "../models/SupportTicket.js";
import { verifyResetCodeHash } from "./authController.js";
import { getActiveReviewFilter } from "./reviewController.js";
import { ApiError, asyncHandler, escapeRegex, ok } from "../utils/helpers.js";

const MAX_RESET_ATTEMPTS = 5;
const ALLOWED_TX_TYPES = new Set(["TOPUP", "PAYMENT", "REFUND"]);
const ALLOWED_ORDER_STATUSES = new Set(["HOLDING", "PENDING_PAYMENT", "PAID", "CANCELLED", "EXPIRED"]);
const ALLOWED_SUPPORT_CATEGORIES = new Set(["dat-ve-nhom", "tai-khoan", "nap-tien", "hoan-tien", "hoan-ve", "khac"]);
const ALLOWED_SUPPORT_STATUSES = new Set(["unread", "processing", "resolved"]);

const isSafeUrl = (u) => {
  if (typeof u !== "string") return false;
  const s = u.trim();
  return s === "" || s.startsWith("/") || /^https?:\/\//i.test(s);
};

const pageOf = (req, def = 20) => {
  const page = Math.max(parseInt(req.query.page) || 1, 1);
  const limit = Math.min(Math.max(parseInt(req.query.limit) || def, 1), 100);
  return { page, limit, skip: (page - 1) * limit };
};
const pagination = (page, limit, total) => ({ pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } });

/* ===================== NGƯỜI DÙNG ===================== */

// Nạp tiền vào ví (chỉ bật ở môi trường demo có ALLOW_DEMO_TOPUP=true; production phải đi qua webhook cổng thanh toán)
export const topup = asyncHandler(async (req, res) => {
  const allowDemoTopup = process.env.NODE_ENV !== "production" && process.env.ALLOW_DEMO_TOPUP === "true";
  if (!allowDemoTopup) {
    throw new ApiError(403, "Chức năng nạp tiền trực tiếp đã bị khoá. Vui lòng nạp qua cổng thanh toán được xác thực");
  }
  const amount = Number(req.body.amount);
  const method = ["BANK", "MOMO", "VNPAY", "CARD"].includes(req.body.method) ? req.body.method : "BANK";
  if (!Number.isInteger(amount) || amount < 10000 || amount > 10000000) {
    throw new ApiError(400, "Số tiền nạp phải từ 10.000đ đến 10.000.000đ");
  }
  const user = await User.findByIdAndUpdate(req.user._id, { $inc: { balance: amount } }, { new: true });
  const tx = await Transaction.create({
    user: user._id, type: "TOPUP", amount, method, balanceAfter: user.balance, note: "Nạp tiền vào ví (demo)",
  });
  ok(res, { balance: user.balance, transaction: tx }, {}, 201);
});

export const myTransactions = asyncHandler(async (req, res) => {
  const { page, limit, skip } = pageOf(req, 20);
  const filter = { user: req.user._id };
  const [data, total] = await Promise.all([
    Transaction.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    Transaction.countDocuments(filter),
  ]);
  ok(res, data, pagination(page, limit, total));
});

// Lịch sử đánh giá của tôi
export const myReviews = asyncHandler(async (req, res) => {
  const data = await Review.find(getActiveReviewFilter({ user: req.user._id })).sort({ updatedAt: -1 }).populate("movie", "title poster").lean();
  ok(res, data.map((r) => ({ ...r, id: String(r._id), movieTitle: r.movie?.title || "(phim đã bị xoá)", poster: r.movie?.poster, movieId: r.movie?._id })));
});

export const myFavorites = asyncHandler(async (req, res) => {
  const user = await User.findById(req.user._id);
  if (await canonicalizeFavorites(user)) await user.save();

  const ids = user.favorites.map((f) => f.movieId).filter(isObjectIdString);
  const [movies, counts] = await Promise.all([
    Movie.find({ _id: { $in: ids } }).select("title poster legacyId").lean(),
    User.aggregate([
      { $unwind: "$favorites" },
      { $group: { _id: "$favorites.movieId", count: { $sum: 1 } } },
    ]),
  ]);
  const movieMap = new Map(movies.map((m) => [String(m._id), m]));
  const countMap = new Map(counts.map((c) => [String(c._id), c.count]));
  ok(
    res,
    user.favorites.map((f) => {
      const m = movieMap.get(f.movieId); // tên / poster luôn lấy bản mới nhất từ phim
      return {
        movieId: f.movieId,
        id: f.movieId,
        movieLegacyId: m?.legacyId,
        title: m?.title || f.title,
        poster: m?.poster || f.poster,
        addedAt: f.addedAt,
        likesCount: countMap.get(String(f.movieId)) || 1,
      };
    })
  );
});

export const updateProfile = asyncHandler(async (req, res) => {
  const newName = typeof req.body.name === "string" ? req.body.name.trim() : "";
  if (!newName || newName.length > 100) throw new ApiError(400, "Họ tên không hợp lệ (1–100 ký tự)");
  const patch = { name: newName };
  if (typeof req.body.phone === "string") patch.phone = req.body.phone.trim().slice(0, 20);
  if (typeof req.body.bankName === "string") patch.bankName = req.body.bankName.trim().slice(0, 100);
  if (typeof req.body.bankAccount === "string") patch.bankAccount = req.body.bankAccount.trim().slice(0, 50);
  const user = await User.findByIdAndUpdate(req.user._id, { $set: patch }, { new: true, runValidators: true });
  ok(res, { user, message: "Đã cập nhật thông tin tài khoản" });
});

export const changePassword = asyncHandler(async (req, res) => {
  const newPassword = typeof req.body.newPassword === "string" ? req.body.newPassword : "";
  if (newPassword.length < 8 || newPassword.length > 128) {
    throw new ApiError(400, "Mật khẩu mới phải từ 8 đến 128 ký tự");
  }
  const user = await User.findById(req.user._id).select("+password +resetCode +resetCodeExpiresAt +resetCodeAttempts");
  if (!user) throw new ApiError(404, "Không tìm thấy tài khoản");

  if (req.body.mode === "code") {
    if (user.role === "ADMIN") {
      throw new ApiError(403, "Tài khoản quản trị viên phải nhập mật khẩu cũ để đổi mật khẩu");
    }
    const code = typeof req.body.code === "string" ? req.body.code.trim() : "";
    if (!user.resetCode || !user.resetCodeExpiresAt || Date.now() > user.resetCodeExpiresAt.getTime()) {
      throw new ApiError(400, "Mã xác nhận email không chính xác hoặc đã hết hạn");
    }
    if ((user.resetCodeAttempts || 0) >= MAX_RESET_ATTEMPTS) {
      await User.updateOne(
        { _id: user._id },
        { $unset: { resetCode: 1, resetCodeExpiresAt: 1 }, $set: { resetCodeAttempts: 0 } }
      );
      throw new ApiError(429, "Bạn đã nhập sai mã quá số lần cho phép. Vui lòng yêu cầu mã mới");
    }
    if (!verifyResetCodeHash(user.email, code, user.resetCode)) {
      const nextAttempts = (user.resetCodeAttempts || 0) + 1;
      if (nextAttempts >= MAX_RESET_ATTEMPTS) {
        await User.updateOne(
          { _id: user._id },
          { $unset: { resetCode: 1, resetCodeExpiresAt: 1 }, $set: { resetCodeAttempts: 0 } }
        );
        throw new ApiError(429, "Bạn đã nhập sai mã quá số lần cho phép. Vui lòng yêu cầu mã mới");
      }
      await User.updateOne({ _id: user._id }, { $inc: { resetCodeAttempts: 1 } });
      throw new ApiError(400, "Mã xác nhận email không chính xác");
    }
    user.resetCode = undefined;
    user.resetCodeExpiresAt = undefined;
    user.resetCodeAttempts = 0;
  } else {
    const oldPassword = typeof req.body.oldPassword === "string" ? req.body.oldPassword : "";
    if (!oldPassword || !(await user.comparePassword(oldPassword))) {
      throw new ApiError(400, "Mật khẩu cũ không chính xác");
    }
  }
  user.password = newPassword;
  await user.save();
  ok(res, { message: "Đổi mật khẩu thành công!" });
});

export const createSupportTicket = asyncHandler(async (req, res) => {
  const rawCategory = typeof req.body.category === "string" ? req.body.category.trim() : "khac";
  const category = ALLOWED_SUPPORT_CATEGORIES.has(rawCategory) ? rawCategory : "khac";
  const categoryLabel = typeof req.body.categoryLabel === "string" ? req.body.categoryLabel.trim().slice(0, 120) : "Khác";
  const customIssue = typeof req.body.customIssue === "string" ? req.body.customIssue.trim().slice(0, 150) : "";
  const detail = typeof req.body.detail === "string" ? req.body.detail.trim() : "";
  const email = typeof req.body.email === "string" ? req.body.email.trim().toLowerCase().slice(0, 254) : "";
  const phone = typeof req.body.phone === "string" ? req.body.phone.trim().slice(0, 20) : "";

  if (!detail) throw new ApiError(400, "Vui lòng nhập thông tin chi tiết vấn đề cần hỗ trợ");
  if (detail.length > 2000) throw new ApiError(400, "Nội dung chi tiết tối đa 2000 ký tự");
  if (!email || !/^\S+@\S+\.\S+$/.test(email)) throw new ApiError(400, "Vui lòng nhập email hợp lệ");
  if (!phone) throw new ApiError(400, "Vui lòng nhập số điện thoại liên hệ");
  if (category === "khac" && !customIssue) throw new ApiError(400, "Vui lòng nhập tên vấn đề cần hỗ trợ");

  const doc = await SupportTicket.create({
    category,
    categoryLabel: category === "khac" ? `Khác: ${customIssue}` : categoryLabel,
    customIssue,
    detail,
    email,
    phone,
  });
  ok(res, { ...doc.toObject(), id: String(doc._id) }, {}, 201);
});

// :movieId nhận ObjectId của phim (chuẩn) hoặc id số cũ; luôn lưu ObjectId, tên và poster lấy từ DB
export const toggleFavorite = asyncHandler(async (req, res) => {
  const param = String(req.params.movieId || "").trim().slice(0, 64);
  if (!param) throw new ApiError(400, "Thiếu mã phim");
  const user = await User.findById(req.user._id);
  await canonicalizeFavorites(user);

  let movieId;
  let movie = null;
  if (user.favorites.some((f) => f.movieId === param)) {
    movieId = param; // đang yêu thích đúng mã này: cho bỏ thích, kể cả khi phim đã bị xoá khỏi DB
  } else {
    if (isObjectIdString(param)) movie = await Movie.findById(param).select("title poster");
    else if (/^\d+$/.test(param)) movie = await Movie.findOne({ legacyId: Number(param) }).select("title poster");
    if (!movie) throw new ApiError(404, "Không tìm thấy phim");
    movieId = String(movie._id);
  }

  const has = user.favorites.some((f) => f.movieId === movieId);
  user.favorites = has
    ? user.favorites.filter((f) => f.movieId !== movieId)
    : [...user.favorites, { movieId, title: movie.title, poster: movie.poster }];
  await user.save();
  ok(res, { favorite: !has, total: user.favorites.length, movieId });
});

/* ===================== ADMIN ===================== */

export const adminListUsers = asyncHandler(async (req, res) => {
  const { page, limit, skip } = pageOf(req, 20);
  const filter = {};
  if (req.query.verified === "true") filter.isVerified = true;
  if (req.query.verified === "false") filter.isVerified = false;
  if (req.query.locked === "true") filter.isLocked = true;
  if (req.query.search) {
    const rx = new RegExp(escapeRegex(req.query.search.trim()), "i");
    filter.$or = [{ name: rx }, { email: rx }, { phone: rx }];
  }
  const [data, total] = await Promise.all([
    User.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    User.countDocuments(filter),
  ]);
  ok(res, data.map((u) => { delete u.password; return { ...u, id: String(u._id), favoriteCount: (u.favorites || []).length }; }), pagination(page, limit, total));
});

// Xác thực / khoá tài khoản, đổi vai trò
export const adminUpdateUser = asyncHandler(async (req, res) => {
  const patch = {};
  for (const k of ["isVerified", "isLocked"]) if (typeof req.body[k] === "boolean") patch[k] = req.body[k];
  if (["ADMIN", "USER"].includes(req.body.role)) patch.role = req.body.role;
  if (String(req.params.id) === String(req.user._id) && (patch.isLocked || patch.role === "USER")) {
    throw new ApiError(400, "Không thể tự khoá hoặc hạ quyền chính mình");
  }
  const user = await User.findByIdAndUpdate(req.params.id, patch, { new: true });
  if (!user) throw new ApiError(404, "Không tìm thấy tài khoản");
  ok(res, user);
});

export const adminTransactions = asyncHandler(async (req, res) => {
  const { page, limit, skip } = pageOf(req, 20);
  const filter = {};
  if (typeof req.query.type === "string" && req.query.type.trim()) {
    const t = req.query.type.trim().toUpperCase();
    if (!ALLOWED_TX_TYPES.has(t)) throw new ApiError(400, "Loại giao dịch không hợp lệ");
    filter.type = t;
  }
  const [data, total, sum] = await Promise.all([
    Transaction.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).populate("user", "name email").lean(),
    Transaction.countDocuments(filter),
    Transaction.aggregate([{ $match: { ...filter, status: "SUCCESS" } }, { $group: { _id: null, total: { $sum: "$amount" } } }]),
  ]);
  ok(res, data, { ...pagination(page, limit, total), totalAmount: sum[0]?.total || 0 });
});

// Lịch sử mua vé của toàn hệ thống
export const adminOrders = asyncHandler(async (req, res) => {
  const { page, limit, skip } = pageOf(req, 20);
  const filter = {};
  if (typeof req.query.status === "string" && req.query.status.trim()) {
    const s = req.query.status.trim().toUpperCase();
    if (!ALLOWED_ORDER_STATUSES.has(s)) throw new ApiError(400, "Trạng thái đơn hàng không hợp lệ");
    filter.status = s;
  }
  const [data, total] = await Promise.all([
    Order.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).populate("user", "name email").lean(),
    Order.countDocuments(filter),
  ]);
  ok(res, data.map((o) => ({
    id: String(o._id),
    code: o.orderCode ? `PTIT-${o.orderCode}` : String(o._id),
    customer: o.user?.name || o.customer?.name || "Khách vãng lai",
    email: o.user?.email || o.customer?.email || "",
    movieTitle: o.showtime?.movieTitle || "",
    showtime: [o.showtime?.time, o.showtime?.date, o.showtime?.cinemaName, o.showtime?.room].filter(Boolean).join(" · "),
    seats: (o.seats || []).map((s) => s.seat),
    total: o.total, status: o.status, paymentMethod: o.paymentMethod, createdAt: o.createdAt,
  })), pagination(page, limit, total));
});

// Lịch sử đánh giá của toàn hệ thống
export const adminReviews = asyncHandler(async (req, res) => {
  const { page, limit, skip } = pageOf(req, 20);
  const [data, total] = await Promise.all([
    Review.find().sort({ createdAt: -1 }).skip(skip).limit(limit).populate("movie", "title").lean(),
    Review.countDocuments(),
  ]);
  ok(res, data.map((r) => ({ id: String(r._id), movieTitle: r.movie?.title || "(phim đã xoá)", userName: r.userName, rating: r.rating, comment: r.comment, likes: r.likes, createdAt: r.createdAt })), pagination(page, limit, total));
});

// Danh sách yêu thích: phim nào được yêu thích nhiều nhất & ai yêu thích
export const adminFavorites = asyncHandler(async (_req, res) => {
  await migrateLegacyFavorites();
  const data = await User.aggregate([
    { $unwind: "$favorites" },
    { $group: { _id: "$favorites.movieId", title: { $first: "$favorites.title" }, poster: { $first: "$favorites.poster" }, count: { $sum: 1 }, users: { $push: "$name" } } },
    { $sort: { count: -1 } },
    { $project: { _id: 0, movieId: "$_id", title: 1, poster: 1, count: 1, users: { $slice: ["$users", 10] } } },
  ]);
  const movies = await Movie.find({ _id: { $in: data.map((d) => d.movieId).filter(isObjectIdString) } })
    .select("title poster")
    .lean();
  const movieMap = new Map(movies.map((m) => [String(m._id), m]));
  ok(res, data.map((d) => {
    const m = movieMap.get(String(d.movieId));
    return m ? { ...d, title: m.title, poster: m.poster } : d;
  }));
});

export const adminUserHistory = asyncHandler(async (req, res) => {
  const user = await User.findById(req.params.id).lean();
  if (!user) throw new ApiError(404, "Không tìm thấy tài khoản");
  delete user.password;
  const bankName = user.bankName || "MB Bank (Quân Đội)";
  const bankAccount = user.bankAccount || "0987654321";

  const [orders, transactions, reviews] = await Promise.all([
    Order.find({ user: user._id }).sort({ createdAt: -1 }).lean(),
    Transaction.find({ user: user._id }).sort({ createdAt: -1 }).lean(),
    Review.find({ user: user._id, deletedAt: null }).sort({ createdAt: -1 }).populate("movie", "title").lean(),
  ]);

  ok(res, {
    user: { ...user, id: String(user._id), bankName, bankAccount },
    orders: orders.map((o) => ({
      id: String(o._id),
      code: o.orderCode ? `PTIT-${o.orderCode}` : String(o._id),
      movieTitle: o.showtime?.movieTitle || "",
      showtime: [o.showtime?.time, o.showtime?.date, o.showtime?.cinemaName, o.showtime?.room].filter(Boolean).join(" · "),
      seats: (o.seats || []).map((s) => s.seat || s),
      seatsTotal: o.ticketTotal || 0,
      comboTotal: o.comboTotal || 0,
      total: o.total || 0,
      status: o.status,
      paymentMethod: o.paymentMethod || "VIETQR",
      bankName,
      bankAccount,
      createdAt: o.createdAt,
    })),
    transactions: transactions.map((t) => ({
      ...t,
      id: String(t._id),
      bankName,
      bankAccount,
    })),
    reviews: reviews.map((r) => ({
      id: String(r._id),
      movieId: r.movie?._id,
      movieTitle: r.movie?.title || "(phim đã xoá)",
      rating: r.rating,
      comment: r.comment,
      createdAt: r.createdAt,
    })),
  });
});

export const adminRevenue = asyncHandler(async (_req, res) => {
  const [paidOrders, topupTxs, revenueByMovie, revenueByDay] = await Promise.all([
    Order.find({ status: "PAID" }).sort({ createdAt: -1 }).populate("user", "name email").lean(),
    Transaction.find({ type: "TOPUP", status: "SUCCESS" }).lean(),
    Order.aggregate([
      { $match: { status: "PAID" } },
      {
        $group: {
          _id: "$showtime.movieTitle",
          movieTitle: { $first: "$showtime.movieTitle" },
          orders: { $sum: 1 },
          tickets: { $sum: { $size: "$seats" } },
          ticketRevenue: { $sum: "$ticketTotal" },
          comboRevenue: { $sum: "$comboTotal" },
          totalRevenue: { $sum: "$total" },
        },
      },
      { $sort: { totalRevenue: -1 } },
      { $project: { _id: 0, movieTitle: 1, orders: 1, tickets: 1, ticketRevenue: 1, comboRevenue: 1, totalRevenue: 1 } },
    ]),
    Order.aggregate([
      { $match: { status: "PAID" } },
      {
        $group: {
          _id: { $dateToString: { format: "%Y-%m-%d", date: { $ifNull: ["$paidAt", "$createdAt"] }, timezone: "Asia/Ho_Chi_Minh" } },
          orders: { $sum: 1 },
          tickets: { $sum: { $size: "$seats" } },
          ticketRevenue: { $sum: "$ticketTotal" },
          comboRevenue: { $sum: "$comboTotal" },
          totalRevenue: { $sum: "$total" },
        },
      },
      { $sort: { _id: -1 } },
      { $project: { _id: 0, date: "$_id", orders: 1, tickets: 1, ticketRevenue: 1, comboRevenue: 1, totalRevenue: 1 } },
    ]),
  ]);

  let directTicketRevenue = 0;
  let directComboRevenue = 0;
  let walletSpentTotal = 0;
  let walletTicketSpent = 0;
  let walletComboSpent = 0;
  let totalTicketSalesAll = 0;
  let totalComboSalesAll = 0;

  paidOrders.forEach((o) => {
    const seatAmt = Number(o.ticketTotal || o.total || 0);
    const comboAmt = Number(o.comboTotal || 0);
    const orderTotal = Number(o.total || seatAmt + comboAmt);

    totalTicketSalesAll += seatAmt;
    totalComboSalesAll += comboAmt;

    if (o.paymentMethod === "WALLET") {
      walletSpentTotal += orderTotal;
      walletTicketSpent += seatAmt;
      walletComboSpent += comboAmt;
    } else {
      directTicketRevenue += seatAmt;
      directComboRevenue += comboAmt;
    }
  });

  const totalTopupRevenue = topupTxs.reduce((s, t) => s + Number(t.amount || 0), 0);
  const totalRevenue = directTicketRevenue + directComboRevenue + totalTopupRevenue;

  ok(res, {
    totalRevenue,
    directTicketRevenue,
    directComboRevenue,
    totalTopupRevenue,
    walletSpentTotal,
    walletTicketSpent,
    walletComboSpent,
    totalTicketSalesAll,
    totalComboSalesAll,
    paidOrdersCount: paidOrders.length,
    topupCount: topupTxs.length,
    revenueByMovie,
    revenueByDay,
    orders: paidOrders.map((o) => ({
      id: String(o._id),
      code: o.orderCode ? `PTIT-${o.orderCode}` : String(o._id),
      customer: o.user?.name || o.customer?.name || "Khách vãng lai",
      movieTitle: o.showtime?.movieTitle || "",
      seatsTotal: Number(o.ticketTotal || 0),
      comboTotal: Number(o.comboTotal || 0),
      total: Number(o.total || 0),
      paidMethod: o.paymentMethod || "VIETQR",
      createdAt: o.createdAt,
    })),
  });
});

export const adminListSupport = asyncHandler(async (_req, res) => {
  const list = await SupportTicket.find().sort({ createdAt: -1 }).lean();
  ok(res, list.map((x) => ({ ...x, id: String(x._id), createdAt: new Date(x.createdAt).getTime() })));
});

export const adminUpdateSupport = asyncHandler(async (req, res) => {
  const patch = {};
  if (typeof req.body.isMarked === "boolean") patch.isMarked = req.body.isMarked;
  if (typeof req.body.status === "string" && ALLOWED_SUPPORT_STATUSES.has(req.body.status)) {
    patch.status = req.body.status;
  }
  if (typeof req.body.category === "string" && ALLOWED_SUPPORT_CATEGORIES.has(req.body.category)) {
    patch.category = req.body.category;
  }
  if (typeof req.body.categoryLabel === "string") {
    patch.categoryLabel = req.body.categoryLabel.trim().slice(0, 120);
  }
  if (typeof req.body.adminNote === "string") {
    patch.adminNote = req.body.adminNote.trim().slice(0, 1000);
  }
  const doc = await SupportTicket.findByIdAndUpdate(req.params.id, { $set: patch }, { new: true, runValidators: true }).lean();
  if (!doc) throw new ApiError(404, "Không tìm thấy thư hỗ trợ");
  ok(res, { ...doc, id: String(doc._id) });
});

export const adminDeleteSupport = asyncHandler(async (req, res) => {
  await SupportTicket.findByIdAndDelete(req.params.id);
  ok(res, { deleted: true });
});
