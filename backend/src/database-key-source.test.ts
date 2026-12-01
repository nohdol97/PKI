// DBE-R4: the backend asks the shell for the database key and takes only a well-formed answer.
import { describe, expect, it } from "vitest";
import { channelDatabaseKey } from "./database-key-source.ts";

const KEY = new Uint8Array(32).fill(0x44);

describe("channelDatabaseKey (DBE-R4)", () => {
  it("posts a request per call and resolves it with the shell's answer", async () => {
    const posted: { id: number; mode: string }[] = [];
    const { source, deliver } = channelDatabaseKey((m) => posted.push(m as never));
    const read = source.read();
    const create = source.create();
    expect(posted.map((p) => p.mode)).toEqual(["read", "create"]);
    const [first, second] = posted;
    expect(deliver({ type: "db-key", id: second?.id, state: "missing" })).toBe(true);
    expect(
      deliver({
        type: "db-key",
        id: first?.id,
        state: "present",
        key: Buffer.from(KEY).toString("base64"),
      }),
    ).toBe(true);
    expect(await create).toEqual({ state: "missing" });
    expect(await read).toEqual({ state: "present", key: KEY });
  });

  it("drops a key of the wrong length or with extra fields, and an unanswered request is unavailable", async () => {
    const posted: { id: number }[] = [];
    const { source, deliver } = channelDatabaseKey((m) => posted.push(m as never), 20);
    const read = source.read();
    const id = posted[0]?.id;
    const short = Buffer.from(KEY.subarray(0, 16)).toString("base64");
    expect(deliver({ type: "db-key", id, state: "present", key: short })).toBe(false);
    expect(deliver({ type: "db-key", id, state: "missing", key: "x" })).toBe(false);
    expect(await read).toEqual({ state: "unavailable" });
  });
});
