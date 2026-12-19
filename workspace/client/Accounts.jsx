import React, { useState, useEffect } from "react";
import {
  ArrowLeft,
  Check,
  Clock3,
  Copy,
  KeyRound,
  LogOut,
  RefreshCw,
  Search,
  ShieldCheck,
  UserRound,
  Users,
  X,
} from "lucide-react";
import { publicPath, routePath, api, Text, Form, Modal } from "./common";
import "./accounts.css";

const email = (
  <Text
    label="Email"
    name="email"
    autoComplete="email"
    type="email"
    placeholder="you@example.com"
    maxLength={254}
  />
);
const newPassword = (
  <>
    <Text
      label="New password"
      name="password"
      autoComplete="new-password"
      type="password"
      minLength={12}
      maxLength={256}
      placeholder="At least 12 characters"
    />
    <Text
      label="Confirm password"
      name="confirm"
      type="password"
      autoComplete="new-password"
      minLength={12}
      maxLength={256}
    />
  </>
);
const back = (
  <a className="auth-back" href={publicPath("/login")}>
    <ArrowLeft />
    Back to sign in
  </a>
);

export function Auth({ brand, login, error }) {
  const [screen, set] = useState(routePath());
  const [secret] = useState(() => location.hash.slice(1));
  useEffect(() => {
    if (screen === "/reset-password" && location.hash)
      history.replaceState({}, "", publicPath(screen));
  }, [screen]);
  function pending() {
    history.replaceState({}, "", publicPath("/pending"));
    set("/pending");
  }
  function validate(data) {
    if (data.password !== data.confirm)
      throw Error("The passwords must match.");
  }
  let body;
  if (screen === "/signup")
    body = (
      <>
        <h1>Create an account</h1>
        <p>
          An administrator will review your request before you can open your
          workspace.
        </p>
        <Form
          key="register"
          label="Request access"
          submit={async (data) => {
            validate(data);
            const { email, name, password } = data;
            await api("signup", "POST", { name, email, password });
            pending();
          }}
        >
          <Text label="Full name" autoComplete="name" maxLength={160} />
          {email}
          {newPassword}
        </Form>
        {back}
      </>
    );
  else if (screen === "/pending")
    body = (
      <>
        <div className="auth-icon">
          <Clock3 />
        </div>
        <h1>Pending approval</h1>
        <p>
          New accounts need administrator approval. Sign in again to check your
          status. If you already have an account, your password is unchanged.
        </p>
        <a className="primary" href={publicPath("/login")}>
          Go to sign in
        </a>
      </>
    );
  else if (screen === "/forgot-password")
    body = (
      <>
        <h1>Forgot password?</h1>
        <p>
          Request a reset from your Folio administrator. They’ll verify your
          identity and give you a private link.
        </p>
        <Form
          key="request"
          label="Request password reset"
          submit={async (data) => {
            await api("forgot-password", "POST", data);
            set("requested");
          }}
        >
          {email}
        </Form>
        {back}
      </>
    );
  else if (screen === "requested")
    body = (
      <>
        <h1>Request received</h1>
        <p>
          If the account is active, contact your administrator for the reset
          link. It expires 20 minutes after they create it.
        </p>
        {back}
      </>
    );
  else if (screen === "/reset-password")
    body = (
      <>
        <h1>Reset password</h1>
        <p>
          Choose a new password for Folio. This will sign you out on all
          devices.
        </p>
        {secret ? (
          <Form
            key="reset"
            label="Save new password"
            submit={async (data) => {
              validate(data);
              await api("reset-password", "POST", {
                secret,
                password: data.password,
              });
              set("changed");
            }}
          >
            {newPassword}
          </Form>
        ) : (
          <p role="alert">Open the full reset link from your administrator.</p>
        )}
        {back}
      </>
    );
  else if (screen === "changed")
    body = (
      <>
        <h1>Password updated</h1>
        <p>Sign in with your new password.</p>
        {back}
      </>
    );
  else
    body = (
      <>
        <h1>Welcome back</h1>
        <p>Sign in to your workspace.</p>
        <Form
          label="Sign in"
          submit={async (data) => {
            try {
              await login(data);
            } catch (e) {
              if (e.code === "account_pending") pending();
              else throw e;
            }
          }}
        >
          {email}
          <Text
            label="Password"
            type="password"
            name="password"
            autoComplete="current-password"
            maxLength={256}
          />
          <a className="forgot" href={publicPath("/forgot-password")}>
            Forgot password?
          </a>
        </Form>
        <div className="join">
          New to Folio? <a href={publicPath("/signup")}>Create an account</a>
        </div>
      </>
    );
  return (
    <div className="login">
      <section>
        {brand}
        {error && <p role="alert">{error}</p>}
        {body}
      </section>
    </div>
  );
}
const names = {
  pending: "Pending",
  approved: "Active",
  rejected: "Rejected",
  suspended: "Suspended",
};
const actions = {
  approve: "Approve",
  reject: "Reject",
  suspend: "Suspend",
  reactivate: "Reactivate",
  reset: "Create reset link",
};
const reasons = {
  approve:
    "Confirm you have verified this person’s identity. They will get a new private workspace.",
  reject:
    "This request will be closed. The applicant will see that access was declined when signing in.",
  suspend:
    "All sessions will lose access. Documents and workspace memberships will be kept.",
  reactivate: "They can sign in again with their existing password.",
  reset:
    "Verify the account owner’s identity first. Anyone with the link can set a new password. A new link invalidates any previous one.",
};
export function Admin({ brand, logout }) {
  const pending = routePath() === "/admin/approvals";
  const [people, list] = useState(null),
    [filter, set] = useState("all"),
    [query, search] = useState(""),
    [error, fail] = useState(""),
    [modal, show] = useState(null),
    [notice, notify] = useState(""),
    [copied, copy] = useState(false);
  async function refresh() {
    fail("");
    try {
      list(await api("admin/users"));
    } catch (e) {
      fail(e.message);
    }
  }
  useEffect(() => {
    refresh();
  }, []);
  const users = people || [],
    queue = users.filter((u) => u.state === "pending" || u.resetRequestedAt);
  const rows = (pending ? queue : users).filter(
    (u) =>
      (filter === "all" || u.state === filter) &&
      (u.name + " " + u.email).toLowerCase().includes(query.toLowerCase()),
  );
  function review(u, action) {
    return (
      <button
        className={action === "approve" ? "primary" : "outline"}
        onClick={() => {
          notify("");
          copy(false);
          show({ u, action });
        }}
      >
        {action === "approve" ? (
          <Check />
        ) : action === "reject" ? (
          <X />
        ) : action === "reset" ? (
          <KeyRound />
        ) : null}
        {actions[action]}
      </button>
    );
  }
  async function submit() {
    const { u, action } = modal;
    const data = await api("admin/users/" + u.id + "/" + action, "POST", {});
    if (data.path) show({ u, link: location.origin + publicPath(data.path) });
    else {
      show(null);
      notify(u.email + " · " + names[data.state]);
    }
    await refresh();
  }
  return (
    <div className="admin">
      <header>
        {brand}
        <span>Administration</span>
        <a href={publicPath("/")}>
          <ArrowLeft />
          Workspace
        </a>
        <button onClick={logout}>
          <LogOut />
          Sign out
        </button>
      </header>
      <article>
        <div className="admin-title">
          <div>
            <h1>{pending ? "Approvals" : "Users"}</h1>
            <p>
              {pending
                ? "Review access requests and verify account recovery requests."
                : "Manage access to Folio across personal workspaces."}
            </p>
          </div>
          <button className="outline" onClick={refresh}>
            <RefreshCw />
            Refresh
          </button>
        </div>
        <nav>
          <a
            href={publicPath("/admin/approvals")}
            aria-current={pending ? "page" : undefined}
          >
            <ShieldCheck />
            Approvals <b>{queue.length}</b>
          </a>
          <a
            href={publicPath("/admin/users")}
            aria-current={!pending ? "page" : undefined}
          >
            <Users />
            Users <b>{users.length}</b>
          </a>
        </nav>
        <div className="admin-find">
          <label>
            <Search />
            <input
              type="search"
              aria-label="Search accounts"
              placeholder="Find by name or email"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
          </label>
          {!pending && (
            <select
              value={filter}
              onChange={(e) => set(e.target.value)}
              aria-label="Account status"
            >
              <option value="all">All statuses</option>
              {Object.entries(names).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          )}
        </div>
        {notice && <p role="status">{notice}</p>}
        {error ? (
          <p role="alert">{error}</p>
        ) : !people ? (
          <p>Loading accounts…</p>
        ) : !rows.length ? (
          <div className="no-users">
            <UserRound />
            <h3>
              {query || filter !== "all"
                ? "No matching accounts"
                : "No requests waiting"}
            </h3>
          </div>
        ) : (
          <div className="people">
            {rows.map((u) => (
              <div className="person" key={u.id}>
                <div className="identity">
                  <span>{u.name.slice(0, 1).toUpperCase()}</span>
                  <div>
                    <strong>{u.name}</strong>
                    <small>{u.email}</small>
                  </div>
                </div>
                <div>
                  <span className={"badge " + u.state}>
                    {u.resetRequestedAt ? "Password reset" : names[u.state]}
                  </span>
                  <small>
                    {new Date(
                      u.resetRequestedAt || u.createdAt,
                    ).toLocaleDateString(undefined, {
                      year: "numeric",
                      month: "short",
                      day: "numeric",
                    })}
                  </small>
                </div>
                <div className="wrap">
                  {u.isAdmin ? (
                    <small>
                      <ShieldCheck />
                      Administrator
                    </small>
                  ) : u.state === "pending" ? (
                    <>
                      {review(u, "reject")}
                      {review(u, "approve")}
                    </>
                  ) : u.state === "approved" ? (
                    <>
                      {u.resetRequestedAt && review(u, "reset")}
                      {!pending && review(u, "suspend")}
                    </>
                  ) : u.state === "suspended" ? (
                    review(u, "reactivate")
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        )}
      </article>
      {modal && (
        <Modal
          key={modal.link || modal.action}
          title={
            modal.link ? "Private reset link" : actions[modal.action] + "?"
          }
          close={() => show(null)}
        >
          <strong>{modal.u.email}</strong>
          {modal.link ? (
            <>
              <p>
                Share privately with the verified owner. This link works once
                for 20 minutes and will disappear when you close this window.
              </p>
              <input
                readOnly
                aria-label="Private reset link"
                onFocus={(e) => e.target.select()}
                value={modal.link}
              />
              <button
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(modal.link);
                    copy(true);
                  } catch {
                    copy("manual");
                  }
                }}
              >
                <Copy />
                {copied === "manual"
                  ? "Select and copy the link above"
                  : copied
                    ? "Copied"
                    : "Copy link"}
              </button>
            </>
          ) : (
            <Form
              label={
                modal.action === "reset"
                  ? "Generate private link"
                  : actions[modal.action] + " account"
              }
              submit={submit}
            >
              <p>{reasons[modal.action]}</p>
            </Form>
          )}
        </Modal>
      )}
    </div>
  );
}
