import { loadReadingReader } from "./norwegian";
import type { ReadingLanguage } from "./reading-languages";
import { watch } from "./dom-watch";

/** A page rendered in English (loyalty, staff screens) read in the brand's language */
export async function readEnglishPageIn(root: HTMLElement, language: ReadingLanguage): Promise<() => void> {
  const norwegian = await loadReadingReader(language);
  return watch(root, value => {
    if (!/[A-Za-z]{2}/.test(value)) return null;
    const lead = value.slice(0, value.length - value.trimStart().length), tail = value.slice(value.trimEnd().length);
    const read = norwegian(value);
    return read ? lead + read + tail : null;
  });
}
