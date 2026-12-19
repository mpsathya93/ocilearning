import React, { useRef, useEffect } from "react";
import { X } from "lucide-react";
const prefix = location.pathname.startsWith("/folio/") ? "/folio" : "";
export const publicPath = (path) => prefix + path;
export const routePath = () => location.pathname.slice(prefix.length);
export async function api(path, method = "GET", data, rev) {
  const res = await fetch(publicPath("/api/v1/" + path), {
    method,
    credentials: "same-origin",
    headers: {
      "X-Folio": "1",
      "Content-Type": "application/json",
      ...(rev ? { "If-Match": rev } : {}),
    },
    body: JSON.stringify(data),
    signal: AbortSignal.timeout(15000),
  });
  const json = await res.json();
  if (!res.ok) {
    if (res.status === 401 && path !== "login")
      window.dispatchEvent(new Event("signedout"));
    const messages = {
      invalid_login: "Email or password incorrect.",
      account_rejected:
        "Your request was declined. Contact your administrator.",
      account_suspended:
        "Your account is suspended. Contact your administrator.",
      invalid_reset:
        "This reset link is invalid or has expired. Request another link.",
      reviewed_already:
        "This account has already changed. Close this dialog and refresh.",
      no_reset_request:
        "This request has already been handled. Refresh the list.",
      try_later: "Too many requests. Try again in a minute.",
      stale_revision:
        "This page changed in another tab. Reload before trying again.",
      not_found: "This page is unavailable.",
      invalid_input: "Check the value and try again.",
      duplicate_name: "That name is already in use.",
      row_must_stay_under_database:
        "Database rows must stay under their original page.",
      page_depth_or_cycle:
        "That move would create a cycle or exceed 20 levels.",
    };
    throw Object.assign(
      Error(
        messages[json.code] ||
          json.code?.replaceAll("_", " ") ||
          "Request failed",
      ),
      { status: res.status, ...json },
    );
  }
  return json;
}
export function Modal({ title, close, children }) {
  const ref = useRef();
  useEffect(() => {
    const d = ref.current;
    d.showModal();
    d.querySelector("input,textarea")?.focus();
    return () => d.close();
  }, []);
  return (
    <dialog
      ref={ref}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <section>
        <header>
          <h3>{title}</h3>
          <button aria-label="Close" onClick={close}>
            <X />
          </button>
        </header>
        {children}
      </section>
    </dialog>
  );
}
export function Form({ children, submit, label = "Save" }) {
  const [error, err] = React.useState(""),
    [busy, set] = React.useState(false);
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        set(true);
        err("");
        try {
          await submit(Object.fromEntries(new FormData(e.currentTarget)));
        } catch (e) {
          err(e.message);
        } finally {
          set(false);
        }
      }}
    >
      {children}
      {error && <p role="alert">{error}</p>}
      <button className="primary" disabled={busy}>
        {busy ? "Working…" : label}
      </button>
    </form>
  );
}
export function Text({ label, value = "", name = "name", ...props }) {
  return (
    <label>
      {label}
      <input required name={name} defaultValue={value} {...props} />
    </label>
  );
}
export const pageUrl = (p) => "/p/" + p;
export const dbUrl = (c, v) => "/db/" + c + (v ? "?view=" + v : "");
export const display = (s) => s || "Untitled";
