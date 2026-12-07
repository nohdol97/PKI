// The stored-record reads of the 「원본」 screen's raw view (RAW-R6, R7): the mail and messenger records the
// product holds, listed newest arrival first, and one stored version in full. Every text here is imported and
// untrusted; the screen draws it as text only (RAW-R11).
import { z } from "zod";
import { AttachmentSchema, RawPayloadSchema } from "./connector.ts";

export const SOURCE_RECORD_KINDS = ["mail", "messenger"] as const;

export const SourceRecordsRequestSchema = z.strictObject({
  kind: z.enum(SOURCE_RECORD_KINDS).optional(),
  /** The previous answer's `next`: only version rows below it are read. */
  before: z.int().positive().optional(),
});

export const SourceRecordRowSchema = z.object({
  /** The row number of the source's latest version. */
  versionId: z.int().positive(),
  kind: z.enum(SOURCE_RECORD_KINDS),
  title: z.string(),
  author: z.string().optional(),
  participants: z.array(z.string()),
  /** As stored, not reformatted. */
  createdAt: z.string().optional(),
  threadId: z.string().optional(),
  hasRaw: z.boolean(),
});

export const SourceRecordsResponseSchema = z.object({
  records: z.array(SourceRecordRowSchema),
  next: z.int().positive().nullable(),
});

export const SourceRecordRequestSchema = z.strictObject({ versionId: z.int().positive() });

/** One stored version as it is held; `raw` is null when the Connector gave none. */
export const SourceRecordViewSchema = z.object({
  versionId: z.int().positive(),
  version: z.int().positive(),
  latestVersion: z.int().positive(),
  connectorId: z.string(),
  namespace: z.string(),
  externalId: z.string(),
  revision: z.int().nullable(),
  recordSchemaVersion: z.int().positive(),
  contentHash: z.string(),
  accessScope: z.array(z.string()).nullable(),
  title: z.string(),
  body: z.string(),
  blocks: z.array(z.unknown()).nullable(),
  meta: z.object({
    sourceType: z.string().optional(),
    sourceUrl: z.string().optional(),
    author: z.string().optional(),
    participants: z.array(z.string()).optional(),
    threadId: z.string().optional(),
    createdAt: z.string().optional(),
    updatedAt: z.string().optional(),
    metadata: z.record(z.string(), z.unknown()).optional(),
    attachments: z.array(AttachmentSchema).optional(),
  }),
  raw: RawPayloadSchema.nullable(),
});
export type SourceRecordRow = z.infer<typeof SourceRecordRowSchema>;
export type SourceRecordView = z.infer<typeof SourceRecordViewSchema>;
