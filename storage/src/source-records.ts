// The stored-record reads behind the 「원본」 screen's raw view (RAW-R6, R7). Rows are cast to the contract types.
// The list and the one-record read pass the read gate before anything leaves the backend (RAW-R8, backend
// read-gate.ts). The text of `raw` is read here and nowhere else (RAW-R4): the list only says whether there is one.
import type { SourceRecordRow, SourceRecordView } from "@pki/contracts";
import { parseScope } from "./derivatives.ts";
import { IS_LATEST } from "./listing.ts";
import type { SqlDriver } from "./sql-driver.ts";

type Meta = SourceRecordView["meta"];

const parseJson = <T>(text: unknown): T | null => {
  try {
    return typeof text === "string" ? (JSON.parse(text) as T) : null;
  } catch {
    return null;
  }
};

/**
 * The newest `limit` mail and messenger sources by their latest version row, newest arrival first; `kind` narrows to
 * one, `before` to rows below that number. A source is judged by its latest version's `sourceType`.
 */
export function listSourceRecords(
  db: SqlDriver,
  limit: number,
  options: { kind?: "mail" | "messenger" | undefined; before?: number | undefined } = {},
): SourceRecordRow[] {
  const { kind, before } = options;
  return db
    .all(
      `SELECT v.id, v.title, v.meta, v.raw IS NOT NULL AS hasRaw
         FROM source_versions v
        WHERE ${IS_LATEST}
          AND json_extract(v.meta, '$.sourceType') ${kind === undefined ? "IN ('mail', 'messenger')" : "= ?"}
          ${before === undefined ? "" : "AND v.id < ?"}
        ORDER BY v.id DESC LIMIT ?`,
      [...(kind === undefined ? [] : [kind]), ...(before === undefined ? [] : [before]), limit],
    )
    .map((row) => {
      const meta = parseJson<Meta>(row.meta) ?? {};
      return {
        versionId: row.id as number,
        kind: meta.sourceType as "mail" | "messenger",
        title: row.title as string,
        ...(meta.author === undefined ? {} : { author: meta.author }),
        participants: meta.participants ?? [],
        ...(meta.createdAt === undefined ? {} : { createdAt: meta.createdAt }),
        ...(meta.threadId === undefined ? {} : { threadId: meta.threadId }),
        hasRaw: row.hasRaw === 1,
      };
    });
}

/** One stored version in full, by its row number; undefined when no such row is stored. The caller passes the read gate first. */
export function readSourceRecordView(
  db: SqlDriver,
  versionId: number,
): SourceRecordView | undefined {
  const row = db.all(
    `SELECT v.id, v.version, v.revision, v.record_schema_version AS schemaVersion, v.content_hash AS contentHash,
            v.title, v.body, v.blocks, v.meta, v.raw,
            s.connector_instance_id AS connectorId, s.namespace, s.external_id AS externalId, s.access_scope AS scope,
            (SELECT max(version) FROM source_versions WHERE source_id = v.source_id) AS latest
       FROM source_versions v JOIN sources s ON s.id = v.source_id WHERE v.id = ?`,
    [versionId],
  )[0];
  if (!row) return undefined;
  const scope = parseScope((row.scope ?? null) as string | null);
  return {
    versionId: row.id as number,
    version: row.version as number,
    latestVersion: row.latest as number,
    connectorId: row.connectorId as string,
    namespace: row.namespace as string,
    externalId: row.externalId as string,
    revision: (row.revision ?? null) as number | null,
    recordSchemaVersion: row.schemaVersion as number,
    contentHash: row.contentHash as string,
    accessScope: scope && [...scope],
    title: row.title as string,
    body: row.body as string,
    blocks: parseJson<unknown[]>(row.blocks),
    meta: parseJson<Meta>(row.meta) ?? {},
    raw: parseJson<NonNullable<SourceRecordView["raw"]>>(row.raw),
  };
}
