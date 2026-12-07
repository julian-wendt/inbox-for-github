import { avatarUrl } from "../demo/avatar";
import { isDemo } from "../demo/flag";
import type { Org } from "../model";
import { t } from "./i18n";

/**
 * What the picker offers: the viewer's own repositories first, then their organizations. Without
 * the organizations (still loading) only those, unless the token cannot list them (`hidden`),
 * so the own repositories show at least.
 *
 * @example
 *   pickerOwners("juniper", [{ login: "lumen-labs", … }], false); // [juniper, lumen-labs]
 */
export function pickerOwners(me: string | null, memberOrgs: Org[], hidden: boolean): Org[] {
  if (!me || (memberOrgs.length === 0 && !hidden)) return memberOrgs;
  return [{ login: me, name: t("orgs.personal"), avatarUrl: isDemo() ? avatarUrl(me) : `https://github.com/${me}.png` }, ...memberOrgs];
}
