/**
 * Dropping root: in the container the server starts as root only to open what
 * the agent must not read (the credentials file, the APNs key), then runs as
 * DABLOONS_RUN_AS (uid:gid, the user that owns the ledger and data). The
 * agent's shell and file tools run in this process or its children, so they get
 * the unprivileged user too. Changing user also makes the process non-dumpable,
 * so its open files and memory are not readable through /proc.
 *
 * Outside a container (not root, or DABLOONS_RUN_AS unset) nothing changes.
 */
import { log } from "./log.ts";

export function dropPrivileges(): void {
  const target = process.env.DABLOONS_RUN_AS;
  if (!target || process.getuid?.() !== 0) return;
  const [uid, gid] = target.split(":").map(Number);
  if (!Number.isInteger(uid) || !Number.isInteger(gid)) throw new Error(`DABLOONS_RUN_AS must be uid:gid, not ${target}`);
  process.setgroups?.([gid!]);
  process.setgid!(gid!);
  process.setuid!(uid!);
  log.info(`running as ${uid}:${gid}`);
}
