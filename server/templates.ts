type Field = {
  title: string;
  kind: "text" | "textarea" | "date" | "select" | "email";
  required: boolean;
  choices: string[];
};
type Form = { name: string; description: string; fields: Field[] };

export function deskTemplates(locale: "en" | "zh-TW") {
  const text = (en: string, zh: string) => (locale === "zh-TW" ? zh : en);
  const field = (
    title: string,
    kind: Field["kind"] = "text",
    required = true,
  ): Field => ({ title, kind, required, choices: [] });
  const select = (title: string, ...choices: string[]): Field => ({
    title,
    kind: "select",
    required: true,
    choices,
  });
  const byDate = field(text("Needed by", "需求日期"), "date");
  const site = field(text("Site, building and room", "廠區、建築及房號"));
  const contact = field(text("On-site contact", "現場聯絡人"));
  const impact = select(
    text("Who is affected?", "影響範圍"),
    text("Just me", "個人"),
    text("One team", "單一團隊"),
    text("Multiple teams", "多個團隊"),
    text("Entire site", "全廠區"),
  );
  const description = field(text("What happened?", "問題說明"), "textarea");
  const reference = field(
    text("Reference number, if known", "參考編號（如有）"),
    "text",
    false,
  );
  const area = (
    name: string,
    prefix: string,
    inventory: boolean,
    ...forms: Form[]
  ) => ({
    name,
    prefix,
    inventory,
    knowledge: true,
    categories: forms.map((f) => f.name),
    forms,
  });
  const form = (
    name: string,
    description: string,
    ...fields: Field[]
  ): Form => ({ name, description, fields });
  return {
    it: area(
      text("IT support", "資訊服務"),
      "IT",
      true,
      form(
        text("Report a technical issue", "資訊故障報修"),
        text(
          "Describe the error and what you were trying to do. Leave out passwords and access codes.",
          "說明原本的操作與錯誤訊息。請勿提供密碼或驗證碼。",
        ),
        select(
          text("Affected service", "受影響的服務"),
          text("Device", "裝置"),
          text("Network", "網路"),
          text("Application", "應用程式"),
          text("Account", "帳號"),
        ),
        impact,
        description,
        field(text("Error code", "錯誤代碼"), "text", false),
      ),
      form(
        text("Request access", "申請系統權限"),
        text(
          "Identify the resource, required permissions and the owner who can confirm the request.",
          "提供資源名稱、所需權限及可確認需求的負責人。",
        ),
        field(text("Resource and access level", "資源及權限層級")),
        field(text("Business reason", "業務需求"), "textarea"),
        field(text("Resource owner email", "資源負責人信箱"), "email"),
        byDate,
      ),
    ),
    facilities: area(
      text("Facilities", "總務服務"),
      "FM",
      false,
      form(
        text("Request a building repair", "建物及設施報修"),
        text(
          "Tell the technician where to go and when the area is accessible. For immediate hazards, use your site's emergency channel.",
          "請提供維修位置和可進入時間。緊急危險請走廠區緊急通報管道。",
        ),
        site,
        select(
          text("Repair type", "維修項目"),
          text("Heating or cooling", "空調"),
          text("Lighting", "照明"),
          text("Water or plumbing", "水管及給排水"),
          text("Door or furniture", "門窗或家具"),
          text("Other", "其他"),
        ),
        description,
        impact,
        field(text("Access window", "可進入時段")),
        contact,
      ),
      form(
        text("Cleaning or room setup", "清潔及場地布置"),
        text(
          "Describe the room layout, cleaning needs or equipment to move.",
          "說明場地配置、清潔需求或要搬動的設備。",
        ),
        site,
        byDate,
        field(text("Time window", "作業時段")),
        field(text("Requested work", "作業內容"), "textarea"),
        contact,
      ),
    ),
    hr: area(
      text("Human resources", "人力資源"),
      "HR",
      false,
      form(
        text("Payroll or benefits question", "薪資及福利諮詢"),
        text(
          "Ask for follow-up without including account numbers, tax IDs, salary amounts or medical records.",
          "請留下諮詢項目和聯絡方式。請勿填入金融帳號、稅籍號碼、薪資金額或病歷。",
        ),
        select(
          text("Topic", "主題"),
          text("Pay statement", "薪資單"),
          text("Benefits", "福利"),
          text("Time off", "休假"),
          text("Other", "其他"),
        ),
        field(text("Brief question", "簡述問題"), "textarea"),
        field(text("Preferred contact time", "方便聯絡時段"), "text", false),
      ),
      form(
        text("Employment verification", "申請在職證明"),
        text(
          "Choose a document language and delivery preference for HR to review.",
          "請選擇文件語言及領取方式，交由人資確認。",
        ),
        field(text("Document language", "文件語言")),
        select(
          text("Delivery", "領取方式"),
          text("Secure electronic copy", "安全電子檔"),
          text("Pick up in person", "本人領取"),
        ),
        byDate,
      ),
    ),
    support: area(
      text("Customer support", "客戶服務"),
      "CS",
      false,
      form(
        text("Product support", "產品支援"),
        text(
          "Describe the product, what went wrong and the result you expected. Do not include payment details.",
          "說明產品、遇到的問題及預期結果。請勿提供付款資料。",
        ),
        field(text("Product and version", "產品及版本")),
        description,
        field(text("Expected result", "預期結果"), "textarea"),
        reference,
      ),
      form(
        text("Order or return", "訂單及退換貨"),
        text(
          "Use your order reference and describe the item. Keep payment details private.",
          "提供訂單編號及商品說明，請勿提供付款資料。",
        ),
        field(text("Order number", "訂單編號")),
        select(
          text("Request", "需求"),
          text("Track shipment", "查詢物流"),
          text("Exchange", "換貨"),
          text("Return", "退貨"),
          text("Missing item", "缺件"),
        ),
        field(text("Item and details", "商品及說明"), "textarea"),
      ),
    ),
    procurement: area(
      text("Procurement", "採購服務"),
      "PO",
      false,
      form(
        text("Purchase request", "提出請購"),
        text(
          "Give purchasing the specifications and quantity needed to request quotes.",
          "提供規格與需求數量，供採購人員詢價。",
        ),
        field(text("Item and specifications", "品項及規格"), "textarea"),
        field(text("Quantity and unit", "數量及單位")),
        field(text("Cost center", "成本中心")),
        byDate,
      ),
      form(
        text("Supplier inquiry", "供應商詢問"),
        text(
          "Identify the supplier and the purchasing question to resolve.",
          "說明供應商及待處理的採購問題。",
        ),
        field(text("Supplier", "供應商")),
        reference,
        field(text("Question", "詢問內容"), "textarea"),
      ),
    ),
    finance: area(
      text("Finance", "財務服務"),
      "FIN",
      false,
      form(
        text("Expense follow-up", "費用報銷進度"),
        text(
          "Reference a submitted claim. Leave out bank and card details.",
          "查詢已提出的報銷申請。請勿提供銀行及信用卡資料。",
        ),
        field(text("Claim reference", "報銷單號")),
        field(text("Submission date", "申請日期"), "date"),
        field(text("Question", "詢問內容"), "textarea"),
      ),
      form(
        text("Invoice inquiry", "發票查詢"),
        text(
          "Provide the invoice and vendor references for the accounts team.",
          "提供發票及廠商資訊，供會計團隊查詢。",
        ),
        field(text("Invoice number", "發票號碼")),
        field(text("Vendor", "廠商")),
        select(
          text("Question about", "查詢事項"),
          text("Payment status", "付款進度"),
          text("Correction", "更正"),
          text("Duplicate charge", "重複請款"),
        ),
      ),
    ),
    maintenance: area(
      text("Maintenance", "設備維護"),
      "MNT",
      true,
      form(
        text("Equipment breakdown", "設備故障"),
        text(
          "Identify the machine and its operating state so maintenance can prioritize the repair.",
          "請提供機台和運轉狀態，供維修人員安排處理順序。",
        ),
        site,
        field(text("Equipment ID", "設備編號")),
        select(
          text("Production impact", "生產影響"),
          text("Line stopped", "停線"),
          text("Reduced capacity", "產能降低"),
          text("No disruption", "未受影響"),
        ),
        description,
        contact,
      ),
      form(
        text("Schedule maintenance", "安排預防保養"),
        text(
          "Propose a maintenance window and describe the service required.",
          "提供保養時段和作業內容。",
        ),
        site,
        field(text("Equipment ID", "設備編號")),
        field(text("Preferred date", "希望日期"), "date"),
        field(text("Downtime window", "可停機時段")),
        field(text("Service scope", "保養範圍"), "textarea"),
      ),
    ),
    legal: area(
      text("Legal", "法務服務"),
      "LEG",
      false,
      form(
        text("Contract review", "合約審閱"),
        text(
          "Identify the contract and deadline. Arrange a secure exchange for confidential documents.",
          "提供合約資訊和期限。機密文件請另安排安全交付。",
        ),
        field(text("Contract reference", "合約編號")),
        field(text("Counterparty", "合約相對人")),
        field(text("Scope of review", "審閱範圍"), "textarea"),
        byDate,
      ),
      form(
        text("Legal consultation", "法務諮詢"),
        text(
          "Give a short topic and contact window. Keep sensitive case details for the consultation.",
          "提供簡短主題及聯絡時段，敏感案情請於諮詢時說明。",
        ),
        field(text("Topic", "主題")),
        field(text("Business unit", "業務單位")),
        field(text("Contact window", "聯絡時段")),
      ),
    ),
    security: area(
      text("Security", "安全管理"),
      "SEC",
      false,
      form(
        text("Visitor access", "訪客通行"),
        text(
          "Identify the host and visit time. Do not include personal identification numbers.",
          "提供接待人及拜訪時間。請勿提供身分證件號碼。",
        ),
        site,
        field(text("Visit date", "拜訪日期"), "date"),
        field(text("Visit hours", "拜訪時段")),
        field(text("Host email", "接待人信箱"), "email"),
        field(text("Purpose", "事由")),
      ),
      form(
        text("Report a security concern", "通報安全疑慮"),
        text(
          "Use this form for non-urgent follow-up. For immediate danger, contact your site's emergency service.",
          "本表單適用於非緊急的追蹤處理。如有立即危險，請聯絡現場緊急應變單位。",
        ),
        site,
        field(text("Observed date", "發現日期"), "date"),
        description,
        field(text("Follow-up contact", "追蹤聯絡人")),
      ),
    ),
    custom: area(text("Custom service", "自訂服務"), "SR", false),
  };
}
export const templates = deskTemplates("en");
