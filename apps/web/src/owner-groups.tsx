// The 그룹 자산 tab (GRA-R13, R14): the groups with their counts, the originals of the chosen group (or the personal
// ones) with the move between them, each collector's default group, and local groups made, renamed and removed.
// An action goes to its route and the groups are read again; the view holds no state so it can be drawn from data.
import type { OwnerGroupsResponse, RouteResponse } from "@pki/contracts";
import { PERSONAL_OWNER } from "@pki/contracts";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ApiError, type ApiClient } from "./api.ts";
import {
  directoryNoticeText,
  GROUPS_ASSIGN,
  GROUPS_ASSIGN_TARGET,
  GROUPS_CREATE,
  GROUPS_CREATE_LABEL,
  GROUPS_EMPTY,
  GROUPS_INSTANCE_HEAD,
  GROUPS_INSTANCE_OWNER,
  GROUPS_LOCAL_ONLY,
  GROUPS_PERSONAL,
  GROUPS_REFRESH,
  GROUPS_REMOVE,
  GROUPS_REMOVE_CONFIRM_NO,
  GROUPS_REMOVE_CONFIRM_YES,
  GROUPS_RENAME,
  GROUPS_RENAME_LABEL,
  GROUPS_SOURCES_EMPTY,
  GROUPS_TO_PERSONAL,
  INACTIVE_TEXT,
  ORIGIN_TEXT,
  refusalText,
  removeConfirmText,
  removedText,
} from "./owner-groups-text.ts";
import { MoreButton, usePaged } from "./paged-list.tsx";

type OwnerGroup = OwnerGroupsResponse["groups"][number];
type Source = RouteResponse<"ownerSources">["sources"][number];

export type GroupAction =
  | { type: "refresh" }
  | { type: "create"; name: string }
  | { type: "rename"; id: string; name: string }
  | { type: "remove"; id: string }
  | { type: "assign"; sourceIds: number[]; owner: string }
  | { type: "instance"; connectorId: string; owner: string };

/** An action and then the groups read again; `notice` is what the action answered in words (a refusal or the removal's count). */
export async function performGroupAction(
  api: ApiClient,
  action: GroupAction,
): Promise<{ data: OwnerGroupsResponse; notice: string | undefined }> {
  try {
    if (action.type === "refresh")
      return { data: await api("refreshOwnerGroups"), notice: undefined };
    let notice: string | undefined;
    if (action.type === "create") await api("createOwnerGroup", { name: action.name });
    else if (action.type === "rename")
      await api("renameOwnerGroup", { id: action.id, name: action.name });
    else if (action.type === "remove")
      notice = removedText((await api("removeOwnerGroup", { id: action.id })).reverted);
    else if (action.type === "assign")
      await api("assignOwner", { sourceIds: action.sourceIds, owner: action.owner });
    else await api("setInstanceOwner", { connectorId: action.connectorId, owner: action.owner });
    return { data: await api("ownerGroups"), notice };
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    return { data: await api("ownerGroups"), notice: refusalText(error.code) };
  }
}

export interface GroupHandlers {
  onSelect(owner: string): void;
  onAct(action: GroupAction): void;
  onMore(): void;
}

export function GroupAssetsView({
  data,
  selected,
  sources,
  loading,
  notice,
  confirming,
  target,
  on,
  onTarget,
  onConfirm,
}: {
  data: OwnerGroupsResponse;
  /** The list shown: PERSONAL_OWNER or a group id. */
  selected: string;
  sources: { rows: Source[]; next: number | null } | undefined;
  loading: boolean;
  notice: string | undefined;
  /** The group whose removal waits for the yes. */
  confirming: string | undefined;
  /** The group a personal original is put into. */
  target: string;
  on: GroupHandlers;
  onTarget(id: string): void;
  onConfirm(id: string | undefined): void;
}) {
  const { directory, groups } = data;
  const managed = directory.state !== "local";
  const active = groups.filter((g) => g.state === "active");
  const group = groups.find((g) => g.id === selected);
  const noticeText = directoryNoticeText(directory);
  return (
    <>
      <p>{GROUPS_LOCAL_ONLY}</p>
      {noticeText !== null && <p role="status">{noticeText}</p>}
      {managed && (
        <button type="button" onClick={() => on.onAct({ type: "refresh" })}>
          {GROUPS_REFRESH}
        </button>
      )}
      {notice && <p role="status">{notice}</p>}
      {!managed && <CreateForm onCreate={(name) => on.onAct({ type: "create", name })} />}
      <ul className="rows" aria-label="그룹 목록">
        <li>
          <button
            type="button"
            aria-pressed={selected === PERSONAL_OWNER}
            onClick={() => on.onSelect(PERSONAL_OWNER)}
          >
            {GROUPS_PERSONAL} {data.personalSources}
          </button>
        </li>
        {groups.map((g) => (
          <li key={g.id}>
            <button
              type="button"
              aria-pressed={selected === g.id}
              onClick={() => on.onSelect(g.id)}
            >
              <bdi>{g.name}</bdi> · {ORIGIN_TEXT[g.origin]}
              {g.state === "inactive" && ` · ${INACTIVE_TEXT}`} · {g.sources}
            </button>
          </li>
        ))}
      </ul>
      {groups.length === 0 && <p>{GROUPS_EMPTY}</p>}
      {group && !managed && (
        <RenameForm
          key={group.id}
          group={group}
          onRename={(name) => on.onAct({ type: "rename", id: group.id, name })}
        />
      )}
      {group?.origin === "local" && (
        <div>
          <button type="button" onClick={() => onConfirm(group.id)}>
            {GROUPS_REMOVE}
          </button>
          {confirming === group.id && (
            <div role="alertdialog" aria-label="그룹 지우기 확인">
              <p>{removeConfirmText(group.sources)}</p>
              <button
                type="button"
                onClick={() => {
                  onConfirm(undefined);
                  on.onAct({ type: "remove", id: group.id });
                }}
              >
                {GROUPS_REMOVE_CONFIRM_YES}
              </button>
              <button type="button" onClick={() => onConfirm(undefined)}>
                {GROUPS_REMOVE_CONFIRM_NO}
              </button>
            </div>
          )}
        </div>
      )}
      {selected === PERSONAL_OWNER && active.length > 0 && (
        <label>
          {GROUPS_ASSIGN_TARGET}{" "}
          <select value={target} onChange={(e) => onTarget(e.target.value)}>
            {active.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {sources?.rows.length === 0 && <p>{GROUPS_SOURCES_EMPTY}</p>}
      <ul className="rows" aria-label="원본 목록">
        {sources?.rows.map((s) => (
          <li key={s.id}>
            <bdi>{s.title}</bdi>{" "}
            {selected === PERSONAL_OWNER ? (
              <button
                type="button"
                aria-label={`${s.title} ${GROUPS_ASSIGN}`}
                disabled={target === ""}
                onClick={() => on.onAct({ type: "assign", sourceIds: [s.id], owner: target })}
              >
                {GROUPS_ASSIGN}
              </button>
            ) : (
              <button
                type="button"
                aria-label={`${s.title} ${GROUPS_TO_PERSONAL}`}
                onClick={() =>
                  on.onAct({ type: "assign", sourceIds: [s.id], owner: PERSONAL_OWNER })
                }
              >
                {GROUPS_TO_PERSONAL}
              </button>
            )}
          </li>
        ))}
      </ul>
      <MoreButton
        next={sources?.next ?? null}
        loading={loading}
        onMore={on.onMore}
        label="그룹 원본"
      />
      {data.instances.length > 0 && (
        <section aria-label={GROUPS_INSTANCE_HEAD}>
          <h2>{GROUPS_INSTANCE_HEAD}</h2>
          {data.instances.map((i) => (
            <label key={i.connectorId}>
              <bdi>{i.connectorId}</bdi> {GROUPS_INSTANCE_OWNER}{" "}
              <select
                value={i.owner}
                onChange={(e) =>
                  on.onAct({ type: "instance", connectorId: i.connectorId, owner: e.target.value })
                }
              >
                <option value={PERSONAL_OWNER}>{GROUPS_PERSONAL}</option>
                {active.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </section>
      )}
    </>
  );
}

function CreateForm({ onCreate }: { onCreate: (name: string) => void }) {
  const [name, setName] = useState("");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (name.trim() === "") return;
    onCreate(name.trim());
    setName("");
  };
  return (
    <form onSubmit={submit}>
      <label>
        {GROUPS_CREATE_LABEL}{" "}
        <input value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
      </label>{" "}
      <button type="submit">{GROUPS_CREATE}</button>
    </form>
  );
}

function RenameForm({ group, onRename }: { group: OwnerGroup; onRename: (name: string) => void }) {
  const [name, setName] = useState(group.name);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (name.trim() !== "") onRename(name.trim());
      }}
    >
      <label>
        {GROUPS_RENAME_LABEL}{" "}
        <input value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
      </label>{" "}
      <button type="submit">{GROUPS_RENAME}</button>
    </form>
  );
}

export function GroupAssets({ api }: { api: ApiClient }) {
  const [data, setData] = useState<OwnerGroupsResponse>();
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [selected, setSelected] = useState(PERSONAL_OWNER);
  const [target, setTarget] = useState("");
  const [confirming, setConfirming] = useState<string>();
  const fail = (e: unknown) => setError(e instanceof Error ? e.message : String(e));
  useEffect(() => {
    api("ownerGroups").then(setData, fail);
  }, [api]);
  const read = useCallback(
    async (after?: number) => {
      const page = await api(
        "ownerSources",
        after === undefined ? { owner: selected } : { owner: selected, after },
      );
      return { rows: page.sources, next: page.next };
    },
    [api, selected],
  );
  const list = usePaged(read);
  // a target that is not an active group any more (a removed or deactivated one) falls back to the first active one
  const active = data?.groups.filter((g) => g.state === "active") ?? [];
  const aim = active.some((g) => g.id === target) ? target : (active[0]?.id ?? "");
  const act = (action: GroupAction) => {
    setNotice(undefined);
    performGroupAction(api, action).then(({ data: next, notice: said }) => {
      setData(next);
      setNotice(said);
      if (action.type === "remove" && action.id === selected) setSelected(PERSONAL_OWNER);
      else list.reload();
    }, fail);
  };
  if (!data)
    return error ? (
      <p role="alert">불러오지 못했습니다: {error}</p>
    ) : (
      <p role="status">불러오는 중입니다.</p>
    );
  return (
    <>
      {(error ?? list.error) && <p role="alert">불러오지 못했습니다: {error ?? list.error}</p>}
      <GroupAssetsView
        data={data}
        selected={selected}
        sources={list.shown}
        loading={list.loading}
        notice={notice}
        confirming={confirming}
        target={aim}
        on={{ onSelect: setSelected, onAct: act, onMore: list.more }}
        onTarget={setTarget}
        onConfirm={setConfirming}
      />
    </>
  );
}
