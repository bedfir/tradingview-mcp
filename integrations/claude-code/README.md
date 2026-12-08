# Claude Code extras (optional)

The MCP server works in Claude Code without anything from this folder. These files
only add reusable workflows in Claude Code's own formats.

- `skills/*/SKILL.md`: workflows (chart analysis, multi-symbol scan, Pine development,
  replay practice, strategy report). Copy a skill folder to `~/.claude/skills/` (all
  projects) or `.claude/skills/` (one project).
- `agents/performance-analyst.md`: a sub-agent for reviewing strategy results. Copy it
  to `~/.claude/agents/` or `.claude/agents/`.

They call the same MCP tools documented in `AGENTS.md` and `docs/TOOLS.md`. Other
agents can read them as plain Markdown recipes.
