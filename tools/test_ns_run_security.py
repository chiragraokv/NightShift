"""Regression checks for metric extraction boundaries."""
import tempfile
import unittest
from pathlib import Path

from ns_run import extract_metric, validate_extractor


class MetricSecurityTest(unittest.TestCase):
    def test_valid_regex_and_json(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            output = root / "stdout.log"
            output.write_text('score=3.2\n{"score": 4}\n')
            self.assertEqual(extract_metric(output, r"regex:score=(\d+\.\d+)", root), 3.2)
            self.assertEqual(extract_metric(output, "json:score", root), 4.0)

    def test_rejects_path_and_symlink_escape(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            outside = root / "outside"
            outside.write_text("123")
            safe = root / "run"
            safe.mkdir()
            (safe / "stdout.log").symlink_to(outside)
            with self.assertRaises(ValueError):
                extract_metric(safe / "stdout.log", "json:score", safe)
            with self.assertRaises(ValueError):
                extract_metric(outside, "json:score", safe)

    def test_rejects_invalid_extractors_and_nonfinite_values(self):
        for extractor in ("regex:(a+)+$", "regex:(.*)", "json:score..other", "json:score.__proto__", "unknown:x"):
            with self.assertRaises(ValueError):
                validate_extractor(extractor)
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            output = root / "stdout.log"
            output.write_text('{bad json}\n{"score": NaN}\n{"score": Infinity}\n{"score": true}\n')
            self.assertIsNone(extract_metric(output, "json:score", root))
            output.write_text("x" * 1_000_001)
            with self.assertRaises(ValueError):
                extract_metric(output, "json:score", root)


if __name__ == "__main__":
    unittest.main()
