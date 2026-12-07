export type ActionResult<T> = { ok: true; data: T } | { ok: false; message: string };

// Expected validation failures must be returned, not thrown across the RSC boundary.
export async function actionResult<T>(operation: () => Promise<T>, fallback: string): Promise<ActionResult<T>> {
  try {
    return { ok: true, data: await operation() };
  } catch (error) {
    if (error instanceof Error && error.name === "ZodError") {
      // Show the field's own Arabic message (a password rule, an email), the plan wording only when there is none
      const issue = (error as Error & { issues?: { message?: string }[] }).issues?.[0]?.message ?? "";
      return { ok: false, message: /[\u0600-\u06ff]/.test(issue) && issue.length < 200 ? issue : "راجع بيانات الباقة: الاسم والأسعار والمدة ثم احفظ مجددًا" };
    }
    // Only application-authored Arabic Error messages are user-facing.
    // Raw database objects, stack traces and framework errors stay on the server.
    const message = error instanceof Error && /[\u0600-\u06ff]/.test(error.message) && error.message.length < 400
      ? error.message : fallback;
    return { ok: false, message };
  }
}
