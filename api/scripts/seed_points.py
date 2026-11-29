"""Seed a few points-ledger rows, for local and staging testing (SCRUM-29).

Until approvals write to the ledger (SCRUM-28), nothing puts rows in
``points_ledger``. This gives one member an award, a late penalty and a
correction, so My Points (P15) has something real to show. Delete it when
SCRUM-28 lands.

It reuses seed_submission.py for the organization, team, supervisor, member
and submission, then adds three rows against that submission:

- +12  Approved: <assignment>            (the supervisor)
- -3   Late penalty: <assignment>        (the system)
- +3   Correction: the deadline had been extended, reversing the penalty

Usage, from api/ with DATABASE_URL set and migrations applied:

    python scripts/seed_points.py amara@example.com --password "pick one"

The options are seed_submission.py's. Running it twice writes nothing new:
each row is found by its reason.
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from sqlalchemy import select  # noqa: E402
from sqlalchemy.orm import Session  # noqa: E402

from db import get_session_factory  # noqa: E402
from models import Membership, PointsLedger  # noqa: E402
from scripts.create_invite import organization, team  # noqa: E402
from scripts.seed_submission import ASSIGNMENT_TITLE, parse_args, person_in, seed  # noqa: E402


def row(
    db: Session,
    member: Membership,
    submission_id: int,
    amount: int,
    reason: str,
    actor: Membership | None,
    reverses: PointsLedger | None = None,
) -> PointsLedger:
    """The ledger row with this reason for this member, created if missing."""
    found = db.scalar(
        select(PointsLedger).where(
            PointsLedger.membership_id == member.id, PointsLedger.reason == reason
        )
    )
    if found is not None:
        return found
    found = PointsLedger(
        membership_id=member.id,
        submission_id=submission_id,
        reverses_ledger_id=reverses.id if reverses else None,
        amount=amount,
        reason=reason,
        actor_type="person" if actor else "system",
        actor_id=actor.id if actor else None,
    )
    db.add(found)
    db.flush()
    print(f"Added {amount:+d}  {reason}")
    return found


def main(argv: list[str]) -> int:
    args = parse_args(argv)
    with get_session_factory()() as db:
        org = organization(db, args.org)
        team_row = team(db, org, args.team)
        assert team_row is not None
        supervisor = person_in(
            db, org, team_row, args.supervisor, args.supervisor_name, "supervisor", None
        )
        member = person_in(
            db, org, team_row, args.member, args.member_name, "member", args.password
        )
        seeded = seed(db, org, team_row, supervisor, member)
        work = seeded.version2_id
        row(db, member, work, 12, f"Approved: {ASSIGNMENT_TITLE}", supervisor)
        penalty = row(db, member, work, -3, f"Late penalty: {ASSIGNMENT_TITLE}", None)
        row(
            db,
            member,
            work,
            3,
            "Correction: the deadline had been extended",
            supervisor,
            reverses=penalty,
        )
        db.commit()
    print(f"My Points: {args.site.rstrip('/')}/points")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
