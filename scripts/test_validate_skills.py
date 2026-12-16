#!/usr/bin/env python3
"""Unit tests for scripts/validate-skills.py. Standard library only.

Run from the repo root:  python3 scripts/test_validate_skills.py
"""

import importlib.util
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
_spec = importlib.util.spec_from_file_location(
    "validate_skills", Path(__file__).resolve().parent / "validate-skills.py"
)
validate_skills = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(validate_skills)

COMPLETE = """\
# Example Skill

One paragraph saying what this skill is for and when to run it.

## Preconditions

- You have access to the thing you are about to measure.

## Evidence rule (read this first)

Every claim must be backed by something actually fetched or observed.

## Step 1 — Measure the baseline

Record the numbers before you change anything.

## Step 2 — Fix and re-measure

Change one thing, then measure again.

## Output format

```text
# Example Skill — <site> (<date>)

### Baseline
### Findings
```
"""

FETCHING_RULE = COMPLETE.replace(
    "## Evidence rule (read this first)", "## Fetching rule (read this first)"
)

OUTPUT_AS_STEP = COMPLETE.replace("## Output format", "## Step 3 — Output").replace(
    "## Step 2 — Fix and re-measure", "## Step 2 — Fix and re-measure"
)


def write_skill(tmp: Path, name: str, content: str) -> Path:
    skill_dir = tmp / name
    skill_dir.mkdir(parents=True)
    path = skill_dir / "SKILL.md"
    path.write_text(content, encoding="utf-8")
    return path


def replace_section(content: str, heading: str) -> str:
    """Remove a `## <heading>...` section (up to the next `## ` heading)."""
    lines = content.splitlines(keepends=True)
    out, skipping = [], False
    for line in lines:
        if line.startswith("## "):
            skipping = line.startswith(f"## {heading}")
        if not skipping:
            out.append(line)
    return "".join(out)


class CheckSkillTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def check(self, name: str, content: str) -> list[str]:
        return validate_skills.check_skill(write_skill(self.root, name, content))

    def test_complete_skill_passes(self):
        self.assertEqual(self.check("example", COMPLETE), [])

    def test_fetching_rule_variant_passes(self):
        self.assertEqual(self.check("example", FETCHING_RULE), [])

    def test_output_as_step_passes(self):
        self.assertEqual(self.check("example", OUTPUT_AS_STEP), [])

    def test_missing_preconditions(self):
        content = replace_section(COMPLETE, "Preconditions")
        self.assertEqual(self.check("example", content), ["preconditions"])

    def test_missing_evidence_rule(self):
        content = replace_section(COMPLETE, "Evidence rule")
        self.assertEqual(self.check("example", content), ["evidence-rule"])

    def test_missing_output_format(self):
        content = replace_section(COMPLETE, "Output format")
        self.assertEqual(self.check("example", content), ["output-format"])

    def test_missing_title(self):
        self.assertIn("title", self.check("example", COMPLETE.replace("# Example Skill", "Example Skill")))

    def test_no_intro_paragraph(self):
        content = COMPLETE.replace(
            "One paragraph saying what this skill is for and when to run it.\n\n",
            "",
        )
        self.assertIn("title", self.check("example", content))

    def test_step_gap_fails(self):
        content = COMPLETE.replace("## Step 2 — Fix and re-measure", "## Step 3 — Fix and re-measure")
        self.assertIn("steps", self.check("example", content))

    def test_numbered_sections_are_not_steps(self):
        # local-seo style: "## 1. ..." headings instead of "## Step N".
        content = COMPLETE.replace("## Step 1 — Measure the baseline", "## 1. Measure the baseline")
        content = content.replace("## Step 2 — Fix and re-measure", "## 2. Fix and re-measure")
        self.assertIn("steps", self.check("example", content))

    def test_evidence_rule_after_step_one_does_not_count(self):
        # A rule heading that appears only after the workflow starts is
        # not the up-front evidence rule the format requires.
        content = replace_section(COMPLETE, "Evidence rule")
        content = content.replace(
            "## Step 2 — Fix and re-measure",
            "## Step 2 — Fix and re-measure\n\n## Evidence rule (read this first)\n\nLate rule.\n",
        )
        self.assertIn("evidence-rule", self.check("example", content))

    def test_headings_inside_fenced_code_block_do_not_count(self):
        # Required sections that only appear in an embedded example are
        # sample output, not document structure.
        content = (
            "# Example Skill\n\n"
            "One paragraph saying what this skill is for.\n\n"
            "```markdown\n"
            "## Preconditions\n\n"
            "## Evidence rule\n\n"
            "## Step 1 — Only in an example\n\n"
            "## Output format\n"
            "```\n"
        )
        self.assertEqual(
            self.check("example", content),
            ["preconditions", "evidence-rule", "steps", "output-format"],
        )

    def test_fenced_template_does_not_break_real_sections(self):
        # The output-format templates skills embed contain their own
        # "##" lines (even fake steps); they must not disturb the real
        # step numbering of an otherwise complete skill.
        content = COMPLETE + (
            "\n```markdown\n"
            "## Step 99 — Template only\n"
            "## Preconditions\n"
            "```\n"
        )
        self.assertEqual(self.check("example", content), [])

    def test_tilde_and_unclosed_fences(self):
        # ~~~ fences hide headings the same way, and an unclosed fence
        # swallows the rest of the file (CommonMark).
        tilde = COMPLETE.replace(
            "## Preconditions", "~~~\n## Preconditions\n~~~"
        )
        self.assertIn("preconditions", self.check("tilde", tilde))
        unclosed = COMPLETE.replace(
            "## Output format", "```markdown\n## Output format"
        )
        self.assertIn("output-format", self.check("unclosed", unclosed))


class ValidateTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def test_incomplete_allowlisted_skill_warns_not_fails(self):
        write_skill(self.root, "stub", COMPLETE.replace("## Preconditions\n\n- You have access to the thing you are about to measure.\n\n", ""))
        ok, warn, fail = validate_skills.validate(self.root, {"stub"})
        self.assertEqual((ok, warn, fail), (0, 1, 0))

    def test_incomplete_skill_fails(self):
        write_skill(self.root, "stub", COMPLETE.replace("## Output format", "## Reporting"))
        ok, warn, fail = validate_skills.validate(self.root, set())
        self.assertEqual((ok, warn, fail), (0, 0, 1))

    def test_complete_allowlisted_skill_fails_as_stale(self):
        write_skill(self.root, "done", COMPLETE)
        ok, warn, fail = validate_skills.validate(self.root, {"done"})
        self.assertEqual((ok, warn, fail), (0, 0, 1))

    def test_missing_skill_file_fails(self):
        (self.root / "empty").mkdir()
        ok, warn, fail = validate_skills.validate(self.root, set())
        self.assertEqual((ok, warn, fail), (0, 0, 1))

    def test_allowlist_parsing(self):
        allowlist = self.root / "allow.txt"
        allowlist.write_text("# comment\nstub-a  # trailing comment\n\nstub-b\n", encoding="utf-8")
        self.assertEqual(
            validate_skills.load_allowlist(allowlist), {"stub-a", "stub-b"}
        )
        self.assertEqual(
            validate_skills.load_allowlist(self.root / "does-not-exist"), set()
        )


if __name__ == "__main__":
    unittest.main(verbosity=2)
