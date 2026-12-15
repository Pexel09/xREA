import { Icon } from './Icon';
import type { IconName } from './Icon';

export interface SidebarNavItemProps {
  icon: IconName;
  label: string;
  href: string;
  active: boolean;
  onSelect: () => void;
}

/** Sidebar anchor row; active destination is solid oxblood with parchment text. */
export function SidebarNavItem({
  icon,
  label,
  href,
  active,
  onSelect,
}: SidebarNavItemProps) {
  return (
    <a
      href={href}
      role="button"
      onClick={(event) => {
        event.preventDefault();
        onSelect();
      }}
      aria-label={label}
      aria-current={active ? 'page' : undefined}
      className={`px-gutter-sm py-gutter-xs rounded-sm inline-flex items-center gap-gutter-sm ${
        active
          ? 'bg-oxblood text-light-on-primary border border-light-primary'
          : 'text-light-on-surface-variant hover:text-light-on-surface hover:bg-light-surface-container-high transition-colors duration-state-change'
      }`}
    >
      <Icon name={icon} className="text-title-md" />
      <span className="font-body text-body-md">{label}</span>
    </a>
  );
}
