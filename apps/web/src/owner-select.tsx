// The owner picker and the owner tag (GRA-R15): the groups are read once by the app frame and again each time the
// screen changes, and every screen takes them from here. A group name is imported text: a React text node (inside
// <bdi> where markup allows) only. With no group at all the picker is not drawn, and a personal original carries no tag.
import { PERSONAL_OWNER, type OwnerGroupsResponse } from "@pki/contracts";
import { createContext, useContext } from "react";
import {
  OWNER_FILTER_ALL,
  OWNER_FILTER_LABEL,
  OWNER_FILTER_PERSONAL,
} from "./owner-groups-text.ts";

type OwnerGroup = OwnerGroupsResponse["groups"][number];
const OwnerGroupsContext = createContext<readonly OwnerGroup[]>([]);
export const OwnerGroupsProvider = OwnerGroupsContext.Provider;

/** The picker's value: "" is all, otherwise an owner key. It goes into a request as `ownerFilter(value)`. */
export const ownerFilter = (value: string) => (value === "" ? {} : { owner: value });

export function OwnerSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const groups = useContext(OwnerGroupsContext);
  if (groups.length === 0) return null;
  return (
    <label>
      {OWNER_FILTER_LABEL}{" "}
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{OWNER_FILTER_ALL}</option>
        <option value={PERSONAL_OWNER}>{OWNER_FILTER_PERSONAL}</option>
        {groups.map((g) => (
          <option key={g.id} value={g.id}>
            {g.name}
          </option>
        ))}
      </select>
    </label>
  );
}

/** The group's name beside an original; nothing for a personal one. A group id this client does not know shows as itself. */
export function OwnerTag({ owner }: { owner: string }) {
  const groups = useContext(OwnerGroupsContext);
  if (owner === PERSONAL_OWNER) return null;
  return (
    <strong>
      <bdi>{groups.find((g) => g.id === owner)?.name ?? owner}</bdi>
    </strong>
  );
}
