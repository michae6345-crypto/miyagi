"""Tests for block_protected_push.py. Run: python3 -m unittest discover .claude/hooks"""
import json
import os
import subprocess
import sys
import tempfile
import unittest

HOOK = os.path.join(os.path.dirname(os.path.abspath(__file__)), "block_protected_push.py")


def make_repo(branch):
    d = tempfile.mkdtemp()
    subprocess.run(["git", "init", "-q", "-b", branch, d], check=True)
    return d


def run(command, cwd, tool="Bash"):
    payload = json.dumps({"tool_name": tool, "tool_input": {"command": command}, "cwd": cwd})
    return subprocess.run([sys.executable, HOOK], input=payload, capture_output=True, text=True).returncode


class BlockProtectedPush(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.feature = make_repo("claude/some-feature")
        cls.on_main = make_repo("main")
        cls.on_proxy = make_repo("claude/eng-proxy")

    def test_blocks_explicit_protected_targets(self):
        for cmd in [
            "git push origin main",
            "git push -f origin main",
            "git push --force-with-lease origin HEAD:main",
            "git push origin my-branch:refs/heads/main",
            "git push origin +feature:main",
            "git push origin claude/eng-proxy",
            "git push origin HEAD:claude/eng-proxy",
            "git push origin --delete main",
            "git push --all origin",
            "git push --mirror origin",
            "git -C . push origin main",
            "GIT_TRACE=1 git push origin main",
            "npm test && git push origin main",
            "git status; git push origin main",
        ]:
            with self.subTest(cmd=cmd):
                self.assertEqual(run(cmd, self.feature), 2)

    def test_blocks_bare_push_from_protected_branch(self):
        self.assertEqual(run("git push", self.on_main), 2)
        self.assertEqual(run("git push -u origin HEAD", self.on_proxy), 2)
        self.assertEqual(run(f"cd {self.on_main} && git push", self.feature), 2)

    def test_allows_normal_work(self):
        for cmd in [
            "git push -u origin claude/some-feature",
            "git push origin HEAD",
            "git push",
            "git push origin claude/eng-proxy-next",
            "git push origin HEAD:claude/eng-proxy-next",
            "git push origin feature:main-fix",
            "git fetch origin main",
            "git pull origin main",
            "git checkout main",
            "git rebase origin/main",
            "echo 'do not git push origin main'",
            "gh api repos/x/y/pulls -f base=main",
        ]:
            with self.subTest(cmd=cmd):
                self.assertEqual(run(cmd, self.feature), 0)
        self.assertEqual(run(f"cd {self.feature} && git push", self.on_main), 0)

    def test_ignores_other_tools_and_bad_input(self):
        self.assertEqual(run("git push origin main", self.feature, tool="Read"), 0)
        r = subprocess.run([sys.executable, HOOK], input="not json", capture_output=True, text=True)
        self.assertEqual(r.returncode, 0)


if __name__ == "__main__":
    unittest.main()
