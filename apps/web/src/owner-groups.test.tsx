// GRA-C9 (R13, R14): the 그룹 자산 tab against a fake API. The view draws the groups with their counts and the
// R14 sentence in all three directory states; creating and assigning go to `createOwnerGroup` and `assignOwner`.
import type { OwnerDirectory, OwnerGroupsResponse } from "@pki/contracts";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { ApiClient } from "./api.ts";
import { GroupAssetsView, performGroupAction } from "./owner-groups.tsx";
import { GROUPS_LOCAL_ONLY } from "./owner-groups-text.ts";

const data = (directory: OwnerDirectory): OwnerGroupsResponse => ({
  directory,
  groups: [{ id: "local:1", name: "법무팀", origin: "local", state: "active", sources: 2 }],
  personalSources: 3,
  instances: [],
});
const view = (directory: OwnerDirectory) =>
  renderToStaticMarkup(
    <GroupAssetsView
      data={data(directory)}
      selected="personal"
      sources={undefined}
      loading={false}
      notice={undefined}
      confirming={undefined}
      target="local:1"
      on={{ onSelect: () => undefined, onAct: () => undefined, onMore: () => undefined }}
      onTarget={() => undefined}
      onConfirm={() => undefined}
    />,
  );

describe("그룹 자산 탭 (GRA-C9)", () => {
  it("draws the groups with their counts, a create input without a directory, and the R14 sentence", () => {
    const html = view({ state: "local" });
    expect(html).toContain(GROUPS_LOCAL_ONLY);
    expect(html).toContain("<bdi>법무팀</bdi> · 로컬 · 2");
    expect(html).toContain("개인 원본 3");
    expect(html).toContain("새 그룹 이름");
  });

  it("with a ready directory has no create input and says the group is managed by the site", () => {
    const html = view({ state: "ready", syncedAt: "2026-12-07T00:00:00Z" });
    expect(html).toContain(GROUPS_LOCAL_ONLY);
    expect(html).toContain("그룹은 배포처가 관리합니다.");
    expect(html).not.toContain("새 그룹 이름");
  });

  it("with an unavailable directory gives the reason sentence and 새로 고침", () => {
    const html = view({ state: "unavailable", reason: "directory-failed", syncedAt: null });
    expect(html).toContain(GROUPS_LOCAL_ONLY);
    expect(html).toContain("배포처 그룹 목록을 읽지 못했습니다");
    expect(html).toContain("새로 고침");
    expect(html).not.toContain("새 그룹 이름");
  });

  it("calls createOwnerGroup and assignOwner, then reads the groups again", async () => {
    const calls: string[] = [];
    const api = vi.fn(async (name: string) => {
      calls.push(name);
      return name === "ownerGroups" ? data({ state: "local" }) : {};
    }) as unknown as ApiClient;
    await performGroupAction(api, { type: "create", name: "법무팀" });
    await performGroupAction(api, { type: "assign", sourceIds: [7], owner: "local:1" });
    expect(calls).toEqual(["createOwnerGroup", "ownerGroups", "assignOwner", "ownerGroups"]);
    expect(api).toHaveBeenCalledWith("createOwnerGroup", { name: "법무팀" });
    expect(api).toHaveBeenCalledWith("assignOwner", { sourceIds: [7], owner: "local:1" });
  });
});
