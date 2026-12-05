import axios from "axios";
import mockAdapter from "./mockAdapter";

const axiosClient = axios.create({
  baseURL: import.meta.env.VITE_API_URL || "http://localhost:5000/api",
});

// Chỉ cho phép dùng mockAdapter ở môi trường phát triển (DEV) khi bật tường minh VITE_USE_MOCK=true
const useMock = Boolean(import.meta.env.DEV && import.meta.env.VITE_USE_MOCK === "true");
export const isMockMode = useMock;
if (useMock) {
  axiosClient.defaults.adapter = mockAdapter;
}

// Tự gắn JWT vào mọi request
axiosClient.interceptors.request.use((config) => {
  const token = localStorage.getItem("token");
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

// Tự động chuẩn hoá dữ liệu trả về từ Backend ({ success: true, data: ... })
// và xử lý khi token hết hạn (401) hoặc tài khoản bị khoá (403)
axiosClient.interceptors.response.use(
  (res) => {
    if (res && res.data && typeof res.data === "object" && "success" in res.data && "data" in res.data) {
      return { ...res, data: res.data.data, meta: res.data };
    }
    return res;
  },
  async (err) => {
    const status = err.response?.status;
    const msg = String(err.response?.data?.message || "");
    const isLockedError = status === 403 && msg.includes("bị khoá");

    if ((status === 401 || isLockedError) && !window.location.pathname.startsWith("/login")) {
      localStorage.removeItem("token");
      localStorage.removeItem("user");
      window.location.href = "/login";
    }
    return Promise.reject(err);
  }
);

export default axiosClient;
