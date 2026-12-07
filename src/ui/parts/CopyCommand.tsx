import { Copy } from "lucide-react";
import { useState } from "react";
import { t } from "../i18n";

/**
 * A Terminal command as a button that copies it, with a short confirmation below.
 *
 * @example
 *   <CopyCommand command="gh auth login" />
 */
export function CopyCommand({ command }: { command: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <>
      <button className="scope-command" onClick={() => void navigator.clipboard.writeText(command).then(() => setCopied(true))} title={t("scopes.copy")}>
        <code>{command}</code>
        <Copy size={12} />
      </button>
      {copied && <small>{t("scopes.copied")}</small>}
    </>
  );
}
