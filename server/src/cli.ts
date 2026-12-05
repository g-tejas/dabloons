/**
 * dabloons CLI: pairing and paired devices. Runs next to the server, on the
 * same data directory (inside the container: deploy/dabloons wraps
 * `podman exec dabloons node src/cli.ts`).
 *
 *   dabloons pair [--url URL] [--name NAME]   one-time code + QR code for the app (10 minutes)
 *   dabloons devices                          paired devices
 *   dabloons revoke <id or name>              unpair a device
 *
 * The QR code holds dabloons://pair?url=…&code=…, the server's URL as the
 * phone reaches it: --url, else DABLOONS_PUBLIC_URL.
 */
import { parseArgs } from "node:util";

import QRCode from "qrcode";

import { DeviceRegistry } from "./devices.ts";

const devices = new DeviceRegistry(`${process.env.DABLOONS_DATA_DIR ?? "data"}/devices.json`);
const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { url: { type: "string" }, help: { type: "boolean", short: "h" } },
});
const [command, ...rest] = positionals;

const ago = (iso: string | null) => {
  if (!iso) return "never";
  const minutes = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  return minutes < 60 ? `${minutes} min ago` : minutes < 2880 ? `${Math.round(minutes / 60)} h ago` : `${Math.round(minutes / 1440)} days ago`;
};

switch (command) {
  case "pair": {
    const url = (values.url ?? process.env.DABLOONS_PUBLIC_URL ?? "").replace(/\/+$/, "");
    const { code, expires } = devices.createCode();
    if (url) {
      const link = `dabloons://pair?${new URLSearchParams({ url, code })}`;
      console.log(await QRCode.toString(link, { type: "terminal", small: true, errorCorrectionLevel: "M" }));
      console.log("Scan with the iPhone camera, or in dabloons: Settings → Pair a server.\n");
      console.log(`  Server  ${url}`);
    } else {
      console.log("No --url and no DABLOONS_PUBLIC_URL: no QR code. Enter the server's URL in the app by hand.\n");
    }
    console.log(`  Code    ${code}`);
    console.log(`\nValid once, until ${expires.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.`);
    break;
  }
  case "devices": {
    const list = devices.list();
    if (!list.length) console.log("No paired devices. Pair one with `dabloons pair`.");
    for (const d of list) {
      console.log(`${d.id}  ${d.name.padEnd(24)}  paired ${d.paired_at.slice(0, 10)}  seen ${ago(d.last_seen)}${d.push ? `  push (${d.push.environment})` : ""}`);
    }
    break;
  }
  case "revoke": {
    const target = rest.join(" ");
    if (!target) {
      console.error("Usage: dabloons revoke <id or name>");
      process.exit(2);
    }
    const removed = devices.revoke(target);
    if (!removed.length) {
      console.error(`No paired device ${target}. \`dabloons devices\` lists them.`);
      process.exit(1);
    }
    for (const d of removed) console.log(`Unpaired ${d.name} (${d.id}).`);
    break;
  }
  default:
    console.log(`dabloons pair [--url URL]    pair a device (QR code + one-time code)
dabloons devices             paired devices
dabloons revoke <id|name>    unpair a device`);
    process.exit(command && command !== "help" && !values.help ? 2 : 0);
}
