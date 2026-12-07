import { KeyRound } from "lucide-react";
import { REQUIRED_SCOPES, type Scope } from "../../github/client";
import { t } from "../i18n";
import { useDeviceFlow } from "../useDeviceFlow";
import { CopyCommand } from "./CopyCommand";
import { DeviceCode } from "./DeviceCode";

/**
 * Notice for a token that lacks scopes the app needs: what is missing and what that costs. Its
 * button has `gh` add the scopes after the viewer's approval on GitHub (`useDeviceFlow`); the
 * `gh` command to copy stays below as the way by hand. Renders nothing when nothing is missing.
 *
 * @param missing  The required scopes the token lacks.
 * @param onAdded  Called after the scopes were added, to read the token again.
 *
 * @example
 *   <ScopeNotice missing={["project"]} onAdded={() => void inbox.checkToken()} />
 */
export function ScopeNotice({ missing, onAdded }: { missing: Scope[]; onAdded: () => unknown }) {
  const flow = useDeviceFlow(onAdded);
  if (missing.length === 0) return null;
  return (
    <div className="scope-notice" role="status">
      <strong>
        <KeyRound size={12} /> {t("scopes.title")}
      </strong>
      <ul>
        {missing.map((scope) => (
          <li key={scope}>
            <code>{scope}</code> {t(`scopes.${scope}`)}
          </li>
        ))}
      </ul>
      <DeviceCode flow={flow} label={t("scopes.add")} onStart={() => void flow.start(missing)} />
      <small>{t("scopes.fix")}</small>
      <CopyCommand command={`gh auth refresh -s ${REQUIRED_SCOPES.join(",")}`} />
    </div>
  );
}
