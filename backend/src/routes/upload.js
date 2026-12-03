const express = require("express");
const router = express.Router();
const multer = require("multer");
const crypto = require("crypto");
const path = require("path");
const fs = require("fs");
const axios = require("axios");
const FormData = require("form-data");
const os = require("os");
const { authenticate } = require("../middleware/auth");
const { uploadRateLimiter } = require("../middleware/security");
const { sniffMime } = require("../utils/documentVault");

// M-05: Per-user rolling upload quota (files & bytes per 24h) and signed local URLs
const UPLOAD_QUOTA_WINDOW_MS = 24 * 60 * 60 * 1000;
const DEFAULT_MAX_FILES_PER_WINDOW = 25;
const DEFAULT_MAX_BYTES_PER_WINDOW = 25 * 1024 * 1024; // 25 MB
const DEFAULT_SIGNED_URL_TTL_SECONDS = 15 * 60; // 15 minutes
const ALLOWED_UPLOAD_MIMES = new Set(["image/jpeg", "image/png", "image/webp", "application/pdf"]);

// userId -> Array<{ ts: number, bytes: number }>
const userUploadUsage = new Map();

function getUploadQuotaLimits() {
  const maxFiles = Number(process.env.UPLOAD_QUOTA_MAX_FILES) || DEFAULT_MAX_FILES_PER_WINDOW;
  const maxBytes = Number(process.env.UPLOAD_QUOTA_MAX_BYTES) || DEFAULT_MAX_BYTES_PER_WINDOW;
  return { maxFiles, maxBytes };
}

function checkAndRecordUploadQuota(userId, bytes, now = Date.now()) {
  const key = String(userId || "anonymous");
  const { maxFiles, maxBytes } = getUploadQuotaLimits();
  const cutoff = now - UPLOAD_QUOTA_WINDOW_MS;
  const recent = (userUploadUsage.get(key) || []).filter((entry) => entry.ts > cutoff);
  const usedBytes = recent.reduce((sum, entry) => sum + entry.bytes, 0);

  if (recent.length + 1 > maxFiles || usedBytes + bytes > maxBytes) {
    userUploadUsage.set(key, recent);
    return {
      allowed: false,
      usedFiles: recent.length,
      usedBytes,
      maxFiles,
      maxBytes,
    };
  }

  recent.push({ ts: now, bytes });
  userUploadUsage.set(key, recent);
  return {
    allowed: true,
    usedFiles: recent.length,
    usedBytes: usedBytes + bytes,
    maxFiles,
    maxBytes,
  };
}

function resetUploadQuotaStore() {
  userUploadUsage.clear();
}

function getUploadSigningSecret() {
  const secret = process.env.UPLOAD_SIGNING_SECRET || process.env.CSRF_SECRET || process.env.JWT_SECRET;
  if (!secret || secret.length < 16) {
    throw new Error("FATAL: Upload URL signing secret is not configured.");
  }
  return secret;
}

function signUploadFilename(filename, ttlSeconds = DEFAULT_SIGNED_URL_TTL_SECONDS, nowSec = Math.floor(Date.now() / 1000)) {
  const safeName = path.basename(String(filename || ""));
  const exp = nowSec + Math.max(60, Number(ttlSeconds) || DEFAULT_SIGNED_URL_TTL_SECONDS);
  const sig = crypto
    .createHmac("sha256", getUploadSigningSecret())
    .update(`${safeName}:${exp}`)
    .digest("hex");
  return { filename: safeName, exp, sig, query: `exp=${exp}&sig=${sig}` };
}

function verifyUploadSignature(filename, exp, sig, nowSec = Math.floor(Date.now() / 1000)) {
  if (!filename || !exp || !sig || typeof sig !== "string") return false;
  const safeName = path.basename(String(filename));
  if (safeName !== filename || safeName.includes("..") || safeName.includes("/") || safeName.includes("\\")) {
    return false;
  }
  const expNum = Number(exp);
  if (!Number.isSafeInteger(expNum) || expNum < nowSec) return false;

  const expected = crypto
    .createHmac("sha256", getUploadSigningSecret())
    .update(`${safeName}:${expNum}`)
    .digest("hex");

  const providedBuf = Buffer.from(sig, "hex");
  const expectedBuf = Buffer.from(expected, "hex");
  if (providedBuf.length !== expectedBuf.length || providedBuf.length === 0) return false;
  return crypto.timingSafeEqual(providedBuf, expectedBuf);
}

// Ensure private uploads directory exists
const UPLOADS_DIR = path.join(__dirname, "../../uploads");
try {
  if (!fs.existsSync(UPLOADS_DIR)) {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  }
} catch (e) {
  console.warn("[upload] Note: Primary uploads directory init:", e.message);
}

/**
 * M-05: Express handler for serving local fallback uploads ONLY with a valid,
 * unexpired HMAC signature (replaces unauthenticated public express.static).
 */
function createSignedUploadsHandler() {
  return (req, res) => {
    const rawName = decodeURIComponent(req.path.replace(/^\/+/, ""));
    const safeName = path.basename(rawName);
    if (!safeName || safeName !== rawName) {
      return res.status(400).json({ error: "Invalid filename" });
    }

    const { exp, sig } = req.query || {};
    if (!verifyUploadSignature(safeName, exp, sig)) {
      return res.status(403).json({ error: "Invalid or expired signed upload URL" });
    }

    const candidatePaths = [
      path.join(UPLOADS_DIR, safeName),
      path.join(os.tmpdir(), "uploads", safeName),
    ];
    const resolved = candidatePaths.find((p) => fs.existsSync(p));
    if (!resolved) {
      return res.status(404).json({ error: "File not found" });
    }

    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, max-age=300");
    return res.sendFile(path.resolve(resolved));
  };
}

// Multer storage — keep file in memory for magic-byte verification & hashing
const storage = multer.memoryStorage();

const fileFilter = (req, file, cb) => {
  const allowed = ["image/jpeg", "image/jpg", "image/png", "image/webp", "application/pdf"];
  if (allowed.includes(file.mimetype)) {
    cb(null, true);
  } else {
    cb(new Error("Only JPEG, PNG, WebP images and PDFs are allowed"), false);
  }
};

const upload = multer({
  storage,
  fileFilter,
  limits: { fileSize: 5 * 1024 * 1024 }, // 5 MB limit
});

/// POST /api/upload — Upload a receipt or document to IPFS via Pinata (or signed private local fallback)
router.post("/", authenticate, uploadRateLimiter, upload.single("file"), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: "No file uploaded" });
  }

  // M-05: Magic-byte verification — reject spoofed MIME types or HTML/SVG payloads
  const detectedMime = sniffMime(req.file.buffer);
  if (!detectedMime || !ALLOWED_UPLOAD_MIMES.has(detectedMime)) {
    return res.status(400).json({
      error: "File contents do not match an allowed JPEG, PNG, WebP image or PDF format.",
    });
  }

  // M-05: Per-user rolling upload quota
  const quota = checkAndRecordUploadQuota(req.user?._id?.toString() || req.ip, req.file.size || req.file.buffer.length);
  if (!quota.allowed) {
    return res.status(429).json({
      error: "UPLOAD_QUOTA_EXCEEDED",
      message: "Daily upload quota exceeded. Please try again later.",
      usedFiles: quota.usedFiles,
      maxFiles: quota.maxFiles,
      usedBytes: quota.usedBytes,
      maxBytes: quota.maxBytes,
    });
  }

  try {
    const pinataJWT = process.env.PINATA_JWT;
    if (!pinataJWT) {
      throw new Error("Pinata JWT not configured");
    }

    // Build FormData to send to Pinata
    const formData = new FormData();
    formData.append("file", req.file.buffer, {
      filename: req.file.originalname,
      contentType: detectedMime,
    });

    const pinataMetadata = JSON.stringify({
      name: `ChainBudget_Upload_${Date.now()}_${req.file.originalname}`,
    });
    formData.append("pinataMetadata", pinataMetadata);

    const pinataOptions = JSON.stringify({
      cidVersion: 1,
    });
    formData.append("pinataOptions", pinataOptions);

    // Upload to Pinata
    const response = await axios.post("https://api.pinata.cloud/pinning/pinFileToIPFS", formData, {
      maxBodyLength: Infinity,
      headers: {
        ...formData.getHeaders(),
        Authorization: `Bearer ${pinataJWT}`,
      },
    });

    const ipfsHash = response.data.IpfsHash;
    const documentUrl = `https://gateway.pinata.cloud/ipfs/${ipfsHash}`;

    // Return public URL and hash
    return res.status(201).json({
      documentUrl,
      documentHash: ipfsHash,
      originalName: req.file.originalname,
      mimeType: detectedMime,
    });
  } catch (err) {
    console.warn("Pinata IPFS upload failed, falling back to signed private storage:", err?.response?.data || err.message);

    // Write to private local disk with signed URL gating (M-05)
    const safeName = path.basename(req.file.originalname).replace(/[^a-zA-Z0-9._-]/g, "_");
    const localFilename = `${Date.now()}_${crypto.randomBytes(6).toString("hex")}_${safeName}`;

    let targetDir = UPLOADS_DIR;
    try {
      if (!fs.existsSync(targetDir)) {
        fs.mkdirSync(targetDir, { recursive: true });
      }
      fs.accessSync(targetDir, fs.constants.W_OK);
    } catch {
      targetDir = path.join(os.tmpdir(), "uploads");
      if (!fs.existsSync(targetDir)) {
        fs.mkdirSync(targetDir, { recursive: true });
      }
    }

    const localFilePath = path.join(targetDir, localFilename);
    fs.writeFileSync(localFilePath, req.file.buffer);
    const signed = signUploadFilename(localFilename);
    const signedPath = `/uploads/${localFilename}?${signed.query}`;
    const localUrl = `${req.protocol}://${req.get("host")}${signedPath}`;

    // For small verified raster images under 1.5MB, allow self-contained Data URI
    const isSmallImage = detectedMime.startsWith("image/") && req.file.size <= 1.5 * 1024 * 1024;
    const documentUrl = isSmallImage
      ? `data:${detectedMime};base64,${req.file.buffer.toString("base64")}`
      : localUrl;

    return res.status(201).json({
      documentUrl,
      localUrl,
      signedPath,
      expiresAt: new Date(signed.exp * 1000).toISOString(),
      documentHash: "local_" + crypto.randomBytes(8).toString("hex"),
      originalName: req.file.originalname,
      mimeType: detectedMime,
      isLocal: true,
      warning: "File stored via signed private fallback.",
    });
  }
});

router.signUploadFilename = signUploadFilename;
router.verifyUploadSignature = verifyUploadSignature;
router.createSignedUploadsHandler = createSignedUploadsHandler;
router.checkAndRecordUploadQuota = checkAndRecordUploadQuota;
router.resetUploadQuotaStore = resetUploadQuotaStore;

module.exports = router;
