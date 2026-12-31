import { Badge } from "@astryxdesign/core/Badge";
import { EmptyState as AstryxEmptyState } from "@astryxdesign/core/EmptyState";
import { Text } from "@astryxdesign/core/Text";
import { Timestamp } from "@astryxdesign/core/Timestamp";
import { Token } from "@astryxdesign/core/Token";

export function ProviderToken({ provider }: { provider: string }) {
  if (provider === "spotify") return <Token label="Spotify" color="green" size="sm" />;
  if (provider === "apple") return <Token label="Apple Music" color="red" size="sm" />;
  return <Token label={provider} size="sm" />;
}

export function Ago({ date, short }: { date: Date | null | undefined; short?: boolean }) {
  if (!date)
    return (
      <Text color="secondary" type="inherit">
        never
      </Text>
    );
  return <Timestamp value={date.toISOString()} format={short ? "relative_short" : "relative"} isLive />;
}

export function CountBadge({ count }: { count: number }) {
  return <Badge variant="neutral" label={String(count)} />;
}

export function EmptyState({ title, body, action }: { title: string; body?: string; action?: React.ReactNode }) {
  return <AstryxEmptyState title={title} description={body} actions={action} />;
}

export { Timestamp };
