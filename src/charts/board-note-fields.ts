import { NOTE_VIDEO_LIMIT } from "../../board-note-media.js";

export const noteMediaFields = (attrs: string) => `<details class="bd-decide__attachments">
  <summary>Attach an image or video link</summary>
  <label class="bd-decide__notel"><span>Images <span class="bd-decide__opt-hint">(up to two, 4 MB each)</span></span><input class="bd-decide__note-files" ${attrs} type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple></label>
  <ul class="bd-decide__note-files-list" aria-label="Selected images"></ul>
  <label class="bd-decide__notel"><span>Video link</span><input class="bd-decide__note-video" ${attrs} type="url" maxlength="${NOTE_VIDEO_LIMIT}" placeholder="https://"></label>
</details>`;

export async function encodeNoteImages(files: readonly File[]): Promise<string[]> {
  return Promise.all(files.map((file) => new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    const refused = () => reject(new Error("Could not read an attached image. Remove it and try again."));
    reader.addEventListener("load", () => {
      const result = reader.result;
      if (typeof result !== "string" || !result.includes(";base64,")) { refused(); return; }
      resolve(result.slice(result.indexOf(",") + 1));
    });
    reader.addEventListener("error", refused);
    reader.addEventListener("abort", refused);
    reader.readAsDataURL(file);
  })));
}
