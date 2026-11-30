import { z } from "zod";
import { isValidIsoDate } from "@/shared/utils/date-ist";

const IsoDateField = z
  .string()
  .refine(isValidIsoDate, "Date must be a valid calendar date in YYYY-MM-DD format.");

export const MeasurementUpsertSchema = z.object({
  garmentType: z.enum(["BLOUSE", "LEHENGA", "SALWAR_SUIT", "KURTI", "GOWN", "OTHER"]),
  profileLabel: z.string().min(2).max(100),
  unit: z.enum(["INCH", "CM"]).default("INCH"),
  notes: z.string().max(1000).optional().nullable(),
  changeReason: z.string().max(300).optional(),
  entries: z
    .array(
      z.object({
        fieldKey: z.string().regex(/^[a-z0-9_]{2,50}$/),
        fieldLabelEn: z.string().min(1).max(80),
        fieldLabelHi: z.string().max(80).optional().nullable(),
        numericValue: z.number().positive().max(499),
        notes: z.string().max(300).optional().nullable(),
      }),
    )
    .min(1)
    .max(30),
});

export const DesignRequestCreateSchema = z
  .object({
    garmentCategory: z.string().min(2).max(80),
    outfitStyle: z.string().max(100).optional().nullable(),
    occasion: z.string().max(100).optional().nullable(),
    preferredFabric: z.string().max(150).optional().nullable(),
    preferredColor: z.string().max(100).optional().nullable(),
    embroideryPreference: z.string().max(200).optional().nullable(),
    embellishmentPreference: z.string().max(200).optional().nullable(),
    measurementProfileId: z.number().int().positive().optional().nullable(),
    budgetMin: z.number().nonnegative().max(10_000_000).optional().nullable(),
    budgetMax: z.number().nonnegative().max(10_000_000).optional().nullable(),
    eventDate: IsoDateField.optional().nullable(),
    targetCompletionDate: IsoDateField.optional().nullable(),
    specialInstructions: z.string().max(2000).optional().nullable(),
  })
  .superRefine((data, ctx) => {
    if (
      typeof data.budgetMin === "number" &&
      typeof data.budgetMax === "number" &&
      data.budgetMin > data.budgetMax
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["budgetMax"],
        message: "Maximum budget must be greater than or equal to minimum budget.",
      });
    }
  });

export const DesignCommentSchema = z.object({
  body: z.string().min(1).max(2000),
  isInternalNote: z.boolean().optional().default(false),
});

export const QuotationCreateSchema = z.object({
  designRequestId: z.number().int().positive(),
  discountAmount: z.number().nonnegative().max(10_000_000).default(0),
  estimatedDeliveryDays: z.number().int().min(1).max(365),
  validDays: z.number().int().min(1).max(90).default(14),
  termsSnapshot: z.string().min(10).max(2000),
  items: z
    .array(
      z.object({
        itemType: z.enum([
          "STITCHING",
          "FABRIC",
          "EMBROIDERY",
          "EMBELLISHMENT",
          "ACCESSORY",
          "ALTERATION",
          "OTHER",
        ]),
        titleEn: z.string().min(2).max(200),
        titleHi: z.string().max(200).optional().nullable(),
        description: z.string().max(1000).optional().nullable(),
        quantity: z.number().positive().max(10000),
        unit: z.string().min(1).max(20),
        unitPrice: z.number().nonnegative().max(10_000_000),
        taxRatePercent: z.number().min(0).max(28).default(5),
      }),
    )
    .min(1)
    .max(30),
});

export const QuotationDecisionSchema = z.object({
  decision: z.enum(["APPROVED", "REJECTED", "REVISION_REQUESTED"]),
  customerRemarks: z.string().max(1000).optional().nullable(),
  acceptedAdvanceTerms: z.boolean().default(false),
});

export const AppointmentBookSchema = z.object({
  availabilitySlotId: z.number().int().positive(),
  consultationMode: z.enum(["IN_STORE", "VIDEO"]),
  serviceId: z.number().int().positive().optional().nullable(),
  customerNotes: z.string().max(1000).optional().nullable(),
});

export const CartItemUpsertSchema = z.object({
  productVariantId: z.number().int().positive(),
  quantity: z.number().positive().max(500),
  customizationNote: z.string().max(500).optional().nullable(),
});

export const CheckoutCartSchema = z.object({
  couponCode: z.string().max(40).optional().nullable(),
  measurementProfileId: z.number().int().positive().optional().nullable(),
  idempotencyKey: z.string().min(8).max(100),
  paymentOption: z.enum(["ADVANCE", "FULL_PAYMENT"]).default("ADVANCE"),
  acceptedPickupTerms: z.literal(true),
});

export const PaymentCreateOrderSchema = z.object({
  orderId: z.number().int().positive(),
  purpose: z.enum(["ADVANCE", "REMAINING_BALANCE", "FULL_PAYMENT"]),
  idempotencyKey: z.string().min(8).max(100),
});

export const PaymentVerifySchema = z.object({
  paymentId: z.number().int().positive(),
  razorpayOrderId: z.string().min(5).max(100),
  razorpayPaymentId: z.string().min(5).max(100),
  razorpaySignature: z.string().min(10).max(200),
});

export const OrderCancelSchema = z.object({
  reason: z.string().min(5).max(500),
  acknowledgedNonRefundableAdvance: z.boolean().default(false),
});

export const PickupVerifySchema = z.object({
  pickupReference: z.string().min(4).max(30),
  pickupCode: z.string().regex(/^\d{6}$/, "Enter 6-digit pickup verification code"),
  authorizedPersonName: z.string().max(150).optional().nullable(),
  authorizedPersonPhone: z
    .union([
      z.literal(""),
      z
        .string()
        .regex(/^(\+91[6-9]\d{9}|[6-9]\d{9}|\+\d{7,15})$/, "Enter a valid phone number.")
        .max(20),
    ])
    .optional()
    .nullable(),
  settleBalanceOfflineMethod: z
    .enum(["CASH_IN_STORE", "UPI_IN_STORE", "CARD_IN_STORE"])
    .optional()
    .nullable(),
});
