import { t, text } from "./ui.js";

export const kinds = {
  text: t("Short text", "短文"),
  textarea: t("Long text", "長文"),
  date: t("Date", "日期"),
  select: t("Dropdown", "下拉選單"),
  email: t("Email", "電子郵件"),
};
export type Field = {
  title: string;
  kind: keyof typeof kinds;
  required: boolean;
  choices: string[];
};
export type ServiceForm = {
  id: number;
  version: number;
  name: string;
  description: string;
  fields: Field[];
};

export function answers(item: ServiceForm, data: FormData) {
  return item.fields.map((_, i) => text(data, "answer" + i));
}

export function ServiceFields({ item }: { item: ServiceForm }) {
  return (
    <>
      <p>{item.description}</p>
      {item.fields.map((f, i) => {
        const common = { name: "answer" + i, required: f.required };
        return (
          <label key={i}>
            {f.title}
            {f.required ? " *" : ""}
            {f.kind === "select" ? (
              <select {...common}>
                <option value="">{t("Select…", "選擇…")}</option>
                {f.choices.map((choice) => (
                  <option key={choice}>{choice}</option>
                ))}
              </select>
            ) : f.kind === "textarea" ? (
              <textarea rows={3} {...common} maxLength={2000} />
            ) : (
              <input {...common} type={f.kind} maxLength={2000} />
            )}
          </label>
        );
      })}
    </>
  );
}
