import mongoose from "mongoose";
import bcrypt from "bcryptjs";

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: [true, "Vui lòng nhập họ tên"], trim: true, maxlength: 100 },
    email: {
      type: String,
      required: [true, "Vui lòng nhập email"],
      unique: true,
      lowercase: true,
      trim: true,
      maxlength: 254,
      match: [/^\S+@\S+\.\S+$/, "Email không hợp lệ"],
    },
    password: {
      type: String,
      required: true,
      minlength: [8, "Mật khẩu tối thiểu 8 ký tự"],
      maxlength: [128, "Mật khẩu tối đa 128 ký tự"],
      select: false,
    },
    phone: { type: String, trim: true, maxlength: 20 },
    role: { type: String, enum: ["ADMIN", "USER"], default: "USER" },
    balance: { type: Number, default: 0, min: 0 },
    isVerified: { type: Boolean, default: false },
    isLocked: { type: Boolean, default: false },
    bankName: { type: String, default: "MB Bank (Quân Đội)", trim: true, maxlength: 100 },
    bankAccount: { type: String, default: "0987654321", trim: true, maxlength: 50 },
    passwordChangedAt: { type: Date },
    resetCode: { type: String, select: false },
    resetCodeExpiresAt: { type: Date, select: false },
    resetCodeAttempts: { type: Number, default: 0, select: false },
    // movieId: ObjectId (dạng chuỗi) của phim. Dữ liệu cũ lưu id số sẽ tự được đổi sang ObjectId (utils/favorites.js)
    favorites: [{ movieId: { type: String, required: true }, title: String, poster: String, addedAt: { type: Date, default: Date.now }, _id: false }],
  },
  { timestamps: true }
);

userSchema.pre("save", async function (next) {
  if (!this.isModified("password")) return next();
  this.password = await bcrypt.hash(this.password, 12);
  if (!this.isNew) {
    this.passwordChangedAt = new Date(Date.now() - 1000);
  }
  next();
});

userSchema.methods.comparePassword = function (plain) {
  if (typeof plain !== "string" || !this.password) return Promise.resolve(false);
  return bcrypt.compare(plain, this.password);
};

userSchema.set("toJSON", {
  transform: (_doc, ret) => {
    delete ret.password;
    delete ret.resetCode;
    delete ret.resetCodeExpiresAt;
    delete ret.resetCodeAttempts;
    delete ret.__v;
    return ret;
  },
});

export default mongoose.model("User", userSchema);
