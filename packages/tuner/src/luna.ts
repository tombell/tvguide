// One-shot Luna (LS2) calls through the PalmServiceBridge that webOS injects into every web app.

export interface LunaReply {
  returnValue?: boolean;
  errorText?: string;
  errorCode?: number | string;
  [key: string]: unknown;
}

interface PalmServiceBridge {
  onservicecallback: ((message: string) => void) | null;
  call(uri: string, params: string): void;
  cancel?(): void;
}

declare global {
  interface Window {
    PalmServiceBridge?: new () => PalmServiceBridge;
  }
}

export function hasBridge(): boolean {
  return typeof window !== 'undefined' && typeof window.PalmServiceBridge === 'function';
}

/** Resolves with the reply as given (including `returnValue: false`); rejects on a missing bridge, bad JSON or timeout. */
export function lunaCall(uri: string, params: object, timeoutMs: number): Promise<LunaReply> {
  return new Promise((resolve, reject) => {
    const Bridge = window.PalmServiceBridge;
    if (!Bridge) return reject(new Error('not running on webOS'));
    const bridge = new Bridge();
    let done = false;
    const finish = (fn: () => void) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      bridge.onservicecallback = null;
      try {
        if (bridge.cancel) bridge.cancel();
      } catch (_) {
        // already finished
      }
      fn();
    };
    const timer = setTimeout(() => finish(() => reject(new Error('timed out: ' + uri))), timeoutMs);
    bridge.onservicecallback = message => {
      let reply: LunaReply;
      try {
        reply = JSON.parse(message);
      } catch (e) {
        return finish(() => reject(e));
      }
      finish(() => resolve(reply));
    };
    try {
      bridge.call(uri, JSON.stringify(params));
    } catch (e) {
      finish(() => reject(e));
    }
  });
}
