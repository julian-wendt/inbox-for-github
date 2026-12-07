import { AtSign, Bold, Code, Heading, Italic, Link, List, ListOrdered, ListTodo, TextQuote, type LucideIcon } from "lucide-react";
import { ghToken } from "../../github/token";
import { useEffect, useId, useLayoutEffect, useMemo, useReducer, useRef, useState, type KeyboardEvent } from "react";
import { addComment, setOpen, type CloseReason } from "../../github/comment";
import type { Item } from "../../model";
import { settleDraft } from "../drafts";
import { t } from "../i18n";
import { applyFormat, type Format } from "../markdownFormat";
import { matchCandidates, mentionCandidates, mentionParts, mentionQuery, type Candidate } from "../mentionPicker";
import { modifiersOf } from "../platform";
import { CloseButton } from "./CloseButton";
import { Markdown } from "./Markdown";
import { MentionList } from "./MentionList";

type Tab = "write" | "preview";

const TOOLBAR: [Format, LucideIcon][][] = [
  [
    ["heading", Heading],
    ["bold", Bold],
    ["italic", Italic],
    ["quote", TextQuote],
    ["code", Code],
    ["link", Link],
  ],
  [
    ["bullets", List],
    ["numbers", ListOrdered],
    ["tasks", ListTodo],
  ],
  [["mention", AtSign]],
];

/** A close or reopen the viewer made, with the reason the item had been closed for before, so undo can put it back. */
export interface StateWrite {
  action: "close" | "reopen";
  reason?: CloseReason;
  before?: CloseReason;
}

/** Why the item was last closed, if it was closed as not planned; else completed. */
function lastCloseReason(item: Item): CloseReason {
  const closed = item.activities.filter((a) => a.kind === "state" && a.change === "closed").at(-1);
  return closed?.kind === "state" && closed.reason === "NOT_PLANNED" ? "NOT_PLANNED" : "COMPLETED";
}

const SHORTCUTS: Record<string, Format> = { b: "bold", i: "italic", e: "code", k: "link" };

/** Unsent text per item id; lives as long as the app, so switching items keeps a draft. */
const drafts = new Map<string, string>();

/** Items whose reply is on its way; the box of another visit to the item must not send the same draft again. */
const inFlight = new Set<string>();

/** The mounted boxes, told when a draft or an in-flight reply changed so they show it. */
const watchers = new Set<() => void>();

/**
 * Composer for a plain comment on the item, modeled on GitHub's comment box: Write and Preview
 * tabs, a Markdown toolbar (also ⌘B, ⌘I, ⌘E, ⌘K while typing), and a green Comment button.
 * Typing `@` (or the toolbar's @ button) opens a list of the item's people and teams (see `MentionList`):
 * ↑/↓ choose, Enter or Tab inserts, Escape closes only the list. Mentions in the text are
 * tinted by a copy of the text drawn behind the transparent field.
 * Sends with the button or ⌘↵; Escape leaves the field. On success the draft is cleared and
 * `onSent` runs, typically reloading the item so it moves to where the answer puts it; on failure
 * the text stays and the error shows below it.
 *
 * Next to Comment sits the close or reopen button (see `CloseButton`); with text in the box it
 * posts the comment first, as GitHub does.
 *
 * @param item    The issue or pull request to comment on.
 * @param me      The viewer's login, to highlight self-mentions in the preview.
 * @param onSent  Called after GitHub accepted the comment or the state change, with the state change if there was one.
 *
 * @example
 *   <Reply item={item} me={me} onSent={() => void inbox.reloadItem(item.id)} />
 */
export function Reply({ item, me, onSent }: { item: Item; me: string; onSent: (change?: StateWrite) => void }) {
  const itemId = item.id;
  const [text, setText] = useState(() => drafts.get(itemId) ?? "");
  const [tab, setTab] = useState<Tab>("write");
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const sending = inFlight.has(itemId);
  const [error, setError] = useState<string | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const backdrop = useRef<HTMLDivElement>(null);
  const selection = useRef<[number, number] | null>(null);
  const [caret, setCaret] = useState<number | null>(0);
  const listId = useId();
  const [active, setActive] = useState(0);
  const [dismissed, setDismissed] = useState<number | null>(null);
  const candidates = useMemo(() => mentionCandidates(item, me), [item, me]);
  const typed = tab === "write" && caret !== null ? mentionQuery(text, caret) : null;
  const matches = typed && typed.start !== dismissed ? matchCandidates(candidates, typed.query) : [];
  const picking = typed && matches.length > 0 ? typed : null;

  useEffect(() => {
    const refresh = () => {
      setText(drafts.get(itemId) ?? "");
      rerender();
    };
    watchers.add(refresh);
    return () => void watchers.delete(refresh);
  }, [itemId]);

  useLayoutEffect(() => {
    if (!selection.current || !field.current) return;
    field.current.focus();
    field.current.setSelectionRange(...selection.current);
    selection.current = null;
  });

  const edit = (value: string) => {
    setText(value);
    if (value) drafts.set(itemId, value);
    else drafts.delete(itemId);
  };

  const send = async (state?: { action: "close" | "reopen"; reason?: CloseReason }) => {
    if ((!text.trim() && !state) || sending) return;
    inFlight.add(itemId);
    watchers.forEach((w) => w());
    setError(null);
    let posted = false;
    try {
      const token = await ghToken();
      if (text.trim()) {
        await addComment(token, itemId, text);
        posted = true;
        settleDraft(drafts, itemId, text);
        watchers.forEach((w) => w());
      }
      if (state) await setOpen(token, item, state.action, state.reason);
      setTab("write");
      onSent(state && { ...state, before: lastCloseReason(item) });
    } catch (e) {
      setError(String(e));
      // The comment is on GitHub even though the state change failed; show it.
      if (posted) onSent();
    } finally {
      inFlight.delete(itemId);
      watchers.forEach((w) => w());
    }
  };

  const format = (f: Format) => {
    const el = field.current;
    if (!el) return;
    const result = applyFormat(text, el.selectionStart, el.selectionEnd, f);
    selection.current = [result.start, result.end];
    setCaret(result.end);
    edit(result.text);
  };

  const pick = (c: Candidate) => {
    if (!picking) return;
    const end = picking.start + 1 + picking.query.length;
    const at = picking.start + c.handle.length + 2;
    selection.current = [at, at];
    setCaret(at);
    edit(`${text.slice(0, picking.start)}@${c.handle} ${text.slice(end)}`);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const { mod } = modifiersOf(e);
    const plain = !mod && !e.shiftKey && !e.altKey;
    if (picking && plain && !e.nativeEvent.isComposing && e.keyCode !== 229 && ["ArrowDown", "ArrowUp", "Enter", "Tab", "Escape"].includes(e.key)) {
      e.preventDefault();
      e.stopPropagation();
      const index = Math.min(active, matches.length - 1);
      if (e.key === "ArrowDown") setActive((index + 1) % matches.length);
      else if (e.key === "ArrowUp") setActive((index - 1 + matches.length) % matches.length);
      else if (e.key === "Escape") setDismissed(picking.start);
      else pick(matches[index]);
      return;
    }
    const shortcut = mod && tab === "write" ? SHORTCUTS[e.key.toLowerCase()] : undefined;
    if (shortcut) {
      // ⌘K formats a link here instead of opening the palette.
      e.preventDefault();
      e.stopPropagation();
      format(shortcut);
    } else if (e.key === "Enter" && mod) {
      e.preventDefault();
      void send();
    } else if (e.key === "Escape") {
      // Keeps the window-wide Escape (reset view) from firing while leaving the field.
      e.stopPropagation();
      field.current?.blur();
    }
  };

  return (
    <section className="reply" onKeyDown={onKeyDown} aria-label={t("reply.title")}>
      <h3 className="section-title">{t("reply.title")}</h3>
      <div className="comment-box">
        <div className="comment-head">
          <div className="comment-tabs" role="tablist">
            {(["write", "preview"] as const).map((id) => (
              <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? "on" : ""} onClick={() => setTab(id)}>
                {t(`reply.${id}`)}
              </button>
            ))}
          </div>
          {tab === "write" && (
            <div className="comment-toolbar">
              {TOOLBAR.map((group, i) => (
                <div key={i} className="comment-tools">
                  {group.map(([f, Icon]) => (
                    <button key={f} className="icon-btn" title={t(`format.${f}`)} aria-label={t(`format.${f}`)} onMouseDown={(e) => e.preventDefault()} onClick={() => format(f)}>
                      <Icon size={16} />
                    </button>
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="comment-body">
          {tab === "write" ? (
            <div className="reply-editor">
            <div ref={backdrop} className="reply-field reply-backdrop" aria-hidden>
              {mentionParts(text).map((part, i) => (part.mention ? <mark key={i}>{part.text}</mark> : part.text))}{" "}
            </div>
            <textarea
              ref={field}
              className="reply-field"
              value={text}
              onChange={(e) => {
                edit(e.target.value);
                setCaret(e.target.selectionStart);
                setActive(0);
                if (!mentionQuery(e.target.value, e.target.selectionStart)) setDismissed(null);
              }}
              onSelect={(e) => setCaret(e.currentTarget.selectionStart === e.currentTarget.selectionEnd ? e.currentTarget.selectionStart : null)}
              aria-autocomplete="list"
              aria-controls={picking ? listId : undefined}
              aria-activedescendant={picking ? `${listId}-${Math.min(active, matches.length - 1)}` : undefined}
              onBlur={() => setDismissed(typed?.start ?? null)}
              onFocus={() => setDismissed(null)}
              onScroll={(e) => backdrop.current?.scrollTo(0, e.currentTarget.scrollTop)}
              placeholder={t("reply.placeholder")}
              rows={5}
              disabled={sending}
            />
            </div>
          ) : (
            <div className="reply-preview">{text.trim() ? <Markdown source={text} me={me} /> : <p className="md-empty">{t("reply.nothing")}</p>}</div>
          )}
          {picking && (
            <MentionList field={field} caret={caret ?? picking.start} id={listId} matches={matches} active={Math.min(active, matches.length - 1)} avatars={item.avatars} onPick={pick} />
          )}
        </div>
      </div>
      {error && (
        <small className="reply-error" role="alert">
          {t("reply.failed", { error })}
        </small>
      )}
      <div className="reply-actions">
        <small>{t("reply.hint")}</small>
        <div className="reply-buttons">
          <CloseButton item={item} withText={!!text.trim()} busy={sending} onAction={(action, reason) => void send({ action, reason })} />
          <button className="btn success" onClick={() => void send()} disabled={!text.trim() || sending} title="⌘↵">
          {sending ? t("reply.sending") : t("reply.send")}
        </button>
        </div>
      </div>
    </section>
  );
}
