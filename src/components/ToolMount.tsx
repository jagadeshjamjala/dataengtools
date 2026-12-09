import { lazy, Suspense, useEffect, type ComponentType } from 'react';
import { toolById } from '../registry';
import type { PasteInput } from '../lib/detect';
import { addRecent } from '../lib/prefs';
import ToolShell from './ToolShell';

export type ToolUIProps = { initialInput?: PasteInput & { files?: File[] } };

// Each in-repo tool's UI is src/tools/<id>/ui.tsx with a default export; adding a folder registers it here.
const loaders = import.meta.glob<{ default: ComponentType<ToolUIProps> }>('../tools/*/ui.tsx');
const uis = Object.fromEntries(
  Object.entries(loaders).map(([path, load]) => [path.split('/').at(-2)!, lazy(load)]),
);

export const hasUI = (id: string) => id in uis;

export default function ToolMount({ toolId, initialInput }: { toolId: string } & ToolUIProps) {
  const tool = toolById(toolId);
  useEffect(() => addRecent(toolId), [toolId]);
  if (!tool) return null;
  const UI = uis[toolId];
  return (
    <ToolShell tool={tool}>
      {UI ? (
        <Suspense fallback={<p role="status">Loading…</p>}>
          <UI initialInput={initialInput} />
        </Suspense>
      ) : (
        <p>This tool isn't built yet.</p>
      )}
    </ToolShell>
  );
}
