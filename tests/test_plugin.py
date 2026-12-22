"""The files of the plugin agree with each other: version, names, links, front matter."""
import json
import os
import re
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def read(*parts):
    with open(os.path.join(ROOT, *parts), encoding="utf-8") as f:
        return f.read()


class Plugin(unittest.TestCase):
    def test_version_is_the_same_everywhere(self):
        version = json.loads(read("plugins", "maat", ".claude-plugin", "plugin.json"))["version"]
        self.assertEqual(re.search(r"^## (\S+)", read("CHANGELOG.md"), re.M).group(1), version)
        tags = set(re.findall(r"maat\.git#v([\d.]+)", read("README.md")))
        self.assertEqual(tags, {version, "1.10.0"})  # this one, and the one to go back to

    def test_front_matter(self):
        for path, name in [("skills/change/SKILL.md", "change"), ("skills/review/SKILL.md", "review"), ("skills/spec/SKILL.md", "spec"), ("agents/reviewer.md", "reviewer")]:
            head = read("plugins", "maat", *path.split("/")).split("---")[1]
            self.assertIn("\nname: %s\n" % name, head)
            self.assertIn("\ndescription: ", head)

    def test_files_named_by_the_plugin_exist(self):
        base = os.path.join(ROOT, "plugins", "maat")
        for folder, _, files in os.walk(base):
            for f in files:
                if f.endswith((".md", ".json")):
                    for p in re.findall(r"\$\{CLAUDE_PLUGIN_ROOT\}/([\w./-]+)", read(os.path.relpath(os.path.join(folder, f), ROOT))):
                        self.assertTrue(os.path.exists(os.path.join(base, p)), p)

    def test_local_links(self):
        for doc in ["README.md", "CHANGELOG.md"]:
            for link in re.findall(r"(?:\]\(|src=\")([^)#\"]+)", read(doc)):
                if not link.startswith("http"):
                    self.assertTrue(os.path.exists(os.path.join(ROOT, link)), link)


if __name__ == "__main__":
    unittest.main()
