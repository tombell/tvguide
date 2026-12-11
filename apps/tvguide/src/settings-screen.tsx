import { render } from "preact";

import { KEY } from "./keys.ts";
import { label, SETTINGS, step } from "./settings.ts";
import type { Settings } from "./settings.ts";

function SettingsPanel({ settings, focus }: { settings: Settings; focus: number }) {
  return (
    <>
      <h2 className="s-head">Settings</h2>
      {SETTINGS.map((d, i) => {
        const on = i === focus;
        return (
          <div className={on ? "s-row focus" : "s-row"} key={d.key}>
            <span className="s-name">{d.label}</span>
            <span className="s-value">
              {on && <i className="s-arrow">‹</i>}
              {label(settings, d)}
              {on && <i className="s-arrow">›</i>}
            </span>
          </div>
        );
      })}
      <p className="s-hint">
        <b>▲▼</b>Choose<b>◀▶</b>Change<b>Back</b>Close
      </p>
    </>
  );
}

/**
 * The settings panel over the right of the grid, so each change shows in the guide beside it at once.
 * Up/Down choose a setting, Left/Right (or OK) change it, Back or Blue close the panel.
 */
export function createSettingsScreen(
  el: HTMLElement,
  current: () => Settings,
  change: (next: Settings) => void,
) {
  let open = false;
  let focus = 0;

  const draw = () => render(<SettingsPanel settings={current()} focus={focus} />, el);

  function close() {
    open = false;
    el.hidden = true;
  }

  return {
    isOpen: () => open,
    open() {
      open = true;
      el.hidden = false;
      draw();
    },
    close,
    /** Handles a key while the panel is open. Keys it has no use for do nothing. */
    key(k: number) {
      switch (k) {
        case KEY.BACK:
        case KEY.ESCAPE:
        case KEY.BLUE:
          return close();
        case KEY.UP:
          focus = Math.max(0, focus - 1);
          break;
        case KEY.DOWN:
          focus = Math.min(SETTINGS.length - 1, focus + 1);
          break;
        case KEY.LEFT:
        case KEY.RIGHT:
        case KEY.OK:
          change(step(current(), SETTINGS[focus], k === KEY.LEFT ? -1 : 1));
          break;
        default:
          return;
      }
      draw();
    },
  };
}
