#!/usr/bin/env python3
"""After the current League run finishes, start N full runs, then ask Eco-Strat for a report.

Usage: python3 scripts/league-four-then-report.py [runs]
Default runs: 4 (or LEAGUE_RUNS env).
"""
from __future__ import annotations

import json
import os
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone

BASE = "http://127.0.0.1:5173"
STATUS = f"{BASE}/api/agents/status"
RUN = f"{BASE}/api/agents/league/run"
REPORT = f"{BASE}/api/agents/eco-strat/report"
POLL = 20


def parse_runs() -> int:
    if len(sys.argv) > 1:
        return max(1, int(sys.argv[1]))
    return max(1, int(os.environ.get("LEAGUE_RUNS", "4")))


RUNS = parse_runs()


def get(url: str):
    with urllib.request.urlopen(url, timeout=60) as response:
        return json.load(response)


def post(url: str, timeout: int = 60):
    request = urllib.request.Request(
        url, method="POST", data=b"{}", headers={"Content-Type": "application/json"},
    )
    with urllib.request.urlopen(request, timeout=timeout) as response:
        return response.status, json.load(response)


def stamp() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def league() -> dict:
    return get(STATUS).get("league") or {}


def wait_until_idle(label: str) -> None:
    print(f"{stamp()} waiting: {label}", flush=True)
    last_games = None
    while True:
        try:
            state = league()
        except Exception as error:
            print(f"{stamp()} status poll failed: {error}; retrying", flush=True)
            time.sleep(POLL)
            continue
        running = bool(state.get("running"))
        games, total = state.get("games"), state.get("total")
        phase, round_ = state.get("phase"), state.get("round")
        if running:
            if games != last_games:
                print(
                    f"{stamp()} {label}: {games}/{total} round {round_} phase {phase}",
                    flush=True,
                )
                last_games = games
            time.sleep(POLL)
            continue
        print(f"{stamp()} idle after {label} (last seen {last_games}/{total})", flush=True)
        time.sleep(3)
        return


def start_run(index: int) -> bool:
    try:
        code, body = post(RUN)
        state = body.get("league") or {}
        started = bool(state.get("running"))
        print(
            f"{stamp()} run {index}/{RUNS}: POST /api/agents/league/run -> {code}; "
            f"running={started} games={state.get('games')}/{state.get('total')}",
            flush=True,
        )
        if not started:
            detail = body.get("error") or state
            print(f"{stamp()} run {index}/{RUNS} did not start: {json.dumps(detail, default=str)[:400]}", flush=True)
        return started
    except urllib.error.HTTPError as error:
        detail = error.read().decode("utf-8", "replace")[:400]
        print(f"{stamp()} run {index}/{RUNS} failed HTTP {error.code}: {detail}", flush=True)
        return False
    except Exception as error:
        print(f"{stamp()} run {index}/{RUNS} failed: {error}", flush=True)
        return False


def request_report() -> None:
    print(f"{stamp()} requesting Eco-Strat report (may take several minutes)", flush=True)
    before = None
    try:
        before = (get(STATUS).get("ecoStrat") or {}).get("lastReport")
    except Exception:
        pass
    try:
        # Endpoint answers 202 and writes the report in the background.
        code, body = post(REPORT, timeout=60)
        print(f"{stamp()} Eco-Strat report queued -> {code}", flush=True)
        eco = body.get("ecoStrat") or {}
        if eco.get("reporting") is False and eco.get("lastReport") and eco.get("lastReport") != before:
            print(f"{stamp()} report already present: {json.dumps(eco.get('lastReport'), default=str)[:500]}", flush=True)
            return
    except urllib.error.HTTPError as error:
        detail = error.read().decode("utf-8", "replace")[:600]
        print(f"{stamp()} Eco-Strat report failed HTTP {error.code}: {detail}", flush=True)
        return
    except Exception as error:
        print(f"{stamp()} Eco-Strat report failed: {error}", flush=True)
        return

    deadline = time.time() + 45 * 60
    while time.time() < deadline:
        time.sleep(POLL)
        try:
            eco = get(STATUS).get("ecoStrat") or {}
        except Exception as error:
            print(f"{stamp()} report status poll failed: {error}; retrying", flush=True)
            continue
        reporting = bool(eco.get("reporting"))
        last = eco.get("lastReport")
        failure = eco.get("reportFailure")
        if failure and (not before or failure.get("at") != (before or {}).get("at")):
            print(f"{stamp()} Eco-Strat reportFailure: {json.dumps(failure, default=str)[:500]}", flush=True)
            return
        if last and last != before and not reporting:
            print(f"{stamp()} Eco-Strat report ready: {json.dumps(last, default=str)[:500]}", flush=True)
            return
        if reporting:
            print(f"{stamp()} Eco-Strat still writing report…", flush=True)
    print(f"{stamp()} timed out waiting for Eco-Strat report", flush=True)


def main() -> None:
    print(f"{stamp()} watcher started: wait current → {RUNS} full League runs → Eco-Strat report", flush=True)
    try:
        state = league()
        print(
            f"{stamp()} attach: running={state.get('running')} "
            f"{state.get('games')}/{state.get('total')} round {state.get('round')} phase {state.get('phase')}",
            flush=True,
        )
    except Exception as error:
        print(f"{stamp()} initial status failed: {error}", flush=True)

    wait_until_idle("current batch")

    for index in range(1, RUNS + 1):
        if not start_run(index):
            print(f"{stamp()} aborting remaining runs after failed start", flush=True)
            break
        wait_until_idle(f"scheduled run {index}/{RUNS}")

    request_report()
    print(f"{stamp()} watcher done", flush=True)


if __name__ == "__main__":
    main()
