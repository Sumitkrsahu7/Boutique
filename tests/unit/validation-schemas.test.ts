import { describe, expect, it } from "vitest";
import { normalizeIndianMobile, OtpRequestSchema } from "@/shared/schemas/auth";
import { DesignRequestCreateSchema, PickupVerifySchema } from "@/shared/schemas/commerce";
import { isValidIsoDate } from "@/shared/utils/date-ist";
import { escapeSqlLike } from "@/shared/utils/sql-like";
import { isSafeHttpUrl } from "@/shared/utils/urls";
import {
  validateBudgetRange,
  validateEmailField,
  validateFullNameField,
  validateMeasurementNumber,
  validateOtpCodeField,
  validatePhoneField,
} from "@/frontend/lib/form-validation";

describe("Bilingual storefront & studio input validation schemas", () => {
  it("normalizeIndianMobile accepts valid Indian/E.164 formats and rejects letters or invalid prefixes", () => {
    expect(normalizeIndianMobile("9876543210")).toBe("+919876543210");
    expect(normalizeIndianMobile("09876543210")).toBe("+919876543210");
    expect(normalizeIndianMobile("+91 98765-43210")).toBe("+919876543210");
    expect(normalizeIndianMobile("+447911123456")).toBe("+447911123456");

    expect(() => normalizeIndianMobile("98ab123456")).toThrow();
    expect(() => normalizeIndianMobile("5123456789")).toThrow();
    expect(() => normalizeIndianMobile("91+9876543210")).toThrow();
    expect(() => normalizeIndianMobile("   ")).toThrow();
  });

  it("validatePhoneField enforces Indian mobile, country codes, empty, alpha, special chars, and digit length bounds in EN & HI", () => {
    expect(validatePhoneField("", "+91", "en").error).toMatch(/enter your mobile/i);
    expect(validatePhoneField("   ", "+91", "hi").error).toMatch(/मोबाइल नंबर/);

    expect(validatePhoneField("abcde12345", "+91", "en").error).not.toBeNull();
    expect(validatePhoneField("98765@4321", "+91", "en").error).not.toBeNull();
    expect(validatePhoneField("98765#43210", "+91", "hi").error).not.toBeNull();
    expect(validatePhoneField("987654321", "+91", "en").error).not.toBeNull(); // 9 digits
    expect(validatePhoneField("98765432101", "+91", "en").error).not.toBeNull(); // 11 digits no trunk 0
    expect(validatePhoneField("5876543210", "+91", "en").error).not.toBeNull(); // invalid start digit 5

    expect(validatePhoneField("9876543210", "+91", "en")).toEqual({
      error: null,
      normalized: "+919876543210",
    });
    expect(validatePhoneField("098765 43210", "+91", "hi")).toEqual({
      error: null,
      normalized: "+919876543210",
    });
    expect(validatePhoneField("4155552671", "+1", "en")).toEqual({
      error: null,
      normalized: "+14155552671",
    });
    expect(validatePhoneField("501234567", "+971", "en")).toEqual({
      error: null,
      normalized: "+971501234567",
    });
  });

  it("validateEmailField & OtpRequestSchema reject missing @/domain/suffix/double-dot and accept valid emails", () => {
    expect(validateEmailField("", "en", true)).toMatch(/enter your email/i);
    expect(validateEmailField("", "en", false)).toBeNull();
    expect(validateEmailField("plainaddress", "en")).not.toBeNull();
    expect(validateEmailField("user@", "en")).not.toBeNull();
    expect(validateEmailField("@domain.com", "en")).not.toBeNull();
    expect(validateEmailField("user@localhost", "en")).not.toBeNull();
    expect(validateEmailField("user@domain.c", "en")).not.toBeNull();
    expect(validateEmailField("user@.com", "en")).not.toBeNull();
    expect(validateEmailField("user@domain..com", "en")).not.toBeNull();
    expect(validateEmailField("patron.vip+delhi@boutiquestudio.in", "en")).toBeNull();
    expect(validateEmailField("patron@boutiquestudio.co.in", "hi")).toBeNull();

    expect(
      OtpRequestSchema.safeParse({
        channel: "EMAIL",
        identifier: "patron@boutiquestudio.in",
        purpose: "LOGIN_OTP",
      }).success,
    ).toBe(true);

    expect(
      OtpRequestSchema.safeParse({
        channel: "EMAIL",
        identifier: "not-an-email",
        purpose: "LOGIN_OTP",
      }).success,
    ).toBe(false);

    expect(
      OtpRequestSchema.safeParse({
        channel: "EMAIL",
        identifier: "user@domain..com",
        purpose: "LOGIN_OTP",
      }).success,
    ).toBe(false);

    expect(
      OtpRequestSchema.safeParse({
        channel: "MOBILE",
        identifier: "invalid123",
        purpose: "LOGIN_OTP",
      }).success,
    ).toBe(false);
  });

  it("validates OTP codes, full names, design studio budget bounds, and measurements in EN & HI", () => {
    expect(validateOtpCodeField("", "en")).not.toBeNull();
    expect(validateOtpCodeField("12ab56", "en")).not.toBeNull();
    expect(validateOtpCodeField("12345", "hi")).not.toBeNull();
    expect(validateOtpCodeField("123456", "en")).toBeNull();

    expect(validateFullNameField(" ", "en", true)).not.toBeNull();
    expect(validateFullNameField("A", "en", true)).not.toBeNull();
    expect(validateFullNameField("Meera Kapoor", "en", true)).toBeNull();

    expect(validateBudgetRange("85000", "25000", "en")).toMatch(/cannot exceed/i);
    expect(validateBudgetRange("-500", "25000", "en")).not.toBeNull();
    expect(validateBudgetRange("25000", "85000", "en")).toBeNull();
    expect(validateBudgetRange("50000", "50000", "hi")).toBeNull();

    expect(validateMeasurementNumber("-4", "en", "Bust")).not.toBeNull();
    expect(validateMeasurementNumber("0", "en", "Bust")).not.toBeNull();
    expect(validateMeasurementNumber("500", "en", "Bust")).not.toBeNull();
    expect(validateMeasurementNumber("36.5", "en", "Bust")).toBeNull();
  });

  it("DesignRequestCreateSchema rejects budgetMin > budgetMax and negative values", () => {
    const inverted = DesignRequestCreateSchema.safeParse({
      garmentCategory: "Bridal Lehenga",
      budgetMin: 75000,
      budgetMax: 50000,
    });
    expect(inverted.success).toBe(false);
    if (!inverted.success) {
      expect(inverted.error.issues.some((i) => i.path.includes("budgetMax"))).toBe(true);
    }

    const negative = DesignRequestCreateSchema.safeParse({
      garmentCategory: "Bridal Lehenga",
      budgetMin: -100,
    });
    expect(negative.success).toBe(false);

    const equalBounds = DesignRequestCreateSchema.safeParse({
      garmentCategory: "Bridal Lehenga",
      budgetMin: 50000,
      budgetMax: 50000,
    });
    expect(equalBounds.success).toBe(true);

    const impossibleDate = DesignRequestCreateSchema.safeParse({
      garmentCategory: "Bridal Lehenga",
      eventDate: "2026-02-31",
    });
    expect(impossibleDate.success).toBe(false);
  });

  it("validates ISO calendar dates, PickupVerifySchema phone, LIKE escaping, and safe URLs", () => {
    expect(isValidIsoDate("2026-11-30")).toBe(true);
    expect(isValidIsoDate("2024-02-29")).toBe(true);
    expect(isValidIsoDate("2025-02-29")).toBe(false);
    expect(isValidIsoDate("2026-02-30")).toBe(false);
    expect(isValidIsoDate("2026-13-01")).toBe(false);

    expect(
      PickupVerifySchema.safeParse({
        pickupReference: "PKP-1001",
        pickupCode: "123456",
        authorizedPersonPhone: "+919876543210",
      }).success,
    ).toBe(true);
    expect(
      PickupVerifySchema.safeParse({
        pickupReference: "PKP-1001",
        pickupCode: "123456",
        authorizedPersonPhone: "javascript:alert(1)",
      }).success,
    ).toBe(false);

    expect(escapeSqlLike("100%_cotton[silk]")).toBe("100[%][_]cotton[[]silk]");

    expect(isSafeHttpUrl("https://meet.jit.si/atelier-room")).toBe(true);
    expect(isSafeHttpUrl("http://localhost:3000")).toBe(true);
    expect(isSafeHttpUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeHttpUrl("data:text/html,<script>alert(1)</script>")).toBe(false);
  });
});
