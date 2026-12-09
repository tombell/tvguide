import { createTuner, luna } from "@tvguide/tuner";

import { createGuide } from "./guide.ts";
import { loadSnapshot } from "./store.ts";

const WIDTH = 1920;
const HEIGHT = 1080;

// The layout is drawn for 1920 × 1080 and scaled to fit the web view (some TVs give a 1280-wide view).
function fit(el: HTMLElement) {
  const scale = Math.min(window.innerWidth / WIDTH, window.innerHeight / HEIGHT);
  el.style.transform = scale === 1 ? "" : "scale(" + scale + ")";
}

export function main() {
  const root = document.getElementById("app");
  if (!root) {
    throw new Error("Missing #app element");
  }
  fit(root);
  window.addEventListener("resize", () => fit(root));
  const tuner = createTuner({ luna });
  const snapshot = loadSnapshot(Date.now());
  if (snapshot) {
    tuner.hydrate(snapshot);
  }
  createGuide(root, tuner).start();
}
