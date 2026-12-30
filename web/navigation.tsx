import { type SearchHit, messageLink } from "./queue-search.js";
import { useContext, useEffect, useRef, useState } from "react";
import {
  Bot,
  BookOpen,
  ChartColumn,
  ExternalLink,
  Inbox,
  KeyRound,
  LayoutDashboard,
  Monitor,
  PanelsTopLeft,
  Search,
  Settings,
  Ticket as TicketIcon,
  Users,
  Workflow,
  type LucideIcon,
} from "lucide-react";
import { inventoryEnabled, knowledgeEnabled } from "./scope.js";
import { Dialog, Session, t, useData } from "./ui.js";
import { Work } from "./list.js";
import type { Asset, User } from "./models.js";

type Destination = readonly [string, string, LucideIcon];
function destinations(role: User["role"]) {
  const staff = role !== "requester";
  const support: Destination[] = [
    [
      staff ? "tickets?filter=mine" : "tickets",
      staff ? t("Tickets", "工單") : t("My tickets", "我的工單"),
      TicketIcon,
    ],
  ];
  if (staff) support.push(["inbox", t("Inbox", "收件匣"), Inbox]);
  if (knowledgeEnabled())
    support.push(["articles", t("Knowledge base", "知識庫"), BookOpen]);
  support.push(["portal", t("Service portal", "服務入口"), PanelsTopLeft]);
  const inventory: Destination[] = [];
  if (inventoryEnabled()) {
    inventory.push([
      "assets",
      staff ? t("Assets", "資產") : t("My assets", "我的資產"),
      Monitor,
    ]);
    if (staff)
      inventory.push([
        "assets?kind=License",
        t("Licenses", "軟體授權"),
        KeyRound,
      ]);
  }
  if (staff)
    (inventoryEnabled() ? inventory : support).push([
      "people",
      t("People", "人員"),
      Users,
    ]);
  const tools: Destination[] = staff
    ? [
        ["dashboard", t("Dashboard", "儀表板"), LayoutDashboard],
        ["mcp", t("Agent tools", "Agent 工具"), Bot],
        ["reports", t("Reports", "服務報表"), ChartColumn],
      ]
    : [];
  if (role === "admin")
    tools.push(
      ["policy", t("Automation", "自動化"), Workflow],
      ["settings", t("Settings", "設定"), Settings],
    );
  return [support, inventory, tools];
}
export function RailLinks({
  section,
  license,
}: {
  section: string;
  license: boolean;
}) {
  const work = useContext(Work),
    role = useContext(Session)!.role;
  const [support, inventory, tools] = destinations(role);
  const links = (items: Destination[]) =>
    items.map(([path, title, Icon]) => {
      const active = path.startsWith("assets")
        ? section === "assets" && path.includes("License") === license
        : path.split("?")[0] === section;
      return (
        <a
          key={path}
          href={"#" + path}
          aria-current={active ? "page" : undefined}
        >
          <Icon />
          {title}
        </a>
      );
    });
  return (
    <>
      {links(support)}
      {work?.list && role !== "requester" && (
        <a href={work.list} target="_blank" rel="noreferrer">
          <ExternalLink />
          SharePoint
        </a>
      )}
      {inventory.length > 0 && role !== "requester" && (
        <span className="rail-label">{t("Inventory", "資產管理")}</span>
      )}
      {links(inventory)}
      {tools.length > 0 && (
        <>
          <span className="rail-label">{t("Management", "管理")}</span>
          {links(tools)}
        </>
      )}
    </>
  );
}

export const findLabel = t("Quick search", "快速搜尋");
export function Finder({ close }: { close: () => void }) {
  const user = useContext(Session)!;
  const [value, change] = useState(""),
    [term, search] = useState("");
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => {
    box.current?.focus();
  }, []);
  useEffect(() => {
    const timer = setTimeout(() => search(value.trim()), 180);
    return () => clearTimeout(timer);
  }, [value]);
  const q = encodeURIComponent(term),
    enabled = !!term && term === value.trim();
  const tickets = useData<{ items: SearchHit[] }>(
    enabled ? "tickets/page?size=5&q=" + q : "",
  );
  const assets = useData<{ items: Asset[] }>(
    enabled && inventoryEnabled() ? "assets/page?size=5&q=" + q : "",
  );
  const people = useData<User[]>(
    enabled && user.role !== "requester"
      ? "users/options?custody=" + inventoryEnabled() + "&q=" + q
      : "",
  );
  const links = destinations(user.role)
    .flat()
    .filter(([, title]) =>
      title.toLowerCase().includes(value.trim().toLowerCase()),
    );
  const rows: Destination[] = [
    ...(tickets.value?.items ?? []).map(
      (r) =>
        [
          messageLink(r),
          "#" +
            (r.external_number || r.id) +
            " · " +
            r.subject +
            (r.snippet ? " — " + r.snippet : ""),
          TicketIcon,
        ] as const,
    ),
    ...(assets.value?.items ?? []).map(
      (r) => ["assets/" + r.id, r.tag + " · " + r.name, Monitor] as const,
    ),
    ...(people.value ?? [])
      .slice(0, 5)
      .map((r) => ["people/" + r.id, r.name + " · " + r.email, Users] as const),
    ...links,
  ];
  const ready =
    enabled &&
    tickets.value &&
    (!inventoryEnabled() || assets.value) &&
    (user.role === "requester" || people.value);
  return (
    <Dialog title={findLabel} close={close}>
      <div
        className="finder"
        onKeyDown={(e) => {
          const items = Array.from(
            e.currentTarget.querySelectorAll<HTMLElement>("input,a"),
          );
          const index = items.indexOf(e.target as HTMLElement);
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            items[
              (index + (e.key === "ArrowDown" ? 1 : -1) + items.length) %
                items.length
            ]?.focus();
          }
          if (e.key === "Enter" && index === 0 && (!value.trim() || ready))
            items[1]?.click();
        }}
      >
        <label className="search">
          <Search />
          <input
            ref={box}
            type="search"
            aria-label={findLabel}
            maxLength={240}
            value={value}
            placeholder={
              !inventoryEnabled()
                ? user.role === "requester"
                  ? t("Tickets or pages", "工單或頁面")
                  : t("Tickets, people or pages", "工單、人員或頁面")
                : user.role === "requester"
                  ? t("Tickets, assets or pages", "工單、資產或頁面")
                  : t(
                      "Tickets, assets, people or pages",
                      "工單、資產、人員或頁面",
                    )
            }
            onChange={(e) => change(e.target.value)}
          />
        </label>
        {tickets.notice}
        {assets.notice}
        {people.notice}
        {ready && !rows.length && (
          <p role="status">{t("No matches.", "找不到相符項目。")}</p>
        )}
        {rows.map(([path, title, Icon]) => (
          <a key={path} href={"#" + path} onClick={close}>
            <Icon />
            {title}
          </a>
        ))}
      </div>
    </Dialog>
  );
}
