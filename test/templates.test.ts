import { test } from "node:test";
import assert from "node:assert/strict";
import { desk } from "./desk.js";
import { deskTemplates, templates } from "../server/templates.js";

test("both languages install editable service forms and validate real submissions", async (t) => {
  const { db, call, account } = await desk(t);
  const member = await account();
  assert.deepEqual(deskTemplates("en"), templates);
  for (const locale of ["en", "zh-TW"] as const) {
    const catalog = deskTemplates(locale);
    assert.equal(new Set(Object.values(catalog).map((x) => x.prefix)).size, 10);
    assert.equal(catalog.custom.forms.length, 0);
    assert.equal(catalog.facilities.inventory, false);
    assert.equal(catalog.hr.inventory, false);
    let submissions = 0;
    for (const [key, template] of Object.entries(catalog)) {
      if (key !== "custom") assert.ok(template.forms.length >= 2);
      for (const form of template.forms) {
        assert.ok(template.categories.includes(form.name));
        const created = await call("POST", "portal/catalog", {
          ...form,
          published: true,
        });
        const answers = form.fields.map((f) =>
          f.kind === "date"
            ? "2028-04-30"
            : f.kind === "email"
              ? member.email
              : (f.choices[0] ?? "Description"),
        );
        const path = "portal/catalog/" + created.id + "/submit";
        const invalid = answers.slice();
        invalid[form.fields.findIndex((f) => f.required)] = "";
        await call(
          "POST",
          path,
          { version: created.version, answers: invalid },
          400,
          member.sid,
        );
        const { ticket_id } = await call(
          "POST",
          path,
          { version: created.version, answers },
          200,
          member.sid,
        );
        const row = await call(
          "GET",
          "tickets/" + ticket_id,
          undefined,
          200,
          member.sid,
        );
        assert.equal(row.category, form.name);
        assert.equal(row.requester_id, member.id);
        assert.ok(row.body.includes(form.fields[0].title));
        submissions++;
      }
    }
    assert.equal(
      (await db.query("select count(*)::int n from tickets")).rows[0].n,
      submissions * (locale === "en" ? 1 : 2),
    );
  }
});
