import { NextRequest } from "next/server";
import { MAX_PRIVATE_UPLOAD_BYTES } from "@/shared/constants/boutique";
import { apiError, apiOk, enforceSharedRateLimit, requireCustomer } from "@/backend/auth/guards";
import {
  deletePrivateAttachmentBestEffort,
  savePrivateDesignAttachment,
  StorageValidationError,
} from "@/backend/integrations/storage";
import {
  addDesignAttachmentRecord,
  getDesignRequestDetailScoped,
} from "@/database/repositories/studio.repository";

const MAX_MULTIPART_OVERHEAD_BYTES = 262_144;

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireCustomer();
  if (!auth.ok) return auth.response;

  const contentLengthHeader = req.headers.get("content-length");
  if (contentLengthHeader) {
    const contentLength = Number(contentLengthHeader);
    if (
      Number.isFinite(contentLength) &&
      contentLength > MAX_PRIVATE_UPLOAD_BYTES + MAX_MULTIPART_OVERHEAD_BYTES
    ) {
      return apiError(
        "FILE_TOO_LARGE",
        `File exceeds the ${Math.round(MAX_PRIVATE_UPLOAD_BYTES / (1024 * 1024))} MB upload limit.`,
        413,
      );
    }
  }

  if (!(await enforceSharedRateLimit(`upload:${auth.session.userId}`, 10, 300))) {
    return apiError("RATE_LIMITED", "Too many uploads. Please wait a few minutes.", 429);
  }

  const { id } = await context.params;
  const designRequestId = Number(id);
  if (!Number.isInteger(designRequestId) || designRequestId <= 0) {
    return apiError("INVALID_ID", "Invalid design request ID.", 400);
  }

  const owned = await getDesignRequestDetailScoped({
    designRequestId,
    customerProfileId: auth.session.customerProfileId,
  });
  if (!owned) {
    return apiError("NOT_FOUND", "Design request not found.", 404);
  }

  const formData = await req.formData().catch(() => null);
  const file = formData?.get("file");
  const kind =
    formData?.get("kind") === "CUSTOMER_SKETCH" ? "CUSTOMER_SKETCH" : "CUSTOMER_REFERENCE";

  if (!(file instanceof File)) {
    return apiError("FILE_REQUIRED", "Upload file field 'file' is required.", 400);
  }

  if (file.size <= 0) {
    return apiError("EMPTY_FILE", "Uploaded file cannot be empty.", 400);
  }
  if (file.size > MAX_PRIVATE_UPLOAD_BYTES) {
    return apiError(
      "FILE_TOO_LARGE",
      `File exceeds the ${Math.round(MAX_PRIVATE_UPLOAD_BYTES / (1024 * 1024))} MB upload limit.`,
      413,
    );
  }
  if (owned.attachments.length >= 10) {
    return apiError(
      "ATTACHMENT_LIMIT_REACHED",
      "A maximum of 10 reference files may be attached to one design request.",
      400,
    );
  }

  let savedStorageKey: string | null = null;
  try {
    const buf = Buffer.from(await file.arrayBuffer());
    const saved = await savePrivateDesignAttachment({
      buffer: buf,
      originalFileName: file.name,
    });
    savedStorageKey = saved.storageKey;

    const attachmentId = await addDesignAttachmentRecord({
      designRequestId,
      uploadedByUserId: auth.session.userId,
      attachmentKind: kind,
      ...saved,
    });

    return apiOk(
      { attachmentId, fileName: saved.sanitizedFileName, mimeType: saved.mimeType },
      201,
    );
  } catch (err) {
    if (savedStorageKey) {
      await deletePrivateAttachmentBestEffort(savedStorageKey);
    }
    if (err instanceof StorageValidationError) {
      return apiError("UPLOAD_REJECTED", err.message, 400);
    }
    return apiError("UPLOAD_REJECTED", "Uploaded file could not be processed.", 400);
  }
}
