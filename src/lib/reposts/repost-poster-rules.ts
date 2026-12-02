import { IMAGE_UPLOAD_MIME_TYPES } from "@/lib/media/image-frames";

// The poster of a repost: one image, uploaded straight to storage. Client-safe, so the form can
// refuse a file before asking for an upload address.
export const REPOST_POSTER_RULES = {
  maxBytes: 8 * 1024 * 1024,
  mimeTypes: IMAGE_UPLOAD_MIME_TYPES,
} as const;
