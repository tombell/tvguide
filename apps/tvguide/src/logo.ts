// The channel column draws a logo in this box (.ch .logo in style.css).
const BOX_W = 244;
const BOX_H = 56;

/**
 * A PNG data URL scaled down to fit the logo box, so ~100 saved logos take tens of KB rather than LG's 1.2 MB.
 * Resolves with the original if it can't be decoded or drawn.
 */
export function shrinkLogo(data: string): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(BOX_W / img.naturalWidth, BOX_H / img.naturalHeight, 1);
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        return resolve(data);
      }
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      try {
        resolve(canvas.toDataURL("image/png"));
      } catch {
        resolve(data);
      }
    };
    img.onerror = () => resolve(data);
    img.src = data;
  });
}
