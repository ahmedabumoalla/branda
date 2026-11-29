import "server-only";
import { downloadPrimaryMedia } from "@/lib/whatsapp/agent/primary";

const TRANSCRIBE_LIMIT = 24 * 1024 * 1024;

function extensionFor(mime: string, kind: "audio" | "video") {
  if (/ogg|opus/.test(mime)) return "ogg";
  if (/mpeg|mp3/.test(mime)) return "mp3";
  if (/m4a|aac|mp4a/.test(mime)) return "m4a";
  if (/webm/.test(mime)) return "webm";
  if (/wav/.test(mime)) return "wav";
  return kind === "video" ? "mp4" : "ogg";
}

/**
 * Turns a voice note or the sound of a video into text. Claude reads text and images,
 * not sound, so speech goes through OpenAI's transcription with the key the platform already uses.
 */
export async function transcribeMedia(url: string, mime: string, kind: "audio" | "video"): Promise<string | null> {
  const key = process.env.OPENAI_API_KEY?.trim();
  if (!key) return null;
  const bytes = await downloadPrimaryMedia(url, TRANSCRIBE_LIMIT);
  const form = new FormData();
  const type = mime.split(";")[0].trim() || (kind === "video" ? "video/mp4" : "audio/ogg");
  form.append("file", new Blob([bytes], { type }), `message.${extensionFor(mime, kind)}`);
  form.append("model", "gpt-4o-transcribe");
  const response = await fetch("https://api.openai.com/v1/audio/transcriptions", {
    method: "POST", headers: { authorization: `Bearer ${key}` }, body: form, cache: "no-store", signal: AbortSignal.timeout(45_000),
  });
  if (!response.ok) return null;
  const data = await response.json().catch(() => null) as { text?: unknown } | null;
  const text = typeof data?.text === "string" ? data.text.trim() : "";
  return text ? text.slice(0, 4000) : null;
}
