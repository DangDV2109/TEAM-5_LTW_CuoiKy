import Combo from "../models/Combo.js";
import { ApiError, asyncHandler, ok } from "../utils/helpers.js";

export const listCombos = asyncHandler(async (req, res) => {
  const showAll = req.query.all === "true" && req.user?.role === "ADMIN";
  const combos = await Combo.find(showAll ? {} : { active: true }).sort({ price: 1 }).lean();
  ok(res, combos.map((c) => ({ ...c, id: String(c._id) })));
});

function pickComboFields(body = {}) {
  const out = {};
  if (typeof body.name === "string") out.name = body.name.trim().slice(0, 120);
  if (typeof body.description === "string") out.description = body.description.trim().slice(0, 500);
  if (body.price !== undefined) {
    const p = Number(body.price);
    if (!Number.isFinite(p) || p < 0) throw new ApiError(400, "Giá combo không hợp lệ");
    out.price = p;
  }
  if (typeof body.image === "string") {
    const img = body.image.trim();
    if (img && !img.startsWith("/") && !/^https?:\/\//i.test(img)) {
      throw new ApiError(400, "Đường dẫn ảnh combo không hợp lệ");
    }
    out.image = img;
  }
  if (typeof body.active === "boolean") out.active = body.active;
  return out;
}

export const createCombo = asyncHandler(async (req, res) => ok(res, await Combo.create(pickComboFields(req.body)), {}, 201));

export const updateCombo = asyncHandler(async (req, res) => {
  const combo = await Combo.findByIdAndUpdate(
    req.params.id,
    { $set: pickComboFields(req.body) },
    { new: true, runValidators: true }
  );
  if (!combo) throw new ApiError(404, "Không tìm thấy combo");
  ok(res, combo);
});

export const deleteCombo = asyncHandler(async (req, res) => {
  const combo = await Combo.findByIdAndDelete(req.params.id);
  if (!combo) throw new ApiError(404, "Không tìm thấy combo");
  ok(res, { deleted: true });
});
