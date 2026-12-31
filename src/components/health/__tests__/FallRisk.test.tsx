import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import FallRisk from '../FallRisk';

describe('FallRisk', () => {
  it('says that nothing is monitored', () => {
    render(<FallRisk />);
    expect(
      screen.getByRole('heading', {
        name: 'VitalSense is not watching for falls',
      })
    ).toBeInTheDocument();
    expect(screen.getByText(/does not tell anyone/)).toBeInTheDocument();
  });

  it('points to what can call for help', () => {
    render(<FallRisk />);
    const links = screen.getAllByRole('link');
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      'https://support.apple.com/en-us/108896',
      'https://support.apple.com/en-us/104992',
    ]);
  });

  it('has no buttons, because there is nothing to switch on', () => {
    render(<FallRisk />);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
