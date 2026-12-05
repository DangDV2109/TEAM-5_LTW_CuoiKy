# PTIT CINEMA - BACKEND (NHÓM 5 LẬP TRÌNH WEB)
**Phân công nhiệm vụ: THÀNH VIÊN 4**  
*Mảng phụ trách: Backend (MongoDB) - Phim, Thanh toán QR, Vé & Thống kê*

---

## 🎯 CÁC TÍNH NĂNG ĐÃ TRIỂN KHAI

### 1. Schema & Nhóm Collection (MongoDB / Mongoose)
- **`Movies`**: Lưu trữ toàn diện thông tin phim, poster, trailer, thể loại, đạo diễn, diễn viên, suất chiếu, định dạng 2D/3D, phân loại độ tuổi, tags (`#hot`, `#schedule`, `#vietnam`), rạp chiếu. Tương thích 100% với dữ liệu frontend `moviesData.js`.
- **`Combos`**: Quản lý các gói combo bắp nước rạp phim (tên, giá tiền, mô tả, hình ảnh, trạng thái).
- **`Reviews`**: Đánh giá và nhận xét của khán giả (chấm điểm sao 1-10, bình luận, lượt thích). Tự động cập nhật điểm rating trung bình của phim.
- **`Orders`**: Đơn hàng đặt vé, kiểm soát giữ ghế tạm thời (5 phút) chống tranh chấp ghế (race condition), tính toán tổng tiền vé + combo.
- **`Tickets`**: Vé điện tử được phát hành sau khi thanh toán thành công, chứa mã vé duy nhất `PTIT-XXXXXX`, mã QR Code điện tử và chi tiết phòng/ghế.
- **`Users`**: Tài khoản quản trị viên (`ADMIN`) và khách hàng (`USER`), mã hóa mật khẩu bằng `bcryptjs` và xác thực qua `JWT`.

### 1b. API Xác thực (Auth) & Rạp
- `POST /api/auth/register`: Đăng ký tài khoản (luôn là role `USER`).
- `POST /api/auth/login`: Đăng nhập, trả về `token` JWT. Gửi kèm header `Authorization: Bearer <token>`.
- `GET /api/auth/me`: Thông tin tài khoản đang đăng nhập.
- `GET /api/cinemas`: Danh sách rạp (id dùng cho `?cinema=`).

### 2. API Quản lý Phim & Combo (Admin)
- `POST /api/movies` (hoặc `/api/admin/movies`): Thêm phim mới vào rạp.
- `PUT /api/movies/:id`: Chỉnh sửa thông tin phim, suất chiếu, poster.
- `DELETE /api/movies/:id`: Xóa phim khỏi hệ thống.
- `POST /api/combos` (hoặc `/api/admin/combos`): Thêm combo bắp nước mới.
- `PUT /api/combos/:id`: Cập nhật giá hoặc thông tin combo.
- `DELETE /api/combos/:id`: Xóa combo.
- `GET /api/combos`: Danh sách combo đang bán (công khai).
- *Tất cả API ghi ở trên yêu cầu token của tài khoản `ADMIN`.*

### 3. API Phim Công Khai & Đánh Giá
- `GET /api/movies`: Lấy danh sách phim có hỗ trợ:
  - **Tìm kiếm**: `?search=oppenheimer` (theo tên, đạo diễn, diễn viên).
  - **Lọc theo trạng thái**: `?status=now` (đang chiếu) hoặc `?status=coming` (sắp chiếu).
  - **Lọc theo thể loại**: `?genre=Hành động`.
  - **Lọc theo tag**: `?tag=hot`, `?tag=schedule`, `?tag=vietnam`.
  - **Lọc theo rạp**: `?cinema=hn-hadong`.
  - **Phân trang**: `?page=1&limit=10`.
  - **Sắp xếp**: `?sort=rating` hoặc `?sort=newest` hoặc `?sort=title`.
- `GET /api/movies/:id`: Chi tiết 1 bộ phim và danh sách đánh giá.
- `GET /api/movies/:id/reviews`: Lấy danh sách đánh giá của phim.
- `POST /api/movies/:id/reviews`: Gửi đánh giá sao (1-10) và bình luận (cần đăng nhập). Mỗi người 1 đánh giá/phim, gửi lại sẽ cập nhật. Tự động tính lại điểm số trung bình của phim.
- `POST /api/reviews/:id/like`: Thích / bỏ thích đánh giá.
- `DELETE /api/reviews/:id`: Xóa đánh giá (chủ đánh giá hoặc Admin).

### 4. Thanh toán QR & Vé Điện Tử
- `GET /api/showtimes/:id/seats`: Sơ đồ ghế tự động đánh dấu ghế đã bán (`sold`), ghế đang giữ (`holding`), ghế trống (`available`).
- `POST /api/bookings/hold`: Body `{ showtimeId, seats: ["A1","A2"] }`. Giữ ghế trong 5 phút (tối đa 8 ghế/đơn). Nếu có người khác vừa giữ ghế cùng lúc -> trả về mã lỗi 409 kèm `conflictSeats`. Chống tranh chấp bằng **unique index** `(showtimeId, seat)` ở collection `SeatLock`, nên an toàn ngay cả khi 2 request đến cùng lúc. Ghế hết hạn giữ được MongoDB tự xóa bằng **TTL index** (`expiresAt`, `expireAfterSeconds: 0`); vì TTL chỉ quét mỗi ~60 giây nên code xóa khóa đã hết hạn của đúng các ghế đang chọn trước khi giữ lại, và `GET /api/showtimes/:id/seats` coi ghế hết hạn là trống. (Không dùng `findOneAndUpdate` cho ghế; `findOneAndUpdate` chỉ dùng cho đơn hàng, ví và đánh giá.)

### Admin: Rạp, Phòng chiếu, Suất chiếu (cần token ADMIN)
- `GET /api/cinemas`, `GET /api/cinemas/:cinemaId`: công khai, đọc từ collection `Cinema` (rạp + phòng nhúng). Lần chạy server đầu tiên tự nạp rạp mặc định từ `cinemasData.js`.
- `POST /api/admin/cinemas` · `PUT|PATCH|DELETE /api/admin/cinemas/:cinemaId`: thêm/sửa/xóa rạp (không xóa được rạp còn suất chiếu).
- `POST /api/admin/cinemas/:cinemaId/rooms` · `PUT|PATCH|DELETE .../rooms/:roomId`: thêm/sửa/xóa phòng (đổi tên phòng sẽ cập nhật theo các suất chiếu; không xóa được phòng còn suất chiếu). Giới hạn: 3–14 hàng, 4–16 ghế/hàng.
- `GET /api/admin/showtimes?movieId&cinemaId&room&date&from&to&page&limit`: liệt kê suất chiếu kèm số ghế đã bán/đang giữ.
- `POST /api/movies/:id/showtimes`: thêm suất. `PUT|PATCH|DELETE /api/admin/showtimes/:id`: sửa/xóa suất. Kiểm tra: rạp & phòng phải tồn tại, giá nguyên 1.000–1.000.000đ, hàng/ghế không vượt kích thước phòng, không chồng giờ cùng phòng/ngày. Suất đã có ghế giữ/bán thì không đổi được rạp/phòng/ngày/giờ/sơ đồ và không xóa được.
- `POST /api/showtimes/resolve` (cần đăng nhập): Frontend gửi `{movieId, cinemaId, roomName|roomId, date, time, format}` để lấy/tạo `showtimeId` thật. Rạp và phòng phải có trong DB, sơ đồ ghế lấy theo phòng trong DB, không cho chồng giờ cùng phòng, chỉ mở đặt trước tối đa 30 ngày.
- `POST /api/bookings/:id/release`: Nhả ghế khi khách hủy hoặc hết giờ.
- `POST /api/bookings/:id/checkout`: Body `{ combos: [{comboId, quantity}], paymentMethod: "PAYOS"|"VIETQR", customer: {name, email, phone} }`. Giá luôn lấy từ DB (không tin giá client). Sau khi checkout, thời gian giữ ghế được gia hạn thành 10 phút để khách quét QR. Tích hợp cổng QR:
  - **Cổng PayOS**: Tự động tạo link thanh toán và mã QR PayOS qua API chính thức.
  - **Cổng VietQR**: Tạo mã QR chuyển khoản ngân hàng chuẩn NAPAS.
- `POST /api/payments/payos-webhook`: Webhook nhận thông báo khi khách chuyển khoản thành công:
  - Đổi trạng thái đơn sang `PAID`.
  - Tự động sinh `Ticket` với mã vé điện tử duy nhất và tạo ảnh QR Code base64.
  - Tự động gọi **Nodemailer** gửi email vé điện tử cực đẹp tới hòm thư của khách hàng.
- `POST /api/payments/vietqr-webhook`: Nhận biến động số dư từ SePay/Casso (nội dung chuyển khoản chứa `PTIT<orderCode>`, số tiền phải đủ). Bảo vệ bằng `WEBHOOK_SECRET` (header `Authorization: Apikey <khoa>`).
- `POST /api/payments/simulate-success/:id`: Giả lập thanh toán thành công (dành cho demo / thuyết trình đồ án mà không cần chuyển tiền thật). Tự khóa khi `NODE_ENV=production` (trừ khi đặt `ALLOW_SIMULATE=true`). Cần gọi `checkout` trước để có email nhận vé.
- `GET /api/bookings/:id`: Lấy thông tin đơn hàng / vé sau thanh toán.
- `GET /api/bookings/my`: Xem lịch sử vé đã đặt của tài khoản (cần đăng nhập, hỗ trợ `?status=&page=&limit=`).
- `POST /api/bookings/:id/checkout` có thể gọi lại để lấy lại mã QR; đơn hết hạn sẽ tự chuyển `EXPIRED` và nhả ghế (server quét mỗi 60 giây).

### 5. Thống Kê Báo Cáo Doanh Thu (Admin)
- `GET /api/admin/stats` (hoặc `/api/stats`):
  - Tổng doanh thu rạp.
  - Doanh thu từ vé xem phim vs Doanh thu combo bắp nước.
  - Tổng số vé đã bán ra và tổng số đơn hàng.
  - Top 10 phim có doanh thu và lượng vé cao nhất.
  - Danh sách các đơn hàng thanh toán gần nhất.
  - Doanh thu theo ngày (`revenueByDay`, mặc định 30 ngày, đổi bằng `?days=` hoặc `?from=YYYY-MM-DD&to=YYYY-MM-DD`) và theo rạp (`revenueByCinema`) — dùng MongoDB Aggregation Pipeline.
- `GET /api/admin/stats/movies`: Doanh thu & số vé của từng phim.

---

## 🚀 HƯỚNG DẪN CÀI ĐẶT VÀ KHỞI CHẠY

### 1. Cài đặt thư viện
Tại thư mục `backend`:
```bash
cd backend
npm install
```

### 2. Cấu hình biến môi trường (`.env`)
Sao chép `.env.example` thành `.env` (file `.env` đã nằm trong `.gitignore`, **không commit lên GitHub**) rồi cấu hình các khoá bí mật ngẫu nhiên:
```env
PORT=5000
NODE_ENV=development
MONGO_URI=mongodb://localhost:27017/ptit_cinema
# BẮT BUỘC tạo khoá bí mật mạnh tối thiểu 32 ký tự:
# node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
JWT_SECRET=<REPLACE_WITH_RANDOM_64_HEX_CHARS>
FRONTEND_URL=http://localhost:3000,http://localhost:5173

# BẮT BUỘC đặt khoá bảo mật >= 16 ký tự nếu sử dụng VietQR webhook
WEBHOOK_SECRET=<REPLACE_WITH_RANDOM_SECRET>

# Chỉ đặt true khi demo cục bộ (tự động bị vô hiệu hoá ở NODE_ENV=production)
ALLOW_SIMULATE=false
ALLOW_DEMO_TOPUP=false

# PayOS (Tùy chọn - nếu để trống sẽ tự động dùng chế độ VietQR)
PAYOS_CLIENT_ID=
PAYOS_API_KEY=
PAYOS_CHECKSUM_KEY=

# Nodemailer (Bắt buộc nếu muốn gửi email vé và mã OTP đặt lại mật khẩu)
EMAIL_SERVICE=gmail
EMAIL_USER=
EMAIL_PASS=
EMAIL_FROM="PTIT Cinema" <your@gmail.com>

# VietQR (tài khoản nhận tiền khi dùng chế độ VietQR)
VIETQR_BANK_ID=MB
VIETQR_ACCOUNT_NO=0987654321
VIETQR_ACCOUNT_NAME=PTIT CINEMA
```

### 3. Nạp dữ liệu mẫu ban đầu (Seed Data)
Chạy lệnh sau ở môi trường phát triển để nạp phim, combo, tài khoản Admin/User và **tự sinh suất chiếu 5 ngày tới** vào MongoDB (⚠️ lệnh này xóa dữ liệu cũ và tự động bị chặn ở `NODE_ENV=production`):
```bash
npm run seed
```
> **Nạp 66+ phim từ frontend:** copy file `moviesData.js` của frontend vào `backend/src/data/moviesData.js` (file cần `export default [...]` hoặc `export const moviesData = [...]`) rồi chạy lại `npm run seed`. Nếu không có file này, seed dùng 7 phim mẫu.

*Tài khoản Admin & User mẫu:*  
Có thể chỉ định qua biến môi trường `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD`, `SEED_USER_EMAIL`, `SEED_USER_PASSWORD`; nếu bỏ trống mật khẩu, script `seed` sẽ tự sinh mật khẩu ngẫu nhiên và in một lần ra terminal. Hãy đổi mật khẩu ngay sau khi đăng nhập.

### 4. Khởi chạy Server
```bash
npm run dev
# Server lắng nghe tại: http://localhost:8080
```

---

## 🔗 KẾT NỐI VỚI FRONTEND (REACT VITE)
Trong file `src/api/axiosClient.js` của Frontend, baseURL đã được đặt sẵn:
```javascript
baseURL: import.meta.env.VITE_API_URL || "http://localhost:8080/api"
```
Khi chạy Backend, Frontend có thể tắt `VITE_USE_MOCK=true` để sử dụng Backend thật 100%!

---

## 🧭 LUỒNG ĐẶT VÉ (cho Frontend)
1. `GET /api/movies/:id` → lấy `showtimes[]` (mỗi suất có `_id` = `showtimeId`).
2. `GET /api/showtimes/:id/seats` → vẽ sơ đồ ghế (`available` / `holding` / `sold`).
3. `POST /api/bookings/hold` → nhận `orderId`, `holdExpiresAt` (đếm ngược 5 phút).
4. `POST /api/bookings/:id/checkout` → nhận `qrImage` (ảnh QR), `checkoutUrl` (PayOS), `total`.
5. Frontend gọi `GET /api/bookings/:id` mỗi 3–5 giây cho đến khi `status === "PAID"` (hoặc gọi `simulate-success` khi demo). Khi `PAID`, response có kèm `ticket` (mã `PTIT-XXXXXX` + QR base64) và email vé được gửi tự động.

Mọi response thành công có dạng `{ "success": true, "data": ..., "pagination": {...} }`; lỗi có dạng `{ "success": false, "message": "..." }`.

## 💳 CẤU HÌNH WEBHOOK PAYOS (khi chạy thật)
Webhook cần URL public (dùng `ngrok http 8080` khi chạy local). Đặt URL `https://<domain>/api/payments/payos-webhook` trong dashboard PayOS (hoặc gọi `payOS.confirmWebhook(url)` một lần). Server xác thực chữ ký bằng `PAYOS_CHECKSUM_KEY` và xử lý idempotent nên PayOS gửi lặp cũng chỉ sinh 1 vé.

## 🗂️ CẤU TRÚC THƯ MỤC
```
src/
├─ server.js            # khởi động, kết nối DB, dọn đơn hết hạn
├─ app.js               # express, CORS, mount routes
├─ seed.js              # nạp dữ liệu mẫu
├─ config/              # db.js, cinemas.js (rạp + thời gian giữ ghế)
├─ models/              # User, Movie, Combo, Review, Order, Ticket, SeatLock
├─ controllers/         # auth, movie, combo, review, showtime, booking, payment, stats
├─ routes/index.js      # toàn bộ route
├─ middleware/          # auth (JWT), error handler
└─ utils/               # fulfill (phát hành vé), payment (PayOS/VietQR), email, seats, helpers
```
