import express from "express";
import cors from "cors";
import {
  authRouter, movieRouter, reviewRouter, comboRouter, showtimeRouter,
  bookingRouter, paymentRouter, statsRouter, cinemaRouter, userRouter, adminRouter, supportRouter,
} from "./routes/index.js";
import { errorHandler, notFound } from "./middleware/error.js";
import { apiLimiter, sanitizeInput, securityHeaders } from "./middleware/security.js";

const app = express();
app.disable("x-powered-by");
if (process.env.TRUST_PROXY === "true") {
  app.set("trust proxy", 1);
}

const origins = (process.env.FRONTEND_URL || "http://localhost:3000,http://localhost:5173").split(",").map((s) => s.trim());
app.use(securityHeaders);
const isLocalhost = (o) => /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o || "");
app.use(cors({
  origin: (origin, cb) => {
    if (!origin) return cb(null, true);
    if (origins.includes(origin)) return cb(null, true);
    if (process.env.NODE_ENV !== "production" && isLocalhost(origin)) return cb(null, true);
    return cb(null, false);
  },
  credentials: true,
}));
app.use(express.json({ limit: "256kb" }));
app.use(sanitizeInput);
app.use("/api", apiLimiter);

app.get("/", (_req, res) => res.json({ name: "PTIT Cinema API", status: "ok" }));
app.get("/api/health", (_req, res) => res.json({ success: true, uptime: process.uptime() }));

app.use("/api/auth", authRouter);
app.use("/api/users", userRouter);
app.use("/api/users", authRouter);
app.use("/api/admin", adminRouter);
app.use("/api/movies", movieRouter);
app.use("/api/admin/movies", movieRouter);
app.use("/api/reviews", reviewRouter);
app.use("/api/combos", comboRouter);
app.use("/api/admin/combos", comboRouter);
app.use("/api/showtimes", showtimeRouter);
app.use("/api/admin/showtimes", showtimeRouter);
app.use("/api/bookings", bookingRouter);
app.use("/api/payments", paymentRouter);
app.use("/api/admin/stats", statsRouter);
app.use("/api/stats", statsRouter);
app.use("/api/cinemas", cinemaRouter);
app.use("/api/admin/cinemas", cinemaRouter);
app.use("/api/support", supportRouter);

app.use(notFound);
app.use(errorHandler);

export default app;