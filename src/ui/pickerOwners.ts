import { avatarUrl } from "../demo/avatar";
import { isDemo } from "../demo/flag";
import type { Org } from "../model";
import { t } from "./i18n";

/**
 * What the picker offers: the viewer's own repositories first, then their organizations. Empty
 * while the viewer is unknown; the viewer and their organizations arrive together, so a known
 * viewer with none is a member of none and still gets their own repositories.
 *
 * @example
 *   pickerOwners("juniper", [{ login: "lumen-labs", … }]); // [juniper, lumen-labs]
 */
export function pickerOwners(me: string | null, memberOrgs: Org[]): Org[] {
  if (!me) return memberOrgs;
  return [{ login: me, name: t("orgs.personal"), avatarUrl: isDemo() ? avatarUrl(me) : `https://github.com/${me}.png` }, ...memberOrgs];
}
