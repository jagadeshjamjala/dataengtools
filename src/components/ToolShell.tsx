import type { ReactNode } from 'react';
import type { Tool } from '../registry';

export default function ToolShell({ tool, children }: { tool: Tool; children: ReactNode }) {
  return (
    <section className="tool" aria-labelledby={`h-${tool.id}`}>
      <h1 id={`h-${tool.id}`}>{tool.name}</h1>
      <p className="lede">{tool.oneLiner}</p>
      <p className="privacy">Runs in your browser. Nothing is uploaded.</p>
      {children}
    </section>
  );
}
