"""Replay the captured pending canonical-review-gate run through the admitted
Pantheon integrator matcher (auto_integrator.outstanding_gate_dispatch_wait).

Usage: python3 -I replay.py <pantheon-runtime-root> <evidence.json>
Exits non-zero unless: the old title is ignored, the new run-name title is
recognized for the exact dispatched head, and an unrelated head is ignored.
"""
import copy
import datetime
import json
import sys
from pathlib import Path

runtime, evidence_path = Path(sys.argv[1]), Path(sys.argv[2])
sys.path.insert(0, str(runtime / "scripts" / "git"))
import auto_integrator  # noqa: E402

fixture = json.loads(evidence_path.read_text())["replay_fixture"]
run = fixture["captured_pending_run"]
now = datetime.datetime.fromisoformat(run["created_at"].replace("Z", "+00:00")).timestamp() + fixture["replay_age_seconds"]


class Runner:
    def __init__(self, title):
        self.run = dict(copy.deepcopy(run), display_title=title, name=title)

    def run_json(self, argv):
        path = argv[-1]
        if "actions/workflows?" in path:
            return {"workflows": [fixture["workflow"]]}
        if "/runs?event=workflow_dispatch" in path:
            return {"workflow_runs": [self.run]}
        raise AssertionError(path)


def check(title, head):
    return auto_integrator.outstanding_gate_dispatch_wait(
        Runner(title), repository=fixture["repository"], head_sha=head, now=now
    )


head, other = fixture["head_sha"], fixture["unrelated_head_sha"]
result = {
    "old_title_result": check(fixture["old_title"], head),
    "new_title_exact_head_result": check(fixture["new_title"], head),
    "new_title_other_head_result": check(fixture["new_title"], other),
}
print(json.dumps(result, indent=2))
ok = (result["old_title_result"] is None
      and result["new_title_exact_head_result"] is not None
      and result["new_title_other_head_result"] is None)
sys.exit(0 if ok else 1)
