import { deskApi, deskId, deskLink, ticketLabel } from "./scope.js";
import { Reconciliation } from "./reconciliation.js";
import { Pagination } from "./ui.js";
import { Person } from "./person.js";
import {
  AssetValue,
  FinanceFields,
  financeKeys,
  StockReport,
} from "./stock-reports.js";
import { ModelFields, Catalog, type CatalogData } from "./stock-catalog.js";
import { AssetFiles } from "./stock-files.js";
import { Maintenance } from "./stock-service.js";
import "./stock.css";
import { useContext, useState, useRef, useEffect } from "react";
import {
  ArrowDownToLine,
  ArrowUpDown,
  ClipboardCheck,
  Download,
  Pencil,
  Plus,
  Printer,
  Trash2,
  Upload,
} from "lucide-react";
import QRCode from "qrcode";
import {
  assetStatuses,
  kinds,
  type Asset,
  type RecordDetail,
} from "./models.js";
import {
  api,
  Badge,
  date,
  Dialog,
  Empty,
  Form,
  Heading,
  label,
  Options,
  Session,
  SearchBox,
  t,
  text,
  useData,
  useStaff,
} from "./ui.js";
import { NewTicket } from "./tickets.js";

const checkOut = t("Check out", "借出");
const checkIn = t("Check in", "歸還");
const audit = t("Audit", "盤點");
const status = t("Status", "狀態");
const available = t("Available", "可用數量");
const quantity = t("Quantity", "數量");
const target = t("Assigned to", "配發對象");
const tag = t("Asset tag", "資產編號");
const kind = t("Type", "類型");
const name = t("Asset name", "資產名稱");
const fields = {
  model: t("Model", "型號"),
  serial: t("Serial", "序號"),
  category: t("Category", "分類"),
  location: t("Location", "位置"),
};
const columns = {
  tag,
  name,
  kind,
  ...fields,
  status,
  assigned_name: target,
  quantity,
  available,
  next_audit: t("Next audit", "下次盤點"),
};
const optionalFields = Object.keys(fields) as (keyof typeof fields)[];
const keys = Object.keys(columns) as (keyof typeof columns)[];
const deployable = (asset: Asset) =>
  !asset.legal_hold &&
  !["Out of service", "Archived"].includes(asset.service_state ?? "") &&
  asset.available > 0 &&
  ["Ready", "Deployed"].includes(asset.status);

function download(records: Asset[]) {
  function cell(value: unknown) {
    const raw = String(value ?? "");
    const protectedText = /^\s*[=+@-]/.test(raw) ? "'" + raw : raw;
    return '"' + protectedText.replace(/"/g, '""') + '"';
  }
  const rows = [
    Object.values(columns).map(cell),
    ...records.map((a) => keys.map((k) => cell(a[k]))),
  ];
  const file = new Blob(
    ["\ufeff", rows.map((row) => row.join(",")).join("\r\n")],
    { type: "text/csv;charset=utf-8" },
  );
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download =
    "relay-assets-" + new Date().toISOString().slice(0, 10) + ".csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function AssetForm({
  asset,
  initial,
  close,
}: {
  asset?: RecordDetail;
  initial?: string | null;
  close?: () => void;
}) {
  const [type, choose] = useState<string>(
    asset?.kind ?? kinds.find((k) => k === initial) ?? "Hardware",
  );
  const catalog = useData<CatalogData>("assets/catalog");
  const [modelName, setModel] = useState(asset?.model ?? "");
  const model = catalog.value?.entries.find(
    (e) => e.kind === "Model" && e.name === modelName.trim(),
  );
  const [custom, update] = useState(() =>
    Object.entries(asset?.details ?? {})
      .filter(
        ([k, v]) =>
          typeof v === "string" && !/^(source_(id|table)$|intune\.)/i.test(k),
      )
      .map(([key, value], index) => ({ id: index, key, value: String(value) })),
  );
  const extra = custom.filter(
    (f) =>
      ![
        "supplier",
        "manufacturer",
        ...(type === "License" ? ["reassignable"] : []),
        ...financeKeys,
      ].includes(f.key) && !model?.fields.some((spec) => spec.name === f.key),
  );
  const [counter, setCounter] = useState(custom.length);
  return (
    <Form
      onSave={async (data) => {
        const customEntries = extra.map((f) => [
          text(data, "key" + f.id),
          text(data, "value" + f.id),
        ]);
        customEntries.push(
          ...[
            "supplier",
            "manufacturer",
            ...(type === "License" ? ["reassignable"] : []),
            ...financeKeys,
          ].map((k) => [k, text(data, k)]),
          ...(model?.fields.map((spec, i) => [
            spec.name,
            text(data, "model_field_" + i),
          ]) ?? []),
        );
        if (
          new Set(customEntries.map(([k]) => k)).size !== customEntries.length
        )
          throw new Error(
            t(
              "Choose a unique name for each custom field.",
              "自訂欄位名稱不可重複。",
            ),
          );
        const patch = {
          tag: text(data, "tag"),
          name: text(data, "name"),
          ...Object.fromEntries(optionalFields.map((k) => [k, text(data, k)])),
          quantity: type === "Hardware" ? 1 : Number(data.get("quantity")),
          ...(asset?.status === "Deployed"
            ? {}
            : { status: text(data, "status") }),
          details: Object.fromEntries(
            customEntries.filter(
              ([key, val]) => val || asset?.details[key] !== undefined,
            ),
          ),
        };
        if (asset) {
          await api("assets/" + asset.id, "PATCH", {
            ...patch,
            version: asset.version,
          });
          close?.();
        } else {
          const row = await api<{ id: number }>("assets", "POST", {
            ...patch,
            kind: type,
          });
          location.hash = "assets/" + row.id;
        }
      }}
    >
      <div className="fields">
        <label>
          {tag}
          <input
            name="tag"
            required
            maxLength={191}
            defaultValue={asset?.tag}
          />
        </label>
        <label>
          {name}
          <input
            name="name"
            required
            maxLength={255}
            defaultValue={asset?.name}
          />
        </label>
        <label>
          {kind}
          <select
            name="kind"
            value={type}
            disabled={!!asset}
            onChange={(e) => choose(e.target.value)}
          >
            <Options values={kinds} />
          </select>
        </label>
        <label>
          {status}
          <select
            name="status"
            defaultValue={asset?.status ?? "Ready"}
            disabled={asset?.status === "Deployed"}
          >
            <Options
              values={assetStatuses.filter(
                (s) => s !== "Deployed" || asset?.status === "Deployed",
              )}
            />
          </select>
        </label>
        {optionalFields.map((field) => (
          <label key={field}>
            {fields[field]}
            <input
              name={field}
              list={
                field === "model"
                  ? "asset-models"
                  : field === "location"
                    ? "asset-locations"
                    : undefined
              }
              onChange={
                field === "model" ? (e) => setModel(e.target.value) : undefined
              }
              maxLength={256}
              defaultValue={asset?.[field] ?? ""}
            />
          </label>
        ))}
        {type !== "Hardware" && (
          <label>
            {quantity}
            <input
              type="number"
              name="quantity"
              min={1}
              max={1000000000}
              required
              defaultValue={asset?.quantity ?? 1}
            />
          </label>
        )}
      </div>
      {catalog.notice}
      {type === "License" && (
        <label>
          {t("Returned seats", "歸還後席位")}
          <select
            name="reassignable"
            defaultValue={
              /^(0|false|no)$/i.test(String(asset?.details.reassignable))
                ? "0"
                : "1"
            }
          >
            <option value="1">{t("Reusable", "可重新配發")}</option>
            <option value="0">
              {t("Permanently unavailable", "永久停用")}
            </option>
          </select>
        </label>
      )}
      <FinanceFields details={asset?.details} />
      <ModelFields
        catalog={catalog.value}
        model={model}
        values={asset?.details}
      />
      <div className="bar">
        <h2>{t("Custom fields", "自訂欄位")}</h2>
        <button
          type="button"
          onClick={() => {
            update([...custom, { id: counter, key: "", value: "" }]);
            setCounter(counter + 1);
          }}
        >
          <Plus />
          {t("Add field", "新增欄位")}
        </button>
      </div>
      {extra.map((f) => (
        <div className="custom" key={f.id}>
          <label>
            {t("Field", "欄位名")}
            <input
              required
              name={"key" + f.id}
              defaultValue={f.key}
              readOnly={!!f.key}
              maxLength={128}
            />
          </label>
          <label>
            {t("Value", "內容")}
            <input
              name={"value" + f.id}
              defaultValue={f.value}
              maxLength={4000}
            />
          </label>
          {!f.key && (
            <button
              className="danger"
              aria-label={t("Remove field", "移除欄位")}
              type="button"
              onClick={() => update(custom.filter((item) => item !== f))}
            >
              <Trash2 />
            </button>
          )}
        </div>
      ))}
      <div className="row end">
        <button className="primary" type="submit">
          {asset
            ? t("Save changes", "儲存變更")
            : t("Create asset", "建立資產")}
        </button>
      </div>
    </Form>
  );
}

type Action = { seat?: number } & (
  | { mode: "checkout" | "audit"; asset: Asset }
  | {
      mode: "checkin";
      asset: Asset;
      allocation: RecordDetail["allocations"][number];
    }
);
function Operation({ action, close }: { action: Action; close: () => void }) {
  const { mode, asset } = action;
  const [assign, setAssign] = useState("user");
  const [find, search] = useState("");
  const assets = useData<AssetPage>(
    mode === "checkout" && assign === "asset"
      ? "assets/page?kind=Hardware&q=" + encodeURIComponent(find)
      : "",
  );
  const title =
    mode === "checkout" ? checkOut : mode === "audit" ? audit : checkIn;
  return (
    <Dialog title={title + " · " + asset.tag} close={close}>
      <p>
        {asset.name} {action.seat && t("Seat #", "席位 #") + action.seat}
      </p>
      <Form
        onSave={async (data) => {
          const version = asset.version,
            note = text(data, "note");
          const update =
            mode === "checkout"
              ? {
                  ...(assign === "location"
                    ? { target_location: text(data, "target_location") }
                    : { [assign + "_id"]: Number(data.get(assign + "_id")) }),
                  quantity: Number(data.get("quantity")),
                  due_at: text(data, "due_at"),
                }
              : action.mode === "checkin"
                ? {
                    allocation_id: action.allocation.id,
                    quantity: Number(data.get("quantity")),
                  }
                : {
                    location: text(data, "location"),
                    next_audit: text(data, "next_audit"),
                  };
          await api("assets/" + asset.id + "/" + mode, "POST", {
            ...update,
            seat: action.seat,
            version,
            note,
          });
          close();
        }}
      >
        {mode === "checkout" && (
          <>
            <label>
              {t("Check out to", "借出給")}
              <select
                name="target"
                value={assign}
                onChange={(e) => setAssign(e.target.value)}
              >
                <option value="user">{t("Person", "人員")}</option>
                <option value="asset">{t("Hardware", "硬體")}</option>
                <option value="location">{fields.location}</option>
              </select>
            </label>

            {assets.notice}
            {assign === "user" && <Person name="user_id" />}
            {assign === "asset" && (
              <SearchBox
                value={find}
                change={search}
                hint={t("Search hardware", "搜尋硬體")}
              />
            )}
            {assign === "asset" && (
              <label>
                {t("Hardware", "硬體")}
                <select required name="asset_id" defaultValue="">
                  <option value="">{t("Select hardware", "請選擇硬體")}</option>
                  {assets.value?.items
                    .filter(
                      (a) =>
                        a.kind === "Hardware" &&
                        a.id !== asset.id &&
                        a.status !== "Retired",
                    )
                    .map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.tag} · {a.name}
                      </option>
                    ))}
                </select>
              </label>
            )}
            {assign === "location" && (
              <label>
                {fields.location}
                <input required name="target_location" maxLength={256} />
              </label>
            )}
            <label>
              {quantity}
              <input
                name="quantity"
                type="number"
                required
                min={1}
                max={action.seat ? 1 : asset.available}
                defaultValue={1}
              />
            </label>
            {asset.kind !== "Consumable" ? (
              <label>
                {t("Expected check-in", "預計歸還日")}
                <input type="date" name="due_at" />
              </label>
            ) : (
              <p>
                {t(
                  "Issued consumables cannot be returned.",
                  "耗材領用後無法歸還。",
                )}
              </p>
            )}
          </>
        )}
        {action.mode === "checkin" && (
          <>
            <p>{action.allocation.user_name ?? action.allocation.asset_tag}</p>
            <label>
              {quantity}
              <input
                type="number"
                required
                min={1}
                max={action.allocation.quantity}
                defaultValue={action.allocation.quantity}
                name="quantity"
              />
            </label>
          </>
        )}
        {mode === "audit" && (
          <>
            <label>
              {fields.location}
              <input
                name="location"
                defaultValue={asset.location ?? ""}
                maxLength={256}
              />
            </label>
            <label>
              {columns.next_audit}
              <input
                type="date"
                name="next_audit"
                defaultValue={asset.next_audit ?? ""}
              />
            </label>
          </>
        )}
        <label>
          {t("Note", "備註")}
          <textarea name="note" maxLength={2000} rows={3} />
        </label>
        <button type="submit" className="primary">
          {title}
        </button>
      </Form>
    </Dialog>
  );
}
function BulkAudit({
  records,
  close,
}: {
  records: Asset[];
  close: () => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Dialog
      title={t("Bulk actions", "批次操作") + " · " + records.length}
      close={() => {
        if (!busy) close();
      }}
    >
      <Form
        onSave={async (data) => {
          setBusy(true);
          try {
            await api("assets/batch", "POST", {
              records: records.map(({ id, version }) => ({ id, version })),
              audit: data.has("audit"),
              location: text(data, "location") || undefined,
              category: text(data, "category") || undefined,
              next_audit: text(data, "next_audit") || undefined,
              note: text(data, "note"),
            });
            close();
          } finally {
            setBusy(false);
          }
        }}
      >
        <p className="prose">{records.map((a) => a.tag).join(", ")}</p>
        <p>
          {t(
            "All records are updated together. Leave fields blank to keep current values.",
            "所有資產同時更新。欄位留空可保留原值。",
          )}
        </p>
        <label className="row">
          <input name="audit" type="checkbox" />
          {t("Record an audit today", "記錄今日盤點")}
        </label>
        <div className="fields">
          <label>
            {fields.location}
            <input name="location" maxLength={256} />
          </label>
          <label>
            {fields.category}
            <input name="category" maxLength={256} />
          </label>
          <label>
            {columns.next_audit}
            <input name="next_audit" type="date" />
          </label>
        </div>
        <label>
          {t("Note", "備註")}
          <textarea name="note" rows={3} maxLength={2000} />
        </label>
        <button className="primary" type="submit">
          {t("Apply changes", "套用變更")}
        </button>
      </Form>
    </Dialog>
  );
}

type AssetPage = { items: Asset[]; total: number };
function AssetList({ params }: { params: URLSearchParams }) {
  const staff = useStaff();
  const cache = "relay.inventory." + useContext(Session)?.id + "." + params;
  const [prefs, save] = useState(() => {
    const previous = new URLSearchParams(
      sessionStorage.getItem(cache) ?? params,
    );
    return {
      q: previous.get("q") ?? "",
      kind: params.get("kind") ?? "",
      service: previous.get("service") ?? "",
      status: previous.get("status") ?? "",
      sort: previous.get("sort") ?? "updated_at",
      asc: previous.get("asc") ?? "0",
      page: previous.get("page") ?? "1",
      size: previous.get("size") ?? "25",
      hidden:
        previous.get("hidden") ??
        (params.get("kind") === "License"
          ? "kind,serial,location,next_audit,model,assigned_name"
          : "category,quantity,next_audit"),
    };
  });
  const { hidden: hideList, ...filters } = prefs;
  const { q: query, kind: type, status: state, sort: order } = filters;
  const asc = prefs.asc === "1",
    size = Number(prefs.size),
    page = Number(prefs.page);
  const license = type === "License";
  function selectKind(k: string) {
    const next = new URLSearchParams(params);
    next.delete("page");
    if (k) next.set("kind", k);
    else next.delete("kind");
    location.hash = "assets" + (next.size ? "?" + next : "");
  }
  const [searchTerm, setQuery] = useState(query);
  const [action, setAction] = useState<Action | null>(null);
  const [batch, setBatch] = useState<Asset[] | null>(null);
  const [chosen, choose] = useState<number[]>([]);
  function update(changes: Partial<typeof prefs>) {
    choose([]);
    save((prev) => ({ ...prev, page: "1", ...changes }));
  }
  useEffect(() => {
    sessionStorage.setItem(cache, new URLSearchParams(prefs).toString());
  }, [cache, prefs]);
  useEffect(() => {
    if (query === searchTerm) return;
    const id = window.setTimeout(() => update({ q: searchTerm }), 220);
    return () => clearTimeout(id);
  }, [query, searchTerm]);
  const url = new URLSearchParams({
    ...filters,
    ...(params.has("owner") ? { owner: params.get("owner")! } : {}),
    lang: t("en", "zh"),
  }).toString();
  const { value: items, notice } = useData<AssetPage>("assets/page?" + url);
  const totals = useData<Record<string, number>>("assets/totals");
  const slice = items?.items ?? [];
  const total = items?.total ?? 0;
  const selected = slice.filter((a) => chosen.includes(a.id));
  const hidden = hideList.split(",");
  const visible = keys.filter((k) => !hidden.includes(k));
  const hide = (fields: string[]) =>
    save({ ...prefs, hidden: fields.join(",") });
  return (
    <>
      <Heading
        title={
          staff
            ? license
              ? t("Licenses", "軟體授權")
              : t("Assets", "資產管理")
            : t("My assets", "我的資產")
        }
      >
        {staff && (
          <div className="row">
            <a href="#assets?view=reports" className="button">
              {t("Reports & alerts", "報表與提醒")}
            </a>
            <a className="button" href="#assets?view=catalog">
              {t("Asset directory", "資產名錄")}
            </a>
            <a href={"#assets/new?kind=" + type} className="button primary">
              <Plus />
              {license
                ? t("New license", "新增授權")
                : t("New asset", "新增資產")}
            </a>
          </div>
        )}
      </Heading>
      {totals.notice}
      {totals.value && (
        <div className="stock-totals" role="group" aria-label={kind}>
          {["", ...kinds].map((k) => (
            <button
              key={k}
              aria-pressed={k === type}
              onClick={() => selectKind(k)}
            >
              <span>{k ? label(k) : t("All types", "所有類型")}</span>
              <strong>
                {(k
                  ? (totals.value?.[k] ?? 0)
                  : Object.values(totals.value ?? {}).reduce((a, b) => a + b, 0)
                ).toLocaleString()}
              </strong>
            </button>
          ))}
        </div>
      )}
      <section className="panel stock-list">
        <div className="toolbar">
          <SearchBox
            value={searchTerm}
            change={(value) => setQuery(value.slice(0, 256))}
            hint={t("Search by tag, serial or person", "搜尋編號、序號或人員")}
          />
          <select
            aria-label={status}
            value={state}
            onChange={(e) => update({ status: e.target.value })}
          >
            <option value="">{t("All statuses", "所有狀態")}</option>
            <Options values={assetStatuses} />
          </select>
          {staff && !license && (
            <select
              aria-label={
                deskId === 1
                  ? t("Lifecycle and Intune", "生命週期與 Intune")
                  : t("Service state", "服役狀態")
              }
              value={prefs.service}
              onChange={(e) => update({ service: e.target.value })}
            >
              <option value="">
                {deskId === 1
                  ? t("Lifecycle and Intune", "生命週期與 Intune")
                  : t("Service state", "服役狀態")}
              </option>
              {[
                ...serviceStates,
                "Legal Hold",
                ...(deskId === 1 ? ["Managed", "Missing"] : []),
              ].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          )}
          {params.has("owner") && (
            <a href="#assets">
              {t("Person", "人員")} #{params.get("owner")} ×
            </a>
          )}
          <label className="stock-mobile-sort">
            {t("Sort", "排序")}
            <select
              value={order}
              onChange={(e) => update({ sort: e.target.value })}
            >
              <option value="updated_at">
                {t("Last updated", "最後更新")}
              </option>
              {keys.map((k) => (
                <option key={k} value={k}>
                  {columns[k]}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="stock-mobile-sort"
            onClick={() => update({ asc: asc ? "0" : "1" })}
          >
            {asc ? t("Ascending", "升冪") : t("Descending", "降冪")}
          </button>
          {staff && (
            <label className="stock-mobile-sort row">
              <input
                type="checkbox"
                checked={
                  !!slice.length && slice.every((a) => chosen.includes(a.id))
                }
                onChange={(e) =>
                  choose(e.target.checked ? slice.map((a) => a.id) : [])
                }
              />
              {t("Select page", "選取整頁")}
            </label>
          )}
          <details className="column-options">
            <summary>{t("Columns", "顯示欄位")}</summary>
            <div className="stack">
              {keys
                .filter((k) => k !== "tag")
                .map((k) => (
                  <label className="row" key={k}>
                    <input
                      type="checkbox"
                      checked={!hidden.includes(k)}
                      onChange={(e) =>
                        hide(
                          e.target.checked
                            ? hidden.filter((f) => f !== k)
                            : [...hidden, k],
                        )
                      }
                    />
                    {columns[k]}
                  </label>
                ))}
            </div>
          </details>
          <button
            disabled={!total}
            onClick={() =>
              selected.length
                ? download(selected)
                : location.assign(deskApi("assets/export?" + url))
            }
          >
            <Download />
            {t("Export CSV", "匯出 CSV")}
            {selected.length ? " (" + selected.length + ")" : ""}
          </button>
          {staff && selected.length > 0 && (
            <button onClick={() => setBatch(selected)}>
              <ClipboardCheck />
              {t("Bulk actions", "批次操作")} ({selected.length})
            </button>
          )}
        </div>
        {notice}
        {items && (
          <>
            {!slice.length ? (
              <Empty>
                {t("No matching assets.", "找不到符合條件的資產。")}
              </Empty>
            ) : (
              <div className="scroll">
                <table>
                  <thead>
                    <tr>
                      {staff && (
                        <th>
                          <input
                            type="checkbox"
                            aria-label={t("Select page", "選取整頁")}
                            checked={slice.every((a) => chosen.includes(a.id))}
                            onChange={(e) =>
                              choose(
                                e.target.checked
                                  ? [
                                      ...new Set([
                                        ...chosen,
                                        ...slice.map((a) => a.id),
                                      ]),
                                    ]
                                  : chosen.filter(
                                      (id) => !slice.some((a) => a.id === id),
                                    ),
                              )
                            }
                          />
                        </th>
                      )}
                      {visible.map((k) => (
                        <th
                          key={k}
                          aria-sort={
                            k === order
                              ? asc
                                ? "ascending"
                                : "descending"
                              : "none"
                          }
                        >
                          <button
                            type="button"
                            className="bare"
                            onClick={() => {
                              update({
                                sort: k,
                                asc: k === order && asc ? "0" : "1",
                              });
                            }}
                          >
                            {columns[k]}
                            <ArrowUpDown size={13} />
                          </button>
                        </th>
                      ))}
                      {staff && <th>{t("Actions", "操作")}</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {slice.map((asset) => (
                      <tr key={asset.id}>
                        {staff && (
                          <td>
                            <input
                              type="checkbox"
                              aria-label={asset.tag}
                              checked={chosen.includes(asset.id)}
                              onChange={(e) =>
                                choose(
                                  e.target.checked
                                    ? [...chosen, asset.id]
                                    : chosen.filter((id) => id !== asset.id),
                                )
                              }
                            />
                          </td>
                        )}
                        {visible.map((k) => (
                          <td key={k} data-heading={columns[k]} data-field={k}>
                            {k === "tag" || k === "name" ? (
                              <a
                                href={
                                  "#assets/" +
                                  asset.id +
                                  (params.size ? "?" + params : "")
                                }
                              >
                                {asset[k]}
                              </a>
                            ) : k === "status" ? (
                              <>
                                <Badge value={asset[k]} />
                                {staff && asset.kind === "Hardware" && (
                                  <div>
                                    <small>
                                      {[
                                        asset.legal_hold ? "Legal Hold" : "",
                                        asset.service_state === "Unclassified"
                                          ? ""
                                          : asset.service_state,
                                        deskId === 1 && asset.managed
                                          ? "Intune · " + asset.managed
                                          : "",
                                      ]
                                        .filter(Boolean)
                                        .join(" · ")}
                                    </small>
                                  </div>
                                )}
                                {staff && asset.kind === "License" && (
                                  <div>
                                    <small>
                                      {[asset.manufacturer, asset.expiry]
                                        .filter(Boolean)
                                        .join(" · ")}
                                    </small>
                                  </div>
                                )}
                              </>
                            ) : k === "kind" ? (
                              label(asset[k])
                            ) : k === "available" ? (
                              asset.available +
                              " / " +
                              asset.quantity +
                              (asset.kind === "License" && asset.quantity
                                ? " · " +
                                  Math.round(
                                    (asset.available * 100) / asset.quantity,
                                  ) +
                                  "%"
                                : "")
                            ) : (
                              (asset[k] ?? "—")
                            )}
                          </td>
                        ))}
                        {staff && (
                          <td>
                            <div className="row nowrap">
                              {deployable(asset) && (
                                <button
                                  onClick={() =>
                                    setAction({ mode: "checkout", asset })
                                  }
                                >
                                  {checkOut}
                                </button>
                              )}
                              {!asset.legal_hold &&
                                asset.available <
                                  asset.quantity - asset.unavailable &&
                                asset.kind !== "Consumable" && (
                                  <a
                                    className="button"
                                    href={
                                      "#assets/" +
                                      asset.id +
                                      (params.size ? "?" + params : "")
                                    }
                                  >
                                    {checkIn}
                                  </a>
                                )}
                              <button
                                title={audit}
                                aria-label={audit + " " + asset.tag}
                                onClick={() =>
                                  setAction({ mode: "audit", asset })
                                }
                              >
                                <ClipboardCheck />
                              </button>
                            </div>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <Pagination
              total={total}
              page={page}
              size={size}
              go={(n) => update({ page: String(n) })}
              resize={(n) => update({ size: String(n) })}
            />
          </>
        )}
      </section>
      {action && <Operation action={action} close={() => setAction(null)} />}
      {batch && (
        <BulkAudit
          records={batch}
          close={() => {
            setBatch(null);
            choose([]);
          }}
        />
      )}
    </>
  );
}

function AssetLabel({ asset }: { asset: Asset }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (canvas.current)
      void QRCode.toCanvas(canvas.current, deskLink("assets/" + asset.id), {
        width: 128,
        margin: 2,
      }).then(() => setReady(true));
  }, [asset.id]);
  return (
    <div className="tag-label">
      <div className="print-label">
        <canvas
          ref={canvas}
          aria-label={t("Scan to open this asset", "掃描查看此資產")}
        />
        <div>
          <strong>{asset.tag}</strong>
          <p>{asset.name}</p>
        </div>
      </div>
      <button disabled={!ready} onClick={() => window.print()}>
        <Printer />
        {t("Print label", "列印標籤")}
      </button>
    </div>
  );
}

type Seat = {
  seat: number;
  occupied: boolean;
  allocation_id: number | null;
  recipient: string;
  due_at: string | null;
};
function LicenseSeats({
  asset,
  operate,
}: {
  asset: RecordDetail;
  operate: (a: Action) => void;
}) {
  const [page, jump] = useState(1);
  const { value, notice } = useData<Seat[]>(
    "assets/" + asset.id + "/seats?page=" + page,
  );
  return (
    <section className="panel">
      <div className="bar">
        <h2>{t("License seats", "授權席位")}</h2>
        <span>
          {available} {asset.available} / {asset.quantity}
        </span>
      </div>
      {notice}
      <div className="scroll">
        <table>
          <thead>
            <tr>
              <th>{t("Seat", "席位")}</th>
              <th>{target}</th>
              <th>{t("Due", "歸還日")}</th>
              <th>{t("Actions", "操作")}</th>
            </tr>
          </thead>
          <tbody>
            {value?.map((s) => {
              const allocation = asset.allocations.find(
                (l) => l.id === s.allocation_id,
              );
              return (
                <tr key={s.seat}>
                  <td>#{s.seat}</td>
                  <td>
                    {s.recipient ||
                      (s.occupied
                        ? t("Unavailable", "不可配發")
                        : t("Vacant", "空缺"))}
                  </td>
                  <td>{date(s.due_at)}</td>
                  <td>
                    {allocation ? (
                      <button
                        onClick={() =>
                          operate({
                            mode: "checkin",
                            asset,
                            allocation: { ...allocation, quantity: 1 },
                            seat: s.seat,
                          })
                        }
                      >
                        {checkIn}
                      </button>
                    ) : (
                      !s.occupied &&
                      deployable(asset) && (
                        <button
                          onClick={() =>
                            operate({ mode: "checkout", asset, seat: s.seat })
                          }
                        >
                          {checkOut}
                        </button>
                      )
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {asset.quantity > 25 && (
        <Pagination total={asset.quantity} page={page} size={25} go={jump} />
      )}
    </section>
  );
}

function Detail({ id, params }: { id: number; params: URLSearchParams }) {
  const { value: asset, notice } = useData<RecordDetail>("assets/" + id);
  const staff = useStaff();
  const [editing, edit] = useState<RecordDetail | null>(null);
  const [action, setAction] = useState<Action | null>(null);
  const list = new URLSearchParams(params);
  list.delete("tab");
  const selectTab = (key: string) => {
    const next = new URLSearchParams(list);
    if (key !== "overview") next.set("tab", key);
    location.hash = "assets/" + id + (next.size ? "?" + next : "");
  };
  const groups = [
    ["overview", t("Overview", "總覽")],
    ...(asset?.kind === "License" ? [["seats", t("Seats", "授權席位")]] : []),
    ["value", t("Lifecycle", "生命週期")],
    ["maintenance", t("Maintenance", "維修保養")],
    ["files", t("Files", "附件")],
    ["audit", t("Audits", "盤點")],
    ["activity", t("Activity", "活動")],
  ];
  if (!asset) return notice;
  const tab = staff
    ? (groups.find(([k]) => k === params.get("tab"))?.[0] ?? "overview")
    : "overview";
  return (
    <>
      {notice}
      <Heading
        back={
          "assets" +
          (list.size
            ? "?" + list
            : asset.kind === "License"
              ? "?kind=License"
              : "")
        }
        title={asset.tag + " · " + asset.name}
      >
        <NewTicket asset={id} />
      </Heading>
      {staff && (
        <div className="stock-tabs">
          {groups.map(([key, name]) => (
            <button
              type="button"
              key={key}
              aria-pressed={key === tab}
              onClick={() => selectTab(key)}
            >
              {name}
            </button>
          ))}
        </div>
      )}
      <div className="split">
        <div className="stack">
          {staff &&
            asset.kind === "Hardware" &&
            (tab === "overview" || tab === "value") && (
              <Custody asset={asset} key={asset.version} />
            )}
          {staff && tab === "seats" && asset.kind === "License" && (
            <LicenseSeats asset={asset} operate={setAction} />
          )}
          {staff && tab === "value" && <AssetValue id={id} />}
          {staff && tab === "maintenance" && <Maintenance asset={asset} />}
          {staff && tab === "files" && <AssetFiles asset={asset} />}
          {staff && (tab === "activity" || tab === "audit") && (
            <section className="panel">
              <div className="bar">
                <h2>
                  {tab === "audit" ? audit : t("Activity history", "活動記錄")}
                </h2>
              </div>
              {asset.history
                .filter((e) => tab === "activity" || /audit/i.test(e.action))
                .map((e, i) => (
                  <article key={i} className="entry">
                    <div className="bar">
                      <strong>{e.action}</strong>
                      <small>
                        {date(e.created_at)} ·{" "}
                        {e.actor_name ?? t("System", "系統")}
                      </small>
                    </div>
                    <dl>
                      {Object.entries(e.data ?? {}).map(([key, val]) => (
                        <div key={key}>
                          <dt>{key.replaceAll("_", " ")}</dt>
                          <dd>
                            {typeof val === "object"
                              ? JSON.stringify(val)
                              : String(val)}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </article>
                ))}
              {tab === "audit" &&
                !asset.history.some((e) => /audit/i.test(e.action)) && (
                  <Empty>{t("No audits on record.", "尚無盤點紀錄。")}</Empty>
                )}
            </section>
          )}
          {(!staff || tab === "overview") && (
            <>
              <section className="panel">
                <div className="bar">
                  <h2>
                    {t("Assignments", "配發記錄")} ({asset.allocations.length})
                  </h2>
                  {staff && deployable(asset) && (
                    <button
                      onClick={() => setAction({ mode: "checkout", asset })}
                    >
                      <Upload />
                      {checkOut}
                    </button>
                  )}
                </div>
                {asset.allocations.length ? (
                  <div className="scroll">
                    <table>
                      <thead>
                        <tr>
                          <th>{target}</th>
                          <th>{quantity}</th>
                          <th>{t("Checked out", "借出時間")}</th>
                          <th>{t("Due", "預計歸還日")}</th>
                          <th />
                        </tr>
                      </thead>
                      <tbody>
                        {asset.allocations.map((a) => (
                          <tr key={a.id}>
                            <td>
                              {a.asset_id ? (
                                <a href={"#assets/" + a.asset_id}>
                                  {a.asset_tag}
                                </a>
                              ) : (
                                (a.user_name ?? a.asset_tag)
                              )}
                            </td>
                            <td>{a.quantity}</td>
                            <td>{date(a.checked_out)}</td>
                            <td>{date(a.due_at)}</td>
                            <td>
                              {staff &&
                                !asset.legal_hold &&
                                asset.kind !== "Consumable" && (
                                  <button
                                    onClick={() =>
                                      setAction({
                                        mode: "checkin",
                                        asset,
                                        allocation: a,
                                      })
                                    }
                                  >
                                    <ArrowDownToLine />
                                    {checkIn}
                                  </button>
                                )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <Empty>
                    {t("No current assignments.", "目前尚無配發紀錄。")}
                  </Empty>
                )}
              </section>
              {staff && !!asset.installed?.length && (
                <section className="panel">
                  <div className="bar">
                    <h2>{t("Installed items", "已安裝項目")}</h2>
                  </div>
                  {asset.installed.map((item, i) => (
                    <a
                      key={i}
                      href={"#assets/" + item.id}
                      className="list-item"
                    >
                      {item.tag} · {item.name}
                      <strong>× {item.quantity}</strong>
                    </a>
                  ))}
                </section>
              )}
              <section className="panel">
                <div className="bar">
                  <h2>
                    {t("Linked tickets", "相關工單")} ({asset.tickets.length})
                  </h2>
                </div>
                {asset.tickets.length ? (
                  asset.tickets.map((row) => (
                    <a
                      href={"#tickets/" + row.id}
                      key={row.id}
                      className="list-item"
                    >
                      {ticketLabel(row.id)} {row.subject}
                      <Badge value={row.status} />
                    </a>
                  ))
                ) : (
                  <Empty>
                    {t("No tickets linked to this asset.", "尚無相關工單。")}
                  </Empty>
                )}
              </section>
              {staff && Object.keys(asset.details).length > 0 && (
                <details className="panel" open>
                  <summary>{t("Custom fields", "自訂欄位")}</summary>
                  <dl>
                    {Object.entries(asset.details).map(([key, value]) => (
                      <div key={key}>
                        <dt>{key}</dt>
                        <dd>
                          {typeof value === "object" ? (
                            <pre>{JSON.stringify(value, null, 2)}</pre>
                          ) : (
                            String(value)
                          )}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </details>
              )}
            </>
          )}
        </div>
        <aside className="panel">
          <div className="bar">
            <h2>{t("Asset details", "資產資訊")}</h2>
            {staff && !asset.legal_hold && (
              <button onClick={() => edit(asset)}>
                <Pencil />
                {t("Edit", "編輯")}
              </button>
            )}
          </div>
          <dl>
            <dt>{kind}</dt>
            <dd>{label(asset.kind)}</dd>
            <dt>{status}</dt>
            <dd>
              <Badge value={asset.status} />
            </dd>
            {asset.unavailable > 0 && (
              <>
                <dt>{t("Unavailable", "不可分配")}</dt>
                <dd>{asset.unavailable}</dd>
              </>
            )}
            <dt>{available}</dt>
            <dd>
              {asset.available} / {asset.quantity}
            </dd>
            {optionalFields.map((k) => (
              <div key={k}>
                <dt>{fields[k]}</dt>
                <dd>{asset[k] || "—"}</dd>
              </div>
            ))}
            <dt>{t("Last audit", "最近盤點")}</dt>
            <dd>{date(asset.last_audit)}</dd>
            <dt>{columns.next_audit}</dt>
            <dd>{date(asset.next_audit)}</dd>
          </dl>
          {staff && !asset.legal_hold && (
            <div className="row pad">
              <button onClick={() => setAction({ mode: "audit", asset })}>
                <ClipboardCheck />
                {audit}
              </button>
            </div>
          )}
          {deskId === 1 && staff && asset.source && (
            <p className="pad">
              <a
                href={asset.source}
                referrerPolicy="no-referrer"
                target="_blank"
                rel="noreferrer"
              >
                {asset.kind === "License"
                  ? t("View license in Snipe-IT", "在 Snipe-IT 查看授權")
                  : t("Open in Snipe-IT", "在 Snipe-IT 開啟")}{" "}
                ↗
              </a>
            </p>
          )}
          <AssetLabel asset={asset} />
        </aside>
      </div>
      {editing && (
        <Dialog title={t("Edit asset", "編輯資產")} close={() => edit(null)}>
          <AssetForm asset={editing} close={() => edit(null)} />
        </Dialog>
      )}
      {action && <Operation action={action} close={() => setAction(null)} />}
    </>
  );
}

export function Inventory({
  id,
  params,
}: {
  id?: string;
  params: URLSearchParams;
}) {
  const staff = useStaff();
  if (id === "new" && staff)
    return (
      <>
        <Heading back="assets" title={t("New asset", "新增資產")} />
        <section className="panel pad narrow">
          <AssetForm initial={params.get("kind")} />
        </section>
      </>
    );
  if (id) return <Detail id={Number(id)} params={params} />;
  if (deskId === 1 && staff && params.get("view") === "reconcile")
    return <Reconciliation />;
  if (staff && params.get("view") === "reports") return <StockReport />;
  if (staff && params.get("view") === "catalog")
    return (
      <>
        <Heading back="assets" title={t("Asset directory", "資產名錄")} />
        <Catalog />
      </>
    );
  return <AssetList key={params.toString()} params={params} />;
}

const serviceStates = [
  "Unclassified",
  "In service",
  "Spare",
  "Out of service",
  "Archived",
];
function Custody({ asset }: { asset: RecordDetail }) {
  const admin = useContext(Session)?.role === "admin";
  const d = asset.details;
  return (
    <section className="panel pad stack">
      <h2>
        {t("Service state", "服役狀態")} · {asset.service_state}{" "}
        {asset.legal_hold && <strong role="status"> · Legal Hold</strong>}
      </h2>
      {deskId === 1 && (
        <>
          <div>
            {t("Source status", "原始狀態")} · {String(d.source_status ?? "—")}
          </div>
          <div>
            Intune ·{" "}
            {[
              asset.managed || t("Unlinked", "未連結"),
              asset.observed_at && date(asset.observed_at),
              asset.legal_hold && t("Frozen record", "保全時紀錄"),
              d["intune.deviceName"],
              d["intune.userPrincipalName"],
              d["intune.complianceState"],
              d["intune.lastSyncDateTime"],
            ]
              .filter(Boolean)
              .join(" · ")}
          </div>
        </>
      )}
      {admin && (
        <details>
          <summary>
            {t("Change service state or legal hold", "修改服役或法律保全狀態")}
          </summary>
          <Form
            onSave={async (data) => {
              await api("assets/" + asset.id + "/lifecycle", "POST", {
                version: asset.version,
                reason: text(data, "reason"),
                legal_hold: data.has("hold"),
                service_state: asset.legal_hold
                  ? asset.service_state
                  : text(data, "service"),
              });
            }}
          >
            <label>
              {t("Service state", "服役狀態")}
              <select
                name="service"
                disabled={asset.legal_hold}
                defaultValue={asset.service_state}
              >
                {serviceStates.map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </label>
            <label className="row">
              <input
                type="checkbox"
                name="hold"
                defaultChecked={!!asset.legal_hold}
              />
              Legal Hold · {t("Freeze assignments and edits", "凍結配發與修改")}
            </label>
            <label>
              {t("Reason or case reference", "原因或案件編號")}
              <input name="reason" required maxLength={500} />
            </label>
            <button className="primary">
              {t("Record change", "記錄變更")}
            </button>
          </Form>
        </details>
      )}
    </section>
  );
}
