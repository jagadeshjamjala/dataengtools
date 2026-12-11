import { useEffect, useMemo, useState } from 'react';
import { config } from '../config';
import { toolById, toolUrl } from '../registry';
import { detect } from '../lib/detect';
import PasteBox, { type PasteValue } from './PasteBox';
import ToolGroups from './ToolGroups';
import ToolMount, { hasUI } from './ToolMount';

export default function Home({ base }: { base: string }) {
  const [input, setInput] = useState<PasteValue>({ text: '', files: [] });
  const [opened, setOpened] = useState<string | null>(null);
  const suggestions = useMemo(() => detect(input), [input]);
  const hasInput = input.text.trim() !== '' || input.files.length > 0;

  useEffect(() => {
    // Back button closes a tool opened in place.
    const onPop = () => setOpened(null);
    addEventListener('popstate', onPop);
    return () => removeEventListener('popstate', onPop);
  }, []);

  const choose = (id: string) => {
    const tool = toolById(id)!;
    const url = toolUrl(tool, base)!;
    if (tool.href || !hasUI(id)) return void (location.href = url); // hosted elsewhere: can't receive input
    // Hand the input over in memory: same page, no reload. The URL carries only the tool id.
    history.pushState(null, '', url);
    setOpened(id);
    scrollTo(0, 0);
  };

  if (opened) return <ToolMount toolId={opened} initialInput={input} />;

  return (
    <>
      <h1>{config.tagline}</h1>
      <p className="lead">{config.description}</p>
      <PasteBox value={input} onChange={setInput} />
      {hasInput && (
        <section aria-live="polite" className="suggest">
          {suggestions.length ? (
            <>
              <h2>Suggested</h2>
              <ol>
                {suggestions.map((s, i) => {
                  const tool = toolById(s.toolId)!;
                  const live = !!toolUrl(tool, base);
                  return (
                    <li key={i}>
                      {live ? (
                        <button type="button" className="btn primary" onClick={() => choose(tool.id)}>
                          Open {tool.name}
                        </button>
                      ) : (
                        <span className="btn disabled" aria-disabled="true">
                          {tool.name} <span className="badge">Soon</span>
                        </span>
                      )}{' '}
                      <span className="muted">{s.reason}</span>
                    </li>
                  );
                })}
              </ol>
            </>
          ) : (
            <p className="muted">Nothing specific recognized. Every tool is listed below.</p>
          )}
        </section>
      )}
      <section aria-labelledby="lab-h" className="section">
        <h2 id="lab-h">
          <a href={`${base}lab/`}>DE Tools Lab</a>
        </h2>
        <p className="muted">Small tools for real engineering problems. Each one explains the reason, not just the difference.</p>
        <ToolGroups base={base} level={3} />
      </section>
      <section aria-labelledby="radar-h" className="section">
        <h2 id="radar-h">
          <a href={`${base}radar/`}>DE Tools Radar</a>
        </h2>
        <p className="muted">
          A curated guide to open-source data engineering tools: what each solves, when not to choose it, and its real license.
        </p>
        <p>
          <a className="btn" href={`${base}radar/`}>
            Browse the Radar
          </a>
        </p>
      </section>
    </>
  );
}
