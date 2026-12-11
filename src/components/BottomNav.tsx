import { BookOpen, Compass, Layers } from 'lucide-react';
import { m } from 'motion/react';
import { ActiveTab } from '../types';

interface BottomNavProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
}

export function BottomNav({ activeTab, onSelectTab }: BottomNavProps) {
  const tabs: { id: ActiveTab; label: string; Icon: typeof Layers }[] = [
    { id: 'play', label: 'Conversations', Icon: Layers },
    { id: 'reflections', label: 'Reflections', Icon: BookOpen },
    { id: 'blueprint', label: 'My Blueprint', Icon: Compass },
  ];

  return (
    <nav
      aria-label="Mobile Navigation"
      className="mobile-nav fixed inset-x-0 bottom-0 z-40 border-t border-paper-edge bg-paper md:hidden"
    >
      <div className="grid min-h-16 grid-cols-3">
        {tabs.map(({ id, label, Icon }) => {
          const isActive = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onSelectTab(id)}
              aria-current={isActive ? 'page' : undefined}
              className={`flex min-h-14 flex-col items-center justify-center gap-0.5 transition-colors focus-visible:outline-offset-[-4px] ${
                isActive ? 'font-semibold text-accent-strong' : 'text-ink-muted hover:text-ink'
              }`}
            >
              <span className="relative grid h-7 w-11 place-items-center">
                {isActive && (
                  <m.span
                    layoutId="mobile-navigation-selection"
                    className="pointer-events-none absolute inset-x-1 inset-y-0.5 rounded-lg bg-accent-soft"
                    transition={{ type: 'spring', stiffness: 375, damping: 29 }}
                    aria-hidden="true"
                  />
                )}
                <Icon className="relative size-[18px]" strokeWidth={isActive ? 2 : 1.65} aria-hidden="true" />
              </span>
              <span className="text-xs">{label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
