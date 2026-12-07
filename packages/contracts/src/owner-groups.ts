// GRA-R1 to R9: the request and response schemas of the eight owner-group routes. An owner key is
// "personal" or a group id ("local:…", "site:…"): a label on an original, never an access rule (GRA-D2).
import { z } from "zod";

/** "personal", or a group id ("local:…", "site:…"). */
export const OwnerKeySchema = z.string().min(1).max(200);
export type OwnerKey = z.infer<typeof OwnerKeySchema>;

export const PERSONAL_OWNER = "personal";

export const OwnerGroupSchema = z.object({
  id: z.string(),
  name: z.string(),
  origin: z.enum(["local", "site"]),
  state: z.enum(["active", "inactive"]),
  /** How many originals the `display` read shows (`visible`) in this group. */
  sources: z.int().nonnegative(),
});

export const OwnerDirectorySchema = z.discriminatedUnion("state", [
  /** No directory registered: local groups are used. */
  z.object({ state: z.literal("local") }),
  z.object({ state: z.literal("ready"), syncedAt: z.string() }),
  z.object({
    state: z.literal("unavailable"),
    reason: z.enum(["directory-failed", "directory-invalid"]),
    /** The last answer that was taken, or null when there was none. */
    syncedAt: z.string().nullable(),
  }),
]);
export type OwnerDirectory = z.infer<typeof OwnerDirectorySchema>;

export const OwnerGroupsResponseSchema = z.object({
  directory: OwnerDirectorySchema,
  groups: z.array(OwnerGroupSchema),
  personalSources: z.int().nonnegative(),
  instances: z.array(z.object({ connectorId: z.string(), owner: OwnerKeySchema })),
});
export type OwnerGroupsResponse = z.infer<typeof OwnerGroupsResponseSchema>;

/** The refusals of the owner-group routes; also members of the API's error codes. */
export const OWNER_GROUP_ERRORS = [
  "site-managed",
  "group-inactive",
  "group-unknown",
  "name-invalid",
  "name-taken",
] as const;
export type OwnerGroupError = (typeof OWNER_GROUP_ERRORS)[number];

export const CreateOwnerGroupRequestSchema = z.strictObject({ name: z.string() });
export const CreateOwnerGroupResponseSchema = z.object({ id: z.string() });
export const RenameOwnerGroupRequestSchema = z.strictObject({ id: z.string(), name: z.string() });
export const RenameOwnerGroupResponseSchema = z.object({});
export const RemoveOwnerGroupRequestSchema = z.strictObject({ id: z.string() });
export const RemoveOwnerGroupResponseSchema = z.object({
  /** How many originals went back to personal. */
  reverted: z.int().nonnegative(),
});
export const AssignOwnerRequestSchema = z.strictObject({
  sourceIds: z.array(z.int()).min(1).max(200),
  owner: OwnerKeySchema,
});
export const AssignOwnerResponseSchema = z.object({ assigned: z.int().nonnegative() });
export const SetInstanceOwnerRequestSchema = z.strictObject({
  connectorId: z.string(),
  owner: OwnerKeySchema,
});
export const SetInstanceOwnerResponseSchema = z.object({});
export const OwnerSourcesRequestSchema = z.strictObject({
  owner: OwnerKeySchema,
  /** The previous answer's `next`: only originals whose number is below it are read. */
  after: z.int().positive().optional(),
});
