import { createServerFn } from "@tanstack/react-start";
import { saveDomainEditsSchema } from "@/lib/vic-domain-edits";
import { requireTeamAuth } from "./team-auth";

export const approveDomainEditsFn = createServerFn({ method: "POST" })
  .middleware([requireTeamAuth])
  .inputValidator(input => saveDomainEditsSchema.parse(input))
  .handler(async ({ data, context }) => {
    const { saveReviewedDomainEdits } = await import("./vic-domain-edits.server");
    const result = await saveReviewedDomainEdits(data, context);
    if (data.edits.some(r => r.edit.entity === "portco") && result.value.updated > 0) {
      const { notifyLandscapesInBackground } = await import("./landscapes-sync.server");
      await notifyLandscapesInBackground("vic-domain-classifications", context.teamEmail);
    }
    return result;
  });