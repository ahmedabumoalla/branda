import { loadNorwegianReader } from "./norwegian";
import { watch } from "./dom-watch";

/** A page rendered in English (loyalty, staff screens) read in Norwegian */
export async function readEnglishPageInNorwegian(root: HTMLElement): Promise<() => void> {
  const norwegian = await loadNorwegianReader();
  return watch(root, value => {
    if (!/[A-Za-z]{2}/.test(value)) return null;
    const lead = value.slice(0, value.length - value.trimStart().length), tail = value.slice(value.trimEnd().length);
    const read = norwegian(value);
    return read ? lead + read + tail : null;
  });
}
