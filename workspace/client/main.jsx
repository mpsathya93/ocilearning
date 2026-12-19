import React, { useState, useRef, useEffect } from "react";
import { createRoot } from "react-dom/client";
import {
  PanelsTopLeft,
  PanelLeft,
  Search,
  Trash2,
  Plus,
  FileText,
  Database as Db,
  LogOut,
  ChevronRight,
  ChevronDown,
  ArchiveRestore,
  ArrowUp,
  ArrowDown,
  FolderInput,
  Ellipsis,
  Layers,
  House,
  ShieldCheck,
  BookOpen,
  FilePlus,
  Table2,
} from "lucide-react";
import {
  publicPath,
  routePath,
  Modal,
  Form,
  Text,
  api,
  dbUrl,
  pageUrl,
} from "./common";
import Database from "./Database";
import Editor from "./Editor";
import "./style.css";
import { Auth, Admin } from "./Accounts";

function Brand() {
  return (
    <div className="brand">
      <span>
        <Layers />
      </span>
      Folio
    </div>
  );
}
function SearchBox({ base, go }) {
  const [term, set] = useState(""),
    [results, list] = useState(null),
    [error, fail] = useState("");
  useEffect(() => {
    let current = true;
    list(null);
    fail("");
    if (!term.trim()) return;
    const timer = setTimeout(
      () =>
        api(base + "/search?q=" + encodeURIComponent(term.trim()))
          .then((r) => current && list(r))
          .catch(() => current && fail("Search failed. Please try again.")),
      200,
    );
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [term]);
  return (
    <>
      <input
        value={term}
        onChange={(e) => set(e.target.value)}
        placeholder="Search pages and notes…"
      />
      {error}
      {results?.short && <p>Short searches match titles only.</p>}
      {results && !results.items.length && <p>No matches</p>}
      {results?.items.map((r) => (
        <button className="hit" key={r.id} onClick={() => go(pageUrl(r.id))}>
          {r.path.map((p) => p.title).join(" / ")}
          <small>{r.snippet}</small>
        </button>
      ))}
      {results?.next && (
        <button
          onClick={async () => {
            const more = await api(
              base +
                "/search?q=" +
                encodeURIComponent(term.trim()) +
                "&cursor=" +
                results.next,
            );
            list({ ...more, items: results.items.concat(more.items) });
          }}
        >
          More results
        </button>
      )}
    </>
  );
}
function Workspace({ session, logout }) {
  const w = session.workspaces[0],
    base = "workspaces/" + w.id;
  const [pages, list] = useState([]),
    [dbs, databases] = useState([]),
    [active, set] = useState(null),
    [expanded, expand] = useState({}),
    [modal, open] = useState(),
    [drawer, toggle] = useState(false),
    [error, fail] = useState("");
  const guard = useRef(),
    seq = useRef(0),
    current = useRef(routePath() + location.search);
  const close = () => open(null),
    show = (title, content) => open({ title, content });
  async function refresh() {
    const [p, d] = await Promise.all([
      api(base + "/pages"),
      session.projects ? api(base + "/collections") : [],
    ]);
    list(p);
    databases(d);
    return { p, d };
  }
  async function go(url, pop = false) {
    if (guard.current && !(await guard.current())) {
      if (pop) history.pushState({}, "", publicPath(current.current));
      return;
    }
    const generation = ++seq.current;
    if (generation > 1) {
      close();
      toggle(false);
    }
    fail("");
    try {
      const { p, d } = await refresh();
      if (!url)
        url = d.length ? dbUrl(d[0].id) : p.length ? pageUrl(p[0].id) : "/";
      const [_, type, key] = url.split("?")[0].split("/");
      const item =
        type === "p"
          ? await api("pages/" + key)
          : type === "db"
            ? await api("collections/" + key)
            : null;
      if (generation !== seq.current) return;
      const branch = {};
      let parent = item?.hostId || item?.parentId;
      while (parent) {
        branch[parent] = true;
        parent = p.find((x) => x.id === parent)?.parentId;
      }
      expand((a) => ({ ...a, ...branch }));
      set({ item, type, generation });
      current.current = url;
      if (!pop) history.pushState({}, "", publicPath(url));
      else history.replaceState({}, "", publicPath(url));
      document.title = (item?.name || item?.title || "Home") + " · Folio";
      document.querySelector("main")?.scrollTo(0, 0);
    } catch (e) {
      fail(e.message);
      set({});
    }
  }
  useEffect(() => {
    go(/^\/(p|db)\//.test(routePath()) ? current.current : null, true);
    const pop = () => go(routePath() + location.search, true);
    const shortcut = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        search();
      }
    };
    addEventListener("popstate", pop);
    addEventListener("keydown", shortcut);
    const errors = (e) => fail(e.reason?.message || "Request failed");
    addEventListener("unhandledrejection", errors);
    return () => {
      removeEventListener("popstate", pop);
      removeEventListener("keydown", shortcut);
      removeEventListener("unhandledrejection", errors);
    };
  }, []);
  function search() {
    show("Search", <SearchBox base={base} go={go} />);
  }
  function addPage(parentId = null) {
    show(
      "New page",
      <Form
        label="Create page"
        submit={async ({ name }) => {
          if (guard.current && !(await guard.current())) return close();
          const p = await api(base + "/pages", "POST", {
            title: name,
            parentId,
          });
          await go(pageUrl(p.id));
        }}
      >
        <Text
          label="Page title"
          maxLength={500}
          placeholder="Untitled"
          required={false}
        />
      </Form>,
    );
  }
  function addDb(host) {
    show(
      "New database",
      <Form
        label="Create database"
        submit={async ({ name, template, parent }) => {
          if (guard.current && !(await guard.current())) return close();
          const page = parent
            ? await api("pages/" + parent)
            : await api(base + "/pages", "POST", { title: name });
          const c = await api(
            "pages/" + page.id + "/collections",
            "POST",
            { name, template },
            page.revision,
          );
          await go(dbUrl(c.id));
        }}
      >
        <Text label="Database name" value="Projects" maxLength={150} />
        <label>
          Location
          <select name="parent" defaultValue={host?.id || ""}>
            <option value="">New top-level page</option>
            {pages
              .filter((p) => p.rights >= 3)
              .map((p) => (
                <option value={p.id} key={p.id}>
                  {p.title}
                </option>
              ))}
          </select>
        </label>
        <label>
          Start with
          <select name="template">
            <option value="projects">Projects · Table and board</option>
            <option value="empty">Blank table</option>
          </select>
        </label>
        <small>
          Projects includes Status, Budget, Due and Parts. Each row opens as its
          own page.
        </small>
      </Form>,
    );
  }
  async function trash() {
    const deleted = await api(base + "/trash");
    show(
      "Trash",
      deleted.length ? (
        deleted.map((p) => (
          <button
            key={p.id}
            onClick={async () => {
              await api("pages/" + p.id + "/restore", "POST", {});
              go(pageUrl(p.id));
            }}
          >
            <ArchiveRestore />
            Restore {p.title}
          </button>
        ))
      ) : (
        <p>Trash is empty.</p>
      ),
    );
  }
  const page = active?.type === "p" ? active.item : null,
    db = active?.type === "db" ? active.item : null;
  async function actions() {
    const rev = await guard.current?.();
    if (!rev) return;
    const siblings = pages.filter((p) => p.parentId === page.parentId),
      idx = siblings.findIndex((p) => p.id === page.id);
    async function move(parentId, beforeId) {
      await api("pages/" + page.id + "/move", "POST", {
        revision: rev,
        parentId,
        beforeId,
      });
      go(pageUrl(page.id));
    }
    show(
      "Page actions",
      <div className="choices">
        <button
          disabled={idx <= 0}
          onClick={() => move(page.parentId, siblings[idx - 1].id)}
        >
          <ArrowUp />
          Move up
        </button>
        <button
          disabled={idx === siblings.length - 1}
          onClick={() => move(page.parentId, siblings[idx + 2]?.id)}
        >
          <ArrowDown />
          Move down
        </button>
        {!page.row && (
          <button
            onClick={() =>
              show(
                "Move to",
                <div className="choices">
                  <button onClick={() => move(null)}>Workspace root</button>
                  {pages
                    .filter((p) => p.id !== page.id && p.rights >= 3)
                    .map((p) => (
                      <button key={p.id} onClick={() => move(p.id)}>
                        {p.title}
                      </button>
                    ))}
                </div>,
              )
            }
          >
            <FolderInput />
            Move to
          </button>
        )}
        <button
          onClick={async () => {
            await api("pages/" + page.id + "/trash", "POST", {});
            go("/");
          }}
        >
          <Trash2 />
          Move to trash
        </button>
      </div>,
    );
  }
  function tree(parent = null) {
    return pages
      .filter((p) => p.parentId === parent)
      .map((p) => {
        const has = pages.some((c) => c.parentId === p.id);
        return (
          <div className="branch" key={p.id}>
            <div className={"item " + (page?.id === p.id ? "active" : "")}>
              <button
                disabled={!has}
                aria-label={"Expand " + p.title}
                aria-expanded={!!expanded[p.id]}
                onClick={() => expand({ ...expanded, [p.id]: !expanded[p.id] })}
              >
                {has ? (
                  expanded[p.id] ? (
                    <ChevronDown />
                  ) : (
                    <ChevronRight />
                  )
                ) : (
                  <FileText />
                )}
              </button>
              <button className="name" onClick={() => go(pageUrl(p.id))}>
                {p.title}
              </button>
              {p.rights >= 3 && (
                <button
                  className="child"
                  aria-label={"Add child to " + p.title}
                  onClick={() => addPage(p.id)}
                >
                  <Plus />
                </button>
              )}
            </div>
            {expanded[p.id] && tree(p.id)}
          </div>
        );
      });
  }
  const rowDb = page?.row && dbs.find((c) => c.id === page.row.collectionId);
  const crumbs = db ? [db.host] : page?.path.slice(0, -1) || [];
  return (
    <div className={"shell " + (drawer ? "toggled" : "")}>
      {drawer && (
        <button
          className="shade"
          onClick={() => toggle(false)}
          aria-label="Close navigation"
        />
      )}
      <aside>
        <Brand />
        <div className="workspace">
          <span>{session.user.name[0]}</span>
          <strong>{w.name}</strong>
        </div>
        <button onClick={() => go("/")}>
          <House />
          Home
        </button>
        <button onClick={search}>
          <Search />
          Search<kbd>⌘ K</kbd>
        </button>
        <button onClick={trash}>
          <Trash2 />
          Trash
        </button>
        {session.user.isAdmin && (
          <button
            onClick={async () => {
              if (!guard.current || (await guard.current()))
                location.assign(publicPath("/admin/approvals"));
            }}
          >
            <ShieldCheck />
            Administration
          </button>
        )}
        {session.projects && (
          <>
            <div className="caption">
              Databases
              <button aria-label="New database" onClick={() => addDb()}>
                <Plus />
              </button>
            </div>
            {dbs.map((c) => (
              <button
                className={db?.id === c.id ? "active" : ""}
                onClick={() => go(dbUrl(c.id))}
                key={c.id}
              >
                <Db />
                <span>{c.name}</span>
              </button>
            ))}
            {!dbs.length && (
              <button onClick={() => addDb()}>
                <Plus />
                New database
              </button>
            )}
          </>
        )}
        <div className="caption">
          Pages
          <button aria-label="New page" onClick={() => addPage()}>
            <Plus />
          </button>
        </div>
        {tree()}
        <button
          className="bottom"
          onClick={async () => {
            if (!guard.current || (await guard.current())) logout();
          }}
        >
          <LogOut />
          Sign out
        </button>
      </aside>
      <main>
        <header className="top">
          <button
            aria-label="Toggle navigation"
            onClick={() => toggle(!drawer)}
          >
            <PanelLeft />
          </button>
          {crumbs.map((p) => (
            <React.Fragment key={p.id}>
              <button onClick={() => go(pageUrl(p.id))}>{p.title}</button>
              <ChevronRight />
            </React.Fragment>
          ))}
          {rowDb && (
            <>
              <button onClick={() => go(dbUrl(rowDb.id))}>{rowDb.name}</button>
              <ChevronRight />
            </>
          )}
          <strong>
            {db?.name || pages.find((p) => p.id === page?.id)?.title || "Home"}
          </strong>
          <span className="spacer" />
          {page?.rights >= 4 && (
            <button aria-label="Page actions" onClick={actions}>
              <Ellipsis />
            </button>
          )}
        </header>
        {error && (
          <div className="alert">
            {error}
            <button onClick={() => go("/")}>Home</button>
          </div>
        )}
        {!active ? (
          <p>Loading…</p>
        ) : db ? (
          <Database
            key={active.generation}
            initial={db}
            go={go}
            refresh={refresh}
          />
        ) : page ? (
          <Editor
            key={active.generation}
            initial={page}
            guard={guard}
            go={go}
            refresh={refresh}
            workspace={w.id}
            projects={session.projects}
            addPage={addPage}
            addDb={addDb}
          />
        ) : (
          <article>
            <div className="heading">
              <BookOpen />
              <h1>{w.name}</h1>
            </div>
            <div className="wrap">
              <button className="primary" onClick={() => addPage()}>
                <FilePlus />
                {pages.length ? "New page" : "Create your first page"}
              </button>
              {session.projects && (
                <button className="outline" onClick={() => addDb()}>
                  <Table2 />
                  New database
                </button>
              )}
            </div>
            {!!dbs.length && <h3>Databases</h3>}
            {dbs.map((c) => (
              <button
                className="dbLink"
                key={c.id}
                onClick={() => go(dbUrl(c.id))}
              >
                <Db />
                {c.name}
                <ChevronRight />
              </button>
            ))}
            {!!pages.length && <h3>Pages</h3>}
            {pages
              .filter((p) => !p.parentId)
              .map((p) => (
                <button key={p.id} onClick={() => go(pageUrl(p.id))}>
                  <FileText />
                  {p.title}
                </button>
              ))}
          </article>
        )}
      </main>
      {modal && (
        <Modal title={modal.title} close={close}>
          {modal.content}
        </Modal>
      )}
    </div>
  );
}
function App() {
  const [session, set] = useState(),
    [error, fail] = useState("");
  useEffect(() => {
    api("session")
      .then(set)
      .catch((e) => {
        if (e.status !== 401) fail(e.message);
        set(null);
      });
    const clear = () => set(null);
    addEventListener("signedout", clear);
    return () => removeEventListener("signedout", clear);
  }, []);
  if (session === undefined) return null;
  const logout = async () => {
    await api("logout", "POST", {});
    history.replaceState({}, "", publicPath("/"));
    set(null);
  };
  async function login(data) {
    await api("login", "POST", data);
    const next = await api("session");
    set(next);
  }
  if (!session || routePath() === "/reset-password")
    return <Auth brand={<Brand />} login={login} error={error} />;
  if (routePath().startsWith("/admin/")) {
    if (session.user.isAdmin)
      return <Admin brand={<Brand />} logout={logout} />;
    return (
      <div className="login">
        <section>
          <Brand />
          <h1>Administrator access required</h1>
          <p>Your account cannot review users.</p>
          <a href={publicPath("/")}>Return to workspace</a>
          <button onClick={logout}>Sign out</button>
        </section>
      </div>
    );
  }
  return session.workspaces.length ? (
    <Workspace session={session} logout={logout} />
  ) : (
    <button onClick={logout}>No active workspace · Sign out</button>
  );
}
createRoot(document.getElementById("root")).render(<App />);
