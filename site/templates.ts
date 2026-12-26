import { writeFile } from "node:fs/promises";
import { deskTemplates } from "../server/templates.js";

// Use only the shipped form definitions. No customer database or API is needed.
const catalog = { en: deskTemplates("en"), "zh-TW": deskTemplates("zh-TW") };
await writeFile(
  "dist/site/templates.js",
  "window.deskTemplates = " + JSON.stringify(catalog) + ";\n",
);
