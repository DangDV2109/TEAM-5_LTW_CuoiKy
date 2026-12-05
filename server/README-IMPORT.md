# Nạp dữ liệu tĩnh lên MongoDB

Giải nén file này vào thư mục `server/` của dự án (cùng cấp với `package.json` và `src/`), sẽ có thêm:

```
server/
├── seed-data/   movies.json  cinemas.json  combos.json  users.json  reviews.json
└── scripts/     importData.js  buildSeedData.mjs
```

## 1. Cấu hình `server/.env`
```env
NODE_ENV=development
MONGO_URI=mongodb+srv://<user>:<pass>@cluster0.xxxxx.mongodb.net/ptit_cinema?retryWrites=true&w=majority
JWT_SECRET=<chuỗi ngẫu nhiên >= 32 ký tự>
FRONTEND_URL=http://localhost:5173
```

## 2. Chạy
```bash
cd server
npm install
node scripts/importData.js --showtimes
```
Thêm vào `package.json` (mục scripts) nếu muốn gọi ngắn: `"import-data": "node scripts/importData.js"`.

| Lệnh | Tác dụng |
|---|---|
| `node scripts/importData.js` | Thêm mới / cập nhật, **không xoá** dữ liệu cũ |
| `... --showtimes` | Kèm suất chiếu cho 5 ngày tới (`--days=7` để đổi) |
| `... --only=movies,combos` | Chỉ nạp một số phần: `cinemas,combos,users,movies,reviews` |
| `... --reset --yes` | Xoá các collection được nạp rồi nạp lại |

## Tài khoản mẫu (đổi mật khẩu sau khi đăng nhập)
- Admin: `admin@ptitcinema.vn` / `Admin@12345`
- User: `user@ptitcinema.vn` / `User@12345`
- 3 user phụ `minhanh@`, `quocbao@`, `thuha@example.com` / `User@12345` (dùng cho đánh giá mẫu)

## Lưu ý
- Tài khoản đã tồn tại thì giữ nguyên, không ghi đè mật khẩu.
- Suất chiếu tính từ ngày chạy lệnh; muốn có lịch mới thì chạy lại `--showtimes`.
- Đánh giá mẫu tự ẩn sau 7 ngày và bị xoá sau 14 ngày (cơ chế có sẵn của app).
- Bài đăng "Cộng đồng" lưu ở localStorage của trình duyệt, không có collection trên MongoDB nên không nằm trong bộ này.
- Đơn hàng, vé, ghế giữ chỗ do hệ thống tự sinh khi có người đặt vé, không seed.
