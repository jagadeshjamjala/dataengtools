# Contributing

Thanks for helping. Three kinds of contribution are most useful:

1. **A new landmine**: SQL that runs on both engines and returns a different answer.
   [Open a "New landmine" issue](https://github.com/jagadeshjamjala/dataengtools/issues/new?template=new-landmine.yml)
   with the SQL, what the source returns, what Snowflake returns, and an evidence link (vendor docs, or a note that
   you ran it). Rules ship only with evidence.
2. **A false alarm or a miss** in any tool: the smallest input that shows it, and what you expected.
3. **A Data Bug** for the daily puzzle:
   [Submit a Data Bug](https://github.com/jagadeshjamjala/dataengtools/issues/new?template=data-bug.yml) with the puzzle's
   fields (title, level, dialect, story, setup SQL, query, got, expected, the cause and five wrong options, hint,
   explanation, fixed query). Each one becomes `src/practice/puzzles/NNN.json`, and `tests/daily-data-bug.test.ts` runs
   it in DuckDB: the query must return exactly "got" and the fix exactly "expected".
4. **A Broken Warehouse scenario**: [suggest it](https://github.com/jagadeshjamjala/dataengtools/issues/new?title=Lab%20scenario%3A%20)
   with the stakeholder's message, the problem to plant, the task and the reference query. Scenarios live in
   `src/practice/lab/scenarios/`; `tests/warehouse-lab.test.ts` checks the reference passes and a wrong query fails.
5. **A tool idea**: [suggest it](https://github.com/jagadeshjamjala/dataengtools/issues/new?title=Tool%20suggestion%3A%20)
   in the words you'd use when you hit the problem.

## Rules for code

- User data never leaves the browser: no backend, analytics on input, AI calls or third-party scripts.
- Never put user input in a URL, storage or a log.
- Tool logic is pure TypeScript under `src/tools/<id>/logic/`, with Vitest tests. UI only calls it.
- Never overclaim: "certain" only when the input proves it; otherwise say what to check and why.
- Examples and fixtures are invented (customers, orders). **Never paste employer or client SQL, names or data**,
  in code or in issues.
- No new dependency without saying why.

Before a pull request: `pnpm test`, `pnpm build`, `pnpm e2e`.
