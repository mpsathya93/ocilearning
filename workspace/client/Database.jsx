import React, { useState } from "react";
import {
  Plus,
  Table2,
  Columns3,
  ListFilter,
  ArrowUpDown,
  Settings2,
  CalendarDays,
  Hash,
  CircleDot,
  Tags,
  Type,
  Link,
  SquareCheck,
  FileText,
  ChevronDown,
  Database as Db,
  Check,
  Trash2,
  Search,
  Pencil,
  X,
} from "lucide-react";
import { Modal, Form, Text, api, pageUrl, dbUrl } from "./common";
import { visibleRows } from "./views";

const types = {
  select: ["Select", CircleDot],
  number: ["Number", Hash],
  date: ["Date", CalendarDays],
  multi_select: ["Multi-select", Tags],
  checkbox: ["Checkbox", SquareCheck],
  url: ["URL", Link],
  text: ["Text", Type],
};
const choices = (p) => ["select", "multi_select"].includes(p.type);
const tag = (o, i, dot = false) => (
  <span
    key={o.id}
    className={
      "chip " + (dot ? "status " : "") + "c" + ((i + (dot ? 0 : 3)) % 8)
    }
  >
    {dot && <i />}
    {o.label}
  </span>
);
export function Value({ p, v }) {
  if (v == null) return null;
  if (choices(p))
    return p.settings.options.map(
      (o, i) =>
        (Array.isArray(v) ? v.includes(o.id) : o.id === v) &&
        tag(o, i, p.type === "select"),
    );
  if (p.type === "number") {
    const currency = p.settings.currency;
    return new Intl.NumberFormat("en-IN", {
      maximumFractionDigits: 8,
      minimumFractionDigits: 0,
      ...(currency ? { style: "currency", currency } : {}),
    }).format(v);
  }
  if (p.type === "date")
    return new Date(v).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      timeZone: p.settings.timeZone,
    });
  if (p.type === "checkbox")
    return (
      <span className={"check " + (v ? "yes" : "")} aria-label={String(v)}>
        {v && <Check />}
      </span>
    );
  return v;
}
export function CellEdit({ p, v, submit }) {
  const [selected, set] = useState(v ?? []);
  if (p.type === "select")
    return (
      <div className="choices">
        {p.settings.options.map((o, i) => (
          <button key={o.id} onClick={() => submit(o.id)}>
            {tag(o, i, true)}
            {o.id === v && <Check />}
          </button>
        ))}
        <button onClick={() => submit(null)}>Unassigned</button>
      </div>
    );
  return (
    <Form
      submit={({ value }) =>
        submit(
          p.type === "multi_select"
            ? selected
            : p.type === "checkbox"
              ? value === ""
                ? null
                : value === "true"
              : p.type === "date" && value
                ? new Date(value).toISOString()
                : value,
        )
      }
    >
      {p.type === "multi_select" ? (
        p.settings.options.map((o, i) => (
          <label className="line" key={o.id}>
            <input
              type="checkbox"
              checked={selected.includes(o.id)}
              onChange={(e) =>
                set(
                  e.target.checked
                    ? [...selected, o.id]
                    : selected.filter((x) => x !== o.id),
                )
              }
            />
            {tag(o, i)}
          </label>
        ))
      ) : p.type === "checkbox" ? (
        <select name="value" defaultValue={v == null ? "" : String(v)}>
          <option value="">Unset</option>
          <option value="true">Checked</option>
          <option value="false">Unchecked</option>
        </select>
      ) : (
        <Text
          label={p.type === "date" ? "Date and time (local)" : p.name}
          name="value"
          required={false}
          value={
            p.type === "date" && v
              ? new Date(
                  Date.parse(v) - new Date(v).getTimezoneOffset() * 60000,
                )
                  .toISOString()
                  .slice(0, 16)
              : (v ?? "")
          }
          type={
            p.type === "date"
              ? "datetime-local"
              : p.type === "url"
                ? "url"
                : "text"
          }
        />
      )}
      {p.type === "url" && /^https?:\/\//i.test(v) && (
        <a href={v} target="_blank" rel="noreferrer">
          Open link
        </a>
      )}
    </Form>
  );
}
function Property({ prop, save }) {
  const [type, set] = useState(prop?.type || "text"),
    settings = prop?.settings;
  const [opts, change] = useState(settings?.options || []);
  return (
    <Form
      submit={({ name, currency, timeZone }) =>
        save({ type, name, settings: { currency, timeZone, options: opts } })
      }
    >
      <Text label="Property name" value={prop?.name} maxLength={150} />
      <label>
        Type
        <select
          disabled={!!prop}
          value={type}
          onChange={(e) => {
            set(e.target.value);
            change([]);
          }}
        >
          {Object.entries(types).map(([k, [name]]) => (
            <option key={k} value={k}>
              {name}
            </option>
          ))}
        </select>
      </label>
      {choices({ type }) && (
        <>
          <b>Options</b>
          {opts.map((o, i) => (
            <div className="line" key={o.id}>
              <input
                aria-label={"Option " + (i + 1)}
                required
                value={o.label}
                onChange={(e) =>
                  change(
                    opts.map((a) =>
                      a === o ? { ...a, label: e.target.value } : a,
                    ),
                  )
                }
              />
              {!settings?.options.some((a) => a.id === o.id) && (
                <button
                  type="button"
                  aria-label="Remove option"
                  onClick={() => change(opts.filter((a) => a !== o))}
                >
                  <X />
                </button>
              )}
            </div>
          ))}
          <button
            type="button"
            onClick={() =>
              change([...opts, { id: crypto.randomUUID(), label: "" }])
            }
          >
            <Plus />
            Add option
          </button>
        </>
      )}
      {type === "number" && (
        <label>
          Display
          <select defaultValue={settings?.currency} name="currency">
            <option value="">Decimal</option>
            {["INR", "USD", "EUR", "JPY", "GBP"].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
      )}
      {type === "date" && (
        <Text
          label="Display time zone"
          value={
            settings?.timeZone ||
            Intl.DateTimeFormat().resolvedOptions().timeZone
          }
          name="timeZone"
        />
      )}
    </Form>
  );
}
function ViewForm({ view, props, save }) {
  const [type, set] = useState(view?.type || "table");
  const [rules, update] = useState(view?.config.filters || []);
  const fields = [{ id: "title", name: "Title", type: "text" }, ...props];
  const opts = fields.map((p) => (
    <option key={p.id} value={p.id}>
      {p.name}
    </option>
  ));
  const groups = props.filter((p) => p.type === "select");
  const config = view?.config || {};
  return (
    <Form
      submit={(data) =>
        save({
          name: data.name,
          type,
          config: {
            group: data.group || null,
            sort: data.sort || null,
            desc: data.order === "desc",
            visible: props.every((p) => data["v" + p.id])
              ? null
              : props.filter((p) => data["v" + p.id]).map((p) => p.id),
            filters: rules,
          },
        })
      }
    >
      <Text label="View name" value={view?.name} />
      <label>
        Layout
        <select value={type} onChange={(e) => set(e.target.value)}>
          <option value="table">Table</option>
          <option value="board" disabled={!groups.length}>
            Board {groups.length ? "" : "(add a Select property first)"}
          </option>
        </select>
      </label>
      {type === "board" && (
        <label>
          Group by
          <select name="group" defaultValue={config.group}>
            {groups.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <b>Sort</b>
      <div className="line">
        <select
          aria-label="Sort property"
          name="sort"
          defaultValue={config.sort || ""}
        >
          <option value="">Manual order</option>
          {opts}
        </select>
        <select
          aria-label="Direction"
          name="order"
          defaultValue={config.desc ? "desc" : "asc"}
        >
          <option value="asc">Ascending</option>
          <option value="desc">Descending</option>
        </select>
      </div>
      <b>Filters · match all</b>
      {rules.map((f, i) => {
        const p = fields.find((x) => x.id === f.property);
        const patch = (d) =>
          update(rules.map((r) => (r === f ? { ...r, ...d } : r)));
        return (
          <div className="line" key={i}>
            <select
              aria-label="Filter property"
              value={f.property}
              onChange={(e) =>
                patch({ property: e.target.value, op: "is", value: "" })
              }
            >
              {opts}
            </select>
            <select
              aria-label="Condition"
              value={f.op}
              onChange={(e) => patch({ op: e.target.value })}
            >
              <option value="is">is</option>
              {p.type === "text" && <option value="contains">contains</option>}
              {["date", "number"].includes(p.type) && (
                <>
                  <option value="gt">after / &gt;</option>
                  <option value="lt">before / &lt;</option>
                </>
              )}
              <option value="empty">is empty</option>
            </select>
            {f.op !== "empty" &&
              (choices(p) || p.type === "checkbox" ? (
                <select
                  aria-label="Filter value"
                  required
                  value={f.value}
                  onChange={(e) => patch({ value: e.target.value })}
                >
                  <option value="">Choose</option>
                  {(p.type === "checkbox"
                    ? [
                        { id: "true", label: "Checked" },
                        { id: "false", label: "Unchecked" },
                      ]
                    : p.settings.options
                  ).map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.label}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  aria-label="Filter value"
                  required
                  type={p.type === "date" ? "date" : "text"}
                  value={f.value}
                  onChange={(e) => patch({ value: e.target.value })}
                />
              ))}
            <button
              type="button"
              aria-label="Remove filter"
              onClick={() => update(rules.filter((x) => x !== f))}
            >
              <Trash2 />
            </button>
          </div>
        );
      })}
      <button
        type="button"
        onClick={() =>
          update([...rules, { property: "title", op: "is", value: "" }])
        }
      >
        <Plus />
        Add filter
      </button>
      <b>Visible properties</b>
      <div className="wrap">
        {props.map((p) => (
          <label className="line" key={p.id}>
            <input
              name={"v" + p.id}
              type="checkbox"
              defaultChecked={!config.visible || config.visible.includes(p.id)}
            />
            {p.name}
          </label>
        ))}
      </div>
      <small>Changes to this view apply to everyone with access.</small>
    </Form>
  );
}
export default function Database({ initial, go, refresh }) {
  const [db, set] = useState(initial),
    [modal, open] = useState(null),
    [failure, fail] = useState(),
    [busy, lock] = useState(false);
  const [query, search] = useState(null);
  const selected = new URLSearchParams(location.search).get("view");
  const { properties: props, views, host } = db,
    view = views.find((v) => v.id === selected) || views[0];
  const config = view?.config || {},
    group = props.find((p) => p.id === config.group);
  const rows = visibleRows(db, config).filter(
    (r) => !query || r.title.toLowerCase().includes(query.toLowerCase()),
  );
  const fields = props.filter(
    (p) => !config.visible || config.visible.includes(p.id),
  );
  const manage = host.rights >= 4,
    edit = host.rights >= 3;
  const path = "collections/" + db.id;
  const close = () => open(null);
  const show = (title, content) => open({ title, content });
  async function update(action, data, key) {
    const result = await api(
      path,
      "PATCH",
      { action, data, key },
      host.revision,
    );
    close();
    if (action === "addView") return go(dbUrl(db.id, result.id));
    set(await api(path));
    refresh();
  }
  function property(prop) {
    show(
      prop ? "Edit property" : "New property",
      <Property
        prop={prop}
        save={(data) =>
          update(prop ? "editProperty" : "addProperty", data, prop?.id)
        }
      />,
    );
  }
  function settings(v) {
    show(
      v ? "View settings" : "New view",
      <ViewForm
        props={props}
        view={v}
        save={(data) => update(v ? "editView" : "addView", data, v?.id)}
      />,
    );
  }
  async function write(r, p, value) {
    if (busy) return;
    close();
    lock(true);
    fail(null);
    const change = (old) => ({
      ...old,
      rows: old.rows.map((x) =>
        x.id !== r.id ? x : { ...x, cells: { ...x.cells, [p.id]: value } },
      ),
    });
    set(change(db));
    try {
      await api(
        path + "/rows/" + r.id,
        "PATCH",
        { propertyId: p.id, value },
        r.revision,
      );
      set(await api(path));
    } catch (e) {
      set(db);
      if (e.status === 404) return go("/");
      fail({
        message: e.message,
        retry: () => write(r, p, value),
        reload: e.status === 412,
      });
    } finally {
      lock(false);
    }
  }
  function editCell(r, p) {
    show(
      p.name,
      <CellEdit p={p} v={r.cells[p.id]} submit={(v) => write(r, p, v)} />,
    );
  }
  function add() {
    show(
      "New row",
      <Form
        label="Create row"
        submit={async ({ name }) => {
          const row = await api(
            path + "/rows",
            "POST",
            { title: name },
            host.revision,
          );
          close();
          set(await api(path));
          refresh();
          if (config.filters?.length)
            fail({
              message: row.title + " created. View filters may hide it.",
              open: () => go(pageUrl(row.id)),
            });
        }}
      >
        <Text label="Title" placeholder="Untitled" maxLength={500} />
      </Form>,
    );
  }
  const page = (r) => (
    <button className="rowName" onClick={() => go(pageUrl(r.id))}>
      <FileText />
      {r.title}
    </button>
  );
  return (
    <article className="database">
      <div className="heading">
        <Db />
        <h1>{db.name}</h1>
        {manage && (
          <button
            aria-label="Rename database"
            onClick={() =>
              show(
                "Rename database",
                <Form submit={({ name }) => update("rename", name)}>
                  <Text label="Name" value={db.name} />
                </Form>,
              )
            }
          >
            <Pencil />
          </button>
        )}
      </div>
      <div className="toolbar">
        <nav>
          {views.map((v) => (
            <button
              key={v.id}
              className={v === view ? "selected" : ""}
              onClick={() => go(dbUrl(db.id, v.id))}
            >
              {v.type === "board" ? <Columns3 /> : <Table2 />}
              {v.name}
            </button>
          ))}
          {manage && (
            <button onClick={() => settings()} aria-label="New view">
              <Plus />
            </button>
          )}
        </nav>
        <div className="tools">
          {manage && view && (
            <>
              <button
                className={config.filters?.length ? "blue" : ""}
                onClick={() => settings(view)}
              >
                <ListFilter />
                Filter
                {config.filters?.length ? " · " + config.filters.length : ""}
              </button>
              <button
                className={config.sort ? "blue" : ""}
                onClick={() => settings(view)}
              >
                <ArrowUpDown />
                Sort
              </button>
              <button onClick={() => settings(view)} aria-label="View settings">
                <Settings2 />
              </button>
            </>
          )}
          <button
            aria-label="Search rows"
            onClick={() => search(query === null ? "" : null)}
          >
            <Search />
          </button>
          {edit && (
            <button disabled={busy} className="primary" onClick={add}>
              <Plus />
              New
            </button>
          )}
        </div>
      </div>
      {query !== null && (
        <input
          autoFocus
          placeholder="Find a row by title"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
      )}
      {failure && (
        <div className="alert">
          {failure.message}
          <button
            onClick={
              failure.open ||
              (failure.reload && (() => location.reload())) ||
              failure.retry
            }
          >
            {failure.open ? "Open" : failure.reload ? "Reload" : "Retry"}
          </button>
        </div>
      )}
      {group ? (
        <div className="board">
          {[...group.settings.options, { id: null, label: "Unassigned" }].map(
            (o, i) => {
              const list = rows.filter(
                (r) => (r.cells[group.id] ?? null) === o.id,
              );
              return (
                <div
                  key={o.id || "empty"}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    const r = rows.find(
                      (x) => x.id === e.dataTransfer.getData("text/plain"),
                    );
                    if (edit && r?.rights >= 3) write(r, group, o.id);
                  }}
                >
                  <div className="line">
                    {tag(o, o.id ? i : 0, true)}
                    <small>{list.length}</small>
                  </div>
                  {list.map((r) => (
                    <section
                      key={r.id}
                      draggable={edit && r.rights >= 3 && !busy}
                      onDragStart={(e) =>
                        e.dataTransfer.setData("text/plain", r.id)
                      }
                    >
                      {page(r)}
                      {fields
                        .filter((p) => p !== group && r.cells[p.id] != null)
                        .map((p) => (
                          <button
                            key={p.id}
                            disabled={!edit || r.rights < 3 || busy}
                            onClick={() => editCell(r, p)}
                          >
                            <Value p={p} v={r.cells[p.id]} />
                          </button>
                        ))}
                      {edit && r.rights >= 3 && (
                        <button
                          disabled={busy}
                          onClick={() => editCell(r, group)}
                        >
                          Move to <ChevronDown />
                        </button>
                      )}
                    </section>
                  ))}
                </div>
              );
            },
          )}
        </div>
      ) : (
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th>
                  <span>
                    <Type />
                    Title
                  </span>
                </th>
                {fields.map((p) => {
                  const Icon = types[p.type][1];
                  return (
                    <th key={p.id}>
                      <button disabled={!manage} onClick={() => property(p)}>
                        <Icon />
                        {p.name}
                      </button>
                    </th>
                  );
                })}
                <th>
                  {manage && (
                    <button
                      onClick={() => property()}
                      aria-label="Add property"
                    >
                      <Plus />
                    </button>
                  )}
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>{page(r)}</td>
                  {fields.map((p) => (
                    <td key={p.id}>
                      <button
                        className="cell"
                        aria-label={r.title + " · " + p.name}
                        disabled={!edit || r.rights < 3 || busy}
                        onClick={() => editCell(r, p)}
                      >
                        <Value p={p} v={r.cells[p.id]} />
                      </button>
                    </td>
                  ))}
                  <td />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!rows.length && (
        <p className="muted">
          {db.rows.length
            ? "No rows match this view."
            : "This database is empty."}
        </p>
      )}
      <footer>
        {edit && (
          <button disabled={busy} onClick={add}>
            <Plus />
            New row
          </button>
        )}
        <small>
          {rows.length} {rows.length === 1 ? "row" : "rows"}
        </small>
      </footer>
      {modal && (
        <Modal title={modal.title} close={close}>
          {modal.content}
        </Modal>
      )}
    </article>
  );
}
