import { Card, CardContent } from '@/components/ui/card';
import { Activity, AlertTriangle, Phone, Watch } from '@/lib/icons';

const LINK_CLASS = 'font-medium text-primary underline underline-offset-4';

/** Says what VitalSense does not do about falls, and what does. It measures nothing itself. */
export default function FallRisk() {
  return (
    <div className="space-y-4">
      <Card className="border-2 border-yellow-500">
        <CardContent className="flex gap-4 p-5">
          <AlertTriangle
            aria-hidden="true"
            className="h-7 w-7 shrink-0 text-yellow-600 dark:text-yellow-400"
          />
          <div className="space-y-2">
            <h2 className="text-foreground text-lg font-semibold">
              VitalSense is not watching for falls
            </h2>
            <p className="text-foreground">
              It does not notice when you fall, and it does not tell anyone. In
              an emergency, call your local emergency number.
            </p>
          </div>
        </CardContent>
      </Card>

      <Card variant="glass">
        <CardContent className="space-y-4 p-5">
          <h2 className="text-foreground text-lg font-semibold">
            What can call for help
          </h2>
          <div className="flex gap-4">
            <Watch
              aria-hidden="true"
              className="text-primary h-6 w-6 shrink-0"
            />
            <div className="space-y-1">
              <h3 className="text-foreground font-medium">Apple Watch</h3>
              <p className="text-muted-foreground">
                Fall Detection can call emergency services after a hard fall if
                you do not move. Check that it is turned on.
              </p>
              <a
                className={LINK_CLASS}
                href="https://support.apple.com/en-us/108896"
                target="_blank"
                rel="noreferrer"
              >
                Set up Fall Detection
              </a>
            </div>
          </div>
          <div className="flex gap-4">
            <Phone
              aria-hidden="true"
              className="text-primary h-6 w-6 shrink-0"
            />
            <div className="space-y-1">
              <h3 className="text-foreground font-medium">iPhone</h3>
              <p className="text-muted-foreground">
                Emergency SOS calls for help when you press the buttons. It does
                not notice a fall.
              </p>
              <a
                className={LINK_CLASS}
                href="https://support.apple.com/en-us/104992"
                target="_blank"
                rel="noreferrer"
              >
                Learn Emergency SOS
              </a>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card variant="glass">
        <CardContent className="flex gap-4 p-5">
          <Activity
            aria-hidden="true"
            className="text-primary h-6 w-6 shrink-0"
          />
          <div className="space-y-2">
            <h2 className="text-foreground text-lg font-semibold">
              What a fall-risk score is
            </h2>
            <p className="text-muted-foreground">
              An estimate from how you walk, such as your speed and how steady
              your steps are. It is about the weeks ahead, not about this
              moment, and it is not a diagnosis.
            </p>
            <p className="text-muted-foreground">
              There is no score on this page yet. If you have fallen or feel
              unsteady, talk to your doctor.
            </p>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
