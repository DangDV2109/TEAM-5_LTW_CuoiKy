import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { Provider } from "react-redux";
import store from "./store/store";
import { AuthProvider } from "./context/AuthContext";
import { BookingProvider } from "./context/BookingContext";
import App from "./App";
import { loadMoviesFromApi } from "./api/moviesStore";
import "./index.css";

// Tải phim từ backend trước khi hiển thị để các trang không nháy dữ liệu tĩnh cũ (lỗi mạng vẫn hiển thị app)
loadMoviesFromApi().finally(() => ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <Provider store={store}>
      <BrowserRouter>
        <AuthProvider>
          <BookingProvider>
            <App />
          </BookingProvider>
        </AuthProvider>
      </BrowserRouter>
    </Provider>
  </React.StrictMode>
));
