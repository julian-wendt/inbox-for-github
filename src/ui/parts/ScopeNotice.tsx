import { openUrl } from "@tauri-apps/plugin-opener";
import { Copy, KeyRound } from "lucide-react";
import { useState } from "react";
import { isDemo } from "../../demo/flag";
import { REQUIRED_SCOPES, type Scope } from "../../github/client";
import { addScopes, DEVICE_URL } from "../../github/token";
import { t } from "../i18n";

/**
 * Notice for a token that lacks scopes the app needs: what is missing and what that costs. Its
 * button has `gh` add the scopes: it shows the one-time code, opens GitHub's device page for the
 * viewer's approval and calls `onAdded` once `gh` holds the new token. The `gh` command to copy
 * stays below as the way by hand. Renders nothing when nothing is missing.
 *
 * @param missing  The required scopes the token lacks.
 * @param onAdded  Called after the scopes were added, to read the token again.
 *
 * @example
 *   <ScopeNotice missing={["project"]} onAdded={() => void inbox.checkToken()} />
 */
export function ScopeNotice({ missing, onAdded }: { missing: Scope[]; onAdded: () => void }) {
  const [copied, setCopied] = useState(false);
  const [code, setCode] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (missing.length === 0) return null;
  const command = `gh auth refresh -s ${REQUIRED_SCOPES.join(",")}`;
  const copy = () => {
    void navigator.clipboard.writeText(command).then(() => setCopied(true));
  };
  const add = async () => {
    setFailed(null);
    setBusy(true);
    try {
      const started = await addScopes(missing);
      setCode(started.code);
      if (!isDemo()) void openUrl(DEVICE_URL);
      await started.done;
      onAdded();
    } catch (e) {
      // Another notice started a newer refresh, which replaced this one.
      if (String(e) !== "replaced") setFailed(String(e));
    } finally {
      setCode(null);
      setBusy(false);
    }
  };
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
      {code === null ? (
        <button className="btn primary" disabled={busy} onClick={() => void add()}>
          {t("scopes.add")}
        </button>
      ) : (
        <>
          <small>{t("scopes.code")}</small>
          <code className="scope-code">{code}</code>
          <small>{t("scopes.waiting")}</small>
        </>
      )}
      {failed && <small>{t("scopes.failed", { error: failed })}</small>}
      <small>{t("scopes.fix")}</small>
      <button className="scope-command" onClick={copy} title={t("scopes.copy")}>
        <code>{command}</code>
        <Copy size={12} />
      </button>
      {copied && <small>{t("scopes.copied")}</small>}
    </div>
  );
}
