import { Card, CardContent } from '@/components/ui/card';
import { Activity } from '@/lib/icons';
import type { ReactNode } from 'react';

interface NoMeasurementsProps {
  readonly title: string;
  readonly children: ReactNode;
}

/**
 * What a page shows while it has no measurements. Use this, never a sample number: nobody can
 * tell an invented health value from a measured one.
 */
export function NoMeasurements({ title, children }: NoMeasurementsProps) {
  return (
    <Card variant="glass">
      <CardContent className="flex gap-4 p-5">
        <Activity
          aria-hidden="true"
          className="text-primary h-6 w-6 shrink-0"
        />
        <div className="text-muted-foreground space-y-2">
          <h2 className="text-foreground text-lg font-semibold">{title}</h2>
          {children}
        </div>
      </CardContent>
    </Card>
  );
}
