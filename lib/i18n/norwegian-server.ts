import "server-only";
import dictionary from "./interface-nb.json";
import { norwegianReader } from "./norwegian";

/** Server-side Norwegian reading of English wording: wallet passes and other text built on the server */
export const norwegianText = norwegianReader(dictionary);

const TEXT_KEYS = new Set(["label", "value", "header", "body", "string", "changeMessage", "description", "logoText", "organizationName"]);

/** A wallet pass or object with its English wording read in Norwegian; identifiers, links and numbers are left as they are */
export function inNorwegian<T>(input: T): T {
  const walk = (value: unknown, key?: string): unknown => {
    if (typeof value === "string") {
      if (key === "language" && value === "en") return "nb";
      return key && TEXT_KEYS.has(key) ? norwegianText(value) ?? value : value;
    }
    if (Array.isArray(value)) return value.map(item => walk(item));
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, walk(item, name)]));
    return value;
  };
  return walk(input) as T;
}
