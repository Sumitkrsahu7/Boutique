"use client";

import { useState } from "react";
import { FileText, Plus } from "lucide-react";

export interface AdminDesignReqRow {
  DesignRequestId: number;
  RequestCode: string;
  GarmentCategory: string;
  OutfitStyle: string | null;
  Occasion: string | null;
  Status: string;
  CustomerName: string;
  QuotationCode: string | null;
  QuotedTotal: number | null;
}

interface ActiveDrDetail {
  request: {
    DesignRequestId: number;
    RequestCode: string;
    Status: string;
    SpecialInstructions: string | null;
  };
  attachments: Array<{ DesignAttachmentId: number; OriginalFileNameSanitized: string }>;
  comments?: Array<{
    DesignCommentId: number;
    UserType: string;
    Body: string;
    IsInternalNote: boolean;
    CreatedAtUtc: string;
  }>;
}

interface QuoteLineItemDraft {
  itemType:
    "STITCHING" | "FABRIC" | "EMBROIDERY" | "EMBELLISHMENT" | "ACCESSORY" | "ALTERATION" | "OTHER";
  titleEn: string;
  quantity: number;
  unit: string;
  unitPrice: number;
  taxRatePercent: number;
}

const DESIGN_REQUEST_STATUSES = [
  "UNDER_REVIEW",
  "QUESTIONS_ASKED",
  "PROPOSAL_SHARED",
  "QUOTED",
  "REVISION_REQUESTED",
  "APPROVED",
  "REJECTED",
  "CANCELLED",
] as const;

export function StudioDesignerSection({
  designReqs,
  canRespond,
  canWriteQuote,
  onReloadStudio,
  setBanner,
}: {
  designReqs: AdminDesignReqRow[];
  canRespond: boolean;
  canWriteQuote: boolean;
  onReloadStudio: () => Promise<void>;
  setBanner: (msg: string | null) => void;
}) {
  const [activeDrId, setActiveDrId] = useState<number | null>(null);
  const [activeDrDetail, setActiveDrDetail] = useState<ActiveDrDetail | null>(null);

  const [commentBody, setCommentBody] = useState("");
  const [isInternalNote, setIsInternalNote] = useState(false);
  const [nextDrStatus, setNextDrStatus] =
    useState<(typeof DESIGN_REQUEST_STATUSES)[number]>("UNDER_REVIEW");
  const [statusNote, setStatusNote] = useState("");

  const [quoteItems, setQuoteItems] = useState<QuoteLineItemDraft[]>([
    {
      itemType: "STITCHING",
      titleEn: "Bespoke Tailoring & Pattern",
      quantity: 1,
      unit: "SET",
      unitPrice: 12000,
      taxRatePercent: 5,
    },
  ]);
  const [quoteDays, setQuoteDays] = useState(21);
  const [quoteDiscount, setQuoteDiscount] = useState(0);
  const [quoteTerms, setQuoteTerms] = useState(
    "Custom quotation valid for 14 days. Configurable 15% advance initiates production; pickup in New Delhi studio.",
  );

  async function openDrBuilder(id: number) {
    setActiveDrId(id);
    try {
      const res = await fetch(`/api/admin/design-requests?id=${id}`);
      const json = await res.json().catch(() => null);
      if (res.ok && json?.ok && json.data) {
        setActiveDrDetail(json.data);
        const curStatus = json.data.request?.Status;
        if (
          curStatus &&
          DESIGN_REQUEST_STATUSES.includes(curStatus as (typeof DESIGN_REQUEST_STATUSES)[number])
        ) {
          setNextDrStatus(curStatus as (typeof DESIGN_REQUEST_STATUSES)[number]);
        }
      } else {
        setBanner(json?.error?.message ?? "Could not load design request details.");
      }
    } catch {
      setBanner("Network error while loading design request details.");
    }
  }

  async function handlePostComment(e: React.FormEvent) {
    e.preventDefault();
    if (!activeDrId || commentBody.trim().length < 2) return;
    const res = await fetch("/api/admin/design-requests", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "COMMENT",
        designRequestId: activeDrId,
        body: commentBody.trim(),
        isInternalNote,
      }),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.ok) {
      setBanner(json?.error?.message ?? "Could not post designer comment.");
      return;
    }
    setCommentBody("");
    setBanner(isInternalNote ? "Internal studio note saved." : "Reply sent to customer.");
    await openDrBuilder(activeDrId);
  }

  async function handleUpdateDrStatus(e: React.FormEvent) {
    e.preventDefault();
    if (!activeDrId) return;
    const res = await fetch("/api/admin/design-requests", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "UPDATE_STATUS",
        designRequestId: activeDrId,
        status: nextDrStatus,
        note: statusNote.trim() || null,
      }),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.ok) {
      setBanner(json?.error?.message ?? "Could not update design request status.");
      return;
    }
    setStatusNote("");
    setBanner(`Design request updated to ${nextDrStatus}.`);
    await onReloadStudio();
    await openDrBuilder(activeDrId);
  }

  async function handleSendQuotation(e: React.FormEvent) {
    e.preventDefault();
    if (!activeDrId) return;
    const res = await fetch("/api/admin/quotations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        designRequestId: activeDrId,
        discountAmount: quoteDiscount,
        estimatedDeliveryDays: quoteDays,
        validDays: 14,
        termsSnapshot: quoteTerms,
        items: quoteItems,
      }),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.ok) {
      setBanner(json?.error?.message ?? "Could not send quotation.");
      return;
    }
    setBanner(`Quotation ${json.data.quotationCode} (v${json.data.versionNumber}) sent.`);
    await onReloadStudio();
    await openDrBuilder(activeDrId);
  }

  return (
    <div className="grid gap-6 text-xs lg:grid-cols-12">
      <div className="space-y-3 lg:col-span-5">
        {designReqs.length === 0 ? (
          <div className="border border-[#B89A62]/35 bg-white p-5 text-[#575050]">
            No custom design requests submitted yet.
          </div>
        ) : (
          designReqs.map((dr) => (
            <div key={dr.DesignRequestId} className="border border-[#B89A62]/35 bg-white p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-mono font-semibold text-[#651E35]">{dr.RequestCode}</p>
                  <p className="text-sm font-medium">
                    {dr.GarmentCategory} — {dr.CustomerName}
                  </p>
                  <p className="text-[#575050]">
                    Status: <strong>{dr.Status}</strong>
                    {dr.QuotationCode ? ` · Quote: ${dr.QuotationCode}` : ""}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void openDrBuilder(dr.DesignRequestId)}
                  className="min-h-11 shrink-0 border border-[#651E35] px-3 font-medium text-[#651E35] hover:bg-[#651E35] hover:text-white"
                >
                  Inspect & Quote
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      <div className="space-y-5 lg:col-span-7">
        {activeDrDetail ? (
          <>
            <div className="space-y-4 border border-[#B89A62]/40 bg-white p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-serif text-2xl font-medium text-[#651E35]">
                  {activeDrDetail.request.RequestCode} · {activeDrDetail.request.Status}
                </h2>
              </div>

              {activeDrDetail.request.SpecialInstructions && (
                <p className="bg-[#FAF7F0] p-3 text-[#292525]">
                  {activeDrDetail.request.SpecialInstructions}
                </p>
              )}

              {activeDrDetail.attachments.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {activeDrDetail.attachments.map((a) => (
                    <a
                      key={a.DesignAttachmentId}
                      href={`/api/files/private/${a.DesignAttachmentId}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex min-h-11 items-center gap-1 border border-[#B89A62]/50 px-3 text-[#651E35] underline"
                    >
                      <FileText className="h-3.5 w-3.5" />
                      <span>{a.OriginalFileNameSanitized}</span>
                    </a>
                  ))}
                </div>
              )}

              {canRespond && (
                <form
                  onSubmit={handleUpdateDrStatus}
                  className="grid gap-2 border-t border-[#F2E9DC] pt-4 sm:grid-cols-12"
                >
                  <select
                    aria-label="Design request workflow status"
                    value={nextDrStatus}
                    onChange={(e) =>
                      setNextDrStatus(e.target.value as (typeof DESIGN_REQUEST_STATUSES)[number])
                    }
                    className="h-11 border bg-white px-2 sm:col-span-4"
                  >
                    {DESIGN_REQUEST_STATUSES.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                  <input
                    value={statusNote}
                    onChange={(e) => setStatusNote(e.target.value)}
                    placeholder="Optional workflow note..."
                    className="h-11 border px-2 sm:col-span-5"
                  />
                  <button
                    type="submit"
                    className="min-h-11 bg-[#292525] px-3 font-medium text-white uppercase sm:col-span-3"
                  >
                    Update Status
                  </button>
                </form>
              )}

              <div className="space-y-2 border-t border-[#F2E9DC] pt-4">
                <h3 className="font-semibold uppercase text-[#292525]/70">
                  Designer & Client Thread
                </h3>
                {(activeDrDetail.comments ?? []).length === 0 ? (
                  <p className="text-[#292525]/60">No comments or studio notes recorded yet.</p>
                ) : (
                  <ul className="max-h-56 space-y-2 overflow-y-auto pr-1">
                    {(activeDrDetail.comments ?? []).map((c) => (
                      <li
                        key={c.DesignCommentId}
                        className={`border p-2.5 ${
                          c.IsInternalNote
                            ? "border-amber-300 bg-amber-50/70"
                            : "border-[#F2E9DC] bg-[#FAF7F0]"
                        }`}
                      >
                        <div className="flex items-center justify-between text-[11px] text-[#292525]/70">
                          <span className="font-semibold">
                            {c.UserType}
                            {c.IsInternalNote ? " · INTERNAL NOTE" : ""}
                          </span>
                          <span>{String(c.CreatedAtUtc).slice(0, 16).replace("T", " ")}</span>
                        </div>
                        <p className="mt-1 text-[#292525]">{c.Body}</p>
                      </li>
                    ))}
                  </ul>
                )}

                {canRespond && (
                  <form onSubmit={handlePostComment} className="space-y-2 pt-2">
                    <textarea
                      required
                      rows={2}
                      aria-label="Reply or studio note"
                      value={commentBody}
                      onChange={(e) => setCommentBody(e.target.value)}
                      placeholder="Write a clarification question, swatch recommendation, or internal tailoring note..."
                      className="w-full border p-2"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="inline-flex items-center gap-2 text-[#292525]/80">
                        <input
                          type="checkbox"
                          checked={isInternalNote}
                          onChange={(e) => setIsInternalNote(e.target.checked)}
                        />
                        Internal studio note only (hidden from client)
                      </label>
                      <button
                        type="submit"
                        className="min-h-10 bg-[#651E35] px-4 font-medium text-white uppercase"
                      >
                        Post Reply
                      </button>
                    </div>
                  </form>
                )}
              </div>
            </div>

            <form
              onSubmit={handleSendQuotation}
              className="space-y-4 border border-[#B89A62]/40 bg-white p-5"
            >
              <h3 className="font-serif text-xl font-medium text-[#651E35]">
                Itemized Quotation Builder
              </h3>
              <div className="space-y-2">
                {quoteItems.map((qi, idx) => (
                  <div key={idx} className="grid gap-2 border border-[#F2E9DC] p-2 sm:grid-cols-12">
                    <select
                      aria-label={`Line ${idx + 1} category`}
                      value={qi.itemType}
                      onChange={(e) => {
                        const copy = [...quoteItems];
                        copy[idx] = {
                          ...qi,
                          itemType: e.target.value as QuoteLineItemDraft["itemType"],
                        };
                        setQuoteItems(copy);
                      }}
                      className="h-11 border bg-white px-2 sm:col-span-3"
                    >
                      <option value="STITCHING">STITCHING</option>
                      <option value="FABRIC">FABRIC</option>
                      <option value="EMBROIDERY">EMBROIDERY</option>
                      <option value="EMBELLISHMENT">EMBELLISHMENT</option>
                      <option value="ALTERATION">ALTERATION</option>
                      <option value="OTHER">OTHER</option>
                    </select>
                    <input
                      required
                      aria-label={`Line ${idx + 1} description`}
                      placeholder="Description"
                      value={qi.titleEn}
                      onChange={(e) => {
                        const copy = [...quoteItems];
                        copy[idx] = { ...qi, titleEn: e.target.value };
                        setQuoteItems(copy);
                      }}
                      className="h-11 border px-2 sm:col-span-5"
                    />
                    <input
                      type="number"
                      aria-label={`Line ${idx + 1} quantity`}
                      step="0.5"
                      min="0.5"
                      value={qi.quantity}
                      onChange={(e) => {
                        const copy = [...quoteItems];
                        copy[idx] = { ...qi, quantity: Number(e.target.value) };
                        setQuoteItems(copy);
                      }}
                      className="h-11 border px-2 sm:col-span-2"
                    />
                    <input
                      type="number"
                      aria-label={`Line ${idx + 1} unit price`}
                      min="0"
                      value={qi.unitPrice}
                      onChange={(e) => {
                        const copy = [...quoteItems];
                        copy[idx] = { ...qi, unitPrice: Number(e.target.value) };
                        setQuoteItems(copy);
                      }}
                      className="h-11 border px-2 sm:col-span-2"
                    />
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() =>
                    setQuoteItems([
                      ...quoteItems,
                      {
                        itemType: "FABRIC",
                        titleEn: "Silk Fabric Allocation",
                        quantity: 1,
                        unit: "METER",
                        unitPrice: 3500,
                        taxRatePercent: 5,
                      },
                    ])
                  }
                  className="inline-flex min-h-11 items-center gap-1 border border-[#B89A62] px-3 font-medium"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Add Item Row</span>
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label>
                  Discount (INR)
                  <input
                    type="number"
                    min="0"
                    value={quoteDiscount}
                    onChange={(e) => setQuoteDiscount(Number(e.target.value))}
                    className="mt-1 h-11 w-full border px-2"
                  />
                </label>
                <label>
                  Est. Days
                  <input
                    type="number"
                    min="1"
                    value={quoteDays}
                    onChange={(e) => setQuoteDays(Number(e.target.value))}
                    className="mt-1 h-11 w-full border px-2"
                  />
                </label>
              </div>
              <textarea
                rows={2}
                aria-label="Quotation terms snapshot"
                value={quoteTerms}
                onChange={(e) => setQuoteTerms(e.target.value)}
                className="w-full border p-2"
              />
              {canWriteQuote && (
                <button
                  type="submit"
                  className="min-h-11 bg-[#651E35] px-5 font-medium text-white uppercase"
                >
                  Send Itemized Quotation
                </button>
              )}
            </form>
          </>
        ) : (
          <div className="border border-[#B89A62]/30 bg-white p-8 text-center text-[#292525]/60">
            Select a design request to review attachments, respond to the client, or compose an
            itemized quotation.
          </div>
        )}
      </div>
    </div>
  );
}
