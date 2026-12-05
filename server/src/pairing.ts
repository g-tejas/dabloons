/**
 * Printing a pairing code: a QR code holding dabloons://pair?url=…&code=… (the
 * app scans it, or the iPhone Camera opens it), plus the URL and code to type
 * by hand. Shown by `dabloons pair`, and in the server's output at startup
 * while no device is paired.
 */
import QRCode from "qrcode";

import type { DeviceRegistry } from "./devices.ts";

export async function printPairing(devices: DeviceRegistry, url: string | undefined, print: (line: string) => void = console.log): Promise<void> {
  const { code, expires } = devices.createCode();
  const until = expires.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const lines: string[] = [""];
  if (url) {
    lines.push(await QRCode.toString(`dabloons://pair?${new URLSearchParams({ url, code })}`, { type: "terminal", small: true, errorCorrectionLevel: "M" }));
    lines.push("Pair the dabloons app: scan this with the iPhone camera, or in the app enter:", "", `  Server  ${url}`);
  } else {
    lines.push("Pair the dabloons app: in the app enter this server's URL and:", "");
  }
  lines.push(`  Code    ${code}`, "", `The code works once, until ${until}. \`dabloons pair\` makes another.`, "");
  print(lines.join("\n"));
}
