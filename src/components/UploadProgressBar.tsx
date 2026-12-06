import React from 'react';
import { Loader2 } from 'lucide-react';

interface UploadProgressBarProps {
  percent: number;
  message: string;
  className?: string;
}

export const UploadProgressBar: React.FC<UploadProgressBarProps> = ({
  percent,
  message,
  className = '',
}) => {
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));

  return (
    <div
      className={`bg-blue-50 border border-blue-200 rounded-lg px-3.5 py-2.5 space-y-2 text-left ${className}`}
      role="status"
      aria-live="polite"
    >
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="inline-flex items-center gap-1.5 font-medium text-blue-900 truncate">
          <Loader2 className="w-3.5 h-3.5 text-blue-600 animate-spin shrink-0" />
          <span className="truncate">{message || 'Đang nạp dữ liệu...'}</span>
        </span>
        <span className="font-mono font-bold text-blue-700 tabular-nums shrink-0">
          {clamped}%
        </span>
      </div>
      <div className="w-full h-1.5 bg-blue-100 rounded-full overflow-hidden">
        <div
          className="h-full bg-blue-600 rounded-full transition-all duration-200"
          style={{ width: `${clamped}%` }}
        />
      </div>
    </div>
  );
};
