import hashlib
import json
import tarfile
import unittest
import zipfile

import package as pkg


class Packaging(unittest.TestCase):
    def test_archives(self):
        for name in [pkg.ZIP, pkg.SERVER]:
            digest = hashlib.sha256((pkg.OUT / name).read_bytes()).hexdigest()
            self.assertEqual((pkg.OUT / (name + ".sha256")).read_text().split(), [digest, name])
        with zipfile.ZipFile(pkg.OUT / pkg.ZIP) as client:
            self.assertIsNone(client.testzip())
            self.assertEqual(client.namelist(), pkg.EXT_FILES)
            for path in client.namelist():
                pkg.inspect(path, client.read(path))
            manifest = json.loads(client.read("manifest.json"))
            self.assertEqual(manifest["host_permissions"], [pkg.API + "/*"])
            self.assertIn(manifest["background"]["service_worker"], client.namelist())
        with tarfile.open(pkg.OUT / pkg.SERVER) as server:
            self.assertEqual(server.getnames(), pkg.SERVER_FILES)
            for entry in server:
                self.assertTrue(entry.isfile())
                self.assertNotRegex(entry.name, r"(^|/)(\.env|\.git|data|artifacts|node_modules)(/|$)|\.(joblib|csv|jsonl|pem)$")
                pkg.inspect(entry.name, server.extractfile(entry).read())
            data = server.extractfile("web/downloads/" + pkg.ZIP).read()
            self.assertEqual(data, (pkg.OUT / pkg.ZIP).read_bytes())
            self.assertIn(pkg.sha(data), server.extractfile("web/index.html").read().decode())

    def test_reject_development_or_credentials(self):
        for value in (b"http://localhost", b"127.0.0.1", b"GROQ_API_KEY=example", b"Bearer " + b"x"*43):
            with self.assertRaises(ValueError):
                pkg.inspect("test", value)


if __name__ == "__main__":
    unittest.main()
