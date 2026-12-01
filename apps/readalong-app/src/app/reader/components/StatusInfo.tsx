import React from 'react';
import clsx from 'clsx';
import { useCurrentTime } from '../hooks/useCurrentTime';
import { useCurrentBatteryStatus } from '../hooks/useCurrentBattery';

interface StatusInfoProps {
  showTime: boolean;
  showBattery: boolean;
  showBatteryPercentage: boolean;
  use24Hour?: boolean;
  isVertical?: boolean;
  className?: string;
  /** A custom header/footer text color is set: the percentage inherits it. */
  inheritTextColor?: boolean;
  /** Backdrop for the scrolled-mode pill; see ProgressBar. */
  style?: React.CSSProperties;
}

const StatusInfo: React.FC<StatusInfoProps> = ({
  showTime,
  use24Hour = true,
  showBattery,
  showBatteryPercentage,
  isVertical,
  className,
  inheritTextColor,
  style,
}) => {
  const formattedTime = useCurrentTime(showTime, use24Hour);
  const batteryLevel = useCurrentBatteryStatus(showBattery);

  if (!showTime && !showBattery) return null;

  const fillWidth = ((batteryLevel ?? 0) / 100) * 21;
  const renderPercentage = (colorClass?: string) => (
    <span
      className={clsx(
        'battery-percentage absolute text-[8px] font-medium leading-none',
        colorClass,
        isVertical && '[writing-mode:horizontal-tb]',
      )}
      style={{ left: '11px', transform: 'translateX(-50%)' }}
    >
      {batteryLevel}
    </span>
  );

  return (
    <div
      className={clsx(
        'status-bar flex shrink-0 items-center gap-2 whitespace-nowrap tabular-nums',
        isVertical ? 'my-auto' : 'flex-row',
        className,
      )}
      style={style}
    >
      {showTime && <span>{formattedTime}</span>}
      {showBattery && batteryLevel !== null && (
        <span
          className={clsx(
            'relative inline-flex items-center justify-center',
            isVertical ? 'my-[6.5px] rotate-90' : 'translate-y-[-0.5px]',
          )}
        >
          <svg width='25' height='12' viewBox='0 0 25 12' fill='none'>
            <rect
              x='0.5'
              y='0.5'
              width='21'
              height='11'
              rx='2'
              stroke='currentColor'
              strokeWidth='1'
              opacity={0.75}
            />
            <rect
              x='0.5'
              y='0.5'
              width={fillWidth}
              height='11'
              rx='1'
              fill='currentColor'
              opacity={0.3}
            />
            <path
              d='M23 4V8C23.8 8 24 7 24 6C24 5 23.8 4 23 4Z'
              fill='currentColor'
              opacity={0.75}
            />
          </svg>
          {/* The fill behind the number is currentColor at 30% opacity -- a
              mid tone in any theme, which themed text reads against. */}
          {showBatteryPercentage &&
            renderPercentage(inheritTextColor ? undefined : 'text-base-content')}
        </span>
      )}
    </div>
  );
};

export default StatusInfo;
