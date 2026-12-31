import { PageLayout } from '@/components/layout/PageLayout';
import { DashboardSkeleton } from '@/components/ui/DashboardSkeleton';
import { createFileRoute } from '@tanstack/react-router';
import { lazy, Suspense } from 'react';

const FallRisk = lazy(() => import('@/components/health/FallRisk'));

function FallRiskPage() {
  return (
    <PageLayout
      title="Fall Risk"
      subtitle="What VitalSense can and cannot do about falls"
    >
      <Suspense fallback={<DashboardSkeleton />}>
        <FallRisk />
      </Suspense>
    </PageLayout>
  );
}

export const Route = createFileRoute('/fall-risk')({
  component: FallRiskPage,
  context: () => ({ label: 'Fall Risk' }),
});
