export function publicSupport(id: number) {
  return (
    id > 1 &&
    (process.env.PUBLIC_SUPPORT_DESKS || "")
      .split(",")
      .some((value) => value.trim() === String(id))
  );
}

export function portalOrigin() {
  const raw = process.env.PUBLIC_URL;
  if (!raw || !process.env.SMTP_HOST || !URL.canParse(raw)) return;
  const u = new URL(raw);
  if (
    u.origin !== raw ||
    !(
      u.protocol === "https:" ||
      (u.protocol === "http:" &&
        ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname))
    )
  )
    return;
  return u.origin;
}
