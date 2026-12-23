import { useState } from "react";
import { Building, MapPin, Pencil, Plus, Trash2, Users } from "lucide-react";
import type { User } from "./models.js";
import { api, Dialog, Form, Pager, SearchBox, t, text, useData } from "./ui.js";
const kinds = {
  Company: t("Company", "公司"),
  Department: t("Department", "部門"),
  Location: t("Location", "地點"),
};
type Node = {
  id: number;
  name: string;
  version: number;
  parent_id: number | null;
  kind: keyof typeof kinds;
  path: string;
  ancestry: number[];
};
type Member = {
  user_id: number;
  department_id: number | null;
  location_id: number | null;
  version: number;
};
const add = t("New unit", "新增組織單位");
const edit = t("Edit", "編輯");
const save = t("Save changes", "儲存變更");
const icons = { Company: Building, Department: Users, Location: MapPin };
const path = "portal/organization";
function Editor({
  item,
  nodes,
  close,
}: {
  item: Node | null;
  nodes: Node[];
  close: () => void;
}) {
  const [kind, set] = useState<Node["kind"]>(item?.kind ?? "Company");
  return (
    <Dialog title={item ? edit : add} close={close}>
      <Form
        onSave={async (d) => {
          await api(item ? path + "/" + item.id : path, item ? "PUT" : "POST", {
            name: text(d, "name"),
            kind,
            parent_id: Number(d.get("parent")) || null,
            version: item?.version,
          });
          close();
        }}
      >
        <label>
          {t("Type", "類型")}
          <select
            value={kind}
            disabled={!!item}
            onChange={(e) => set(e.target.value as Node["kind"])}
          >
            {Object.entries(kinds).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        {kind !== "Company" && (
          <label>
            {t("Parent unit", "上層單位")}
            <select required name="parent" defaultValue={item?.parent_id ?? ""}>
              <option value="">{t("Select unit", "選擇單位")}</option>
              {nodes
                .filter(
                  (n) =>
                    (kind === "Location" || n.kind !== "Location") &&
                    (!item || !n.ancestry.includes(item.id)),
                )
                .map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.path}
                  </option>
                ))}
            </select>
          </label>
        )}
        <label>
          {t("Name", "名稱")}
          <input
            name="name"
            required
            maxLength={100}
            defaultValue={item?.name}
          />
        </label>
        <button className="primary">{save}</button>
      </Form>
    </Dialog>
  );
}
export function Directory() {
  const { value, notice } = useData<{ nodes: Node[]; members: Member[] }>(path);
  const { value: users, notice: warning } = useData<User[]>("users");
  const [query, search] = useState("");
  const [selected, select] = useState<Node | "new" | null>(null);
  const [discard, setDiscard] = useState<Node | null>(null);
  const [person, assign] = useState<{ user: User; member?: Member } | null>(
    null,
  );
  const nodes = value?.nodes ?? [];
  const byId = new Map(nodes.map((n) => [n.id, n.path]));
  const members = new Map(value?.members.map((m) => [m.user_id, m]));
  const names = (m?: Member) =>
    [byId.get(m?.department_id ?? 0), byId.get(m?.location_id ?? 0)]
      .filter(Boolean)
      .join(" · ");
  return (
    <>
      <section className="panel">
        <div className="bar">
          <h2>{t("Organization", "組織結構")}</h2>
          <button onClick={() => select("new")}>
            <Plus />
            {add}
          </button>
        </div>
        {notice}
        {value && (
          <Pager
            items={nodes}
            render={(rows) =>
              rows.map((n) => {
                const Icon = icons[n.kind];
                return (
                  <div key={n.id} className="list-item">
                    <div>
                      <small>{kinds[n.kind]}</small>
                      <p>
                        <Icon /> {n.path}
                      </p>
                    </div>
                    <div className="row">
                      <button onClick={() => select(n)}>
                        <Pencil />
                        {edit}
                      </button>
                      <button className="danger" onClick={() => setDiscard(n)}>
                        <Trash2 />
                        {t("Delete", "刪除")}
                      </button>
                    </div>
                  </div>
                );
              })
            }
          />
        )}
      </section>
      <section className="panel">
        <div className="bar">
          <h2>{t("Staff directory", "員工歸屬")}</h2>
          <SearchBox
            value={query}
            change={search}
            hint={t("Find people or units", "搜尋人員或單位")}
          />
        </div>
        {warning}
        {users && value && (
          <Pager
            key={query}
            items={users.filter((u) =>
              (u.name + " " + u.email + " " + names(members.get(u.id)))
                .toLowerCase()
                .includes(query.toLowerCase()),
            )}
            render={(rows) =>
              rows.map((user) => (
                <div className="list-item" key={user.id}>
                  <div>
                    <strong>{user.name}</strong> <small>{user.email}</small>
                    <p>{names(members.get(user.id)) || "—"}</p>
                  </div>
                  <button
                    onClick={() =>
                      assign({ user, member: members.get(user.id) })
                    }
                  >
                    <Pencil />
                    {edit}
                  </button>
                </div>
              ))
            }
          />
        )}
      </section>
      {selected && (
        <Editor
          item={selected === "new" ? null : selected}
          nodes={nodes}
          close={() => select(null)}
        />
      )}
      {discard && (
        <Dialog
          title={t("Delete empty unit?", "刪除空白單位？")}
          close={() => setDiscard(null)}
        >
          <Form
            onSave={async () => {
              await api(path + "/" + discard.id, "DELETE");
              setDiscard(null);
            }}
          >
            <p>{discard.path}</p>
            <button className="danger">{t("Delete", "刪除")}</button>
          </Form>
        </Dialog>
      )}
      {person && (
        <Dialog title={person.user.name} close={() => assign(null)}>
          <Form
            onSave={async (d) => {
              await api(path + "/member/" + person.user.id, "PUT", {
                department_id: Number(d.get("Department")) || null,
                location_id: Number(d.get("Location")) || null,
                version: person.member?.version ?? 0,
              });
              assign(null);
            }}
          >
            {(["Department", "Location"] as const).map((kind) => (
              <label key={kind}>
                {kinds[kind]}
                <select
                  name={kind}
                  defaultValue={
                    (kind === "Department"
                      ? person.member?.department_id
                      : person.member?.location_id) ?? ""
                  }
                >
                  <option value="">{t("Unassigned", "尚未指派")}</option>
                  {nodes
                    .filter((n) => n.kind === kind)
                    .map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.path}
                      </option>
                    ))}
                </select>
              </label>
            ))}
            <button className="primary">{save}</button>
          </Form>
        </Dialog>
      )}
    </>
  );
}
