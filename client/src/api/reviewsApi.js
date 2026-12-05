/** Các lời gọi API đánh giá / cộng đồng. Server trả về "bài viết" đã đúng dạng CommunityPage dùng. */
import axiosClient from './axiosClient';

export const fetchReviews = (params = {}) =>
  axiosClient.get('/reviews', { params: { limit: 200, ...params } }).then((r) => r.data);

export const createReview = (movieDbId, { rating, comment }) =>
  axiosClient.post(`/movies/${movieDbId}/reviews`, { rating, comment }).then((r) => r.data);

export const reactReview = (reviewId, type) =>
  axiosClient.post(`/reviews/${reviewId}/react`, { type }).then((r) => r.data);

export const deleteReview = (reviewId) =>
  axiosClient.delete(`/reviews/${reviewId}`).then((r) => r.data);

export const addReply = (reviewId, content) =>
  axiosClient.post(`/reviews/${reviewId}/replies`, { content }).then((r) => r.data);

export const reactReply = (reviewId, replyId, type) =>
  axiosClient.post(`/reviews/${reviewId}/replies/${replyId}/react`, { type }).then((r) => r.data);

export const deleteReply = (reviewId, replyId) =>
  axiosClient.delete(`/reviews/${reviewId}/replies/${replyId}`).then((r) => r.data);
