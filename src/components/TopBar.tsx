import { SlidersHorizontal } from 'lucide-react';
import { m } from 'motion/react';
import { ActiveTab } from '../types';

interface TopBarProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  onOpenSettings: () => void;
}

export function TopBar({ activeTab, onSelectTab, onOpenSettings }: TopBarProps) {
  const navItems: { id: ActiveTab; label: string }[] = [
    { id: 'play', label: 'Conversations' },
    { id: 'reflections', label: 'Reflections' },
    { id: 'blueprint', label: 'My Blueprint' },
  ];

  return (
    <header className="sticky top-0 z-30 border-b border-dotted border-paper-edge bg-paper">
      <div className="page-container grid min-h-16 grid-cols-[1fr_auto] items-center gap-4 md:grid-cols-[1fr_auto_auto]">
        <button
          type="button"
          onClick={() => onSelectTab('play')}
          className="wordmark min-h-11 justify-self-start text-ink"
        >
          TwoTable
        </button>

        <nav
          aria-label="Primary"
          className="hidden items-center gap-4 text-sm font-medium md:flex lg:gap-6"
        >
          {navItems.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`relative min-h-11 whitespace-nowrap px-1 transition-colors ${
                  isActive
                    ? 'text-ink'
                    : 'text-ink-muted hover:text-ink'
                }`}
              >
                {isActive && (
                  <m.span
                    layoutId="desktop-navigation-selection"
                    className="pointer-events-none absolute inset-x-1 bottom-1.5 h-px bg-accent"
                    transition={{ type: 'spring', stiffness: 375, damping: 29 }}
                    aria-hidden="true"
                  />
                )}
                <span className="relative">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <button
          type="button"
          onClick={onOpenSettings}
          aria-label="Privacy, Preferences and Data"
          className="button button-quiet justify-self-end px-2"
        >
          <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
          <span>Privacy<span className="hidden sm:inline"> &amp; Data</span></span>
        </button>
      </div>
    </header>
  );
}
