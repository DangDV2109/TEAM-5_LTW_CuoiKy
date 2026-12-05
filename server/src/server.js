import "dotenv/config";
import app from "./app.js";
import { connectDB } from "./config/db.js";
import SeatLock from "./models/SeatLock.js";
import Order from "./models/Order.js";
import Ticket from "./models/Ticket.js";
import Review from "./models/Review.js";
import { expireStaleOrders } from "./utils/fulfill.js";
import { sweepExpiredAndDeletedReviews } from "./controllers/reviewController.js";
import { migrateLegacyFavorites } from "./utils/favorites.js";
import { isPayOSConfigured } from "./utils/payment.js";
import { isEmailConfigured } from "./utils/email.js";

const PORT = process.env.PORT || 5000;

const WEAK_SECRETS = new Set([
  "ptit_cinema_super_secret_jwt_key_2026",
  "secret",
  "changeme",
  "your_jwt_secret",
]);

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32 || WEAK_SECRETS.has(process.env.JWT_SECRET)) {
  console.error(
    "❌ Thiếu hoặc JWT_SECRET không đủ mạnh trong biến môi trường (.env). " +
      "Vui lòng đặt JWT_SECRET ngẫu nhiên tối thiểu 32 ký tự (vd: node -e \"console.log(require('crypto').randomBytes(48).toString('hex'))\")."
  );
  process.exit(1);
}

async function main() {
  await connectDB();

  await Promise.all([SeatLock.init(), Order.init(), Ticket.init(), Review.init()]);
  await sweepExpiredAndDeletedReviews().catch((e) => console.error("[review-sweeper]", e.message));
  await migrateLegacyFavorites()
    .then((n) => n && console.log(`♻️  Đã đổi yêu thích của ${n} tài khoản sang ObjectId`))
    .catch((e) => console.error("[favorites-migrate]", e.message));

  setInterval(() => {
    expireStaleOrders().catch((e) => console.error("[sweeper]", e.message));
    sweepExpiredAndDeletedReviews().catch((e) => console.error("[review-sweeper]", e.message));
  }, 60 * 1000);

  app.listen(PORT, () => {
    console.log(`🎬 PTIT Cinema API chạy tại http://localhost:${PORT}`);
    console.log(`   Thanh toán : ${isPayOSConfigured() ? "PayOS" : "VietQR + giả lập (chưa có khoá PayOS)"}`);
    console.log(`   Email vé   : ${isEmailConfigured() ? "Nodemailer đã cấu hình" : "chưa cấu hình (bỏ qua gửi mail)"}`);
  });
}

main().catch((err) => {
  console.error("❌ Không khởi động được server:", err.message);
  process.exit(1);
});
