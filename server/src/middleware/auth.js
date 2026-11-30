import jwt from "jsonwebtoken";
import User from "../models/User.js";
import { ApiError, asyncHandler } from "../utils/helpers.js";

const getToken = (req) => {
  const h = req.headers.authorization || "";
  return h.startsWith("Bearer ") ? h.slice(7) : null;
};

async function resolveUser(token) {
  const payload = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ["HS256"] });
  if (!payload || typeof payload.id !== "string") {
    throw new ApiError(401, "Token không hợp lệ");
  }
  const user = await User.findById(payload.id);
  if (!user) throw new ApiError(401, "Tài khoản không tồn tại");
  if (user.isLocked) {
    throw new ApiError(403, "Tài khoản đã bị khoá. Vui lòng liên hệ quản trị viên");
  }
  if (user.passwordChangedAt && typeof payload.iat === "number") {
    if (payload.iat * 1000 < user.passwordChangedAt.getTime()) {
      throw new ApiError(401, "Phiên đăng nhập đã hết hiệu lực do mật khẩu đã thay đổi. Vui lòng đăng nhập lại");
    }
  }
  return user;
}

export const protect = asyncHandler(async (req, _res, next) => {
  const token = getToken(req);
  if (!token) throw new ApiError(401, "Bạn chưa đăng nhập");
  try {
    req.user = await resolveUser(token);
  } catch (e) {
    if (e instanceof ApiError) throw e;
    throw new ApiError(401, "Token không hợp lệ hoặc đã hết hạn");
  }
  next();
});

export const optionalAuth = asyncHandler(async (req, _res, next) => {
  const token = getToken(req);
  if (token) {
    try {
      req.user = await resolveUser(token);
    } catch {

    }
  }
  next();
});

export const adminOnly = (req, _res, next) => {
  if (!req.user || req.user.role !== "ADMIN") {
    return next(new ApiError(403, "Chỉ quản trị viên mới có quyền thực hiện"));
  }
  next();
};
