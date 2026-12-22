from unittest import TestCase
from quality import pair_valid


class Quality(TestCase):
    def setUp(self):
        self.window = dict(sent=100, ok=100, errors=0, dropped=0, inflight=0,
                           lag=[.2, .5, 1], maxLag=5, scheduledMs=[1, 2, 3])

    def test_clean_pair(self):
        self.assertTrue(pair_valid(dict(rust=self.window, ts=self.window), 100))

    def test_single_bad_reader_excludes_both(self):
        for change in [dict(sent=99), dict(ok=99), dict(errors=1), dict(dropped=1),
                       dict(inflight=1), dict(lag=[1, 3, 4]), dict(lag=[1, 2, 6]),
                       dict(maxLag=101)]:
            with self.subTest(change=change):
                self.assertFalse(pair_valid(dict(ts=self.window, rust=self.window | change), 100))

    def test_stress(self):
        self.assertTrue(pair_valid(dict(ts=self.window, rust=self.window), 0))
