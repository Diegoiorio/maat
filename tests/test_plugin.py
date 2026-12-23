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

    def test_codex_manifest_and_marketplace(self):
        claude = json.loads(read("plugins", "maat", ".claude-plugin", "plugin.json"))
        codex = json.loads(read("plugins", "maat", "plugin.json"))
        self.assertEqual((codex["name"], codex["version"]), (claude["name"], claude["version"]))
        self.assertIn("agent-plugins.org", codex["$schema"])
        market = json.loads(read(".agents", "plugins", "marketplace.json"))
        [entry] = [p for p in market["plugins"] if p["name"] == "maat"]
        self.assertEqual(entry["source"], {"source": "local", "path": "./plugins/maat"})
        self.assertEqual(json.loads(read(".claude-plugin", "marketplace.json"))["plugins"][0]["source"], entry["source"]["path"])

    def test_skills_started_only_on_request_in_both(self):
        base = os.path.join(ROOT, "plugins", "maat", "skills")
        for name in os.listdir(base):
            head = read("plugins", "maat", "skills", name, "SKILL.md").split("---")[1]
            yaml_path = os.path.join(base, name, "agents", "openai.yaml")
            manual = "\ndisable-model-invocation: true\n" in head
            with self.subTest(name):
                self.assertEqual(os.path.exists(yaml_path), manual)
                if manual:
                    self.assertIn("allow_implicit_invocation: false", read(os.path.relpath(yaml_path, ROOT)))

    def test_relative_paths_for_codex(self):
        # in Codex ${CLAUDE_PLUGIN_ROOT} is not replaced inside a skill: the skills also give the path from their own file
        base = os.path.join(ROOT, "plugins", "maat", "skills")
        for name in os.listdir(base):
            text = read("plugins", "maat", "skills", name, "SKILL.md")
            for rel in re.findall(r"`(\.\./[\w./-]+)`", text):
                with self.subTest(skill=name, path=rel):
                    self.assertTrue(os.path.exists(os.path.normpath(os.path.join(base, name, rel))), rel)
        self.assertIn("../../agents/reviewer.md", read("plugins", "maat", "skills", "review", "SKILL.md"))

    def test_local_links(self):
        for doc in ["README.md", "CHANGELOG.md"]:
            for link in re.findall(r"(?:\]\(|src=\")([^)#\"]+)", read(doc)):
                if not link.startswith("http"):
                    self.assertTrue(os.path.exists(os.path.join(ROOT, link)), link)


if __name__ == "__main__":
    unittest.main()
