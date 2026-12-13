/**
 * The models a film was made with, on its publish page (lib/film-models): those chosen as chips, each with its maker's
 * mark and a ×; the models offered (language models, lib/film-model-list) listed by maker under each maker's name, and
 * typing finds among them, each with its maker; Enter or a click adds the one lit, or what was typed as one's own (one line, at most 40 characters) when no
 * model offered is it. Backspace in the empty box takes the last one out. At most 8 (River, 2026-12-10: "pick the models it
 * was made with, several at once… when a model isn't there, a short text of one's own").
 *
 * ModelMark: a model's maker's mark (BrandIcon), for one offered; none for one written by hand.
 */
import * as React from 'react';
import { Plus, X } from 'lucide-react';
import { useT } from '@/i18n';
import { FILM_MODEL_LENGTH, FILM_MODELS_MOST, findModels, hasModel, modelChoice, modelName, withModel, type ModelChoice } from '@/lib/film-models';
import { markOfMaker } from '@/lib/model-boards';
import { logoOf } from '@/lib/maker-logos';
import { BrandIcon } from './BrandIcon';
import styles from './FilmModelField.module.css';

export function ModelMark({ name, size = 16 }: { name: string; size?: number }) {
  const maker = modelChoice(name)?.maker;
  return maker ? <BrandIcon id={markOfMaker(maker)} name={maker} logo={logoOf(maker)} size={size} round /> : null;
}

type Option = { name: string; choice: ModelChoice | null };

export function FilmModelField({ models, onChange, placeholder }: { models: string[]; onChange: (next: string[]) => void; placeholder: string }) {
  const t = useT();
  const [text, setText] = React.useState('');
  const [open, setOpen] = React.useState(false);
  const [lit, setLit] = React.useState(0);
  /* whether the arrows moved the light: with nothing typed, Enter adds only one moved to */
  const [moved, setMoved] = React.useState(false);
  const input = React.useRef<HTMLInputElement>(null);
  const listId = React.useId();
  const typed = text.trim();
  const own = modelName(text);
  const found = open ? findModels(text, models) : [];
  /* what was typed, as one's own, when no model offered is that very name and it is not chosen already */
  const ownToo = open && own && !modelChoice(own) && !hasModel(models, own);
  const options: Option[] = [...found.map((m) => ({ name: m.name, choice: m })), ...(ownToo ? [{ name: own, choice: null }] : [])];
  const at = Math.min(lit, Math.max(0, options.length - 1));
  const full = models.length >= FILM_MODELS_MOST;
  /* a line is lit once something is typed or the arrows or the pointer moved to one: Enter adds that one */
  const lighted = Boolean(typed) || moved;
  /* the list is long: the line the arrows light is kept in sight */
  const list = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => { if (lighted) list.current?.querySelector('[data-active]')?.scrollIntoView({ block: 'nearest' }); }, [at, lighted]);
  React.useEffect(() => { if (list.current) list.current.scrollTop = 0; }, [text]);

  const add = (name: string) => { onChange(withModel(models, name)); setText(''); setLit(0); setMoved(false); };
  const remove = (name: string) => { onChange(models.filter((m) => m !== name)); input.current?.focus(); };
  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && options.length) {
      e.preventDefault();
      setOpen(true);
      setMoved(true);
      setLit((at + (e.key === 'ArrowDown' ? 1 : options.length - 1)) % options.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const pick = typed || moved ? options[at] ?? (own ? { name: own } : null) : null;
      if (pick) add(pick.name);
    } else if (e.key === 'Escape' && open) {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    } else if (e.key === 'Backspace' && !text && models.length) {
      onChange(models.slice(0, -1));
    }
  };

  return (
    <div className={styles.picker} data-film-models="">
      <div className={styles.box} onMouseDown={(e) => { if (e.target === e.currentTarget) { e.preventDefault(); input.current?.focus(); } }}>
        {models.map((name) => (
          <span key={name} className={styles.chip} data-film-model={name}>
            <ModelMark name={name} size={14} />
            <span className={styles.chipName}>{name}</span>
            <button type="button" onClick={() => remove(name)} aria-label={t('filmPublish.modelRemove').replace('{name}', name)}><X size={12} aria-hidden /></button>
          </span>
        ))}
        {full ? <span className={styles.full}>{t('filmPublish.modelsFull').replace('{max}', String(FILM_MODELS_MOST))}</span> : (
          <input ref={input} value={text} maxLength={FILM_MODEL_LENGTH} spellCheck={false} autoComplete="off"
            placeholder={models.length ? t('filmPublish.modelsMore') : placeholder}
            role="combobox" aria-label={t('filmPublish.models')} aria-autocomplete="list" aria-controls={listId}
            aria-expanded={open && options.length > 0} aria-activedescendant={open && options.length && lighted ? `${listId}-${at}` : undefined}
            onChange={(e) => { setText(e.target.value); setOpen(true); setLit(0); setMoved(false); }}
            onFocus={() => setOpen(true)} onBlur={() => { setOpen(false); setMoved(false); }} onKeyDown={onKey} data-film-models-input="" />
        )}
      </div>
      {open && !full && options.length ? (
        /* the list keeps the box's focus: a click on a line adds it */
        <div ref={list} id={listId} role="listbox" aria-label={t('filmPublish.models')} className={`of-menu ${styles.list}`} onMouseDown={(e) => e.preventDefault()} data-film-models-list="">
          {options.map((o, i) => (
            <React.Fragment key={`${o.choice ? 'm' : 'own'}:${o.name}`}>
              {!typed && o.choice && o.choice.maker !== options[i - 1]?.choice?.maker ? <div role="presentation" className="of-menu-header">{o.choice.maker}</div> : null}
              <div id={`${listId}-${i}`} role="option" aria-selected={lighted && i === at} data-active={(lighted && i === at) || undefined} className="of-menu-item"
                onMouseMove={() => { if (i !== at) { setLit(i); setMoved(true); } }} onClick={() => add(o.name)} data-film-model-option={o.choice ? o.name : 'own'}>
                <span className="of-menu-icon">{o.choice ? <ModelMark name={o.name} size={16} /> : <Plus aria-hidden />}</span>
                <span className={styles.optionName}>{o.choice ? o.name : t('filmPublish.modelsCustom').replace('{name}', o.name)}</span>
                {o.choice && typed ? <span className="of-menu-hint">{o.choice.maker}</span> : null}
              </div>
            </React.Fragment>
          ))}
        </div>
      ) : null}
    </div>
  );
}
