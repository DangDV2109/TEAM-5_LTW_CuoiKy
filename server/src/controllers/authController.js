import crypto from "crypto";
import jwt from "jsonwebtoken";
import User from "../models/User.js";
import { ApiError, asyncHandler, ok } from "../utils/helpers.js";
import { isEmailConfigured, sendPasswordResetEmail } from "../utils/email.js";

const MAX_RESET_ATTEMPTS = 5;
const RESET_TTL_MS = 10 * 60 * 1000;

export function hashResetCode(email, code) {
  return crypto
    .createHmac("sha256", process.env.JWT_SECRET)
    .update(`${String(email).toLowerCase().trim()}:${String(code).trim()}`)
    .digest("hex");
}

export function verifyResetCodeHash(email, submittedCode, storedHash) {
  if (!storedHash || typeof submittedCode !== "string" || !submittedCode.trim()) return false;
  const computed = Buffer.from(hashResetCode(email, submittedCode), "hex");
  const expected = Buffer.from(String(storedHash), "hex");
  if (computed.length !== expected.length) return false;
  return crypto.timingSafeEqual(computed, expected);
}

const signToken = (user) =>
  jwt.sign({ id: String(user._id), role: user.role }, process.env.JWT_SECRET, {
    algorithm: "HS256",
    expiresIn: process.env.JWT_EXPIRES_IN || "7d",
  });

export const register = asyncHandler(async (req, res) => {
  const { name, email, password, phone } = req.body;
  if (typeof name !== "string" || typeof email !== "string" || typeof password !== "string") {
    throw new ApiError(400, "Vui lòng nhập đủ họ tên, email và mật khẩu hợp lệ");
  }
  const cleanName = name.trim();
  const cleanEmail = email.toLowerCase().trim();
  const cleanPhone = typeof phone === "string" ? phone.trim() : undefined;
  if (!cleanName || !cleanEmail || !password) {
    throw new ApiError(400, "Vui lòng nhập đủ họ tên, email và mật khẩu");
  }
  if (password.length < 8 || password.length > 128) {
    throw new ApiError(400, "Mật khẩu phải từ 8 đến 128 ký tự");
  }
  if (await User.findOne({ email: cleanEmail })) {
    throw new ApiError(409, "Email đã được sử dụng");
  }

  const user = await User.create({
    name: cleanName,
    email: cleanEmail,
    password,
    phone: cleanPhone,
    role: "USER",
  });
  ok(res, { token: signToken(user), user }, {}, 201);
});

export const login = asyncHandler(async (req, res) => {
  const { email, password } = req.body;
  if (typeof email !== "string" || typeof password !== "string" || !email.trim() || !password) {
    throw new ApiError(400, "Vui lòng nhập email và mật khẩu");
  }
  const user = await User.findOne({ email: email.toLowerCase().trim() }).select("+password");
  if (!user || !(await user.comparePassword(password))) {
    throw new ApiError(401, "Email hoặc mật khẩu không đúng");
  }
  if (user.isLocked) {
    throw new ApiError(403, "Tài khoản đã bị khoá. Vui lòng liên hệ quản trị viên");
  }
  ok(res, { token: signToken(user), user });
});

export const me = asyncHandler(async (req, res) => ok(res, req.user));

export const forgotPassword = asyncHandler(async (req, res) => {
  const email = typeof req.body.email === "string" ? req.body.email.toLowerCase().trim() : "";
  if (!email || !/^\S+@\S+\.\S+$/.test(email)) {
    throw new ApiError(400, "Vui lòng nhập địa chỉ email hợp lệ");
  }
  if (!isEmailConfigured()) {
    throw new ApiError(503, "Dịch vụ gửi email chưa được cấu hình. Vui lòng liên hệ quản trị viên để đặt lại mật khẩu");
  }

  const genericMessage =
    "Nếu email hợp lệ tồn tại trong hệ thống, mã xác nhận 6 chữ số đã được gửi tới hộp thư của bạn.";

  const user = await User.findOne({ email });
  // Không cho phép tự đặt lại mật khẩu tài khoản ADMIN hoặc tài khoản bị khoá qua OTP công khai
  if (!user || user.role === "ADMIN" || user.isLocked) {
    return ok(res, { message: genericMessage });
  }

  const code = String(crypto.randomInt(100000, 1000000));
  const codeHash = hashResetCode(email, code);
  const expiresAt = new Date(Date.now() + RESET_TTL_MS);

  await User.updateOne(
    { _id: user._id },
    { $set: { resetCode: codeHash, resetCodeExpiresAt: expiresAt, resetCodeAttempts: 0 } }
  );

  try {
    await sendPasswordResetEmail(email, code);
  } catch (err) {
    await User.updateOne(
      { _id: user._id },
      { $unset: { resetCode: 1, resetCodeExpiresAt: 1 }, $set: { resetCodeAttempts: 0 } }
    );
    console.error("[email] Gửi mã đặt lại mật khẩu thất bại:", err.message);
    throw new ApiError(502, "Không thể gửi email xác nhận lúc này, vui lòng thử lại sau");
  }

  ok(res, { message: genericMessage });
});

export const resetPassword = asyncHandler(async (req, res) => {
  const email = typeof req.body.email === "string" ? req.body.email.toLowerCase().trim() : "";
  const code = typeof req.body.code === "string" ? req.body.code.trim() : "";
  const newPassword = typeof req.body.newPassword === "string" ? req.body.newPassword : "";
  if (!email || !code) throw new ApiError(400, "Vui lòng nhập đầy đủ email và mã xác nhận");
  if (newPassword.length < 8 || newPassword.length > 128) {
    throw new ApiError(400, "Mật khẩu mới phải từ 8 đến 128 ký tự");
  }

  const user = await User.findOne({ email }).select("+password +resetCode +resetCodeExpiresAt +resetCodeAttempts");
  if (!user || user.role === "ADMIN" || user.isLocked) {
    throw new ApiError(400, "Mã xác nhận không chính xác hoặc đã hết hạn");
  }
  if (!user.resetCode || !user.resetCodeExpiresAt || Date.now() > user.resetCodeExpiresAt.getTime()) {
    throw new ApiError(400, "Mã xác nhận không chính xác hoặc đã hết hạn");
  }
  if ((user.resetCodeAttempts || 0) >= MAX_RESET_ATTEMPTS) {
    await User.updateOne(
      { _id: user._id },
      { $unset: { resetCode: 1, resetCodeExpiresAt: 1 }, $set: { resetCodeAttempts: 0 } }
    );
    throw new ApiError(429, "Bạn đã nhập sai quá số lần cho phép. Vui lòng yêu cầu mã mới");
  }

  if (!verifyResetCodeHash(email, code, user.resetCode)) {
    const nextAttempts = (user.resetCodeAttempts || 0) + 1;
    if (nextAttempts >= MAX_RESET_ATTEMPTS) {
      await User.updateOne(
        { _id: user._id },
        { $unset: { resetCode: 1, resetCodeExpiresAt: 1 }, $set: { resetCodeAttempts: 0 } }
      );
      throw new ApiError(429, "Bạn đã nhập sai quá số lần cho phép. Vui lòng yêu cầu mã mới");
    }
    await User.updateOne({ _id: user._id }, { $inc: { resetCodeAttempts: 1 } });
    throw new ApiError(400, "Mã xác nhận không chính xác");
  }

  user.password = newPassword;
  user.resetCode = undefined;
  user.resetCodeExpiresAt = undefined;
  user.resetCodeAttempts = 0;
  await user.save();

  ok(res, { message: "Đặt lại mật khẩu thành công!" });
});
