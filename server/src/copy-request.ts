import { z } from "zod";

export const copyRequestSchema = z.object({
  clientId: z.string().uuid(),
  requestToken: z.string().min(20),
  volumeRoot: z.string().regex(/^[A-Za-z]:\\$/),
  sourcePath: z.string().regex(/^[A-Za-z]:\\/).max(1000),
  destinationPath: z.string().regex(/^[A-Za-z]:\\/).max(1000),
}).superRefine((request, context) => {
  if (!request.destinationPath.toLowerCase().startsWith(request.volumeRoot.toLowerCase())) {
    context.addIssue({ code: "custom", message: "destinationPath must be on volumeRoot" });
  }
});
