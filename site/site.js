const find = (selector) => document.querySelector(selector);
let zh = false;
const steps = document.querySelectorAll("[data-key]");
const captions = {
  queue: [
    "Ticket #6 links a display problem to IT-2406.",
    "工單 #6 的螢幕問題與設備 IT-2406 相關。",
  ],
  conversation: [
    "Keep troubleshooting notes separate from public replies.",
    "將內部排查紀錄和公開回覆分開。",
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
  const src = "./" + key + "-" + (zh ? "zh-TW" : "en") + ".png";
  find("#screen").src = src;
  find("#screen").alt = find("#caption").textContent =
    captions[key][Number(zh)];
  find("#zoom").href = find("#expand").href = src;
}
for (const step of steps) step.onclick = () => select(step);
for (const item of document.querySelectorAll("[data-zh]"))
  item.dataset.en = item.textContent;
function language() {
  document.documentElement.lang = zh ? "zh-TW" : "en";
  for (const item of document.querySelectorAll("[data-zh]"))
    item.textContent = item.dataset[zh ? "zh" : "en"];
  select(find("[aria-pressed=true]"));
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
