## Tirion:
- tirion asked me the question in desktop and not in a questionare form until i asked it do so. it would be better if it directly asked question in a questionare form alsong with options like claude code does.

- tirion consumes a hell lotta tokens as compared to other agents like claude code or codex for the same amount of work.

- the suggested choice for a questionare should be the first option in the questioare form.

- the realtime word-to-word sync between the tirion desktop app and the tirion cli is very nice which is not provided by the claude code

- model provider and the model switch and the platform switch is very quick and easy compare other coding agent like claude code , augment , cline.  
- seamless integration with its limits , cost for each prompt visible promply.
- worktrees management is good which isn't provide by many other agents. 
- model routing is good and very seemless and ui makes it very easy, 
- cusotmaisaton for model selction based on teh work 
- Cost warning threshold control is very useful
- import setting and customs agent conifguration for mcp servers , skills and plugins is also very useful
- Indexing control and managment and customisation is also something unique not provided by others
- A headless run needs a settings file that names the key's variable; exporting the key and picking the provider is not enough.
On Linux, a ~/.swiftpm/cache symlink made every sandboxed shell fail ("Can't bind mount"), while tirion doctor reported the sandbox as ok. A headless run then fails on fail-on-ask. Giving Tirion its own HOME worked around it.
Tirion refuses a home folder below any folder other accounts can write to. Ubuntu's default umask makes such folders, and the error only shows when a run starts.


## omega:

things to improve:


Selective retries: If three agents complete their tasks and a fourth fails, developers should have an intuitive way to inspect, correct and retry the failed task while preserving successful work.


Idempotency: A minor change in AI-generated tool arguments can trigger the same business operation again. Developers  should have more control over which arguments determine whether an operation is unique.


Memory isolation: When experimenting with different approaches using session forks, I would like the option to prevent memories from one experiment influencing another.


Debugging failed runs: When multiple agents collaborate, understanding where an incorrect decision originated becomes difficult. A clearer explanation of which memory, tool result or agent influenced a decision would be valuable.
No Gemini provider for an AI Studio key; we used the OpenAI-compatible endpoint with our own prices.
The durable-run APIs that fit an item queue best are not in any cookbook recipe, so we used our own state files instead.


Learning transparency: Before an agent adopts a newly learned procedure, I would like to see what changed, why it changed and what evidence supports the improvement

Good things
Dynamic task planning: I like that Omega can break down a complex task into smaller tasks during execution. With LangGraph, developers generally have more responsibility for defining the overall workflow.


Verification of results: The ability to validate an agent's work using actual programmatic checks is particularly useful. An agent claiming that it completed something is very different from having evidence that it worked.


Crash recovery: Reusing previously completed tool results can save considerable time and API costs, especially for agents running complex tasks for hours.


Testing without API keys: The built-in scriptedModel is something I genuinely appreciate. It makes testing agent behaviour predictable and allows developers to include agent tests in their CI/CD pipelines without paying for model calls.


Model flexibility: Being able to experiment with different model providers without rebuilding the agent infrastructure gives developers more freedom.

What worked well: checkpoint and resume, the subagent supervisor, the spend budget, and Tirion's result-json with its cost estimate.