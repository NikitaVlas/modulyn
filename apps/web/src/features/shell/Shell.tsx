'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import type { ModuleKey, TenantMeResponse } from '@modulyn/contracts';
import { Icon, type IconName } from '../../components/icons';
import { useBrand } from '../../components/brand';
import { Brand } from '../../components/ui';
import { useI18n } from '../../i18n/client';

export type NavKey = 'home' | 'leads' | 'lead-new' | 'settings' | 'users' | 'forms';
interface Item { key: NavKey; href: string; icon: IconName; label: string; count?: number }

/** Свёрнута ли панель — личный выбор в этом браузере (U2); без доступа к хранилищу панель просто развёрнута. */
const STORAGE_KEY = 'modulyn.menu';
function readCollapsed(): boolean {
  try { return localStorage.getItem(STORAGE_KEY) === 'collapsed'; } catch { return false; }
}

/**
 * Каркас CRM компании (Phase 13, U2–U5): боковая панель, на телефоне — четыре кнопки снизу и то же меню во весь экран.
 * Показывается только после загрузки пользователя, то есть всегда в браузере: localStorage можно читать сразу.
 */
export function Shell({ me, modules, current, newLeads, onSignOut, children }: {
  me: TenantMeResponse; modules: ModuleKey[]; current: NavKey; newLeads: number; onSignOut: () => void; children: ReactNode;
}) {
  const { t } = useI18n();
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const drawer = useRef<HTMLDialogElement>(null);
  const hasLeads = modules.includes('leads');

  function toggle() {
    setCollapsed(!collapsed);
    try { localStorage.setItem(STORAGE_KEY, collapsed ? 'expanded' : 'collapsed'); } catch { /* выбор не запомнится — не страшно */ }
  }

  // Телефон повернули или окно расширили: появилась боковая панель, открытое меню больше не нужно.
  useEffect(() => {
    const wide = window.matchMedia('(min-width: 48rem)');
    const close = () => { if (wide.matches) drawer.current?.close(); };
    wide.addEventListener('change', close);
    return () => wide.removeEventListener('change', close);
  }, []);

  const main: Item[] = [
    { key: 'home', href: '/', icon: 'home', label: t('nav.home') },
    ...(hasLeads ? [{ key: 'leads', href: '/leads', icon: 'leads', label: t('nav.leads'), count: newLeads } as const] : []),
    { key: 'settings', href: '/settings', icon: 'settings', label: t('nav.settings') },
  ];
  // Пункты только для администратора; доступ к разделам всё равно проверяет сервер (5.5).
  const admin: Item[] = me.role !== 'TENANT_ADMIN' ? [] : [
    { key: 'users', href: '/users', icon: 'users', label: t('nav.users') },
    ...(hasLeads ? [{ key: 'forms', href: '/forms', icon: 'intake', label: t('nav.intake') } as const] : []),
  ];
  const bar: Item[] = [
    main[0]!,
    ...(hasLeads ? [main[1]!, { key: 'lead-new', href: '/leads/new', icon: 'plus', label: t('nav.add') } as const] : []),
  ];
  const menu = { me, main, admin, current, onSignOut };

  return (
    <div className="min-h-dvh md:flex">
      <a href="#content" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-20 focus:rounded-lg focus:bg-ink focus:px-4 focus:py-3 focus:text-white">{t('nav.skip')}</a>
      <aside className={`sticky top-0 hidden h-dvh shrink-0 flex-col overflow-y-auto bg-panel p-3 md:flex ${collapsed ? 'w-[68px]' : 'w-[248px]'}`}>
        <Menu {...menu} wide={!collapsed} button={{ icon: 'panel', label: t(collapsed ? 'nav.expand' : 'nav.collapse'), onClick: toggle, expanded: !collapsed }} />
      </aside>
      <dialog ref={drawer} aria-label={t('nav.menu')} className="m-0 h-dvh max-h-none w-full max-w-none bg-panel text-ink">
        <div className="flex min-h-full flex-col p-3">
          <Menu {...menu} wide button={{ icon: 'close', label: t('nav.closeMenu'), onClick: () => drawer.current?.close() }} onNavigate={() => drawer.current?.close()} />
        </div>
      </dialog>

      <main id="content" tabIndex={-1} className="min-w-0 flex-1 px-4 pb-28 pt-5 outline-none md:px-10 md:pb-12 md:pt-8">
        <div className="mx-auto max-w-[1120px]">{children}</div>
      </main>

      <nav aria-label={t('nav.quick')} className="fixed inset-x-0 bottom-0 z-10 grid auto-cols-fr grid-flow-col border-t border-line bg-white pb-[env(safe-area-inset-bottom)] md:hidden">
        {bar.map(i => (
          <Link key={i.key} href={i.href} aria-current={current === i.key ? 'page' : undefined} className={`${BAR} ${current === i.key ? 'font-semibold text-brand-text' : 'text-panel-muted'}`}>
            <Icon name={i.icon} size={22} />{i.label}
          </Link>
        ))}
        <button type="button" onClick={() => drawer.current?.showModal()} className={`${BAR} text-panel-muted`}><Icon name="menu" size={22} />{t('nav.menu')}</button>
      </nav>
    </div>
  );
}

const BAR = 'flex min-h-[58px] flex-col items-center justify-center gap-0.5 px-1 text-[13px] font-medium -outline-offset-4';
const ICON_BUTTON = 'grid size-11 shrink-0 place-items-center rounded-lg text-panel-muted hover:bg-panel-active hover:text-ink';

/** Первые буквы имени и фамилии. */
function initials(name: string): string {
  const words = name.trim().split(/\s+/);
  return [words[0], words.length > 1 ? words.at(-1) : undefined].map(w => [...(w ?? '')][0] ?? '').join('').toUpperCase();
}

function Menu({ me, main, admin, current, onSignOut, wide, button, onNavigate }: {
  me: TenantMeResponse; main: Item[]; admin: Item[]; current: NavKey; onSignOut: () => void; wide: boolean;
  button: { icon: IconName; label: string; onClick: () => void; expanded?: boolean }; onNavigate?: () => void;
}) {
  const { t } = useI18n();
  const item = (i: Item) => {
    const active = i.key === current || (i.key === 'leads' && current === 'lead-new');
    const countLabel = i.count ? t('nav.newLeads', { count: i.count }) : undefined;
    return (
      <li key={i.key}>
        <Link href={i.href} onClick={() => onNavigate?.()} aria-current={active ? 'page' : undefined} title={wide ? undefined : i.label}
          className={`relative flex min-h-11 items-center gap-3 rounded-lg text-[15px] ${wide ? 'px-3' : 'justify-center'} ${active ? 'bg-panel-active font-semibold text-ink' : 'font-medium text-panel-muted hover:bg-panel-active/60 hover:text-ink'}`}>
          <Icon name={i.icon} />
          <span className={wide ? 'min-w-0 flex-1 hyphens-auto' : 'sr-only'}>{i.label}</span>
          {countLabel && (
            <span className={wide ? 'min-w-6 rounded-full bg-brand px-1.5 py-px text-center text-[13px] font-semibold text-on-brand' : 'absolute right-1.5 top-1.5 size-2.5 rounded-full bg-brand'}>
              <span aria-hidden="true">{wide ? i.count : ''}</span><span className="sr-only">{countLabel}</span>
            </span>
          )}
        </Link>
      </li>
    );
  };

  return (
    <>
      <div className="mb-4 flex min-h-11 items-center justify-between gap-2">
        {wide && <div className="min-w-0 pl-3"><CompanyName name={me.tenant.displayName} /></div>}
        <button type="button" aria-label={button.label} title={button.label} aria-expanded={button.expanded} onClick={button.onClick} className={ICON_BUTTON}><Icon name={button.icon} /></button>
      </div>
      <nav aria-label={t('nav.main')} className="flex-1">
        <ul className="space-y-1">{main.map(item)}</ul>
        {admin.length > 0 && (
          <>
            {wide ? <p className="px-3 pb-1 pt-5 text-[13px] text-panel-muted">{t('nav.adminGroup')}</p> : <div className="mx-2 my-3 h-px bg-panel-active" />}
            <ul aria-label={t('nav.adminGroup')} className="space-y-1">{admin.map(item)}</ul>
          </>
        )}
      </nav>
      <div className={`mt-4 flex items-center gap-1 border-t border-panel-active pt-3 ${wide ? '' : 'flex-col'}`}>
        <Link href="/settings" onClick={() => onNavigate?.()} title={wide ? undefined : me.user.name} className="flex min-h-12 min-w-0 flex-1 items-center gap-2.5 rounded-lg p-1 hover:bg-panel-active/60">
          <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-full bg-brand text-sm font-semibold text-on-brand">{initials(me.user.name)}</span>
          <span className={wide ? 'min-w-0 text-sm leading-snug' : 'sr-only'}>
            <span className="block truncate font-semibold">{me.user.name}</span> <span className="block text-panel-muted">{t(`role.${me.role}` as const)}</span>
          </span>
        </Link>
        <button type="button" aria-label={t('common.signOut')} title={t('common.signOut')} onClick={onSignOut} className={ICON_BUTTON}><Icon name="signOut" /></button>
      </div>
    </>
  );
}

/** Название компании; бренд установки — над ним, если он другой (или логотип). */
function CompanyName({ name }: { name: string }) {
  const brand = useBrand();
  if (brand.logoUrl) return <><Brand /><p className="mt-1 truncate text-sm text-panel-muted">{name}</p></>;
  return <p className="truncate text-lg font-semibold" title={name}>{name}</p>;
}
