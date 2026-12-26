import { deskApi } from "./scope.js";
import { useState } from "react";
import type { Asset } from "./models.js";
import { api, Dialog, Empty, date, Form, t, useData } from "./ui.js";
type Attachment = {
  id: number;
  name: string;
  size: number;
  uploaded_at: string;
  author: string;
};
export function AssetFiles({ asset }: { asset: Asset }) {
  const path = "assets/" + asset.id + "/files";
  const { value, notice } = useData<Attachment[]>(path);
  const [deleting, set] = useState<Attachment | null>(null);
  return (
    <section className="panel">
      <div className="bar">
        <h2>
          {t("Files", "附件")} ({value?.length ?? 0})
        </h2>
      </div>
      <Form
        className="toolbar"
        onSave={async (data, form) => {
          const file = data.get("document");
          if (!(file instanceof File) || !file.size || file.size > 5242880)
            throw new Error(
              t(
                "Choose a nonempty file up to 5 MiB.",
                "請選擇 5 MiB 以內且非空白的檔案。",
              ),
            );
          const base64 = await new Promise<string>((resolve, reject) => {
            const loader = new FileReader();
            loader.onload = () => resolve(String(loader.result).split(",")[1]);
            loader.onerror = () => reject(loader.error);
            loader.readAsDataURL(file);
          });
          await api(path, "POST", {
            version: asset.version,
            name: file.name,
            base64,
          });
          form.reset();
        }}
      >
        <label>
          {t("Staff only · 5 MiB", "僅限管理人員 · 5 MiB")}
          <input type="file" name="document" required />
        </label>
        <button className="primary">{t("Upload", "上傳")}</button>
      </Form>
      {notice}
      {value?.length === 0 && (
        <Empty>{t("No documents uploaded.", "尚無附件。")}</Empty>
      )}
      {value?.map((file) => (
        <div className="list-item" key={file.id}>
          <div>
            <a href={deskApi(path + "/" + file.id)} download>
              {file.name}
            </a>
            <small>
              {" "}
              · {Math.ceil(file.size / 1024)} KiB · {file.author} ·{" "}
              {date(file.uploaded_at)}
            </small>
          </div>
          <button className="danger" onClick={() => set(file)}>
            {t("Remove", "移除")}
          </button>
        </div>
      ))}
      {deleting && (
        <Dialog
          title={t("Permanently remove document?", "永久移除該附件？")}
          close={() => set(null)}
        >
          <p>{deleting.name}</p>
          <Form
            onSave={async () => {
              await api(path + "/" + deleting.id + "/remove", "POST", {
                version: asset.version,
              });
              set(null);
            }}
          >
            <button className="danger">{t("Delete file", "刪除附件")}</button>
          </Form>
        </Dialog>
      )}
    </section>
  );
}
