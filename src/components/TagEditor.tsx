import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Tags, X } from 'lucide-react';

import { addTag, sameTags, suggestTags, TAG_SEPARATOR } from '../lib/tags';

interface TagEditorProps {
  tags: string[];
  knownTags: readonly string[];
  onChange: (tags: string[]) => void;
  placeholder?: string;
  autoFocus?: boolean;
  commitOnBlur?: boolean;
  backspaceRemovesLast?: boolean;
  onDone?: () => void;
  onQueryChange?: (query: string) => void;
}

export function TagEditor({
  tags,
  knownTags,
  onChange,
  placeholder,
  autoFocus,
  commitOnBlur,
  backspaceRemovesLast,
  onDone,
  onQueryChange,
}: TagEditorProps) {
  const { t } = useTranslation();
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQueryState] = useState('');
  const setQuery = (value: string) => {
    setQueryState(value);
    onQueryChange?.(value);
  };
  const [focused, setFocused] = useState(false);
  const [highlight, setHighlight] = useState(-1);

  const trimmed = query.trim();
  const matches = suggestTags(knownTags, tags, query);
  const exact = matches.some((tag) => tag.toLocaleLowerCase() === trimmed.toLocaleLowerCase())
    || tags.some((tag) => tag.toLocaleLowerCase() === trimmed.toLocaleLowerCase());
  const options = trimmed && !exact
    ? [...matches, null]
    : matches;
  const open = focused && options.length > 0;

  function commit(value: string) {
    const next = addTag(tags, knownTags, value);
    if (next.length !== tags.length) onChange(next);
    setQuery('');
    setHighlight(-1);
  }

  function applyInput(value: string) {
    const parts = value.split(TAG_SEPARATOR);
    const rest = parts.pop() ?? '';
    if (parts.length) {
      let next = tags;
      for (const part of parts) next = addTag(next, knownTags, part);
      if (next.length !== tags.length) onChange(next);
    }
    setQuery(rest);
    setHighlight(-1);
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!options.length) return;
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setHighlight((h) => (h + step + options.length) % options.length);
      return;
    }
    if (e.key === 'Enter' || e.key === ',' || (e.key === 'Tab' && highlight >= 0)) {
      const picked = highlight >= 0 ? options[highlight] : undefined;
      const value = picked ?? trimmed;
      if (!value) {
        if (e.key === 'Enter') onDone?.();
        return;
      }
      e.preventDefault();
      commit(value);
      return;
    }
    if (backspaceRemovesLast && e.key === 'Backspace' && !query && tags.length) {
      onChange(tags.slice(0, -1));
    }
  }

  return (
    <div className="gf-tag-editor" onClick={(e) => e.stopPropagation()}>
      <div className="gf-tag-editor-field">
        {tags.map((tag) => (
          <span key={tag} className="gf-tag-token">
            {tag}
            <button
              type="button"
              aria-label={t('mods.tags.remove', { tag })}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                onChange(tags.filter((x) => x !== tag));
                inputRef.current?.focus();
              }}
            >
              <X size={10} />
            </button>
          </span>
        ))}
        <input
          ref={inputRef}
          value={query}
          autoFocus={autoFocus}
          spellCheck={false}
          autoCorrect="off"
          autoCapitalize="off"
          autoComplete="off"
          placeholder={tags.length ? undefined : placeholder ?? t('mods.tags.inputPlaceholder')}
          aria-label={t('mods.tags.inputPlaceholder')}
          role="combobox"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          aria-autocomplete="list"
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false);
            if (commitOnBlur && trimmed) commit(trimmed);
          }}
          onChange={(e) => {
            if ((e.nativeEvent as InputEvent).isComposing) {
              setQuery(e.target.value);
              return;
            }
            applyInput(e.target.value);
          }}
          onCompositionEnd={(e) => applyInput(e.currentTarget.value)}
          onKeyDown={onKeyDown}
        />
      </div>
      {open && (
        <ul id={listId} role="listbox" className="gf-tag-suggest">
          {options.map((option, index) => (
            <li
              key={option ?? '\0new'}
              role="option"
              aria-selected={index === highlight}
              className={index === highlight ? 'is-active' : undefined}
              onMouseDown={(e) => {
                e.preventDefault();
                commit(option ?? trimmed);
              }}
            >
              {option ?? t('mods.tags.create', { tag: trimmed })}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

interface TagQuickEditProps {
  tags: string[];
  knownTags: readonly string[];
  onSave: (tags: string[]) => Promise<void> | void;
  onOpenChange?: (open: boolean) => void;
}

const POPUP_ROOM_PX = 300;

export function TagQuickEdit({ tags, knownTags, onSave, onOpenChange }: TagQuickEditProps) {
  const { t } = useTranslation();
  const [draft, setDraftState] = useState<string[] | null>(null);
  const [placeTop, setPlaceTop] = useState(false);
  const draftRef = useRef<string[] | null>(null);
  const pending = useRef('');
  const original = useRef<string[]>([]);
  const inFlight = useRef<string[] | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const latest = useRef({ onSave, onOpenChange, knownTags });
  latest.current = { onSave, onOpenChange, knownTags };
  const open = draft !== null;

  function setDraft(next: string[] | null) {
    draftRef.current = next;
    setDraftState(next);
  }

  function close(keepPending: boolean) {
    const current = draftRef.current;
    if (!current) return;
    const next = keepPending && pending.current.trim()
      ? addTag(current, latest.current.knownTags, pending.current)
      : current;
    pending.current = '';
    setDraft(null);
    if (sameTags(next, original.current)) return;
    inFlight.current = next;
    const done = () => {
      if (inFlight.current === next) inFlight.current = null;
    };
    Promise.resolve()
      .then(() => latest.current.onSave(next))
      .then(done, done);
  }

  function openPopup(button: HTMLButtonElement) {
    const base = inFlight.current ?? tags;
    original.current = [...base];
    const rect = button.getBoundingClientRect();
    const below = window.innerHeight - rect.bottom;
    setPlaceTop(below < POPUP_ROOM_PX && rect.top > below);
    setDraft([...base]);
  }

  useEffect(() => {
    latest.current.onOpenChange?.(open);
  }, [open]);

  useEffect(() => () => {
    close(true);
    latest.current.onOpenChange?.(false);
  }, []);

  useEffect(() => {
    if (!open) return;
    function onKey(e: globalThis.KeyboardEvent) {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Escape') close(false);
    }
    function onDown(e: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) close(true);
    }
    window.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onDown);
    };
  });

  return (
    <div
      ref={wrapRef}
      className={open ? 'gf-kebab-wrap gf-kebab-open gf-tag-quick' : 'gf-kebab-wrap gf-tag-quick'}
      onClick={(e) => e.stopPropagation()}
      onBlur={(e) => {
        if (open && !e.currentTarget.contains(e.relatedTarget as Node | null)) close(true);
      }}
    >
      <button
        type="button"
        className="gf-tag-quick-btn"
        title={t('mods.tags.edit')}
        aria-label={t('mods.tags.edit')}
        aria-expanded={open}
        onClick={(e) => (open ? close(true) : openPopup(e.currentTarget))}
      >
        <Tags size={10} />+
      </button>
      {open && (
        <div
          className={placeTop ? 'gf-kebab gf-kebab-top gf-tag-pop' : 'gf-kebab gf-tag-pop'}
          role="dialog"
          aria-label={t('mods.tags.edit')}
        >
          <TagEditor
            tags={draft}
            knownTags={knownTags}
            onChange={setDraft}
            onDone={() => close(false)}
            onQueryChange={(q) => {
              pending.current = q;
            }}
            autoFocus
          />
        </div>
      )}
    </div>
  );
}
