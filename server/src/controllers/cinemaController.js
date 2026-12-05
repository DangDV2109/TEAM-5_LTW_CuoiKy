import Cinema from "../models/Cinema.js";
import Movie from "../models/Movie.js";
import { ApiError, asyncHandler, ok } from "../utils/helpers.js";
import { parseCinemaInput, parseRoomInput, sameName, slugify } from "../utils/cinemaRules.js";

const present = (c) => ({
  id: c.id,
  name: c.name,
  city: c.city,
  cityId: c.cityId,
  address: c.address,
  rooms: (c.rooms || []).map((r) => ({
    id: r.id,
    name: r.name,
    format: r.format,
    rowCount: r.rowCount,
    seatsPerRow: r.seatsPerRow,
    vipRows: r.vipRows,
    hasCoupleRow: r.hasCoupleRow,
  })),
});

async function loadCinema(cinemaId) {
  const cinema = await Cinema.findOne({ id: String(cinemaId) });
  if (!cinema) throw new ApiError(404, "Không tìm thấy rạp");
  return cinema;
}

async function uniqueCinemaId(cityId, name) {
  const base = `${cityId}-${slugify(name)}`.slice(0, 60) || `cinema-${Date.now().toString(36)}`;
  let id = base;
  for (let i = 2; await Cinema.exists({ id }); i++) id = `${base}-${i}`;
  return id;
}

const nextRoomId = (rooms) => {
  const max = rooms.reduce((m, r) => {
    const n = /^r(\d+)$/.exec(r.id);
    return n ? Math.max(m, Number(n[1])) : m;
  }, 0);
  return `r${max + 1}`;
};

// ---------- Rạp ----------
export const listCinemas = asyncHandler(async (_req, res) => {
  const list = await Cinema.find().sort({ cityId: 1, name: 1 }).lean();
  ok(res, list.map(present));
});

export const getCinema = asyncHandler(async (req, res) => {
  const cinema = await loadCinema(req.params.cinemaId);
  ok(res, present(cinema));
});

export const createCinema = asyncHandler(async (req, res) => {
  const data = parseCinemaInput(req.body);
  const cityId = slugify(req.body.cityId || data.city) || "city";

  // Cùng thành phố không được có hai rạp trùng tên
  const dup = await Cinema.find({ cityId }).select("name").lean();
  if (dup.some((c) => sameName(c.name, data.name))) throw new ApiError(409, `Thành phố này đã có rạp tên "${data.name}"`);

  let rooms = [];
  if (req.body.rooms !== undefined) {
    if (!Array.isArray(req.body.rooms)) throw new ApiError(400, "rooms phải là một mảng");
    if (req.body.rooms.length > 20) throw new ApiError(400, "Một rạp tối đa 20 phòng chiếu");
    rooms = req.body.rooms.map((r, i) => ({ id: `r${i + 1}`, ...parseRoomInput(r) }));
    const names = new Set();
    for (const r of rooms) {
      const k = r.name.toLowerCase();
      if (names.has(k)) throw new ApiError(400, `Tên phòng bị trùng: ${r.name}`);
      names.add(k);
    }
  }

  const cinema = await Cinema.create({ id: await uniqueCinemaId(cityId, data.name), cityId, ...data, rooms });
  ok(res, present(cinema), {}, 201);
});

export const updateCinema = asyncHandler(async (req, res) => {
  const cinema = await loadCinema(req.params.cinemaId);
  const data = parseCinemaInput(req.body, { partial: true });
  if (!Object.keys(data).length) throw new ApiError(400, "Không có trường nào để cập nhật (name, city, address)");

  const nextName = data.name ?? cinema.name;
  const nextCity = data.city ?? cinema.city;
  if (data.name || data.city) {
    const others = await Cinema.find({ cityId: cinema.cityId, id: { $ne: cinema.id } }).select("name").lean();
    if (others.some((c) => sameName(c.name, nextName))) throw new ApiError(409, `Thành phố này đã có rạp tên "${nextName}"`);
  }
  // id (slug) giữ nguyên để không làm mồ côi suất chiếu / đơn hàng đã lưu cinemaId
  cinema.set({ ...data, name: nextName, city: nextCity });
  await cinema.save();
  ok(res, present(cinema));
});

export const deleteCinema = asyncHandler(async (req, res) => {
  const cinema = await loadCinema(req.params.cinemaId);
  const used = await Movie.exists({ "showtimes.cinemaId": cinema.id });
  if (used) throw new ApiError(409, "Rạp còn suất chiếu, hãy xóa hoặc chuyển các suất chiếu trước khi xóa rạp");
  await Cinema.deleteOne({ _id: cinema._id });
  await Movie.updateMany({ cinemas: cinema.id }, { $pull: { cinemas: cinema.id } });
  ok(res, { deleted: true });
});

// ---------- Phòng chiếu ----------
export const addRoom = asyncHandler(async (req, res) => {
  const cinema = await loadCinema(req.params.cinemaId);
  if (cinema.rooms.length >= 20) throw new ApiError(400, "Một rạp tối đa 20 phòng chiếu");
  const data = parseRoomInput(req.body);
  if (cinema.rooms.some((r) => sameName(r.name, data.name))) throw new ApiError(409, `Rạp đã có phòng tên "${data.name}"`);
  cinema.rooms.push({ id: nextRoomId(cinema.rooms), ...data });
  await cinema.save();
  ok(res, present(cinema).rooms.at(-1), {}, 201);
});

export const updateRoom = asyncHandler(async (req, res) => {
  const cinema = await loadCinema(req.params.cinemaId);
  const room = cinema.rooms.find((r) => r.id === req.params.roomId);
  if (!room) throw new ApiError(404, "Không tìm thấy phòng chiếu");

  const data = parseRoomInput(req.body, { partial: true, current: room });
  if (!Object.keys(data).length) throw new ApiError(400, "Không có trường nào để cập nhật");
  if (data.name && cinema.rooms.some((r) => r.id !== room.id && sameName(r.name, data.name))) {
    throw new ApiError(409, `Rạp đã có phòng tên "${data.name}"`);
  }

  const oldName = room.name;
  room.set(data);
  await cinema.save();

  // Suất chiếu lưu tên phòng dạng chuỗi -> đổi tên phòng thì cập nhật theo để không bị mồ côi
  if (data.name && data.name !== oldName) {
    await Movie.updateMany(
      { showtimes: { $elemMatch: { cinemaId: cinema.id, room: oldName } } },
      { $set: { "showtimes.$[s].room": data.name } },
      { arrayFilters: [{ "s.cinemaId": cinema.id, "s.room": oldName }] }
    );
  }
  ok(res, present(cinema).rooms.find((r) => r.id === room.id));
});

export const deleteRoom = asyncHandler(async (req, res) => {
  const cinema = await loadCinema(req.params.cinemaId);
  const room = cinema.rooms.find((r) => r.id === req.params.roomId);
  if (!room) throw new ApiError(404, "Không tìm thấy phòng chiếu");
  const used = await Movie.exists({ showtimes: { $elemMatch: { cinemaId: cinema.id, room: room.name } } });
  if (used) throw new ApiError(409, "Phòng còn suất chiếu, hãy xóa các suất chiếu trước khi xóa phòng");
  cinema.rooms = cinema.rooms.filter((r) => r.id !== room.id);
  await cinema.save();
  ok(res, { deleted: true });
});

