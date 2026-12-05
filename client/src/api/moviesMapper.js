/**
 * Chuyển đổi qua lại giữa phim ở backend (MongoDB) và phim ở frontend.
 *  - Backend: genres[], cast[], duration:number, releaseDate:Date, country, formats[], trailer, tags (không có '#')
 *  - Frontend: genre:string, cast:string, duration:'180 phút', releaseDate:'dd/mm/yyyy', origin, format, trailerUrl, tags ('#...')
 * `id` ở frontend vẫn là số (legacyId) để giữ nguyên URL /phim/:id, Cộng đồng, Yêu thích; `dbId` là _id thật của Mongo.
 */
export const DEFAULT_SCREENINGS = ['09:30', '12:15', '15:00', '18:30', '21:15'];

const pad = (n) => String(n).padStart(2, '0');

const toDMY = (value) => {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`;
};

const fromDMY = (s) => {
  const m = String(s || '').trim().match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : undefined;
};

const splitList = (v) =>
  Array.isArray(v) ? v.map((s) => String(s).trim()).filter(Boolean)
    : String(v || '').split(/[,;]/).map((s) => s.trim()).filter(Boolean);

const youtubeThumb = (url, fallback) => {
  const m = String(url || '').match(/(?:v=|youtu\.be\/|embed\/)([\w-]{11})/);
  return m ? `https://img.youtube.com/vi/${m[1]}/maxresdefault.jpg` : fallback || '';
};

export function fromApiMovie(m) {
  const release = toDMY(m.releaseDate);
  const screenings = Array.isArray(m.screenings) && m.screenings.length
    ? m.screenings
    : m.status === 'now' ? [...DEFAULT_SCREENINGS] : [];
  return {
    id: m.legacyId ?? m._id,
    dbId: String(m._id),
    title: m.title,
    originalTitle: m.originalTitle || m.title,
    year: m.releaseDate ? new Date(m.releaseDate).getUTCFullYear() : new Date().getFullYear(),
    status: m.status || 'now',
    rating: Number(m.rating) || 0,
    releaseDate: release,
    duration: m.duration ? `${m.duration} phút` : '',
    genre: (m.genres || []).join(', '),
    origin: m.country || '',
    format: (m.formats && m.formats[0]) || '2D',
    ageRating: m.ageRating || 'P',
    director: m.director || '',
    cast: (m.cast || []).join(', '),
    trailerUrl: m.trailer || '',
    poster: m.poster || '',
    backdrop: m.backdrop || '',
    youtubeThumbnail: youtubeThumb(m.trailer, m.backdrop || m.poster),
    description: m.description || '',
    tags: (m.tags || []).map((t) => (String(t).startsWith('#') ? t : `#${t}`)),
    cinemas: m.cinemas || [],
    screenings,
    cinemaScreenings: m.cinemaScreenings || {},
  };
}

/** Chuyển một patch/đối tượng phim của frontend thành body gửi lên API (chỉ các trường có trong patch). */
export function toApiPayload(p = {}) {
  const b = {};
  const has = (k) => Object.prototype.hasOwnProperty.call(p, k);
  if (has('title')) b.title = String(p.title || '').trim();
  if (has('originalTitle')) b.originalTitle = p.originalTitle;
  if (has('description')) b.description = p.description;
  if (has('director')) b.director = p.director;
  if (has('ageRating')) b.ageRating = p.ageRating;
  if (has('status')) b.status = p.status;
  if (has('rating')) b.rating = Number(p.rating) || 0;
  if (has('origin')) b.country = p.origin;
  if (has('genre')) b.genres = splitList(p.genre);
  if (has('cast')) b.cast = splitList(p.cast);
  if (has('duration')) {
    const n = parseInt(p.duration, 10);
    if (n > 0) b.duration = n;
  }
  if (has('releaseDate')) {
    const iso = fromDMY(p.releaseDate);
    if (iso) b.releaseDate = iso;
  }
  if (has('format') && p.format) b.formats = [String(p.format)];
  if (has('trailerUrl')) b.trailer = p.trailerUrl || '';
  if (has('tags')) b.tags = (p.tags || []).map((t) => String(t).replace(/^#/, ''));
  if (has('cinemas')) b.cinemas = p.cinemas;
  if (has('screenings')) b.screenings = p.screenings;
  if (has('cinemaScreenings')) b.cinemaScreenings = p.cinemaScreenings;
  // Ảnh dạng data:URL (upload từ máy) bị server từ chối vì quá lớn / không an toàn -> không gửi
  for (const k of ['poster', 'backdrop']) {
    if (has(k) && !String(p[k] || '').startsWith('data:')) b[k] = p[k];
  }
  return b;
}
