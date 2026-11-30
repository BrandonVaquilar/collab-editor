import { USER_COLORS, isValidDocId, type PresenceUser } from "@collab/shared";

const ADJECTIVES = ["Teal", "Swift", "Quiet", "Bright", "Clever", "Brave", "Calm", "Lucky"];
const ANIMALS = ["Otter", "Falcon", "Panda", "Fox", "Heron", "Lynx", "Koala", "Orca"];

function pick<T>(items: readonly T[]): T {
  return items[Math.floor(Math.random() * items.length)]!;
}

/**
 * A throwaway identity until real auth lands in step 2. It's stored per tab
 * (sessionStorage), so two tabs show up as two different people.
 */
export function getLocalUser(): PresenceUser {
  const key = "collab:user";
  try {
    const saved = sessionStorage.getItem(key);
    if (saved) return JSON.parse(saved) as PresenceUser;
  } catch {
    // Storage can be unavailable (private mode, blocked). Fall through.
  }
  const user = { name: `${pick(ADJECTIVES)} ${pick(ANIMALS)}`, color: pick(USER_COLORS) };
  try {
    sessionStorage.setItem(key, JSON.stringify(user));
  } catch {
    // Not fatal: we just get a new name on reload.
  }
  return user;
}

/** Reads ?doc=<id> from the URL, or creates one and writes it back so the link is shareable. */
export function getDocIdFromUrl(): string {
  const url = new URL(window.location.href);
  const existing = url.searchParams.get("doc");
  if (existing && isValidDocId(existing)) return existing;
  const id = crypto.randomUUID().slice(0, 8);
  url.searchParams.set("doc", id);
  window.history.replaceState(null, "", url);
  return id;
}
