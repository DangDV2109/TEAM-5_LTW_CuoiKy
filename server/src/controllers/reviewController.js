import mongoose from "mongoose";
import Movie from "../models/Movie.js";
import Review, {
  REVIEW_ACTIVE_DURATION_MS,
  REVIEW_RETENTION_AFTER_REMOVE_MS,
} from "../models/Review.js";
import { ApiError, asyncHandler, ok } from "../utils/helpers.js";

/**
 * Bộ lọc chỉ lấy các đánh giá đang hoạt động trên UI (chưa bị xóa và chưa hết hạn 7 ngày)
 */
export function getActiveReviewFilter(extraFilter = {}, now = new Date()) {
  const expireCutoff = new Date(now.getTime() - REVIEW_ACTIVE_DURATION_MS);
  return {
    ...extraFilter,
    deletedAt: null,
    expiredAt: null,
    createdAt: { $gt: expireCutoff },
  };
}

/**
 * Quét định kỳ trên Backend:
 * 1. Đánh dấu hết hạn (expiredAt) cho những bình luận đã qua 7 ngày kể từ lúc tạo,
 *    đặt lịch xóa tự động sau 7 ngày tiếp theo (purgeAt = expiredAt + 7 ngày).
 * 2. Tự động xóa vĩnh viễn mọi dữ liệu của những bình luận đã bị xóa quá 7 ngày
 *    (now - deletedAt >= 7 ngày) hoặc đã hết hạn quá 7 ngày (now - expiredAt >= 7 ngày).
 */
export async function sweepExpiredAndDeletedReviews(now = new Date()) {
  const nowMs = now.getTime();
  const activeExpireCutoff = new Date(nowMs - REVIEW_ACTIVE_DURATION_MS);
  const hardPurgeCutoff = new Date(nowMs - REVIEW_RETENTION_AFTER_REMOVE_MS);
  const maxTotalLifetimeCutoff = new Date(
    nowMs - (REVIEW_ACTIVE_DURATION_MS + REVIEW_RETENTION_AFTER_REMOVE_MS)
  );

  // 1. Những bình luận đã quá hạn 7 ngày nhưng chưa được đánh dấu expiredAt -> đánh dấu expiredAt và giữ thêm 7 ngày
  const newlyExpired = await Review.find({
    deletedAt: null,
    expiredAt: null,
    createdAt: { $lte: activeExpireCutoff },
  }).select("_id movie createdAt");

  const affectedMovies = new Set();

  for (const rev of newlyExpired) {
    const expDate = new Date(rev.createdAt.getTime() + REVIEW_ACTIVE_DURATION_MS);
    const purgeDate = new Date(expDate.getTime() + REVIEW_RETENTION_AFTER_REMOVE_MS);
    await Review.updateOne(
      { _id: rev._id },
      { $set: { expiredAt: expDate, purgeAt: purgeDate } }
    );
    if (rev.movie) affectedMovies.add(String(rev.movie));
  }

  // 2. Xóa vĩnh viễn mọi dữ liệu của bình luận sau 7 ngày kể từ lúc bị xóa hoặc 7 ngày kể từ lúc hết hạn
  const toPurge = await Review.find({
    $or: [
      { purgeAt: { $ne: null, $lte: now } },
      { deletedAt: { $ne: null, $lte: hardPurgeCutoff } },
      { expiredAt: { $ne: null, $lte: hardPurgeCutoff } },
      { createdAt: { $lte: maxTotalLifetimeCutoff } },
    ],
  }).select("_id movie");

  if (toPurge.length > 0) {
    toPurge.forEach((r) => {
      if (r.movie) affectedMovies.add(String(r.movie));
    });
    await Review.deleteMany({ _id: { $in: toPurge.map((r) => r._id) } });
  }

  for (const mId of affectedMovies) {
    await recalcMovieRating(mId);
  }

  return { markedExpired: newlyExpired.length, purged: toPurge.length };
}

export async function recalcMovieRating(movieId) {
  const activeFilter = getActiveReviewFilter({
    movie: new mongoose.Types.ObjectId(movieId),
  });
  const [agg] = await Review.aggregate([
    { $match: activeFilter },
    { $group: { _id: "$movie", avg: { $avg: "$rating" }, count: { $sum: 1 } } },
  ]);
  const rating = agg ? Math.round(agg.avg * 10) / 10 : 0;
  const ratingCount = agg ? agg.count : 0;
  await Movie.findByIdAndUpdate(movieId, { rating, ratingCount });
  return { rating, ratingCount };
}

const AVATAR_COLORS = ["#ED1C24", "#2563eb", "#16a34a", "#d97706", "#9333ea", "#0891b2"];
const colorFor = (name = "") => {
  let h = 0;
  for (const ch of String(name)) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
};

const sameId = (a, b) => a != null && b != null && String(a) === String(b);

function reactionOf(doc, uid) {
  if (!uid) return null;
  if ((doc.likedBy || []).some((x) => sameId(x, uid))) return "like";
  if ((doc.dislikedBy || []).some((x) => sameId(x, uid))) return "dislike";
  return null;
}

/** Chuyển một đánh giá (đã populate movie) thành "bài viết" đúng dạng mà trang Cộng đồng dùng. */
export function serializeReview(r, uid) {
  const populated = r.movie && r.movie.title !== undefined;
  const movieDbId = String(populated ? r.movie._id : r.movie);
  return {
    id: String(r._id),
    movieId: populated && r.movie.legacyId != null ? r.movie.legacyId : movieDbId,
    movieDbId,
    author: r.userName || "Thành viên PTIT Cine",
    avatarColor: colorFor(r.userName),
    rating: r.rating,
    content: r.comment || "",
    createdAt: new Date(r.createdAt).getTime(),
    likes: r.likes || 0,
    dislikes: r.dislikes || 0,
    userReaction: reactionOf(r, uid),
    isOwn: sameId(r.user, uid),
    replies: (r.replies || [])
      .filter((x) => !x.deletedAt)
      .map((x) => ({
        id: String(x._id),
        author: x.userName || "Khán giả PTIT",
        avatarColor: colorFor(x.userName),
        content: x.content,
        createdAt: new Date(x.createdAt).getTime(),
        likes: x.likes || 0,
        dislikes: x.dislikes || 0,
        userReaction: reactionOf(x, uid),
        isOwn: sameId(x.user, uid),
      })),
  };
}

// Bật / tắt / đổi like - dislike cho một đối tượng có likedBy, dislikedBy (đánh giá hoặc phản hồi)
function applyReaction(doc, uid, type) {
  const liked = doc.likedBy.some((x) => sameId(x, uid));
  const disliked = doc.dislikedBy.some((x) => sameId(x, uid));
  doc.likedBy = doc.likedBy.filter((x) => !sameId(x, uid));
  doc.dislikedBy = doc.dislikedBy.filter((x) => !sameId(x, uid));
  if (type === "like" && !liked) doc.likedBy.push(uid);
  if (type === "dislike" && !disliked) doc.dislikedBy.push(uid);
  doc.likes = doc.likedBy.length;
  doc.dislikes = doc.dislikedBy.length;
}

const loadPost = async (id, uid) => {
  const r = await Review.findById(id).populate("movie", "title legacyId").lean();
  return serializeReview(r, uid);
};

const findActiveReview = async (id) => {
  const review = await Review.findOne(getActiveReviewFilter({ _id: id }));
  if (!review) throw new ApiError(404, "Không tìm thấy đánh giá");
  return review;
};

// GET /api/reviews?movie=<id>&limit=100 : tất cả đánh giá còn hiển thị (dùng cho trang Cộng đồng)
export const listAllReviews = asyncHandler(async (req, res) => {
  await sweepExpiredAndDeletedReviews();
  const extra = {};
  if (req.query.movie) {
    if (!mongoose.isValidObjectId(req.query.movie)) throw new ApiError(400, "movie không hợp lệ");
    extra.movie = req.query.movie;
  }
  const limit = Math.min(Math.max(parseInt(req.query.limit) || 100, 1), 200);
  const data = await Review.find(getActiveReviewFilter(extra))
    .sort({ createdAt: -1 })
    .limit(limit)
    .populate("movie", "title legacyId")
    .lean();
  ok(res, data.map((r) => serializeReview(r, req.user?._id)));
});

// POST /api/reviews/:id/react  { type: "like" | "dislike" }
export const reactReview = asyncHandler(async (req, res) => {
  const type = req.body?.type;
  if (!["like", "dislike"].includes(type)) throw new ApiError(400, "type chỉ nhận like hoặc dislike");
  const review = await findActiveReview(req.params.id);
  applyReaction(review, req.user._id, type);
  await review.save();
  ok(res, await loadPost(review._id, req.user._id));
});

// POST /api/reviews/:id/replies  { content }
export const addReply = asyncHandler(async (req, res) => {
  const content = typeof req.body?.content === "string" ? req.body.content.trim().slice(0, 500) : "";
  if (!content) throw new ApiError(400, "Vui lòng nhập nội dung phản hồi");
  const review = await findActiveReview(req.params.id);
  if (review.replies.filter((x) => !x.deletedAt).length >= 200) throw new ApiError(400, "Đánh giá này đã đạt số phản hồi tối đa");
  review.replies.push({ user: req.user._id, userName: req.user.name, content });
  await review.save();
  ok(res, await loadPost(review._id, req.user._id), {}, 201);
});

// POST /api/reviews/:id/replies/:replyId/react  { type }
export const reactReply = asyncHandler(async (req, res) => {
  const type = req.body?.type;
  if (!["like", "dislike"].includes(type)) throw new ApiError(400, "type chỉ nhận like hoặc dislike");
  const review = await findActiveReview(req.params.id);
  const reply = review.replies.id(req.params.replyId);
  if (!reply || reply.deletedAt) throw new ApiError(404, "Không tìm thấy phản hồi");
  applyReaction(reply, req.user._id, type);
  await review.save();
  ok(res, await loadPost(review._id, req.user._id));
});

// DELETE /api/reviews/:id/replies/:replyId (xoá mềm; chỉ chủ phản hồi hoặc ADMIN)
export const deleteReply = asyncHandler(async (req, res) => {
  const review = await findActiveReview(req.params.id);
  const reply = review.replies.id(req.params.replyId);
  if (!reply || reply.deletedAt) throw new ApiError(404, "Không tìm thấy phản hồi");
  if (!sameId(reply.user, req.user._id) && req.user.role !== "ADMIN")
    throw new ApiError(403, "Bạn không có quyền xoá phản hồi này");
  reply.deletedAt = new Date();
  await review.save();
  ok(res, await loadPost(review._id, req.user._id));
});

export const listReviews = asyncHandler(async (req, res) => {
  await sweepExpiredAndDeletedReviews();
  if (!(await Movie.exists({ _id: req.params.id })))
    throw new ApiError(404, "Không tìm thấy phim");
  const page = Math.max(parseInt(req.query.page) || 1, 1);
  const limit = Math.min(Math.max(parseInt(req.query.limit) || 20, 1), 100);
  const filter = getActiveReviewFilter({ movie: req.params.id });
  const [data, total] = await Promise.all([
    Review.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .select("-likedBy -user")
      .lean(),
    Review.countDocuments(filter),
  ]);
  ok(res, data, {
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
  });
});

export const createReview = asyncHandler(async (req, res) => {
  await sweepExpiredAndDeletedReviews();
  const movieId = req.params.id;
  if (!(await Movie.exists({ _id: movieId })))
    throw new ApiError(404, "Không tìm thấy phim");
  const rating = Number(req.body.rating);
  if (!Number.isFinite(rating) || rating < 1 || rating > 10)
    throw new ApiError(400, "Điểm đánh giá phải từ 1 đến 10");

  const now = new Date();
  const expiredAt = null;
  // Khi mới tạo hoặc đăng lại: sau 7 ngày sẽ hết hạn hiển thị, và sau 7 ngày tiếp theo (tổng 14 ngày) sẽ tự xóa khỏi backend
  const purgeAt = new Date(
    now.getTime() + REVIEW_ACTIVE_DURATION_MS + REVIEW_RETENTION_AFTER_REMOVE_MS
  );

  const comment = typeof req.body.comment === "string" ? req.body.comment.trim().slice(0, 1000) : "";

  const review = await Review.findOneAndUpdate(
    { movie: movieId, user: req.user._id },
    {
      $set: {
        rating,
        comment,
        userName: req.user.name,
        createdAt: now,
        deletedAt: null,
        expiredAt,
        purgeAt,
      },
    },
    { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }
  );
  const summary = await recalcMovieRating(movieId);
  ok(res, { review, movie: summary }, {}, 201);
});

export const toggleLike = asyncHandler(async (req, res) => {
  const review = await Review.findOne(getActiveReviewFilter({ _id: req.params.id }));
  if (!review) throw new ApiError(404, "Không tìm thấy đánh giá");
  const uid = req.user._id;
  const liked = review.likedBy.some((id) => id.equals(uid));
  review.likedBy = liked
    ? review.likedBy.filter((id) => !id.equals(uid))
    : [...review.likedBy, uid];
  review.likes = review.likedBy.length;
  await review.save();
  ok(res, { likes: review.likes, liked: !liked });
});

export const deleteReview = asyncHandler(async (req, res) => {
  const review = await Review.findById(req.params.id);
  if (!review || review.deletedAt)
    throw new ApiError(404, "Không tìm thấy đánh giá");
  if (!review.user.equals(req.user._id) && req.user.role !== "ADMIN")
    throw new ApiError(403, "Bạn không có quyền xoá đánh giá này");

  // Xóa mềm: Bình luận vẫn tồn tại ở trong backend, sau 7 ngày kể từ lúc bị xóa backend sẽ tự động xóa mọi dữ liệu
  const deletedAt = new Date();
  const purgeAt = new Date(
    deletedAt.getTime() + REVIEW_RETENTION_AFTER_REMOVE_MS
  );
  review.deletedAt = deletedAt;
  review.purgeAt = purgeAt;
  await review.save();

  await recalcMovieRating(review.movie);
  ok(res, { deleted: true, deletedAt, purgeAt });
});
