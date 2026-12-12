/**
 * What the agent needs to build connectors itself: where they live, the guide,
 * and tools to see their status and dry-run one. A connector it writes is
 * loaded as soon as the file is saved; the user sets its credentials in the
 * app (Settings → Connectors), where it shows up with the fields it declares.
 */
import { join } from "node:path";

import { defineExtension, defineTool, section } from "@earendil-works/pi-durable";
import { bool, int, obj, opt, str } from "@earendil-works/pi-schema";

import { EXAMPLES_DIR, type ConnectorHost } from "./connectors.ts";

export function connectorExtension(host: ConnectorHost) {
  const guide = join(EXAMPLES_DIR, "README.md");

  const list = defineTool({
    name: "connectors_status",
    description:
      "Every connector in the connectors directory: whether it loads, whether the user turned it on, whether its credentials are set (it runs when both are), " +
      "its last fetch, error, and queue. Secret values are never shown.",
    parameters: obj({}),
    execute: async () => ({
      output: [{ type: "text", text: JSON.stringify(host.list().map(({ credentials, ...rest }) => ({ ...rest, credentials: credentials.map(({ key, set, optional }) => ({ key, set, optional })) })), null, 2) }],
    }),
  });

  const test = defineTool({
    name: "connector_test",
    description:
      "Dry-run one connector: fetch with its credentials (from its saved cursor, or from the start), filter, and render a few items, " +
      "exactly as an agent run would see them. Nothing is saved, queued or booked. Use it after writing or changing a connector.",
    parameters: obj({ name: str(), from_start: opt(bool()), limit: opt(int()) }),
    execute: async (args) => {
      try {
        const text = await host.test(args.name, { fromStart: args.from_start, limit: args.limit });
        return { output: [{ type: "text", text: text.slice(0, 40_000) }] };
      } catch (error) {
        return { output: [{ type: "text", text: `Failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`.slice(0, 8000) }] };
      }
    },
  });

  return defineExtension({
    name: "connectors",
    tools: [list, test],
    sections: [
      section(
        "connectors",
        () => `- Connectors bring outside data (email, a brokerage, a bank's API, ...) to you as automatic runs. Each is one TypeScript file in ${host.dir}; it is loaded as soon as you save it. When the user wants a new source, write one: read ${guide} first, copy the shape of an existing connector, declare the credentials it needs (never put keys in the file), then run connector_test. A new connector starts off. The user sets the credentials in the app (Settings → Connectors), which also turns it on; one without credentials has an on/off switch there. Tell them which credentials and where to get them. connectors_status shows every connector's state.`,
        { tag: false },
      ),
    ],
  });
}
