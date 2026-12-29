import * as React from 'react';
import { Check, LayoutGrid, Rows3, UsersRound } from 'lucide-react';
import { useT } from 'openfilm/studio/react';
import { presenters, type Presenter } from './lib/presenters';
import { portraitUrl } from './lib/portraits';
import './gallery.css';

const featured = presenters.slice(0, 3);
const orientations = ['all', 'portrait', 'landscape'] as const;
const ratios = { portrait: '9:16', landscape: '16:9' };

export function Gallery({ selected, disabled, choose }: {
  selected?: Presenter; disabled: boolean; choose: (person: Presenter) => void;
}) {
  const t = useT();
  const w = (key: string) => t('plugin.avatar.' + key);
  const [expanded, setExpanded] = React.useState(false);
  const [orientation, setOrientation] = React.useState<typeof orientations[number]>('all');
  const list = React.useRef<HTMLDivElement>(null);
  const id = React.useId();
  const people = expanded ? presenters.filter(p => orientation === 'all' || p.orientation === orientation) : featured;
  const extra = selected && !people.includes(selected);
  function showGallery(open: boolean) {
    setExpanded(open);
    setOrientation('all');
    list.current?.scrollTo(0, 0);
  }
  // The grid changes columns as other desktop panes open. Follow its actual layout.
  function navigate(e: React.KeyboardEvent<HTMLButtonElement>, index: number) {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || !list.current) return;
    const buttons = list.current.querySelectorAll('button');
    const columns = Array.from(buttons).filter(item => item.offsetTop === buttons[0].offsetTop).length;
    const target = ({ ArrowDown: index + columns, ArrowUp: index - columns, ArrowLeft: index - 1,
      ArrowRight: index + 1, Home: 0, End: people.length - 1 } as Record<string, number>)[e.key];
    if (target == null) return;
    e.preventDefault();
    if (!buttons[target]) return;
    buttons[target].focus();
    choose(people[target]);
  }
  return <aside className="av-cast" aria-label={w('library')}>
    <header className="av-bar">
      <h2><UsersRound />{w('library')}</h2>
      <button className="av-link av-more" data-avatar-more="" aria-expanded={expanded} aria-controls={id}
        onClick={() => showGallery(!expanded)}>
        {expanded ? <Rows3 /> : <LayoutGrid />}{w(expanded ? 'fewerPresenters' : 'morePresenters')}
      </button>
    </header>
    {expanded && <div className="av-orientations" role="radiogroup" aria-label={w('orientation')}>
      {orientations.map(option => {
        const label = option === 'all' ? w('morePresenters') : ratios[option];
        const description = option === 'all' ? label : w(option) + ' ' + label;
        return <label key={option} title={description}>
          <input type="radio" name={id} data-avatar-orientation={option} checked={orientation === option}
            aria-label={description} aria-controls={id} onChange={() => {
              setOrientation(option);
              list.current?.scrollTo(0, 0);
            }} />
          <span>{label}</span>
        </label>;
      })}
    </div>}
    <div className="av-gallery" id={id} ref={list} data-expanded={expanded} data-filter={orientation}>
      {people.map((person, index) => (
        <button key={person.id} data-avatar-presenter={person.id} data-orientation={person.orientation} disabled={disabled}
          aria-pressed={selected === person} onClick={() => choose(person)} onKeyDown={e => navigate(e, index)}>
          <img src={portraitUrl(person.id)} alt="" draggable={false} />
          <span className="av-caption"><strong>{w(person.id)}</strong><small>{w(person.id + 'Role')}</small></span>
          <span className="av-ratio" title={w(person.orientation)}>{ratios[person.orientation]}</span>
          {selected === person && <Check />}
        </button>
      ))}
    </div>
    {extra && <button className="av-current" onClick={() => showGallery(true)}>
      <Check size={15} />{w(selected.id)}<small>{w(selected.id + 'Role')}</small>
    </button>}
  </aside>;
}
