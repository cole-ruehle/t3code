import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState, type DragEvent, type ReactNode } from "react";

import { libraryEnvironment } from "~/state/library";
import { useAtomCommand } from "~/state/use-atom-command";
import { cn } from "~/lib/utils";
import { toastManager } from "../ui/toast";

const TEXT_FILE = /\.(md|markdown|txt)$/i;

const filesIn = (entry: FileSystemEntry): Promise<File[]> => {
  if (entry.isFile) {
    return new Promise((resolve) =>
      (entry as FileSystemFileEntry).file(
        (file) => resolve([file]),
        () => resolve([]),
      ),
    );
  }
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  // readEntries returns a batch at a time; an empty batch means the folder is done.
  const readAll = (found: FileSystemEntry[]): Promise<FileSystemEntry[]> =>
    new Promise((resolve) =>
      reader.readEntries(
        (batch) => resolve(batch.length === 0 ? found : readAll([...found, ...batch])),
        () => resolve(found),
      ),
    );
  return readAll([]).then((entries) =>
    Promise.all(entries.map(filesIn)).then((nested) => nested.flat()),
  );
};

/** Text files dropped here, or inside a dropped folder, are saved to the collection. */
export function useAddLibraryFiles(environmentId: EnvironmentId) {
  const gt = useGT();
  const act = useAtomCommand(libraryEnvironment.act);
  return async (files: ReadonlyArray<File>, collection: string) => {
    const text = files.filter((file) => TEXT_FILE.test(file.name));
    if (text.length < files.length) {
      toastManager.add({
        type: "warning",
        title: gt`Only Markdown and plain text files (.md, .txt) can be added.`,
      });
    }
    for (const file of text) {
      await act({
        environmentId,
        input: {
          action: { type: "addFile", name: file.name, text: await file.text(), collection },
        },
      });
    }
  };
}

export function CollectionDropZone(props: {
  environmentId: EnvironmentId;
  collection: string;
  className?: string;
  children: ReactNode;
}) {
  const addFiles = useAddLibraryFiles(props.environmentId);
  const [over, setOver] = useState(false);
  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setOver(false);
    const entries = [...event.dataTransfer.items].flatMap((item) => {
      const entry = item.webkitGetAsEntry();
      return entry === null ? [] : [entry];
    });
    void Promise.all(entries.map(filesIn)).then((files) =>
      addFiles(files.flat(), props.collection),
    );
  };
  return (
    <div
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={onDrop}
      className={cn(props.className, over && "bg-accent ring-2 ring-primary/50")}
    >
      {props.children}
    </div>
  );
}
