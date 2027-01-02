import { NoMeasurements } from '@/components/health/NoMeasurements';
import { PageLayout } from '@/components/layout/PageLayout';
import { createFileRoute } from '@tanstack/react-router';

function LidarPosturePage() {
  return (
    <PageLayout title="LiDAR & Posture" subtitle="How you stand and move">
      <NoMeasurements title="No posture results to show">
        <p>
          This website does not use a LiDAR sensor, and it does not receive
          posture results yet.
        </p>
        <p>
          The VitalSense app on iPhone can record a walk and show your posture
          score.
        </p>
      </NoMeasurements>
    </PageLayout>
  );
}

export const Route = createFileRoute('/lidar-posture')({
  // Keep this page in the app's main file. It is a few lines of text, and a file of
  // its own could not be fetched when somebody opens the page with no connection.
  codeSplitGroupings: [],
  component: LidarPosturePage,
  context: () => ({ label: 'LiDAR & Posture' }),
});
