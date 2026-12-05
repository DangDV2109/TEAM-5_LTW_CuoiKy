import mongoose from "mongoose";

export const ROOM_FORMATS = ["2D", "3D", "IMAX"];
export const ROOM_LIMITS = { minRows: 3, maxRows: 14, minSeatsPerRow: 4, maxSeatsPerRow: 16 };

const roomSchema = new mongoose.Schema(
  {
    // id ngắn trong phạm vi 1 rạp: r1, r2, ...
    id: { type: String, required: true },
    name: { type: String, required: true, trim: true, maxlength: 60 },
    format: { type: String, enum: ROOM_FORMATS, default: "2D" },
    rowCount: { type: Number, required: true, min: ROOM_LIMITS.minRows, max: ROOM_LIMITS.maxRows },
    seatsPerRow: { type: Number, required: true, min: ROOM_LIMITS.minSeatsPerRow, max: ROOM_LIMITS.maxSeatsPerRow },
    vipRows: { type: [String], default: [] },
    hasCoupleRow: { type: Boolean, default: false },
  },
  { _id: false }
);

const cinemaSchema = new mongoose.Schema(
  {
    // id dạng slug (hn-hadong...) để khớp với showtime.cinemaId và movie.cinemas đang lưu
    id: { type: String, required: true, unique: true, trim: true },
    name: { type: String, required: [true, "Vui lòng nhập tên rạp"], trim: true, maxlength: 120 },
    cityId: { type: String, required: true, index: true },
    city: { type: String, required: [true, "Vui lòng nhập thành phố"], trim: true, maxlength: 80 },
    address: { type: String, trim: true, maxlength: 250, default: "Đang cập nhật địa chỉ" },
    rooms: { type: [roomSchema], default: [] },
  },
  { timestamps: true }
);

export default mongoose.model("Cinema", cinemaSchema);
