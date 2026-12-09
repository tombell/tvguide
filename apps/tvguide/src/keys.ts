// webOS remote key codes (keydown.keyCode). The arrows, OK and digits are the browser's own codes.

export const KEY = {
  LEFT: 37,
  UP: 38,
  RIGHT: 39,
  DOWN: 40,
  OK: 13,
  BACK: 461,
  ESCAPE: 27, // desktop stand-in for Back
  CH_UP: 33,
  CH_DOWN: 34,
  RED: 403,
  GREEN: 404,
  YELLOW: 405,
} as const;

/** 0-9 from the number row or the remote's digits, or -1. */
export function digit(code: number): number {
  if (code >= 48 && code <= 57) {
    return code - 48;
  }
  if (code >= 96 && code <= 105) {
    return code - 96;
  }
  return -1;
}
