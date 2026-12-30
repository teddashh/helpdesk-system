import type { Pool, PoolClient } from "pg";

type Article = { id: number; title: string; body: string; version: number };
type Source = Omit<Article, "body"> & {
  snippet: string;
  start: number;
  end: number;
  line: number;
};
export type Suggestion = {
  answer: string;
  mode: "article" | "unmatched" | "offline" | "limit" | "generated";
  sources: Source[];
  intent: "incident" | "request" | "question";
  reason:
    | "supported"
    | "no_evidence"
    | "weak_evidence"
    | "human_requested"
    | "sensitive"
    | "provider_declined"
    | "unsafe_output";
  handoff: boolean;
};

const stop = new Set(
  "for from the and this help with can how please what want need have are not you it my cannot could why does issue when after has into was just to do an on about of is in me at will would your that then also next any get where be am as keeps keep unable fails failed failing fail working work problem error broken errors problems general something there some should using now available trouble new still fix would like 我想 請問 如何 什麼 怎麼 不能 無法 可以 問題 幫忙 需要 一下 錯誤 故障 失敗 請幫我 我的".split(
    " ",
  ),
);
const han = /\p{Script=Han}/u;
// Shared dimensions for common service-desk vocabulary. Unlisted words and
// identifiers keep their own dimension, including overlapping Han pairs.
const groups = [
  ["printer", "printing", "print", "printers", "列印", "印表機", "打印"],
  ["password", "passwords", "密碼"],
  ["wifi", "wireless", "無線"],
  ["network", "網路", "網絡"],
  ["login", "signin", "登入", "登錄"],
  ["email", "mail", "mailbox", "郵件", "信箱"],
  ["laptop", "notebook", "筆電", "筆記型電腦"],
  ["screen", "display", "monitor", "螢幕", "顯示器"],
  ["setup", "configure", "configuration", "設定"],
  ["reset", "重設", "重置"],
  ["connection", "connect", "connecting", "reconnecting", "連線", "連接"],
  ["access", "permission", "permissions", "權限"],
  ["invoice", "invoices", "發票"],
  ["price", "pricing", "fee", "fees", "cost", "costs", "費用", "價格", "收費"],
  ["deadline", "deadlines", "期限", "截止"],
  ["schedule", "hours", "時間表", "營業時間"],
  ["refund", "refunds", "退款"],
  ["delivery", "shipping", "配送", "運送"],
  ["leave", "vacation", "休假", "請假"],
  ["mfa", "2fa", "多因素驗證", "雙重驗證"],
  ["vpn", "虛擬私人網路"],
];
const aliases = new Map(groups.flatMap((g) => g.map((w) => [w, g] as const)));
const canonical = (word: string) => aliases.get(word)?.[0] ?? word;
const hanWords = [...aliases.keys()]
  .filter((w) => han.test(w))
  .sort((a, b) => b.length - a.length);
const hanSplitter = new RegExp(
  "(" +
    hanWords.join("|") +
    "|請問|請幫我|我想|如何|怎麼|什麼|無法|不能|需要|可以|問題|幫忙|一下|錯誤|故障|失敗|請|的|我的|嗎)",
  "gu",
);
function normalized(input: string) {
  return input
    .normalize("NFKC")
    .toLowerCase()
    .replace(/wi-fi/g, "wifi")
    .replace(/\b(sign|log)[ -]in\b/g, "login")
    .replace(/\bset[ -]up\b/g, "setup");
}
function tokens(input: string) {
  return normalizedTokens(normalized(input));
}
function normalizedTokens(input: string) {
  const words: string[] = [];
  for (const word of input.match(
    /[\p{Script=Han}]+|[\p{Script=Latin}\p{N}]{2,}/gu,
  ) ?? []) {
    if (han.test(word)) {
      for (const part of word.split(hanSplitter)) {
        if (aliases.has(part)) words.push(part);
        else if (!stop.has(part)) {
          const chars = Array.from(part);
          for (let i = 1; i < chars.length; i++)
            words.push(chars[i - 1] + chars[i]);
        }
      }
    } else if (word.length <= 50) words.push(word);
  }
  return words.filter((w) => !stop.has(w));
}

type Vector = Map<string, number>;
function vector(words: string[]) {
  const v: Vector = new Map();
  for (const word of words) {
    const key = canonical(word);
    v.set(key, (v.get(key) ?? 0) + 1);
  }
  return v;
}

// Use a desk-local, request-local IDF corpus. Scores from other desks or
// private drafts cannot influence ordering, even when article IDs coincide.
function cosineRank(query: Vector, documents: Vector[]) {
  const frequency: Vector = new Map();
  for (const doc of documents)
    for (const key of doc.keys())
      frequency.set(key, (frequency.get(key) ?? 0) + 1);
  const normalize = (v: Vector) => {
    let norm = 0;
    const result: Vector = new Map();
    for (const [key, tf] of v) {
      const idf =
        1 + Math.log((1 + documents.length) / (1 + (frequency.get(key) ?? 0)));
      const weight = (1 + Math.log(tf)) * idf;
      norm += weight ** 2;
      result.set(key, weight);
    }
    for (const [key, w] of result) result.set(key, w / Math.sqrt(norm));
    return result;
  };
  const q = normalize(query);
  return documents.map((doc) => {
    const d = normalize(doc);
    let dot = 0;
    for (const [key, w] of q) dot += w * (d.get(key) ?? 0);
    return dot;
  });
}

// Select overlapping excerpts without losing the original UTF-16 offsets.
function excerpt(article: Article, query: Vector): Source {
  const { body, title, id, version } = article;
  let start = 0,
    best = 0;
  if (body.length > 2200) {
    // A token or one of its aliases must be present in the normalized text.
    // Skip expensive tokenization when this upper bound cannot beat the
    // earliest winning window, preserving ties and raw citation offsets.
    const terms = [...query].map(([key, count]) => ({
      forms: aliases.get(key) ?? [key],
      count,
    }));
    const maximum = terms.reduce((sum, term) => sum + term.count, 0);
    for (let i = 0; i < body.length && best < maximum; i += 750) {
      const window = normalized(body.slice(i, i + 1500));
      let upper = 0;
      for (const { forms, count } of terms)
        if (forms.some((form) => window.includes(form))) upper += count;
      if (upper <= best) continue;
      const found = vector(normalizedTokens(window));
      let score = 0;
      for (const [key, count] of query) if (found.has(key)) score += count;
      if (score > best) {
        best = score;
        start = i;
      }
    }
    const lineStart = body.lastIndexOf("\n", start - 1) + 1;
    if (start && lineStart >= start - 300) start = lineStart;
    if (start && /[\uDC00-\uDFFF]/.test(body[start])) start--;
  }
  let end = Math.min(start + 2200, body.length);
  if (end < body.length) {
    const stop = body.lastIndexOf("\n", end - 1);
    if (stop > start + 1850) end = stop;
    if (/[\uDC00-\uDFFF]/.test(body[end])) end--;
  }
  return {
    id,
    title,
    version,
    start,
    end,
    line: body.slice(0, start).split("\n").length,
    snippet: body.slice(start, end),
  };
}

function classify(question: string): Suggestion["intent"] {
  if (
    /\b(?:fail\w*|error\w*|broken|offline|down|outage|cannot|can['’]t|unable|not working|crash\w*|stolen|locked out)\b|故障|錯誤|異常|無法|不能|中斷|當機|失竊/i.test(
      question,
    )
  )
    return "incident";
  if (
    /\b(?:request|need|want|grant|install|order|reset|replace|refund|cancel|apply|provision)\b|申請|需要|安裝|重設|退款|取消|更換/i.test(
      question,
    )
  )
    return "request";
  return "question";
}
export function sensitive(text: string) {
  return /\b(?:phishing|ransomware|compromised|data breach|hacked|stolen|fraud)\b|\bbearer\s+\S+|\bsk-[a-z0-9_-]{16,}|(?:password|passcode|api[ _-]?key|secret|token|otp|verification code|密碼|驗證碼)\s*(?:[:=：]|is\b|是)\s*\S+|釣魚|外洩|遭竊|被盜|詐騙|勒索軟體/i.test(
    text,
  );
}
const human =
  /\b(?:human(?! resources)|live agent|real person|support agent|speak to (?:an? )?agent|talk to (?:an? )?agent|escalate)\b|真人|人工客服|轉人工|轉客服/i;
const generic = new Set([
  "setup",
  "access",
  "connection",
  "account",
  "service",
  "support",
  "system",
  "use",
  "update",
  "change",
  "reset",
  "install",
  "request",
  "device",
  "code",
  "status",
  "帳號",
  "系統",
  "服務",
  "使用",
  "申請",
  "更新",
  "裝置",
]);

// Fuse independent exact-token and sparse cosine rankings. Absence from
// either result set contributes zero. Rank alone never authorizes an answer.
export function reciprocalRankFusion(...lists: number[][]) {
  const scores = new Map<number, number>();
  for (const list of lists)
    list.forEach((id, index) =>
      scores.set(id, (scores.get(id) ?? 0) + 1 / (60 + index + 1)),
    );
  return [...scores.keys()].sort((a, b) => scores.get(b)! - scores.get(a)!);
}

export async function retrieve(
  db: Pool | PoolClient,
  question: string,
  audience: "external" | "staff",
  context: string[] = [],
): Promise<Suggestion> {
  const intent = classify(question);
  const decline = (reason: Suggestion["reason"]): Suggestion => ({
    intent,
    reason,
    mode: "unmatched",
    handoff: true,
    answer: "",
    sources: [],
  });
  if (sensitive(question)) return decline("sensitive");
  if (human.test(question)) return decline("human_requested");
  const keys = [...new Set(tokens(question))].slice(0, 24);
  const prior = [...new Set(tokens(context.join(" ")))].slice(0, 12);
  const words = [...new Set([...keys, ...prior])];
  if (!words.length) return decline("no_evidence");
  const expanded = [...new Set(words.flatMap((w) => aliases.get(w) ?? [w]))];
  const latin = expanded.filter((w) => !han.test(w));
  const pairs = expanded.filter((w) => han.test(w));
  // Both candidate branches respect visibility before ranking or limiting.
  // GIN prefilters by indexed lexemes or Han characters, then exact pairs
  // remove unrelated Chinese words sharing just one character. OFFSET 0
  // keeps lower(body) outside the per-key loop for long documents.
  const { rows } = await db.query<Article>(
    `select id,title,body,version from articles
    where stage='published' and not internal ${audience === "staff" ? "" : "and external"}
    and (to_tsvector('simple',title||' '||category||' '||body) @@ to_tsquery('simple',$1)
      or (article_han_chars(title||' '||body) && $2::text[]
        and exists (select from unnest($3::text[]) w where strpos(title||' '||body,w)>0)))
    order by (select sum(case when strpos(lower(title),w)>0 then 4 when strpos(normalized.content,w)>0 then 1 else 0 end)
      from (select lower(body) as content offset 0) normalized cross join unnest($4::text[]) w) desc,
      updated_at desc nulls last, id desc limit 40`,
    [
      latin.length ? latin.join(" | ") : null,
      [...new Set(pairs.join(""))],
      pairs,
      expanded,
    ],
  );
  if (!rows.length) return decline("no_evidence");
  const query = vector([...keys, ...keys, ...prior]);
  const candidates = rows.map((row) => {
    const source = excerpt(row, query);
    const title = tokens(row.title),
      body = tokens(source.snippet);
    const titleSet = new Set(title),
      bodySet = new Set(body);
    const lexical = words.reduce(
      (score, w) =>
        score +
        (keys.includes(w) ? 2 : 1) *
          (titleSet.has(w) ? 4 : bodySet.has(w) ? 1 : 0),
      0,
    );
    return {
      source,
      lexical,
      doc: vector([...title, ...title, ...title, ...body]),
    };
  });
  const cosine = cosineRank(
    query,
    candidates.map((c) => c.doc),
  );
  const rank = (scores: number[]) =>
    scores
      .map((_, i) => i)
      .filter((i) => scores[i] > 0)
      .sort((a, b) => scores[b] - scores[a]);
  const ranked = reciprocalRankFusion(
    rank(candidates.map((c) => c.lexical)),
    rank(cosine),
  );
  const focus = [
    ...new Set((keys.length ? keys : prior).map(canonical)),
  ].filter((w) => !/^\d+$/.test(w));
  const codes = [
    ...question.matchAll(
      /(?:\b(?:error|code|http)\s*|錯誤(?:代碼|碼)?\s*)[:#：-]?\s*(\d{2,})/gi,
    ),
  ].map((m) => m[1]);
  const meaningful = focus.filter((w) => !generic.has(w));
  const required = meaningful.filter(
    (w) => aliases.has(w) || (/[a-z]/.test(w) && /\d/.test(w)),
  );
  const supported = ranked.filter((i) => {
    const { doc } = candidates[i];
    // A known topic cannot explain a different incident code.
    if (
      codes.some((code) => !doc.has(code)) ||
      required.some((w) => !doc.has(w))
    )
      return false;
    if (!focus.length) return codes.length > 0;
    const hits = focus.filter((w) => doc.has(w));

    if (meaningful.length && !meaningful.some((w) => doc.has(w))) return false;
    if (!meaningful.length && hits.length < 2) return false;
    return (
      hits.length >= Math.ceil(focus.length / 2) &&
      (hits.length > 1 || focus.length === 1)
    );
  });
  if (!supported.length) return decline("weak_evidence");
  const sources = supported.slice(0, 3).map((i) => candidates[i].source);
  return {
    intent,
    reason: "supported",
    mode: "article",
    answer: sources[0].snippet,
    sources,
    handoff: false,
  };
}
