#!/usr/bin/env python3
"""Validate the required structure of every skills/*/SKILL.md.

The five expanded skills (ai-visibility, brand-mentions, gsc-regex, llms-txt,
technical-audit) share one format; this script checks every skill against it
so a future edit cannot silently break the format. Standard library only.

Required structure (see CONTRIBUTING.md, "Skill format"):

1. Title + purpose -- the file starts with a `# Title` heading followed by
   at least one paragraph of intro text before the first `##` heading.
2. Preconditions -- a `## Preconditions` heading (a suffix such as
   " -- confirm before you start" is allowed).
3. Evidence rule -- a `## Evidence rule` (or `## Fetching rule`) heading
   before the first workflow step. It states that every claim in the output
   must be backed by something actually fetched or observed in the run.
4. Numbered workflow steps -- `## Step 1`, `## Step 2`, ... with no gaps,
   starting at 1.
5. Output format -- a `## Output format` heading, or a step whose title
   contains "Output" (e.g. technical-audit's "Step 10 -- Output").

Behaviour for skills that are still being expanded (see issue #42):

- Skills listed in the expected-incomplete file (default
  skills/.expected-incomplete) are reported as WARN and do not fail the
  check, so in-progress expansions (#15-#17) never break CI for unrelated
  PRs. The warning names exactly which sections are missing.
- A skill on that list that now passes every check FAILS the run with a
  message to remove it from the list, so the list cannot go stale.
- A skill NOT on the list that is missing a required section FAILS the run
  -- this is what stops a PR that adds a new skill in the wrong format.

Usage:
    python3 scripts/validate-skills.py [--skills-dir skills]
                                       [--expected-incomplete skills/.expected-incomplete]

Exit code 0 when every skill is complete or only expected-incomplete ones
are missing sections; 1 otherwise.
"""

from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path

DEFAULT_SKILLS_DIR = Path("skills")
DEFAULT_ALLOWLIST = Path("skills/.expected-incomplete")

TITLE_RE = re.compile(r"^#\s+\S")
HEADING2_RE = re.compile(r"^##\s+(.*\S)\s*$")
PRECONDITIONS_RE = re.compile(r"^Preconditions\b", re.IGNORECASE)
EVIDENCE_RULE_RE = re.compile(r"^(Evidence|Fetching) rule\b", re.IGNORECASE)
STEP_RE = re.compile(r"^Step\s+(\d+)\s*[—–\-]\s*(.*)$")
OUTPUT_FORMAT_RE = re.compile(r"^Output format\b", re.IGNORECASE)
FENCE_RE = re.compile(r"^ {0,3}(`{3,}|~{3,})(.*)$")


def _outside_fences(lines: list[str]) -> list[str]:
    """Blank out fenced code blocks, preserving line numbers.

    Headings inside a ``` / ~~~ example are sample output, not document
    structure: several skills embed a report template whose ``##`` lines
    must not satisfy (or break) the required-section checks. An unclosed
    fence swallows the rest of the file, as in CommonMark.
    """
    out: list[str] = []
    fence_char = ""
    fence_len = 0
    for line in lines:
        match = FENCE_RE.match(line)
        if not fence_char:
            # A backtick fence's info string may not contain backticks;
            # such a line is a paragraph with inline code, not a fence.
            if match and not (
                match.group(1).startswith("`") and "`" in match.group(2)
            ):
                fence_char = match.group(1)[0]
                fence_len = len(match.group(1))
                out.append("")
            else:
                out.append(line)
        else:
            out.append("")
            if (
                match
                and match.group(1)[0] == fence_char
                and len(match.group(1)) >= fence_len
                and not match.group(2).strip()
            ):
                fence_char = ""
                fence_len = 0
    return out


def _headings(lines: list[str]) -> list[tuple[int, str]]:
    """Return (line number, heading text) for every level-2 heading."""
    return [
        (i, m.group(1))
        for i, line in enumerate(lines)
        if (m := HEADING2_RE.match(line))
    ]


def check_skill(path: Path) -> list[str]:
    """Check one SKILL.md file; return the names of the missing checks.

    Check names: title, preconditions, evidence-rule, steps, output-format.
    """
    missing: list[str] = []
    text = path.read_text(encoding="utf-8")
    lines = _outside_fences(text.splitlines())

    # 1. Title + purpose: first non-empty line is a `# Title`, followed by
    # at least one non-empty paragraph line before the first `##` heading.
    first = next((line for line in lines if line.strip()), "")
    title_ok = bool(TITLE_RE.match(first))
    intro_ok = False
    if title_ok:
        first_h2 = next(
            (i for i, line in enumerate(lines) if HEADING2_RE.match(line)),
            len(lines),
        )
        intro_ok = any(
            line.strip()
            for line in lines[lines.index(first) + 1 : first_h2]
        )
    if not (title_ok and intro_ok):
        missing.append("title")

    headings = _headings(lines)

    # 2. Preconditions.
    if not any(PRECONDITIONS_RE.match(h) for _, h in headings):
        missing.append("preconditions")

    # Steps come first in the scan because the evidence rule must precede
    # the first step.
    step_numbers = [
        int(m.group(1)) for _, h in headings if (m := STEP_RE.match(h))
    ]
    first_step_line = next(
        (i for i, h in headings if STEP_RE.match(h)), len(lines)
    )

    # 3. Evidence rule: an "Evidence rule" / "Fetching rule" heading
    # before the first step.
    if not any(
        EVIDENCE_RULE_RE.match(h) for i, h in headings if i < first_step_line
    ):
        missing.append("evidence-rule")

    # 4. Numbered workflow steps: at least one, starting at 1, no gaps.
    steps_ok = bool(step_numbers) and sorted(step_numbers) == list(
        range(1, len(step_numbers) + 1)
    )
    if not steps_ok:
        missing.append("steps")

    # 5. Output format: an "Output format" heading, or a step titled Output.
    output_ok = any(OUTPUT_FORMAT_RE.match(h) for _, h in headings) or any(
        "output" in (m.group(2) if (m := STEP_RE.match(h)) else "").lower()
        for _, h in headings
    )
    if not output_ok:
        missing.append("output-format")

    return missing


def load_allowlist(path: Path) -> set[str]:
    """Read the expected-incomplete list (one skill name per line).

    `#` starts a comment, blank lines are ignored. A missing file means
    no skill is expected to be incomplete.
    """
    if not path.exists():
        return set()
    names = set()
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.split("#", 1)[0].strip()
        if line:
            names.add(line)
    return names


def validate(skills_dir: Path, allowlist: set[str]) -> tuple[int, int, int]:
    """Validate every skills/*/SKILL.md.

    Returns (ok_count, warn_count, fail_count) and prints one line per skill.
    """
    ok = warn = fail = 0
    if not skills_dir.is_dir():
        print(f"FAIL: skills directory not found: {skills_dir}")
        return 0, 0, 1

    for skill_dir in sorted(p for p in skills_dir.iterdir() if p.is_dir()):
        name = skill_dir.name
        skill_file = skill_dir / "SKILL.md"
        if not skill_file.exists():
            print(f"FAIL {name}: SKILL.md is missing")
            fail += 1
            continue
        missing = check_skill(skill_file)
        if not missing:
            if name in allowlist:
                print(
                    f"FAIL {name}: now complete -- remove it from the "
                    "expected-incomplete list"
                )
                fail += 1
            else:
                print(f"OK   {name}")
                ok += 1
        elif name in allowlist:
            print(
                f"WARN {name}: incomplete (expected): "
                f"missing {', '.join(missing)}"
            )
            warn += 1
        else:
            print(f"FAIL {name}: missing {', '.join(missing)}")
            fail += 1

    print(f"{ok} complete, {warn} expected-incomplete, {fail} failing")
    return ok, warn, fail


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Validate the required structure of skills/*/SKILL.md."
    )
    parser.add_argument(
        "--skills-dir",
        type=Path,
        default=DEFAULT_SKILLS_DIR,
        help="directory containing one subdirectory per skill "
        "(default: skills)",
    )
    parser.add_argument(
        "--expected-incomplete",
        type=Path,
        default=DEFAULT_ALLOWLIST,
        help="file listing skills still being expanded, one per line "
        "(default: skills/.expected-incomplete)",
    )
    args = parser.parse_args(argv)

    _, _, fail = validate(args.skills_dir, load_allowlist(args.expected_incomplete))
    return 1 if fail else 0


if __name__ == "__main__":
    sys.exit(main())
