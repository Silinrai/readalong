// @vitest-environment happy-dom
import { describe, it, expect, vi } from 'vitest';
import { render } from '@testing-library/react';
import StatusInfo from '@/app/reader/components/StatusInfo';

vi.mock('../../../../app/reader/hooks/useCurrentTime', () => ({
  useCurrentTime: () => '09:32',
}));

let batteryLevel = 90;
vi.mock('../../../../app/reader/hooks/useCurrentBattery', () => ({
  useCurrentBatteryStatus: () => batteryLevel,
}));

const baseProps = {
  showTime: true,
  showBattery: true,
  showBatteryPercentage: true,
};

const renderPercentage = () => {
  const { container } = render(<StatusInfo {...baseProps} />);
  return container.querySelector('.battery-percentage') as HTMLElement;
};

describe('StatusInfo battery percentage legibility', () => {
  // The percentage sits on the battery fill, which is currentColor at 30%
  // opacity over the page: a mid tone in every theme, so themed base-content
  // text reads against it. An `invert` filter instead flipped the text to the
  // page's own tone -- near-white on a light theme, which vanished (#5045
  // dropped the explicit colors and left only the filter).
  it('uses themed text rather than an inverted filter in non-eink mode', () => {
    const percentage = renderPercentage();

    expect(percentage).not.toBeNull();
    expect(percentage.textContent).toBe('90');
    expect(percentage.classList.contains('invert')).toBe(false);
    expect(percentage.classList.contains('text-base-content')).toBe(true);
  });
});

describe('StatusInfo battery percentage with a custom footer color (#6794)', () => {
  it('inherits the footer color instead of the theme text color', () => {
    batteryLevel = 90;
    const { container } = render(
      <div style={{ color: '#806000' }}>
        <StatusInfo {...baseProps} inheritTextColor />
      </div>,
    );
    const percentage = container.querySelector('.battery-percentage') as HTMLElement;

    expect(percentage.textContent).toBe('90');
    expect(percentage.classList.contains('text-base-content')).toBe(false);
    expect(percentage.style.color).toBe('');
  });
});
