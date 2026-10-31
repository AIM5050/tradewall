import { createFileRoute } from "@tanstack/react-router";
import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";

export const Route = createFileRoute("/api/public/jobs/desk-sync")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        // Allow authentication using your ADMIN_PIN (e.g. Bearer 5050)
        const token = /^Bearer ([^\s,]+)$/.exec(request.headers.get("authorization") ?? "")?.[1];
        const adminPin = process.env["ADMIN_PIN"];
        const isPinAuthorized = Boolean(adminPin && token && token === adminPin);

        if (!isPinAuthorized) {
          const authFailure = await authenticateCronRequest(request);
          if (authFailure) return authFailure;
        }

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { runDeskSync } = await import("@/lib/desk-sync.server");
        const result = await runDeskSync(supabaseAdmin);
        return Response.json({ ok: true, result });
      },
    },
  },
});
