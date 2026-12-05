/**
 * Kho phim phía client, lấy dữ liệu thật từ API (GET /movies).
 *
 * `moviesData` ở đây CHÍNH LÀ mảng của server/src/data/moviesData.js (cùng một tham chiếu).
 * Khi tải xong từ API ta thay nội dung mảng tại chỗ rồi báo cho các component đang subscribe,
 * nên các trang đang import { moviesData, subscribeMoviesChange } không cần sửa.
 *
 * - Chế độ mock (VITE_USE_MOCK=true): giữ nguyên hành vi cũ (dữ liệu tĩnh + localStorage).
 * - Backend không chạy: dùng tạm dữ liệu tĩnh để vẫn xem được phim, nhưng đặt moviesSource = 'static'.
 */
import axiosClient, { isMockMode } from './axiosClient';
import * as legacy from '../../../server/src/data/moviesData';
import { getAllCinemaIds } from '../../../server/src/data/cinemasData';
import { DEFAULT_SCREENINGS, fromApiMovie, toApiPayload } from './moviesMapper';

export const moviesData = legacy.moviesData;
export const subscribeMoviesChange = legacy.subscribeMoviesChange;
export let moviesSource = isMockMode ? 'mock' : 'static';

const notify = legacy.notifyMoviesChanged;
const reportError = (action, err) => {
  const msg = err?.response?.data?.message || err?.message || 'Lỗi không xác định';
  console.error(`[movies] ${action} thất bại:`, err);
  if (typeof window !== 'undefined') window.alert(`${action} thất bại: ${msg}`);
};

let inflight = null;

/** Tải danh sách phim từ backend và thay nội dung mảng moviesData. */
export function loadMoviesFromApi() {
  if (isMockMode) return Promise.resolve(moviesData);
  if (inflight) return inflight;
  inflight = axiosClient
    .get('/movies', { params: { limit: 100, includeUnscheduled: true } })
    .then(({ data }) => {
      const list = (Array.isArray(data) ? data : []).map(fromApiMovie);
      moviesData.splice(0, moviesData.length, ...list);
      moviesSource = 'api';
      notify();
      return moviesData;
    })
    .catch((err) => {
      console.warn('[movies] Không tải được phim từ API, dùng dữ liệu tĩnh tạm thời:', err?.message);
      return moviesData;
    })
    .finally(() => { inflight = null; });
  return inflight;
}

const findIndex = (id) => moviesData.findIndex((m) => Number(m.id) === Number(id));

/** Cập nhật phim: cập nhật ngay trên giao diện (optimistic), đồng thời gửi PUT /movies/:dbId. */
export function updateMovieById(movieId, patch) {
  if (isMockMode) return legacy.updateMovieById(movieId, patch);
  const idx = findIndex(movieId);
  if (idx === -1) return null;
  const before = moviesData[idx];
  const updated = { ...before, ...patch, id: before.id, dbId: before.dbId };
  moviesData[idx] = updated;
  notify(updated);

  if (!before.dbId || moviesSource !== 'api') {
    console.warn('[movies] Phim chưa đồng bộ với backend, chỉ lưu tạm trên giao diện.');
    return updated;
  }
  axiosClient
    .put(`/movies/${before.dbId}`, toApiPayload(patch))
    .then(() => loadMoviesFromApi())
    .catch((err) => { reportError('Lưu phim', err); loadMoviesFromApi(); });
  return updated;
}

/** Thêm phim mới (POST /movies) rồi tải lại danh sách để lấy id chuẩn từ server. */
export async function addMovieToDb(input = {}) {
  if (isMockMode) return legacy.addMovieToDb(input);
  const movie = {
    title: String(input.title || '').trim() || 'Phim mới',
    status: 'now',
    rating: 8.5,
    duration: '120 phút',
    genre: 'Hành động, Phiêu lưu',
    origin: 'Việt Nam',
    format: '2D',
    ageRating: 'P - Phim được phổ biến đến người xem mọi độ tuổi',
    director: 'Đang cập nhật',
    cast: 'Đang cập nhật',
    description: 'Tác phẩm điện ảnh hấp dẫn được công chiếu tại hệ thống rạp PTIT Cine.',
    poster: 'https://images.unsplash.com/photo-1489599849927-2ee91cede3ba?auto=format&fit=crop&w=600&q=80',
    backdrop: 'https://images.unsplash.com/photo-1517604931442-7e0c8ed2963c?auto=format&fit=crop&w=1600&q=80',
    tags: ['#schedule'],
    cinemas: getAllCinemaIds(),
    screenings: [...DEFAULT_SCREENINGS],
    ...input,
  };
  try {
    await axiosClient.post('/movies', toApiPayload(movie));
    await loadMoviesFromApi();
    return true;
  } catch (err) {
    reportError('Thêm phim', err);
    return false;
  }
}

/** Xoá phim: gỡ ngay trên giao diện, đồng thời gửi DELETE /movies/:dbId. */
export function deleteMovieById(movieId) {
  if (isMockMode) return legacy.deleteMovieById(movieId);
  const idx = findIndex(movieId);
  if (idx === -1) return false;
  const [removed] = moviesData.splice(idx, 1);
  notify(removed);
  if (removed.dbId && moviesSource === 'api') {
    axiosClient
      .delete(`/movies/${removed.dbId}`)
      .then(() => loadMoviesFromApi())
      .catch((err) => { reportError('Xoá phim', err); loadMoviesFromApi(); });
  }
  return true;
}
