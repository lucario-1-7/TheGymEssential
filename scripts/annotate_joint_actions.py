"""
One-time batch annotation script for exercise joint actions using Groq.

Usage:
    python scripts/annotate_joint_actions.py --api-key=gsk_...
    OR set environment variable: export GROQ_API_KEY=gsk_...
    python scripts/annotate_joint_actions.py

Options:
    --model=llama-3.3-70b-versatile  (default: llama-3.3-70b-versatile)
    --batch-size=5                   (number of exercises per API call)
    --delay=0.6                      (seconds to wait between requests)
    --apply                          (also write the movements into frontend/src/local/seed.js,
                                     replacing any edited there by hand; off by default)
"""

import os
import sys
import json
import time
import re
import urllib.request
import urllib.error

# ── Closed Joint-Action Taxonomy ─────────────────────────────────────────────
JOINT_ACTION_TAXONOMY = {
    "shoulder": [
        "flexion",
        "extension",
        "abduction",
        "adduction",
        "horizontal abduction",
        "horizontal adduction",
        "internal rotation",
        "external rotation",
    ],
    "elbow": ["flexion", "extension"],
    "hip": [
        "flexion",
        "extension",
        "abduction",
        "adduction",
        "internal rotation",
        "external rotation",
    ],
    "knee": ["flexion", "extension"],
    "ankle": ["plantarflexion", "dorsiflexion"],
    "spine": ["flexion", "extension", "rotation", "lateral flexion"],
    "scapula": ["elevation", "depression", "retraction", "protraction"],
}

VALID_ACTIONS = {
    f"{joint}:{action}"
    for joint, actions in JOINT_ACTION_TAXONOMY.items()
    for action in actions
}

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE_FILE = os.path.join(os.path.dirname(__file__), "joint_actions_cache.json")
SEED_FILE = os.path.join(ROOT_DIR, "frontend", "src", "local", "seed.js")
FALLBACK_RAW = os.path.join(
    os.environ.get("USERPROFILE", ""),
    ".gemini",
    "antigravity",
    "brain",
    "84f5bf1e-b981-41da-926e-5364a837ea24",
    "scratch",
    "exercises.json",
)


def get_arg(name, default):
    prefix = f"--{name}="
    for arg in sys.argv[1:]:
        if arg.startswith(prefix):
            return arg[len(prefix) :]
    return default


API_KEY = (
    get_arg("api-key", "")
    or os.environ.get("GROQ_API_KEY", "")
    or os.environ.get("GROQ_KEY", "")
)
REQUESTED_MODEL = get_arg("model", "")
BATCH_SIZE = int(get_arg("batch-size", "5"))
DELAY = float(get_arg("delay", "0.6"))
APPLY = "--apply" in sys.argv
NOT_APPLIED = "seed.js was not changed. Run again with --apply to write the movements into it."


def resolve_model(api_key, requested=""):
    if requested:
        return requested
    try:
        url = "https://api.groq.com/openai/v1/models"
        req = urllib.request.Request(url, headers={"Authorization": f"Bearer {api_key}"})
        with urllib.request.urlopen(req) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            ids = {m["id"] for m in data.get("data", [])}
            preferred = [
                "openai/gpt-oss-120b",
                "qwen/qwen3.8-27b",
                "llama-3.3-70b-versatile",
                "openai/gpt-oss-20b",
                "llama-3.1-8b-instant",
            ]
            for p in preferred:
                if p in ids:
                    return p
            for mid in ids:
                if "whisper" not in mid and "guard" not in mid:
                    return mid
    except Exception:
        pass
    return "openai/gpt-oss-120b"


def load_raw_exercises():
    local_raw = os.path.join(os.path.dirname(__file__), "exercises.json")
    if os.path.exists(local_raw):
        with open(local_raw, "r", encoding="utf-8") as f:
            raw_list = json.load(f)
    elif os.path.exists(FALLBACK_RAW):
        with open(FALLBACK_RAW, "r", encoding="utf-8") as f:
            raw_list = json.load(f)
    else:
        print("Downloading raw exercise catalog with instructions...")
        url = "https://raw.githubusercontent.com/yuhonas/free-exercise-db/main/dist/exercises.json"
        req = urllib.request.urlopen(url)
        raw_list = json.loads(req.read().decode("utf-8"))
        with open(local_raw, "w", encoding="utf-8") as f:
            json.dump(raw_list, f, indent=2)

    return {e.get("name", "").strip().lower(): e for e in raw_list}


# Matches one catalog entry in seed.js, capturing its name, movements and aliases.
# Strings may use either quote style and hold escaped quotes. The tempered gap keeps a
# match from running into the next entry when a field is missing.
STRING = r"""(?:'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")"""
LIST = rf"\[(?:[\s,]|{STRING})*\]"
GAP = r"(?:(?!\{\s*name:)[\s\S])*?"
ENTRY_PATTERN = re.compile(
    rf"(\{{\s*name:\s*)({STRING})({GAP}\bmovements:\s*)({LIST})({GAP}\baliases:\s*)({LIST})"
)


def parse_strings(source):
    return [re.sub(r"\\(.)", r"\1", s[1:-1]) for s in re.findall(STRING, source)]


def load_seed_exercises():
    with open(SEED_FILE, "r", encoding="utf-8") as f:
        content = f.read()
    return [
        {"name": parse_strings(m.group(2))[0], "aliases": parse_strings(m.group(6))}
        for m in ENTRY_PATTERN.finditer(content)
    ]


def load_cache():
    if os.path.exists(CACHE_FILE):
        try:
            with open(CACHE_FILE, "r", encoding="utf-8") as f:
                return json.load(f)
        except Exception:
            return {}
    return {}


def save_cache(cache):
    with open(CACHE_FILE, "w", encoding="utf-8") as f:
        json.dump(cache, f, indent=2)


def create_cache_lookup(cache):
    """Most of the cache was built under names the catalog has since changed, so an exercise
    is looked up by its current name first and then by its aliases, ignoring case like the app."""
    by_key = {name.strip().lower(): movements for name, movements in cache.items() if movements}

    def find(name, aliases):
        for n in [name, *aliases]:
            movements = by_key.get(n.strip().lower())
            if movements:
                return movements
        return None

    return find


SYSTEM_PROMPT = f"""You are an expert biomechanist, kinesiologist, and strength coach.
Your task is to identify the primary anatomical joint actions (concentric & main moving phase) for resistance exercises.

You MUST choose joint actions strictly from this CLOSED taxonomy:
{json.dumps(JOINT_ACTION_TAXONOMY, indent=2)}

Rules:
- Format each item as "joint:action" in lowercase (e.g. "shoulder:horizontal adduction", "elbow:extension", "hip:flexion").
- Focus on the primary moving joints and actions during the active phase of the exercise.
- Only output valid actions from the exact list provided above.
- Return a JSON object with a list under "results":
{{
  "results": [
    {{
      "name": "Barbell Bench Press - Medium Grip",
      "movements": ["shoulder:horizontal adduction", "elbow:extension", "scapula:protraction"]
    }}
  ]
}}
"""


def call_groq(batch_items, api_key, model, retries=3):
    user_payload = [
        {
            "name": item["name"],
            "primaryMuscles": item.get("primaryMuscles", []),
            "secondaryMuscles": item.get("secondaryMuscles", []),
            "instructions": (
                " ".join(item["instructions"][:3])
                if isinstance(item.get("instructions"), list)
                else str(item.get("instructions", ""))
            ),
        }
        for item in batch_items
    ]

    body = json.dumps(
        {
            "model": model,
            "messages": [
                {"role": "system", "content": SYSTEM_PROMPT},
                {
                    "role": "user",
                    "content": f"Annotate primary joint actions for:\n{json.dumps(user_payload, indent=2)}",
                },
            ],
            "response_format": {"type": "json_object"},
            "temperature": 0.1,
        }
    ).encode("utf-8")

    req = urllib.request.Request(
        "https://api.groq.com/openai/v1/chat/completions",
        data=body,
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {api_key}",
        },
    )

    for attempt in range(1, retries + 1):
        try:
            with urllib.request.urlopen(req) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                content = data["choices"][0]["message"]["content"]
                parsed = json.loads(content)
                return parsed.get("results") or parsed.get("exercises") or []
        except urllib.error.HTTPError as e:
            if e.code == 429:
                print(f"\nRate limited (429). Waiting 10s... (attempt {attempt}/{retries})")
                time.sleep(10)
                continue
            if attempt == retries:
                raise
            time.sleep(2 * attempt)
        except Exception:
            if attempt == retries:
                raise
            time.sleep(2 * attempt)
    return []


def inject_into_seed(cache):
    print("\nInjecting movements into seed.js...")
    # newline="" keeps the file's own line endings on every platform.
    with open(SEED_FILE, "r", encoding="utf-8", newline="") as f:
        content = f.read()

    find_movements = create_cache_lookup(cache)
    updated = 0

    def repl(m):
        nonlocal updated
        movements = find_movements(parse_strings(m.group(2))[0], parse_strings(m.group(6)))
        if not movements:
            return m.group(0)
        updated += 1
        mov_str = "[" + ", ".join(f"'{mv}'" for mv in movements) + "]"
        return "".join([*m.group(1, 2, 3), mov_str, *m.group(5, 6)])

    new_content, total = ENTRY_PATTERN.subn(repl, content)

    if total == 0:
        sys.exit(
            "Error: no exercise entries found in seed.js, so its format may have changed. File not written."
        )
    if updated == 0:
        sys.exit(f"Error: none of the {total} exercises in seed.js are in the cache. File not written.")

    with open(SEED_FILE, "w", encoding="utf-8", newline="") as f:
        f.write(new_content)

    print(f"Set movements on {updated} of {total} exercises in seed.js.")


def main():
    print("=== Exercise Joint Action Annotation (Groq) ===\n")
    if not API_KEY:
        print("Error: No Groq API key provided.")
        print("Run with: python scripts/annotate_joint_actions.py --api-key=gsk_...")
        print("Or set GROQ_API_KEY environment variable.")
        sys.exit(1)

    active_model = resolve_model(API_KEY, REQUESTED_MODEL)
    print(f"Using Groq model: {active_model}")

    raw_catalog = load_raw_exercises()
    seed_exercises = load_seed_exercises()
    print(f"Total exercises in seed.js: {len(seed_exercises)}")

    cache = load_cache()
    print(f"Already cached: {len(cache)}")

    find_movements = create_cache_lookup(cache)
    pending = [ex["name"] for ex in seed_exercises if not find_movements(ex["name"], ex["aliases"])]
    print(f"Remaining to annotate: {len(pending)}\n")

    if not pending:
        print("All exercises are annotated in cache!")
        if APPLY:
            inject_into_seed(cache)
        else:
            print(NOT_APPLIED)
        return

    for i in range(0, len(pending), BATCH_SIZE):
        batch = pending[i : i + BATCH_SIZE]
        batch_items = []
        for name in batch:
            raw = raw_catalog.get(name.strip().lower(), {})
            batch_items.append(
                {
                    "name": name,
                    "primaryMuscles": raw.get("primaryMuscles", []),
                    "secondaryMuscles": raw.get("secondaryMuscles", []),
                    "instructions": raw.get("instructions", []),
                }
            )

        print(
            f"[{i + 1}-{min(i + BATCH_SIZE, len(pending))}/{len(pending)}] Calling Groq ({active_model})... ",
            end="",
            flush=True,
        )

        try:
            results = call_groq(batch_items, API_KEY, active_model)
            for res in results:
                if not isinstance(res, dict) or not res.get("name"):
                    continue
                actions = [
                    m.lower().strip()
                    for m in res.get("movements", [])
                    if m.lower().strip() in VALID_ACTIONS
                ]
                match_name = next(
                    (n for n in batch if n.lower() == res["name"].lower()),
                    res["name"],
                )
                cache[match_name] = actions

            save_cache(cache)
            print("Done. Saved.")
        except Exception as e:
            print(f"\nBatch error: {e}")
            save_cache(cache)
            time.sleep(5)

        time.sleep(DELAY)

    print(f"\nFinished! Total annotated: {len(cache)}")
    if APPLY:
        inject_into_seed(cache)
    else:
        print(NOT_APPLIED)


if __name__ == "__main__":
    main()
