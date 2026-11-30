import { createContext, useCallback, useContext, useEffect, useState } from "react";
import axiosClient from "../api/axiosClient";

const AuthContext = createContext(null);
export const useAuth = () => useContext(AuthContext);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [authLoading, setAuthLoading] = useState(() => Boolean(localStorage.getItem("token")));

  const verifySession = useCallback(async () => {
    const token = localStorage.getItem("token");
    if (!token) {
      localStorage.removeItem("user");
      setUser(null);
      setAuthLoading(false);
      return;
    }
    setAuthLoading(true);
    try {
      const { data } = await axiosClient.get("/auth/me");
      const verifiedUser = data?.user || data;
      if (verifiedUser && typeof verifiedUser === "object") {
        localStorage.setItem("user", JSON.stringify(verifiedUser));
        setUser(verifiedUser);
      } else {
        localStorage.removeItem("token");
        localStorage.removeItem("user");
        setUser(null);
      }
    } catch {
      localStorage.removeItem("token");
      localStorage.removeItem("user");
      setUser(null);
    } finally {
      setAuthLoading(false);
    }
  }, []);

  // Luôn xác thực lại phiên đăng nhập và vai trò trực tiếp từ Backend thay vì tin localStorage
  useEffect(() => {
    verifySession();
  }, [verifySession]);

  // Tab khác đăng xuất/đăng nhập hoặc sửa localStorage => xác thực lại với Backend
  useEffect(() => {
    const onStorage = (e) => {
      if (e.key === "token" || e.key === "user" || e.key === null) {
        verifySession();
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [verifySession]);

  const login = (token, userData) => {
    localStorage.setItem("token", token);
    localStorage.setItem("user", JSON.stringify(userData));
    setUser(userData);
    setAuthLoading(false);
  };

  // Cập nhật một phần thông tin hiển thị của user (không cho phép ghi đè role từ client)
  const updateUser = (patch) => {
    const { role: _ignoredRole, ...safePatch } = patch || {};
    setUser((prev) => {
      if (!prev) return prev;
      const next = { ...prev, ...safePatch };
      localStorage.setItem("user", JSON.stringify(next));
      return next;
    });
  };

  const logout = () => {
    localStorage.removeItem("token");
    localStorage.removeItem("user");
    setUser(null);
    setAuthLoading(false);
  };

  return (
    <AuthContext.Provider value={{ user, authLoading, login, logout, updateUser, refreshUser: verifySession }}>
      {children}
    </AuthContext.Provider>
  );
}
