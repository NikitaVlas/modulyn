'use client';

import type { ReactNode } from 'react';
import { useI18n } from '../i18n/client';
import { useBrand } from './brand';
import { Icon } from './icons';

/** Общие элементы интерфейса (Phase 13): крупные области нажатия (44 px), видимый фокус, контраст текста не ниже 4,5:1. */

/** Бренд установки (Phase 11, E4): логотип, если задан, иначе название продукта. */
export function Brand() {
  const { name, logoUrl } = useBrand();
  // eslint-disable-next-line @next/next/no-img-element -- логотип задаётся на сервере установки, оптимизация Next не нужна
  if (logoUrl) return <img src={logoUrl} alt={name} className="h-9 w-auto max-w-[11rem] object-contain" />;
  return <p className="truncate text-lg font-semibold">{name}</p>;
}

export function Centered({ children }: { children: ReactNode }) {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-panel px-4 py-10">
      <div className="w-full max-w-md">{children}</div>
    </main>
  );
}

export function Card({ children }: { children: ReactNode }) {
  return <div className="rounded-xl bg-white p-5 sm:p-7">{children}</div>;
}

export function PageTitle({ children }: { children: ReactNode }) {
  return <h1 className="text-[28px] font-semibold leading-tight tracking-tight break-words">{children}</h1>;
}

export function SectionTitle({ children }: { children: ReactNode }) {
  return <h2 className="text-lg font-semibold">{children}</h2>;
}

export function Notice({ tone = 'error', children }: { tone?: 'error' | 'info'; children: ReactNode }) {
  if (tone === 'error') return <p role="alert" className="rounded-lg bg-danger-soft px-4 py-3 text-[15px] text-danger">{children}</p>;
  return <p role="status" className="flex items-start gap-2.5 rounded-lg bg-ok-soft px-4 py-3 text-[15px] text-ok"><Icon name="check" /><span className="min-w-0">{children}</span></p>;
}

export const inputClass = 'block min-h-11 w-full rounded-lg border border-control bg-white px-3 py-2 text-base text-ink placeholder:text-muted disabled:opacity-60';
export const labelClass = 'block text-sm font-medium';

export function Field({ label, hint, ...input }: { label: string; hint?: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className={labelClass}>
      <span className="mb-1.5 block">{label}</span>
      <input {...input} className={inputClass} />
      {hint && <span className="mt-1.5 block font-normal text-muted">{hint}</span>}
    </label>
  );
}

export type ButtonVariant = 'primary' | 'secondary' | 'quiet' | 'danger';
const VARIANT: Record<ButtonVariant, string> = {
  primary: 'bg-brand px-5 font-semibold text-on-brand hover:bg-brand-hover',
  secondary: 'border border-line-strong bg-white px-4 font-medium text-ink hover:bg-panel',
  quiet: 'px-2.5 font-medium text-brand-text hover:bg-panel',
  danger: 'bg-danger px-5 font-semibold text-white hover:bg-[#861a14]',
};

/** Вид кнопки — общий для <button> и ссылок. */
export function buttonClass(variant: ButtonVariant = 'primary', extra = ''): string {
  return `inline-flex min-h-11 items-center justify-center gap-2 rounded-lg py-2 text-center text-[15px] leading-tight transition-colors disabled:pointer-events-none disabled:opacity-55 ${VARIANT[variant]} ${extra}`;
}

export function Button({ variant = 'primary', full = false, className = '', ...props }: { variant?: ButtonVariant; full?: boolean } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" {...props} className={buttonClass(variant, `${full ? 'w-full' : ''} ${className}`)} />;
}

/** Переключатель «одно из нескольких» или фильтр: нажатый — тёмный. */
export function segmentClass(on: boolean): string {
  return `inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-lg px-3.5 text-[15px] font-medium ${on ? 'bg-ink text-white' : 'text-panel-muted hover:bg-panel'}`;
}

/** Первая загрузка: до ответа сервера неизвестно, что показывать. */
export function Loading() {
  const { t } = useI18n();
  return <Centered><Brand /><p role="status" className="mt-2 text-muted">{t('common.loading')}</p></Centered>;
}
