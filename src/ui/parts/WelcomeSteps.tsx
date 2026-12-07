import { Check } from "lucide-react";
import { t } from "../i18n";
import { WELCOME_STEPS, type WelcomeStep } from "../welcome";

/**
 * The first start's steps in a row: those done with a check, the current one stressed.
 *
 * @example
 *   <WelcomeSteps current="scopes" />
 */
export function WelcomeSteps({ current }: { current: WelcomeStep }) {
  const at = WELCOME_STEPS.indexOf(current);
  return (
    <ol className="welcome-steps">
      {WELCOME_STEPS.map((step, i) => (
        <li key={step} className={i === at ? "on" : undefined} aria-current={i === at ? "step" : undefined}>
          {i < at ? <Check size={12} /> : <span>{i + 1}</span>}
          {t(`welcome.step.${step}`)}
        </li>
      ))}
    </ol>
  );
}
