import { getCurrentWindow, LogicalSize } from "@tauri-apps/api/window";
import { useEffect } from "react";

const WELCOME = new LogicalSize(720, 640);
/** The main window's minimum in `tauri.conf.json`, restored after the first start. */
const MIN = new LogicalSize(960, 560);

let queue: Promise<unknown> = Promise.resolve();
let open = 0;
let before: LogicalSize | null = null;
const run = (step: () => Promise<void>) => {
  queue = queue.then(step).catch(() => undefined);
};

/**
 * Pins the window to a fixed, centered 720 × 640 while the first start is open, and gives it
 * back its size, minimum and resizing when the first start closes. The window calls run one
 * after another, so a quick unmount and mount (React's strict mode) ends pinned.
 *
 * @example
 *   useWelcomeWindow(); // inside the Welcome page
 */
export function useWelcomeWindow() {
  useEffect(() => {
    const win = getCurrentWindow();
    open++;
    run(async () => {
      if (open === 0) return;
      before ??= (await win.innerSize()).toLogical(await win.scaleFactor());
      await win.setResizable(false);
      await win.setMinSize(WELCOME);
      await win.setSize(WELCOME);
      await win.center();
    });
    return () => {
      open--;
      run(async () => {
        if (open > 0 || !before) return;
        await win.setResizable(true);
        await win.setMinSize(MIN);
        await win.setSize(new LogicalSize(Math.max(before.width, MIN.width), Math.max(before.height, MIN.height)));
        await win.center();
        before = null;
      });
    };
  }, []);
}
