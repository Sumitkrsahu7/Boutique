"use client";

import type { Locale } from "@/frontend/lib/i18n";

export interface RazorpayModalResult {
  status: "CAPTURED" | "UNCONFIGURED" | "ERROR";
  message: string;
}

interface RazorpaySuccessResponse {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
}

declare global {
  interface Window {
    Razorpay?: new (opts: Record<string, unknown>) => { open: () => void };
  }
}

function loadRazorpayScript(): Promise<boolean> {
  if (typeof window === "undefined") return Promise.resolve(false);
  if (window.Razorpay) return Promise.resolve(true);

  return new Promise((resolve) => {
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.async = true;
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

export async function initiateOnlinePayment(params: {
  orderId: number;
  purpose: "ADVANCE" | "REMAINING_BALANCE" | "FULL_PAYMENT";
  brandName: string;
  description: string;
  locale?: Locale;
}): Promise<RazorpayModalResult> {
  const isHi = params.locale === "hi";
  const idempotencyKey = `pay_${params.orderId}_${params.purpose}_${crypto.randomUUID()}`;

  let createRes: Response;
  try {
    createRes = await fetch("/api/v1/payments/create-order", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        orderId: params.orderId,
        purpose: params.purpose,
        idempotencyKey,
      }),
    });
  } catch {
    return {
      status: "ERROR",
      message: isHi
        ? "नेटवर्क त्रुटि के कारण भुगतान प्रारंभ नहीं हो सका। कृपया पुनः प्रयास करें।"
        : "Network error while initializing payment. Please try again.",
    };
  }

  const createJson = await createRes.json().catch(() => null);
  if (createRes.status === 503 || createJson?.error?.code === "GATEWAY_UNCONFIGURED") {
    return {
      status: "UNCONFIGURED",
      message:
        createJson?.error?.message ??
        (isHi
          ? "ऑनलाइन भुगतान गेटवे (RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET) अभी कॉन्फ़िगर नहीं है। आपका ऑर्डर AWAITING_ADVANCE के रूप में सुरक्षित दर्ज है।"
          : "Online payment gateway credentials (RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET) are not configured yet. Your order is recorded as AWAITING_ADVANCE and can be paid once merchant keys are added."),
    };
  }

  if (createRes.status === 409 && createJson?.error?.code === "PAYMENT_CREATION_IN_PROGRESS") {
    return {
      status: "ERROR",
      message: isHi
        ? "किसी अन्य टैब में भुगतान प्रारंभ किया जा रहा है। कृपया कुछ सेकंड बाद पुनः प्रयास करें।"
        : "Payment setup is already in progress in another tab. Please retry in a few seconds.",
    };
  }

  if (!createRes.ok || !createJson?.ok) {
    return {
      status: "ERROR",
      message:
        createJson?.error?.message ??
        (isHi ? "भुगतान ऑर्डर प्रारंभ नहीं हो सका।" : "Could not initialize payment order."),
    };
  }

  const { paymentId, razorpayOrderId, amountPaise, orderNumber, razorpayKeyId } =
    createJson.data as {
      paymentId: number;
      razorpayOrderId: string;
      amountPaise: number;
      orderNumber: string;
      razorpayKeyId?: string;
    };

  if (!razorpayKeyId) {
    return {
      status: "UNCONFIGURED",
      message: isHi
        ? "रेज़रपे पब्लिक Key ID कॉन्फ़िगर नहीं है।"
        : "Razorpay public Key ID is missing.",
    };
  }

  const loaded = await loadRazorpayScript();
  if (!loaded || !window.Razorpay) {
    return {
      status: "ERROR",
      message: isHi
        ? "रेज़रपे चेकआउट स्क्रिप्ट लोड नहीं हो सकी। कृपया नेटवर्क या CSP सेटिंग्स जांचें।"
        : "Could not load Razorpay Checkout script. Check network/CSP settings.",
    };
  }

  return new Promise<RazorpayModalResult>((resolve) => {
    const rzp = new window.Razorpay!({
      key: razorpayKeyId,
      amount: amountPaise,
      currency: "INR",
      name: params.brandName,
      description: `${params.description} (${orderNumber})`,
      order_id: razorpayOrderId,
      handler: async (resp: RazorpaySuccessResponse) => {
        try {
          const verifyRes = await fetch("/api/v1/payments/verify", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              paymentId,
              razorpayOrderId: resp.razorpay_order_id,
              razorpayPaymentId: resp.razorpay_payment_id,
              razorpaySignature: resp.razorpay_signature,
            }),
          });
          const vJson = await verifyRes.json().catch(() => null);
          if (!verifyRes.ok || !vJson?.ok) {
            resolve({
              status: "ERROR",
              message:
                vJson?.error?.message ??
                (isHi ? "भुगतान हस्ताक्षर सत्यापन विफल रहा।" : "Signature verification failed."),
            });
            return;
          }
          resolve({
            status: "CAPTURED",
            message: isHi
              ? `ऑर्डर ${orderNumber} के लिए भुगतान सफलतापूर्वक सत्यापित हो गया।`
              : `Payment verified for order ${orderNumber}.`,
          });
        } catch {
          resolve({
            status: "ERROR",
            message: isHi
              ? "भुगतान सत्यापन के दौरान नेटवर्क त्रुटि हुई।"
              : "Network error while verifying payment.",
          });
        }
      },
      modal: {
        ondismiss: () =>
          resolve({
            status: "ERROR",
            message: isHi
              ? "भुगतान पूरा होने से पहले विंडो बंद कर दी गई।"
              : "Payment window dismissed before completion.",
          }),
      },
      theme: { color: "#651E35" },
    });
    rzp.open();
  });
}
