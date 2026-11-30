import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { MAX_PRIVATE_UPLOAD_BYTES } from "@/shared/constants/boutique";

export type VerifiedMimeType = "image/jpeg" | "image/png" | "image/webp" | "application/pdf";

const MAX_RASTER_DIMENSION_PX = 8000;
const MAX_INPUT_PIXELS = 40_000_000;

export class StorageValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StorageValidationError";
  }
}

/** Verify binary magic bytes instead of trusting HTTP Content-Type or filename extension. */
export function detectVerifiedMimeType(buffer: Buffer): VerifiedMimeType | null {
  if (buffer.length < 12) return null;

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return "image/jpeg";
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return "image/png";
  }
  // WEBP: RIFF....WEBP
  if (
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }
  // PDF: %PDF-1. or %PDF-2.
  const pdfHeader = buffer.subarray(0, 7).toString("ascii");
  if (/^%PDF-[12]\./.test(pdfHeader)) {
    return "application/pdf";
  }

  return null;
}

export function validatePdfSafety(buffer: Buffer): void {
  const tailSlice = buffer.subarray(Math.max(0, buffer.length - 4096)).toString("latin1");
  if (!tailSlice.includes("%%EOF")) {
    throw new StorageValidationError("Uploaded PDF appears truncated or malformed.");
  }
  const fullText = buffer.toString("latin1");
  const dangerousToken = /\/(JavaScript|JS|OpenAction|AA|Launch|EmbeddedFile|RichMedia)\b/i;
  if (dangerousToken.test(fullText)) {
    throw new StorageValidationError(
      "PDF files containing active scripts, actions, or embedded files are not permitted.",
    );
  }
}

async function createBoundedSharpPipeline(buffer: Buffer): Promise<sharp.Sharp> {
  const instance = sharp(buffer, {
    limitInputPixels: MAX_INPUT_PIXELS,
    animated: false,
    failOn: "error",
  });
  const meta = await instance.metadata();
  if (
    !meta.width ||
    !meta.height ||
    meta.width > MAX_RASTER_DIMENSION_PX ||
    meta.height > MAX_RASTER_DIMENSION_PX
  ) {
    throw new StorageValidationError(
      `Image dimensions must not exceed ${MAX_RASTER_DIMENSION_PX}x${MAX_RASTER_DIMENSION_PX} pixels.`,
    );
  }
  return instance;
}

export function sanitizeOriginalFileName(name: string): string {
  const base = path
    .basename(name)
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .replace(/^\.+/, "");
  if (!base || base === "." || base === "..") {
    return "attachment";
  }
  return base.slice(0, 120);
}

function assertLocalStorageDriverActive(): void {
  const provider = (process.env.MEDIA_PROVIDER ?? "LOCAL_DISK").trim().toUpperCase();
  if (provider !== "LOCAL_DISK") {
    throw new Error(
      `Configured MEDIA_PROVIDER (${provider}) cloud adapter is not implemented yet.`,
    );
  }
}

function privateStorageRoot(): string {
  return path.resolve(process.cwd(), "storage", "private");
}

function publicMediaRoot(): string {
  return path.resolve(process.cwd(), "public", "images", "uploads");
}

export async function savePrivateDesignAttachment(params: {
  buffer: Buffer;
  originalFileName: string;
}): Promise<{
  storageProvider: string;
  storageKey: string;
  sanitizedFileName: string;
  mimeType: VerifiedMimeType;
  fileSizeBytes: number;
  sha256Checksum: string;
}> {
  assertLocalStorageDriverActive();
  if (params.buffer.length === 0 || params.buffer.length > MAX_PRIVATE_UPLOAD_BYTES) {
    throw new StorageValidationError("File size must be between 1 byte and 10 MB.");
  }

  const mimeType = detectVerifiedMimeType(params.buffer);
  if (!mimeType) {
    throw new StorageValidationError(
      "Unsupported file signature. Only JPEG, PNG, WEBP, and PDF files are permitted.",
    );
  }

  // Re-encode raster images with sharp to strip hidden EXIF/GPS metadata & neutralise polyglot payloads
  let cleanBuffer = params.buffer;
  if (mimeType === "application/pdf") {
    validatePdfSafety(params.buffer);
  } else {
    const pipeline = await createBoundedSharpPipeline(params.buffer);
    cleanBuffer = await pipeline.rotate().webp({ quality: 86 }).toBuffer();
  }

  const finalMime: VerifiedMimeType =
    mimeType === "application/pdf" ? "application/pdf" : "image/webp";
  const ext = finalMime === "application/pdf" ? "pdf" : "webp";
  const randomKey = `${crypto.randomUUID()}.${ext}`;
  const root = privateStorageRoot();
  await fs.mkdir(root, { recursive: true });
  const targetPath = path.resolve(root, randomKey);

  // Path traversal defense-in-depth
  if (!targetPath.startsWith(root + path.sep)) {
    throw new Error("Invalid storage path.");
  }

  await fs.writeFile(targetPath, cleanBuffer);

  const sha256Checksum = crypto.createHash("sha256").update(cleanBuffer).digest("hex");

  return {
    storageProvider: "LOCAL_DISK",
    storageKey: randomKey,
    sanitizedFileName: sanitizeOriginalFileName(params.originalFileName),
    mimeType: finalMime,
    fileSizeBytes: cleanBuffer.length,
    sha256Checksum,
  };
}

export async function readPrivateAttachment(storageKey: string): Promise<Buffer> {
  assertLocalStorageDriverActive();
  if (!/^[0-9a-f-]{36}\.(webp|pdf|png|jpg)$/i.test(storageKey)) {
    throw new Error("Invalid storage key.");
  }
  const root = privateStorageRoot();
  const targetPath = path.resolve(root, storageKey);
  if (!targetPath.startsWith(root + path.sep)) {
    throw new Error("Path traversal blocked.");
  }
  return fs.readFile(targetPath);
}

export async function deletePrivateAttachmentBestEffort(storageKey: string): Promise<void> {
  if (!/^[0-9a-f-]{36}\.(webp|pdf|png|jpg)$/i.test(storageKey)) {
    return;
  }
  const root = privateStorageRoot();
  const targetPath = path.resolve(root, storageKey);
  if (!targetPath.startsWith(root + path.sep)) {
    return;
  }
  await fs.unlink(targetPath).catch(() => {});
}

export async function deletePublicImageVariantsBestEffort(urls: string[]): Promise<void> {
  const root = publicMediaRoot();
  for (const url of urls) {
    if (!url.startsWith("/images/uploads/")) continue;
    const rel = path.basename(url);
    if (!/^[a-zA-Z0-9._-]+$/.test(rel)) continue;
    const targetPath = path.resolve(root, rel);
    if (!targetPath.startsWith(root + path.sep)) continue;
    await fs.unlink(targetPath).catch(() => {});
  }
}

export async function savePublicProductImageVariants(params: {
  buffer: Buffer;
  slugPrefix: string;
}): Promise<{
  thumbnailUrl: string;
  cardUrl: string;
  detailUrl: string;
  width: number;
  height: number;
}> {
  assertLocalStorageDriverActive();
  if (params.buffer.length === 0 || params.buffer.length > MAX_PRIVATE_UPLOAD_BYTES) {
    throw new StorageValidationError("Image size must be between 1 byte and 10 MB.");
  }
  const mime = detectVerifiedMimeType(params.buffer);
  if (!mime || mime === "application/pdf") {
    throw new StorageValidationError(
      "Only JPEG, PNG, or WEBP images are permitted for catalogue photos.",
    );
  }

  const id = `${sanitizeOriginalFileName(params.slugPrefix)}-${crypto.randomBytes(4).toString("hex")}`;
  const outDir = publicMediaRoot();
  await fs.mkdir(outDir, { recursive: true });

  const base = (await createBoundedSharpPipeline(params.buffer)).rotate();
  await Promise.all([
    base
      .clone()
      .resize(280, 373, { fit: "cover" })
      .webp({ quality: 74 })
      .toFile(path.join(outDir, `${id}-thumb.webp`)),
    base
      .clone()
      .resize(480, 640, { fit: "cover" })
      .webp({ quality: 78 })
      .toFile(path.join(outDir, `${id}-card.webp`)),
    base
      .clone()
      .resize(960, 1280, { fit: "cover" })
      .webp({ quality: 84 })
      .toFile(path.join(outDir, `${id}-detail.webp`)),
  ]);

  return {
    thumbnailUrl: `/images/uploads/${id}-thumb.webp`,
    cardUrl: `/images/uploads/${id}-card.webp`,
    detailUrl: `/images/uploads/${id}-detail.webp`,
    width: 960,
    height: 1280,
  };
}
