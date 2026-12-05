import { ApiError } from "./helpers.js";
import { ROOM_FORMATS, ROOM_LIMITS } from "../models/Cinema.js";

export const slugify = (str = "") =>
  String(str)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

export const rowLetters = (count) => Array.from({ length: count }, (_, i) => String.fromCharCode(65 + i));

const cleanString = (v, label, max, { required = true } = {}) => {
  const s = typeof v === "string" ? v.trim() : "";
  if (!s) {
    if (required) throw new ApiError(400, `Vui lòng nhập ${label}`);
    return "";
  }
  if (s.length > max) throw new ApiError(400, `${label} tối đa ${max} ký tự`);
  return s;
};

const toIntInRange = (v, label, min, max) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new ApiError(400, `${label} phải là số nguyên từ ${min} đến ${max}`);
  }
  return n;
};

/**
 * Đọc & kiểm tra dữ liệu phòng từ body.
 * partial = true (sửa phòng): chỉ kiểm tra những trường có gửi lên, `current` là phòng hiện tại để ghép lại.
 */
export function parseRoomInput(body = {}, { partial = false, current = null } = {}) {
  const has = (k) => body[k] !== undefined;
  const out = {};

  if (!partial || has("name")) out.name = cleanString(body.name, "tên phòng chiếu", 60);

  if (!partial || has("format")) {
    const f = String(body.format ?? "2D").toUpperCase();
    if (!ROOM_FORMATS.includes(f)) throw new ApiError(400, `Định dạng phòng chỉ nhận: ${ROOM_FORMATS.join(", ")}`);
    out.format = f;
  }
  if (!partial || has("rowCount")) {
    out.rowCount = toIntInRange(body.rowCount ?? 8, "Số hàng ghế", ROOM_LIMITS.minRows, ROOM_LIMITS.maxRows);
  }
  if (!partial || has("seatsPerRow")) {
    out.seatsPerRow = toIntInRange(body.seatsPerRow ?? 10, "Số ghế mỗi hàng", ROOM_LIMITS.minSeatsPerRow, ROOM_LIMITS.maxSeatsPerRow);
  }

  const rowCount = out.rowCount ?? current?.rowCount ?? 8;
  if (!partial || has("vipRows") || has("rowCount")) {
    const raw = has("vipRows") ? body.vipRows : current?.vipRows ?? ["D", "E"];
    const list = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(/[\s,;]+/) : null;
    if (!list) throw new ApiError(400, "vipRows phải là mảng chữ cái hàng ghế");
    const vip = [...new Set(list.map((x) => String(x || "").trim().toUpperCase()).filter(Boolean))];
    const valid = rowLetters(rowCount);
    const bad = vip.filter((x) => !valid.includes(x));
    if (bad.length) throw new ApiError(400, `Hàng VIP không tồn tại trong phòng (${valid[0]}–${valid[valid.length - 1]}): ${bad.join(", ")}`);
    out.vipRows = vip;
  }
  if (!partial || has("hasCoupleRow")) {
    out.hasCoupleRow = body.hasCoupleRow === undefined ? rowCount >= 8 : Boolean(body.hasCoupleRow);
  }
  return out;
}

export function parseCinemaInput(body = {}, { partial = false } = {}) {
  const has = (k) => body[k] !== undefined;
  const out = {};
  if (!partial || has("name")) out.name = cleanString(body.name, "tên rạp", 120);
  if (!partial || has("city")) out.city = cleanString(body.city ?? body.cityName, "thành phố", 80);
  if (!partial || has("address")) {
    out.address = cleanString(body.address, "địa chỉ", 250, { required: false }) || "Đang cập nhật địa chỉ";
  }
  return out;
}

export const sameName = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();

/** Tìm phòng theo id hoặc tên (không phân biệt hoa thường). */
export const findRoomIn = (cinema, ref) => {
  const target = String(ref ?? "").trim().toLowerCase();
  if (!target) return null;
  const rooms = cinema?.rooms || [];
  return rooms.find((r) => String(r.id).toLowerCase() === target) || rooms.find((r) => sameName(r.name, target)) || null;
};
