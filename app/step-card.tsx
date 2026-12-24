import type { ReactNode } from "react";
import { Card, Heading, Stack } from "@cofob2/design-system-react";

interface StepCardProps {
  /** Omit it when the card is not a step of its own. */
  number?: number;
  title: string;
  illustration?: ReactNode;
  children: ReactNode;
}

export function StepCard({ number, title, illustration, children }: StepCardProps) {
  return (
    <Card as="section" padding="lg" variant="outlined">
      <Stack gap="md">
        {illustration}
        <Heading level={2} size="lg">{number === undefined ? title : `${number}. ${title}`}</Heading>
        {children}
      </Stack>
    </Card>
  );
}
