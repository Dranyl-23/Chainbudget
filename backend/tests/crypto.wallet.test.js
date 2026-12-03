const { test, describe } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");

// Ensure test encryption secret is configured
process.env.ENCRYPTION_SECRET = "chainbudget-test-encryption-key-32chars!";

const { encrypt, decrypt, getMasterKey } = require("../src/utils/crypto");

describe("Wallet Cryptographic Engine (AES-256-GCM & Backward Compatibility)", () => {
  const samplePrivateKey = "0x4f3edf983ac636a65a842ce7c78d9aa706d3b113bce9c46f30d7d21715b23b1d";
  const sampleMnemonic = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";

  test("getMasterKey returns a 32-byte Buffer from configured secret", () => {
    const key = getMasterKey();
    assert.ok(Buffer.isBuffer(key), "Key must be a Buffer");
    assert.equal(key.length, 32, "Key must be exactly 32 bytes (256-bit)");
  });

  test("getMasterKey throws fatal error when secret is missing or empty", () => {
    assert.throws(
      () => getMasterKey(""),
      /FATAL: ENCRYPTION_SECRET must be a non-empty string/
    );
  });

  test("encrypt produces versioned v3 salted-HKDF AES-256-GCM format (v3:salt:iv:authTag:ciphertext)", () => {
    const encrypted = encrypt(samplePrivateKey);
    assert.ok(typeof encrypted === "string", "Ciphertext must be a string");

    const parts = encrypted.split(":");
    assert.equal(parts.length, 5, "Must contain 5 colon-separated parts");
    assert.equal(parts[0], "v3", "Version prefix must be 'v3'");
    assert.equal(parts[1].length, 32, "HKDF salt must be 16 bytes (32 hex characters)");
    assert.equal(parts[2].length, 24, "IV must be 12 bytes (24 hex characters)");
    assert.equal(parts[3].length, 32, "Auth tag must be 16 bytes (32 hex characters)");
    assert.ok(parts[4].length > 0, "Ciphertext payload must be non-empty");
  });

  test("roundtrip encryption and decryption for private keys", () => {
    const encrypted = encrypt(samplePrivateKey);
    const decrypted = decrypt(encrypted);
    assert.equal(decrypted, samplePrivateKey, "Decrypted private key must match original exactly");
  });

  test("roundtrip encryption and decryption for 12-word recovery phrases", () => {
    const encrypted = encrypt(sampleMnemonic);
    const decrypted = decrypt(encrypted);
    assert.equal(decrypted, sampleMnemonic, "Decrypted mnemonic must match original exactly");
  });

  test("encrypting the same plaintext twice produces different ciphertexts (random salts & IVs)", () => {
    const enc1 = encrypt(samplePrivateKey);
    const enc2 = encrypt(samplePrivateKey);
    assert.notEqual(enc1, enc2, "Each encryption must use a unique random salt and IV");
    assert.equal(decrypt(enc1), decrypt(enc2), "Both ciphertexts decrypt to the same plaintext");
  });

  test("AEAD tampering resistance: modified ciphertext fails authentication", () => {
    const encrypted = encrypt(samplePrivateKey);
    const parts = encrypted.split(":");

    // Tamper with the last byte of the ciphertext hex
    const lastChar = parts[4].slice(-1);
    const tamperedChar = lastChar === "a" ? "b" : "a";
    parts[4] = parts[4].slice(0, -1) + tamperedChar;
    const tampered = parts.join(":");

    assert.throws(
      () => decrypt(tampered),
      /Unsupported state or unable to authenticate data|authentication tag/i,
      "Tampered ciphertext must fail AEAD authentication"
    );
  });

  test("AEAD tampering resistance: modified auth tag fails authentication", () => {
    const encrypted = encrypt(samplePrivateKey);
    const parts = encrypted.split(":");

    // Invert the first character of auth tag
    const firstChar = parts[3][0];
    parts[3] = (firstChar === "0" ? "1" : "0") + parts[3].slice(1);
    const tampered = parts.join(":");

    assert.throws(
      () => decrypt(tampered),
      /Unsupported state or unable to authenticate data|authentication tag/i,
      "Tampered auth tag must fail AEAD authentication"
    );
  });

  test("L-21: truncated GCM auth tag (< 16 bytes) is rejected on both v3 and v2", () => {
    const encrypted = encrypt(samplePrivateKey);
    const parts = encrypted.split(":");
    parts[3] = parts[3].slice(0, 24); // 12-byte truncated tag
    assert.throws(
      () => decrypt(parts.join(":")),
      /authentication tag must be 16 bytes/i
    );

    // Also test legacy v2 format with truncated tag
    const v2Key = crypto.createHash("sha256").update(process.env.ENCRYPTION_SECRET).digest();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", v2Key, iv, { authTagLength: 16 });
    let ct = cipher.update(samplePrivateKey, "utf8", "hex");
    ct += cipher.final("hex");
    const tag = cipher.getAuthTag().toString("hex");
    assert.equal(decrypt(`v2:${iv.toString("hex")}:${tag}:${ct}`), samplePrivateKey);
    assert.throws(
      () => decrypt(`v2:${iv.toString("hex")}:${tag.slice(0, 16)}:${ct}`),
      /authentication tag must be 16 bytes/i
    );
  });

  test("wrong key failure: decrypting with a different secret fails authentication", () => {
    const encrypted = encrypt(samplePrivateKey, "original-secret-key-1234567890123");
    assert.throws(
      () => decrypt(encrypted, "different-wrong-secret-key-999999"),
      /Unsupported state or unable to authenticate data|authentication tag/i,
      "Decryption with incorrect secret must fail authentication"
    );
  });

  test("L-21: legacy unauthenticated CBC v1 (3-part) is retired by default, opt-in for migration only", () => {
    const testSecret = process.env.ENCRYPTION_SECRET;
    const salt = "a1b2c3d4e5f60718";
    const key = crypto.scryptSync(testSecret, salt, 32);
    const iv = crypto.randomBytes(16);
    const cipher = crypto.createCipheriv("aes-256-cbc", key, iv);
    let legacyEncrypted = cipher.update(samplePrivateKey, "utf8", "hex");
    legacyEncrypted += cipher.final("hex");
    const legacyPayload = `${salt}:${iv.toString("hex")}:${legacyEncrypted}`;

    assert.throws(
      () => decrypt(legacyPayload),
      /Legacy unauthenticated AES-CBC ciphertext format is retired/i
    );
    const decrypted = decrypt(legacyPayload, undefined, { allowLegacyCbc: true });
    assert.equal(decrypted, samplePrivateKey, "Legacy v1 CBC decrypts only with explicit migration opt-in");
  });

  test("L-21: legacy unauthenticated CBC v0 (2-part) is retired by default, opt-in for migration only", () => {
    const testSecret = process.env.ENCRYPTION_SECRET;
    const key = crypto.scryptSync(testSecret, "salt", 32);
    const iv = crypto.randomBytes(16);
    const cipher = crypto.createCipheriv("aes-256-cbc", key, iv);
    let legacyEncrypted = cipher.update(sampleMnemonic, "utf8", "hex");
    legacyEncrypted += cipher.final("hex");
    const legacyPayload = `${iv.toString("hex")}:${legacyEncrypted}`;

    assert.throws(
      () => decrypt(legacyPayload),
      /Legacy unauthenticated AES-CBC ciphertext format is retired/i
    );
    const decrypted = decrypt(legacyPayload, undefined, { allowLegacyCbc: true });
    assert.equal(decrypted, sampleMnemonic, "Legacy v0 CBC decrypts only with explicit migration opt-in");
  });

  test("security: source file does NOT contain hardcoded candidate secrets or fallback wordlists", () => {
    const fs = require("fs");
    const path = require("path");
    const source = fs.readFileSync(path.resolve(__dirname, "../src/utils/crypto.js"), "utf8");
    assert.ok(!source.includes("CANDIDATE_SECRETS"), "CANDIDATE_SECRETS must not exist in crypto.js");
    assert.ok(!source.includes("ChainBudget2024!"), "Hardcoded candidate 'ChainBudget2024!' must not exist in crypto.js");
    assert.ok(!source.includes("test-encryption-secret-12345678"), "Hardcoded candidate secret must not exist in crypto.js");
  });

  test("security: decryption fails fast without attempting candidate keys", () => {
    // Encrypt with a key that was previously in CANDIDATE_SECRETS
    const oldSecret = "ChainBudget2024!";
    const encrypted = encrypt(samplePrivateKey, oldSecret);

    // Attempt to decrypt with active ENCRYPTION_SECRET - must fail immediately
    assert.throws(
      () => decrypt(encrypted),
      /Unsupported state or unable to authenticate data|authentication tag/i,
      "Decryption of data encrypted with old key must NOT automatically succeed via hardcoded guess list"
    );
  });

  test("handles null or undefined input gracefully", () => {
    assert.equal(encrypt(null), null);
    assert.equal(decrypt(null), null);
  });

  test("rejects malformed string format", () => {
    assert.throws(
      () => decrypt("not-a-valid-encrypted-string"),
      /Unsupported or corrupted ciphertext format/
    );
  });
});
