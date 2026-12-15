import type { ItemProvenance } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { BookOpenIcon, ExternalLinkIcon, LightbulbIcon } from "lucide-react";

import { ContextChipPopover } from "../contextChipParts";

/** The memories and references the drafter was given; each opens as its card. */
export function ProvenanceChips({ used }: { used: ReadonlyArray<ItemProvenance> }) {
  const gt = useGT();
  if (used.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
      <span className="text-muted-foreground">
        <T context="label before the memories and references a draft was written with">Used</T>
      </span>
      {used.map((entry) => (
        <ContextChipPopover
          key={`${entry.kind}:${entry.id}`}
          kind={entry.kind === "reference" ? "citation" : "neutral"}
          icon={entry.kind === "reference" ? <BookOpenIcon /> : <LightbulbIcon />}
          label={entry.title}
          accessibleLabel={
            entry.kind === "reference"
              ? gt`Reference: ${{ title: entry.title }}`
              : gt`Memory: ${{ title: entry.title }}`
          }
        >
          <div className="flex flex-col gap-1.5 text-sm">
            <span className="font-medium">{entry.title}</span>
            <p className="whitespace-pre-wrap break-words text-muted-foreground">{entry.detail}</p>
            <Link
              to="/library"
              search={{ q: entry.title, entry: entry.id }}
              className="text-xs text-primary hover:underline"
            >
              <T context="open a memory or reference on the Library page">Show in Library</T>
            </Link>
            {entry.link === null ? null : (
              <a
                href={entry.link}
                target="_blank"
                rel="noreferrer"
                className="flex items-center gap-1 text-xs text-primary hover:underline"
              >
                <T context="open the source a reference was saved from">Open original</T>
                <ExternalLinkIcon aria-hidden className="size-3" />
              </a>
            )}
          </div>
        </ContextChipPopover>
      ))}
    </div>
  );
}
