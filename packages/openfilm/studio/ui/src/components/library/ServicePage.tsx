/**
 * A service provider's page in the Community (its Providers: the services that make media with the person's own key):
 * what it is, Install or Uninstall, its key once installed, and every kind it makes with its models. Installed, it is
 * one of the person's services (Settings › Services' chips, the model menus); uninstalled, no longer, its key
 * forgotten. Services shown as one (Volcengine's Ark and Doubao Speech, by their plugins' `group`) are one page, a part
 * for each key (lib/providers PROVIDER_GROUPS).
 *
 *   open(`${SERVICE_PAGE}elevenlabs`)   from the Community's Providers
 */
import * as React from 'react';
import { Globe, Plug, Tag, Trash2 } from 'lucide-react';
import type { ContextMenuEntry } from '../ContextMenu';
import { useLanguage, useT } from '@/i18n';
import { foldGroups, isInstalled, membersOf, providerAbout, siteOf, useProviders } from '@/lib/providers';
import { ProviderMark } from '../settings/ProviderMark';
import { Connection, ProviderMakes } from '../settings/ProvidersSection';
import { useInSidePage } from '../SidePage';
import { DocSection } from './DocSections';
import { MediaStage, PluginPoster, SideBlock, SideRows, WorkButton, WorkMore, WorkPage } from './WorkPage';

export const SERVICE_PAGE = 'service:';

export function ServicePage({ id, onBack }: { id: string; onBack: () => void }) {
  const t = useT();
  const language = useLanguage();
  const hook = useProviders();
  const inPage = useInSidePage();
  /* where its key is added, its Add a key's way down to it */
  const keyAt = React.useRef<HTMLDivElement>(null);
  const members = membersOf(id, hook.state?.providers ?? []);
  if (!members.length) return null;
  const provider = foldGroups(members)[0]!;
  const installed = isInstalled(hook.state, provider);
  const busy = members.some((m) => hook.busy === m.id);
  const each = (act: (id: string) => Promise<boolean>) => async () => { for (const m of members) await act(m.id); };
  const site = siteOf(provider);
  const makes = provider.verbs.filter((v) => v !== 'voice' && v !== 'web-fetch').map((v) => t(`settings.providers.verbs.${v}`));
  const problem = hook.problem && members.some((m) => m.id === hook.problemFor) ? hook.problem : null;
  /* the next step: Install; once the person's, Add a key (Connect, for one that takes none) until it is connected */
  const connected = members.some((m) => m.source);
  const main = !installed
    ? <WorkButton busy={busy} data-service-install="" onClick={() => void each(hook.install)()}>{t('assetDrawer.serviceInstall')}</WorkButton>
    : !connected ? <WorkButton data-service-add-key="" onClick={() => keyAt.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })}>{t(provider.keyless ? 'assetDrawer.connectorConnect' : 'settings.providers.addKey')}</WorkButton>
    : null;
  const more: ContextMenuEntry[] = installed ? [{ id: 'uninstall', label: t('assetDrawer.serviceUninstall'), icon: <Trash2 size={15} />, danger: true, onSelect: () => { void each(hook.uninstall)(); } }] : [];
  const link = (href: string, text: string) => <a href={href} target="_blank" rel="noreferrer" className="text-[var(--text)] underline-offset-2 hover:underline">{text}</a>;
  return (
    <WorkPage data={{ 'data-service-page': id }} scrollKey={id} {...(inPage ? {} : { onBack })}
      head={{
        name: provider.name,
        mark: <ProviderMark id={id} size={64} />,
        title: provider.name,
        facts: [{ key: 'kind', icon: Plug, text: t('assetDrawer.serviceKind') }],
        actions: <>{main}{more.length ? <WorkMore items={more} /> : null}</>,
        status: !installed ? undefined : connected ? t('assetDrawer.connectorConnected') : t('assetDrawer.stateInstalled'),
        notice: problem ? <p role="alert" className="text-[13.5px] text-[var(--warn)]">{problem}</p> : undefined,
      }}
      media={<MediaStage><PluginPoster mark={<ProviderMark id={id} size={128} />} glow={<ProviderMark id={id} size={128} />} points={makes} /></MediaStage>}
      bar={main ?? undefined}
      side={(
        <SideBlock title={t('work.details')} data="details">
          <SideRows rows={[
            { key: 'kind', icon: Plug, text: t('assetDrawer.serviceKind'), note: t('assetDrawer.serviceKindNote') },
            site ? { key: 'site', icon: Globe, text: link(`https://${site}`, site) } : null,
            provider.pricingUrl ? { key: 'pricing', icon: Tag, text: link(provider.pricingUrl, t('settings.providers.pricing')) } : null,
          ]} />
        </SideBlock>
      )}>
      <div className="flex max-w-[760px] flex-col" data-service-about="">
        <p className="mb-8 text-[16px] leading-[1.7] text-[var(--text)]">{members.map((m) => providerAbout(m, language) ?? t(`settings.providers.about.${m.id}`)).join(' ')}</p>
        {/* installed: its key here, a part for each key it takes */}
        {installed ? (
          <div ref={keyAt}><DocSection title={t('assetDrawer.serviceKey')}>
            <div className="mt-4 flex flex-col gap-3">
              {members.map((m) => (
                <div key={m.id} data-service-part={m.id} className="rounded-[10px] border border-[var(--border)] px-4 py-3">
                  <Connection provider={m} hook={hook} header={(status, action) => (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span className="min-w-0 flex-1 text-[14.5px] text-[var(--text)]">{members.length > 1 ? t(`settings.providers.parts.${m.id}`) : m.name}</span>
                      {action}
                      <span className="w-full text-[13px] text-[var(--text-muted)]">{status}</span>
                    </div>
                  )} />
                </div>
              ))}
            </div>
          </DocSection></div>
        ) : null}
        <DocSection title={t('settings.providers.makes')}>
          <div className="mt-3"><ProviderMakes provider={provider} /></div>
        </DocSection>
      </div>
    </WorkPage>
  );
}
