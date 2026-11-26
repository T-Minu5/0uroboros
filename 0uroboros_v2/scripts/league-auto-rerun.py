#!/usr/bin/env python3
"""Wait until the League is idle, then start one more run with the current settings."""
from __future__ import annotations

import json
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone

BASE = "http://127.0.0.1:5173"
STATUS = f"{BASE}/api/agents/status"
RUN = f"{BASE}/api/agents/league/run"
POLL = 20


def get(url: str):
    with urllib.request.urlopen(url, timeout=30) as response:
        return json.load(response)


def post(url: str):
    request = urllib.request.Request(
        url, method="POST", data=b"{}", headers={"Content-Type": "application/json"},
    )
    with urllib.request.urlopen(request, timeout=30) as response:
        return response.status, json.load(response)


def stamp() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def main() -> None:
    print(f"{stamp()} watcher started; waiting for current League run to finish", flush=True)
    saw_running = False
    last_games = None
    while True:
        try:
            league = get(STATUS).get("league") or {}
        except Exception as error:
            print(f"{stamp()} status poll failed: {error}; retrying", flush=True)
            time.sleep(POLL)
            continue
        running = bool(league.get("running"))
        games, total = league.get("games"), league.get("total")
        phase, round_ = league.get("phase"), league.get("round")
        if running:
            saw_running = True
            if games != last_games:
                print(f"{stamp()} still running: {games}/{total} round {round_} phase {phase}", flush=True)
                last_games = games
            time.sleep(POLL)
            continue
        if not saw_running:
            print(f"{stamp()} League was already idle when watcher attached", flush=True)
        else:
            print(f"{stamp()} current run finished (last seen {last_games}/{total})", flush=True)
        time.sleep(3)
        try:
            code, body = post(RUN)
            started = (body.get("league") or {}).get("running")
            next_games = (body.get("league") or {}).get("games")
            next_total = (body.get("league") or {}).get("total")
            print(
                f"{stamp()} POST /api/agents/league/run -> {code}; "
                f"running={started} games={next_games}/{next_total}",
                flush=True,
            )
            if started:
                print(f"{stamp()} NEXT LEAGUE RUN STARTED", flush=True)
            else:
                detail = body.get("error") or body.get("league") or {}
                print(f"{stamp()} start did not leave League running: {json.dumps(detail, default=str)[:400]}", flush=True)
        except urllib.error.HTTPError as error:
            detail = error.read().decode("utf-8", "replace")[:400]
            print(f"{stamp()} start failed HTTP {error.code}: {detail}", flush=True)
        except Exception as error:
            print(f"{stamp()} start failed: {error}", flush=True)
        break
    print(f"{stamp()} watcher done", flush=True)


if __name__ == "__main__":
    main()
