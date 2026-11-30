import { describe, expect, it } from "vitest";
import {
  computeAdvanceAndBalance,
  computeExclusiveGst,
  computeInclusiveGst,
  computeLineGrossPaise,
  formatInr,
  paiseToDecimalString,
  paiseToRazorpayInt,
  parseInrToPaise,
} from "@/shared/utils/money";

describe("Integer-paise money engine (zero floating-point drift)", () => {
  it("parses and formats exact INR decimal strings", () => {
    const p = parseInrToPaise("68500.50");
    expect(p).toBe(6850050n);
    expect(paiseToDecimalString(p)).toBe("68500.50");
    expect(paiseToRazorpayInt(p)).toBe(6850050);
    expect(formatInr(p, "en")).toBe("₹68,500.50");
  });

  it("computes 15% custom advance and exact remaining balance without float rounding bugs", () => {
    const total = parseInrToPaise("10001.00");
    const { advancePaise, remainingPaise } = computeAdvanceAndBalance(total, "15.00");
    // 10001.00 * 15% = 1500.15 -> 150015 paise; remaining = 8500.85
    expect(advancePaise).toBe(150015n);
    expect(remainingPaise).toBe(850085n);
    expect(advancePaise + remainingPaise).toBe(total);
  });

  it("computes 25% ready-made/fabric partial advance cleanly", () => {
    const total = parseInrToPaise("22900.00");
    const { advancePaise, remainingPaise } = computeAdvanceAndBalance(total, 25);
    expect(paiseToDecimalString(advancePaise)).toBe("5725.00");
    expect(paiseToDecimalString(remainingPaise)).toBe("17175.00");
  });

  it("computes 3-decimal fabric meter line totals accurately", () => {
    // 2.750 meters @ ₹1,650.00/m = ₹4,537.50
    const line = computeLineGrossPaise(parseInrToPaise("1650.00"), "2.750");
    expect(paiseToDecimalString(line)).toBe("4537.50");
  });

  it("splits inclusive GST accurately so taxable + tax === total", () => {
    const gross = parseInrToPaise("11200.00");
    const split = computeInclusiveGst(gross, "12.00");
    expect(split.taxableValuePaise).toBe(1000000n);
    expect(split.taxPaise).toBe(120000n);
    expect(split.taxableValuePaise + split.taxPaise).toBe(gross);
  });

  it("computes exclusive GST accurately", () => {
    const net = parseInrToPaise("10000.00");
    const split = computeExclusiveGst(net, "5.00");
    expect(paiseToDecimalString(split.taxPaise)).toBe("500.00");
    expect(paiseToDecimalString(split.totalPaise)).toBe("10500.00");
  });

  it("applies half-up rounding when parsing 3 or 4 fractional INR digits", () => {
    expect(parseInrToPaise("100.125")).toBe(10013n);
    expect(parseInrToPaise("100.1249")).toBe(10012n);
    expect(parseInrToPaise("-10.005")).toBe(-1001n);
    expect(parseInrToPaise("10.0049")).toBe(1000n);
  });
});
