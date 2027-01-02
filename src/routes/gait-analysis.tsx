import { NoMeasurements } from '@/components/health/NoMeasurements';
import { PageLayout } from '@/components/layout/PageLayout';
import { createFileRoute } from '@tanstack/react-router';

function GaitAnalysisPage() {
  return (
    <PageLayout title="Gait Analysis" subtitle="How you walk">
      <NoMeasurements title="No walks to show">
        <p>This website does not receive your walks yet.</p>
        <p>
          The VitalSense app on iPhone can record a walk and show its speed,
          cadence and symmetry.
        </p>
      </NoMeasurements>
    </PageLayout>
  );
}

export const Route = createFileRoute('/gait-analysis')({
  // Keep this page in the app's main file. It is a few lines of text, and a file of
  // its own could not be fetched when somebody opens the page with no connection.
  codeSplitGroupings: [],
  component: GaitAnalysisPage,
  context: () => ({ label: 'Gait Analysis' }),
});
