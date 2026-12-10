import { escapeHtml } from "./format.ts";
import { KEY } from "./keys.ts";
import { label, SETTINGS, step } from "./settings.ts";
import type { Settings } from "./settings.ts";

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

  function render() {
    const s = current();
    let html = '<h2 class="s-head">Settings</h2>';
    SETTINGS.forEach((d, i) => {
      const on = i === focus;
      html +=
        '<div class="s-row' +
        (on ? " focus" : "") +
        '"><span class="s-name">' +
        escapeHtml(d.label) +
        '</span><span class="s-value">' +
        (on ? '<i class="s-arrow">‹</i>' : "") +
        escapeHtml(label(s, d)) +
        (on ? '<i class="s-arrow">›</i>' : "") +
        "</span></div>";
    });
    html += '<p class="s-hint"><b>▲▼</b>Choose<b>◀▶</b>Change<b>Back</b>Close</p>';
    el.innerHTML = html;
  }

  function close() {
    open = false;
    el.hidden = true;
  }

  return {
    isOpen: () => open,
    open() {
      open = true;
      el.hidden = false;
      render();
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
      render();
    },
  };
}
