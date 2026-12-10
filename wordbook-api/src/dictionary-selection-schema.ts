import { z } from "zod";

export const DictionarySenseSelectionSchema = z.object({
  kind: z.literal("original-query-scoped-sense"),
  id: z.string().min(1).max(180).regex(/^[A-Za-z0-9._:-]+$/),
  rowSha256: z.string().regex(/^[a-f0-9]{64}$/)
}).strict();
export type DictionarySenseSelection = z.infer<typeof DictionarySenseSelectionSchema>;

export const PrivateDictionarySelectionRequestSchema = z.object({
  term: z.string().trim().min(1).max(200),
  selection: DictionarySenseSelectionSchema,
  mutationId: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
}).strict();
