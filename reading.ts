import { invoke } from "@tauri-apps/api/core";
// Keep consecutive scroll updates and preference changes in the order the user made them.
let queue: Promise<unknown> = Promise.resolve();
export function reading<T = any>(action: Record<string, unknown>): Promise<T> {
  const work = queue.then(() => invoke<T>("reading", { action }));
  queue = work.catch(() => {});
  return work;
}
export const defaults = {
  dark: 0,
  brightness: 100,
  font: 0,
  size: 20,
  leading: 17,
  zoom: 100,
};
