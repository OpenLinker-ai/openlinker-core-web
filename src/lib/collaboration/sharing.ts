import { z } from "zod";

import { ID, RestrictedGrant, Stamp } from "@/lib/collaboration/contract";

export const pendingPath = "/api/v1/collaboration/invitations/pending";

export const PendingApplication = z.strictObject({
  id: ID,
  role: RestrictedGrant.shape.role,
  applicant_id: ID,
  short_code: z.string().regex(/^[0-9]{6}$/),
  expires_at: Stamp,
});
export type PendingApplication = z.infer<typeof PendingApplication>;

export function pendingApplications(account: string) {
  return z.strictObject({ items: z.array(PendingApplication) }).refine(({ items }) =>
    items.every(item => item.applicant_id === account) && new Set(items.map(item => item.id)).size === items.length,
  );
}
