import crypto from "node:crypto";
import { getEnv } from "@/backend/config/env";

function scryptAsync(
  password: string,
  salt: string,
  keylen: number,
  options: crypto.ScryptOptions,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, keylen, options, (err, derivedKey) => {
      if (err) reject(err);
      else resolve(derivedKey);
    });
  });
}
// Precomputed dummy scrypt hash used for constant-time missing-user login checks
const DUMMY_SCRYPT_SALT = "0123456789abcdef0123456789abcdef";
const DUMMY_SCRYPT_KEY = crypto
  .scryptSync("dummy-constant-time-password", DUMMY_SCRYPT_SALT, 64, { N: 16384, r: 8, p: 1 })
  .toString("hex");
export const DUMMY_SCRYPT_HASH = `scrypt$16384$8$1$${DUMMY_SCRYPT_SALT}$${DUMMY_SCRYPT_KEY}`;

export function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}

export function generateOpaqueToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString("base64url");
}

export function generateNumericOtp(digits = 6): string {
  const min = 10 ** (digits - 1);
  const max = 10 ** digits;
  return String(crypto.randomInt(min, max));
}

export function hmacOtpCode(identifier: string, purpose: string, code: string): string {
  const env = getEnv();
  return crypto
    .createHmac("sha256", env.OTP_HMAC_SECRET)
    .update(`${purpose}:${identifier.toLowerCase()}:${code}`, "utf8")
    .digest("hex");
}

export function constantTimeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a, "utf8"), Buffer.from(b, "utf8"));
}

export function hashPasswordScrypt(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 }).toString("hex");
  return `scrypt$16384$8$1$${salt}$${derived}`;
}

export function verifyPasswordScrypt(password: string, storedHash: string): boolean {
  const parts = storedHash.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const N = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  const salt = parts[4] ?? "";
  const expectedHex = parts[5] ?? "";
  if (!salt || !expectedHex || !Number.isFinite(N)) return false;

  const derived = crypto.scryptSync(password, salt, 64, { N, r, p }).toString("hex");
  return constantTimeEqualHex(derived, expectedHex);
}

export async function verifyPasswordScryptAsync(
  password: string,
  storedHash: string,
): Promise<boolean> {
  const parts = storedHash.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const N = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  const salt = parts[4] ?? "";
  const expectedHex = parts[5] ?? "";
  if (!salt || !expectedHex || !Number.isFinite(N)) return false;

  const derivedBuf = await scryptAsync(password, salt, 64, { N, r, p });
  return constantTimeEqualHex(derivedBuf.toString("hex"), expectedHex);
}

// ============================================================================
// Standard RFC-6238 TOTP & AES-256-GCM Secret Encryption for Staff MFA
// ============================================================================

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function generateTotpSecretBase32(bytes = 20): string {
  const buf = crypto.randomBytes(bytes);
  let bits = "";
  for (const byte of buf) {
    bits += byte.toString(2).padStart(8, "0");
  }
  let out = "";
  for (let i = 0; i + 5 <= bits.length; i += 5) {
    out += BASE32_ALPHABET[parseInt(bits.slice(i, i + 5), 2)] ?? "";
  }
  return out;
}

function decodeBase32(secret: string): Buffer {
  const clean = secret.toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = "";
  for (const ch of clean) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx >= 0) bits += idx.toString(2).padStart(5, "0");
  }
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    bytes.push(parseInt(bits.slice(i, i + 8), 2));
  }
  return Buffer.from(bytes);
}

function computeHotp(secretBuf: Buffer, counter: number): string {
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeBigUInt64BE(BigInt(counter));
  const hmac = crypto.createHmac("sha1", secretBuf).update(counterBuf).digest();
  const offset = (hmac[hmac.length - 1] ?? 0) & 0x0f;
  const codeInt =
    (((hmac[offset] ?? 0) & 0x7f) << 24) |
    (((hmac[offset + 1] ?? 0) & 0xff) << 16) |
    (((hmac[offset + 2] ?? 0) & 0xff) << 8) |
    ((hmac[offset + 3] ?? 0) & 0xff);
  return String(codeInt % 1_000_000).padStart(6, "0");
}

export function verifyTotpCodeWithStep(
  secretBase32: string,
  candidateCode: string,
  windowSteps = 1,
): { valid: true; step: number } | { valid: false; step: null } {
  if (!/^\d{6}$/.test(candidateCode)) return { valid: false, step: null };
  const secretBuf = decodeBase32(secretBase32);
  const currentStep = Math.floor(Date.now() / 1000 / 30);
  for (let offset = -windowSteps; offset <= windowSteps; offset++) {
    const candidateStep = currentStep + offset;
    const expected = computeHotp(secretBuf, candidateStep);
    if (constantTimeEqualHex(expected, candidateCode)) {
      return { valid: true, step: candidateStep };
    }
  }
  return { valid: false, step: null };
}

export function verifyTotpCode(
  secretBase32: string,
  candidateCode: string,
  windowSteps = 1,
): boolean {
  return verifyTotpCodeWithStep(secretBase32, candidateCode, windowSteps).valid;
}

export function encryptMfaSecret(plaintextSecret: string): string {
  const key = crypto.createHash("sha256").update(getEnv().MFA_ENCRYPTION_KEY, "utf8").digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintextSecret, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("base64url")}.${tag.toString("base64url")}.${encrypted.toString("base64url")}`;
}

export function decryptMfaSecret(ciphertext: string): string {
  const [ivB64, tagB64, dataB64] = ciphertext.split(".");
  if (!ivB64 || !tagB64 || !dataB64) throw new Error("Invalid MFA secret format");
  const key = crypto.createHash("sha256").update(getEnv().MFA_ENCRYPTION_KEY, "utf8").digest();
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(ivB64, "base64url"));
  decipher.setAuthTag(Buffer.from(tagB64, "base64url"));
  return Buffer.concat([
    decipher.update(Buffer.from(dataB64, "base64url")),
    decipher.final(),
  ]).toString("utf8");
}
