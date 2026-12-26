"""
Asks a free AI model for an answer in a fixed format.

`models.toml` says which models. The good ones are often busy, so a run keeps asking them for up to
two hours. After that the backups get a turn. The checkers only read finished reports. Only free
models are allowed, so a mistake in the settings can't cost money. Every kind of retry has a limit,
so a run always ends.
"""

import asyncio
import json
import re
import time
import tomllib
from collections import Counter
from pathlib import Path

import httpx

from check_report import dig, text_of

SETTINGS = Path(__file__).parent / "models.toml"
URLS = {
    "openrouter": "https://openrouter.ai/api/v1/chat/completions",
    "groq": "https://api.groq.com/openai/v1/chat/completions",
}

GROQ_LIMIT = 8000        # tokens a minute on the free plan, for the question and the answer. Only an abstract fits
GROQ_EFFORT = "medium"   # Qwen answers without thinking first unless it is told to
LEAST_ROOM = 2000        # tokens a report needs
MOST_TOKENS = 40_000     # a model may write this much. Most of it is thinking, so a low limit cuts the report off
TIMEOUT = 10 * 60        # seconds for one answer
PAUSE = 45               # seconds before asking busy models again. That costs nothing, and asking often helps
PATIENCE = 2 * 60 * 60   # seconds a run waits for the good models, all papers together
A_MOMENT = 65             # seconds. Groq's limit is for each minute, and it says when it has room again
SHORT_PATIENCE = 5 * 60  # seconds a question waits for the backups, or for a second good model
LAST_CALL = 30 * 60      # seconds after PATIENCE in which new questions may still start
BAD_ANSWERS = 2          # to the same question, before a model isn't asked it any more
STRIKES = 5              # bad answers in the whole run, before a model isn't asked anything any more
ENOUGH = 24              # answers from OpenRouter in a run, before no more papers are started. It gives 50 a day, busy ones not counted


class SettingsError(Exception):
    """models.toml can't be used as it is."""


class ModelError(Exception):
    """This model gave a bad answer. It may do better the next time."""


class Busy(ModelError):
    """The model can't answer right now. Asking again costs none of the day's free requests."""

    def __init__(self, problem, wait=None):
        super().__init__(problem)
        self.wait = wait  # seconds, when it says how long


class Unusable(ModelError):
    """Asking this model again makes no sense today."""


class ModelGone(Unusable):
    """The model isn't offered any more, or not for free."""


class DayUsedUp(Unusable):
    """The day's free requests are gone, for every model of this provider."""


class NoAnswer(Exception):
    """No model could answer. The paper isn't to blame, so it waits for the next day."""


# ---- The settings ----

def is_free(provider, model):
    # Groq's plan is free as a whole. It has no paid use unless a card is added.
    return isinstance(model, str) and (provider == "groq" or provider == "openrouter" and model.endswith(":free"))


def load_models(path=SETTINGS):
    """The good models, the backups, the checkers and their backups, each a list of (provider, model) in the order to ask them."""
    try:
        settings = tomllib.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as e:
        raise SettingsError(f"{path.name} can't be read: {e}") from None
    groups = []
    for name in ("good", "backup", "checkers", "backup_checkers"):
        providers = settings.get(name, {})
        if not isinstance(providers, dict) or not all(isinstance(models, list) for models in providers.values()):
            raise SettingsError(f"{path.name}: [{name}] should have a list of models for each provider")
        groups.append([(provider, model) for provider, models in providers.items() for model in models])
    for provider, model in sum(groups, []):
        if not is_free(provider, model):
            raise SettingsError(f"{path.name}: '{model}' from '{provider}' isn't a free model")
    if not groups[0]:
        raise SettingsError(f"{path.name} lists no good models")
    if len({model for _, model in groups[2] + groups[3]}) < 2:
        raise SettingsError(f"{path.name} lists fewer than two checkers. A model can't check its own report")
    return groups


# ---- One question to one model ----

def groq_room(messages):
    """How many tokens Groq's free plan leaves for the answer. Our questions have about 3.9 characters to a token."""
    return GROQ_LIMIT - int(sum(len(m["content"]) for m in messages) / 3.6)


async def ask(http, key, provider, model, messages, schema):
    """Returns the answer as an object."""
    if not is_free(provider, model):
        raise ValueError(f"{model} isn't free")
    body = {
        "model": model, "messages": messages, "temperature": 0.2, "max_tokens": MOST_TOKENS,
        "response_format": {"type": "json_schema", "json_schema": {"name": "report", "strict": True, "schema": schema}},
    }
    if provider == "openrouter":
        body["provider"] = {"require_parameters": True}  # never a host that ignores the format
    else:
        body.update(max_tokens=groq_room(messages), reasoning_effort=GROQ_EFFORT)
    try:
        # The timeout of httpx starts again with every byte, and OpenRouter keeps sending some while a model thinks.
        async with asyncio.timeout(TIMEOUT):
            resp = await http.post(URLS[provider], json=body, timeout=TIMEOUT, headers={"Authorization": f"Bearer {key}"})
    except (httpx.ConnectError, httpx.ConnectTimeout):
        raise Busy("can't be reached") from None
    except TimeoutError:
        raise ModelError("took too long") from None
    except (httpx.HTTPError, httpx.InvalidURL) as e:
        raise ModelError(type(e).__name__) from None
    try:
        answer = resp.json()
    except (ValueError, RecursionError):
        answer = None  # an outage often comes as a web page

    # When a model fails halfway, the error comes with status 200.
    error = dig(answer, "error") or dig(answer, "choices", 0, "error")
    if resp.status_code != 200 or error:
        raise refusal(provider, resp, error)
    if answer is None:
        raise ModelError("the answer isn't JSON")
    if dig(answer, "choices", 0, "finish_reason") == "length":
        raise ModelError("the answer was cut off")
    return read_json(text_of(dig(answer, "choices", 0, "message", "content")))


def refusal(provider, resp, error):
    """The right exception for an error. Its own message is never shown, because it can repeat parts of the request."""
    code = dig(error, "code")
    status = code if type(code) is int else resp.status_code
    if status in (401, 402):
        # Only this model is left out, because the trouble can also be between OpenRouter and the model's host.
        return Unusable(f"refused the key (status {status})")
    if status == 404 or code == "model_decommissioned" or "not a valid model" in text_of(dig(error, "message")):
        return ModelGone("isn't offered any more")
    if status == 429 and provider == "openrouter" and day_is_used_up(resp, error):
        return DayUsedUp("the day's free requests are used up")
    # 502 means that the model itself gave a bad answer. The other codes in the 500s are trouble at the provider.
    if status == 429 or status >= 500 and status != 502:
        wait = resp.headers.get("retry-after", "")
        return Busy(f"busy (status {status})", int(wait) if wait.isdigit() else None)
    return ModelError(f"status {status}")


def day_is_used_up(resp, error):
    """OpenRouter's own limits come with these headers. A busy model's refusal doesn't have them."""
    inside = dig(error, "metadata", "headers")
    inside = inside.items() if isinstance(inside, dict) else ()
    headers = {str(name).lower(): str(value) for name, value in [*inside, *resp.headers.items()]}
    reset = headers.get("x-ratelimit-reset", "")
    # There is a limit for each minute too. This says when it starts again, in milliseconds.
    soon = reset.isdigit() and int(reset) / 1000 - time.time() < 5 * 60
    return headers.get("x-ratelimit-remaining") == "0" and not soon


def read_json(content):
    text = re.sub(r"^\s*```(?:json)?|```\s*$", "", content).strip()
    try:
        value = json.loads(text)
    except (ValueError, RecursionError):
        raise ModelError("the answer isn't JSON") from None
    if not isinstance(value, dict):
        raise ModelError("the answer isn't an object")
    return value


# ---- All the models, for the length of one run ----

class Models:
    """Finds a model that answers, and remembers which ones gave trouble."""

    def __init__(self, http, keys, good, backup=(), patience=PATIENCE, checkers=(), backup_checkers=()):
        self.http, self.keys = http, keys
        self.good, self.backup = list(good), list(backup)
        self.checkers, self.backup_checkers = list(checkers), list(backup_checkers)
        self.until = time.monotonic() + patience
        self.answers = 0       # from OpenRouter, which is the one that counts them by the day
        self.tally = {}        # for the log: how often each model answered, or didn't
        self.bad = Counter()   # bad answers of each model
        self.out = {}          # models and providers that can't be used any more, and why
        self.gone = []         # models that aren't offered any more
        self.trouble = {}      # the last problem with each provider, leaving out busy ones
        self.answered = set()  # providers that gave a usable answer
        for provider, _ in self.good + self.backup + self.checkers + self.backup_checkers:
            if not keys.get(provider):
                self.out[provider] = self.trouble[provider] = "there is no key"

    @property
    def needs_you(self):
        """What a person has to look at."""
        silent = [provider for provider in self.trouble if provider not in self.answered]
        return [f"{model} isn't offered any more, or not for free. If that lasts, replace it in models.toml." for model in self.gone] + [
            f"No model from {provider} gave a usable answer. The last problem: {self.trouble[provider]}" for provider in silent]

    @property
    def finished(self):
        """Whether it makes no sense to start on another paper: no time, nobody left to ask, or enough for one day."""
        def silent(models):
            return bool(models) and all(provider in self.out or model in self.out for provider, model in models)
        return self._too_late() or silent(self.good + self.backup) or silent(self.checkers + self.backup_checkers) or self.answers >= ENOUGH

    def _too_late(self):
        return time.monotonic() > self.until + LAST_CALL

    async def ask(self, messages, schema, without=(), patient=True, check=False):
        """
        The first usable answer, and the model that gave it.

        without: models not to ask. patient=False only asks each good model once, for an answer
        that would be nice to have. check=True asks the checkers instead of the models that write.
        """
        problems, bad = {}, Counter()
        for group in (self.checkers, self.backup_checkers) if check else (self.good, self.backup) if patient else (self.good,):
            until = time.monotonic() + SHORT_PATIENCE
            if group is self.good:
                # When one model had its turn, an hour for another one would leave no time for the next papers.
                until = min(until, self.until) if without else self.until
            elif group is self.checkers:
                until = max(until, self.until)  # a finished report is worth waiting for
            left = [(provider, model) for provider, model in group if model not in without]
            while left:
                for provider, model in list(left):
                    try:
                        return await self._ask_in_a_moment(provider, model, messages, schema), model
                    except ModelError as e:
                        problems[model] = e
                        bad[model] += not isinstance(e, Busy)
                        if isinstance(e, Unusable) or bad[model] == BAD_ANSWERS:
                            left.remove((provider, model))
                if not patient or not left or time.monotonic() >= until:
                    break
                await asyncio.sleep(PAUSE)
        raise NoAnswer("; ".join(f"{model}: {problem}" for model, problem in problems.items()) or "no other model is left")

    async def _ask_in_a_moment(self, provider, model, messages, schema):
        try:
            return await self._ask(provider, model, messages, schema)
        except Busy as e:
            if e.wait is None or e.wait > A_MOMENT:
                raise
            await asyncio.sleep(e.wait + 1)
        return await self._ask(provider, model, messages, schema)

    async def _ask(self, provider, model, messages, schema):
        if self._too_late():
            raise Unusable("no time left")
        if provider in self.out or model in self.out:
            raise Unusable(self.out.get(provider) or self.out[model])
        if provider == "groq" and groq_room(messages) < LEAST_ROOM:
            raise Unusable("the text is too long for Groq's free plan")
        tally = self.tally.setdefault(model, Counter())
        try:
            answer = await ask(self.http, self.keys[provider], provider, model, messages, schema)
        except Busy:
            tally["times busy"] += 1
            raise
        except DayUsedUp as e:
            tally["times refused"] += 1
            self.out[provider] = str(e)
            raise
        except ModelError as e:
            tally["bad answers"] += 1
            self._remember(provider, model, e)
            raise
        tally["good answers"] += 1
        self.answers += provider == "openrouter"
        self.answered.add(provider)
        return answer

    def _remember(self, provider, model, problem):
        self.answers += provider == "openrouter"
        self.bad[model] += 1
        if isinstance(problem, ModelGone):
            self.gone.append(model)
        else:
            self.trouble[provider] = f"{model}: {problem}"
        if isinstance(problem, Unusable) or self.bad[model] == STRIKES:
            self.out[model] = str(problem) if isinstance(problem, Unusable) else "gave too many bad answers"
            print(f"WARNING: {model} is left out for the rest of this run: {self.out[model]}")
