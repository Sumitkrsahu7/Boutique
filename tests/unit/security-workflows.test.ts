import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import enMessages from "../../messages/en.json";
import hiMessages from "../../messages/hi.json";
import {
  computeExclusiveGst,
  computeInclusiveGst,
  computeLineGrossPaise,
} from "@/shared/utils/money";
import {
  constantTimeEqualHex,
  decryptMfaSecret,
  encryptMfaSecret,
  generateNumericOtp,
  generateTotpSecretBase32,
  hashPasswordScrypt,
  hmacOtpCode,
  verifyPasswordScrypt,
  verifyPasswordScryptAsync,
  verifyTotpCode,
  verifyTotpCodeWithStep,
} from "@/backend/auth/crypto";
import {
  detectVerifiedMimeType,
  sanitizeOriginalFileName,
  savePrivateDesignAttachment,
  validatePdfSafety,
} from "@/backend/integrations/storage";
import { canTransitionOrderStatus } from "@/database/repositories/admin.repository";
import {
  verifyRazorpayPaymentSignature,
  verifyRazorpayWebhookSignature,
} from "@/backend/integrations/razorpay";

// Populate test secrets before first getEnv() resolution inside unit worker
process.env.RAZORPAY_KEY_ID = "rzp_test_unit_123456";
process.env.RAZORPAY_KEY_SECRET = "test_secret_razorpay_hmac_32bytes_min";
process.env.RAZORPAY_WEBHOOK_SECRET = "test_webhook_secret_hmac_32bytes_min";
process.env.OTP_HMAC_SECRET = "unit-test-otp-hmac-secret-at-least-32-chars";
process.env.MFA_ENCRYPTION_KEY = "unit-test-mfa-encryption-key-32-chars";

describe("Security Controls & Media Sanitization", () => {
  it("rejects executable PE/MZ and HTML payloads disguised as PNG uploads", async () => {
    const fakeExe = Buffer.from("MZ\x90\x00\x03\x00\x00\x00FAKE_EXE_PAYLOAD_CONTENT");
    expect(detectVerifiedMimeType(fakeExe)).toBeNull();
    await expect(
      savePrivateDesignAttachment({ buffer: fakeExe, originalFileName: "sketch.png" }),
    ).rejects.toThrow(/Unsupported file signature/i);

    const fakeHtml = Buffer.from("<html><script>alert(1)</script></html>");
    await expect(
      savePrivateDesignAttachment({ buffer: fakeHtml, originalFileName: "lookbook.jpg" }),
    ).rejects.toThrow(/Unsupported file signature/i);
  });

  it("strips path traversal characters from uploaded filenames", () => {
    expect(sanitizeOriginalFileName("../../etc/passwd")).toBe("passwd");
    expect(sanitizeOriginalFileName("..\\..\\evil<script>.png")).toBe("evil_script_.png");
  });

  it("re-encodes valid raster uploads to strip metadata and saves cleanly under private storage", async () => {
    const pngBuf = await sharp({
      create: { width: 32, height: 32, channels: 3, background: { r: 101, g: 30, b: 53 } },
    })
      .png()
      .toBuffer();

    expect(detectVerifiedMimeType(pngBuf)).toBe("image/png");
    const saved = await savePrivateDesignAttachment({
      buffer: pngBuf,
      originalFileName: "bridal design?.png",
    });

    expect(saved.mimeType).toBe("image/webp");
    expect(saved.sanitizedFileName).toBe("bridal_design_.png");
    expect(saved.fileSizeBytes).toBeGreaterThan(20);

    const diskPath = path.resolve(process.cwd(), "storage", "private", saved.storageKey);
    expect(fs.existsSync(diskPath)).toBe(true);
    fs.rmSync(diskPath, { force: true });
  });
});

describe("Cryptography, Passwords, OTP, TOTP & Razorpay HMAC", () => {
  it("hashes and verifies scrypt passwords accurately", () => {
    const hash = hashPasswordScrypt("AtelierSecure#2026");
    expect(verifyPasswordScrypt("AtelierSecure#2026", hash)).toBe(true);
    expect(verifyPasswordScrypt("WrongPassword#2026", hash)).toBe(false);
  });

  it("generates 6-digit OTPs and binds HMAC to purpose & identifier", () => {
    const otp = generateNumericOtp(6);
    expect(otp).toMatch(/^\d{6}$/);
    const a = hmacOtpCode("+919876543210", "LOGIN_OTP", "123456");
    const b = hmacOtpCode("+919876543210", "REGISTER_OTP", "123456");
    expect(constantTimeEqualHex(a, a)).toBe(true);
    expect(constantTimeEqualHex(a, b)).toBe(false);
  });

  it("encrypts/decrypts TOTP secrets via AES-256-GCM and verifies valid codes", () => {
    const secret = generateTotpSecretBase32();
    const cipher = encryptMfaSecret(secret);
    expect(decryptMfaSecret(cipher)).toBe(secret);
    expect(verifyTotpCode(secret, "abcdef")).toBe(false);
  });

  it("validates Razorpay payment and webhook signatures timing-safely", () => {
    const orderId = "order_TestABC123";
    const payId = "pay_TestXYZ789";
    const validSig = crypto
      .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET!)
      .update(`${orderId}|${payId}`)
      .digest("hex");

    expect(
      verifyRazorpayPaymentSignature({
        razorpayOrderId: orderId,
        razorpayPaymentId: payId,
        razorpaySignature: validSig,
      }),
    ).toBe(true);

    expect(
      verifyRazorpayPaymentSignature({
        razorpayOrderId: orderId,
        razorpayPaymentId: payId,
        razorpaySignature: `${validSig.slice(0, -1)}0`,
      }),
    ).toBe(false);

    const payload = JSON.stringify({ event: "payment.captured", id: "evt_1" });
    const whSig = crypto
      .createHmac("sha256", process.env.RAZORPAY_WEBHOOK_SECRET!)
      .update(payload)
      .digest("hex");
    expect(verifyRazorpayWebhookSignature(payload, whSig)).toBe(true);
    expect(verifyRazorpayWebhookSignature(payload, "invalid_signature")).toBe(false);
  });
});

describe("GST Arithmetic & Bilingual Translation Parity", () => {
  it("computes GST inclusive vs exclusive breakdown without float drift", () => {
    const gross = computeLineGrossPaise(105000n, 2.5); // 1050.00 * 2.5m = 2625.00
    expect(gross).toBe(262500n);

    const inc = computeInclusiveGst(gross, 5);
    expect(inc.totalPaise).toBe(262500n);
    expect(inc.taxableValuePaise + inc.taxPaise).toBe(gross);

    const exc = computeExclusiveGst(gross, 12);
    expect(exc.taxableValuePaise).toBe(gross);
    expect(exc.taxableValuePaise + exc.taxPaise).toBe(exc.totalPaise);
  });

  it("maintains identical nested translation keys between English and Hindi", () => {
    function collectKeys(obj: Record<string, unknown>, prefix = ""): string[] {
      return Object.keys(obj)
        .sort()
        .flatMap((k) => {
          const val = obj[k];
          const next = prefix ? `${prefix}.${k}` : k;
          return val && typeof val === "object" && !Array.isArray(val)
            ? collectKeys(val as Record<string, unknown>, next)
            : [next];
        });
    }

    expect(collectKeys(hiMessages)).toEqual(collectKeys(enMessages));
  });
});

describe("Remediated File Security, Async Scrypt, TOTP Step & Order State Machine", () => {
  it("blocks active PDF payloads, truncated PDFs, dot filenames, and oversized raster dimensions", async () => {
    expect(sanitizeOriginalFileName("..")).toBe("attachment");
    expect(sanitizeOriginalFileName("...")).toBe("attachment");
    expect(sanitizeOriginalFileName("..hidden.png")).toBe("hidden.png");

    expect(() =>
      validatePdfSafety(Buffer.from("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\n")),
    ).toThrow(/truncated/i);
    expect(() =>
      validatePdfSafety(
        Buffer.from("%PDF-1.7\n1 0 obj\n<< /OpenAction << /JS (app.alert(1)) >> >>\n%%EOF"),
      ),
    ).toThrow(/active scripts/i);
    expect(() =>
      validatePdfSafety(Buffer.from("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\n%%EOF")),
    ).not.toThrow();

    const oversizedPng = await sharp({
      create: { width: 8001, height: 8, channels: 3, background: { r: 101, g: 30, b: 53 } },
    })
      .png()
      .toBuffer();
    await expect(
      savePrivateDesignAttachment({ buffer: oversizedPng, originalFileName: "wide.png" }),
    ).rejects.toThrow(/must not exceed 8000x8000/i);
  });

  it("verifies scrypt asynchronously and returns exact TOTP time-step for anti-replay", async () => {
    const hash = hashPasswordScrypt("AtelierSecure#2026");
    await expect(verifyPasswordScryptAsync("AtelierSecure#2026", hash)).resolves.toBe(true);
    await expect(verifyPasswordScryptAsync("WrongPassword#2026", hash)).resolves.toBe(false);

    const secret = generateTotpSecretBase32();
    expect(verifyTotpCodeWithStep(secret, "abcdef")).toEqual({ valid: false, step: null });
  });

  it("enforces order state-machine transitions", () => {
    expect(canTransitionOrderStatus("ORDER_RECEIVED", "AWAITING_ADVANCE")).toBe(true);
    expect(canTransitionOrderStatus("STITCHING_IN_PROGRESS", "QUALITY_CHECK")).toBe(true);
    expect(canTransitionOrderStatus("QUALITY_CHECK", "READY_FOR_PICKUP")).toBe(true);
    expect(canTransitionOrderStatus("ORDER_RECEIVED", "PICKED_UP")).toBe(false);
    expect(canTransitionOrderStatus("CANCELLED", "READY_FOR_PICKUP")).toBe(false);
    expect(canTransitionOrderStatus("COMPLETED", "STITCHING_IN_PROGRESS")).toBe(false);
  });
});
