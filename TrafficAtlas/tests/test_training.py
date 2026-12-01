import json
import shutil
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import pandas as pd
from ml import train


class TrainingTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.data = Path(self.tmp.name)
        self.source = train.DATA
        redirect = patch.object(train, "DATA", self.data)
        redirect.start()
        self.addCleanup(redirect.stop)
        shutil.copy(self.source / "network.json", self.data)
        shutil.copy(self.source / "observations.csv", self.data)

    def test_training_from_csv_reproduces_bundle_and_archive(self):
        train.run()
        actual = json.loads((self.data / "trained.json").read_text())
        expected = json.loads((self.source / "trained.json").read_text())
        self.assertEqual(actual["eligible"], expected["eligible"])
        import numpy as np
        for model, splits in expected["metrics"].items():
            for split, metrics in splits.items():
                for name, values in metrics.items():
                    np.testing.assert_allclose(actual["metrics"][model][split][name], values, atol=1e-7)
        from contextlib import closing
        with closing(sqlite3.connect(self.data / "traffic.sqlite")) as db:
            self.assertEqual(db.execute("pragma integrity_check").fetchone(), ("ok",))
            self.assertEqual(db.execute("select count(*) from observations").fetchone()[0], expected["count"])
            for road, time, value in db.execute("select road,time,value from observations"):
                self.assertEqual(value, expected["series"][road][time[:16].replace(" ", "T")])

    def test_short_archive_preserves_existing_output(self):
        file = self.data / "observations.csv"
        pd.read_csv(file).iloc[:80].to_csv(file,index=False)
        bundle = self.data / "trained.json"
        bundle.write_text("previous")
        with self.assertRaisesRegex(ValueError, "No complete forecast windows"):
            train.run()
        self.assertEqual(bundle.read_text(), "previous")

    def test_duplicate_observations_fail(self):
        file = self.data / "observations.csv"
        data = pd.read_csv(file)
        pd.concat([data,data.iloc[:1]]).to_csv(file,index=False)
        with self.assertRaisesRegex(ValueError,"unique"):
            train.run()
