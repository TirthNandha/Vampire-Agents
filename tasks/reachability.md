Decide whether this project actually uses the vulnerable part of a dependency. Read code only; change nothing.

Package: {{name}} {{from}}
How the project reaches it: {{chains}}
Advisories:
{{advisories}}

Find where the package is called from this project's own code (`index.js`, `lib/`, `src/`, `apps/`, `packages/`) and from the dependencies in the chain above (under `node_modules/`). Check whether the advisory's affected function is called, and with which options or inputs. Do not fetch URLs or browse the web; judge from the local files and advisory details given here.

Answer with two or three sentences of evidence naming files, then one last line that is exactly one of:

VERDICT: reachable
VERDICT: not_reachable

If you cannot tell, answer reachable.
