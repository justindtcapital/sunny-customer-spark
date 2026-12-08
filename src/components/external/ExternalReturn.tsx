import { useEffect } from "react";
import { useNavigate } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import { EXTERNAL_RETURN_KEY, TOKEN_PATTERN } from "@/lib/external-dashboard";

/**
 * An outside viewer whose emailed link landed on the app's front door (instead of their dashboard)
 * is sent back to the dashboard they asked for. Signed-out visitors and teammates are untouched.
 */
export function ExternalReturn() {
  const navigate = useNavigate();
  useEffect(() => {
    let active = true;
    const go = async () => {
      const token = localStorage.getItem(EXTERNAL_RETURN_KEY) || "";
      if (!TOKEN_PATTERN.test(token)) return;
      const { data } = await supabase.auth.getSession();
      if (active && data.session) void navigate({ to: "/d/$token", params: { token }, replace: true });
    };
    void go();
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event) => { if (event === "SIGNED_IN") setTimeout(() => void go(), 0); });
    return () => { active = false; subscription.unsubscribe(); };
  }, [navigate]);
  return null;
}
