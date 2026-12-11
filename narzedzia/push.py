#!/usr/bin/env python3
"""Wysyła pliki do repo przez Git Data API - jeden commit na wywołanie.

Użycie:
    GITHUB_ACCESS_TOKEN=... python3 narzedzia/push.py "projekt: co zmieniono" plik1 plik2 ...
"""
import base64
import json
import os
import sys
import urllib.error
import urllib.request

REPO = os.environ.get("PUSH_REPO", "Szkrobol/ekstraktor-faktur")
TOKEN = os.environ["GITHUB_ACCESS_TOKEN"]


def api(method, path, body=None):
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(
        "https://api.github.com" + path,
        data=data,
        method=method,
        headers={
            "Authorization": "Bearer " + TOKEN,
            "Accept": "application/vnd.github+json",
            "Content-Type": "application/json",
            "User-Agent": "ekstraktor-faktur-push",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", "replace")[:800]
        raise SystemExit("HTTP %s %s\n%s" % (exc.code, path, detail))


def main():
    if len(sys.argv) < 3:
        raise SystemExit('Użycie: push.py "komunikat" plik...')
    message = sys.argv[1]
    paths = sys.argv[2:]

    ref = api("GET", "/repos/%s/git/ref/heads/main" % REPO)
    head = ref["object"]["sha"]
    commit = api("GET", "/repos/%s/git/commits/%s" % (REPO, head))
    base_tree = commit["tree"]["sha"]

    entries = []
    for path in paths:
        with open(path, "rb") as fh:
            data = fh.read()
        blob = api("POST", "/repos/%s/git/blobs" % REPO, {
            "content": base64.b64encode(data).decode("ascii"),
            "encoding": "base64",
        })
        entries.append({
            "path": path.replace(os.sep, "/"),
            "mode": "100644",
            "type": "blob",
            "sha": blob["sha"],
        })
        print("  blob %-62s %9d B" % (path, len(data)))

    tree = api("POST", "/repos/%s/git/trees" % REPO, {"base_tree": base_tree, "tree": entries})
    new_commit = api("POST", "/repos/%s/git/commits" % REPO, {
        "message": message,
        "tree": tree["sha"],
        "parents": [head],
    })
    api("PATCH", "/repos/%s/git/refs/heads/main" % REPO, {"sha": new_commit["sha"]})
    print("commit %s: %s" % (new_commit["sha"][:10], message))


if __name__ == "__main__":
    main()
