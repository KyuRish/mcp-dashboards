export const NOTE_IMAGE_LIMIT = 4 * 1024 * 1024;
export const NOTE_IMAGE_COUNT = 2;
export const NOTE_VIDEO_LIMIT = 2048;

export function noteVideoLink(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > NOTE_VIDEO_LIMIT) return undefined;
  const text = value.trim();
  if (!/^https?:\/\//i.test(text) || /\s/.test(text)) return undefined;
  try {
    const link = new URL(text);
    if (link.username || link.password || link.href.length > NOTE_VIDEO_LIMIT) return undefined;
    return link.href;
  } catch { return undefined; }
}
