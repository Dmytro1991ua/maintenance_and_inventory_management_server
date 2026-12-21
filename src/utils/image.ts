// The first bytes every file of each allowed image type starts with.
const JPEG_SIGNATURE = [0xff, 0xd8, 0xff];
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
// WebP: "RIFF", a 4-byte size, then "WEBP".
const RIFF_SIGNATURE = [0x52, 0x49, 0x46, 0x46];
const WEBP_SIGNATURE = [0x57, 0x45, 0x42, 0x50];
const WEBP_SIGNATURE_OFFSET = 8;

const startsWith = (buffer: Buffer, signature: number[], offset = 0): boolean =>
  buffer.length >= offset + signature.length &&
  signature.every((byte, index) => buffer[offset + index] === byte);

const SIGNATURE_CHECKS: Record<string, (buffer: Buffer) => boolean> = {
  "image/jpeg": (buffer) => startsWith(buffer, JPEG_SIGNATURE),
  "image/png": (buffer) => startsWith(buffer, PNG_SIGNATURE),
  "image/webp": (buffer) =>
    startsWith(buffer, RIFF_SIGNATURE) && startsWith(buffer, WEBP_SIGNATURE, WEBP_SIGNATURE_OFFSET),
};

/** Whether the bytes match the declared type (which alone is just a header). */
export const isImageOfType = (buffer: Buffer, mimetype: string): boolean =>
  SIGNATURE_CHECKS[mimetype]?.(buffer) ?? false;
