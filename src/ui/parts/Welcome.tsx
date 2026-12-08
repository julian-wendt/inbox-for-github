import { Building2, KeyRound, SlidersHorizontal, Terminal } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import appIcon from "../../../src-tauri/icons/icon.svg?url";
import { REQUIRED_SCOPES, type Scope } from "../../github/client";
import type { GhState } from "../../github/token";
import type { Org } from "../../model";
import type { Settings } from "../../store";
import { THEMES } from "../theme";
import { t } from "../i18n";
import { MOVE } from "../motion";
import { modifiersOf } from "../platform";
import { useDeviceFlow } from "../useDeviceFlow";
import { welcomeStep, type WelcomeStep } from "../welcome";
import { useWelcomeWindow } from "../useWelcomeWindow";
import { CopyCommand } from "./CopyCommand";
import { GitHubMark } from "./GitHubMark";
import { OrgPicker } from "./OrgPicker";
import { Choice, Toggle } from "./SettingsDialog";

type Step = "hello" | WelcomeStep;

/**
 * The first start, over the whole window: a greeting with the app icon, then the steps
 * `welcomeStep` picks (sign in or install `gh`, add the missing scopes or skip them, set the look
 * and notifications, pick the organizations), each under a small symbol. Back goes one step
 * back, as far as the steps already done allow; ⌘↵ presses the step's main button. Sign-in and
 * scopes also show the Terminal command, and the token is read again when the window regains focus.
 *
 * @param owners   The organizations to pick from, the viewer's own repositories first (`pickerOwners`).
 * @param gh       Where `gh` stands; null while unknown.
 * @param missing  The required scopes the token lacks.
 * @param settings  The current settings, for the look and notifications step.
 * @param onSave   Saves a changed look or notification switch at once, so the window shows it.
 * @param onTokenChanged  Reads the token again, after an approval and for "Check again".
 * @param onStart  Called with the picked organizations; the app saves them and the page goes.
 *
 * @example
 *   <Welcome owners={owners} gh="signed-out" missing={[]} settings={settings} onSave={save} onTokenChanged={recheck} onStart={(orgs) => save({ orgs })} />
 */
export function Welcome(props: {
  owners: Org[];
  gh: GhState | null;
  missing: Scope[];
  settings: Settings;
  onSave: (changes: Partial<Settings>) => void;
  onTokenChanged: () => unknown;
  onStart: (orgs: string[]) => void;
}) {
  const { owners, gh, missing, settings, onSave, onTokenChanged, onStart } = props;
  const [entered, setEntered] = useState(false);
  const [skipped, setSkipped] = useState(false);
  const [prefsDone, setPrefsDone] = useState(false);
  const [orgs, setOrgs] = useState<string[]>([]);
  const flow = useDeviceFlow(onTokenChanged);
  useWelcomeWindow();
  const step: Step = entered ? welcomeStep(gh, missing, skipped, prefsDone) : "hello";
  const kind = step === "signin" ? (gh === "missing" ? "missing" : gh === "signed-out" ? "signin" : "checking") : step;
  const scopes = step === "scopes";
  const command = kind === "missing" ? "brew install gh" : `gh auth ${scopes ? "refresh" : "login"} -s ${REQUIRED_SCOPES.join(",")}`;

  const main: { label: string; run: () => void; off?: boolean } | null =
    kind === "hello" ? { label: t("settings.start"), run: () => setEntered(true) }
    : kind === "missing" ? { label: t("signin.recheck"), run: () => void onTokenChanged() }
    : kind === "signin" || kind === "scopes" ? { label: flow.code === null ? t(scopes ? "scopes.add" : "signin.button") : t("welcome.waiting"), run: () => void flow.start(scopes ? missing : REQUIRED_SCOPES, !scopes), off: flow.busy }
    : kind === "prefs" ? { label: t("welcome.next"), run: () => setPrefsDone(true) }
    : kind === "orgs" ? { label: t("welcome.done"), run: () => onStart([...new Set(orgs)]), off: orgs.length === 0 }
    : null;
  const back = () => {
    if (step === "orgs") setPrefsDone(false);
    else if (step === "prefs" && skipped) setSkipped(false);
    else setEntered(false);
  };

  const recheck = ((kind === "signin" || kind === "scopes") && !flow.busy) || (kind === "orgs" && owners.length === 0);
  useEffect(() => {
    if (!recheck) return;
    const onFocus = () => void onTokenChanged();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [recheck, onTokenChanged]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Enter" && modifiersOf(e).mod && main && !main.off) main.run();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div className="welcome-page" data-tauri-drag-region>
      <section className="welcome" aria-labelledby="welcome-title">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div key={kind} className={`welcome-step ${kind}`} initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -24 }} transition={MOVE}>
            {kind === "hello" ? <img className="welcome-icon" src={appIcon} alt="" /> : <StepIcon kind={kind} />}
            <h2 id="welcome-title">{t(`welcome.${kind}.title`)}</h2>
            <p className="dialog-intro">{t(`welcome.${kind}.text`)}</p>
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
            {kind === "missing" && <CopyCommand command={command} />}
            {(kind === "signin" || kind === "scopes") && flow.code === null && (
              <div className="welcome-terminal">
                <span className="welcome-or">{t("welcome.terminal")}</span>
                <CopyCommand command={command} />
                <small>{t("welcome.terminalHint")}</small>
              </div>
            )}
            {kind === "prefs" && (
              <div className="welcome-prefs">
                <div className="toggle-row">
                  <span>
                    <strong>{t("settings.theme")}</strong>
                    <small>{t("settings.themeHint")}</small>
                  </span>
                  <Choice options={THEMES} value={settings.theme} label={(id) => t(`settings.theme.${id}`)} onChange={(theme) => onSave({ theme })} />
                </div>
                <Toggle title={t("settings.notifications")} hint={t("welcome.prefs.notificationsHint")} checked={settings.notifications} onChange={(notifications) => onSave({ notifications })} />
              </div>
            )}
            {kind === "orgs" && <OrgPicker memberOrgs={owners} hidden={missing.includes("read:org")} selected={orgs} onChange={setOrgs} custom={false} />}
          </motion.div>
        </AnimatePresence>
        <div className="dialog-actions">
          {step !== "hello" && (
            <button className="btn" onClick={back}>
              {t("welcome.back")}
            </button>
          )}
          {scopes && (
            <button className="btn" onClick={() => setSkipped(true)}>
              {t("welcome.skip")}
            </button>
          )}
          {main && (
            <button className="btn primary" disabled={main.off} onClick={main.run}>
              {main.label} <kbd>⌘↵</kbd>
            </button>
          )}
        </div>
      </section>
    </div>
  );
}

const ICONS = { checking: Terminal, missing: Terminal, signin: GitHubMark, scopes: KeyRound, prefs: SlidersHorizontal, orgs: Building2 };

/** The symbol above a step after the greeting, in a quiet circle. */
function StepIcon({ kind }: { kind: keyof typeof ICONS }) {
  const Icon = ICONS[kind];
  return (
    <span className="welcome-glyph">
      <Icon size={60} />
    </span>
  );
}
