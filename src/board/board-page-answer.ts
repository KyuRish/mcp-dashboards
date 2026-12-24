import { applyOps, BoardError, describePicture, savePictureBytes } from "./board-store.js";
import type { ApplyOptions, ApplyResult, BoardOp, BoardState } from "./board-model.js";
import { NOTE_IMAGE_COUNT, NOTE_IMAGE_LIMIT } from "./board-note-media.js";

const MAX_ENCODED_IMAGE = 4 * Math.ceil(NOTE_IMAGE_LIMIT / 3);
export const NOTE_MEDIA_BODY_LIMIT = NOTE_IMAGE_COUNT * MAX_ENCODED_IMAGE + 32 * 1024;

export async function applyPageOps(state: BoardState, ops: BoardOp[], opts: ApplyOptions, file: string): Promise<ApplyResult> {
  const isAnswer = (op: BoardOp) => op?.op === "decide" && op.act === "answer";
  const attachments = ops.filter((op) => op && (Object.hasOwn(op, "noteImages") || Object.hasOwn(op, "videoUrl")));
  if (ops.some((op) => isAnswer(op) && Object.hasOwn(op, "images"))) throw new BoardError("Attach image files to your answer instead of naming stored pictures");
  if (!attachments.length) return applyOps(state, ops, opts);
  if (ops.length !== 1 || !isAnswer(attachments[0])) throw new BoardError("Send note attachments with one decision answer");

  const { noteImages, ...answer } = attachments[0] as BoardOp & { noteImages?: unknown };
  if (noteImages !== undefined && (!Array.isArray(noteImages) || noteImages.length > NOTE_IMAGE_COUNT)) throw new BoardError("A note can attach at most two images");
  const pictures = (noteImages ?? []).map((encoded: unknown) => {
    if (typeof encoded !== "string" || !encoded.length || encoded.length > MAX_ENCODED_IMAGE) throw new BoardError("Each note image must be no larger than 4 MB");
    const bytes = Buffer.from(encoded, "base64");
    if (bytes.length > NOTE_IMAGE_LIMIT || bytes.toString("base64") !== encoded) throw new BoardError("Select a valid note image no larger than 4 MB");
    return { bytes, image: describePicture(bytes) };
  });
  const result = applyOps(state, [{ ...answer, ...(pictures.length ? { images: pictures.map((p) => p.image) } : {}) }], opts);
  if (result.ok) for (const { bytes, image } of pictures) await savePictureBytes(file, bytes, image);
  return result;
}
