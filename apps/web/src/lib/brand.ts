import type { BrandConfig } from '../components/brand';

/**
 * Бренд установки из окружения сервера (Phase 11, E4). Без настройки — Modulyn.
 * BRAND_NAME — название продукта (шапка, вход, вкладка браузера); BRAND_COLOR — #RRGGBB;
 * BRAND_LOGO_URL — путь на этом же сайте (/brand/logo.svg) или https-адрес. Неверные значения игнорируются.
 */
export function serverBrand(): BrandConfig & { colors: BrandColors } {
  const name = (process.env.BRAND_NAME ?? '').trim().slice(0, 60) || 'Modulyn';
  const color = /^#[0-9a-f]{6}$/i.test(process.env.BRAND_COLOR ?? '') ? process.env.BRAND_COLOR! : '#115e59';
  const logo = (process.env.BRAND_LOGO_URL ?? '').trim();
  const logoUrl = /^\/[A-Za-z0-9._/-]+$/.test(logo) || /^https:\/\/[^\s"'<>]+$/.test(logo) ? logo : null;
  return { name, colors: brandColors(color), logoUrl };
}

export interface BrandColors { brand: string; onBrand: string; hover: string; text: string }

const PANEL = '#eef3f2';
const channels = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));

/** Контраст двух цветов по WCAG 2: от 1 до 21; для обычного текста нужно не меньше 4,5. */
export function contrast(a: string, b: string): number {
  const luminance = (hex: string) => channels(hex)
    .map(v => v / 255).map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i]!, 0);
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light! + 0.05) / (dark! + 0.05);
}

function mix(a: string, b: string, share: number): string {
  const other = channels(b);
  return '#' + channels(a).map((v, i) => Math.round(v * (1 - share) + other[i]! * share).toString(16).padStart(2, '0')).join('');
}

/**
 * Производные цвета бренда (Phase 13): компания может выбрать и светлый цвет, поэтому текст на нём — белый или чёрный,
 * что читается лучше, а ссылки при необходимости темнее самого бренда. Один из двух цветов текста всегда даёт 4,5:1.
 */
export function brandColors(brand: string): BrandColors {
  const onBrand = contrast(brand, '#ffffff') >= 4.5 ? '#ffffff' : '#000000';
  let text = brand;
  for (let share = 0.1; contrast(text, PANEL) < 4.5; share += 0.1) text = mix(brand, '#000000', share);
  return { brand, onBrand, hover: mix(brand, onBrand === '#ffffff' ? '#000000' : '#ffffff', 0.2), text };
}
