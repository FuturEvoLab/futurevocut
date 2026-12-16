// What is being done to the project right now, and by whom, for the deck's status lamp.
// Events: { who: "person" | agent name, label, state: "start" | "done" | "error", message, at }.

import { EventEmitter } from "node:events";

export function createActivity() {
  const bus = new EventEmitter();
  bus.setMaxListeners(50);
  const recent = [];
  return {
    emit(event) {
      const e = { ...event, at: Date.now() };
      recent.push(e);
      if (recent.length > 50) recent.shift();
      bus.emit("event", e);
    },
    subscribe(fn) {
      bus.on("event", fn);
      return () => bus.off("event", fn);
    },
    recent: () => [...recent],
  };
}
