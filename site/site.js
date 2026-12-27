const find = (selector) => document.querySelector(selector);
let zh = false;
const steps = [...document.querySelectorAll("[data-key]")];
const rail = find("#steps");
const captions = {
  workspaces: [
    "Start with two HR forms and choose which modules your team needs.",
    "套用兩份人資表單，選擇團隊需要的模組。",
  ],
  customers: [
    "Customers sign in by email to see their own tickets, public replies and files.",
    "客戶以電子郵件登入，可查看自己的工單、公開回覆及附件。",
  ],
  incident: [
    "Three reports share a private diagnosis. Each requester receives a separate update.",
    "三張工單共用內部診斷紀錄，每位申請人分別收到進度通知。",
  ],
  files: [
    "Both the connection guide and checklist belong to this reply.",
    "連接說明與檢查清單都保留在這則回覆下。",
  ],
  discrepancies: [
    "Assign an owner and link an investigation ticket without editing the source device.",
    "指派負責人並連結調查工單，保留來源裝置資料。",
  ],
  settings: [
    "Copy a web or SharePoint link and check service configuration and inventory mappings.",
    "複製網頁或 SharePoint 入口，檢查服務設定與資產對應。",
  ],
  limits: [
    "Manage daily and monthly model usage across Teams and the web.",
    "管理 Teams 和網頁共用的每日及每月模型額度。",
  ],
  assistant: [
    "Check the article and version before adding a suggestion to the draft.",
    "核對文章及版本，再將建議插入草稿。",
  ],
  licenses: [
    "Review remaining seats, capacity and expiration dates.",
    "核對剩餘席位、總數與到期日。",
  ],
  people: [
    "Open a custodian’s assigned hardware or license seats.",
    "從保管人查看名下設備與授權席位。",
  ],
  inbox: [
    "Check the requester’s license seats and previous cases from the inbox.",
    "在收件匣核對申請人的授權席次及歷史工單。",
  ],
  portal: [
    "Publish request forms and review equipment approvals and receipts.",
    "發布申請表單，核對設備核准及簽收。",
  ],
  policy: [
    "Route tickets, set working hours and escalate overdue cases.",
    "設定分派、上班時段及逾時升級。",
  ],
  reports: [
    "Review response targets, staff workloads and equipment failures.",
    "檢視回覆時限、客服負載及設備故障。",
  ],
  new: [
    "Pick a requester, check their equipment and attach a screenshot before filing.",
    "選擇申請人，確認名下設備並附上截圖後送出。",
  ],
  queue: [
    "Switch queue views, assign selected tickets or edit priority and category in the grid.",
    "切換工單檢視，批次指派或在格線編輯優先度與分類。",
  ],
  conversation: [
    "Check current custody and link the device while keeping your draft.",
    "在回覆旁核對領用紀錄並關聯設備，保留草稿。",
  ],
  device: [
    "Follow IT-2406 back to its assignee and earlier requests.",
    "從 IT-2406 查詢使用人與相關工單。",
  ],
  inventory: [
    "Check availability, audit hardware or export filtered stock.",
    "檢查庫存、盤點硬體或匯出篩選結果。",
  ],
};
function select(step) {
  for (const item of steps)
    item.setAttribute("aria-pressed", String(item === step));
  const key = step.dataset.key;
  find("#counter").textContent = steps.indexOf(step) + 1 + " / " + steps.length;
  const bounds = rail.getBoundingClientRect();
  const active = step.getBoundingClientRect();
  if (active.left < bounds.left || active.right > bounds.right) {
    rail.scrollLeft +=
      active.left - bounds.left - (bounds.width - active.width) / 2;
  }
  const src = "./" + key + "-" + (zh ? "zh-TW" : "en") + ".png";
  find("#screen").src = src;
  find("#screen").alt = find("#caption").textContent =
    captions[key][Number(zh)];
  find("#zoom").href = find("#expand").href = src;
}
for (const step of steps) step.onclick = () => select(step);
const current = () => find("#steps [aria-pressed=true]");
function move(offset) {
  select(
    steps[(steps.indexOf(current()) + offset + steps.length) % steps.length],
  );
}
find("#previous").onclick = () => move(-1);
find("#next").onclick = () => move(1);
rail.onkeydown = (event) => {
  if (!["ArrowRight", "ArrowLeft", "Home", "End"].includes(event.key)) return;
  event.preventDefault();
  if (event.key === "Home") select(steps[0]);
  else if (event.key === "End") select(steps.at(-1));
  else move(event.key === "ArrowRight" ? 1 : -1);
  current().focus({ preventScroll: true });
};
for (const button of document.querySelectorAll("[data-preview]")) {
  button.onclick = () => {
    const step = steps.find(
      (item) => item.dataset.key === button.dataset.preview,
    );
    select(step);
    step.focus({ preventScroll: true });
    find("#tour").scrollIntoView({ block: "center" });
  };
}
window.addEventListener("resize", () => select(current()));
for (const item of document.querySelectorAll("[data-zh]"))
  item.dataset.en = item.textContent;
const picker = find("#workspace");
const catalog = () => window.deskTemplates[document.documentElement.lang];
function element(tag, text) {
  const item = document.createElement(tag);
  item.textContent = text;
  return item;
}
function showForms() {
  const template = catalog()[picker.value];
  find("#prefix").textContent = template.prefix;
  find("#inventory").textContent = template.inventory
    ? zh
      ? "預設啟用資產管理"
      : "Inventory on by default"
    : zh
      ? "預設關閉資產管理"
      : "Inventory off by default";
  find("#empty").hidden = !!template.forms.length;
  find("#required").hidden = !template.forms.length;
  find("#external").hidden = picker.value !== "support";
  find("#sensitive").hidden = !["hr", "legal", "security", "finance"].includes(
    picker.value,
  );
  find("#forms").replaceChildren(
    ...template.forms.map((form, index) => {
      const details = document.createElement("details");
      details.open = index === 0;
      const list = document.createElement("ul");
      for (const field of form.fields) {
        const item = document.createElement("li");
        item.append(
          element("span", field.title + (field.required ? " *" : "")),
        );
        if (field.choices.length)
          item.append(element("small", field.choices.join(" · ")));
        list.append(item);
      }
      details.append(
        element("summary", form.name),
        element("p", form.description),
        list,
      );
      return details;
    }),
  );
}
picker.onchange = showForms;
function language() {
  document.documentElement.lang = zh ? "zh-TW" : "en";
  document.title = zh
    ? "Helpdesk Helper · 服務工作區"
    : "Helpdesk Helper · Service workspaces";
  const selected = picker.value || "facilities";
  picker.replaceChildren(
    ...Object.entries(catalog()).map(
      ([id, template]) => new Option(template.name, id),
    ),
  );
  picker.value = selected;
  showForms();
  for (const item of document.querySelectorAll("[data-zh]"))
    item.textContent = item.dataset[zh ? "zh" : "en"];
  find("#previous").setAttribute(
    "aria-label",
    zh ? "上一張" : "Previous screen",
  );
  find("#next").setAttribute("aria-label", zh ? "下一張" : "Next screen");
  rail.setAttribute("aria-label", zh ? "產品導覽" : "Product tour");
  select(current());
}
find("#lang").onclick = () => {
  zh = !zh;
  language();
};
find("#copy").onclick = async () => {
  try {
    await navigator.clipboard.writeText(find("code").textContent);
    find("#copy").textContent = zh ? "已複製" : "Copied";
  } catch {
    const range = document.createRange();
    range.selectNodeContents(find("code"));
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    find("#copy").textContent = zh ? "請手動複製" : "Select & copy";
  }
};
language();
