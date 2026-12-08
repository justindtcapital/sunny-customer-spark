import { createMiddleware, createServerOnlyFn } from "@tanstack/react-start";
import { getRequestHeader } from "@tanstack/react-start/server";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { allowedTeamEmail } from "@/lib/team-access";

const requestToken = createServerOnlyFn(() => getRequestHeader("authorization")?.replace(/^Bearer /, ""));

/**
 * A signed-in person whose email address is confirmed: either a teammate or an outside viewer.
 * It proves identity only; each external-dashboard handler still checks that dashboard's viewer list.
 */
export const requireVerifiedEmail = createMiddleware({ type: "function" })
  .middleware([requireSupabaseAuth])
  .server(async ({ next, context }) => {
    const token = requestToken();
    const { data, error } = await context.supabase.auth.getUser(token);
    const email = (data.user?.email || "").trim().toLowerCase();
    if (error || !email || !data.user?.email_confirmed_at || data.user.id !== context.userId) {
      throw new Error("Verified sign-in required.");
    }
    return next({ context: { email, teamEmail: allowedTeamEmail(email) } });
  });
