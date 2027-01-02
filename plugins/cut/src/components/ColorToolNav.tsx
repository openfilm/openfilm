import { gradeZh } from '../i18n/grading.zh-CN.ts';
import * as React from 'react';
import { Popover } from 'openfilm/studio/ui';
import { ChevronDown, SlidersHorizontal } from 'lucide-react';
import styles from './color-controls.module.css';

// Jump within the existing inspector. In particular, don't remount a tool or discard its draft when navigating.
const shortcuts = [
  ['[data-color-layers]', '色彩', 'Color'],
  ['[data-section="adjust-light"]', '明暗', 'Light'],
  ['[data-section="color-extra"]', '混色', 'Mixer'],
  ['[data-color-scopes]', '示波器', 'Scopes'],
  ['[data-color-preset-panel]', '预设', 'Looks'],
] as const;
const more = [
  ['[data-color-filter-card]', '镜头校色步骤', 'Shot steps'],
  ['[data-wb-card]', '白平衡取样', 'White balance'],
  ['[data-section="color-measured"]', '智能调色与匹配', 'Auto & match'],
  ['[data-exposure-card]', '曝光检查', 'Exposure check'],
  ['[data-meter-card]', '多点测色', 'Color meter'],
  ['[data-section="adjust-effects"]', '效果', 'Effects'],
  ['[data-extra-feature="contrast-pivot"]', '对比度支点', 'Contrast pivot'],
  ['[data-extra-feature="monochrome"]', '自定义黑白', 'Monochrome'],
  ['[data-extra-feature="asc-cdl"]', '导入导出 CDL', 'ASC CDL'],
  ['[data-extra-diagnostics]', '画面诊断', 'Diagnostics'],
  ['[data-extra-consistency]', '一致性检查', 'Consistency'],
  ['[data-color-health]', gradeZh.health, 'Grade health'],
  ['[data-color-match-card]', '参考图匹配', 'Reference match'],
  ['[data-section="color-all"]', '重置与应用', 'Reset & apply'],
] as const;

export function ColorToolNav({ zh }: { zh: boolean }) {
  const bar = React.useRef<HTMLElement>(null);
  const trigger = React.useRef<HTMLButtonElement>(null);
  const [tools, setTools] = React.useState<(typeof more)[number][] | null>(null);
  const [current, setCurrent] = React.useState(0);
  const label = zh ? '更多调色工具' : 'More color tools';

  React.useLayoutEffect(() => {
    const nav = bar.current!;
    const panel = nav.closest('[role="tabpanel"]');
    if (!panel) return;
    const anchors = shortcuts.map(([selector]) => nav.parentElement!.querySelector(selector));
    const track = () => {
      const edge = nav.getBoundingClientRect().bottom + 12;
      const last = panel.scrollTop + panel.clientHeight >= panel.scrollHeight - 1;
      setCurrent(last ? shortcuts.length - 1 : anchors.reduce((index, target, i) =>
        target && target.getBoundingClientRect().top <= edge ? i : index, 0));
    };
    track();
    const resize = new ResizeObserver(track);
    resize.observe(nav.parentElement!);
    panel.addEventListener('scroll', track);
    return () => { resize.disconnect(); panel.removeEventListener('scroll', track); };
  }, []);

  const jump = (selector: string) => {
    const nav = bar.current!;
    const panel = nav.closest('[role="tabpanel"]');
    const target = nav.parentElement!.querySelector<HTMLElement>(selector);
    if (!panel || !target) return;
    setTools(null);
    if (tools) trigger.current?.focus({ preventScroll: true });
    panel.scrollTop += target.getBoundingClientRect().top - nav.getBoundingClientRect().bottom - 6;
  };

  return (
    <nav ref={bar} className={styles.nav} aria-label={zh ? '基础调色工具' : 'Basic grading tools'}>
      {shortcuts.map(([selector, cn, en], i) => (
        <button key={selector} type="button" aria-current={current === i ? 'location' : undefined} onClick={() => jump(selector)}>
          {i === 0 ? <SlidersHorizontal size={13} aria-hidden /> : null}{zh ? cn : en}
        </button>
      ))}
      <Popover open={!!tools} align="end" placement="auto" clampToViewport
        onOpenChange={open => setTools(open ? more.filter(([selector]) => bar.current?.parentElement?.querySelector(selector)) : null)}
        onEscapeKeyDown={() => { setTools(null); trigger.current?.focus({ preventScroll: true }); }}
        trigger={
          <button type="button" ref={trigger} aria-label={label} title={label} aria-expanded={!!tools}>
            {zh ? '更多' : 'More'}<ChevronDown size={12} aria-hidden />
          </button>
        }>
        <div className={styles.tools} role="group" aria-label={label}>
          {tools?.map(([selector, cn, en], i) => (
            <button type="button" key={selector} autoFocus={i === 0} onClick={() => jump(selector)}>{zh ? cn : en}</button>
          ))}
        </div>
      </Popover>
    </nav>
  );
}
