import { Plus } from "lucide-react";
import { useState } from "react";
import type { Org } from "../../model";
import { sameLogin } from "../../timeline";
import { t } from "../i18n";
import { modifiersOf } from "../platform";

/**
 * Picks the organizations to watch: the viewer's own organizations as switches, plus any other
 * organization added by its login (e.g. one the viewer contributes to without membership).
 * Each row shows the login's first letter in a grey square instead of the logo, to keep the list calm.
 *
 * @param memberOrgs  The viewer's organizations; empty while they load.
 * @param hidden      Whether the token cannot list them (no `read:org`), so membership is unknown.
 * @param selected    Logins currently picked.
 * @param onChange    Called with the new list of picked logins.
 * @param custom      Whether other organizations can be added by login; off on the first start.
 *
 * @example
 *   <OrgPicker memberOrgs={inbox.memberOrgs} selected={orgs} onChange={setOrgs} />
 */
export function OrgPicker({ memberOrgs, hidden = false, selected, onChange, custom = true }: { memberOrgs: Org[]; hidden?: boolean; selected: string[]; onChange: (orgs: string[]) => void; custom?: boolean }) {
  const [extra, setExtra] = useState("");
  const isPicked = (login: string) => selected.some((s) => sameLogin(s, login));
  const toggle = (login: string, on: boolean) => onChange(on ? [...selected, login] : selected.filter((s) => !sameLogin(s, login)));
  const others = selected.filter((s) => !memberOrgs.some((o) => sameLogin(o.login, s)));
  const add = () => {
    const login = extra.trim().replace(/^@/, "");
    if (login && !isPicked(login)) onChange([...selected, login]);
    setExtra("");
  };

  return (
    <div className="field">
      {hidden ? <small>{t("orgs.noAccess")}</small> : memberOrgs.length === 0 && <small>{t("orgs.loading")}</small>}
      {memberOrgs.map((org) => (
        <div key={org.login}>
          <label className="toggle-row">
            <span className="org-avatar placeholder">{org.login.slice(0, 1).toUpperCase()}</span>
            <span>
              <strong>{org.name ?? org.login}</strong>
              {org.name && org.name !== org.login && <small>{org.login}</small>}
            </span>
            <input type="checkbox" className="switch" checked={isPicked(org.login)} onChange={(e) => toggle(org.login, e.target.checked)} />
          </label>
        </div>
      ))}
      {others.map((login) => (
        <div key={login}>
          <label className="toggle-row">
            <span className="org-avatar placeholder">{login.slice(0, 1).toUpperCase()}</span>
            <span>
              <strong>{login}</strong>
              {!hidden && <small>{t("orgs.notMember")}</small>}
            </span>
            <input type="checkbox" className="switch" checked onChange={() => toggle(login, false)} />
          </label>
        </div>
      ))}
      {custom && (
        <div className="org-add">
          <input
            value={extra}
            onChange={(e) => setExtra(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !modifiersOf(e).mod) {
                e.preventDefault();
                add();
              }
            }}
            placeholder={t("orgs.addPlaceholder")}
            spellCheck={false}
          />
          <button className="btn" onClick={add} disabled={!extra.trim()}>
            <Plus size={14} /> {t("orgs.add")}
          </button>
        </div>
      )}
      <small>{t("orgs.localOnly")}</small>
    </div>
  );
}
