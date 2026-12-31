import { HStack } from "@astryxdesign/core/HStack";
import { Text } from "@astryxdesign/core/Text";
import type { getActivity } from "@/lib/playlists/detail";
import { runFailed, runResult } from "@/lib/playlists/failure";
import { formatDayTime } from "@/lib/time";
import { Row, Rows, TwoLines } from "../Rows";

type Run = Awaited<ReturnType<typeof getActivity>>[number];

const COLUMN = "w-50 shrink-0";

/** Finished syncs, newest first: columns on desktop, two lines and a time on phone. */
export function ActivityRows({ runs, now, timeZone }: { runs: Run[]; now: Date; timeZone: string }) {
  return (
    <>
      <HStack vAlign="center" aria-hidden className="min-h-11 w-full shrink-0 border-b border-border max-lg:hidden">
        <Text type="label" color="secondary" className={COLUMN}>
          Time
        </Text>
        <Text type="label" color="secondary" className={COLUMN}>
          Started by
        </Text>
        <Text type="label" color="secondary">
          Result
        </Text>
      </HStack>
      <Rows label="Activity">
        {runs.map((run) => {
          const result = runResult(run);
          const color = runFailed(run) ? "error" : result === "No changes" ? "secondary" : "primary";
          const time = formatDayTime(run.completedAt ?? run.startedAt, now, timeZone);
          const byYou = run.trigger !== "cron";
          return (
            <Row key={run.id} height="two" className="lg:min-h-14 lg:gap-0">
              <Text hasTabularNumbers className={`${COLUMN} max-lg:hidden`}>
                {time}
              </Text>
              <Text type="supporting" className={`${COLUMN} max-lg:hidden`}>
                {byYou ? "You" : "Schedule"}
              </Text>
              <TwoLines>
                <Text weight="medium" color={color} textWrap="pretty">
                  {result}
                </Text>
                <Text type="supporting" className="lg:hidden">
                  Started by {byYou ? "you" : "schedule"}
                </Text>
              </TwoLines>
              <Text type="supporting" hasTabularNumbers className="shrink-0 whitespace-nowrap lg:hidden">
                {time}
              </Text>
            </Row>
          );
        })}
      </Rows>
    </>
  );
}
