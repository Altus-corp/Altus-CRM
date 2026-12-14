import "server-only";
import { after } from "next/server";
import { logger } from "../logging";
import { dispatchOutbox } from "./dispatch";

/**
 * After a command queues messages, try to send them as soon as the response has gone out,
 * instead of waiting up to a minute for the next scheduler tick. The tick still picks up
 * anything this misses, so a crash here loses nothing.
 */
export function kickOutbox(): void {
  try {
    after(async () => {
      try {
        await dispatchOutbox({
          now: new Date(),
          log: logger().child({ job: "outbox.kick" }),
          limit: 20,
        });
      } catch (error) {
        logger().warn({ err: error }, "outbox kick failed; the next tick will retry");
      }
    });
  } catch {
    // Outside a request (scripts, tests): the tick sends the messages.
  }
}
