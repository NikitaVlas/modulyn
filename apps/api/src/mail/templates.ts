import { formatDay, translate, type Locale, type MessageKey, type Params } from '@modulyn/i18n';
import type { MailBrand } from '../config/environment.js';
import type { MailKind, MailLead } from '../database/notifications-store.service.js';
import type { MailMessage } from './mail.service.js';

/**
 * Тексты писем (Phase 10, I4): язык письма передаётся явно — это язык получателя (сброс пароля)
 * или пригласившего (приглашение), а не язык текущего запроса. Только имя компании, имя приглашающего
 * и ссылка; никаких других персональных данных. Каждое письмо — и текстовая, и HTML-версия.
 * Phase 11 (E4): название и цвет бренда установки; без настройки — Modulyn.
 */
const DEFAULT_BRAND: MailBrand = { name: 'Modulyn', color: '#115e59' };

function escape(value: string): string {
  return value.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
}

function html(locale: Locale, brand: MailBrand, title: string, paragraphs: string[], link: string, button: string, footer: string): string {
  const color = /^#[0-9a-f]{6}$/i.test(brand.color) ? brand.color : DEFAULT_BRAND.color;
  return `<!doctype html><html lang="${locale}"><body style="margin:0;background:#f5f6f2;font-family:Arial,Helvetica,sans-serif;color:#17272c">
<div style="max-width:520px;margin:0 auto;padding:32px 20px">
<p style="font-size:12px;letter-spacing:3px;font-weight:bold;text-transform:uppercase;color:${color}">${escape(brand.name)}</p>
<h1 style="font-size:22px">${escape(title)}</h1>
${paragraphs.map(p => `<p style="line-height:1.6">${escape(p)}</p>`).join('\n')}
<p style="margin:28px 0"><a href="${escape(link)}" style="background:${color};color:#fff;padding:12px 20px;border-radius:6px;text-decoration:none">${escape(button)}</a></p>
<p style="font-size:13px;color:#555;line-height:1.6">${escape(translate(locale, 'mail.linkFallback'))}<br><span style="word-break:break-all">${escape(link)}</span></p>
<p style="font-size:13px;color:#555;line-height:1.6">${escape(footer)}</p>
</div></body></html>`;
}

function build(locale: Locale, brand: MailBrand, to: string, link: string, keys: { title: MessageKey; lines: MessageKey[]; button: MessageKey; footer: MessageKey }, params: Params): MailMessage {
  const tr = (key: MessageKey) => translate(locale, key, { ...params, brand: brand.name });
  const title = tr(keys.title);
  const lines = keys.lines.map(tr);
  const button = tr(keys.button);
  const footer = tr(keys.footer);
  return {
    to, subject: title,
    text: `${title}\n\n${lines.join('\n')}\n\n${button}: ${link}\n\n${footer}\n`,
    html: html(locale, brand, title, lines, link, button, footer),
  };
}

export function invitationMail(input: { to: string; companyName: string; inviterName: string | null; link: string; locale: Locale; brand?: MailBrand }): MailMessage {
  return build(input.locale, input.brand ?? DEFAULT_BRAND, input.to, input.link, {
    title: 'mail.inviteTitle', lines: [input.inviterName ? 'mail.inviteBy' : 'mail.inviteAnon', 'mail.inviteValidity'],
    button: 'mail.inviteButton', footer: 'mail.inviteFooter',
  }, { company: input.companyName, inviter: input.inviterName ?? '' });
}

export function passwordResetMail(input: { to: string; link: string; locale: Locale; brand?: MailBrand }): MailMessage {
  return build(input.locale, input.brand ?? DEFAULT_BRAND, input.to, input.link, {
    title: 'mail.resetTitle', lines: ['mail.resetLine1', 'mail.resetLine2'], button: 'mail.resetButton', footer: 'mail.resetFooter',
  }, {});
}

interface LeadsMailInput {
  to: string; locale: Locale; kind: MailKind; companyName: string; origin: string; today: Date; brand?: MailBrand;
  leads: MailLead[]; total: number; unanswered: MailLead[]; unansweredTotal: number;
}

const LEADS_TITLE: Record<MailKind, MessageKey> = { NEW_LEAD: 'mail.newLeadTitle', ASSIGNED: 'mail.assignedTitle', DAILY: 'mail.dailyTitle' };

/**
 * Письма о заявках (Phase 12, N9): только имя и ссылка — без телефона, email, сообщения и заметок.
 * Имя не попадает в тему письма (её видно на экране блокировки) и экранируется: его вводит посетитель сайта.
 */
export function leadsMail(input: LeadsMailInput): MailMessage {
  const { locale, origin } = input;
  const brand = input.brand ?? DEFAULT_BRAND;
  const tr = (key: MessageKey, params: Params = {}) => translate(locale, key, { ...params, brand: brand.name, company: input.companyName });
  const blocks = [
    { title: input.kind === 'DAILY' ? tr('mail.dailyDue') : null, leads: input.leads, total: input.total },
    { title: tr('mail.dailyUnanswered'), leads: input.unanswered, total: input.unansweredTotal },
  ].filter(b => b.total > 0).map(b => ({
    title: b.title,
    lines: b.leads.map(l => ({
      name: l.name.replace(/\s+/g, ' '), link: `${origin}/leads/${l.id}`,
      note: input.kind === 'DAILY' && l.nextContactOn && l.nextContactOn < input.today ? tr('mail.overdueSince', { date: formatDay(locale, l.nextContactOn) }) : null,
    })),
    more: b.total > b.leads.length ? tr('mail.moreLeads', { count: b.total - b.leads.length }) : null,
  }));
  const title = tr(LEADS_TITLE[input.kind]);
  const button = { text: tr('mail.openCrm'), link: input.kind === 'DAILY' ? origin + '/' : origin + '/leads' };
  const footer = tr('mail.settingsFooter');
  const settings = origin + '/notifications';
  const text = [title, ...blocks.map(b => [
    ...(b.title ? [b.title] : []), ...b.lines.map(l => `- ${l.name}${l.note ? ` (${l.note})` : ''}: ${l.link}`), ...(b.more ? [b.more] : []),
  ].join('\n')), `${button.text}: ${button.link}`, `${footer} ${settings}`].join('\n\n') + '\n';
  const color = /^#[0-9a-f]{6}$/i.test(brand.color) ? brand.color : DEFAULT_BRAND.color;
  const body = blocks.map(b => `${b.title ? `<h2 style="font-size:16px;margin:24px 0 8px">${escape(b.title)}</h2>` : ''}
<ul style="padding-left:18px;line-height:1.8">${b.lines.map(l => `<li><a href="${escape(l.link)}" style="color:${color}">${escape(l.name)}</a>${l.note ? ` <span style="color:#b91c1c">${escape(l.note)}</span>` : ''}</li>`).join('')}</ul>
${b.more ? `<p>${escape(b.more)}</p>` : ''}`).join('\n');
  return {
    to: input.to, subject: title, text,
    html: `<!doctype html><html lang="${locale}"><body style="margin:0;background:#f5f6f2;font-family:Arial,Helvetica,sans-serif;color:#17272c">
<div style="max-width:520px;margin:0 auto;padding:32px 20px">
<p style="font-size:12px;letter-spacing:3px;font-weight:bold;text-transform:uppercase;color:${color}">${escape(brand.name)}</p>
<h1 style="font-size:22px">${escape(title)}</h1>
${body}
<p style="margin:28px 0"><a href="${escape(button.link)}" style="background:${color};color:#fff;padding:12px 20px;border-radius:6px;text-decoration:none">${escape(button.text)}</a></p>
<p style="font-size:13px;color:#555;line-height:1.6">${escape(footer)} <a href="${escape(settings)}" style="color:#555">${escape(settings)}</a></p>
</div></body></html>`,
  };
}
