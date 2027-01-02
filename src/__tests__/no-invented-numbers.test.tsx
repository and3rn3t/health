import { globSync, readFileSync } from 'node:fs';
import { render, screen } from '@testing-library/react';
import type { ComponentType } from 'react';
import { describe, expect, it } from 'vitest';
import { Route as GaitAnalysis } from '@/routes/gait-analysis';
import { Route as LidarPosture } from '@/routes/lidar-posture';

const PAGES: [string, string, ComponentType][] = [
  [
    'Gait Analysis',
    'No walks to show',
    GaitAnalysis.options.component as ComponentType,
  ],
  [
    'LiDAR & Posture',
    'No posture results to show',
    LidarPosture.options.component as ComponentType,
  ],
];

describe('a page without measurements', () => {
  it.each(PAGES)('%s says so and shows no number', (name, message, Page) => {
    const { container } = render(<Page />);
    expect(screen.getByRole('heading', { name, level: 1 })).toBeVisible();
    expect(screen.getByRole('heading', { name: message })).toBeVisible();
    expect(container.textContent).not.toMatch(/\d/);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});

describe('the screens', () => {
  it('contain no random numbers', () => {
    const found = globSync(
      'src/{components,contexts,hooks,routes}/**/*.{ts,tsx}'
    )
      .filter((file) => !file.includes('__tests__'))
      .filter((file) => readFileSync(file, 'utf8').includes('Math.random'));
    expect(found).toEqual([]);
  });
});
