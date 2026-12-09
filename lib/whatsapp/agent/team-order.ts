/**
 * User's word of 2026-12-02, after the agent stayed silent for an hour in chats the team had answered: the last
 * words of the team's answer to a customer's notice tell the agent what to do next. «كمل» and the agent goes on
 * with the customer once the answer has reached them; «اسكت» and it stays silent in that chat for the pause
 * («ساعة كاملة»). Without either word the agent goes on, because an answer the team sends through the agent is
 * not the team taking the chat over. The order itself never reaches the customer.
 *
 * A message typed by hand inside the customer's own chat is another matter: nothing can be added to it without
 * the customer reading it, so it still pauses the agent as before.
 */
export type TeamOrder = "continue" | "silent" | null;

const SILENT = "(?:[اأ]سكت|لا\\s+تتكلم|لا\\s+ترد|لا\\s+تكمل)(?:\\s+(?:مع\\s+العميل|معه|معها|معاه|عليه|عليها|على\\s+العميل))?";
const CONTINUE = "(?:كم[ّ]?ل|[اأ]كمل)(?:\\s+(?:محادثتك|المحادثة|المحادثه|معه|معها|معاه|مع\\s+العميل|الرد|ردك))?";
const atEnd = (words: string) => new RegExp(`(?:^|[\\s،,.:؛;!\\-–—])(?:${words})[\\s.!،]*$`, "u");
const ORDERS: [Exclude<TeamOrder, null>, RegExp][] = [["silent", atEnd(SILENT)], ["continue", atEnd(CONTINUE)]];

/** The answer without its closing order, and the order. An answer may be the order alone. */
export function readTeamOrder(words: string): { text: string; order: TeamOrder } {
  const value = words.trim();
  for (const [order, pattern] of ORDERS) {
    const match = value.match(pattern);
    if (match && match.index !== undefined) return { text: value.slice(0, match.index).replace(/[\s،,.:؛;\-–—]+$/u, ""), order };
  }
  return { text: value, order: null };
}

const pauseLabel = (hours: number) => (hours === 1 ? "ساعة" : hours === 2 ? "ساعتين" : `${hours} ساعات`);

export type TeamAnswerDeps = {
  /** Sends the team's words (or file) to the customer. Null when nothing left; "unknown" when it left without an id. */
  send: (target: string, text: string) => Promise<string | null>;
  record: (target: string, providerId: string | null, text: string) => PromiseLike<unknown>;
  pause: (target: string, hours: number) => PromiseLike<unknown>;
  resume: (target: string) => PromiseLike<unknown>;
  /** One line for the team, in the team chat. The team always gets one. */
  say: (line: string) => PromiseLike<unknown>;
  /**
   * User's word of 2026-12-09: given both, the chat stays with the team after his answer until he says «كمل», which
   * lets the agent go on at once with explanations only. Without them the 2026-12-02 rule above applies.
   */
  hold?: (target: string) => PromiseLike<unknown>;
  release?: (target: string) => PromiseLike<unknown>;
};

/**
 * Delivers one team answer to a customer and leaves the agent as the answer's last words ask. The team is told
 * every time what happened: delivered or not, and whether the agent goes on or is silent.
 */
export async function deliverTeamAnswer(deps: TeamAnswerDeps, target: string, words: string, pauseHours: number, carriesFile = false): Promise<"delivered" | "order_only" | "not_sent"> {
  const read = readTeamOrder(words);
  const order = read.order;
  // A photo or a file is an answer by itself: it leaves even when its caption is only the order, or empty.
  const text = read.text || (carriesFile ? " " : "");
  const customer = `+${target.replace(/@c\.us$/, "")}`;
  if (text) {
    const sent = await deps.send(target, text);
    if (!sent) {
      await deps.say(`ما قدرت أوصل ردك للعميل ${customer} الحين، أرسله مرة ثانية`);
      return "not_sent";
    }
    await deps.record(target, sent === "unknown" ? null : sent, text);
  }
  if (deps.hold && deps.release) {
    if (order === "continue") {
      await deps.release(target);
      await deps.say(text ? `✅ وصل ردك للعميل ${customer}\nوالوكيل يكمل معه شرح النظام فقط` : `تمام، الوكيل يكمل مع العميل ${customer} شرح النظام فقط`);
    } else {
      await deps.hold(target);
      const how = `ولما تبغاه يكمل معه شرح النظام اكتب «كمل مع الرقم ${customer}» أو «كمل» في آخر ردك`;
      await deps.say(text ? `✅ وصل ردك للعميل ${customer}\nوالوكيل موقف عنه لين تقول له\n${how}` : `تمام، الوكيل موقف عن العميل ${customer} لين تقول له\n${how}`);
    }
    return text ? "delivered" : "order_only";
  }
  if (order === "silent") {
    await deps.pause(target, pauseHours);
    await deps.say(text ? `✅ وصل ردك للعميل ${customer}\nوالوكيل ساكت عنه ${pauseLabel(pauseHours)}` : `تمام، الوكيل ساكت عن العميل ${customer} ${pauseLabel(pauseHours)}`);
  } else {
    await deps.resume(target);
    await deps.say(!text ? `تمام، الوكيل يكمل مع العميل ${customer} بعد ساعة`
      : order === "continue" ? `✅ وصل ردك للعميل ${customer}\nوالوكيل يكمل معه بعد ساعة`
        : `✅ وصل ردك للعميل ${customer}\nوالوكيل يكمل معه بعد ساعة. لو تبغاه يسكت عنه اكتب «اسكت» في آخر ردك`);
  }
  return text ? "delivered" : "order_only";
}
