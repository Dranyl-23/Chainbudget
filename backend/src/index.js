require("dotenv").config();
const dns = require("dns");
try {
  dns.setServers(["8.8.8.8", "8.8.4.4", "1.1.1.1"]);
} catch (e) {
  // Fallback if DNS server configuration is restricted
}
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const morgan = require("morgan");
const mongoose = require("mongoose");
const path = require("path");
const http = require("http");
const { Server } = require("socket.io");

const authRoutes = require("./routes/auth");
const orgRoutes = require("./routes/organizations");
const userRoutes = require("./routes/users");
const transactionRoutes = require("./routes/transactions");
const approvalRoutes = require("./routes/approvals");
const reportRoutes = require("./routes/reports");
const auditRoutes = require("./routes/audit");
const budgetRoutes = require("./routes/budget");
const uploadRoutes = require("./routes/upload");
const adminRoutes = require("./routes/admin");
const daoRoutes = require("./routes/dao");
const publicRoutes = require("./routes/public");
const notificationRoutes = require("./routes/notifications");
const aiRoutes = require("./routes/ai");
const feedbackRoutes = require("./routes/feedback");
const chatRoutes = require("./routes/chat");
const orgApplicationRoutes = require("./routes/orgApplications");
const { generalRateLimiter, csrfProtection } = require("./middleware/security");

const app = express();
// Enable trust proxy so rate limiter works behind Render's load balancer
app.set("trust proxy", 1);

const PORT = process.env.PORT || 5001;

// ── WebSocket Server ──────────────────────────────────────────────────────────
const { isAllowedCorsOrigin } = require("./utils/corsOrigins");
const server = http.createServer(app);
const socketAllowedOrigins = [
  process.env.FRONTEND_URL || "http://localhost:3000",
  "https://chainbudget-dranyl-23s-projects.vercel.app",
  "https://chainbudget.vercel.app",
  "https://www.chainbudget.cc",
  "http://localhost:3000",
  "http://localhost:8081",
];
const io = new Server(server, {
  cors: {
    origin: (origin, callback) => {
      if (isAllowedCorsOrigin(origin, socketAllowedOrigins)) {
        return callback(null, true);
      }
      return callback(new Error("Origin not allowed by WebSocket CORS"));
    },
    methods: ["GET", "POST"],
    credentials: true,
  },
  transports: ["polling", "websocket"],
  allowEIO3: true,
  pingTimeout: 60000,
  pingInterval: 25000,
});
app.set("io", io);

// Initialize Redis multi-server adapter and L1 cache service
const redisService = require("./services/redis");
redisService.initRedisAdapter(io);
app.set("redisService", redisService);

const { verifyChainBudgetJWT, verifyAsgardeoJWT } = require("./middleware/auth");
const { verifyAndConsumeSocketTicket } = require("./utils/socketTicket");

function getTicketRedisClient() {
  return typeof redisService.getClient === "function" ? redisService.getClient() : null;
}

async function authenticateSocketToken(token) {
  if (!token || token === "undefined" || token === "null") return null;

  // 1. ChainBudget internal JWT (mobile / wallet)
  try {
    const cbPayload = verifyChainBudgetJWT(token);
    if (cbPayload && cbPayload.sub) {
      return { userId: cbPayload.sub, source: "chainbudget" };
    }
  } catch {}

  // 2. Asgardeo RS256 JWT (browser OIDC)
  if (token.includes(".")) {
    try {
      const asgardeoPayload = await verifyAsgardeoJWT(token);
      if (asgardeoPayload && asgardeoPayload.sub) {
        return { userId: asgardeoPayload.sub, source: "asgardeo" };
      }
    } catch {}
  }

  // 3. Asgardeo UserInfo endpoint fallback (opaque tokens)
  try {
    const asgardeoBase = process.env.ASGARDEO_BASE_URL || "https://api.asgardeo.io/t/orgs3xfu";
    const response = await fetch(`${asgardeoBase}/oauth2/userinfo`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (response.ok) {
      const data = await response.json();
      if (data && data.sub) {
        return { userId: data.sub, source: "asgardeo" };
      }
    }
  } catch {}

  return null;
}

// Resilient WebSocket authentication (H-05: supports short-lived ticket, HttpOnly cookie, mobile JWT, or anonymous listening)
io.use(async (socket, next) => {
  // 1. Prefer short-lived single-use WebSocket ticket (browser clients — never exposes session JWT to JS)
  const rawTicket = socket.handshake.auth?.ticket;
  if (rawTicket && typeof rawTicket === "string") {
    const ticketResult = await verifyAndConsumeSocketTicket(rawTicket, getTicketRedisClient());
    if (ticketResult) {
      socket.userId = ticketResult.userId;
      socket.authSource = ticketResult.source;
      return next();
    }
  }

  let token = socket.handshake.auth?.token || socket.handshake.query?.token;
  if (!token || token === "undefined" || token === "null") {
    const cookieHeader = socket.handshake.headers?.cookie;
    if (cookieHeader) {
      const match = cookieHeader.match(/(?:^|;\s*)(?:cb_session|jwt)=([^;]+)/);
      if (match) {
        token = decodeURIComponent(match[1])?.trim();
      }
    }
  }

  if (token && token !== "undefined" && token !== "null") {
    const authResult = await authenticateSocketToken(token);
    if (authResult) {
      socket.userId = authResult.userId;
      socket.authSource = authResult.source;
    }
  }

  // Allow socket to connect even if unauthenticated (read-only for public org rooms).
  // All write actions (sending messages, reactions, pin) strictly require REST API auth.
  if (!socket.userId) {
    socket.userId = null;
    socket.authSource = "anonymous";
  }

  return next();
});

// Cluster-wide presence tracking per organization (backed by Redis or in-memory fallback)
const userActiveSockets = new Map(); // mongoUserId -> Set<socketId>

async function broadcastOrgOnline(orgId) {
  const onlineUserIds = await redisService.getOrgOnlineUsers(orgId);
  io.to(`org:${orgId}`).emit("org_online_users", {
    orgId,
    onlineUserIds,
  });
}

app.set("getOrgOnlineUsers", (orgId) => redisService.getOrgOnlineUsersSync(orgId));
app.set("getOrgOnlineUsersAsync", (orgId) => redisService.getOrgOnlineUsers(orgId));

io.on("connection", async (socket) => {
  console.log("Client connected via WebSocket:", socket.id, "user:", socket.userId, "source:", socket.authSource);

  let mongoUserId = null;
  const userOrgIds = new Set();

  async function bindUserToSocket(userId, authSource) {
    if (!userId) return;
    socket.userId = userId;
    socket.authSource = authSource;
    socket.join(`user:${userId}`);

    // Load org memberships from DB using the correct identifier per auth source
    try {
      const User = require("./models/User");
      let user;
      if (authSource === "chainbudget" || authSource === "ticket") {
        // Mobile JWT or short-lived browser ticket: userId is a MongoDB _id
        user = await User.findById(userId).select("_id memberships").lean();
      } else {
        // Browser cookie/Asgardeo JWT: userId is an Asgardeo sub
        user = await User.findOne({ asgardeoId: userId }).select("_id memberships").lean();
      }
      if (user) {
        mongoUserId = user._id.toString();
        socket.mongoUserId = mongoUserId;
        socket.join(`user:${mongoUserId}`);

        // Track socket connection for this user
        if (!userActiveSockets.has(mongoUserId)) {
          userActiveSockets.set(mongoUserId, new Set());
        }
        userActiveSockets.get(mongoUserId).add(socket.id);

        if (user.memberships) {
          for (const m of user.memberships.filter((m) => m.isActive)) {
            const orgId = (m.organization?._id || m.organization).toString();
            userOrgIds.add(orgId);
            socket.join(`org:${orgId}`);
            await redisService.addOrgOnlineUser(orgId, mongoUserId);
            void broadcastOrgOnline(orgId);
          }
        }
        socket.emit("authenticated", { userId: mongoUserId });
      }
    } catch (err) {
      console.error("[socket:bindUserToSocket]", err);
    }
  }

  if (socket.userId) {
    void bindUserToSocket(socket.userId, socket.authSource);
  }

  // Dynamic in-flight authentication (supports short-lived ticket or mobile JWT)
  socket.on("authenticate", async (data) => {
    const rawTicket = typeof data === "object" && data !== null ? data.ticket : null;
    if (rawTicket && typeof rawTicket === "string") {
      const ticketResult = await verifyAndConsumeSocketTicket(rawTicket, getTicketRedisClient());
      if (ticketResult) {
        await bindUserToSocket(ticketResult.userId, ticketResult.source);
        return;
      }
    }

    const rawToken = typeof data === "string" ? data : data?.token;
    if (rawToken) {
      const authResult = await authenticateSocketToken(rawToken);
      if (authResult) {
        await bindUserToSocket(authResult.userId, authResult.source);
      }
    }
  });

  // Dynamic room joining for organizations (authenticated & membership-verified only)
  socket.on("join_org", async (orgId) => {
    if (orgId) {
      const strOrgId = orgId.toString();
      let isAuthorized = userOrgIds.has(strOrgId);

      if (!isAuthorized && mongoUserId) {
        try {
          const dbUser = await User.findById(mongoUserId).select("memberships isSuperAdmin").lean();
          if (dbUser) {
            isAuthorized =
              Boolean(dbUser.isSuperAdmin) ||
              Boolean(
                dbUser.memberships &&
                  dbUser.memberships.some(
                    (m) => m.isActive && (m.organization?._id || m.organization)?.toString() === strOrgId
                  )
              );
          }
        } catch (err) {
          console.error("[socket:join_org] Membership verification failed:", err.message);
        }
      }

      if (!isAuthorized) {
        socket.emit("org_join_denied", {
          orgId: strOrgId,
          error: "Access denied: active organization membership required",
        });
        return;
      }

      socket.join(`org:${strOrgId}`);
      userOrgIds.add(strOrgId);
      if (mongoUserId) {
        await redisService.addOrgOnlineUser(strOrgId, mongoUserId);
        await broadcastOrgOnline(strOrgId);
      }
      console.log(`[socket] Socket ${socket.id} explicitly joined org:${strOrgId}`);
    }
  });

  socket.on("get_org_online", async (orgId) => {
    if (orgId) {
      const strOrgId = orgId.toString();
      if (!userOrgIds.has(strOrgId)) return;
      const onlineUserIds = await redisService.getOrgOnlineUsers(strOrgId);
      socket.emit("org_online_users", {
        orgId: strOrgId,
        onlineUserIds,
      });
    }
  });

  socket.on("leave_org", async (orgId) => {
    if (orgId) {
      const strOrgId = orgId.toString();
      socket.leave(`org:${strOrgId}`);
      userOrgIds.delete(strOrgId);
      if (mongoUserId) {
        await redisService.removeOrgOnlineUser(strOrgId, mongoUserId);
        await broadcastOrgOnline(strOrgId);
      }
    }
  });

  socket.on("disconnect", async () => {
    console.log("Client disconnected:", socket.id);
    if (mongoUserId) {
      const userSockets = userActiveSockets.get(mongoUserId);
      if (userSockets) {
        userSockets.delete(socket.id);
        if (userSockets.size === 0) {
          userActiveSockets.delete(mongoUserId);
          // User is offline across all tabs / devices
          for (const orgId of userOrgIds) {
            await redisService.removeOrgOnlineUser(orgId, mongoUserId);
            await broadcastOrgOnline(orgId);
          }
        }
      }
    }
  });
});

// ── Middleware ────────────────────────────────────────────────────────────────
app.use(helmet({ 
  crossOriginResourcePolicy: { policy: "cross-origin" },
  // H-6 Fix: Enable HSTS in production, disable in dev
  hsts: process.env.NODE_ENV === "production" ? { maxAge: 31536000, includeSubDomains: true } : false 
}));
const allowedOrigins = [
  process.env.FRONTEND_URL || "http://localhost:3000",
  "https://chainbudget-dranyl-23s-projects.vercel.app",
  "https://chainbudget.vercel.app",
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  "capacitor://localhost",
  "http://localhost",
  "http://localhost:8081",
];

app.use(cors({
  origin: (origin, callback) => {
    if (isAllowedCorsOrigin(origin, allowedOrigins)) {
      return callback(null, true);
    }
    console.warn(`[CORS] Blocked request from origin: ${origin}`);
    return callback(new Error("Origin not allowed by CORS"));
  },
  credentials: true,
}));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ limit: '10mb', extended: true }));

// GAP-18: Safe MongoDB operator ($ and .) sanitizer that does not reassign req.query getter
function sanitizeMongoObject(obj) {
  if (!obj || typeof obj !== "object") return;
  for (const key of Object.keys(obj)) {
    if (key.startsWith("$") || key.includes(".")) {
      delete obj[key];
    } else if (typeof obj[key] === "object") {
      sanitizeMongoObject(obj[key]);
    }
  }
}

app.use((req, res, next) => {
  if (req.body && typeof req.body === "object") sanitizeMongoObject(req.body);
  if (req.params && typeof req.params === "object") sanitizeMongoObject(req.params);
  if (req.query && typeof req.query === "object") {
    try {
      sanitizeMongoObject(req.query);
    } catch (_) {}
  }
  next();
});

// ── Static file serving for uploaded receipts & avatars ─────────────────────
const os = require("os");
app.use("/uploads", express.static(path.join(__dirname, "../uploads")));
app.use("/uploads", express.static(path.join(os.tmpdir(), "uploads")));

// ── Security Middleware ───────────────────────────────────────────────────────
// Apply general rate limiting to all API routes
app.use("/api/", generalRateLimiter);

// Apply CSRF protection to all POST/PUT/DELETE requests (except auth endpoints)
app.use("/api/", csrfProtection);

// ── Routes ────────────────────────────────────────────────────────────────────
app.use("/api/auth", authRoutes);
app.use("/api/organizations", orgRoutes);
app.use("/api/users", userRoutes);
app.use("/api/transactions", transactionRoutes);
app.use("/api/approvals", approvalRoutes);
app.use("/api/reports", reportRoutes);
app.use("/api/audit", auditRoutes);
app.use("/api/budget", budgetRoutes);
app.use("/api/upload", uploadRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/dao", daoRoutes);
app.use("/api/public", publicRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/ai", aiRoutes);
app.use("/api/feedback", feedbackRoutes);
app.use("/api/chat", chatRoutes);
app.use("/api/org-applications", orgApplicationRoutes);

// ── Health check ──────────────────────────────────────────────────────────────
app.get("/api/health", (req, res) => {
  res.json({ status: "ok", timestamp: new Date().toISOString() });
});

// ── 404 handler ───────────────────────────────────────────────────────────────
app.use((req, res) => {
  res.status(404).json({ error: "Route not found" });
});

// ── Error handler (H-7: Don't leak internal details) ──────────────────────────
app.use((err, req, res, next) => {
  console.error(`[ERROR] ${req.method} ${req.path}:`, err.stack || err);
  const isProd = process.env.NODE_ENV === "production";
  // Multer errors (wrong file type, file too large) → always return 400 with reason
  const isMulterError = err.code === 'LIMIT_FILE_SIZE' ||
    (err.message && (err.message.startsWith('Only') || err.message.includes('allowed')));
  if (isMulterError) {
    return res.status(400).json({ error: err.message || 'File upload error' });
  }
  res.status(err.status || 500).json({
    error: isProd ? "Internal Server Error" : (err.message || "Internal Server Error"),
  });
});

// ── Database & server start ───────────────────────────────────────────────────
const { validateMongoUri } = require("./utils/validateMongoUri");
const mongoUri = process.env.MONGO_URI || process.env.MONGODB_URI;
const mongoValidation = validateMongoUri(mongoUri);

if (!mongoValidation.ok) {
  console.error(mongoValidation.reason);
  console.error("Please configure a valid MONGO_URI with an explicit database name (e.g. /chainbudget) in your environment.");
  process.exit(1);
}

mongoose
  .connect(mongoUri, {
    maxPoolSize: 50,
    minPoolSize: 5,
    serverSelectionTimeoutMS: 5000,
    socketTimeoutMS: 45000,
    family: 4, // Force IPv4 to prevent IPv6 DNS stalls on cloud providers
  })
  .then(() => {
    console.log("Connected to MongoDB (Pool: min=5, max=50)");
    server.listen(PORT, "0.0.0.0", () => {
      console.log(`ChainBudget API running on http://0.0.0.0:${PORT} (http://localhost:${PORT})`);
      // Start Asynchronous Blockchain Auto-Retry Reconciliation Worker
      const { startBlockchainSyncWorker } = require("./services/blockchainSyncWorker");
      startBlockchainSyncWorker(io);
    });
  })
  .catch((err) => {
    console.error("MongoDB connection error:", err.message);
    process.exit(1);
  });

module.exports = app;
