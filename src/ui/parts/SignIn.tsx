import { LogIn, Terminal } from "lucide-react";
import { REQUIRED_SCOPES } from "../../github/client";
import type { GhState } from "../../github/token";
import { t } from "../i18n";
import { useDeviceFlow } from "../useDeviceFlow";
import { CopyCommand } from "./CopyCommand";
import { DeviceCode } from "./DeviceCode";

/**
 * The first start's sign-in step: while `gh` is not installed, how to install it and a button to
 * check again; while it is logged out, a button that signs in to GitHub with every required scope
 * (`useDeviceFlow`), and the command to do it by hand.
 *
 * @param state     Where `gh` stands; null while unknown.
 * @param onSignedIn  Called after the sign-in, and by "Check again", to read the token again.
 *
 * @example
 *   <SignIn state={inbox.ghState} onSignedIn={() => void inbox.checkToken()} />
 */
export function SignIn({ state, onSignedIn }: { state: GhState | null; onSignedIn: () => unknown }) {
  const flow = useDeviceFlow(onSignedIn);
  if (state === null || state === "ready") return <small>{t("signin.checking")}</small>;
  if (state === "missing")
    return (
      <div className="scope-notice" role="status">
        <strong>
          <Terminal size={12} /> {t("signin.missingTitle")}
        </strong>
        <small>{t("signin.missingText")}</small>
        <CopyCommand command="brew install gh" />
        <button className="btn" onClick={() => void onSignedIn()}>
          {t("signin.recheck")}
        </button>
      </div>
    );
  return (
    <div className="scope-notice" role="status">
      <strong>
        <LogIn size={12} /> {t("signin.title")}
      </strong>
      <small>{t("signin.text")}</small>
      <DeviceCode flow={flow} label={t("signin.button")} onStart={() => void flow.start(REQUIRED_SCOPES, true)} />
      <small>{t("signin.byHand")}</small>
      <CopyCommand command={`gh auth login -s ${REQUIRED_SCOPES.join(",")}`} />
    </div>
  );
}
