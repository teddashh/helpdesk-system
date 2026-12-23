import { useState } from "react";
import type { User } from "./models.js";
import { SearchBox, t, useData } from "./ui.js";

export function Person({
  name,
  initial,
  onSelect,
}: {
  name: "requester_id" | "assignee_id" | "user_id";
  initial?: number | null;
  onSelect?: (id: number) => void;
}) {
  const [{ q, pin }, search] = useState({ q: "", pin: initial ?? 0 });
  const [value, pick] = useState(initial ?? 0);
  const staff = name === "assignee_id";
  const { value: options, notice } = useData<
    Pick<User, "id" | "name" | "email">[]
  >(
    "users/options?" +
      new URLSearchParams({
        q,
        staff: String(staff),
        custody: String(name === "user_id"),
        ...(pin ? { pin: String(pin) } : {}),
      }),
  );
  const title = staff
    ? t("Assigned to", "負責人")
    : name === "user_id"
      ? t("Person", "人員")
      : t("Requester", "申請人");
  const missing = value !== 0 && !options?.some((x) => x.id === value);
  return (
    <div className="stack">
      <SearchBox
        value={q}
        change={(s) => search({ q: s.slice(0, 254), pin: value })}
        hint={t("Find by name or email", "搜尋姓名或信箱") + " · " + title}
      />
      {notice}
      <label>
        {title}
        <select
          name={name}
          required={!staff || missing || !options}
          value={missing ? "" : value || ""}
          onChange={(e) => {
            const v = Number(e.target.value);
            pick(v);
            onSelect?.(v);
          }}
        >
          <option value="">
            {missing
              ? t("Selection unavailable", "找不到已選人員")
              : staff
                ? t("Unassigned", "尚未指派")
                : t("Select a person", "請選擇人員")}
          </option>
          {options?.map((u) => (
            <option key={u.id} value={u.id}>
              {u.name} · {u.email}
            </option>
          ))}
        </select>
      </label>
      {options?.length === 50 && (
        <small>
          {t(
            "Showing 50 people. Refine your search.",
            "顯示前 50 人，請縮小搜尋範圍。",
          )}
        </small>
      )}
    </div>
  );
}
