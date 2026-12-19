import React, { useRef, useState, useEffect, useLayoutEffect } from "react";
import {
  Plus,
  ArrowUp,
  ArrowDown,
  Trash2,
  Database,
  FilePlus,
  ChevronRight,
  Check,
  GripVertical,
} from "lucide-react";
import { publicPath, api, Modal, pageUrl, dbUrl } from "./common";
import { Value, CellEdit } from "./Database";

const labels = {
  paragraph: "Text",
  h1: "Heading 1",
  h2: "Heading 2",
  h3: "Heading 3",
  todo: "To-do",
  bullet: "Bullet list",
  number: "Numbered list",
  quote: "Quote",
  code: "Code",
  divider: "Divider",
};
const fresh = (type = "paragraph", parentId = null, text = "") => ({
  id: "new-" + crypto.randomUUID(),
  type,
  parentId,
  text,
  checked: false,
});
const remap = (d, ids) => ({
  ...d,
  blocks: d.blocks.map((b) => ({
    ...b,
    id: ids[b.id] || b.id,
    parentId: ids[b.parentId] || b.parentId,
  })),
});
const content = (d) => ({
  title: d.title || "Untitled",
  blocks: d.blocks.map(({ key, ...b }) => b),
});
const copy = (d) => [d.title, ...d.blocks.map((b) => b.text)].join("\n");
function Rich({ text }) {
  return text
    .split(
      /(\*\*[^*]+\*\*|\*[^*]+\*|\x60[^\x60]+\x60|\[[^\]]+\]\(https?:\/\/[^)]+\))/gi,
    )
    .map((s, i) => {
      if (i % 2 === 0) return s;
      if (s.startsWith("**")) return <b key={i}>{s.slice(2, -2)}</b>;
      if (s.startsWith("*")) return <i key={i}>{s.slice(1, -1)}</i>;
      if (s.charCodeAt(0) === 96) return <code key={i}>{s.slice(1, -1)}</code>;
      return (
        <a
          key={i}
          href={s.slice(s.indexOf("](") + 2, -1)}
          rel="noreferrer"
          target="_blank"
        >
          {s.slice(1, s.indexOf("]("))}
        </a>
      );
    });
}
function Line({ b, change, keyboard, disabled }) {
  const [edit, focus] = useState(false),
    ref = useRef();
  useLayoutEffect(() => {
    if (ref.current) {
      ref.current.style.height = "auto";
      ref.current.style.height = ref.current.scrollHeight + "px";
    }
  }, [b.text, edit]);
  return b.type === "divider" ? (
    <hr />
  ) : !edit && b.text && b.type !== "code" ? (
    <div
      className="rich"
      tabIndex={disabled ? -1 : 0}
      onFocus={(e) => {
        if (e.target === e.currentTarget && !disabled) focus(true);
      }}
    >
      <Rich text={b.text} />
    </div>
  ) : (
    <textarea
      ref={ref}
      rows={1}
      autoFocus={edit}
      aria-label={labels[b.type]}
      readOnly={disabled}
      placeholder={
        b.type === "paragraph"
          ? "Write something, or type / for blocks"
          : labels[b.type]
      }
      value={b.text}
      onChange={(e) => change(e.target.value)}
      onBlur={() => focus(false)}
      onKeyDown={keyboard}
    />
  );
}
export default function Editor({
  initial,
  guard,
  refresh,
  addDb,
  addPage,
  go,
  workspace,
  projects,
}) {
  const [doc, set] = useState(() => ({
    ...initial,
    title: initial.title === "Untitled" ? "" : initial.title,
    blocks: (initial.blocks.length ? initial.blocks : [fresh()]).map((b) => ({
      ...b,
      key: b.id,
    })),
  }));
  const [state, status] = useState("Saved"),
    [menu, show] = useState(null),
    [comparison, compare] = useState(null);
  const ref = useRef({ doc }),
    s = ref.current,
    can = initial.rights >= 3,
    path = "pages/" + initial.id;
  const { blocks } = doc;
  const [rowData, rowSet] = useState(null),
    [field, select] = useState(null),
    [fieldError, fieldFail] = useState("");
  const rowPath =
    projects && initial.row ? "collections/" + initial.row.collectionId : null;
  useEffect(() => {
    if (rowPath)
      api(rowPath)
        .then(rowSet)
        .catch((e) => fieldFail(e.message));
  }, [rowPath]);
  const row = rowData?.rows.find((r) => r.id === doc.id);
  async function saveField(value) {
    if (s.updating || !(await flush())) return;
    s.updating = true;
    fieldFail("");
    try {
      const ack = await api(
        rowPath + "/rows/" + doc.id,
        "PATCH",
        { propertyId: field.id, value },
        s.doc.revision,
      );
      s.doc = { ...s.doc, revision: ack.revision };
      set(s.doc);
      select(null);
      rowSet(await api(rowPath));
    } catch (e) {
      if ([401, 403, 404].includes(e.status))
        return location.replace(publicPath("/"));
      fieldFail(e.message);
    } finally {
      s.updating = false;
    }
  }
  function update(d) {
    s.doc = d;
    set(d);
    s.dirty = true;
    if (s.failed) return;
    status("Editing");
    clearTimeout(s.timer);
    s.timer = setTimeout(flush, 750);
    s.max ??= setTimeout(flush, 5000);
  }
  async function flush() {
    if (s.updating) return false;
    if (s.pending)
      return s.pending.then((ok) => (ok && s.dirty ? flush() : ok));
    if (s.failed) return false;
    if (!s.dirty) return true;
    clearTimeout(s.timer);
    clearTimeout(s.max);
    s.max = null;
    const batch = s.doc;
    status("Saving…");
    s.dirty = false;
    s.pending = (async () => {
      try {
        let ack;
        try {
          ack = await api(path, "PATCH", content(batch), batch.revision);
        } catch (e) {
          if (e.status) throw e;
          const latest = await api(path);
          if (latest.revision === batch.revision) throw e;
          const ids = Object.fromEntries(
            batch.blocks.map((b, i) => [b.id, latest.blocks[i]?.id]),
          );
          const sent = content(remap(batch, ids));
          const same =
            sent.title.trim() === latest.title &&
            sent.blocks.length === latest.blocks.length &&
            sent.blocks.every((b, i) =>
              Object.keys(b).every((k) => b[k] === latest.blocks[i][k]),
            );
          if (!same) throw Object.assign(Error(), { status: 412 });
          ack = { ids, revision: latest.revision };
        }
        s.doc = { ...remap(s.doc, ack.ids), revision: ack.revision };
        set(s.doc);
        status(s.dirty ? "Editing" : "Saved");
        refresh();
        return true;
      } catch (e) {
        if ([401, 403, 404].includes(e.status)) {
          s.dirty = false;
          location.replace(publicPath("/"));
          return false;
        }
        s.dirty = s.failed = true;
        status(
          e.status === 412
            ? "Conflict"
            : e.status
              ? e.message
              : "Connection lost",
        );
        return false;
      } finally {
        s.pending = null;
      }
    })();
    return s.pending;
  }
  guard.current = async () => ((await flush()) ? s.doc.revision : false);
  useEffect(() => {
    const warn = (e) => {
      if (s.dirty || s.pending) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    addEventListener("beforeunload", warn);
    return () => {
      clearTimeout(s.timer);
      clearTimeout(s.max);
      removeEventListener("beforeunload", warn);
      guard.current = null;
    };
  }, []);
  function change(list, index) {
    update({ ...doc, blocks: list });
    if (index != null)
      requestAnimationFrame(() => {
        const el = document
          .getElementById("line-" + index)
          ?.querySelector("textarea,.rich");
        el?.focus();
        el?.scrollIntoView({ block: "nearest" });
      });
  }
  function patch(i, data) {
    change(blocks.map((b, j) => (i === j ? { ...b, ...data } : b)));
  }
  function depth(i) {
    let n = 0,
      b = blocks[i];
    while (b?.parentId) {
      b = blocks.find((x) => x.id === b.parentId);
      n++;
    }
    return n;
  }
  function end(i) {
    if (i < 0) return 0;
    let j = i + 1;
    while (j < blocks.length && depth(j) > depth(i)) j++;
    return j;
  }
  function insert(i, type, text = "") {
    const list = [...blocks],
      b = fresh(type, blocks[i]?.parentId, text),
      j = end(i);
    list.splice(j, 0, { ...b, key: b.id });
    change(list, j);
  }
  function move(i, dir) {
    const list = [...blocks],
      j = end(i);
    let start = i - 1;
    while (start >= 0 && depth(start) > depth(i)) start--;
    const other = dir > 0 ? j : start;
    if (!blocks[other] || blocks[other].parentId !== blocks[i].parentId) return;
    const index = dir > 0 ? end(j) - (j - i) : start;
    const chunk = list.splice(i, j - i);
    list.splice(index, 0, ...chunk);
    change(list, index);
  }
  function keyboard(e, i) {
    if (e.nativeEvent.isComposing) return;
    const b = blocks[i],
      list = [...blocks],
      a = e.target.selectionStart,
      z = e.target.selectionEnd;
    if (e.key === "/" && !b.text) {
      e.preventDefault();
      show({ i, replace: true });
      return;
    }
    if (e.key === "Tab" && ["number", "todo", "bullet"].includes(b.type)) {
      e.preventDefault();
      if (e.shiftKey && b.parentId) {
        const parent = blocks.findIndex((x) => x.id === b.parentId),
          to = end(parent);
        const piece = list.splice(i, end(i) - i);
        piece[0] = { ...b, parentId: blocks[parent].parentId };
        list.splice(to - piece.length, 0, ...piece);
        change(list, to - piece.length);
      } else if (!e.shiftKey) {
        let prev = i - 1;
        while (prev >= 0 && depth(prev) > depth(i)) prev--;
        if (
          prev >= 0 &&
          blocks[prev].parentId === b.parentId &&
          Math.max(...blocks.slice(i, end(i)).map((_, n) => depth(i + n))) < 7
        )
          patch(i, { parentId: blocks[prev].id });
      }
    }
    if (e.key === "Enter" && !e.shiftKey && b.type !== "code") {
      e.preventDefault();
      if (!b.text && b.type !== "paragraph")
        return patch(i, { type: "paragraph", checked: false });
      list[i] = { ...b, text: b.text.slice(0, a) };
      const next = fresh(
        ["todo", "bullet", "number"].includes(b.type) ? b.type : "paragraph",
        b.parentId,
        b.text.slice(z),
      );
      const j = end(i);
      list.splice(j, 0, { ...next, key: next.id });
      change(list, j);
    }
  }
  return (
    <article className="editor">
      <div className="line actions">
        <small role="status">
          {state === "Saved" && <Check />} {state}
        </small>
        {can && (
          <>
            <button
              onClick={async () => {
                if (await flush()) addPage(doc.id);
              }}
            >
              <FilePlus />
              Child page
            </button>
            {projects && (
              <button
                onClick={async () => {
                  if (await flush()) addDb(s.doc);
                }}
              >
                <Database />
                Add database
              </button>
            )}
          </>
        )}
      </div>
      {s.failed && (
        <div className="alert">
          <button onClick={() => navigator.clipboard.writeText(copy(doc))}>
            Copy
          </button>
          {state === "Conflict" ? (
            <>
              <button onClick={async () => compare(await api(path))}>
                Compare
              </button>
              <button
                onClick={async () => {
                  const p = await api(
                    "workspaces/" + workspace + "/pages",
                    "POST",
                    { title: doc.title + " (copy)" },
                  );
                  const ids = Object.fromEntries(
                    blocks.map((b) => [b.id, fresh().id]),
                  );
                  await api(
                    "pages/" + p.id,
                    "PATCH",
                    content(remap(doc, ids)),
                    "1",
                  );
                  s.dirty = false;
                  location.assign(publicPath(pageUrl(p.id)));
                }}
              >
                Save as private copy
              </button>
              <button
                onClick={() => {
                  if (confirm("Discard this draft and load the saved page?")) {
                    s.dirty = false;
                    location.reload();
                  }
                }}
              >
                Reload latest
              </button>
            </>
          ) : (
            <button
              onClick={() => {
                s.failed = false;
                flush();
              }}
            >
              Retry
            </button>
          )}
        </div>
      )}
      {comparison && (
        <Modal title="Compare changes" close={() => compare(null)}>
          <b>Your draft</b>
          <pre>{copy(doc)}</pre>
          <b>Latest</b>
          <pre>{copy(comparison)}</pre>
        </Modal>
      )}
      <input
        className="title"
        aria-label="Page title"
        placeholder="Untitled"
        maxLength={500}
        readOnly={!can}
        value={doc.title}
        onChange={(e) => update({ ...doc, title: e.target.value })}
      />
      {row && (
        <div className="properties">
          {rowData.properties.map((p) => (
            <div key={p.id}>
              <span>{p.name}</span>
              <button
                disabled={!can || rowData.host.rights < 3}
                onClick={() => {
                  fieldFail("");
                  select(p);
                }}
              >
                {row.cells[p.id] == null ? (
                  "Empty"
                ) : (
                  <Value p={p} v={row.cells[p.id]} />
                )}
              </button>
            </div>
          ))}
        </div>
      )}
      {field && (
        <Modal
          title={field.name}
          close={() => {
            if (!s.updating) select(null);
          }}
        >
          {fieldError && <p role="alert">{fieldError}</p>}
          <CellEdit p={field} v={row.cells[field.id]} submit={saveField} />
        </Modal>
      )}
      {projects &&
        initial.collections.map((c) => (
          <button className="dbLink" key={c.id} onClick={() => go(dbUrl(c.id))}>
            <Database />
            {c.name}
            <ChevronRight />
          </button>
        ))}
      {blocks.map((b, i) => (
        <div
          key={b.key}
          className={"block " + b.type}
          id={"line-" + i}
          style={{ marginLeft: depth(i) * 16 }}
        >
          {can && (
            <div className="handles">
              <button
                aria-label="Insert block"
                onClick={() =>
                  show({ i, replace: !b.text && b.type === "paragraph" })
                }
              >
                <Plus />
              </button>
              <button
                aria-label="Block actions"
                onClick={() => show({ i, replace: true, actions: true })}
              >
                <GripVertical />
              </button>
            </div>
          )}
          {b.type === "todo" && (
            <input
              aria-label="Complete"
              type="checkbox"
              disabled={!can}
              checked={b.checked}
              onChange={() => patch(i, { checked: !b.checked })}
            />
          )}
          {b.type === "bullet"
            ? "•"
            : b.type === "number"
              ? blocks
                  .slice(0, i + 1)
                  .filter(
                    (x) => x.type === "number" && x.parentId === b.parentId,
                  ).length + "."
              : null}
          <Line
            b={b}
            change={(text) => patch(i, { text })}
            disabled={!can}
            keyboard={(e) => keyboard(e, i)}
          />
        </div>
      ))}
      {can && (
        <button
          className="muted"
          onClick={() => show({ i: blocks.length - 1 })}
        >
          <Plus />
          Add block
        </button>
      )}
      {menu && (
        <Modal
          title={menu.actions ? "Block actions" : "Insert block"}
          close={() => show(null)}
        >
          <div className="blocks">
            {menu.actions && (
              <>
                <button
                  onClick={() => {
                    move(menu.i, -1);
                    show(null);
                  }}
                >
                  <ArrowUp />
                  Move up
                </button>
                <button
                  onClick={() => {
                    move(menu.i, 1);
                    show(null);
                  }}
                >
                  <ArrowDown />
                  Move down
                </button>
                <button
                  onClick={() => {
                    const list = [...blocks];
                    list.splice(menu.i, end(menu.i) - menu.i);
                    change(list);
                    show(null);
                  }}
                >
                  <Trash2 />
                  Delete subtree
                </button>
              </>
            )}
            {Object.entries(labels).map(([type, name]) => (
              <button
                key={type}
                onClick={() => {
                  menu.replace ? patch(menu.i, { type }) : insert(menu.i, type);
                  show(null);
                  requestAnimationFrame(() =>
                    document
                      .querySelector("#line-" + menu.i + " textarea")
                      ?.focus(),
                  );
                }}
              >
                {name}
              </button>
            ))}
          </div>
        </Modal>
      )}
    </article>
  );
}
