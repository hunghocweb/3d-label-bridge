import React from 'react';

export type ActiveTab = 'convert' | 'simulator' | 'roundtrip' | 'matrix' | 'algorithm';

interface HeaderProps {
  activeTab: ActiveTab;
  onTabChange: (tab: ActiveTab) => void;
}

export const Header: React.FC<HeaderProps> = ({
  activeTab,
  onTabChange,
}) => {
  const navItems: { id: ActiveTab; label: string }[] = [
    { id: 'convert', label: 'Chuyển đổi' },
    { id: 'simulator', label: 'Mô phỏng 3D' },
    { id: 'roundtrip', label: 'Vòng lặp' },
    { id: 'matrix', label: 'Ma trận 8 chiều' },
    { id: 'algorithm', label: 'Thuyết trình' },
  ];

  return (
    <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200">
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 h-14 sm:h-15 flex items-center justify-between gap-4 lg:gap-8">
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            onTabChange('convert');
          }}
          className="text-[16px] sm:text-[17px] font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 hover:text-blue-600 transition-colors"
          style={{ fontFamily: 'var(--font-display)' }}
        >
          N1-03B Cuboid Studio
        </a>

        {/* Desktop 1-line navigation (>= 1024px) */}
        <nav className="hidden lg:flex items-center gap-6 xl:gap-8 text-[13.5px] font-medium h-full">
          {navItems.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onTabChange(item.id)}
                className={`h-full inline-flex items-center transition-colors whitespace-nowrap shrink-0 border-b-2 cursor-pointer ${
                  isActive
                    ? 'text-blue-600 border-blue-600 font-semibold'
                    : 'text-slate-600 border-transparent hover:text-slate-900'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Tablet / Mobile responsive wrapped tab row (< 1024px, never clips text) */}
      <nav
        aria-label="Điều hướng chính"
        className="lg:hidden border-t border-slate-100 bg-white px-4 sm:px-6 flex flex-wrap items-center gap-x-5 gap-y-1 text-[13px] font-medium"
      >
        {navItems.map((item) => {
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onTabChange(item.id)}
              className={`py-2.5 inline-flex items-center transition-colors whitespace-nowrap border-b-2 cursor-pointer ${
                isActive
                  ? 'text-blue-600 border-blue-600 font-semibold'
                  : 'text-slate-600 border-transparent hover:text-slate-900'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </nav>
    </header>
  );
};
