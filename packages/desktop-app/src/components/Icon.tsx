import { BrandMark } from './BrandMark';

export type IconName =
  | 'mark'
  | 'overview'
  | 'scan'
  | 'results'
  | 'shield'
  | 'shieldCheck'
  | 'lock'
  | 'check'
  | 'chevronDown'
  | 'alert'
  | 'file'
  | 'play'
  | 'gear'
  | 'chart'
  | 'key'
  | 'eye'
  | 'plus'
  | 'x'
  | 'more'
  | 'grip'
  // Stitch Material Symbols names, usable directly in reshelled screens.
  | 'dashboard'
  | 'radar'
  | 'formatList'
  | 'visibility'
  | 'barChart'
  | 'settings'
  | 'security'
  | 'bookmark'
  | 'contentCopy'
  | 'description'
  | 'accountTree'
  | 'difference'
  | 'fingerprint'
  | 'summarize'
  | 'restartAlt'
  | 'save'
  | 'warning'
  | 'verifiedUser'
  | 'terminal'
  | 'explore';

/**
 * Icon glyphs are Material Symbols ligatures, exactly as the stitch
 * screens render them (`<span class="material-symbols-outlined">name</span>`).
 * Legacy names keep working and map to their stitch glyph.
 */
const GLYPHS: Record<Exclude<IconName, 'mark'>, string> = {
  overview: 'dashboard',
  dashboard: 'dashboard',
  scan: 'radar',
  radar: 'radar',
  results: 'format_list_bulleted',
  formatList: 'format_list_bulleted',
  shield: 'shield',
  shieldCheck: 'verified_user',
  verifiedUser: 'verified_user',
  lock: 'lock',
  check: 'check',
  chevronDown: 'expand_more',
  alert: 'warning',
  warning: 'warning',
  file: 'description',
  description: 'description',
  play: 'play_arrow',
  gear: 'settings',
  settings: 'settings',
  chart: 'bar_chart',
  barChart: 'bar_chart',
  key: 'key',
  eye: 'visibility',
  visibility: 'visibility',
  plus: 'add',
  x: 'close',
  more: 'more_vert',
  grip: 'drag_indicator',
  security: 'security',
  bookmark: 'bookmark',
  contentCopy: 'content_copy',
  accountTree: 'account_tree',
  difference: 'difference',
  fingerprint: 'fingerprint',
  summarize: 'summarize',
  restartAlt: 'restart_alt',
  save: 'save',
  terminal: 'terminal',
  explore: 'explore',
};

export interface IconProps {
  name: IconName;
  size?: number;
  className?: string;
}

/** One Material Symbols glyph (stitch). `mark` is the oxblood shield + crimson X. */
export function Icon({ name, size, className }: IconProps) {
  if (name === 'mark') {
    return <BrandMark size={size ?? 16} className={className} />;
  }

  return (
    <span
      aria-hidden="true"
      className={className ? `material-symbols-outlined shrink-0 ${className}` : 'material-symbols-outlined shrink-0'}
      style={size === undefined ? undefined : { fontSize: size }}
    >
      {GLYPHS[name]}
    </span>
  );
}
