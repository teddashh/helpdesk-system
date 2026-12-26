import type { ServiceDesk } from "./models.js";

const supplied = new URLSearchParams(location.search).getAll("desk");
export const deskId =
  supplied.length === 0
    ? 1
    : supplied.length === 1 && /^[1-9]\d{0,8}$/.test(supplied[0])
      ? Number(supplied[0])
      : 0;
let current: ServiceDesk | undefined;

export function selectDesk(desk: ServiceDesk) {
  current = desk;
}
export function inventoryEnabled() {
  return current?.inventory === true;
}
export function knowledgeEnabled() {
  return current?.knowledge === true;
}
export function deskApi(path: string) {
  return (deskId === 1 ? "/api/" : "/d/" + deskId + "/api/") + path;
}
export function deskLink(hash: string, id = deskId) {
  const url = new URL("/", location.origin);
  if (id !== 1) url.searchParams.set("desk", String(id));
  url.hash = hash;
  return url.href;
}
export function ticketLabel(id: number | string) {
  return "#" + (deskId === 1 || !current ? "" : current.prefix + "-") + id;
}
export function parseTicketId(raw: string) {
  const match = /^#?(?:([A-Z][A-Z0-9]{1,9})-)?([1-9]\d{0,8})$/.exec(
    raw.trim().toUpperCase(),
  );
  return match && (!match[1] || match[1] === current?.prefix)
    ? Number(match[2])
    : NaN;
}
