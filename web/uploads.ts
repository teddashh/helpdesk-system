import { t } from "./ui.js";

export async function attachments(entries: FormDataEntryValue[]) {
  const files = entries.filter(
    (file): file is File => file instanceof File && !!file.name,
  );
  if (!files.length) return undefined;
  if (
    files.length > 10 ||
    files.some((file) => !file.size) ||
    files.reduce((size, file) => size + file.size, 0) > 5 * 1024 ** 2
  )
    throw new Error(
      t(
        "Attach up to 10 nonempty files, 5 MiB total.",
        "最多附加 10 個非空白檔案，合計上限 5 MiB。",
      ),
    );
  return Promise.all(
    files.map(async (input) => {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(",")[1]);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(input);
      });
      return { name: input.name, base64 };
    }),
  );
}
