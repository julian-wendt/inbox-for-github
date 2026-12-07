import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import appIcon from "../../../src-tauri/icons/icon.svg?url";
import { REQUIRED_SCOPES, type Scope } from "../../github/client";
import type { GhState } from "../../github/token";
import type { Org } from "../../model";
import { t } from "../i18n";
import { MOVE } from "../motion";
import { modifiersOf } from "../platform";
import { useDeviceFlow } from "../useDeviceFlow";
import { welcomeStep, type WelcomeStep } from "../welcome";
import { CopyCommand } from "./CopyCommand";
import { OrgPicker } from "./OrgPicker";

type Step = "hello" | WelcomeStep;

/**
 * The first start, over the whole window: a greeting with the app icon, then the steps
 * `welcomeStep` picks (sign in or install `gh`, add the missing scopes or skip them, pick the
 * organizations), each under its own picture. Back goes to the greeting, or from the
 * organizations to skipped scopes; ⌘↵ presses the step's main button.
 *
 * @param owners   The organizations to pick from, the viewer's own repositories first (`pickerOwners`).
 * @param gh       Where `gh` stands; null while unknown.
 * @param missing  The required scopes the token lacks.
 * @param onTokenChanged  Reads the token again, after an approval and for "Check again".
 * @param onStart  Called with the picked organizations; the app saves them and the page goes.
 *
 * @example
 *   <Welcome owners={owners} gh="signed-out" missing={[]} onTokenChanged={recheck} onStart={(orgs) => save({ orgs })} />
 */
export function Welcome(props: { owners: Org[]; gh: GhState | null; missing: Scope[]; onTokenChanged: () => unknown; onStart: (orgs: string[]) => void }) {
  const { owners, gh, missing, onTokenChanged, onStart } = props;
  const [entered, setEntered] = useState(false);
  const [skipped, setSkipped] = useState(false);
  const [orgs, setOrgs] = useState<string[]>([]);
  const flow = useDeviceFlow(onTokenChanged);
  const step: Step = entered ? welcomeStep(gh, missing, skipped) : "hello";
  const kind = step === "signin" ? (gh === "missing" ? "missing" : gh === "signed-out" ? "signin" : "checking") : step;
  const scopes = step === "scopes";
  const command = kind === "missing" ? "brew install gh" : `gh auth ${scopes ? "refresh" : "login"} -s ${REQUIRED_SCOPES.join(",")}`;

  const main: { label: string; run: () => void; off?: boolean } | null =
    kind === "hello" ? { label: t("settings.start"), run: () => setEntered(true) }
    : kind === "missing" ? { label: t("signin.recheck"), run: () => void onTokenChanged() }
    : kind === "signin" || kind === "scopes" ? { label: flow.code === null ? t(scopes ? "scopes.add" : "signin.button") : t("welcome.waiting"), run: () => void flow.start(scopes ? missing : REQUIRED_SCOPES, !scopes), off: flow.busy }
    : kind === "orgs" ? { label: t("welcome.done"), run: () => onStart([...new Set(orgs)]), off: orgs.length === 0 }
    : null;
  const back = () => (step === "orgs" && skipped ? setSkipped(false) : setEntered(false));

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
            {step === "hello" ? <img className="welcome-icon" src={appIcon} alt="" /> : <Scene step={step} />}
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
            {(kind === "signin" || kind === "scopes") && (
              <details className="welcome-terminal">
                <summary>{t("welcome.terminal")}</summary>
                <CopyCommand command={command} />
              </details>
            )}
            {kind === "orgs" && <OrgPicker memberOrgs={owners} hidden={missing.includes("read:org")} selected={orgs} onChange={setOrgs} />}
          </motion.div>
        </AnimatePresence>
        <div className="dialog-actions">
          {step !== "hello" && (
            <button className="btn welcome-back" onClick={back}>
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

/** The picture above a step: a paper plane for the sign-in, a key for the scopes, buildings for the organizations. */
function Scene({ step }: { step: WelcomeStep }) {
  return (
    <svg className="welcome-art" viewBox="0 0 120 120" aria-hidden>
      {step === "signin" && (
        <>
          <rect className="scene-sky" width={120} height={120} />
          <path className="scene-cloud" d="M22 40a8 8 0 0 1 15-3a6 6 0 0 1 10 4z" />
          <path className="scene-cloud" d="M76 92a8 8 0 0 1 15-3a6 6 0 0 1 10 4z" />
          <g className="scene-fly" transform="translate(14 22) scale(0.75)">
            <path className="scene-trail" d="M8 84c10-2 18-8 24-18" strokeDasharray="4 5" />
            <path className="scene-wing" d="M102 10L50 54l12 30z" />
            <path className="scene-plane" d="M102 10L16 42l34 12z" />
          </g>
        </>
      )}
      {step === "scopes" && (
        <>
          <rect className="scene-warm" width={120} height={120} />
          <rect className="scene-paper" x={30} y={22} width={44} height={58} rx={3} />
          <path className="scene-line accent" d="M37 32h18" />
          <path className="scene-line" d="M37 42h30M37 50h30M37 58h20" />
          <circle className="scene-key" cx={80} cy={70} r={10} />
          <path className="scene-key" d="M73 77l-18 18m5-5l6 6m0-12l6 6" />
        </>
      )}
      {step === "orgs" && (
        <>
          <rect className="scene-sky" width={120} height={120} />
          <rect className="scene-grass" y={92} width={120} height={28} />
          <rect className="scene-paper" x={16} y={46} width={28} height={48} />
          <rect className="scene-plane" x={48} y={30} width={30} height={64} />
          <rect className="scene-paper" x={82} y={54} width={24} height={40} />
          {[38, 52, 66].flatMap((y) => [54, 66].map((x) => <rect key={`${x}-${y}`} className="scene-window lit" x={x} y={y} width={6} height={6} />))}
          {[54, 68].flatMap((y) => [22, 32].map((x) => <rect key={`${x}-${y}`} className="scene-window" x={x} y={y} width={6} height={6} />))}
          <rect className="scene-window" x={88} y={62} width={5} height={5} />
          <rect className="scene-window" x={96} y={62} width={5} height={5} />
        </>
      )}
    </svg>
  );
}
