import { t } from "../i18n";
import type { useDeviceFlow } from "../useDeviceFlow";

/**
 * The button of a `gh` approval, or while it waits the one-time code to enter on GitHub; a
 * failure shows below.
 *
 * @param flow   The running approval (`useDeviceFlow`).
 * @param label  The button's text.
 * @param onStart  Starts the approval.
 *
 * @example
 *   <DeviceCode flow={flow} label={t("scopes.add")} onStart={() => void flow.start(missing)} />
 */
export function DeviceCode({ flow, label, onStart }: { flow: ReturnType<typeof useDeviceFlow>; label: string; onStart: () => void }) {
  return (
    <>
      {flow.code === null ? (
        <button className="btn primary" disabled={flow.busy} onClick={onStart}>
          {label}
        </button>
      ) : (
        <>
          <small>{t("scopes.code")}</small>
          <code className="scope-code">{flow.code}</code>
          <small>{t("scopes.waiting")}</small>
        </>
      )}
      {flow.failed && <small>{t("scopes.failed", { error: flow.failed })}</small>}
    </>
  );
}
