import { Icon } from './Icon';
import type { IconName } from './Icon';

export interface SidebarNavItemProps {
  icon: IconName;
  label: string;
  active: boolean;
  onSelect: () => void;
  badgeCount?: number;
}

/** Sidebar row: active state is label brightness on the shared ground. */
export function SidebarNavItem({
  icon,
  label,
  active,
  onSelect,
  badgeCount,
}: SidebarNavItemProps) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-label={label}
      aria-current={active ? 'page' : undefined}
      className={`flex h-[34px] flex-1 items-center justify-center gap-2.5 rounded-lg px-3 text-left text-sm whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white md:w-full md:flex-none md:justify-start ${
        active ? 'font-medium text-white' : 'text-[#b9b9b9] hover:text-white'
      }`}
    >
      <Icon name={icon} size={16} />
      <span className="hidden min-[520px]:inline">{label}</span>
      {badgeCount !== undefined && badgeCount > 0 && (
        <span className="ml-auto rounded-full bg-raised px-1.5 py-0.5 text-[11px] leading-4 font-medium text-muted tabular-nums">
          {badgeCount}
        </span>
      )}
    </button>
  );
}
