import { openUrl } from "@tauri-apps/plugin-opener";
import { useEffect, useRef, useState } from "react";
import { isDemo } from "../demo/flag";
import type { Scope } from "../github/client";
import { authorize, DEVICE_URL } from "../github/token";

/**
 * Runs one `gh` sign-in or scope approval (`authorize`) for a button: shows the one-time code,
 * opens GitHub's device page and calls `onDone` once `gh` holds the new token.
 *
 * @param onDone  Called after the approval, to read the token again; the button stays busy until
 *                a promise it returns settles, so it cannot start a second flow meanwhile. The
 *                latest one runs, so settings changed during the approval count.
 * @returns `code` while waiting for the approval, `busy` from the click until it ended,
 *          `failed` with `gh`'s message, and `start` for the button.
 *
 * @example
 *   const flow = useDeviceFlow(() => void inbox.checkToken());
 *   <button onClick={() => void flow.start(["read:org"])} disabled={flow.busy} />
 */
export function useDeviceFlow(onDone: () => unknown) {
  const [code, setCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const latest = useRef(onDone);
  useEffect(() => {
    latest.current = onDone;
  });
  const start = async (scopes: readonly Scope[], login = false) => {
    setFailed(null);
    setBusy(true);
    try {
      const started = await authorize(scopes, login);
      setCode(started.code);
      if (!isDemo()) void openUrl(DEVICE_URL);
      await started.done;
      await latest.current();
    } catch (e) {
      // Another button started a newer flow, which replaced this one.
      if (String(e) !== "replaced") setFailed(String(e));
    } finally {
      setCode(null);
      setBusy(false);
    }
  };
  return { code, busy, failed, start };
}
