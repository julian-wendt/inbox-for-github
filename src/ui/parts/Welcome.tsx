import { REQUIRED_SCOPES, type Scope } from "../../github/client";
import type { GhState } from "../../github/token";
import { t } from "../i18n";
import { useDeviceFlow } from "../useDeviceFlow";
import { WELCOME_STEPS, type WelcomeStep } from "../welcome";
import { CopyCommand } from "./CopyCommand";

/**
 * The top of every first-start step: the greeting, a bar per step (filled up to the current
 * one), the step's title and one sentence on it.
 *
 * @example
 *   <WelcomeHead step="orgs" title={t("welcome.orgs.title")} text={t("settings.welcomeIntro")} />
 */
export function WelcomeHead({ step, title, text }: { step: WelcomeStep; title: string; text: string }) {
  const at = WELCOME_STEPS.indexOf(step);
  return (
    <div className="welcome-head">
      <h2>{t("settings.welcome")}</h2>
      <div className="welcome-progress" role="progressbar" aria-valuemin={1} aria-valuemax={WELCOME_STEPS.length} aria-valuenow={at + 1}>
        {WELCOME_STEPS.map((s, i) => (
          <span key={s} className={i <= at ? "on" : undefined} />
        ))}
        <small>{t("welcome.progress", { n: at + 1, total: WELCOME_STEPS.length, step: t(`welcome.step.${step}`) })}</small>
      </div>
      <h3 className="settings-heading">{title}</h3>
      <p className="dialog-intro">{text}</p>
    </div>
  );
}

/**
 * The first start's steps before the organizations, as the dialog's body and its buttons: sign
 * in (or install `gh` first), then add the missing scopes or skip them. While GitHub waits for
 * the approval, the one-time code stands in the middle; the Terminal command waits folded below.
 *
 * @param step     "signin" or "scopes" (`welcomeStep`).
 * @param gh       Where `gh` stands; null while unknown.
 * @param missing  The required scopes the token lacks.
 * @param onTokenChanged  Reads the token again, after an approval and for "Check again".
 * @param onSkip   Leaves the scopes as they are and goes on to the organizations.
 *
 * @example
 *   <WelcomeFlow step="signin" gh="signed-out" missing={[]} onTokenChanged={recheck} onSkip={skip} />
 */
export function WelcomeFlow(props: { step: WelcomeStep; gh: GhState | null; missing: Scope[]; onTokenChanged: () => unknown; onSkip: () => void }) {
  const { step, gh, missing, onTokenChanged, onSkip } = props;
  const flow = useDeviceFlow(onTokenChanged);
  const scopes = step === "scopes";
  const kind = scopes ? "scopes" : gh === "missing" ? "missing" : gh === "signed-out" ? "signin" : "checking";
  const command = kind === "missing" ? "brew install gh" : `gh auth ${scopes ? "refresh" : "login"} -s ${REQUIRED_SCOPES.join(",")}`;
  const start = () => void flow.start(scopes ? missing : REQUIRED_SCOPES, !scopes);

  return (
    <>
      <div className="settings-body">
        <WelcomeHead step={step} title={t(`welcome.${kind}.title`)} text={t(`welcome.${kind}.text`)} />
        {scopes && flow.code === null && (
          <ul className="welcome-scopes">
            {missing.map((scope) => (
              <li key={scope}>
                <code>{scope}</code> {t(`scopes.${scope}`)}
              </li>
            ))}
          </ul>
        )}
        {flow.code !== null && (
          <div className="welcome-code">
            <code>{flow.code}</code>
            <small>{t("welcome.code")}</small>
          </div>
        )}
        {flow.failed && <small className="settings-warning">{t("scopes.failed", { error: flow.failed })}</small>}
        {kind === "missing" ? (
          <CopyCommand command={command} />
        ) : (
          kind !== "checking" && (
            <details className="welcome-terminal">
              <summary>{t("welcome.terminal")}</summary>
              <CopyCommand command={command} />
            </details>
          )
        )}
      </div>
      <div className="dialog-actions">
        {scopes && (
          <button className="btn" onClick={onSkip}>
            {t("welcome.skip")}
          </button>
        )}
        {kind === "missing" && (
          <button className="btn primary" onClick={() => void onTokenChanged()}>
            {t("signin.recheck")}
          </button>
        )}
        {(kind === "signin" || kind === "scopes") && (
          <button className="btn primary" disabled={flow.busy} onClick={start}>
            {flow.code === null ? t(scopes ? "scopes.add" : "signin.button") : t("welcome.waiting")}
          </button>
        )}
      </div>
    </>
  );
}
