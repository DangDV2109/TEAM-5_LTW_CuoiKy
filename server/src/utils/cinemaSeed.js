import Cinema from "../models/Cinema.js";
import { theatersSeedData } from "../data/cinemasData.js";

// Nạp danh sách rạp mặc định (từ cinemasData.js) vào MongoDB khi collection còn trống.
// Chỉ chạy một lần; sau đó dữ liệu do admin quản lý qua API.
export async function ensureCinemasSeeded() {
  if ((await Cinema.estimatedDocumentCount()) > 0) return 0;
  const docs = theatersSeedData.map((c) => ({
    id: c.id,
    name: c.name,
    cityId: c.cityId,
    city: c.city,
    address: c.address,
    rooms: c.rooms.map((r) => ({
      id: r.id,
      name: r.name,
      format: r.format,
      rowCount: r.rowCount,
      seatsPerRow: r.seatsPerRow,
      vipRows: r.vipRows,
      hasCoupleRow: r.hasCoupleRow,
    })),
  }));
  await Cinema.insertMany(docs);
  return docs.length;
}
