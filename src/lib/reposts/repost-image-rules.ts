import { IMAGE_UPLOAD_MIME_TYPES } from "@/lib/media/image-frames";

// The images of a repost, uploaded straight to storage. Client-safe, so the form can refuse a file
// before asking for an upload address.
export const REPOST_IMAGE_RULES = {
  maxBytes: 8 * 1024 * 1024,
  mimeTypes: IMAGE_UPLOAD_MIME_TYPES,
} as const;

export const REPOST_IMAGE_EXTENSIONS: Record<(typeof IMAGE_UPLOAD_MIME_TYPES)[number], string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};
