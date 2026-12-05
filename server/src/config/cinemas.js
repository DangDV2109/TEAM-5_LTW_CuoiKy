import { theatersSeedData } from "../data/cinemasData.js";

// Chỉ dùng làm dữ liệu mẫu cho seed. Danh sách rạp thật nằm trong MongoDB (model Cinema).
export const CINEMAS = theatersSeedData.map((c) => ({
  id: c.id,
  name: c.name,
  city: c.city,
  address: c.address,
}));

export const HOLD_MINUTES = 5;
export const PAYMENT_WINDOW_MINUTES = 10;
