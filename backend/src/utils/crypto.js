const crypto = require("crypto");
require("dotenv").config();

const GCM_ALGORITHM = "aes-256-gcm";
const CBC_ALGORITHM = "aes-256-cbc";
const GCM_IV_BYTES = 12;
const GCM_AUTH_TAG_BYTES = 16;
const V3_SALT_BYTES = 16;
const MASTER_KDF_SALT = Buffer.from("chainbudget:master-key-salt:v1", "utf8");
const MASTER_KDF_INFO = "chainbudget:master-key:v1";
const V3_HKDF_INFO = "chainbudget:wallet-secret:v3";

function resolveSecret(customSecret) {
  const secret = customSecret !== undefined ? customSecret : process.env.ENCRYPTION_SECRET;
  if (!secret || typeof secret !== "string" || secret.trim().length === 0) {
    throw new Error("FATAL: ENCRYPTION_SECRET must be a non-empty string.");
  }
  return secret.trim();
}

// ── Key Derivation ─────────────────────────────────────────────────────────────
/**
 * L-21: Derives a 32-byte (256-bit) key via salted HKDF-SHA256 instead of unsalted SHA-256.
 * @param {string} [customSecret]
 * @returns {Buffer} 32-byte derived key
 */
function getMasterKey(customSecret) {
  const secret = resolveSecret(customSecret);
  return Buffer.from(
    crypto.hkdfSync("sha256", Buffer.from(secret, "utf8"), MASTER_KDF_SALT, MASTER_KDF_INFO, 32)
  );
}

/**
 * Derives a per-ciphertext 32-byte key via HKDF-SHA256 with a random 16-byte salt (v3).
 * @param {string} secret
 * @param {Buffer} salt
 * @returns {Buffer}
 */
function deriveV3Key(secret, salt) {
  return Buffer.from(
    crypto.hkdfSync("sha256", Buffer.from(secret, "utf8"), salt, V3_HKDF_INFO, 32)
  );
}

/**
 * Legacy v2 SHA-256 key derivation — retained strictly for decrypting pre-L-21 `v2:` rows.
 * @param {string} secret
 * @returns {Buffer}
 */
function deriveLegacyV2Key(secret) {
  return crypto.createHash("sha256").update(secret).digest();
}

/**
 * Derives a legacy CBC key using scrypt and salt (migration opt-in only).
 * @param {string} secret
 * @param {string} salt
 * @returns {Buffer}
 */
function deriveLegacyKey(secret, salt) {
  return crypto.scryptSync(secret, salt, 32);
}

// ── Encryption ─────────────────────────────────────────────────────────────────
/**
 * L-21: Encrypts sensitive text using authenticated AES-256-GCM with per-ciphertext
 * salted HKDF-SHA256 key derivation and enforced 16-byte authentication tag (v3 format).
 * Produces format: `v3:saltHex:ivHex:authTagHex:encryptedHex`
 *
 * @param {string} text - Plain text to encrypt (e.g. private key, mnemonic)
 * @param {string} [customSecret] - Optional secret override (for tests/migration)
 * @returns {string|null} Versioned ciphertext string
 */
function encrypt(text, customSecret) {
  if (!text) return null;
  if (typeof text !== "string") {
    text = String(text);
  }

  const secret = resolveSecret(customSecret);
  const salt = crypto.randomBytes(V3_SALT_BYTES);
  const key = deriveV3Key(secret, salt);
  const iv = crypto.randomBytes(GCM_IV_BYTES);
  const cipher = crypto.createCipheriv(GCM_ALGORITHM, key, iv, {
    authTagLength: GCM_AUTH_TAG_BYTES,
  });

  let encrypted = cipher.update(text, "utf8", "hex");
  encrypted += cipher.final("hex");

  const authTag = cipher.getAuthTag();
  if (authTag.length !== GCM_AUTH_TAG_BYTES) {
    throw new Error("Unexpected GCM authentication tag length");
  }

  return `v3:${salt.toString("hex")}:${iv.toString("hex")}:${authTag.toString("hex")}:${encrypted}`;
}

// ── Decryption ─────────────────────────────────────────────────────────────────
/**
 * Decrypts ciphertext, supporting:
 * - `v3:saltHex:ivHex:authTagHex:encryptedHex` (AES-256-GCM + per-record HKDF-SHA256 salt, 16-byte tag)
 * - `v2:ivHex:authTagHex:encryptedHex`         (AES-256-GCM legacy SHA-256 key, 16-byte tag enforced)
 * - Legacy unauthenticated CBC (v1/v0) is RETIRED by default (L-21) and only permitted
 *   when `ALLOW_LEGACY_CBC_DECRYPT === "true"` or `options.allowLegacyCbc === true` during migration.
 *
 * @param {string} cipherText - Ciphertext string
 * @param {string} [customSecret] - Optional secret override (for tests/migration)
 * @param {{ allowLegacyCbc?: boolean }} [options]
 * @returns {string|null} Decrypted plain text
 */
function decrypt(cipherText, customSecret, options = {}) {
  if (!cipherText) return null;
  if (typeof cipherText !== "string") {
    throw new Error("Invalid ciphertext: must be a string");
  }

  const secret = resolveSecret(customSecret);
  const parts = cipherText.split(":");

  // ── Format v3: Salted HKDF-SHA256 + AES-256-GCM (`v3:salt:iv:authTag:ciphertext`) ─
  if (parts.length === 5 && parts[0] === "v3") {
    const [, saltHex, ivHex, authTagHex, encryptedHex] = parts;
    const salt = Buffer.from(saltHex, "hex");
    const iv = Buffer.from(ivHex, "hex");
    const authTag = Buffer.from(authTagHex, "hex");
    const encryptedText = Buffer.from(encryptedHex, "hex");

    if (salt.length !== V3_SALT_BYTES) {
      throw new Error("Invalid ciphertext: v3 salt must be 16 bytes");
    }
    if (iv.length !== GCM_IV_BYTES) {
      throw new Error("Invalid ciphertext: GCM IV must be 12 bytes");
    }
    if (authTag.length !== GCM_AUTH_TAG_BYTES) {
      throw new Error("Invalid ciphertext: GCM authentication tag must be 16 bytes");
    }

    const key = deriveV3Key(secret, salt);
    const decipher = crypto.createDecipheriv(GCM_ALGORITHM, key, iv, {
      authTagLength: GCM_AUTH_TAG_BYTES,
    });
    decipher.setAuthTag(authTag);

    let decrypted = decipher.update(encryptedText, undefined, "utf8");
    decrypted += decipher.final("utf8");
    return decrypted;
  }

  // ── Format v2: Legacy AES-256-GCM (`v2:iv:authTag:ciphertext`) ──────────────
  if (parts.length === 4 && parts[0] === "v2") {
    const [, ivHex, authTagHex, encryptedHex] = parts;
    const iv = Buffer.from(ivHex, "hex");
    const authTag = Buffer.from(authTagHex, "hex");
    const encryptedText = Buffer.from(encryptedHex, "hex");

    if (iv.length !== GCM_IV_BYTES) {
      throw new Error("Invalid ciphertext: GCM IV must be 12 bytes");
    }
    if (authTag.length !== GCM_AUTH_TAG_BYTES) {
      throw new Error("Invalid ciphertext: GCM authentication tag must be 16 bytes");
    }

    const key = deriveLegacyV2Key(secret);
    const decipher = crypto.createDecipheriv(GCM_ALGORITHM, key, iv, {
      authTagLength: GCM_AUTH_TAG_BYTES,
    });
    decipher.setAuthTag(authTag);

    let decrypted = decipher.update(encryptedText, undefined, "utf8");
    decrypted += decipher.final("utf8");
    return decrypted;
  }

  // ── Legacy CBC Formats (v1 3-part / v0 2-part) — RETIRED BY DEFAULT (L-21) ─
  if (parts.length === 3 || parts.length === 2) {
    const allowLegacyCbc =
      Boolean(options.allowLegacyCbc) || process.env.ALLOW_LEGACY_CBC_DECRYPT === "true";
    if (!allowLegacyCbc) {
      throw new Error(
        "Legacy unauthenticated AES-CBC ciphertext format is retired. Re-encrypt records with v3 AES-256-GCM (set ALLOW_LEGACY_CBC_DECRYPT=true only during offline migration)."
      );
    }

    if (parts.length === 3) {
      const [salt, ivHex, encryptedHex] = parts;
      const iv = Buffer.from(ivHex, "hex");
      const encryptedText = Buffer.from(encryptedHex, "hex");

      try {
        const key1 = deriveLegacyKey(secret, salt);
        const decipher = crypto.createDecipheriv(CBC_ALGORITHM, key1, iv);
        let decrypted = decipher.update(encryptedText, undefined, "utf8");
        decrypted += decipher.final("utf8");
        if (decrypted) return decrypted;
      } catch {
        // fall through to legacy sha256 strategy
      }

      try {
        const key2 = deriveLegacyV2Key(secret);
        const decipher = crypto.createDecipheriv(CBC_ALGORITHM, key2, iv);
        let decrypted = decipher.update(encryptedText, undefined, "utf8");
        decrypted += decipher.final("utf8");
        if (decrypted) return decrypted;
      } catch {
        // fall through to throw
      }

      throw new Error("Unable to decrypt legacy ciphertext: key mismatch or corrupted data");
    }

    const [ivHex, encryptedHex] = parts;
    const iv = Buffer.from(ivHex, "hex");
    const encryptedText = Buffer.from(encryptedHex, "hex");

    try {
      const key1 = deriveLegacyKey(secret, "salt");
      const decipher = crypto.createDecipheriv(CBC_ALGORITHM, key1, iv);
      let decrypted = decipher.update(encryptedText, undefined, "utf8");
      decrypted += decipher.final("utf8");
      if (decrypted) return decrypted;
    } catch {
      // fall through
    }

    try {
      const key2 = deriveLegacyV2Key(secret);
      const decipher = crypto.createDecipheriv(CBC_ALGORITHM, key2, iv);
      let decrypted = decipher.update(encryptedText, undefined, "utf8");
      decrypted += decipher.final("utf8");
      if (decrypted) return decrypted;
    } catch {
      // fall through
    }

    throw new Error("Unable to decrypt legacy ciphertext: key mismatch or corrupted data");
  }

  throw new Error("Unsupported or corrupted ciphertext format");
}

module.exports = {
  encrypt,
  decrypt,
  getMasterKey,
  GCM_IV_BYTES,
  GCM_AUTH_TAG_BYTES,
  V3_SALT_BYTES,
};
