/**
 * Problems every device should know about while they last, such as a ledger
 * that does not build. Each alert has a stable id: raising it again only
 * updates its text, and clearing it removes it. The protocol sends the whole
 * list (`alerts`) on connect and on every change; main.ts also pushes a new
 * one as a notification.
 */
export type Alert = {
  id: string;
  title: string;
  message: string;
  /** When it was first raised (ISO). */
  since: string;
};

export class Alerts {
  readonly #alerts = new Map<string, Alert>();
  readonly #listeners = new Set<(alerts: Alert[], raised: Alert | null) => void>();

  list(): Alert[] {
    return [...this.#alerts.values()];
  }

  /** `raised` is the alert when it is new, null when one changed or cleared. */
  onChange(listener: (alerts: Alert[], raised: Alert | null) => void): void {
    this.#listeners.add(listener);
  }

  raise(id: string, title: string, message: string): void {
    const current = this.#alerts.get(id);
    if (current?.title === title && current.message === message) return;
    const alert = { id, title, message, since: current?.since ?? new Date().toISOString() };
    this.#alerts.set(id, alert);
    this.#emit(current ? null : alert);
  }

  clear(id: string): void {
    if (this.#alerts.delete(id)) this.#emit(null);
  }

  #emit(raised: Alert | null): void {
    const alerts = this.list();
    for (const listener of this.#listeners) listener(alerts, raised);
  }
}
