import { z } from "zod";

export const policyStatusSchema = z.object({
  clientId: z.string().uuid(),
  apiKey: z.string(),
  state: z.enum(["enabled", "disabled", "enable_failed", "disable_pending_busy"]),
  detail: z.string().max(1000).nullish().transform((value) => value ?? undefined),
});
