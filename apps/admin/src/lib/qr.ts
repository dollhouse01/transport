import qrcode from "qrcode-generator";

/** A QR code as one SVG path on a grid of `size` by `size`, quiet zone included. */
export function qrPath(text: string) {
  const code = qrcode(0, "M");
  code.addData(text);
  code.make();
  const n = code.getModuleCount();
  let path = "";
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (code.isDark(y, x)) path += `M${x + 4} ${y + 4}h1v1h-1z`;
  return { size: n + 8, path };
}
