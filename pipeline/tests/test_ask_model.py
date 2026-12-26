import asyncio
import contextlib
import io
import json
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

import httpx

sys.path.insert(0, str(Path(__file__).parent.parent))

import ask_model
from ask_model import Models, NoAnswer, SettingsError
from write_report import SCHEMA

KEYS = {"openrouter": "secret-one", "groq": "secret-two"}
A, B, GROQ = ("openrouter", "a:free"), ("openrouter", "b:free"), ("groq", "x")
FOREVER = float("inf")


def reply(content="{}", status=200, finish="stop", **more):
    return httpx.Response(status, json={"choices": [{"message": {"content": content}, "finish_reason": finish}], **more})


def error(code, status=None, headers=None, **more):
    return httpx.Response(status or code, json={"error": {"code": code, **more}}, headers=headers)


def busy():
    return error(429)


def used_up(reset_in=3600 * 8):
    return error(429, headers={"X-RateLimit-Remaining": "0", "X-RateLimit-Reset": str(int((time.time() + reset_in) * 1000))})


class Run:
    """The models of one run, with prepared replies instead of the internet."""

    def __init__(self, replies, good=(A,), backup=(), keys=KEYS, patience=0, checkers=()):
        self.replies, self.sent, self.output = list(replies), [], io.StringIO()
        self.http = httpx.AsyncClient(transport=httpx.MockTransport(self.handle))
        self.models = Models(self.http, keys, good, backup, patience, checkers)

    async def handle(self, request):
        self.sent.append(json.loads(request.content)["model"])
        answer = self.replies.pop(0)
        if isinstance(answer, Exception):
            raise answer
        if callable(answer):
            return await answer()
        return answer

    def ask(self, words="Hi", **options):
        with mock.patch.object(ask_model, "PAUSE", 0), contextlib.redirect_stdout(self.output):
            return asyncio.run(self.models.ask([{"role": "user", "content": words}], SCHEMA, **options))


class ModelsTest(unittest.TestCase):
    def test_a_busy_model_is_followed_by_the_next(self):
        run = Run([busy(), reply('{"a": 1}')], [A, B])
        self.assertEqual((run.ask(), run.sent), (({"a": 1}, "b:free"), ["a:free", "b:free"]))

    def test_busy_models_are_asked_until_the_time_is_up(self):
        trouble = [busy(), httpx.ConnectError("down"), error(503), error(500), error(529)]
        run = Run([*trouble * 20, reply()], patience=FOREVER)
        self.assertEqual((run.ask()[1], len(run.sent)), ("a:free", 101))
        with self.assertRaisesRegex(NoAnswer, "a:free: busy"):
            Run([busy()]).ask()

    def test_a_model_gets_two_chances_for_a_question(self):
        run = Run([reply("not json"), busy(), reply("[1]"), busy(), reply()], [A, B], patience=FOREVER)
        self.assertEqual((run.ask()[1], run.sent), ("b:free", ["a:free", "b:free", "a:free", "b:free", "b:free"]))

    def test_a_model_that_keeps_giving_bad_answers_is_left_out(self):
        no = reply("no")
        run = Run([no, no, reply(), no, no, reply(), no, reply(), reply()], [A], [GROQ], patience=FOREVER)
        for _ in range(4):
            self.assertEqual(run.ask()[1], "x")
        self.assertEqual(run.sent, ["a:free"] * 2 + ["x"] + ["a:free"] * 2 + ["x", "a:free", "x", "x"])

    def test_every_kind_of_bad_answer(self):
        async def slow():
            await asyncio.sleep(30)

        bad = [httpx.Response(502, text="<html>"), httpx.Response(200, text="<html>"), httpx.ReadTimeout("slow"), httpx.RemoteProtocolError("cut off"), slow,
               httpx.Response(200, content=b"[" * 200_000), httpx.Response(200, content=b"\xff\xfe"), httpx.Response(200, json=[]), httpx.Response(200, json=None),
               httpx.Response(200, json={"choices": []}), httpx.Response(200, json={"choices": [{"message": None}]}), httpx.Response(200, json={"choices": "x"}),
               reply(None), reply(""), reply([{"type": "text"}]), reply("not json"), reply("[1]"), reply("[" * 200_000), reply('{"a"', finish="length"),
               reply(error={"code": 502, "message": "x"}), httpx.Response(200, json={"choices": [{"error": {"code": 502}, "message": {"content": "{}"}}]}),
               reply(error="x"), error(400), error(413), error("odd", status=400), error(None, status=403), error(True, status=418)]
        with mock.patch.object(ask_model, "TIMEOUT", 0.05):
            for answer in bad:
                run = Run([answer])
                with self.assertRaises(NoAnswer, msg=answer):
                    run.ask()
                self.assertEqual(run.models.bad["a:free"], 1, answer)
                self.assertRegex(run.models.needs_you[0], "^No model from openrouter gave a usable answer. The last problem: a:free: ")

    def test_json_in_a_code_block_is_fine(self):
        self.assertEqual(Run([reply('```json\n{"a": 1}\n```')]).ask()[0], {"a": 1})

    def test_leaves_out_the_models_that_had_their_turn(self):
        run = Run([reply()], [A, B])
        self.assertEqual((run.ask(without={"a:free"})[1], run.sent), ("b:free", ["b:free"]))
        with self.assertRaisesRegex(NoAnswer, "no other model"):
            Run([]).ask(without={"a:free"})

    def test_an_answer_that_would_only_be_nice_to_have(self):
        run = Run([busy(), reply("no")], [A, B], [GROQ], patience=FOREVER)
        with self.assertRaises(NoAnswer):
            run.ask(patient=False)
        self.assertEqual(run.sent, ["a:free", "b:free"])

    def test_the_backup_comes_in_when_the_time_is_up(self):
        run = Run([busy(), busy(), busy(), reply()], [A, B], [GROQ])
        self.assertEqual((run.ask()[1], run.sent), ("x", ["a:free", "b:free", "x", "x"]))

    def test_counts_what_happened_for_the_log(self):
        run = Run([busy(), reply("no"), busy(), reply(), used_up(), reply(), reply()], [A, B], [GROQ], patience=FOREVER)
        for _ in range(3):
            run.ask()
        self.assertEqual(run.models.tally, {"a:free": {"times busy": 2, "times refused": 1}, "b:free": {"bad answers": 1, "good answers": 1}, "x": {"good answers": 2}})

    def test_a_second_model_gets_less_time(self):
        run = Run([busy(), reply()], [A, B], [GROQ], patience=FOREVER)
        with mock.patch.object(ask_model, "SHORT_PATIENCE", 0):
            self.assertEqual((run.ask(without={"a:free"})[1], run.sent), ("x", ["b:free", "x"]))

    def test_the_backup_comes_in_at_once_when_the_day_is_used_up(self):
        for refusal in (used_up(), error(429, metadata={"headers": {"X-RateLimit-Remaining": "0"}})):
            run = Run([refusal, reply(), reply()], [A, B], [B, GROQ], patience=FOREVER)
            self.assertEqual((run.ask()[1], run.ask()[1], run.sent), ("x", "x", ["a:free", "x", "x"]))
            self.assertEqual(run.models.needs_you, [])

    def test_the_limit_for_each_minute_only_means_wait(self):
        run = Run([used_up(reset_in=40), reply()], patience=FOREVER)
        self.assertEqual((run.ask()[1], len(run.sent)), ("a:free", 2))

    def test_a_refused_or_missing_key_needs_a_person(self):
        silent = "No model from openrouter gave a usable answer. The last problem: "
        for code in (401, 402):
            refused = error(code, message="bad key secret-one")
            run = Run([refused, refused, reply(), reply()], [A, B], [GROQ], patience=FOREVER)
            self.assertEqual((run.ask()[1], run.ask()[1], run.sent), ("x", "x", ["a:free", "b:free", "x", "x"]))
            self.assertEqual(run.models.needs_you, [f"{silent}b:free: refused the key (status {code})"])
            run = Run([refused, reply(), reply()], [A, B], [GROQ], patience=FOREVER)  # then the key is fine
            self.assertEqual((run.ask()[1], run.ask()[1], run.sent, run.models.needs_you), ("b:free", "b:free", ["a:free", "b:free", "b:free"], []))
        for keys in ({"groq": "k"}, {"groq": "k", "openrouter": ""}, {"groq": "k", "openrouter": None}):
            run = Run([reply()], [A, B], [GROQ], keys)
            self.assertEqual((run.ask()[1], run.sent, run.models.needs_you), ("x", ["x"], [f"{silent}there is no key"]))

    def test_a_provider_that_never_gives_a_usable_answer_needs_a_person(self):
        """For example when it no longer knows one of our settings. Busy days and long papers are normal."""
        run = Run([busy(), error(403), reply()], [A, B], [GROQ])
        self.assertEqual((run.ask()[1], run.models.needs_you), ("x", ["No model from openrouter gave a usable answer. The last problem: b:free: status 403"]))
        run = Run([reply(), used_up(), error(400), error(400)], [A], [GROQ])
        for expected in ([], ["No model from groq gave a usable answer. The last problem: x: status 400"]):
            with contextlib.suppress(NoAnswer):
                run.ask()
            self.assertEqual(run.models.needs_you, expected)
        run = Run([busy(), busy(), used_up()], [A], [GROQ])
        for words in ("Hi", "word " * 10_000):
            with self.assertRaises(NoAnswer), mock.patch.object(ask_model, "SHORT_PATIENCE", 0):
                run.ask(words)
        self.assertEqual(run.models.needs_you, [])

    def test_a_model_that_is_gone_is_named(self):
        for gone in (error(404), error(400, message="a:free is not a valid model ID"), error("model_decommissioned", status=400)):
            run = Run([gone, reply(), reply()], [A, B], patience=FOREVER)
            self.assertEqual((run.ask()[1], run.ask()[1], run.sent), ("b:free", "b:free", ["a:free", "b:free", "b:free"]))
            self.assertIn("WARNING: a:free is left out", run.output.getvalue())
            self.assertEqual(run.models.needs_you, ["a:free isn't offered any more, or not for free. If that lasts, replace it in models.toml."])

    def test_a_long_paper_is_not_sent_to_groq(self):
        run = Run([], [GROQ])
        with self.assertRaisesRegex(NoAnswer, "too long"):
            run.ask(words="word " * 10_000)

    def test_a_run_always_ends(self):
        run = Run([], patience=-ask_model.LAST_CALL - 1)
        with self.assertRaisesRegex(NoAnswer, "no time left"):
            run.ask()

    def test_when_to_start_no_more_papers(self):
        run = Run([busy(), reply("no"), reply(), *[reply()] * 30], [A, B], patience=FOREVER)
        run.ask()
        self.assertEqual((run.models.answers, run.models.finished), (2, False))
        while not run.models.finished:
            run.ask()
        self.assertEqual(run.models.answers, ask_model.ENOUGH)
        run = Run([error(401), used_up(), reply()], [A, B], [GROQ])
        run.ask()
        self.assertFalse(run.models.finished)
        run.models.out["groq"] = "x"
        self.assertTrue(run.models.finished)
        self.assertTrue(Run([], keys={}).models.finished)
        self.assertTrue(Run([], patience=-ask_model.LAST_CALL - 1).models.finished)

    def test_checkers_only_check(self):
        run = Run([busy(), reply(), busy(), reply()], [A], [B], checkers=[GROQ, B], patience=FOREVER)
        self.assertEqual((run.ask(check=True)[1], run.sent), ("b:free", ["x", "b:free"]))
        with self.assertRaises(NoAnswer):
            Run([], [A], checkers=[GROQ]).ask(check=True, without={"x"})
        # Groq's answers don't count towards the day's 50, and without anyone to check, writing makes no sense.
        run = Run([reply()], [A], checkers=[GROQ])
        run.ask(check=True)
        self.assertEqual((run.models.answers, run.models.finished), (0, False))
        run.models.out["x"] = "gone"
        self.assertTrue(run.models.finished)

    def test_waits_a_moment_when_a_model_says_so(self):
        with mock.patch.object(ask_model.asyncio, "sleep", mock.AsyncMock()) as sleep:
            run = Run([error(429, headers={"Retry-After": "3"}), reply()], [GROQ, A])
            self.assertEqual((run.ask()[1], sleep.await_args.args), ("x", (4,)))
            for headers in ({"Retry-After": "900"}, {"Retry-After": "soon"}, {}):  # then the next one gets the question
                self.assertEqual(Run([error(429, headers=headers), reply()], [GROQ, A]).ask()[1], "a:free")

    def test_the_weaker_checker_comes_last(self):
        with mock.patch.object(ask_model, "SHORT_PATIENCE", 0), self.assertRaises(NoAnswer):
            Run([busy()], [A], checkers=[GROQ]).ask(check=True)
        run = Run([used_up(), reply()], [A], checkers=[B])
        run.models.backup_checkers = [("groq", "y")]
        self.assertEqual(run.ask(check=True)[1], "y")

    def test_errors_never_show_the_key(self):
        run = Run([error(400, message="secret-one"), httpx.ConnectError("secret-one"), error(401, message="secret-two"), httpx.InvalidURL("x")], [A, B], [GROQ])
        with self.assertRaises(NoAnswer) as caught:
            run.ask()
        self.assertNotIn("secret", f"{caught.exception} {run.output.getvalue()} {run.models.needs_you}")

    def test_refuses_a_model_that_costs_money(self):
        for model in ("z-ai/glm-5.3", "openrouter/auto", "a:free:nitro"):
            run = Run([], [("openrouter", model)])
            with self.assertRaisesRegex(ValueError, "isn't free"):
                run.ask()


class SettingsTest(unittest.TestCase):
    def test_the_real_ones_are_all_free(self):
        good, backup, *checkers = ask_model.load_models()
        checkers = sum(checkers, [])
        self.assertTrue(good and all(provider == "openrouter" for provider, _ in good))
        self.assertIn("groq", dict(backup))
        # Whoever wrote the report, and whichever provider is down, somebody else can still read it.
        for provider in ("openrouter", "groq"):
            self.assertGreater(sum(checker[0] == provider for checker in checkers), 1)

    def test_mistakes_are_named(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "models.toml"
            for text, expected in [
                    ('[good]\nopenrouter = ["z-ai/glm-5.3"]', "isn't a free model"), ('[good]\nother = ["x:free"]', "isn't a free model"),
                    ('[good]\nopenrouter = ["x:free"]\n[backup]\nopenrouter = ["x"]', "isn't a free model"), ("[good]\nopenrouter = [1]", "isn't a free model"),
                    ('[backup]\nopenrouter = ["x:free"]', "no good models"),
                    ('[good]\nopenrouter = ["x:free"]\n[checkers]\nopenrouter = ["x:free"]', "fewer than two checkers"), ('[good]\nopenrouter = ["x:free"]\n[checkers]\ngroq = 1', "should have a list"), ("", "no good models"), ("[good", "can't be read"), ("good = 3", "should have a list"),
                    ("[good]\nopenrouter = 3", "should have a list"), ('[good]\nopenrouter = ["x:free"]\n[backup]\ngroq = "x"', "should have a list")]:
                path.write_text(text, encoding="utf-8")
                with self.assertRaisesRegex(SettingsError, expected, msg=text):
                    ask_model.load_models(path)
            with self.assertRaisesRegex(SettingsError, "can't be read"):
                ask_model.load_models(Path(folder) / "none.toml")


if __name__ == "__main__":
    unittest.main()
